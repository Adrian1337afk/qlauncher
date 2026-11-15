// Modpacks: Modrinth (.mrpack) and CurseForge (.zip with manifest.json).
// A pack becomes a normal instance. Only Fabric and vanilla packs are supported.
const fsp = require('fs/promises');
const path = require('path');
const AdmZip = require('adm-zip');
const paths = require('./paths');
const net = require('./net');
const instances = require('./instances');
const curseforge = require('./curseforge');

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

const UNSUPPORTED = 'qlauncher runs Fabric and vanilla packs only.';

// ---------- Modrinth ----------

async function modrinthVersions(project) {
  const list = await net.getJson(`${MR}/project/${encodeURIComponent(project)}/version?loaders=${encodeURIComponent('["fabric"]')}`);
  return list.map(v => {
    const f = v.files.find(x => x.primary) || v.files[0];
    return { id: v.id, name: `${v.version_number} · ${v.game_versions.slice(-1)[0] || ''}`, file: { url: f.url, filename: f.filename, sha1: f.hashes?.sha1, size: f.size } };
  });
}

async function installMrpack(zip, opts, progress) {
  const idx = readJsonEntry(zip, 'modrinth.index.json');
  if (!idx) throw new Error('Not a Modrinth pack: modrinth.index.json is missing.');
  if (idx.game !== 'minecraft') throw new Error('This pack is not for Minecraft.');
  const dep = idx.dependencies || {};
  const other = ['forge', 'neoforge', 'quilt-loader'].find(k => dep[k]);
  if (other) throw new Error(`This pack needs ${other.replace('-loader', '')}. ${UNSUPPORTED}`);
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
    name: opts.name || idx.name, mcVersion: dep.minecraft, loader: dep['fabric-loader'] ? 'fabric' : 'vanilla',
    loaderVersion: dep['fabric-loader'] || null, icon: opts.icon || null,
    pack: { source: 'modrinth', name: idx.name, version: idx.versionId || null, project: opts.project || null },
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
  if (loader && loader !== 'fabric') throw new Error(`This pack needs ${loader}. ${UNSUPPORTED}`);

  const wanted = (man.files || []).filter(f => f.required !== false);
  progress({ text: 'Asking CurseForge for the pack files' });
  const files = wanted.length ? await curseforge.filesById(key, wanted.map(f => f.fileID)) : [];
  const mods = wanted.length ? await curseforge.modsById(key, [...new Set(wanted.map(f => f.projectID))]) : [];
  const modOf = new Map(mods.map(m => [m.id, m]));
  const missing = wanted.length - files.length;

  const inst = await instances.create({
    name: opts.name || man.name, mcVersion: man.minecraft.version, loader: loader ? 'fabric' : 'vanilla',
    loaderVersion: loaderVersion || null, icon: opts.icon || null,
    pack: { source: 'curseforge', name: man.name, version: man.version || null, project: opts.project || null },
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
      tasks.push(() => net.download(f.downloadUrl, inside(inst.gameDir, path.join(folder, fileName)), { sha1: curseforge.sha1Of(f), size: f.fileLength }));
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
  if (!v) throw new Error('This pack has no Fabric version.');
  progress({ text: `Downloading ${v.file.filename}` });
  const dest = path.join(paths.cache, 'packs', `${source}-${v.id}-${path.basename(v.file.filename)}`);
  await net.download(v.file.url, dest, { sha1: v.file.sha1, size: v.file.size });
  return importFile(dest, { name, icon, project }, progress, key);
}

module.exports = { modrinthVersions, curseforgeVersions, importFile, installRemote };
