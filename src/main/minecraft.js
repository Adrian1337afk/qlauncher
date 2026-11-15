// Minecraft version metadata, game file installation and launch command building.
// Supports vanilla (all versions with a Mojang manifest entry) and Fabric via meta.fabricmc.net.
const fs = require('fs');
const fsp = require('fs/promises');
const path = require('path');
const AdmZip = require('adm-zip');
const paths = require('./paths');
const net = require('./net');
const { readJson, writeJson } = require('./store');

const MANIFEST = 'https://piston-meta.mojang.com/mc/game/version_manifest_v2.json';
const FABRIC_META = 'https://meta.fabricmc.net/v2';
// Quilt serves the same routes and the same profile format
const QUILT_META = 'https://meta.quiltmc.org/v3';
const metaOf = kind => (kind === 'quilt' ? QUILT_META : FABRIC_META);
const RESOURCES = 'https://resources.download.minecraft.net';

const OS_NAME = { win32: 'windows', darwin: 'osx', linux: 'linux' }[process.platform];

// ---------- metadata ----------

let manifestCache = null;
async function manifest(force = false) {
  if (manifestCache && !force) return manifestCache;
  const file = path.join(paths.versions, 'version_manifest_v2.json');
  try {
    manifestCache = await net.getJson(MANIFEST);
    await writeJson(file, manifestCache);
  } catch (e) {
    manifestCache = readJson(file, null); // offline: last known manifest
    if (!manifestCache) throw e;
  }
  return manifestCache;
}

async function vanillaJson(id) {
  const file = path.join(paths.versions, id, `${id}.json`);
  const m = await manifest().catch(() => null);
  const entry = m?.versions.find(v => v.id === id);
  if (entry) await net.download(entry.url, file, { sha1: entry.sha1 });
  const json = readJson(file, null);
  if (!json) throw new Error(`Unknown Minecraft version ${id}`);
  return json;
}

/** Loader builds for a game version, newest first. `kind` is 'fabric' or 'quilt'. */
async function fabricLoaders(game, kind = 'fabric') {
  if (kind === 'forge' || kind === 'neoforge') return require('./forge').versions(kind, game);
  const list = await net.getJson(`${metaOf(kind)}/versions/loader/${encodeURIComponent(game)}`);
  // Quilt has no stable flag: its pre-releases carry a suffix
  return list.map(l => ({ version: l.loader.version, stable: l.loader.stable ?? !/-/.test(l.loader.version) }));
}

async function fabricGames() {
  const list = await net.getJson(`${FABRIC_META}/versions/game`);
  return list.map(g => g.version);
}

async function fabricJson(game, loader, kind = 'fabric') {
  const id = `${kind}-loader-${loader}-${game}`;
  const file = path.join(paths.versions, id, `${id}.json`);
  if (!fs.existsSync(file)) {
    const json = await net.getJson(`${metaOf(kind)}/versions/loader/${encodeURIComponent(game)}/${encodeURIComponent(loader)}/profile/json`);
    await writeJson(file, json);
  }
  return readJson(file, null);
}

/** Full version JSON for an instance, with Fabric merged on top of vanilla. */
async function resolveVersion(inst) {
  const base = await vanillaJson(inst.mcVersion);
  if (inst.loader === 'forge' || inst.loader === 'neoforge') {
    const forge = require('./forge');
    let v = inst.loaderVersion;
    if (!v) {
      const list = await forge.versions(inst.loader, inst.mcVersion);
      v = (list.find(l => l.stable) || list[0])?.version;
      if (!v) throw new Error(`${inst.loader} has no build for Minecraft ${inst.mcVersion}.`);
    }
    const profile = await forge.versionJson(inst.loader, inst.mcVersion, v);
    return { ...merge(base, profile), forge: profile.forge };
  }
  if (inst.loader !== 'fabric' && inst.loader !== 'quilt') return base;
  let loader = inst.loaderVersion;
  if (!loader) {
    const loaders = await fabricLoaders(inst.mcVersion, inst.loader);
    loader = (loaders.find(l => l.stable) || loaders[0])?.version;
    if (!loader) throw new Error(`${inst.loader === 'quilt' ? 'Quilt' : 'Fabric'} does not support ${inst.mcVersion} yet.`);
  }
  const fab = await fabricJson(inst.mcVersion, loader, inst.loader);
  return merge(base, fab);
}

function merge(parent, child) {
  const key = lib => {
    const [g, a, , c] = lib.name.split(':');
    return `${g}:${a}${c ? `:${c}` : ''}`;
  };
  const childKeys = new Set(child.libraries.map(key));
  return {
    ...parent,
    id: child.id,
    mainClass: child.mainClass || parent.mainClass,
    libraries: [...child.libraries, ...parent.libraries.filter(l => !childKeys.has(key(l)))],
    arguments: parent.arguments
      ? {
          game: [...(parent.arguments.game || []), ...(child.arguments?.game || [])],
          jvm: [...(parent.arguments.jvm || []), ...(child.arguments?.jvm || [])],
        }
      : undefined,
    minecraftArguments: child.minecraftArguments || parent.minecraftArguments,
    clientJarId: parent.id,
  };
}

// ---------- rules & libraries ----------

function ruleMatches(rule, features) {
  if (rule.os) {
    if (rule.os.name && rule.os.name !== OS_NAME) return false;
    if (rule.os.arch && rule.os.arch === 'x86' && process.arch !== 'ia32') return false;
  }
  if (rule.features) {
    for (const [k, v] of Object.entries(rule.features)) if (!!features[k] !== v) return false;
  }
  return true;
}

function allowed(rules, features = {}) {
  if (!rules || !rules.length) return true;
  let ok = false;
  for (const r of rules) if (ruleMatches(r, features)) ok = r.action === 'allow';
  return ok;
}

function mavenPath(name) {
  let [coords, ext = 'jar'] = name.split('@');
  const [group, artifact, version, classifier] = coords.split(':');
  const file = `${artifact}-${version}${classifier ? `-${classifier}` : ''}.${ext}`;
  return path.posix.join(...group.split('.'), artifact, version, file);
}

/** Libraries for this OS as { path, url, sha1, size, natives } download jobs. */
function libraryJobs(version) {
  const jobs = [];
  const arch = process.arch === 'ia32' ? '32' : '64';
  for (const lib of version.libraries) {
    if (!allowed(lib.rules)) continue;
    const art = lib.downloads?.artifact;
    if (art?.url) {
      jobs.push({ path: art.path || mavenPath(lib.name), url: art.url, sha1: art.sha1, size: art.size });
    } else if (art?.path) {
      jobs.push({ path: art.path, url: null }); // no download: the Forge installer step makes this file
    } else if (!lib.downloads && lib.url !== undefined) {
      const rel = mavenPath(lib.name);
      const base = lib.url || 'https://libraries.minecraft.net/';
      jobs.push({ path: rel, url: base.replace(/\/?$/, '/') + rel, sha1: lib.sha1, size: lib.size });
    } else if (!lib.downloads && !lib.natives) {
      const rel = mavenPath(lib.name);
      jobs.push({ path: rel, url: `https://libraries.minecraft.net/${rel}`, sha1: lib.sha1, size: lib.size });
    }
    const nativeKey = lib.natives?.[OS_NAME];
    if (nativeKey) {
      const cls = lib.downloads?.classifiers?.[nativeKey.replace('${arch}', arch)];
      if (cls) jobs.push({ path: cls.path, url: cls.url, sha1: cls.sha1, size: cls.size, natives: true, exclude: lib.extract?.exclude || [] });
    }
  }
  return jobs;
}

// ---------- install ----------

/** Downloads everything the instance needs. `progress({text, current, total})`. */
async function install(inst, progress) {
  progress({ text: `Resolving ${inst.mcVersion}${inst.loader === 'vanilla' ? '' : ` + ${inst.loader}`}` });
  const version = await resolveVersion(inst);
  const clientId = version.clientJarId || version.id;

  const jobs = [];
  const client = version.downloads?.client;
  const clientJar = path.join(paths.versions, clientId, `${clientId}.jar`);
  if (client) jobs.push(() => net.download(client.url, clientJar, { sha1: client.sha1, size: client.size }));

  const libs = libraryJobs(version);
  for (const l of libs.filter(x => x.url)) {
    jobs.push(() => net.download(l.url, path.join(paths.libraries, l.path), { sha1: l.sha1, size: l.size }));
  }

  const logging = version.logging?.client;
  if (logging?.file) {
    jobs.push(() => net.download(logging.file.url, path.join(paths.assets, 'log_configs', logging.file.id), { sha1: logging.file.sha1 }));
  }

  // asset index + objects
  const ai = version.assetIndex;
  const indexFile = path.join(paths.assets, 'indexes', `${ai.id}.json`);
  await net.download(ai.url, indexFile, { sha1: ai.sha1 });
  const index = readJson(indexFile, { objects: {} });
  const seen = new Set();
  for (const obj of Object.values(index.objects)) {
    if (seen.has(obj.hash)) continue;
    seen.add(obj.hash);
    const rel = `${obj.hash.slice(0, 2)}/${obj.hash}`;
    jobs.push(() => net.download(`${RESOURCES}/${rel}`, path.join(paths.assets, 'objects', rel), { size: obj.size }));
  }

  progress({ text: 'Downloading game files', current: 0, total: jobs.length });
  await net.pool(jobs, 24, (done, total) => progress({ text: 'Downloading game files', current: done, total }));

  // legacy asset layouts
  if (index.virtual || index.map_to_resources) {
    const target = index.map_to_resources
      ? path.join(inst.gameDir, 'resources')
      : path.join(paths.assets, 'virtual', ai.id);
    for (const [name, obj] of Object.entries(index.objects)) {
      const dest = path.join(target, name);
      if (fs.existsSync(dest)) continue;
      await fsp.mkdir(path.dirname(dest), { recursive: true });
      await fsp.copyFile(path.join(paths.assets, 'objects', obj.hash.slice(0, 2), obj.hash), dest);
    }
  }

  // legacy natives (pre-1.19 versions ship them as separate classifier jars)
  const nativesDir = path.join(paths.versions, version.id, 'natives');
  await fsp.mkdir(nativesDir, { recursive: true });
  for (const l of libs.filter(x => x.natives)) {
    const zip = new AdmZip(path.join(paths.libraries, l.path));
    for (const e of zip.getEntries()) {
      if (e.isDirectory || l.exclude.some(x => e.entryName.startsWith(x)) || e.entryName.startsWith('META-INF')) continue;
      const dest = path.join(nativesDir, e.entryName);
      if (!fs.existsSync(dest)) {
        await fsp.mkdir(path.dirname(dest), { recursive: true });
        await fsp.writeFile(dest, e.getData());
      }
    }
  }

  // Forge expects the game jar under its own version name, as the official launcher stores it
  let gameJar = clientJar;
  if (version.forge) {
    gameJar = path.join(paths.versions, version.id, `${version.id}.jar`);
    if (!fs.existsSync(gameJar)) await fsp.copyFile(clientJar, gameJar);
  }
  return { version, clientJar: gameJar, vanillaJar: clientJar, nativesDir, libs };
}

// ---------- launch arguments ----------

function substitute(str, vars) {
  return str.replace(/\$\{([^}]+)\}/g, (m, k) => (vars[k] !== undefined ? vars[k] : m));
}

function collect(args, vars, features) {
  const out = [];
  for (const a of args || []) {
    if (typeof a === 'string') { out.push(substitute(a, vars)); continue; }
    if (!allowed(a.rules, features)) continue;
    const vals = Array.isArray(a.value) ? a.value : [a.value];
    for (const v of vals) out.push(substitute(v, vars));
  }
  return out;
}

/** Builds the java argument list for a prepared instance. */
function buildArgs({ inst, account, installed, settings, server }) {
  const { version, clientJar, nativesDir, libs } = installed;
  const sep = path.delimiter;
  const cp = [...new Set(libs.filter(l => !l.natives && (l.url || fs.existsSync(path.join(paths.libraries, l.path)))).map(l => path.join(paths.libraries, l.path)))];
  cp.push(clientJar);

  const ai = version.assetIndex;
  const width = inst.width || settings.width;
  const height = inst.height || settings.height;
  const features = { has_custom_resolution: !!(width && height), is_quick_play_multiplayer: !!server };

  const vars = {
    auth_player_name: account.name,
    version_name: version.id,
    game_directory: inst.gameDir,
    quickPlayMultiplayer: server,
    assets_root: paths.assets,
    game_assets: path.join(paths.assets, 'virtual', ai.id),
    assets_index_name: ai.id,
    auth_uuid: account.uuid.replace(/-/g, ''),
    auth_access_token: account.accessToken || '0',
    auth_session: `token:${account.accessToken || '0'}:${account.uuid.replace(/-/g, '')}`,
    auth_xuid: account.xuid || '0',
    clientid: '0',
    user_type: account.type === 'microsoft' ? 'msa' : 'legacy',
    user_properties: '{}',
    version_type: 'qlauncher',
    natives_directory: nativesDir,
    launcher_name: 'qlauncher',
    launcher_version: '0.1.0',
    classpath: cp.join(sep),
    classpath_separator: sep,
    library_directory: paths.libraries,
    resolution_width: String(width || 854),
    resolution_height: String(height || 480),
  };

  let jvm;
  let game;
  if (version.arguments) {
    jvm = collect(version.arguments.jvm, vars, features);
    game = collect(version.arguments.game, vars, features);
  } else {
    jvm = collect(['-Djava.library.path=${natives_directory}', '-cp', '${classpath}'], vars, features);
    game = substitute(version.minecraftArguments || '', vars).split(' ').filter(Boolean);
    if (features.has_custom_resolution) game.push('--width', vars.resolution_width, '--height', vars.resolution_height);
  }

  // versions before 1.20 have no quick play: they take --server and --port
  // shortcut: no SRV lookup here, so old versions need the real host and port of servers that rely on SRV records
  if (server && !game.includes('--quickPlayMultiplayer')) {
    const [host, port = '25565'] = server.split(':');
    game.push('--server', host, '--port', port);
  }

  const logging = version.logging?.client;
  if (logging?.file) {
    jvm.push(logging.argument.replace('${path}', path.join(paths.assets, 'log_configs', logging.file.id)));
  }

  const minMem = inst.memoryMin || settings.memoryMin || 512;
  const maxMem = inst.memoryMax || settings.memoryMax || 4096;
  const extra = `${settings.jvmArgs || ''} ${inst.jvmArgs || ''}`.trim().split(/\s+/).filter(Boolean);

  return [...jvm, `-Xms${minMem}M`, `-Xmx${maxMem}M`, ...extra, version.mainClass, ...game];
}

module.exports = { mavenPath, manifest, vanillaJson, fabricLoaders, fabricGames, resolveVersion, install, buildArgs };
