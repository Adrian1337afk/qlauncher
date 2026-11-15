// Skin and cape changer for Microsoft accounts, plus a local skin library (<data>/skins).
const fsp = require('fs/promises');
const path = require('path');
const crypto = require('crypto');
const { shell } = require('electron');
const paths = require('./paths');
const net = require('./net');
const accounts = require('./accounts');
const { readJson, writeJson } = require('./store');

const API = 'https://api.minecraftservices.com/minecraft/profile';
const dir = path.join(paths.root, 'skins');
const indexFile = path.join(dir, 'index.json');
const https = u => (u ? u.replace(/^http:/, 'https:') : null);

async function auth(accountId, clientId) {
  const a = await accounts.forLaunch(clientId, accountId);
  if (a.type !== 'microsoft') throw new Error('Skins and capes need a Microsoft account.');
  return { Authorization: `Bearer ${a.accessToken}` };
}

function view(p) {
  const skin = (p.skins || []).find(s => s.state === 'ACTIVE') || null;
  return {
    name: p.name,
    skin: skin ? { url: https(skin.url), variant: skin.variant === 'SLIM' ? 'slim' : 'classic' } : null,
    capes: (p.capes || []).map(c => ({ id: c.id, name: c.alias || c.id, url: https(c.url), active: c.state === 'ACTIVE' })),
  };
}

/** Calls the profile API and returns the fresh profile. Falls back to a GET when the reply has no body. */
async function request(accountId, clientId, url, init = {}) {
  const headers = await auth(accountId, clientId);
  const res = await fetch(url, { ...init, headers: { 'User-Agent': net.UA, ...headers, ...(init.headers || {}) } });
  if (!res.ok) {
    const j = await res.json().catch(() => ({}));
    if (res.status === 429) throw new Error('Too many skin changes. Wait a minute and try again.');
    throw new Error(j.errorMessage || j.error || `Minecraft services answered ${res.status}.`);
  }
  let p = await res.json().catch(() => null);
  if (!p || !p.id) p = await net.getJson(API, { headers });
  const v = view(p);
  await accounts.setSkin(accountId, v.skin?.url || null);
  return v;
}

const profile = (accountId, clientId) => request(accountId, clientId, API);

// ---------- library ----------

/** Width and height from a PNG header, or null when the file is not a PNG. */
function pngSize(buf) {
  if (buf.length < 24 || buf.readUInt32BE(0) !== 0x89504e47 || buf.toString('ascii', 12, 16) !== 'IHDR') return null;
  return { w: buf.readUInt32BE(16), h: buf.readUInt32BE(20) };
}

function checkSkin(buf) {
  const s = pngSize(buf);
  if (!s) throw new Error('Not a PNG file.');
  if (s.w !== 64 || (s.h !== 64 && s.h !== 32)) throw new Error(`A skin must be 64x64 or 64x32 pixels, this one is ${s.w}x${s.h}.`);
  if (buf.length > 24 * 1024) throw new Error('Skin file is larger than 24 KB.');
}

const index = () => readJson(indexFile, []);
const fileOf = id => path.join(dir, `${id}.png`);

async function library() {
  const out = [];
  for (const s of index()) {
    try {
      const buf = await fsp.readFile(fileOf(s.id));
      out.push({ ...s, data: `data:image/png;base64,${buf.toString('base64')}` });
    } catch { /* file removed by hand */ }
  }
  return out;
}

async function add(buf, name, variant = 'classic') {
  checkSkin(buf);
  const id = crypto.createHash('sha1').update(buf).digest('hex').slice(0, 16);
  await fsp.mkdir(dir, { recursive: true });
  await fsp.writeFile(fileOf(id), buf);
  const list = index().filter(s => s.id !== id);
  list.unshift({ id, name: String(name).slice(0, 40) || 'skin', variant: variant === 'slim' ? 'slim' : 'classic' });
  await writeJson(indexFile, list);
  return id;
}

async function addFiles(files) {
  let n = 0;
  for (const f of files) {
    await add(await fsp.readFile(f), path.basename(f).replace(/\.png$/i, ''));
    n++;
  }
  return n;
}

async function fetchPng(url) {
  const res = await fetch(https(url), { headers: { 'User-Agent': net.UA }, signal: AbortSignal.timeout(15000) });
  if (!res.ok) throw new Error(`Could not download the skin (${res.status}).`);
  return Buffer.from(await res.arrayBuffer());
}

/** Saves another player's current skin to the library. */
async function addFromPlayer(name) {
  if (!/^[A-Za-z0-9_]{1,16}$/.test(name)) throw new Error('That is not a valid player name.');
  // two endpoints answer the same question; the first one rate-limits often
  let who;
  for (const url of [`https://api.mojang.com/users/profiles/minecraft/${name}`, `https://api.minecraftservices.com/minecraft/profile/lookup/name/${name}`]) {
    try { who = await net.getJson(url); break; } catch (e) {
      if (e.status === 404) throw new Error(`No player named ${name}.`);
    }
  }
  if (!who) throw new Error('Mojang did not answer the name lookup. Try again in a minute.');
  const p = await net.getJson(`https://sessionserver.mojang.com/session/minecraft/profile/${who.id}`).catch(e => {
    if (e.status === 429) throw new Error('Mojang is rate limiting skin lookups. Try again in a minute.');
    throw e;
  });
  const tex = JSON.parse(Buffer.from(p.properties.find(x => x.name === 'textures').value, 'base64').toString('utf8'));
  const skin = tex.textures?.SKIN;
  if (!skin?.url) throw new Error(`${who.name} uses the default skin.`);
  return add(await fetchPng(skin.url), who.name, skin.metadata?.model === 'slim' ? 'slim' : 'classic');
}

/** Saves the account's current skin to the library. */
async function addCurrent(accountId, clientId) {
  const p = await profile(accountId, clientId);
  if (!p.skin) throw new Error('This account uses the default skin.');
  return add(await fetchPng(p.skin.url), p.name, p.skin.variant);
}

async function setVariant(id, variant) {
  const list = index();
  const s = list.find(x => x.id === id);
  if (s) s.variant = variant === 'slim' ? 'slim' : 'classic';
  await writeJson(indexFile, list);
}

async function remove(id) {
  if (!/^[0-9a-f]{16}$/.test(id)) throw new Error('Bad skin id.');
  await shell.trashItem(fileOf(id)).catch(() => {});
  await writeJson(indexFile, index().filter(s => s.id !== id));
}

// ---------- changes on the account ----------

async function apply(accountId, clientId, id) {
  const s = index().find(x => x.id === id);
  if (!s) throw new Error('Skin not found in the library.');
  const buf = await fsp.readFile(fileOf(id));
  const form = new FormData();
  form.append('variant', s.variant);
  form.append('file', new Blob([buf], { type: 'image/png' }), 'skin.png');
  return request(accountId, clientId, `${API}/skins`, { method: 'POST', body: form });
}

const reset = (accountId, clientId) => request(accountId, clientId, `${API}/skins/active`, { method: 'DELETE' });

/** Shows the cape with this id, or hides the cape when `capeId` is null. */
function setCape(accountId, clientId, capeId) {
  return capeId
    ? request(accountId, clientId, `${API}/capes/active`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ capeId }) })
    : request(accountId, clientId, `${API}/capes/active`, { method: 'DELETE' });
}

module.exports = { profile, library, addFiles, addFromPlayer, addCurrent, setVariant, remove, apply, reset, setCape, pngSize };
