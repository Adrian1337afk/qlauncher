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
const servers = require('./servers');
const discord = require('./discord');
const modcfg = require('./modcfg');
const content = require('./content');
const net = require('./net');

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
  backupWorlds: false,
  watch: [], // player names on the Tiers watchlist
  watchSeen: {},
  showSnapshots: false,
  accent: '#c8ff3d',
  servers: [], // favourite server addresses shown on Home
  discordId: '',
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

/** Tells Discord what the user is doing. Silent when Discord or the application ID is missing. */
function presence() {
  try {
    const [id] = running.keys();
    const inst = id && instances.get(id);
    discord.set(settings().discordId, inst
      ? { details: `Playing Minecraft ${inst.mcVersion}`, state: inst.name, timestamps: { start: running.get(id).started } }
      : { details: 'In the launcher' });
  } catch { /* presence is decoration: never break a launch over it */ }
}

// ---------- launching ----------

/** Starts the instance; with `server` ("host" or "host:port") the game joins it right away. */
async function launch(id, server) {
  if (running.has(id)) throw new Error('This instance is already running.');
  if (server) servers.check(server);
  const s = settings();
  let inst = instances.get(id);
  const log = line => send('log', { id, line });
  const progress = p => send('progress', { id, ...p });

  try {
    const account = await accounts.forLaunch(s.msClientId);
    const installed = await mc.install(inst, progress);

    progress({ text: 'Checking mods' });
    for (const u of clientmods.refresh(inst, s)) log(`[qlauncher] ${u.mod} updated from ${u.from} to ${u.to}`);
    for (const w of await clientmods.ensure(inst, s, log)) log(`[qlauncher] warning: ${w}`);

    const major = installed.version.javaVersion?.majorVersion || 8;
    progress({ text: `Finding Java ${major}` });
    const javaPath = await java.resolve(major, inst.javaPath, text => progress({ text }));

    if (installed.version.forge) {
      await require('./forge').ensure({ version: installed.version, vanillaJar: installed.vanillaJar, mcVersion: inst.mcVersion, javaPath }, progress, log);
    }

    for (const w of await instances.checkMods(id).catch(() => [])) log(`[qlauncher] warning: ${w}`);
    if (s.backupWorlds) {
      progress({ text: 'Backing up worlds' });
      await content.backupAll(id, log).catch(e => log(`[qlauncher] warning: world backup failed: ${e.message}`));
    }

    inst = instances.get(id);
    const args = mc.buildArgs({ inst, account, installed, settings: s, server });
    await fsp.mkdir(inst.gameDir, { recursive: true });

    log(`[qlauncher] ${inst.name}: Minecraft ${inst.mcVersion}${inst.loader === 'vanilla' ? '' : ` + ${inst.loader}`}${inst.qclient ? ' + qclient' : ''}${inst.qtiers ? ' + qtiers' : ''}`);
    log(`[qlauncher] Java: ${javaPath}`);
    log(`[qlauncher] Account: ${account.name} (${account.type})`);
    progress({ text: 'Starting Minecraft', done: true });

    const proc = spawn(javaPath, args, { cwd: inst.gameDir, windowsHide: true, env: { ...process.env, _JAVA_OPTIONS: undefined } });
    const started = Date.now();
    running.set(id, { proc, started });
    await instances.update(id, { lastPlayed: started });
    send('state', { id, running: true });
    presence();

    const pipe = stream => {
      let buf = '';
      stream.setEncoding('utf8');
      stream.on('data', chunk => {
        buf += chunk;
        const lines = buf.split(/\r?\n/);
        buf = lines.pop();
        for (const l of lines) {
          log(l);
          // remember the server the player joins, for the Rejoin button
          // only the game's own message counts: chat lines are logged too and could fake one
          const m = l.includes('[CHAT]') ? null : /(?:^|CDATA\[|\]: )Connecting to ([A-Za-z0-9.-]+), (\d+)(?:\]\]>.*)?$/.exec(l);
          if (m) instances.update(id, { lastServer: m[2] === '25565' ? m[1] : `${m[1]}:${m[2]}` }).catch(() => {});
        }
      });
      stream.on('end', () => buf && log(buf));
    };
    pipe(proc.stdout);
    pipe(proc.stderr);

    proc.on('error', e => log(`[qlauncher] failed to start Java: ${e.message}`));
    proc.on('exit', async code => {
      running.delete(id);
      presence();
      const cur = instances.get(id);
      const day = new Date(started).toISOString().slice(0, 10);
      const stats = Object.fromEntries(Object.entries({ ...cur.stats, [day]: (cur.stats?.[day] || 0) + (Date.now() - started) }).sort().slice(-90));
      await instances.update(id, { playTime: (cur.playTime || 0) + (Date.now() - started), stats }).catch(() => {});
      if (code) {
        const hint = await content.crashHint(id, started).catch(() => null);
        if (hint) log(`[qlauncher] crash report ${hint}`);
      }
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

/** Mods with a newer file, from Modrinth and (with an API key) CurseForge. */
async function modUpdates(id) {
  const key = settings().curseforgeKey;
  // qtiers and qclient update themselves from GitHub
  const own = new Set(clientmods.own(instances.get(id)).map(o => o.file));
  return [...await modrinth.updates(id), ...(key ? await curseforge.updates(key, id) : [])].filter(u => !own.has(u.from));
}

/** Newer launcher release on GitHub: { version, current, notes, portable }, or null. */
async function appUpdate() {
  const r = await net.getJson('https://api.github.com/repos/Adrian1337afk/qlauncher/releases/latest', { signal: AbortSignal.timeout(10000) }).catch(() => null);
  const version = String(r?.tag_name || '').replace(/^v/, '');
  if (!/^\d+\.\d+\.\d+$/.test(version) || version.localeCompare(app.getVersion(), undefined, { numeric: true }) <= 0) return null;
  return { version, current: app.getVersion(), notes: String(r.body || ''), portable: !canSelfUpdate() };
}

// the portable exe (and a dev run) cannot replace itself
const canSelfUpdate = () => app.isPackaged && !process.env.PORTABLE_EXECUTABLE_DIR;

/** Downloads the new version and restarts into it; sends the percentage on the "update" channel. */
async function installUpdate() {
  if (!canSelfUpdate()) return shell.openExternal('https://github.com/Adrian1337afk/qlauncher/releases/latest');
  const { autoUpdater } = require('electron-updater');
  autoUpdater.autoDownload = false;
  autoUpdater.removeAllListeners('download-progress');
  autoUpdater.on('download-progress', p => send('update', p.percent));
  await autoUpdater.checkForUpdates();
  await autoUpdater.downloadUpdate();
  autoUpdater.quitAndInstall();
}

// ---------- IPC ----------

const handlers = {
  'app:info': () => ({ version: require('../../package.json').version, dataDir: paths.root, platform: process.platform }),
  'settings:get': () => settings(),
  'settings:set': async (_e, patch) => {
    const next = { ...settings(), ...patch };
    await writeJson(paths.settings, next);
    presence();
    return next;
  },

  'versions:list': async () => {
    const m = await mc.manifest();
    return { latest: m.latest, versions: m.versions.map(v => ({ id: v.id, type: v.type, released: v.releaseTime })) };
  },
  'fabric:games': () => mc.fabricGames(),
  'fabric:loaders': (_e, game, loader) => mc.fabricLoaders(game, ['quilt', 'forge', 'neoforge'].includes(loader) ? loader : 'fabric'),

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
  'instances:launch': (_e, id, server) => launch(id, server),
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
  'modrinth:preset': (_e, id) => modrinth.installPreset(id, line => send('log', { id, line: `[qlauncher] ${line}` })),
  'servers:ping': (_e, address) => servers.ping(address),
  'modcfg:get': (_e, id, mod) => modcfg.get(id, mod),
  'modcfg:set': async (_e, id, mod, keys, value) => {
    if (running.has(id)) throw new Error('Close the game first: it saves its own settings when it exits.');
    await modcfg.set(id, mod, keys, value);
    return true;
  },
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
  'packs:appList': () => packs.launcherInstances(),
  'packs:importApp': (_e, dir) => packs.importListed(dir, p => send('progress', { id: null, ...p })),
  'packs:importFolder': async () => {
    const r = await dialog.showOpenDialog(win, { title: 'Pick an instance folder', properties: ['openDirectory'] });
    return r.canceled ? null : packs.importFolder(r.filePaths[0], p => send('progress', { id: null, ...p }));
  },
  'packs:checkUpdate': (_e, id) => packs.packUpdate(id, settings().curseforgeKey),
  'packs:update': (_e, id) => {
    if (running.has(id)) throw new Error('Close the game first.');
    return packs.updatePack(id, p => send('progress', { id: null, ...p }), settings().curseforgeKey);
  },

  'app:update': () => appUpdate(),
  'app:install': async () => { await installUpdate(); },
  'clientmods:sync': () => clientmods.sync(settings(), id => running.has(id)),
  'mods:updates': async (_e, id) => {
    await clientmods.sync(settings(), i => i !== id || running.has(i));
    const [list, mods] = [await modUpdates(id), await instances.mods(id)];
    const info = f => { const m = mods.find(x => x.file === f); return { title: m?.title || f, icon: m?.icon || null, current: m?.version || '' }; };
    return { list: list.map(u => ({ ...info(u.from), ...u })), own: clientmods.own(instances.get(id)).map(o => ({ ...info(o.file), ...o })) };
  },
  'mods:updateAll': async (_e, id, projects) => {
    if (running.has(id)) throw new Error('Close the game first.');
    const list = (await modUpdates(id)).filter(u => projects.includes(`${u.source}:${u.project}`));
    const log = line => send('log', { id, line: `[qlauncher] ${line}` });
    for (const u of list) {
      if (u.source === 'curseforge') await curseforge.install(settings().curseforgeKey, id, u.project, 'mod', log);
      else await modrinth.install(id, u.project, 'mod', log);
    }
    return list.length;
  },

  'content:list': (_e, id, kind) => content.list(id, kind),
  'content:remove': (_e, id, kind, name) => content.remove(id, kind, name),
  'content:open': (_e, id, kind, name) => content.open(id, kind, name),
  'content:backup': (_e, id, name) => content.backupWorld(id, name),
  'content:servers': (_e, id) => content.gameServers(id),
  'content:saveServers': (_e, id, list) => {
    if (running.has(id)) throw new Error('Close the game first: it saves its own server list when it exits.');
    return content.saveGameServers(id, Array.isArray(list) ? list : []);
  },
  'content:toggle': (_e, id, kind, name) => {
    if (running.has(id)) throw new Error('Close the game first.');
    return content.toggle(id, kind, name);
  },
  'content:image': (_e, id, name) => content.image(id, name),
  'content:copyImage': (_e, id, name) => content.copyImage(id, name),
  'content:reveal': (_e, id, kind, name) => content.reveal(id, kind, name),
  'content:copySettings': async (_e, from, to) => {
    if (running.has(to)) throw new Error('Close the game first.');
    return content.copySettings(from, to);
  },
  'content:datapacks': (_e, id, world) => content.addDatapacks(id, world),
  'instances:check': (_e, id) => instances.checkMods(id),
  'content:text': (_e, id, crash) => content.text(id, crash),
  'content:upload': (_e, lines) => content.upload(Array.isArray(lines) ? lines.map(String) : []),
  'instances:setIcon': async (_e, id) => {
    const r = await dialog.showOpenDialog(win, { properties: ['openFile'], filters: [{ name: 'Picture', extensions: ['png', 'jpg', 'jpeg'] }] });
    if (r.canceled) return false;
    await content.setIcon(id, r.filePaths[0]);
    return true;
  },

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
  presence();
});

app.on('window-all-closed', () => {
  // keep running games alive; they are separate processes and survive the launcher closing
  app.quit();
});
