// Modrinth search and install, including required dependencies.
const fsp = require('fs/promises');
const path = require('path');
const net = require('./net');
const instances = require('./instances');

const API = 'https://api.modrinth.com/v2';

async function search({ query = '', mcVersion, loader, offset = 0, type = 'mod' }) {
  const facets = [[`project_type:${type}`]];
  if (mcVersion) facets.push([`versions:${mcVersion}`]);
  if (loader && (type === 'mod' || type === 'modpack')) facets.push([`categories:${loader}`]);
  const qs = new URLSearchParams({
    query, offset: String(offset), limit: '20', index: query ? 'relevance' : 'downloads', facets: JSON.stringify(facets),
  });
  const r = await net.getJson(`${API}/search?${qs}`);
  return {
    total: r.total_hits,
    hits: r.hits.map(h => ({
      id: h.project_id, slug: h.slug, title: h.title, author: h.author, description: h.description,
      icon: h.icon_url || null, downloads: h.downloads, categories: h.display_categories || h.categories,
    })),
  };
}

const folderFor = type => ({ mod: 'mods', resourcepack: 'resourcepacks', shader: 'shaderpacks', datapack: 'datapacks' }[type] || 'mods');

/** Best version of `project` for the instance, or null. */
async function bestVersion(project, inst, type = 'mod') {
  const qs = new URLSearchParams({ game_versions: JSON.stringify([inst.mcVersion]) });
  // Quilt runs Fabric mods too
  if (type === 'mod') qs.set('loaders', JSON.stringify({ fabric: ['fabric'], quilt: ['quilt', 'fabric'], forge: ['forge'], neoforge: ['neoforge'] }[inst.loader] || ['minecraft']));
  if (type === 'datapack') qs.set('loaders', '["datapack"]');
  const versions = await net.getJson(`${API}/project/${encodeURIComponent(project)}/version?${qs}`);
  return versions.find(v => v.version_type === 'release') || versions[0] || null;
}

/**
 * Installs a project (and its required dependencies) into the instance.
 * Returns the list of installed titles/files.
 */
async function install(instId, project, type = 'mod', log = () => {}, seen = new Set()) {
  const inst = instances.get(instId);
  if (seen.has(project)) return [];
  seen.add(project);

  const v = await bestVersion(project, inst, type);
  if (!v) throw new Error(`No ${inst.loader} build of "${project}" for Minecraft ${inst.mcVersion}.`);
  const file = v.files.find(f => f.primary) || v.files[0];
  // the file name comes from the API: keep only its last part so it cannot leave the folder
  const filename = path.basename(String(file.filename));
  const dir = path.join(inst.gameDir, folderFor(type));
  const map = { ...(inst.modrinth || {}) };

  // replace an older file of the same project
  const old = map[v.project_id];
  if (old && old !== filename) await fsp.rm(path.join(dir, path.basename(String(old))), { force: true });

  log(`Installing ${filename}`);
  await net.download(file.url, path.join(dir, filename), { sha1: file.hashes?.sha1, size: file.size });
  if (type === 'mod') {
    map[v.project_id] = filename;
    await instances.update(instId, { modrinth: map });
  }

  const out = [filename];
  for (const dep of v.dependencies || []) {
    if (dep.dependency_type !== 'required' || !dep.project_id) continue;
    if (instances.get(instId).modrinth?.[dep.project_id]) continue;
    out.push(...await install(instId, dep.project_id, 'mod', log, seen));
  }
  return out;
}

/** Mods installed from Modrinth that have a newer file: [{ source, project, from, to, version }]. */
async function updates(instId) {
  const inst = instances.get(instId);
  const out = [];
  // shortcut: "newer" means the best release has another file name; a hand-installed beta can show as an update
  await net.pool(Object.entries(inst.modrinth || {}).map(([project, file]) => async () => {
    const v = await bestVersion(project, inst).catch(() => null);
    const to = v && path.basename(String((v.files.find(f => f.primary) || v.files[0]).filename));
    // a disabled or deleted mod is left alone
    if (to && to !== file && await net.exists(path.join(inst.modsDir, file))) out.push({ source: 'modrinth', project, from: file, to, version: v.version_number });
  }), 8);
  return out;
}

// client-side performance mods that are safe together
const PERFORMANCE = ['sodium', 'lithium', 'ferrite-core', 'entityculling', 'immediatelyfast', 'dynamic-fps'];

/** Installs the performance mods that exist for the instance's version. Returns { installed, skipped }. */
async function installPreset(instId, log = () => {}) {
  const installed = [];
  const skipped = [];
  for (const slug of PERFORMANCE) {
    try { installed.push(...await install(instId, slug, 'mod', log)); } catch { skipped.push(slug); }
  }
  return { installed, skipped };
}

/** Project ids already installed through Modrinth for this instance. */
function installedIds(instId) {
  return Object.keys(instances.get(instId).modrinth || {});
}

module.exports = { search, install, installPreset, updates, installedIds, bestVersion };
