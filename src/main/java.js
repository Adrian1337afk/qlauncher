// Java runtime handling: finds installed Javas and downloads Eclipse Temurin builds on demand,
// one per major version, into <data>/java/<major>.
const fs = require('fs');
const fsp = require('fs/promises');
const path = require('path');
const { execFile } = require('child_process');
const AdmZip = require('adm-zip');
const paths = require('./paths');
const net = require('./net');

const isWin = process.platform === 'win32';
const exe = isWin ? 'java.exe' : 'java';
const OS = { win32: 'windows', darwin: 'mac', linux: 'linux' }[process.platform];
const ARCH = { x64: 'x64', arm64: 'aarch64', ia32: 'x32' }[process.arch] || 'x64';

function findBin(dir, depth = 0) {
  if (depth > 4) return null;
  let entries;
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return null; }
  const direct = path.join(dir, 'bin', exe);
  if (fs.existsSync(direct)) return direct;
  for (const e of entries) {
    if (e.isDirectory()) {
      const r = findBin(path.join(dir, e.name), depth + 1);
      if (r) return r;
    }
  }
  return null;
}

/** Runs `java -version` and returns { major, version } or null. */
function probe(javaPath) {
  return new Promise(resolve => {
    execFile(javaPath, ['-version'], { timeout: 8000, windowsHide: true }, (err, stdout, stderr) => {
      if (err && !stderr) return resolve(null);
      const m = /version "([^"]+)"/.exec(stderr || stdout || '');
      if (!m) return resolve(null);
      const v = m[1];
      const parts = v.split(/[._-]/).map(Number);
      const major = parts[0] === 1 ? parts[1] : parts[0];
      resolve({ major, version: v });
    });
  });
}

/** Javas found on this machine (JAVA_HOME, PATH and the usual install folders). */
async function detectSystem() {
  const candidates = new Set();
  if (process.env.JAVA_HOME) candidates.add(path.join(process.env.JAVA_HOME, 'bin', exe));
  for (const dir of (process.env.PATH || '').split(path.delimiter)) {
    if (dir) candidates.add(path.join(dir, exe));
  }
  const roots = isWin
    ? [process.env.ProgramFiles, process.env['ProgramFiles(x86)']].filter(Boolean)
        .flatMap(p => ['Java', 'Eclipse Adoptium', 'Microsoft', 'Zulu', 'BellSoft', 'Amazon Corretto'].map(v => path.join(p, v)))
    : ['/usr/lib/jvm', '/Library/Java/JavaVirtualMachines', '/opt'];
  for (const r of roots) {
    let entries = [];
    try { entries = fs.readdirSync(r); } catch { continue; }
    for (const e of entries) {
      const bin = findBin(path.join(r, e), 2);
      if (bin) candidates.add(bin);
    }
  }
  const out = [];
  const seen = new Set();
  for (const c of candidates) {
    if (!fs.existsSync(c)) continue;
    let real;
    try { real = fs.realpathSync(c); } catch { real = c; }
    if (seen.has(real.toLowerCase())) continue;
    seen.add(real.toLowerCase());
    const info = await probe(real);
    if (info) out.push({ path: real, ...info, managed: false });
  }
  return out;
}

/** Javas qlauncher downloaded itself. */
async function listManaged() {
  const out = [];
  let dirs = [];
  try { dirs = await fsp.readdir(paths.java); } catch { return out; }
  for (const d of dirs) {
    const bin = findBin(path.join(paths.java, d), 0);
    if (bin) out.push({ path: bin, major: Number(d), version: d, managed: true });
  }
  return out;
}

/** Downloads Temurin `major` (JRE, falling back to JDK) and returns the java binary. */
async function install(major, progress) {
  const dir = path.join(paths.java, String(major));
  const existing = findBin(dir, 0);
  if (existing) return existing;

  let asset;
  for (const image of ['jre', 'jdk']) {
    const url = `https://api.adoptium.net/v3/assets/latest/${major}/hotspot?architecture=${ARCH}&image_type=${image}&os=${OS}&vendor=eclipse`;
    const list = await net.getJson(url).catch(() => []);
    asset = list.find(a => a.binary?.package?.link);
    if (asset) break;
  }
  if (!asset) throw new Error(`No Temurin ${major} build for ${OS}/${ARCH} found on Adoptium.`);

  const pkg = asset.binary.package;
  const archive = path.join(paths.cache, pkg.name);
  progress?.(`Downloading Java ${major} (${Math.round(pkg.size / 1e6)} MB)`);
  await net.download(pkg.link, archive, { sha256: pkg.checksum, size: pkg.size });

  progress?.(`Unpacking Java ${major}`);
  const tmp = `${dir}.tmp`;
  await fsp.rm(tmp, { recursive: true, force: true });
  await fsp.mkdir(tmp, { recursive: true });
  if (pkg.name.endsWith('.zip')) {
    new AdmZip(archive).extractAllTo(tmp, true);
  } else {
    await new Promise((resolve, reject) =>
      execFile('tar', ['-xzf', archive, '-C', tmp], err => (err ? reject(err) : resolve())));
  }
  await fsp.rm(dir, { recursive: true, force: true });
  await fsp.rename(tmp, dir);
  await fsp.rm(archive, { force: true });
  const bin = findBin(dir, 0);
  if (!bin) throw new Error(`Java ${major} unpacked but no ${exe} was found.`);
  return bin;
}

/**
 * Picks the Java for a launch: the instance override, then a managed or system Java with the
 * exact major version, then downloads one.
 */
async function resolve(major, override, progress) {
  if (override) {
    if (!fs.existsSync(override)) throw new Error(`Java path not found: ${override}`);
    return override;
  }
  const managed = (await listManaged()).find(j => j.major === major);
  if (managed) return managed.path;
  const system = (await detectSystem()).find(j => j.major === major);
  if (system) return system.path;
  return install(major, progress);
}

module.exports = { detectSystem, listManaged, install, resolve, probe };
