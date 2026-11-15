// What lives inside an instance besides mods: worlds, resource packs, shaders, screenshots,
// crash reports, the game's own server list, and its log.
const fs = require('fs');
const fsp = require('fs/promises');
const path = require('path');
const { shell, nativeImage } = require('electron');
const AdmZip = require('adm-zip');
const paths = require('./paths');
const net = require('./net');
const instances = require('./instances');

const KINDS = { worlds: 'saves', resourcepacks: 'resourcepacks', shaders: 'shaderpacks', screenshots: 'screenshots', crashes: 'crash-reports' };

function dirOf(instId, kind) {
  if (!Object.hasOwn(KINDS, kind)) throw new Error('Unknown content type.');
  return path.join(instances.get(instId).gameDir, KINDS[kind]);
}

/** Path of one entry; the name comes from the UI, so only its last part is used. */
function entry(instId, kind, name) {
  const dir = dirOf(instId, kind);
  const p = path.join(dir, path.basename(String(name)));
  if (path.dirname(p) !== dir || p === dir) throw new Error('Bad file name.');
  return p;
}

const png = buf => `data:image/png;base64,${buf.toString('base64')}`;

/** Entries of one kind, newest first: { name, time, size, image }. */
async function list(instId, kind) {
  const dir = dirOf(instId, kind);
  const names = await fsp.readdir(dir, { withFileTypes: true }).catch(() => []);
  const out = [];
  for (const e of names) {
    if (kind === 'worlds' ? !e.isDirectory() : kind === 'screenshots' ? !/\.png$/i.test(e.name) : kind === 'crashes' ? !/\.txt$/i.test(e.name) : false) continue;
    const p = path.join(dir, e.name);
    const st = await fsp.stat(p).catch(() => null);
    if (st) out.push({ name: e.name, time: st.mtimeMs, size: e.isDirectory() ? null : st.size, image: null });
  }
  out.sort((a, b) => b.time - a.time);
  for (const [n, o] of out.entries()) {
    if (kind === 'worlds') o.image = await fsp.readFile(path.join(dir, o.name, 'icon.png')).then(png, () => null);
    // thumbnails only for the newest ones: a full-size screenshot is megabytes
    if (kind === 'screenshots' && n < 60) {
      const img = nativeImage.createFromPath(path.join(dir, o.name));
      if (!img.isEmpty()) o.image = `data:image/jpeg;base64,${img.resize({ width: 320 }).toJPEG(72).toString('base64')}`;
    }
  }
  return out;
}

/** Moves an entry to the recycle bin. */
const remove = (instId, kind, name) => shell.trashItem(entry(instId, kind, name));
const open = (instId, kind, name) => shell.openPath(entry(instId, kind, name));

/** Zips a world into the instance's backups folder. Returns the zip path. */
async function backupWorld(instId, name) {
  const src = entry(instId, 'worlds', name);
  const stamp = new Date().toISOString().slice(0, 16).replace(/[T:]/g, '-');
  const dest = path.join(instances.get(instId).gameDir, 'backups', `${path.basename(src)}-${stamp}.zip`);
  const zip = new AdmZip();
  zip.addLocalFolder(src, path.basename(src));
  await fsp.mkdir(path.dirname(dest), { recursive: true });
  await zip.writeZipPromise(dest);
  return dest;
}

// ---------- servers.dat ----------

/** Reads an uncompressed NBT file into plain objects. Number arrays are skipped. */
function nbt(buf) {
  let p = 0;
  const str = () => { const n = buf.readUInt16BE(p); p += 2 + n; return buf.toString('utf8', p - n, p); };
  // a count can never be negative or larger than what is left of the file: a crafted one would loop or eat memory
  const count = () => { const n = buf.readInt32BE(p); p += 4; if (n < 0 || n > buf.length - p) throw new Error('Not an NBT file.'); return n; };
  const skip = size => { p += count() * size; return null; };
  const val = (t, depth = 0) => {
    if (depth > 64) throw new Error('NBT nested too deep.');
    switch (t) {
      case 1: return buf.readInt8(p++);
      case 2: p += 2; return buf.readInt16BE(p - 2);
      case 3: p += 4; return buf.readInt32BE(p - 4);
      case 4: p += 8; return Number(buf.readBigInt64BE(p - 8));
      case 5: p += 4; return buf.readFloatBE(p - 4);
      case 6: p += 8; return buf.readDoubleBE(p - 8);
      case 7: return skip(1);
      case 8: return str();
      case 9: { const et = buf[p++]; const n = count(); if (n && !et) throw new Error('Not an NBT file.'); return Array.from({ length: n }, () => val(et, depth + 1)); }
      case 10: { const o = Object.create(null); for (;;) { const tt = buf[p++]; if (!tt) return o; const k = str(); o[k] = val(tt, depth + 1); } }
      case 11: return skip(4);
      case 12: return skip(8);
      default: throw new Error('Not an NBT file.');
    }
  };
  if (buf[p++] !== 10) throw new Error('Not an NBT file.');
  str();
  return val(10);
}

/** Servers saved in the game's multiplayer screen: [{ name, address }]. */
async function gameServers(instId) {
  try {
    const root = nbt(await fsp.readFile(path.join(instances.get(instId).gameDir, 'servers.dat')));
    return (Array.isArray(root.servers) ? root.servers : [])
      .filter(s => s && typeof s.ip === 'string')
      .map(s => ({ name: String(s.name ?? s.ip).slice(0, 80), address: s.ip.slice(0, 260) }));
  } catch { return []; }
}

// ---------- logs ----------

/** Lines of the game's latest.log, or of one crash report (the last megabyte at most). */
async function text(instId, crash) {
  const file = crash ? entry(instId, 'crashes', crash) : path.join(instances.get(instId).gameDir, 'logs', 'latest.log');
  const buf = await fsp.readFile(file).catch(() => { throw new Error(crash ? 'That crash report is gone.' : 'This instance has no latest.log yet.'); });
  return buf.subarray(Math.max(0, buf.length - (1 << 20))).toString('utf8').split(/\r?\n/);
}

/** Uploads log text to mclo.gs and returns the link. Session tokens are cut out first. */
async function upload(lines) {
  const content = lines.join('\n').replace(/(--accessToken\s+|token:)[^\s:]+/g, '$1<removed>').slice(-(9 << 20));
  if (!content.trim()) throw new Error('The log is empty.');
  const r = await net.postForm('https://api.mclo.gs/1/log', { content });
  if (!r.json.success) throw new Error(r.json.error || `mclo.gs answered ${r.status}.`);
  return r.json.url;
}

// ---------- instance icon ----------

/** Saves a picture as the instance icon (96x96 PNG next to instance.json). */
async function setIcon(instId, file) {
  instances.get(instId);
  const img = nativeImage.createFromPath(file);
  if (img.isEmpty()) throw new Error('That file is not a picture qlauncher can read (use PNG or JPG).');
  await fsp.writeFile(path.join(paths.instances, instId, 'icon.png'), img.resize({ width: 96, height: 96 }).toPNG());
}

module.exports = { list, remove, open, backupWorld, gameServers, text, upload, setIcon, nbt, KINDS };
