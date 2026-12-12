// Built-in client mods (qclient, qtiers): when switched on for a Fabric instance, qlauncher keeps
// the mod, Fabric API and Mod Menu in the mods folder before every launch.
// A jar is picked by reading the Minecraft range from its fabric.mod.json, so one build that covers
// several versions (e.g. qtiers "26.1" for 26.1 - 26.1.2) is used for all of them.
const fs = require('fs');
const fsp = require('fs/promises');
const path = require('path');
const AdmZip = require('adm-zip');
const { app } = require('electron');
const paths = require('./paths');
const net = require('./net');
const modrinth = require('./modrinth');
const instances = require('./instances');

const MODS = {
  // the qclient repo is private, so its jars are mirrored to a prerelease on the public qtiers repo
  qclient: { name: 'qclient', github: 'Adrian1337afk/qclient', release: 'Adrian1337afk/qtiers/releases/tags/qclient-builds', wip: true, desc: 'PvP client: HUD, modules and tweaks.' },
  qtiers: { name: 'qtiers', github: 'Adrian1337afk/qtiers', desc: 'Tiers from seven tier lists next to every name.' },
};
// "<mod>-1.2.3+...jar": leaves out betas and side builds such as qclient-x-ttweaks
const isBuild = (mod, f) => new RegExp(`^${mod}-[\\d.]+[+_].*\\.jar$`).test(f) && !/-(sources|dev)\.jar$/.test(f);
const COMPANIONS = ['fabric-api', 'modmenu'];

// ---------- version ranges ----------

const parts = v => String(v).split(/[.+-]/).map(n => parseInt(n, 10) || 0);
function cmp(a, b) {
  const x = parts(a), y = parts(b);
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) - (y[i] || 0);
  }
  return 0;
}
/** Fabric-style ranges as used by these mods: "1.21.4", "~1.21.11", ">=26.1 <26.2", ">=1.21.6 <=1.21.8", "*". */
function inRange(mc, range) {
  if (!range || range === '*') return true;
  return String(range).split(/\s+/).filter(Boolean).every(c => {
    const m = /^(>=|<=|>|<|=|~|\^)?(.+)$/.exec(c);
    const [, op = '=', v] = m;
    if (op === '~') { const p = parts(v); return cmp(mc, v) >= 0 && cmp(mc, `${p[0]}.${p[1] + 1}`) < 0; }
    if (op === '^') { const p = parts(v); return cmp(mc, v) >= 0 && cmp(mc, `${p[0] + 1}`) < 0; }
    const d = cmp(mc, v);
    return { '>=': d >= 0, '<=': d <= 0, '>': d > 0, '<': d < 0, '=': d === 0 }[op];
  });
}

/** Mod id, Minecraft range and mod version from a jar's fabric.mod.json, or null if it is not a Fabric mod. */
function jarInfo(file) {
  try {
    const e = new AdmZip(file).getEntry('fabric.mod.json');
    const j = JSON.parse(e.getData().toString('utf8').replace(/^\ufeff/, ''));
    const r = j.depends?.minecraft;
    // the part after "+" names Minecraft versions, it does not make a build newer
    return { id: j.id, range: Array.isArray(r) ? r.join(' || ') : r || '*', version: String(j.version || '0').split('+')[0] };
  } catch { return null; }
}

// ---------- jar discovery ----------

function repoDir(mod, settings) {
  return settings[`${mod}Repo`] || path.resolve(app.getAppPath(), '..', mod);
}

/** Every jar we know of for `mod`: { file, label, range, version, source }. Newest mod version first. */
function candidates(mod, settings) {
  const out = [];
  const add = (file, source) => {
    const info = jarInfo(file);
    if (info) out.push({ file, label: (/\+([^+]+)\.jar$/.exec(file) || [])[1] || '', ...info, source });
  };
  const versionsDir = path.join(repoDir(mod, settings), 'versions');
  let dirs = [];
  try { dirs = fs.readdirSync(versionsDir); } catch { /* no local checkout */ }
  for (const d of dirs) {
    const libs = path.join(versionsDir, d, 'build', 'libs');
    let files = [];
    try { files = fs.readdirSync(libs); } catch { continue; }
    const jar = files
      .filter(f => isBuild(mod, f))
      .map(f => ({ f, t: fs.statSync(path.join(libs, f)).mtimeMs }))
      .sort((a, b) => b.t - a.t)[0];
    if (jar) add(path.join(libs, jar.f), 'local');
  }
  if (app.isPackaged) {
    const dir = path.join(process.resourcesPath, 'clientmods', mod);
    try { for (const f of fs.readdirSync(dir)) if (f.endsWith('.jar')) add(path.join(dir, f), 'bundled'); } catch { /* none */ }
  }
  const cache = path.join(paths.cache, mod);
  try { for (const f of fs.readdirSync(cache)) if (f.endsWith('.jar')) add(path.join(cache, f), 'release'); } catch { /* none */ }
  // stable sort: on equal versions a local build still beats the bundled and release copies
  return out.sort((a, b) => cmp(b.version, a.version));
}

/** Downloads every jar of the latest GitHub release into the cache (kept, so it also works offline later). */
async function fetchRelease(mod) {
  const rel = await net.getJson(`https://api.github.com/repos/${MODS[mod].release || `${MODS[mod].github}/releases/latest`}`, {
    headers: { Accept: 'application/vnd.github+json' },
    signal: AbortSignal.timeout(8000),
  });
  for (const asset of rel?.assets || []) {
    const name = path.basename(asset.name);
    if (!isBuild(mod, name)) continue;
    await net.download(asset.browser_download_url, path.join(paths.cache, mod, name), { size: asset.size });
  }
}

function override(mod, settings) {
  const f = settings[`${mod}Jar`];
  return f && fs.existsSync(f) ? f : null;
}

/** Jar for `mod` on Minecraft `mc`, without network access. */
function localJar(mod, settings, mc) {
  return override(mod, settings) || candidates(mod, settings).find(c => inRange(mc, c.range))?.file || null;
}

/** Fetches the latest release first, so every launch gets the newest build that covers `mc`. */
async function findJar(mod, settings, mc) {
  if (!override(mod, settings)) await fetchRelease(mod).catch(() => {}); // offline: use what we have
  return localJar(mod, settings, mc);
}

/** For the UI: build labels we have jars for, and whether `mc` is covered. */
function status(settings, mc) {
  const out = {};
  for (const mod of Object.keys(MODS)) {
    const c = candidates(mod, settings);
    const jar = mc ? localJar(mod, settings, mc) : null;
    out[mod] = {
      ...MODS[mod],
      labels: [...new Set(c.map(x => x.label).filter(Boolean))].sort((a, b) => cmp(b, a)),
      ranges: c.map(x => x.range),
      jar,
      repo: repoDir(mod, settings),
    };
  }
  return out;
}

/** True when some known jar of `mod` covers `mc`. */
function supports(mod, settings, mc) {
  return !!localJar(mod, settings, mc);
}

/** qtiers and qclient jars in an instance's mods folder, however they got there: [{ mod, file, version }]. */
function own(inst) {
  let files = [];
  try { files = fs.readdirSync(inst.modsDir); } catch { return []; }
  const out = [];
  // shortcut: only jars named after the mod are opened; read every jar's id if renamed files must be found too
  for (const file of files.filter(f => /\.jar$/i.test(f))) {
    const mod = Object.keys(MODS).find(m => file.toLowerCase().includes(m));
    const info = mod && jarInfo(path.join(inst.modsDir, file));
    if (info && (info.id === mod || info.id === `${mod}_universal`)) out.push({ mod, file, version: info.version });
  }
  return out;
}

/**
 * Replaces older qtiers/qclient jars in the instance with the newest released build we have on disk.
 * The file name stays, because packs and the Modrinth list refer to it. Returns [{ mod, from, to }].
 */
function refresh(inst, settings) {
  const done = [];
  for (const { mod, file, version } of own(inst)) {
    if (override(mod, settings)) continue;
    const best = candidates(mod, settings).find(c => c.source !== 'local' && inRange(inst.mcVersion, c.range));
    if (!best || cmp(best.version, version) <= 0) continue;
    const target = path.join(inst.modsDir, file);
    const tmp = `${target}.part`;
    try {
      // rename fails while a running game has the jar open; copying over it would crash that game
      fs.copyFileSync(best.file, tmp);
      fs.renameSync(tmp, target);
      done.push({ mod, from: version, to: best.version });
    } catch { fs.rmSync(tmp, { force: true }); }
  }
  return done;
}

/** Fetches the latest releases and refreshes every instance that has one of the mods. Skips `busy` ones. */
async function sync(settings, busy) {
  const list = instances.list().filter(i => !busy(i.id));
  for (const mod of new Set(list.flatMap(own).map(o => o.mod))) await fetchRelease(mod).catch(() => {});
  // a game may have started during the download
  return list.filter(i => !busy(i.id)).flatMap(i => refresh(i, settings).map(u => ({ ...u, id: i.id, name: i.name })));
}

/** Makes sure the instance has its enabled client mods and their companions. Returns warnings. */
async function ensure(inst, settings, log) {
  const warnings = [];
  // a work-in-progress mod is taken out of instances that still have it switched on
  for (const m of Object.keys(MODS).filter(m => inst[m] && MODS[m].wip)) await fsp.rm(path.join(inst.modsDir, `${m}.jar`), { force: true });
  const wanted = Object.keys(MODS).filter(m => inst[m] && !MODS[m].wip);
  if (inst.loader !== 'fabric' || !wanted.length) return warnings;
  await fsp.mkdir(inst.modsDir, { recursive: true });

  for (const slug of COMPANIONS) {
    try {
      const have = Object.values(instances.get(inst.id).modrinth || {});
      const v = await modrinth.bestVersion(slug, inst);
      if (v && !have.includes((v.files.find(f => f.primary) || v.files[0]).filename)) {
        await modrinth.install(inst.id, slug, 'mod', log);
      }
    } catch (e) {
      warnings.push(`${slug}: ${e.message}`);
    }
  }

  for (const mod of wanted) {
    const jar = await findJar(mod, settings, inst.mcVersion);
    if (!jar) {
      warnings.push(`No ${mod} build for Minecraft ${inst.mcVersion}.`);
      continue;
    }
    const target = path.join(inst.modsDir, `${mod}.jar`);
    for (const f of await fsp.readdir(inst.modsDir)) {
      if (f.toLowerCase().startsWith(mod) && /\.jar$/i.test(f) && f !== `${mod}.jar`) await fsp.rm(path.join(inst.modsDir, f), { force: true });
    }
    const src = await fsp.stat(jar);
    const dst = await fsp.stat(target).catch(() => null);
    if (!dst || dst.size !== src.size || dst.mtimeMs < src.mtimeMs) {
      await fsp.copyFile(jar, target);
      log(`${mod}: using ${path.basename(jar)}`);
    }
  }
  return warnings;
}

module.exports = { MODS, ensure, status, supports, inRange, own, refresh, sync };
