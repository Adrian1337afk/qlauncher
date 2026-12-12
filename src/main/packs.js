// Modpacks: Modrinth (.mrpack) and CurseForge (.zip with manifest.json).
// A pack becomes a normal instance.
const fs = require('fs');
const fsp = require('fs/promises');
const path = require('path');
const AdmZip = require('adm-zip');
const paths = require('./paths');
const net = require('./net');
const instances = require('./instances');
const curseforge = require('./curseforge');
const mc = require('./minecraft');
const { readJson } = require('./store');
const forge = require('./forge');

const MR = 'https://api.modrinth.com/v2';
// download hosts the .mrpack format allows
const MR_HOSTS = ['cdn.modrinth.com', 'github.com', 'raw.githubusercontent.com', 'gitlab.com'];

/** Joins `rel` onto `base` and refuses paths that leave it (zip slip, "..", absolute paths). */
function inside(base, rel) {
  const p = path.resolve(base, rel);
  if (p !== base && !p.startsWith(base + path.sep)) throw new Error(`The pack has an unsafe file path: ${rel}`);
  return p;
}

/** Copies every zip entry under `prefix/` into the game directory. */
async function extractOverrides(zip, prefix, gameDir) {
  let n = 0;
  for (const e of zip.getEntries()) {
    if (e.isDirectory || !e.entryName.startsWith(`${prefix}/`)) continue;
    const dest = inside(gameDir, e.entryName.slice(prefix.length + 1));
    await fsp.mkdir(path.dirname(dest), { recursive: true });
    await fsp.writeFile(dest, e.getData());
    n++;
  }
  return n;
}

function readJsonEntry(zip, name) {
  const e = zip.getEntry(name);
  return e ? JSON.parse(e.getData().toString('utf8').replace(/^﻿/, '')) : null;
}

/** Deletes the half-made instance of a failed install. */
const discard = id => fsp.rm(path.join(paths.instances, id), { recursive: true, force: true }).catch(() => {});

const UNSUPPORTED = 'qlauncher runs vanilla, Fabric, Quilt, Forge and NeoForge.';
const LOADERS = ['vanilla', 'fabric', 'quilt', 'forge', 'neoforge'];
// how a .mrpack names each loader in its dependencies
const DEP = { forge: 'forge', neoforge: 'neoforge', quilt: 'quilt-loader', fabric: 'fabric-loader' };

// ---------- Modrinth ----------

async function modrinthVersions(project) {
  const list = await net.getJson(`${MR}/project/${encodeURIComponent(project)}/version?loaders=${encodeURIComponent('["fabric","quilt","forge","neoforge"]')}`);
  return list.map(v => {
    const f = v.files.find(x => x.primary) || v.files[0];
    return { id: v.id, number: v.version_number, release: v.version_type === 'release', name: `${v.version_number} · ${v.game_versions.slice(-1)[0] || ''}`, file: { url: f.url, filename: f.filename, sha1: f.hashes?.sha1, size: f.size } };
  });
}

async function installMrpack(zip, opts, progress) {
  const idx = readJsonEntry(zip, 'modrinth.index.json');
  if (!idx) throw new Error('Not a Modrinth pack: modrinth.index.json is missing.');
  if (idx.game !== 'minecraft') throw new Error('This pack is not for Minecraft.');
  const dep = idx.dependencies || {};
  const loader = Object.keys(DEP).find(k => dep[DEP[k]]) || 'vanilla';
  if (!dep.minecraft) throw new Error('The pack does not say which Minecraft version it needs.');

  const files = (idx.files || []).filter(f => f.env?.client !== 'unsupported');
  // every mirror of every file must be https on an allowed host, not only the first one
  for (const f of files) {
    if (!Array.isArray(f.downloads) || !f.downloads.length) throw new Error(`The pack lists no download for ${f.path}.`);
    // the format requires a hash; with it a download is checked whatever server answers in the end
    if (!/^[0-9a-f]{40}$/i.test(f.hashes?.sha1 || '')) throw new Error(`The pack gives no checksum for ${f.path}.`);
    for (const d of f.downloads) {
      let u;
      try { u = new URL(d); } catch { throw new Error(`The pack has a broken download link for ${f.path}.`); }
      if (u.protocol !== 'https:' || !MR_HOSTS.includes(u.hostname)) throw new Error(`The pack downloads from ${u.hostname || d}, which Modrinth packs may not use.`);
    }
  }

  const inst = await instances.create({
    name: opts.name || idx.name, mcVersion: dep.minecraft, loader,
    loaderVersion: dep[DEP[loader]] || null, icon: opts.icon || null,
    pack: { source: 'modrinth', name: idx.name, version: idx.versionId || null, project: opts.project || null, versionId: opts.versionId || null,
      // the pack's own mod files, so a later update can tell them from mods the user added
      files: files.filter(f => f.path.startsWith('mods/')).map(f => path.basename(f.path)) },
  });
  try {
    const tasks = files.map(f => async () => {
      const dest = inside(inst.gameDir, f.path);
      let err;
      for (const url of f.downloads) {
        try { await net.download(url, dest, { sha1: f.hashes?.sha1, size: f.fileSize }); return; } catch (e) { err = e; }
      }
      throw err;
    });
    await net.pool(tasks, 8, (current, total) => progress({ text: 'Downloading pack files', current, total }));
    progress({ text: 'Copying pack settings' });
    await extractOverrides(zip, 'overrides', inst.gameDir);
    await extractOverrides(zip, 'client-overrides', inst.gameDir);

    // which Modrinth project each mod file belongs to, so the Mods page shows them as installed
    const mods = files.filter(f => f.path.startsWith('mods/') && f.hashes?.sha1);
    if (mods.length) {
      const byHash = await net.postJson(`${MR}/version_files`, { hashes: mods.map(f => f.hashes.sha1), algorithm: 'sha1' }).catch(() => ({}));
      const map = {};
      for (const f of mods) if (byHash[f.hashes.sha1]) map[byHash[f.hashes.sha1].project_id] = path.basename(f.path);
      await instances.update(inst.id, { modrinth: map });
    }
  } catch (e) {
    await discard(inst.id);
    throw e;
  }
  return { inst: instances.get(inst.id), blocked: [] };
}

// ---------- CurseForge ----------

async function curseforgeVersions(key, modId) {
  const list = await curseforge.files(key, modId);
  return list.filter(f => f.downloadUrl).map(f => ({
    id: String(f.id), name: f.displayName,
    file: { url: f.downloadUrl, filename: path.basename(String(f.fileName)), sha1: curseforge.sha1Of(f), size: f.fileLength },
  }));
}

async function installCfPack(zip, opts, progress, key) {
  const man = readJsonEntry(zip, 'manifest.json');
  if (!man || man.manifestType !== 'minecraftModpack') throw new Error('Not a CurseForge pack: manifest.json is missing.');
  const loaderId = (man.minecraft.modLoaders || []).find(l => l.primary)?.id || man.minecraft.modLoaders?.[0]?.id || '';
  const [, loader, loaderVersion] = /^([a-z]+)-(.+)$/.exec(loaderId) || [];
  if (loader && !LOADERS.includes(loader)) throw new Error(`This pack needs ${loader}. ${UNSUPPORTED}`);

  const wanted = (man.files || []).filter(f => f.required !== false);
  progress({ text: 'Asking CurseForge for the pack files' });
  const files = wanted.length ? await curseforge.filesById(key, wanted.map(f => f.fileID)) : [];
  const mods = wanted.length ? await curseforge.modsById(key, [...new Set(wanted.map(f => f.projectID))]) : [];
  const modOf = new Map(mods.map(m => [m.id, m]));
  const missing = wanted.length - files.length;

  const inst = await instances.create({
    name: opts.name || man.name, mcVersion: man.minecraft.version, loader: loader || 'vanilla',
    loaderVersion: loaderVersion || null, icon: opts.icon || null,
    pack: { source: 'curseforge', name: man.name, version: man.version || null, project: opts.project || null, versionId: opts.versionId || null },
  });
  const blocked = [];
  try {
    const map = {};
    const tasks = [];
    for (const f of files) {
      const mod = modOf.get(f.modId);
      const folder = curseforge.FOLDER[mod?.classId] || 'mods';
      const fileName = path.basename(String(f.fileName));
      if (!f.downloadUrl) {
        blocked.push({ name: fileName, folder, url: mod ? `${mod.links.websiteUrl}/files/${f.id}` : `https://www.curseforge.com/minecraft/mc-mods` });
        continue;
      }
      if (folder === 'mods') map[String(f.modId)] = fileName;
      tasks.push(() => net.download(f.downloadUrl, inside(inst.gameDir, path.join(folder, fileName)), { sha1: curseforge.sha1Of(f), size: f.fileLength, headers: curseforge.fileHeaders(key, f.downloadUrl) }));
    }
    await net.pool(tasks, 8, (current, total) => progress({ text: 'Downloading pack files', current, total }));
    progress({ text: 'Copying pack settings' });
    await extractOverrides(zip, man.overrides || 'overrides', inst.gameDir);
    await instances.update(inst.id, { curseforge: map });
  } catch (e) {
    await discard(inst.id);
    throw e;
  }
  return { inst: instances.get(inst.id), blocked, missing };
}

// ---------- export ----------

// folders whose files Modrinth may host, and what else travels with a pack
const HOSTED = ['mods', 'resourcepacks', 'shaderpacks'];
const EXTRA = ['config', 'options.txt', 'servers.dat'];

/** sha1 -> Modrinth version of each file Modrinth hosts. */
async function modrinthFiles(hashes) {
  return hashes.length ? net.postJson(`${MR}/version_files`, { hashes, algorithm: 'sha1' }) : {};
}

/**
 * Writes the instance as a Modrinth .mrpack. Files Modrinth hosts are listed as downloads,
 * the rest (and config, options.txt, servers.dat) go into overrides. Worlds are not exported.
 */
async function exportMrpack(instId, dest, progress = () => {}) {
  const inst = instances.get(instId);
  const local = []; // { rel, abs, sha1 }
  for (const dir of HOSTED) {
    const names = await fsp.readdir(path.join(inst.gameDir, dir), { withFileTypes: true }).catch(() => []);
    for (const e of names) {
      if (!e.isFile() || e.name.endsWith('.disabled')) continue;
      const abs = path.join(inst.gameDir, dir, e.name);
      local.push({ rel: `${dir}/${e.name}`, abs, sha1: await net.hashFile(abs) });
    }
  }
  progress({ text: 'Asking Modrinth which files it hosts' });
  const known = await modrinthFiles(local.map(f => f.sha1));

  let loaderVersion = inst.loaderVersion;
  if (inst.loader !== 'vanilla' && !loaderVersion) {
    const loaders = await mc.fabricLoaders(inst.mcVersion, inst.loader);
    loaderVersion = (loaders.find(l => l.stable) || loaders[0])?.version;
  }
  const zip = new AdmZip();
  const files = [];
  for (const f of local) {
    const hit = known[f.sha1]?.files.find(x => x.hashes.sha1 === f.sha1);
    if (hit && new URL(hit.url).hostname === 'cdn.modrinth.com') {
      files.push({ path: f.rel, hashes: { sha1: hit.hashes.sha1, sha512: hit.hashes.sha512 }, downloads: [hit.url], fileSize: hit.size });
    } else zip.addLocalFile(f.abs, `overrides/${path.dirname(f.rel)}`);
  }
  for (const name of EXTRA) {
    const abs = path.join(inst.gameDir, name);
    const st = await fsp.stat(abs).catch(() => null);
    if (st?.isDirectory()) zip.addLocalFolder(abs, `overrides/${name}`);
    else if (st) zip.addLocalFile(abs, 'overrides');
  }
  const index = {
    formatVersion: 1, game: 'minecraft', versionId: '1.0.0', name: inst.name, files,
    dependencies: { minecraft: inst.mcVersion, ...(inst.loader === 'vanilla' ? {} : { [DEP[inst.loader]]: forge.shortVersion(inst.loader, inst.mcVersion, loaderVersion) }) },
  };
  zip.addFile('modrinth.index.json', Buffer.from(JSON.stringify(index, null, 2)));
  progress({ text: 'Writing the pack' });
  await zip.writeZipPromise(dest);
  progress({ text: '', done: true });
  return { file: dest, hosted: files.length, bundled: local.length - files.length };
}

// ---------- instances of other launchers ----------

const MR_APP = path.join(process.env.APPDATA || '', 'ModrinthApp');
const PRISM = path.join(process.env.APPDATA || '', 'PrismLauncher', 'instances');
const CF_APP = path.join(process.env.USERPROFILE || '', 'curseforge', 'minecraft', 'Instances');

/** Instances of the Modrinth App on this computer. */
function appInstances() {
  const dbFile = path.join(MR_APP, 'app.db');
  if (!fs.existsSync(dbFile)) return [];
  let db;
  try {
    // shortcut: reads the app's current database layout only, add the old `profiles` table if users with old installs ask
    db = new (require('node:sqlite').DatabaseSync)(dbFile, { readOnly: true });
    return db.prepare(`select i.path, i.name, s.game_version mcVersion, s.loader, s.loader_version loaderVersion
      from instances i join instance_content_sets s on s.id = i.applied_content_set_id order by i.name`).all()
      .map(r => ({ source: 'Modrinth App', name: r.name, mcVersion: r.mcVersion, loader: r.loader, loaderVersion: r.loaderVersion, dir: inside(path.join(MR_APP, 'profiles'), r.path) }));
  } catch {
    return []; // unreadable or old database: the other launchers still list
  } finally {
    db?.close();
  }
}

/** Reads a Prism Launcher or MultiMC instance folder; null when it is not one. */
function prismInstance(dir) {
  const pack = readJson(path.join(dir, 'mmc-pack.json'), null);
  if (!Array.isArray(pack?.components)) return null;
  const ver = uid => pack.components.find(c => c.uid === uid)?.version || null;
  const kinds = { 'net.fabricmc.fabric-loader': 'fabric', 'org.quiltmc.quilt-loader': 'quilt', 'net.minecraftforge': 'forge', 'net.neoforged': 'neoforge' };
  const uid = Object.keys(kinds).find(ver);
  const game = ['.minecraft', 'minecraft'].map(d => path.join(dir, d)).find(d => fs.existsSync(d));
  if (!ver('net.minecraft') || !game) return null;
  let cfg = '';
  try { cfg = fs.readFileSync(path.join(dir, 'instance.cfg'), 'utf8'); } catch { /* the folder name is the name then */ }
  return {
    source: 'Prism / MultiMC', name: /^name=(.+)$/m.exec(cfg)?.[1].trim() || path.basename(dir), mcVersion: ver('net.minecraft'),
    loader: uid ? kinds[uid] : 'vanilla', loaderVersion: uid ? ver(uid) : null, dir: game,
  };
}

/** Reads a CurseForge app instance folder; null when it is not one. */
function cfInstance(dir) {
  const j = readJson(path.join(dir, 'minecraftinstance.json'), null);
  if (typeof j?.gameVersion !== 'string') return null;
  // the loader is named like "fabric-0.16.9-1.21.1" or "forge-47.2.0"
  const [, loader, rest] = /^([a-z]+)-(.+)$/.exec(j.baseModLoader?.name || '') || [];
  const loaderVersion = rest ? (rest.endsWith(`-${j.gameVersion}`) ? rest.slice(0, -j.gameVersion.length - 1) : rest) : null;
  return { source: 'CurseForge app', name: String(j.name || path.basename(dir)), mcVersion: j.gameVersion, loader: loader || 'vanilla', loaderVersion, dir };
}

/** A Prism, MultiMC or CurseForge instance folder as an import source, or null. */
const readInstanceDir = dir => prismInstance(dir) || cfInstance(dir);

/** Instances of other launchers found in their usual folders. */
function launcherInstances() {
  const children = root => {
    try { return fs.readdirSync(root, { withFileTypes: true }).filter(e => e.isDirectory()).map(e => path.join(root, e.name)); } catch { return []; }
  };
  return [...appInstances(), ...children(PRISM).map(prismInstance), ...children(CF_APP).map(cfInstance)].filter(Boolean);
}

/** Copies another launcher's instance (mods, worlds, settings) into a new qlauncher instance. */
async function importApp(src, progress = () => {}) {
  if (!LOADERS.includes(src.loader)) throw new Error(`This instance needs ${src.loader}. ${UNSUPPORTED}`);
  const inst = await instances.create({ name: src.name, mcVersion: src.mcVersion, loader: src.loader, loaderVersion: src.loaderVersion });
  try {
    progress({ text: `Copying ${src.name}` });
    await fsp.cp(src.dir, inst.gameDir, { recursive: true });
    // which Modrinth project each mod file belongs to, so the Mods page shows them as installed
    const sums = {};
    for (const e of await fsp.readdir(inst.modsDir, { withFileTypes: true })) {
      if (e.isFile() && e.name.endsWith('.jar')) sums[await net.hashFile(path.join(inst.modsDir, e.name))] = e.name;
    }
    const known = await modrinthFiles(Object.keys(sums)).catch(() => ({}));
    const map = {};
    for (const [sha1, file] of Object.entries(sums)) if (known[sha1]) map[known[sha1].project_id] = file;
    await instances.update(inst.id, { modrinth: map });
  } catch (e) {
    await discard(inst.id);
    throw e;
  } finally {
    progress({ text: '', done: true });
  }
  return { inst: instances.get(inst.id), blocked: [] };
}

/** Imports one of the instances `launcherInstances` lists; `dir` picks it. */
function importListed(dir, progress) {
  const src = launcherInstances().find(p => p.dir === dir);
  if (!src) throw new Error('That instance no longer exists.');
  return importApp(src, progress);
}

/** Imports an instance folder the user picked. */
function importFolder(dir, progress) {
  const src = readInstanceDir(dir);
  if (!src) throw new Error('That folder is not a Prism Launcher, MultiMC or CurseForge instance.');
  return importApp(src, progress);
}

// ---------- pack updates ----------

/** The newest version of the pack an instance came from, or null when it is current or unknown. */
async function packUpdate(instId, key) {
  const pack = instances.get(instId).pack;
  if (!pack?.project) return null;
  const versions = pack.source === 'curseforge' ? await curseforgeVersions(key, pack.project) : await modrinthVersions(pack.project);
  // betas are not offered as updates
  const latest = versions.find(v => v.release !== false);
  if (!latest) return null;
  // instances made before the version id was stored only know the version number
  const current = pack.versionId ? pack.versionId === latest.id : latest.number === pack.version;
  return current ? null : { id: latest.id, name: latest.name };
}

/**
 * Updates a pack: installs the newest version, carries over worlds, screenshots, options, the server list,
 * the instance settings and the mods the user added, then moves the old instance to the recycle bin.
 */
async function updatePack(instId, progress, key) {
  const old = instances.get(instId);
  const u = await packUpdate(instId, key);
  if (!u) throw new Error('This pack is up to date.');
  const r = await installRemote({ source: old.pack.source, project: old.pack.project, version: u.id, name: old.name, icon: old.pack.source && old.icon?.startsWith('https://') ? old.icon : null }, progress, key);
  for (const name of ['saves', 'screenshots', 'options.txt', 'servers.dat']) {
    await fsp.cp(path.join(old.gameDir, name), path.join(r.inst.gameDir, name), { recursive: true, force: true }).catch(() => {});
  }
  // shortcut: only packs installed from 0.4.2 on (and from Modrinth) list their files; for others added mods are not carried over
  if (Array.isArray(old.pack.files)) {
    const added = Object.fromEntries(Object.entries(old.modrinth || {}).filter(([, f]) => !old.pack.files.includes(f)));
    for (const e of await fsp.readdir(old.modsDir).catch(() => [])) {
      if (!old.pack.files.includes(e.replace(/\.disabled$/, ''))) await fsp.copyFile(path.join(old.modsDir, e), path.join(r.inst.modsDir, e)).catch(() => {});
    }
    await instances.update(r.inst.id, { modrinth: { ...instances.get(r.inst.id).modrinth, ...added } });
  }
  const keep = ['memoryMin', 'memoryMax', 'javaPath', 'jvmArgs', 'width', 'height', 'group', 'playTime', 'lastPlayed', 'qclient', 'qtiers', 'stats', 'lastServer'];
  await instances.update(r.inst.id, Object.fromEntries(keep.map(k => [k, old[k]])));
  await instances.remove(old.id);
  return { ...r, inst: instances.get(r.inst.id) };
}

// ---------- entry points ----------

/** Installs a pack file from disk. The format is detected from its contents. */
async function importFile(file, opts, progress, key) {
  progress({ text: 'Reading the pack' });
  let zip;
  try { zip = new AdmZip(file); } catch { throw new Error('That file is not a zip archive.'); }
  try {
    if (zip.getEntry('modrinth.index.json')) return await installMrpack(zip, opts, progress);
    if (zip.getEntry('manifest.json')) return await installCfPack(zip, opts, progress, key);
    throw new Error('Not a modpack: expected a Modrinth .mrpack or a CurseForge .zip.');
  } finally {
    progress({ text: '', done: true });
  }
}

/** Downloads one pack version (from `modrinthVersions` or `curseforgeVersions`) and installs it. */
async function installRemote({ source, project, version, name, icon }, progress, key) {
  const versions = source === 'curseforge' ? await curseforgeVersions(key, project) : await modrinthVersions(project);
  const v = versions.find(x => x.id === version) || versions[0];
  if (!v) throw new Error('This pack has no version qlauncher can run.');
  progress({ text: `Downloading ${v.file.filename}` });
  const dest = path.join(paths.cache, 'packs', `${source}-${v.id}-${path.basename(v.file.filename)}`);
  await net.download(v.file.url, dest, { sha1: v.file.sha1, size: v.file.size, headers: source === 'curseforge' ? curseforge.fileHeaders(key, v.file.url) : {} });
  return importFile(dest, { name, icon, project, versionId: v.id }, progress, key);
}

module.exports = { modrinthVersions, curseforgeVersions, importFile, installRemote, exportMrpack, launcherInstances, readInstanceDir, importListed, importFolder, packUpdate, updatePack };
