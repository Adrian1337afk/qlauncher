// qclient integration: keeps qclient, Fabric API and Mod Menu in every instance that has
// qclient switched on, so a qclient instance works out of the box (the NoRisk-style part).
const fs = require('fs');
const fsp = require('fs/promises');
const path = require('path');
const { app } = require('electron');
const paths = require('./paths');
const net = require('./net');
const modrinth = require('./modrinth');
const instances = require('./instances');

const REPO = 'Adrian1337afk/qclient';
const KNOWN_VERSIONS = ['1.21.11', '26.3'];
const COMPANIONS = ['fabric-api', 'modmenu'];

/** The qclient source checkout next to qlauncher (dev setups), or the one set in Settings. */
function repoDir(settings) {
  return settings.qclientRepo || path.resolve(app.getAppPath(), '..', 'qclient');
}

function supportedVersions(settings) {
  const set = new Set(KNOWN_VERSIONS);
  try {
    for (const v of fs.readdirSync(path.join(repoDir(settings), 'versions'))) set.add(v);
  } catch { /* no local checkout */ }
  return [...set];
}

function localBuild(settings, mc) {
  const dir = path.join(repoDir(settings), 'versions', mc, 'build', 'libs');
  let files = [];
  try { files = fs.readdirSync(dir); } catch { return null; }
  const jar = files
    .filter(f => /^qclient-.*\.jar$/.test(f) && !/-(sources|dev)\.jar$/.test(f))
    .map(f => ({ f, t: fs.statSync(path.join(dir, f)).mtimeMs }))
    .sort((a, b) => b.t - a.t)[0];
  return jar ? path.join(dir, jar.f) : null;
}

async function releaseBuild(mc) {
  const rel = await net.getJson(`https://api.github.com/repos/${REPO}/releases/latest`, {
    headers: { Accept: 'application/vnd.github+json' },
  }).catch(() => null);
  const asset = rel?.assets?.find(a => a.name.endsWith(`+${mc}.jar`));
  if (!asset) return null;
  const dest = path.join(paths.cache, 'qclient', asset.name);
  await net.download(asset.browser_download_url, dest, { size: asset.size });
  return dest;
}

/** qclient jars shipped inside the packaged app (resources/qclient). */
function bundled(mc) {
  if (!app.isPackaged) return null;
  const dir = path.join(process.resourcesPath, 'qclient');
  let files = [];
  try { files = fs.readdirSync(dir); } catch { return null; }
  const f = files.find(x => x.endsWith(`+${mc}.jar`));
  return f ? path.join(dir, f) : null;
}

/** Path of a qclient jar for `mc`, or null when none is available. */
async function findJar(settings, mc) {
  if (settings.qclientJar && fs.existsSync(settings.qclientJar)) return settings.qclientJar;
  return localBuild(settings, mc) || bundled(mc) || (await releaseBuild(mc));
}

async function status(settings, mc) {
  const supported = supportedVersions(settings).includes(mc);
  const local = localBuild(settings, mc) || bundled(mc) || (settings.qclientJar && fs.existsSync(settings.qclientJar) ? settings.qclientJar : null);
  return { supported, jar: local, repo: repoDir(settings) };
}

/** Makes sure the instance has qclient and its companion mods. Never throws: returns warnings. */
async function ensure(inst, settings, log) {
  const warnings = [];
  if (!inst.qclient || inst.loader !== 'fabric') return warnings;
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

  const jar = await findJar(settings, inst.mcVersion).catch(() => null);
  if (!jar) {
    warnings.push(`No qclient build for ${inst.mcVersion}. Build it (gradlew build in ${repoDir(settings)}) or pick a jar in Settings.`);
    return warnings;
  }
  const target = path.join(inst.modsDir, 'qclient.jar');
  for (const f of await fsp.readdir(inst.modsDir)) {
    if (/^qclient.*\.jar$/i.test(f) && f !== 'qclient.jar') await fsp.rm(path.join(inst.modsDir, f), { force: true });
  }
  const src = await fsp.stat(jar);
  const dst = await fsp.stat(target).catch(() => null);
  if (!dst || dst.size !== src.size || dst.mtimeMs < src.mtimeMs) {
    await fsp.copyFile(jar, target);
    log(`qclient: using ${path.basename(jar)}`);
  }
  return warnings;
}

module.exports = { supportedVersions, ensure, status, repoDir };
