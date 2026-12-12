// Copies the newest qclient and qtiers build for every Minecraft version into build/clientmods/<mod>,
// which electron-builder ships as resources/clientmods inside the exe.
const fs = require('fs');
const path = require('path');

const out = path.resolve(__dirname, '..', 'build', 'clientmods');
fs.rmSync(out, { recursive: true, force: true });
fs.rmSync(path.resolve(__dirname, '..', 'build', 'qclient'), { recursive: true, force: true }); // old layout

for (const mod of ['qclient', 'qtiers']) {
  const repo = process.env[`${mod.toUpperCase()}_REPO`] || path.resolve(__dirname, '..', '..', mod);
  const dest = path.join(out, mod);
  fs.mkdirSync(dest, { recursive: true });
  const versions = path.join(repo, 'versions');
  let count = 0;
  for (const mc of fs.existsSync(versions) ? fs.readdirSync(versions) : []) {
    const libs = path.join(versions, mc, 'build', 'libs');
    if (!fs.existsSync(libs)) continue;
    const jar = fs.readdirSync(libs)
      // only "<mod>-1.2.3+...": betas and side builds (qclient-x-ttweaks) must not reach users
      .filter(f => new RegExp(`^${mod}-[\\d.]+[+_].*\\.jar$`).test(f) && !/-(sources|dev)\.jar$/.test(f))
      .map(f => ({ f, t: fs.statSync(path.join(libs, f)).mtimeMs }))
      .sort((a, b) => b.t - a.t)[0];
    if (!jar) continue;
    fs.copyFileSync(path.join(libs, jar.f), path.join(dest, jar.f));
    console.log(`bundled ${jar.f}`);
    count++;
  }
  if (!count) console.warn(`no ${mod} builds found in ${repo}; the exe falls back to GitHub releases`);
}
