// CurseForge search and install. The official API and file server need an API key, which is built into
// qlauncher. A build without one (no build/curseforge.key) hides CurseForge.
const fs = require('fs');
const fsp = require('fs/promises');
const path = require('path');
const { app } = require('electron');
const net = require('./net');
const instances = require('./instances');

/** qlauncher's own key, from the untracked file build/curseforge.key at build time; '' in builds without one. */
function builtinKey() {
  const dir = app.isPackaged ? process.resourcesPath : path.join(__dirname, '..', '..', 'build');
  try { return fs.readFileSync(path.join(dir, 'curseforge.key'), 'utf8').trim(); } catch { return ''; }
}

/** Headers for a CurseForge file download. The key only goes to CurseForge's own file servers. */
function fileHeaders(key, url) {
  const { protocol, hostname } = new URL(url);
  return key && protocol === 'https:' && /(^|\.)forgecdn\.net$/.test(hostname) ? { 'x-api-key': key } : {};
}

const API = 'https://api.curseforge.com/v1';
const GAME = 432; // Minecraft
const CLASS = { mod: 6, modpack: 4471, resourcepack: 12, shader: 6552 };
const FOLDER = { 6: 'mods', 12: 'resourcepacks', 6552: 'shaderpacks' };
// CurseForge's numbers for mod loaders; Quilt runs Fabric mods
const LOADER = { forge: 1, fabric: 4, quilt: 4, neoforge: 6 };

function headers(key) {
  if (!key) throw new Error('CurseForge is not available in this version of qlauncher yet.');
  return { 'x-api-key': key };
}

async function get(key, url) {
  try {
    return await net.getJson(`${API}${url}`, { headers: headers(key) });
  } catch (e) {
    if (e.status === 403) throw new Error("CurseForge rejected qlauncher's API key.");
    throw e;
  }
}
async function post(key, url, body) {
  try {
    return await net.postJson(`${API}${url}`, body, headers(key));
  } catch (e) {
    if (e.status === 403) throw new Error("CurseForge rejected qlauncher's API key.");
    throw e;
  }
}

async function search(key, { query = '', mcVersion, loader, offset = 0, type = 'mod' }) {
  const qs = new URLSearchParams({
    gameId: String(GAME), classId: String(CLASS[type] || CLASS.mod), searchFilter: query,
    sortField: query ? '1' : '2', sortOrder: 'desc', index: String(offset), pageSize: '20',
  });
  if (mcVersion) qs.set('gameVersion', mcVersion);
  if (LOADER[loader] && (type === 'mod' || type === 'modpack')) qs.set('modLoaderType', String(LOADER[loader]));
  const r = await get(key, `/mods/search?${qs}`);
  return {
    total: Math.min(r.pagination?.totalCount || 0, 10000),
    hits: r.data.map(m => ({
      id: String(m.id), slug: m.slug, title: m.name, author: m.authors?.[0]?.name || 'unknown', description: m.summary,
      icon: m.logo?.thumbnailUrl || null, downloads: m.downloadCount, categories: (m.categories || []).map(c => c.name),
      url: m.links?.websiteUrl || null,
    })),
  };
}

const sha1Of = f => f.hashes?.find(h => h.algo === 1)?.value;

/** Files of a project, newest first, optionally limited to a game version and a mod loader. */
async function files(key, modId, { mcVersion, loader } = {}) {
  const qs = new URLSearchParams({ pageSize: '50' });
  if (mcVersion) qs.set('gameVersion', mcVersion);
  if (LOADER[loader]) qs.set('modLoaderType', String(LOADER[loader]));
  const r = await get(key, `/mods/${modId}/files?${qs}`);
  return r.data.sort((a, b) => new Date(b.fileDate) - new Date(a.fileDate));
}

/**
 * Installs a project (and its required dependencies) into the instance.
 * Returns { installed: [file names], blocked: [{ name, url }] }; blocked files are ones whose
 * author does not allow downloads outside the CurseForge site and app.
 */
async function install(key, instId, modId, type = 'mod', log = () => {}, seen = new Set(), out = { installed: [], blocked: [] }) {
  modId = String(modId);
  if (seen.has(modId)) return out;
  seen.add(modId);
  const inst = instances.get(instId);
  const list = await files(key, modId, { mcVersion: inst.mcVersion, loader: type === 'mod' ? inst.loader : null });
  const file = list.find(f => f.releaseType === 1) || list[0];
  if (!file) throw new Error(`No ${type === 'mod' ? `${inst.loader} ` : ''}file of this project for Minecraft ${inst.mcVersion}.`);

  // the file name comes from the API: keep only its last part so it cannot leave the folder
  const fileName = path.basename(String(file.fileName));
  if (!file.downloadUrl) {
    const mod = (await get(key, `/mods/${modId}`)).data;
    out.blocked.push({ name: fileName, url: `${mod.links.websiteUrl}/files/${file.id}` });
  } else {
    const dir = path.join(inst.gameDir, FOLDER[CLASS[type]] || 'mods');
    const map = { ...(inst.curseforge || {}) };
    if (map[modId] && map[modId] !== fileName) await fsp.rm(path.join(dir, path.basename(String(map[modId]))), { force: true });
    log(`Installing ${fileName}`);
    await net.download(file.downloadUrl, path.join(dir, fileName), { sha1: sha1Of(file), size: file.fileLength, headers: fileHeaders(key, file.downloadUrl) });
    if (type === 'mod') {
      map[modId] = fileName;
      await instances.update(instId, { curseforge: map });
    }
    out.installed.push(fileName);
  }

  for (const dep of file.dependencies || []) {
    if (dep.relationType !== 3) continue; // 3 = required
    if (instances.get(instId).curseforge?.[String(dep.modId)]) continue;
    await install(key, instId, dep.modId, 'mod', log, seen, out);
  }
  return out;
}

/** Mods installed from CurseForge that have a newer file: [{ source, project, from, to }]. */
async function updates(key, instId) {
  const inst = instances.get(instId);
  const out = [];
  await net.pool(Object.entries(inst.curseforge || {}).map(([project, file]) => async () => {
    const list = await files(key, project, { mcVersion: inst.mcVersion, loader: inst.loader }).catch(() => []);
    const f = list.find(x => x.releaseType === 1) || list[0];
    const to = f && path.basename(String(f.fileName));
    if (to && to !== file && await net.exists(path.join(inst.modsDir, file))) out.push({ source: 'curseforge', project, from: file, to });
  }), 4);
  return out;
}

function installedIds(instId) {
  return Object.keys(instances.get(instId).curseforge || {});
}

/** Batch lookups used by modpack installs. */
async function filesById(key, fileIds) {
  const out = [];
  for (let i = 0; i < fileIds.length; i += 500) out.push(...(await post(key, '/mods/files', { fileIds: fileIds.slice(i, i + 500) })).data);
  return out;
}
async function modsById(key, modIds) {
  const out = [];
  for (let i = 0; i < modIds.length; i += 500) out.push(...(await post(key, '/mods', { modIds: modIds.slice(i, i + 500), filterPcOnly: true })).data);
  return out;
}

module.exports = { builtinKey, fileHeaders, search, files, install, updates, installedIds, filesById, modsById, sha1Of, FOLDER };
