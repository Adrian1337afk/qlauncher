// What lives inside an instance besides mods: worlds, resource packs, shaders, screenshots,
// crash reports, the game's own server list, and its log.
const fs = require('fs');
const fsp = require('fs/promises');
const path = require('path');
const zlib = require('zlib');
const { promisify } = require('util');
const { shell, nativeImage, clipboard } = require('electron');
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

/** pack.png of a resource pack folder or zip as a small data URL, or null. */
async function packIcon(file, isDir) {
  try {
    const img = nativeImage.createFromBuffer(isDir ? await fsp.readFile(path.join(file, 'pack.png')) : await zipEntry(file, 'pack.png'));
    if (img.isEmpty()) return null;
    return (img.getSize().width > 128 ? img.resize({ width: 88 }) : img).toDataURL();
  } catch { return null; }
}

/** One top-level file of a zip, without loading the rest: resource packs can be hundreds of megabytes. */
async function zipEntry(file, name) {
  const fh = await fsp.open(file);
  try {
    const { size } = await fh.stat();
    const read = async (pos, len) => {
      if (pos < 0 || len < 0 || len > 64 << 20 || pos + len > size) throw new Error('Bad zip.');
      const b = Buffer.alloc(len);
      await fh.read(b, 0, len, pos);
      return b;
    };
    const tailLen = Math.min(size, 65557); // end record plus the longest comment
    const tail = await read(size - tailLen, tailLen);
    const end = tail.lastIndexOf('PK\x05\x06', undefined, 'latin1');
    if (end < 0) throw new Error('Not a zip.');
    const dir = await read(tail.readUInt32LE(end + 16), tail.readUInt32LE(end + 12));
    for (let p = 0; p + 46 <= dir.length && dir.readUInt32LE(p) === 0x02014b50;) {
      const n = dir.readUInt16LE(p + 28);
      if (dir.toString('utf8', p + 46, p + 46 + n) === name) {
        const at = dir.readUInt32LE(p + 42);
        const local = await read(at, 30);
        const data = await read(at + 30 + local.readUInt16LE(26) + local.readUInt16LE(28), dir.readUInt32LE(p + 20));
        return dir.readUInt16LE(p + 10) === 8 ? await promisify(zlib.inflateRaw)(data, { maxOutputLength: 16 << 20 }) : data;
      }
      p += 46 + n + dir.readUInt16LE(p + 30) + dir.readUInt16LE(p + 32);
    }
    throw new Error('Not in the zip.');
  } finally { await fh.close(); }
}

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
  if (kind === 'resourcepacks') { const on = await activePacks(instId); for (const o of out) o.enabled = on.includes(`file/${o.name}`); }
  if (kind === 'shaders') { const cur = await activeShader(instId); for (const o of out) o.enabled = cur === o.name; }
  for (const [n, o] of out.entries()) {
    if (kind === 'worlds') o.image = await fsp.readFile(path.join(dir, o.name, 'icon.png')).then(png, () => null);
    if (kind === 'resourcepacks') o.image = await packIcon(path.join(dir, o.name), o.size == null);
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

// ---------- resource packs and shaders on/off ----------

const optionsFile = instId => path.join(instances.get(instId).gameDir, 'options.txt');
const irisFile = instId => path.join(instances.get(instId).gameDir, 'config', 'iris.properties');
const readText = file => fsp.readFile(file, 'utf8').catch(() => '');

/** Resource packs the game has switched on, in its own order (from options.txt). */
async function activePacks(instId) {
  try { return JSON.parse(/^resourcePacks:(\[.*\])\s*$/m.exec(await readText(optionsFile(instId)))[1]); } catch { return []; }
}

/** The shader pack Iris will load, or null. */
async function activeShader(instId) {
  const t = await readText(irisFile(instId));
  return /^enableShaders=false/m.test(t) ? null : /^shaderPack=(.+)$/m.exec(t)?.[1].trim() || null;
}

const setLine = (text, key, sep, value) => {
  const line = `${key}${sep}${value}`;
  const re = new RegExp(`^${key}${sep}.*$`, 'm');
  return re.test(text) ? text.replace(re, () => line) : `${text}${text && !text.endsWith('\n') ? '\n' : ''}${line}\n`;
};

/** Switches a resource pack or shader pack on or off the way the game itself would. */
async function toggle(instId, kind, name) {
  const file = path.basename(entry(instId, kind, name));
  if (kind === 'resourcepacks') {
    const on = await activePacks(instId);
    const id = `file/${file}`;
    // the last pack in the list is drawn on top, like a pack moved to the top in the game
    const next = on.includes(id) ? on.filter(x => x !== id) : [...(on.length ? on : ['vanilla']), id];
    await fsp.writeFile(optionsFile(instId), setLine(await readText(optionsFile(instId)), 'resourcePacks', ':', JSON.stringify(next)));
  } else if (kind === 'shaders') {
    const off = await activeShader(instId) === file;
    let t = setLine(await readText(irisFile(instId)), 'enableShaders', '=', off ? 'false' : 'true');
    if (!off) t = setLine(t, 'shaderPack', '=', file);
    await fsp.mkdir(path.dirname(irisFile(instId)), { recursive: true });
    await fsp.writeFile(irisFile(instId), t);
  } else throw new Error('Only resource packs and shaders can be switched.');
}

// ---------- screenshots ----------

/** A screenshot in full size, for the viewer. */
async function image(instId, name) {
  const buf = await fsp.readFile(entry(instId, 'screenshots', name));
  if (buf.length > 30 << 20) throw new Error('That picture is too large to show here.');
  return png(buf);
}
const copyImage = (instId, name) => clipboard.writeImage(nativeImage.createFromPath(entry(instId, 'screenshots', name)));
const reveal = (instId, kind, name) => shell.showItemInFolder(entry(instId, kind, name));

// ---------- settings and datapacks ----------

const SETTINGS_FILES = ['options.txt', 'optionsof.txt', 'servers.dat', 'config/qclient.json', 'config/qtiers.json'];

/** Copies options, key binds, the server list and client mod settings from one instance to another. Returns what was copied. */
async function copySettings(fromId, toId) {
  const from = instances.get(fromId).gameDir;
  const to = instances.get(toId).gameDir;
  const done = [];
  for (const rel of SETTINGS_FILES) {
    if (!await net.exists(path.join(from, rel))) continue;
    await fsp.mkdir(path.dirname(path.join(to, rel)), { recursive: true });
    await fsp.copyFile(path.join(from, rel), path.join(to, rel));
    done.push(rel);
  }
  return done;
}

/** Copies the datapacks downloaded for the instance into one world. Returns how many. */
async function addDatapacks(instId, world) {
  const src = path.join(instances.get(instId).gameDir, 'datapacks');
  const names = await fsp.readdir(src).catch(() => []);
  const dest = path.join(entry(instId, 'worlds', world), 'datapacks');
  await fsp.mkdir(dest, { recursive: true });
  for (const n of names) await fsp.cp(path.join(src, n), path.join(dest, n), { recursive: true });
  return names.length;
}

// ---------- world backups ----------

async function dirSize(dir) {
  let n = 0;
  for (const e of await fsp.readdir(dir, { withFileTypes: true, recursive: true }).catch(() => [])) {
    if (e.isFile()) n += (await fsp.stat(path.join(e.parentPath || e.path, e.name)).catch(() => ({ size: 0 }))).size;
  }
  return n;
}

/** Backs up every world before a launch and keeps the newest `keep` zips of each. */
async function backupAll(instId, log, keep = 5) {
  const dir = path.join(instances.get(instId).gameDir, 'backups');
  for (const w of await list(instId, 'worlds')) {
    // shortcut: the zip is built in memory, so big worlds are skipped; stream the zip if users want those too
    if (await dirSize(entry(instId, 'worlds', w.name)) > 300 << 20) { log(`[qlauncher] ${w.name} is larger than 300 MB: not backed up automatically.`); continue; }
    await backupWorld(instId, w.name);
    const old = (await fsp.readdir(dir)).filter(f => f.startsWith(`${w.name}-`) && f.endsWith('.zip')).sort().reverse().slice(keep);
    for (const f of old) await fsp.rm(path.join(dir, f), { force: true });
  }
}

/** Zips a world into the instance's backups folder. Returns the zip path. */
async function backupWorld(instId, name) {
  const src = entry(instId, 'worlds', name);
  const stamp = new Date().toISOString().slice(0, 19).replace(/[T:]/g, '-');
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

/** Writes the game's server list. Icons and other fields of servers that stay are kept. */
async function saveGameServers(instId, list) {
  const file = path.join(instances.get(instId).gameDir, 'servers.dat');
  let old = [];
  try { old = nbt(await fsp.readFile(file)).servers || []; } catch { /* no list yet */ }
  const str = t => { const b = Buffer.from(String(t), 'utf8').subarray(0, 60000); const n = Buffer.alloc(2); n.writeUInt16BE(b.length); return Buffer.concat([n, b]); };
  const tag = (type, name, value) => Buffer.concat([Buffer.from([type]), str(name), value]);
  const items = list.slice(0, 200).map(s => {
    const address = String(s.address || '').trim();
    if (!/^[^\s]{1,260}$/.test(address)) throw new Error('A server needs an address without spaces.');
    const was = old.find(o => o && o.ip === address) || {};
    const parts = [tag(8, 'name', str(String(s.name || address).slice(0, 80))), tag(8, 'ip', str(address))];
    if (typeof was.icon === 'string') parts.push(tag(8, 'icon', str(was.icon)));
    if (typeof was.acceptTextures === 'number') parts.push(tag(1, 'acceptTextures', Buffer.from([was.acceptTextures & 0xff])));
    return Buffer.concat([...parts, Buffer.from([0])]);
  });
  const count = Buffer.alloc(4);
  count.writeInt32BE(items.length);
  await fsp.writeFile(file, Buffer.concat([Buffer.from([10]), str(''), tag(9, 'servers', Buffer.concat([Buffer.from([10]), count, ...items])), Buffer.from([0])]));
}

// ---------- logs ----------

// code that is part of the game or a loader, not of a mod
const NOT_A_MOD = /^(net\.minecraft\.|com\.mojang\.|java\.|javax\.|jdk\.|sun\.|org\.lwjgl\.|net\.fabricmc\.|org\.quiltmc\.|org\.spongepowered\.|cpw\.mods\.|net\.minecraftforge\.|net\.neoforged\.|it\.unimi\.|com\.google\.|org\.apache\.|io\.netty\.|knot\/)/;

/** One line on what the crash report written since `since` points at, or null when there is none. */
async function crashHint(instId, since) {
  const report = (await list(instId, 'crashes')).find(c => c.time >= since);
  if (!report) return null;
  const t = (await text(instId, report.name)).join('\n');
  const what = /^Description: (.+)$/m.exec(t)?.[1] || 'crash';
  const suspects = /Suspected Mods?:\s*([^\n]*(?:\n\t(?!at )[^\n]+)?)/.exec(t)?.[1].replace(/\s+/g, ' ').trim();
  const frame = [...t.matchAll(/^\s+at ([\w.$/]+)\(/gm)].map(m => m[1]).find(c => !NOT_A_MOD.test(c));
  const who = suspects && !/^(NONE|Unknown)/i.test(suspects) ? `suspected mod: ${suspects}` : frame ? `first mod code in the crash: ${frame}` : 'no mod stands out';
  return `${report.name}: ${what}; ${who}`;
}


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

module.exports = { list, remove, open, backupWorld, backupAll, toggle, image, copyImage, reveal, copySettings, addDatapacks, saveGameServers, crashHint, gameServers, text, upload, setIcon, nbt, KINDS };
