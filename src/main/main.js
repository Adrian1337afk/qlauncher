// qlauncher main process: window, IPC and running game processes.
const { app, BrowserWindow, ipcMain, shell, dialog } = require('electron');
const path = require('path');
const fsp = require('fs/promises');
const { spawn } = require('child_process');

app.setName('qlauncher');
const paths = require('./paths');
const { readJson, writeJson } = require('./store');
const mc = require('./minecraft');
const java = require('./java');
const accounts = require('./accounts');
const instances = require('./instances');
const modrinth = require('./modrinth');
const clientmods = require('./clientmods');
const tiers = require('./tiers');
const skins = require('./skins');
const curseforge = require('./curseforge');
const packs = require('./packs');

const DEFAULT_SETTINGS = {
  memoryMin: 512,
  memoryMax: 4096,
  jvmArgs: '',
  width: null,
  height: null,
  msClientId: '',
  curseforgeKey: '',
  qclientJar: '',
  qclientRepo: '',
  qtiersJar: '',
  qtiersRepo: '',
  closeOnLaunch: false,
  showSnapshots: false,
  accent: '#c8ff3d',
};
const settings = () => ({ ...DEFAULT_SETTINGS, ...readJson(paths.settings, {}) });

let win;
const running = new Map(); // instance id -> { proc, started }

function send(channel, payload) {
  if (win && !win.isDestroyed()) win.webContents.send(channel, payload);
}

function createWindow() {
  win = new BrowserWindow({
    width: 1240,
    height: 780,
    minWidth: 960,
    minHeight: 620,
    backgroundColor: '#0b0b0c',
    title: 'qlauncher',
    icon: path.join(__dirname, '..', '..', 'build', 'icon.png'),
    titleBarStyle: 'hidden',
    titleBarOverlay: { color: '#0b0b0c', symbolColor: '#7d7c77', height: 40 },
    show: false,
    webPreferences: {
      preload: path.join(__dirname, '..', 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  win.once('ready-to-show', () => win.show());
  win.loadFile(path.join(__dirname, '..', 'renderer', 'index.html'));
  // external links open in the real browser, never inside the launcher
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https:\/\//.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', e => e.preventDefault());
}

// ---------- launching ----------

async function launch(id) {
  if (running.has(id)) throw new Error('This instance is already running.');
  const s = settings();
  let inst = instances.get(id);
  const log = line => send('log', { id, line });
  const progress = p => send('progress', { id, ...p });

  try {
    const account = await accounts.forLaunch(s.msClientId);
    const installed = await mc.install(inst, progress);

    progress({ text: 'Checking mods' });
    for (const w of await clientmods.ensure(inst, s, log)) log(`[qlauncher] warning: ${w}`);

    const major = installed.version.javaVersion?.majorVersion || 8;
    progress({ text: `Finding Java ${major}` });
    const javaPath = await java.resolve(major, inst.javaPath, text => progress({ text }));

    inst = instances.get(id);
    const args = mc.buildArgs({ inst, account, installed, settings: s });
    await fsp.mkdir(inst.gameDir, { recursive: true });

    log(`[qlauncher] ${inst.name}: Minecraft ${inst.mcVersion}${inst.loader === 'fabric' ? ' + Fabric' : ''}${inst.qclient ? ' + qclient' : ''}${inst.qtiers ? ' + qtiers' : ''}`);
    log(`[qlauncher] Java: ${javaPath}`);
    log(`[qlauncher] Account: ${account.name} (${account.type})`);
    progress({ text: 'Starting Minecraft', done: true });

    const proc = spawn(javaPath, args, { cwd: inst.gameDir, windowsHide: true, env: { ...process.env, _JAVA_OPTIONS: undefined } });
    const started = Date.now();
    running.set(id, { proc, started });
    await instances.update(id, { lastPlayed: started });
    send('state', { id, running: true });

    const pipe = stream => {
      let buf = '';
      stream.setEncoding('utf8');
      stream.on('data', chunk => {
        buf += chunk;
        const lines = buf.split(/\r?\n/);
        buf = lines.pop();
        for (const l of lines) log(l);
      });
      stream.on('end', () => buf && log(buf));
    };
    pipe(proc.stdout);
    pipe(proc.stderr);

    proc.on('error', e => log(`[qlauncher] failed to start Java: ${e.message}`));
    proc.on('exit', async code => {
      running.delete(id);
      const cur = instances.get(id);
      await instances.update(id, { playTime: (cur.playTime || 0) + (Date.now() - started) }).catch(() => {});
      log(`[qlauncher] Minecraft exited with code ${code}`);
      send('state', { id, running: false, code });
      if (s.closeOnLaunch && win?.isMinimized()) win.restore();
    });

    if (s.closeOnLaunch) win?.minimize();
    return { ok: true };
  } catch (e) {
    progress({ text: '', done: true });
    log(`[qlauncher] error: ${e.message}`);
    throw e;
  }
}

// ---------- IPC ----------

const handlers = {
  'app:info': () => ({ version: require('../../package.json').version, dataDir: paths.root, platform: process.platform }),
  'settings:get': () => settings(),
  'settings:set': async (_e, patch) => {
    const next = { ...settings(), ...patch };
    await writeJson(paths.settings, next);
    return next;
  },

  'versions:list': async () => {
    const m = await mc.manifest();
    return { latest: m.latest, versions: m.versions.map(v => ({ id: v.id, type: v.type, released: v.releaseTime })) };
  },
  'fabric:games': () => mc.fabricGames(),
  'fabric:loaders': (_e, game) => mc.fabricLoaders(game),

  'instances:list': () => instances.list().map(i => ({ ...i, running: running.has(i.id) })),
  'instances:create': (_e, opts) => instances.create(opts),
  'instances:update': (_e, id, patch) => instances.update(id, patch),
  'instances:remove': async (_e, id) => {
    if (running.has(id)) throw new Error('Stop the instance first.');
    await instances.remove(id);
  },
  'instances:duplicate': (_e, id) => instances.duplicate(id),
  'instances:open': (_e, id, sub = '') => {
    const dir = path.join(instances.get(id).gameDir, sub);
    return fsp.mkdir(dir, { recursive: true }).then(() => shell.openPath(dir));
  },
  'instances:launch': (_e, id) => launch(id),
  'instances:kill': (_e, id) => { running.get(id)?.proc.kill(); },
  'instances:mods': (_e, id) => instances.mods(id),
  'instances:toggleMod': (_e, id, file) => instances.toggleMod(id, file),
  'instances:removeMod': (_e, id, file) => instances.removeMod(id, file),
  'instances:addMods': async (_e, id) => {
    const r = await dialog.showOpenDialog(win, { properties: ['openFile', 'multiSelections'], filters: [{ name: 'Mods', extensions: ['jar'] }] });
    if (!r.canceled) await instances.addModFiles(id, r.filePaths);
  },

  'modrinth:search': (_e, q) => modrinth.search(q),
  'modrinth:install': (_e, id, project, type) =>
    modrinth.install(id, project, type, line => send('log', { id, line: `[qlauncher] ${line}` })),
  'modrinth:installed': (_e, id) => modrinth.installedIds(id),

  'cf:search': (_e, q) => curseforge.search(settings().curseforgeKey, q),
  'cf:install': (_e, id, project, type) =>
    curseforge.install(settings().curseforgeKey, id, project, type, line => send('log', { id, line: `[qlauncher] ${line}` })),
  'cf:installed': (_e, id) => curseforge.installedIds(id),

  'packs:versions': (_e, source, project) =>
    source === 'curseforge' ? packs.curseforgeVersions(settings().curseforgeKey, project) : packs.modrinthVersions(project),
  'packs:install': (_e, opts) => packs.installRemote(opts, p => send('progress', { id: null, ...p }), settings().curseforgeKey),
  'packs:import': async () => {
    const r = await dialog.showOpenDialog(win, { properties: ['openFile'], filters: [{ name: 'Modpack', extensions: ['mrpack', 'zip'] }] });
    if (r.canceled) return null;
    return packs.importFile(r.filePaths[0], {}, p => send('progress', { id: null, ...p }), settings().curseforgeKey);
  },
  'packs:export': async (_e, id) => {
    const inst = instances.get(id);
    const r = await dialog.showSaveDialog(win, { defaultPath: `${inst.name.replace(/[<>:"/\\|?*]/g, '_')}.mrpack`, filters: [{ name: 'Modrinth pack', extensions: ['mrpack'] }] });
    if (r.canceled) return null;
    return packs.exportMrpack(id, r.filePath, p => send('progress', { id: null, ...p }));
  },
  'packs:appList': () => packs.appInstances(),
  'packs:importApp': (_e, profile) => packs.importApp(profile, p => send('progress', { id: null, ...p })),

  'skins:profile': (_e, acc) => skins.profile(acc, settings().msClientId),
  'skins:library': () => skins.library(),
  'skins:import': async () => {
    const r = await dialog.showOpenDialog(win, { properties: ['openFile', 'multiSelections'], filters: [{ name: 'Skin', extensions: ['png'] }] });
    return r.canceled ? 0 : skins.addFiles(r.filePaths);
  },
  'skins:fromPlayer': (_e, name) => skins.addFromPlayer(name),
  'skins:saveCurrent': (_e, acc) => skins.addCurrent(acc, settings().msClientId),
  'skins:variant': (_e, id, variant) => skins.setVariant(id, variant),
  'skins:remove': (_e, id) => skins.remove(id),
  'skins:apply': (_e, acc, id) => skins.apply(acc, settings().msClientId, id),
  'skins:reset': (_e, acc) => skins.reset(acc, settings().msClientId),
  'skins:cape': (_e, acc, cape) => skins.setCape(acc, settings().msClientId, cape),

  'clientmods:status': (_e, ver) => clientmods.status(settings(), ver),
  'tiers:lookup': (_e, query) => tiers.lookup(query),

  'accounts:list': () => accounts.list(),
  'accounts:offline': (_e, name) => accounts.addOffline(name),
  'accounts:remove': (_e, id) => accounts.remove(id),
  'accounts:select': (_e, id) => accounts.setActive(id),
  'accounts:browser': () => accounts.loginBrowser(win),
  'accounts:microsoft': () =>
    accounts.loginMicrosoft(settings().msClientId, code => {
      send('ms-code', code);
      shell.openExternal(code.url);
    }),

  'java:list': async () => [...(await java.listManaged()), ...(await java.detectSystem())],
  'java:install': (_e, major) => java.install(major, text => send('progress', { id: null, text })),
  'java:pick': async () => {
    const r = await dialog.showOpenDialog(win, { properties: ['openFile'], filters: [{ name: 'Java', extensions: process.platform === 'win32' ? ['exe'] : ['*'] }] });
    return r.canceled ? null : r.filePaths[0];
  },
  'file:pickJar': async () => {
    const r = await dialog.showOpenDialog(win, { properties: ['openFile'], filters: [{ name: 'Jar', extensions: ['jar'] }] });
    return r.canceled ? null : r.filePaths[0];
  },
  'shell:open': (_e, url) => { if (/^https:\/\//.test(url)) shell.openExternal(url); },
  'shell:data': () => shell.openPath(paths.root),
};

for (const [ch, fn] of Object.entries(handlers)) {
  ipcMain.handle(ch, async (...a) => {
    try {
      return { ok: true, value: await fn(...a) };
    } catch (e) {
      return { ok: false, error: e.message || String(e) };
    }
  });
}

app.whenReady().then(async () => {
  await fsp.mkdir(paths.instances, { recursive: true });
  createWindow();
});

app.on('window-all-closed', () => {
  // keep running games alive; they are separate processes and survive the launcher closing
  app.quit();
});
