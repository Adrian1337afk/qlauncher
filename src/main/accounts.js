// Accounts: offline profiles and Microsoft accounts (device code flow).
// Tokens are encrypted with Electron safeStorage (DPAPI on Windows) before they touch disk.
const crypto = require('crypto');
const { safeStorage, BrowserWindow, shell } = require('electron');
const paths = require('./paths');
const net = require('./net');
const { readJson, writeJson } = require('./store');

const SCOPE = 'XboxLive.signin offline_access';
const MS = 'https://login.microsoftonline.com/consumers/oauth2/v2.0';

// Built-in sign-in: Microsoft's own login page in a window, with the public client ID of the
// official Minecraft launcher (the same flow many open-source launchers use). Needs no Azure setup.
const LIVE = {
  clientId: '00000000402b5328',
  redirect: 'https://login.live.com/oauth20_desktop.srf',
  scope: 'service::user.auth.xboxlive.com::MBI_SSL',
  authorize: 'https://login.live.com/oauth20_authorize.srf',
  token: 'https://login.live.com/oauth20_token.srf',
};

function seal(obj) {
  const s = JSON.stringify(obj);
  return safeStorage.isEncryptionAvailable()
    ? { enc: safeStorage.encryptString(s).toString('base64') }
    : { plain: s };
}
function unseal(box) {
  if (!box) return {};
  try {
    return JSON.parse(box.enc ? safeStorage.decryptString(Buffer.from(box.enc, 'base64')) : box.plain);
  } catch { return {}; }
}

function load() {
  return readJson(paths.accounts, { active: null, accounts: [] });
}
async function save(data) { await writeJson(paths.accounts, data); }

/** Public view: never includes tokens. */
function list() {
  const d = load();
  return {
    active: d.active,
    accounts: d.accounts.map(a => ({ id: a.id, name: a.name, uuid: a.uuid, type: a.type, skin: a.skin || null })),
  };
}

/** Same UUID vanilla uses for offline players: v3 of "OfflinePlayer:<name>". */
function offlineUuid(name) {
  const h = crypto.createHash('md5').update(`OfflinePlayer:${name}`).digest();
  h[6] = (h[6] & 0x0f) | 0x30;
  h[8] = (h[8] & 0x3f) | 0x80;
  const x = h.toString('hex');
  return `${x.slice(0, 8)}-${x.slice(8, 12)}-${x.slice(12, 16)}-${x.slice(16, 20)}-${x.slice(20)}`;
}

async function addOffline(name) {
  if (!/^[A-Za-z0-9_]{3,16}$/.test(name)) throw new Error('Name must be 3-16 letters, digits or _.');
  const d = load();
  const uuid = offlineUuid(name);
  const id = `offline:${uuid}`;
  d.accounts = d.accounts.filter(a => a.id !== id);
  d.accounts.push({ id, name, uuid, type: 'offline' });
  d.active = id;
  await save(d);
  return list();
}

async function remove(id) {
  const d = load();
  d.accounts = d.accounts.filter(a => a.id !== id);
  if (d.active === id) d.active = d.accounts[0]?.id || null;
  await save(d);
  return list();
}

async function setActive(id) {
  const d = load();
  if (d.accounts.some(a => a.id === id)) d.active = id;
  await save(d);
  return list();
}

// ---------- Microsoft ----------

async function xboxChain(msAccessToken) {
  const xbl = await net.postJson('https://user.auth.xboxlive.com/user/authenticate', {
    Properties: { AuthMethod: 'RPS', SiteName: 'user.auth.xboxlive.com', RpsTicket: `d=${msAccessToken}` },
    RelyingParty: 'http://auth.xboxlive.com',
    TokenType: 'JWT',
  });
  let xsts;
  try {
    xsts = await net.postJson('https://xsts.auth.xboxlive.com/xsts/authorize', {
      Properties: { SandboxId: 'RETAIL', UserTokens: [xbl.Token] },
      RelyingParty: 'rp://api.minecraftservices.com/',
      TokenType: 'JWT',
    });
  } catch (e) {
    if (e.status === 401) throw new Error('This Microsoft account has no Xbox profile, or is a child account without permission.');
    throw e;
  }
  const uhs = xsts.DisplayClaims.xui[0].uhs;
  const mc = await net.postJson('https://api.minecraftservices.com/authentication/login_with_xbox', {
    identityToken: `XBL3.0 x=${uhs};${xsts.Token}`,
  });
  const auth = { Authorization: `Bearer ${mc.access_token}` };
  let profile;
  try {
    profile = await net.getJson('https://api.minecraftservices.com/minecraft/profile', { headers: auth });
  } catch (e) {
    if (e.status === 404) throw new Error('This Microsoft account does not own Minecraft: Java Edition.');
    throw e;
  }
  const uuid = profile.id.replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5');
  const skin = profile.skins?.find(s => s.state === 'ACTIVE')?.url || null;
  return { uuid, name: profile.name, skin, mcToken: mc.access_token, mcExpires: Date.now() + mc.expires_in * 1000, xuid: uhs };
}

async function storeMicrosoft(ms, chain, flow, activate = true) {
  const d = load();
  const id = `ms:${chain.uuid}`;
  d.accounts = d.accounts.filter(a => a.id !== id);
  d.accounts.push({
    id, name: chain.name, uuid: chain.uuid, type: 'microsoft', skin: chain.skin,
    secret: seal({ flow, refresh: ms.refresh_token, mcToken: chain.mcToken, mcExpires: chain.mcExpires, xuid: chain.xuid }),
  });
  if (activate || !d.active) d.active = id;
  await save(d);
}

/**
 * Starts the device code login. `onCode({userCode, url})` is called once; resolves when the user
 * finished signing in in the browser.
 */
async function loginMicrosoft(clientId, onCode) {
  if (!clientId) throw new Error('Set an Azure application (client) ID in Settings first.');
  const start = await net.postForm(`${MS}/devicecode`, { client_id: clientId, scope: SCOPE });
  if (!start.ok) throw new Error(start.json.error_description || `Device code request failed (${start.status}).`);
  const { device_code, user_code, verification_uri, interval = 5, expires_in = 900 } = start.json;
  onCode({ userCode: user_code, url: verification_uri });

  const deadline = Date.now() + expires_in * 1000;
  let wait = interval * 1000;
  while (Date.now() < deadline) {
    await new Promise(r => setTimeout(r, wait));
    const t = await net.postForm(`${MS}/token`, {
      grant_type: 'urn:ietf:params:oauth:grant-type:device_code', client_id: clientId, device_code,
    });
    if (t.ok) {
      const chain = await xboxChain(t.json.access_token);
      await storeMicrosoft(t.json, chain, 'azure');
      return list();
    }
    const err = t.json.error;
    if (err === 'authorization_pending') continue;
    if (err === 'slow_down') { wait += 5000; continue; }
    throw new Error(t.json.error_description || err || 'Microsoft login failed.');
  }
  throw new Error('The login code expired. Try again.');
}

/** Opens Microsoft's sign-in page in a window and resolves with the authorization code. */
function browserCode(parent) {
  return new Promise((resolve, reject) => {
    const w = new BrowserWindow({
      width: 500, height: 680, parent, modal: !!parent, title: 'Sign in with Microsoft', autoHideMenuBar: true,
      backgroundColor: '#ffffff',
      // in-memory session per sign-in: no cookies are kept, and you always pick the account
      webPreferences: { partition: `ms-login-${Date.now()}`, sandbox: true, contextIsolation: true, nodeIntegration: false },
    });
    let done = false;
    const check = url => {
      if (!url.startsWith(LIVE.redirect)) return false;
      const q = new URL(url).searchParams;
      done = true;
      w.destroy();
      const code = q.get('code');
      if (code) resolve(code);
      else reject(new Error(q.get('error_description') || q.get('error') || 'Sign-in cancelled.'));
      return true;
    };
    w.webContents.on('will-redirect', (e, url) => { if (check(url)) e.preventDefault(); });
    w.webContents.on('will-navigate', (e, url) => { if (check(url)) e.preventDefault(); });
    w.webContents.on('did-navigate', (_e, url) => check(url));
    w.webContents.setWindowOpenHandler(({ url }) => {
      if (/^https:\/\//.test(url)) shell.openExternal(url);
      return { action: 'deny' };
    });
    w.on('closed', () => { if (!done) reject(new Error('Sign-in window closed.')); });
    const qs = new URLSearchParams({
      client_id: LIVE.clientId, response_type: 'code', scope: LIVE.scope, redirect_uri: LIVE.redirect, prompt: 'select_account',
    });
    w.loadURL(`${LIVE.authorize}?${qs}`);
  });
}

/** Built-in Microsoft sign-in (no Azure app needed). */
async function loginBrowser(parent) {
  const code = await browserCode(parent);
  const t = await net.postForm(LIVE.token, {
    client_id: LIVE.clientId, code, grant_type: 'authorization_code', redirect_uri: LIVE.redirect, scope: LIVE.scope,
  });
  if (!t.ok) throw new Error(t.json.error_description || `Microsoft token request failed (${t.status}).`);
  const chain = await xboxChain(t.json.access_token);
  await storeMicrosoft(t.json, chain, 'live');
  return list();
}

/**
 * Returns { name, uuid, type, accessToken, xuid } for launching, refreshing tokens when needed.
 * Uses the active account unless `id` names another one.
 */
async function forLaunch(clientId, id) {
  const d = load();
  const acc = d.accounts.find(a => a.id === (id || d.active));
  if (!acc) throw new Error('Add an account first.');
  if (acc.type !== 'microsoft') return { name: acc.name, uuid: acc.uuid, type: 'offline' };

  let s = unseal(acc.secret);
  if (!s.mcToken || Date.now() > (s.mcExpires || 0) - 5 * 60 * 1000) {
    const live = s.flow !== 'azure';
    if (!live && !clientId) throw new Error('Microsoft token expired and no client ID is set in Settings.');
    const t = live
      ? await net.postForm(LIVE.token, { grant_type: 'refresh_token', client_id: LIVE.clientId, refresh_token: s.refresh, redirect_uri: LIVE.redirect, scope: LIVE.scope })
      : await net.postForm(`${MS}/token`, { grant_type: 'refresh_token', client_id: clientId, refresh_token: s.refresh, scope: SCOPE });
    if (!t.ok) throw new Error('Microsoft session expired. Sign in again on the Accounts page.');
    const chain = await xboxChain(t.json.access_token);
    await storeMicrosoft({ refresh_token: t.json.refresh_token || s.refresh }, chain, live ? 'live' : 'azure', false);
    s = { mcToken: chain.mcToken, xuid: chain.xuid };
    acc.name = chain.name;
  }
  return { name: acc.name, uuid: acc.uuid, type: 'microsoft', accessToken: s.mcToken, xuid: s.xuid };
}

/** Remembers the account's current skin URL, so heads in the UI follow skin changes. */
async function setSkin(id, url) {
  const d = load();
  const acc = d.accounts.find(a => a.id === id);
  if (!acc || acc.skin === url) return;
  acc.skin = url;
  await save(d);
}

module.exports = { list, addOffline, remove, setActive, loginMicrosoft, loginBrowser, forLaunch, setSkin };
