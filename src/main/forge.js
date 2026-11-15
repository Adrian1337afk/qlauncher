// Forge and NeoForge. Both ship an installer jar: it holds the version profile and a list of
// "processors" (small Java programs) that build the patched game once. qlauncher runs them itself.
const fs = require('fs');
const fsp = require('fs/promises');
const path = require('path');
const { spawn } = require('child_process');
const AdmZip = require('adm-zip');
const paths = require('./paths');
const net = require('./net');
const { readJson, writeJson } = require('./store');
const { mavenPath } = require('./minecraft');

const MAVEN = { forge: 'https://maven.minecraftforge.net/', neoforge: 'https://maven.neoforged.net/releases/' };
const ARTIFACT = { forge: 'net/minecraftforge/forge', neoforge: 'net/neoforged/neoforge' };

const text = async url => {
  const res = await fetch(url, { headers: { 'User-Agent': net.UA }, signal: AbortSignal.timeout(20000) });
  if (!res.ok) throw new Error(`${new URL(url).hostname} answered ${res.status}.`);
  return res.text();
};
const numeric = (a, b) => a.localeCompare(b, undefined, { numeric: true });

/** Loader builds for a game version, newest first: [{ version, stable }]. */
async function versions(kind, mc) {
  const all = [...(await text(`${MAVEN[kind]}${ARTIFACT[kind]}/maven-metadata.xml`)).matchAll(/<version>([^<]+)<\/version>/g)].map(m => m[1]);
  if (kind === 'neoforge') {
    // NeoForge 21.1.x is for Minecraft 1.21.1, 20.4.x for 1.20.4; year-style game versions keep their number
    const prefix = mc.startsWith('1.') ? `${mc.slice(2)}${mc.split('.').length === 2 ? '.0' : ''}.` : `${mc}.`;
    return all.filter(v => v.startsWith(prefix)).sort(numeric).reverse().map(v => ({ version: v, stable: !/alpha|beta/.test(v) }));
  }
  const promos = (await net.getJson('https://files.minecraftforge.net/net/minecraftforge/forge/promotions_slim.json').catch(() => ({}))).promos || {};
  const good = [promos[`${mc}-recommended`], promos[`${mc}-latest`]].filter(Boolean);
  return all.filter(v => v.startsWith(`${mc}-`)).sort(numeric).reverse()
    .map(v => ({ version: v, stable: good.some(g => v === `${mc}-${g}` || v.startsWith(`${mc}-${g}-`)) }));
}

/** The maven version of a build. Packs and other launchers name Forge builds without the game version ("47.2.0"). */
function fullVersion(kind, mc, v) {
  // shortcut: old Forge builds with a suffix ("1.8.9-11.15.1.2318-1.8.9") must be given in full, as the loader list shows them
  return kind === 'forge' && !v.startsWith(`${mc}-`) ? `${mc}-${v}` : v;
}
const shortVersion = (kind, mc, v) => (kind === 'forge' && v.startsWith(`${mc}-`) ? v.slice(mc.length + 1) : v);

/** Downloads the installer jar (checked against the checksum the maven serves) and returns its path. */
async function installer(kind, v) {
  if (!/^[\w.+-]+$/.test(v)) throw new Error('Bad loader version.');
  const name = `${kind === 'forge' ? 'forge' : 'neoforge'}-${v}-installer.jar`;
  const url = `${MAVEN[kind]}${ARTIFACT[kind]}/${v}/${name}`;
  const dest = path.join(paths.cache, 'forge', name);
  if (!await net.exists(dest)) {
    const sha1 = (await text(`${url}.sha1`).catch(() => '')).trim();
    await net.download(url, dest, /^[0-9a-f]{40}$/.test(sha1) ? { sha1 } : {}).catch(e => {
      throw new Error(e.status === 404 ? `${kind} ${v} has no installer.` : e.message);
    });
  }
  return dest;
}

const entryJson = (zip, name) => { const e = zip.getEntry(name.replace(/^\//, '')); return e ? JSON.parse(e.getData().toString('utf8')) : null; };

/** The version profile from the installer, shaped like a Mojang version JSON (merged onto vanilla by the caller). */
async function versionJson(kind, mc, v) {
  const full = fullVersion(kind, mc, v);
  const file = path.join(paths.versions, `${kind}-${full}`, 'profile.json');
  const cached = readJson(file, null);
  if (cached) return cached;
  const zip = new AdmZip(await installer(kind, full));
  const ip = entryJson(zip, 'install_profile.json');
  if (!ip) throw new Error('The installer has no install profile.');
  let json;
  if (ip.versionInfo) {
    // old format (Minecraft 1.12 and older): the profile sits inside, libraries are name + maven base
    json = ip.versionInfo;
    json.libraries = json.libraries.filter(l => l.clientreq !== false).map(l => {
      // the Forge jar itself comes out of the installer, not from a download
      if (l.name === ip.install.path) return { name: l.name, downloads: { artifact: { path: mavenPath(l.name), url: '' } } };
      return { name: l.name, ...(l.url ? { url: l.url.replace(/^http:\/\/files\.minecraftforge\.net\/maven\/?/, MAVEN.forge) } : {}) };
    });
  } else {
    json = entryJson(zip, ip.json || 'version.json');
    if (!json) throw new Error('The installer has no version profile.');
  }
  json.forge = { kind, version: full };
  await writeJson(file, json);
  return json;
}

function run(javaPath, args, log) {
  return new Promise((resolve, reject) => {
    const proc = spawn(javaPath, args, { cwd: paths.root, windowsHide: true });
    let tail = '';
    const take = chunk => { tail = (tail + chunk).slice(-4000); };
    proc.stdout.on('data', take);
    proc.stderr.on('data', take);
    proc.on('error', reject);
    proc.on('exit', code => {
      if (code === 0) return resolve();
      for (const l of tail.split(/\r?\n/).slice(-15)) log(l);
      reject(new Error('A loader setup step failed. The log has the details.'));
    });
  });
}

/**
 * Finishes the install once per build: unpacks what the installer carries and runs its processors.
 * `version` is the merged version JSON, `vanillaJar` the untouched client jar.
 */
async function ensure({ version, vanillaJar, mcVersion, javaPath }, progress, log) {
  const { kind, version: full } = version.forge;
  const marker = path.join(paths.versions, `${kind}-${full}`, 'installed.json');
  if (readJson(marker, null)) return;
  progress({ text: `Setting up ${kind} ${full}` });
  const file = await installer(kind, full);
  const zip = new AdmZip(file);
  const ip = entryJson(zip, 'install_profile.json');
  const lib = coords => path.join(paths.libraries, mavenPath(coords));
  const unpack = async (name, dest) => {
    const e = zip.getEntry(name.replace(/^\//, ''));
    if (!e) return false;
    await fsp.mkdir(path.dirname(dest), { recursive: true });
    await fsp.writeFile(dest, e.getData());
    return true;
  };

  if (ip.versionInfo) {
    if (!await unpack(ip.install.filePath, lib(ip.install.path))) throw new Error('The installer does not contain the Forge jar.');
    await writeJson(marker, { at: Date.now() });
    return;
  }

  // libraries the processors and the game need: carried in the installer, or downloaded
  const jobs = [];
  for (const l of [...(ip.libraries || []), ...version.libraries]) {
    const art = l.downloads?.artifact;
    if (!art?.path) continue;
    const dest = path.join(paths.libraries, art.path);
    if (!path.resolve(dest).startsWith(paths.libraries + path.sep)) throw new Error(`Unsafe library path: ${art.path}`);
    if (await unpack(`maven/${art.path}`, dest)) continue;
    if (art.url) jobs.push(() => net.download(art.url, dest, { sha1: art.sha1, size: art.size }));
  }
  await net.pool(jobs, 12, (current, total) => progress({ text: `Downloading ${kind} libraries`, current, total }));

  const data = { SIDE: 'client', MINECRAFT_JAR: vanillaJar, MINECRAFT_VERSION: mcVersion, ROOT: paths.root, INSTALLER: file, LIBRARY_DIR: paths.libraries };
  for (const [k, v] of Object.entries(ip.data || {})) {
    const val = v.client;
    if (/^\[.*\]$/.test(val)) data[k] = lib(val.slice(1, -1));
    else if (/^'.*'$/.test(val)) data[k] = val.slice(1, -1);
    else {
      data[k] = path.join(paths.cache, 'forge', `${kind}-${full}`, path.basename(val));
      await unpack(val, data[k]);
    }
  }

  const steps = (ip.processors || []).filter(p => !p.sides || p.sides.includes('client'));
  for (const [n, p] of steps.entries()) {
    progress({ text: `Setting up ${kind} (step ${n + 1} of ${steps.length})`, current: n, total: steps.length });
    const jar = lib(p.jar);
    const main = /^Main-Class:\s*(\S+)/m.exec(new AdmZip(jar).readAsText('META-INF/MANIFEST.MF'))?.[1];
    if (!main) throw new Error(`Setup tool ${p.jar} has no main class.`);
    const args = p.args.map(a => (/^\[.*\]$/.test(a) ? lib(a.slice(1, -1)) : a.replace(/\{(\w+)\}/g, (m, k) => data[k] ?? m)));
    await run(javaPath, ['-cp', [jar, ...p.classpath.map(lib)].join(path.delimiter), main, ...args], log);
  }
  await writeJson(marker, { at: Date.now() });
}

module.exports = { versions, versionJson, ensure, fullVersion, shortVersion, KINDS: Object.keys(MAVEN) };
