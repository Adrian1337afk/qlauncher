// qlauncher UI. Plain JS, no framework. All main-process calls go through window.q.call.
'use strict';

const call = (ch, ...a) => window.q.call(ch, ...a);
const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const ICON = {
  home: 'M12 3 2 11h3v9h6v-6h2v6h6v-9h3L12 3Z',
  grid: 'M3 3h8v8H3V3Zm10 0h8v8h-8V3ZM3 13h8v8H3v-8Zm10 0h8v8h-8v-8Z',
  mods: 'M20.5 11H19V7a2 2 0 0 0-2-2h-4V3.5a2.5 2.5 0 0 0-5 0V5H4a2 2 0 0 0-2 2v3.8h1.5a2.7 2.7 0 0 1 0 5.4H2V20a2 2 0 0 0 2 2h3.8v-1.5a2.7 2.7 0 0 1 5.4 0V22H17a2 2 0 0 0 2-2v-4h1.5a2.5 2.5 0 0 0 0-5Z',
  user: 'M12 12a5 5 0 1 0 0-10 5 5 0 0 0 0 10Zm0 2c-4.42 0-8 2.24-8 5v3h16v-3c0-2.76-3.58-5-8-5Z',
  gear: 'M19.14 12.94a7.07 7.07 0 0 0 0-1.88l2.03-1.58-1.92-3.32-2.39.96a7.03 7.03 0 0 0-1.62-.94L14.88 3.6h-3.84l-.36 2.58c-.58.24-1.12.55-1.62.94l-2.39-.96-1.92 3.32 2.03 1.58a7.07 7.07 0 0 0 0 1.88l-2.03 1.58 1.92 3.32 2.39-.96c.5.39 1.04.7 1.62.94l.36 2.58h3.84l.36-2.58c.58-.24 1.12-.55 1.62-.94l2.39.96 1.92-3.32-2.03-1.58ZM12.96 15.6a3.6 3.6 0 1 1 0-7.2 3.6 3.6 0 0 1 0 7.2Z',
  play: 'M7 4v16l13-8L7 4Z',
  folder: 'M10 4H4a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-8l-2-2Z',
  plus: 'M11 4h2v7h7v2h-7v7h-2v-7H4v-2h7V4Z',
  trash: 'M9 3h6l1 2h4v2H4V5h4l1-2Zm-3 6h12l-1 12H7L6 9Z',
  bars: 'M2 21v-8h6v8H2Zm7 0V6h6v15H9Zm7 0v-5h6v5h-6Z',
  // qtiers logo, single color: ring, tail and three tier bars
  qtiers: '<circle cx="11" cy="11" r="8" fill="none" stroke="currentColor" stroke-width="2.2"/><path d="M17 17l4.5 4.5" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/><path d="M7 12.5h2.2v3H7zM9.9 10h2.2v5.5H9.9zM12.8 7.5H15v8h-2.2z"/>',
  pack: 'M12 2 3 6.5v11L12 22l9-4.5v-11L12 2Zm0 2.2 6.3 3.1L12 10.5 5.7 7.3 12 4.2ZM5 9l6 3v7.3l-6-3V9Zm8 10.3V12l6-3v7.3l-6 3Z',
  skin: 'M8 3 3 6l2 4 2-1v11h10V9l2 1 2-4-5-3a3 3 0 0 1-6 0Z',
  dl: 'M11 3h2v10.17l3.59-3.58L18 11l-6 6-6-6 1.41-1.41L11 13.17V3ZM4 19h16v2H4v-2Z',
};
const svg = (name, cls = '') => `<svg class="${cls}" viewBox="0 0 24 24" aria-hidden="true">${ICON[name].startsWith('<') ? ICON[name] : `<path d="${ICON[name]}"/>`}</svg>`;

const state = {
  view: 'home',
  instances: [],
  accounts: { active: null, accounts: [] },
  settings: {},
  selected: localStorage.getItem('selected') || null,
  detail: { id: null, tab: 'mods' },
  logs: new Map(),
  logInst: null,
  cm: {},
  tierCache: new Map(),
  tierQuery: '',
  versions: null,
  fabricGames: null,
  modsView: { inst: null, source: 'modrinth', type: 'mod', query: '', hits: [], total: 0, installed: new Set(), loading: false },
  packsView: { source: 'modrinth', query: '', hits: [], total: 0 },
  skins: { acc: null, profile: null, error: null, library: [] },
  busy: new Set(), // instance ids being prepared
};

// ---------- helpers ----------

function toast(msg, err = false) {
  const t = document.createElement('div');
  t.className = `toast${err ? ' err' : ''}`;
  t.textContent = msg;
  $('#toasts').appendChild(t);
  setTimeout(() => t.remove(), err ? 7000 : 3500);
}

async function attempt(fn) {
  try { return await fn(); } catch (e) { toast(e.message, true); return undefined; }
}

function ago(ts) {
  if (!ts) return 'never played';
  const s = (Date.now() - ts) / 1000;
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  return `${Math.floor(s / 86400)} d ago`;
}
function playtime(ms) {
  const m = Math.floor((ms || 0) / 60000);
  return m < 60 ? `${m} min` : `${(m / 60).toFixed(1)} h`;
}
const fmtNum = n => (n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `${(n / 1e3).toFixed(1)}k` : String(n));

const CM = ['qclient', 'qtiers'];
const LOADER_NAME = { fabric: 'Fabric', quilt: 'Quilt', forge: 'Forge', neoforge: 'NeoForge' };
const modded = i => i.loader in LOADER_NAME;
const instSub = i => [i.mcVersion, LOADER_NAME[i.loader] || 'Vanilla', ...CM.filter(m => i[m])].join(' · ');
const tile = i => (i.icon
  ? `<span class="tile pic"><img src="${esc(i.icon)}" alt=""></span>`
  : `<span class="tile${i.qclient || i.qtiers ? ' qc' : ''}">${esc((i.name[0] || '?').toUpperCase())}</span>`);
const instChips = i => `<span class="chips"><span class="chip">${esc(i.mcVersion)}</span><span class="chip">${i.loader}</span>${i.pack ? `<span class="chip">${esc(i.pack.source)} pack</span>` : ''}${CM.filter(m => i[m]).map(m => `<span class="chip acc">${m}</span>`).join('')}${i.running ? '<span class="chip acc">running</span>' : ''}</span>`;
const getInst = id => state.instances.find(i => i.id === id);

// Fabric-style version ranges, same rules as src/main/clientmods.js
const vparts = v => String(v).split(/[.+-]/).map(n => parseInt(n, 10) || 0);
function vcmp(a, b) {
  const x = vparts(a), y = vparts(b);
  for (let i = 0; i < Math.max(x.length, y.length); i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) - (y[i] || 0);
  return 0;
}
function inRange(mc, range) {
  if (!range || range === '*') return true;
  return String(range).split(/\s+/).filter(Boolean).every(c => {
    const [, op = '=', v] = /^(>=|<=|>|<|=|~|\^)?(.+)$/.exec(c);
    if (op === '~') { const p = vparts(v); return vcmp(mc, v) >= 0 && vcmp(mc, `${p[0]}.${p[1] + 1}`) < 0; }
    if (op === '^') { const p = vparts(v); return vcmp(mc, v) >= 0 && vcmp(mc, `${p[0] + 1}`) < 0; }
    const d = vcmp(mc, v);
    return { '>=': d >= 0, '<=': d <= 0, '>': d > 0, '<': d < 0, '=': d === 0 }[op];
  });
}
const cmCovers = (mod, mc) => !state.cm[mod]?.wip && (state.cm[mod]?.ranges || []).some(r => inRange(mc, r));

// tiers: mcpvp palette, same as the qtiers mod
const TIER_COLORS = { 3: '#ffda55', 4: '#e8be3c', 5: '#c4a34b', 6: '#9eb3d1', 7: '#91a0b7', 8: '#858d9c', 9: '#eb9138', 10: '#d47d32', 11: '#bd6b2b',
  12: '#9fd27f', 13: '#89bd68', 14: '#739f57', 15: '#4974b5', 16: '#385c94', 17: '#284775', 18: '#4c3b30', 19: '#45352b', 20: '#36291f' };
const tierColor = r => (r.retired ? '#a2d6ff' : r.pos === 3 ? '#383838' : TIER_COLORS[r.tier * 3 + Math.min(r.pos, 2)] || '#383838');
const tierCode = r => `${r.retired ? 'R' : ''}${'HMLS'[r.pos]}T${r.tier}`;
const tierScore = r => r.tier * 4 + r.pos;
function tierChip(mode, r) {
  const c = tierColor(r);
  const n = parseInt(c.slice(1), 16);
  const light = ((n >> 16) * 299 + ((n >> 8) & 255) * 587 + (n & 255) * 114) / 1000 > 140;
  return `<span class="tchip" style="background:${c};color:${light ? '#0b0b0c' : '#ecebe6'}">${mode ? `<i>${esc(mode.replace(/_/g, ' '))}</i>` : ''}${tierCode(r)}</span>`;
}
const sortedModes = p => Object.entries(p.rankings || {}).sort((a, b) => tierScore(a[1]) - tierScore(b[1]) || a[1].retired - b[1].retired);

async function lookupTiers(name, force) {
  const key = name.toLowerCase();
  if (!force && state.tierCache.has(key)) return state.tierCache.get(key);
  const r = await call('tiers:lookup', name);
  state.tierCache.set(key, r);
  return r;
}

function headCanvas(acc, size = 36) {
  const wrap = document.createElement('span');
  wrap.className = 'head';
  wrap.style.width = wrap.style.height = `${size}px`;
  if (!acc) { wrap.textContent = '?'; return wrap; }
  if (!acc.skin) { wrap.textContent = acc.name[0].toUpperCase(); return wrap; }
  const c = document.createElement('canvas');
  c.width = c.height = 8;
  const img = new Image();
  img.onload = () => {
    const g = c.getContext('2d');
    g.imageSmoothingEnabled = false;
    g.drawImage(img, 8, 8, 8, 8, 0, 0, 8, 8);
    g.drawImage(img, 40, 8, 8, 8, 0, 0, 8, 8);
  };
  img.src = acc.skin.replace(/^http:/, 'https:');
  wrap.appendChild(c);
  return wrap;
}

// ---------- data ----------

async function refresh() {
  [state.instances, state.accounts] = await Promise.all([call('instances:list'), call('accounts:list')]);
  if (!state.selected || !getInst(state.selected)) state.selected = state.instances[0]?.id || null;
  renderAccount();
}

// ---------- shell ----------

const NAV = [
  ['home', 'Home', 'home'],
  ['instances', 'Instances', 'grid'],
  ['mods', 'Mods', 'mods'],
  ['packs', 'Modpacks', 'pack'],
  ['skins', 'Skins', 'skin'],
  ['tiers', 'Tiers', 'qtiers'],
  ['accounts', 'Accounts', 'user'],
  ['settings', 'Settings', 'gear'],
];

function renderNav() {
  $('#nav').innerHTML = NAV.map(([id, label, ic], n) => `
    <li><button class="${state.view === id || (id === 'instances' && state.view === 'detail') ? 'on' : ''}" data-act="nav" data-view="${id}">
      ${svg(ic)}<span>${label}</span><span class="num">0${n + 1}</span></button></li>`).join('');
}

function renderAccount() {
  const acc = state.accounts.accounts.find(a => a.id === state.accounts.active);
  const el = $('#acct');
  el.innerHTML = '';
  el.appendChild(headCanvas(acc));
  const t = document.createElement('span');
  t.innerHTML = acc
    ? `<span class="acct-name">${esc(acc.name)}</span><span class="acct-sub">${acc.type === 'microsoft' ? 'Microsoft' : 'Offline'}</span>`
    : '<span class="acct-name">No account</span><span class="acct-sub">Click to sign in</span>';
  el.appendChild(t);
}

function go(view, extra = {}) {
  state.view = view;
  Object.assign(state, extra);
  render();
}

function render() {
  renderNav();
  $('#globe').style.display = state.view === 'home' ? '' : 'none';
  const main = $('#main');
  const fn = VIEWS[state.view] || VIEWS.home;
  main.innerHTML = `<div class="view enter">${fn()}</div>`;
  AFTER[state.view]?.();
}

// ---------- views ----------

const VIEWS = {
  home() {
    const sel = getInst(state.selected);
    const running = sel?.running;
    const busy = sel && state.busy.has(sel.id);
    const recent = state.instances.slice(0, 4);
    return `
      <section class="home-hero">
        <h1 class="hero"><span class="q">q</span>launcher<span class="cursor"></span></h1>
        <p class="tag">Instances, mods, <b>qclient</b> and <b>qtiers</b> in one place. Pick an instance and press play.</p>
        ${sel ? `
        <div class="playcard">
          <div class="pick">
            <select data-change="pick" aria-label="Instance">
              ${state.instances.map(i => `<option value="${esc(i.id)}" ${i.id === sel.id ? 'selected' : ''}>${esc(i.name)}</option>`).join('')}
            </select>
            <span class="sub">${esc(instSub(sel))} · ${playtime(sel.playTime)} played</span>
          </div>
          <button class="btn play primary ${running ? 'stop' : ''}" data-act="${running ? 'kill' : 'play'}" data-id="${esc(sel.id)}" ${busy ? 'disabled' : ''}>
            ${busy ? 'Wait' : running ? 'Stop' : 'Play'}</button>
        </div>` : `
        <div class="playcard">
          <div class="pick"><span style="font-size:16px;font-weight:500">No instances yet</span><span class="sub">Create one with qtiers preinstalled, or a plain one.</span></div>
          <button class="btn play primary" data-act="new" data-preset="all">Create</button>
        </div>`}
      </section>
      <div class="grid3">
        <section>
          <h2 class="sec"><span>Recent</span><span>${String(state.instances.length).padStart(2, '0')}</span></h2>
          <ul class="rows">${recent.map(i => `
            <li class="row row-fill" data-act="open" data-id="${esc(i.id)}">${tile(i)}
              <span><span class="name">${esc(i.name)}</span><span class="sub">${esc(instSub(i))} · ${ago(i.lastPlayed)}</span></span>
              <span class="arrow">↗</span></li>`).join('') || '<li class="empty small">Nothing here yet.</li>'}
          </ul>
        </section>
        <section>
          <h2 class="sec"><span>Client mods</span><span>02</span></h2>
          <ul class="rows">${CM.map(mod => { const c = state.cm[mod] || {}; return `
            <li class="row row-fill"${c.wip ? ' style="opacity:.5;cursor:default"' : ` data-act="new" data-preset="${mod}"`}><span class="tile logo"><img src="img/${mod === 'qtiers' ? 'qtiers.svg' : 'qclient.png'}" alt=""></span>
              <span><span class="name">${mod}${c.wip ? ' <span class="muted small">WIP</span>' : ''}</span><span class="sub">${esc(c.desc || '')}</span>
                <span class="sub">${c.labels?.length ? `builds: ${esc(c.labels.join(' · '))}` : 'no build found · uses GitHub release'}</span></span>
              <span class="arrow">${c.wip ? '' : '+'}</span></li>`; }).join('')}
          </ul>
        </section>
        <section>
          <h2 class="sec"><span>Your tiers</span><span>07</span></h2>
          <ul class="rows" id="home-tiers">${activeAccount() ? '<li class="empty small">Loading tiers…</li>' : '<li class="empty small">Add an account to see your tiers.</li>'}</ul>
        </section>
      </div>
      <section style="margin-top:48px">
        <h2 class="sec"><span>Servers</span><span>${String(servers().length).padStart(2, '0')}</span></h2>
        <ul class="rows">${servers().map((a, n) => `
          <li class="row row-plain" style="grid-template-columns:44px 1fr auto">
            <span class="tile" data-srv-icon="${n}">${esc(a[0].toUpperCase())}</span>
            <span style="min-width:0"><span class="name">${esc(a)}</span><span class="sub" data-srv-sub="${n}">Asking the server…</span></span>
            <span class="acts"><button class="btn sm primary" data-act="srv-join" data-n="${n}" ${sel && !running && !busy ? '' : 'disabled'}>Join</button>
              <button class="btn sm danger" data-act="srv-del" data-n="${n}" title="Remove from this list">${svg('trash')}</button></span>
          </li>`).join('') || '<li class="empty small">No servers yet. Add one to join it with one click.</li>'}
        </ul>
        <div style="display:flex;gap:10px;margin-top:14px;max-width:520px">
          <input type="text" id="srv-addr" placeholder="play.example.com" maxlength="260" aria-label="Server address">
          <button class="btn" data-act="srv-add">${svg('plus')} Add server</button>
        </div>
      </section>`;
  },

  instances() {
    return `
      <h1 class="page">Instances</h1>
      <div class="toolbar">
        <input type="search" placeholder="Filter instances" data-input="inst-filter" value="${esc(state.instFilter || '')}">
        <span class="grow"></span>
        <button class="btn" data-act="data-folder">${svg('folder')} Data folder</button>
        <button class="btn" data-act="packs-app" title="Modrinth App, Prism Launcher, MultiMC or CurseForge app">${svg('dl')} From another launcher</button>
        <button class="btn" data-act="packs-import" title="Modrinth .mrpack or CurseForge .zip">${svg('folder')} Import file</button>
        <button class="btn primary" data-act="new">${svg('plus')} New instance</button>
      </div>
      <ul class="rows" id="inst-rows">${instRows()}</ul>`;
  },

  detail() {
    const i = getInst(state.detail.id);
    if (!i) return '<div class="empty">Instance not found.</div>';
    const busy = state.busy.has(i.id);
    const tab = state.detail.tab;
    return `
      <div class="crumbs"><button data-act="nav" data-view="instances">Instances</button> / ${esc(i.name)}</div>
      <div class="ihead">${tile(i)}
        <div class="grow">
          <h1 class="page">${esc(i.name)}</h1>
          <div style="margin-top:10px;display:flex;gap:14px;align-items:center">${instChips(i)}<span class="muted small">${ago(i.lastPlayed)} · ${playtime(i.playTime)} played</span></div>
        </div>
        ${i.lastServer ? `<button class="btn" data-act="gs-join" data-address="${esc(i.lastServer)}" title="Start the game and join the server you played on last" ${i.running || busy ? 'disabled' : ''}>${svg('play')} Rejoin ${esc(i.lastServer)}</button>` : ''}
        <button class="btn" data-act="folder" data-id="${esc(i.id)}">${svg('folder')} Folder</button>
        <button class="btn primary ${i.running ? 'stop' : ''}" data-act="${i.running ? 'kill' : 'play'}" data-id="${esc(i.id)}" ${busy ? 'disabled' : ''}>
          ${svg('play')} ${busy ? 'Preparing' : i.running ? 'Stop' : 'Play'}</button>
      </div>
      <div class="tabs">
        ${[['mods', 'Mods'], ['worlds', 'Worlds'], ['resourcepacks', 'Resource packs'], ['shaders', 'Shaders'], ['screenshots', 'Screenshots'], ['servers', 'Servers'], ['settings', 'Settings'], ['log', 'Log']].map(([t, l]) => `<button class="${tab === t ? 'on' : ''}" data-act="tab" data-tab="${t}">${l}</button>`).join('')}
      </div>
      <div id="tab-body">${tab === 'settings' ? settingsTab(i) : tab === 'log' ? logTab(i) : '<div class="empty">Loading…</div>'}</div>`;
  },

  mods() {
    const mv = state.modsView;
    const fab = state.instances;
    if (!mv.inst || !getInst(mv.inst)) mv.inst = state.selected || fab[0]?.id || null;
    if (!fab.length) return `<h1 class="page">Mods</h1><div class="empty"><div class="big">No instance to add mods to.</div><button class="btn primary" style="margin-top:16px" data-act="new">${svg('plus')} New instance</button></div>`;
    const inst = getInst(mv.inst);
    return `
      <h1 class="page">Mods</h1>
      <div class="toolbar">
        <select data-change="mods-inst" style="width:auto;min-width:220px">
          ${fab.map(i => `<option value="${esc(i.id)}" ${i.id === mv.inst ? 'selected' : ''}>${esc(i.name)} (${esc(i.mcVersion)} ${i.loader})</option>`).join('')}
        </select>
        <div class="seg">${[['mod', 'Mods'], ['resourcepack', 'Resource packs'], ['shader', 'Shaders'], ['datapack', 'Datapacks']].map(([t, l]) =>
          `<button class="${mv.type === t ? 'on' : ''}" data-act="mods-type" data-type="${t}">${l}</button>`).join('')}</div>
        ${srcSeg(mv.source, 'mods-source')}
        <input type="search" placeholder="Search ${mv.source === 'curseforge' ? 'CurseForge' : 'Modrinth'}" data-input="mods-q" value="${esc(mv.query)}">
      </div>
      ${!modded(inst) && mv.type === 'mod' ? '<p class="hint">This is a vanilla instance. Switch it to Fabric in its Settings tab to install mods.</p>' : ''}
      <ul class="rows" id="mod-rows"><li class="empty">Searching…</li></ul>
      <div style="text-align:center;margin-top:18px" id="mods-more"></div>`;
  },

  packs() {
    const pv = state.packsView;
    return `
      <h1 class="page">Modpacks</h1>
      <p class="tag" style="margin:-10px 0 18px">Install a pack as a new instance.</p>
      <div class="toolbar">
        ${srcSeg(pv.source, 'packs-source')}
        <input type="search" placeholder="Search ${pv.source === 'curseforge' ? 'CurseForge' : 'Modrinth'} modpacks" data-input="packs-q" value="${esc(pv.query)}">
        <span class="grow"></span>
        <button class="btn" data-act="packs-app" title="Modrinth App, Prism Launcher, MultiMC or CurseForge app">${svg('dl')} From another launcher</button>
        <button class="btn" data-act="packs-import" title="Modrinth .mrpack or CurseForge .zip">${svg('folder')} Import file</button>
      </div>
      <ul class="rows" id="pack-rows"><li class="empty">Searching…</li></ul>
      <div style="text-align:center;margin-top:18px" id="packs-more"></div>`;
  },

  skins() {
    return `
      <h1 class="page">Skins</h1>
      <p class="tag" style="margin:-10px 0 18px">Change your skin and cape, and keep a library of skins.</p>
      <div id="skins-body"><div class="empty"><span class="dot"></span> Loading…</div></div>`;
  },

  tiers() {
    if (!state.tierQuery) state.tierQuery = activeAccount()?.name || '';
    return `
      <h1 class="page" style="display:flex;align-items:center;gap:16px"><img src="img/qtiers.svg" alt="" width="52" height="52">Tiers</h1>
      <p class="tag" style="margin:-10px 0 18px">Every tier list in one place: MCTiers, PvPTiers, SubTiers, MCPVP, PVPHQ, TierMC and Minemen.</p>
      <div class="toolbar">
        <input type="search" id="tier-q" placeholder="Player name or UUID" value="${esc(state.tierQuery)}" style="max-width:340px">
        <button class="btn primary" data-act="tier-search">Look up</button>
        <button class="btn" data-act="watch-add" title="Add this player to the watchlist">Watch</button>
      </div>
      <div id="tier-out">${state.tierQuery ? '' : '<div class="empty">Type a player name and press Enter.</div>'}</div>
      <h2 class="sec"><span>Watchlist</span><span>${String((state.settings.watch || []).length).padStart(2, '0')}</span></h2>
      <ul class="rows" id="watch-rows"></ul>`;
  },

  accounts() {
    const s = state.settings;
    return `
      <h1 class="page">Accounts</h1>
      <h2 class="sec"><span>Saved</span><span>${String(state.accounts.accounts.length).padStart(2, '0')}</span></h2>
      <ul class="rows" id="acc-rows"></ul>
      <div class="grid3" style="grid-template-columns:1fr 1fr;margin-top:34px">
        <section>
          <h2 class="sec"><span>Microsoft</span></h2>
          <p class="hint" style="margin-top:14px">Opens Microsoft's own sign-in page. You type your password there, not into qlauncher; qlauncher only keeps the session token, encrypted.</p>
          <button class="btn primary" style="margin-top:14px" data-act="ms-browser">Sign in with Microsoft</button>
          ${s.msClientId ? '<button class="btn" style="margin-top:14px" data-act="ms-login">Use device code</button>' : ''}
        </section>
        <section>
          <h2 class="sec"><span>Offline</span></h2>
          <p class="hint" style="margin-top:14px">For singleplayer, LAN and offline-mode servers. Online servers need a Microsoft account.</p>
          <div style="display:flex;gap:10px;margin-top:14px">
            <input type="text" id="off-name" placeholder="Player name" maxlength="16">
            <button class="btn" data-act="add-offline">Add</button>
          </div>
        </section>
      </div>`;
  },

  settings() {
    const s = state.settings;
    return `
      <h1 class="page">Settings</h1>
      <h2 class="sec"><span>Game defaults</span></h2>
      <div class="row2">
        <label class="field"><span>Min memory (MB)</span><input type="number" min="256" step="256" data-set="memoryMin" value="${s.memoryMin}"></label>
        <label class="field"><span>Max memory (MB)</span><input type="number" min="512" step="256" data-set="memoryMax" value="${s.memoryMax}"></label>
        <label class="field"><span>Window width</span><input type="number" data-set="width" value="${s.width ?? ''}" placeholder="854"></label>
        <label class="field"><span>Window height</span><input type="number" data-set="height" value="${s.height ?? ''}" placeholder="480"></label>
      </div>
      <label class="field"><span>Extra JVM arguments</span><input type="text" data-set="jvmArgs" value="${esc(s.jvmArgs)}" placeholder="-XX:+UseZGC"></label>
      <div style="display:flex;gap:28px;margin-top:18px">
        <label class="switch"><input type="checkbox" data-set="closeOnLaunch" ${s.closeOnLaunch ? 'checked' : ''}><i></i>Minimize when the game starts</label>
        <label class="switch"><input type="checkbox" data-set="backupWorlds" ${s.backupWorlds ? 'checked' : ''}><i></i>Back up worlds before each start</label>
        <label class="switch"><input type="checkbox" data-set="showSnapshots" ${s.showSnapshots ? 'checked' : ''}><i></i>Show snapshots</label>
      </div>

      <h2 class="sec"><span>Java</span><span id="java-count"></span></h2>
      <p class="hint" style="margin-top:12px">qlauncher picks the Java version each Minecraft version asks for and downloads Eclipse Temurin when it is missing.</p>
      <ul class="rows" id="java-rows"><li class="empty small">Looking for Java…</li></ul>
      <div style="display:flex;gap:8px;margin-top:14px;flex-wrap:wrap">
        ${[8, 17, 21, 25].map(v => `<button class="btn sm" data-act="java-install" data-major="${v}">${svg('dl')} Java ${v}</button>`).join('')}
      </div>

      ${CM.map(mod => `
      <h2 class="sec"><span>${mod}</span><span>${esc((state.cm[mod]?.labels || []).join(' · '))}</span></h2>
      <label class="field"><span>${mod} source folder</span><input type="text" data-set="${mod}Repo" value="${esc(s[`${mod}Repo`])}" placeholder="${esc(state.cm[mod]?.repo || '')}"></label>
      <p class="hint">qlauncher uses the newest build in <span class="kbd">versions/&lt;mc&gt;/build/libs</span> there, then the builds shipped with qlauncher, then the latest GitHub release.</p>
      <label class="field"><span>Override jar</span>
        <div style="display:flex;gap:8px"><input type="text" data-set="${mod}Jar" value="${esc(s[`${mod}Jar`])}" placeholder="none"><button class="btn" data-act="pick-jar" data-mod="${mod}">Browse</button></div></label>`).join('')}

      <h2 class="sec"><span>CurseForge</span></h2>
      <label class="field"><span>API key</span><input type="password" data-set="curseforgeKey" value="${esc(s.curseforgeKey)}" placeholder="none"></label>
      <p class="hint">Needed for CurseForge mods and modpacks. Free at console.curseforge.com. Modrinth works without a key.</p>

      <h2 class="sec"><span>Discord</span></h2>
      <label class="field"><span>Application ID</span><input type="text" data-set="discordId" value="${esc(s.discordId)}" placeholder="off" inputmode="numeric"></label>
      <p class="hint">Shows what you play in Discord. Create an application at discord.com/developers, name it qlauncher, and paste its ID here. Empty switches it off.</p>

      <h2 class="sec"><span>Microsoft login</span></h2>
      <label class="field"><span>Azure application (client) ID</span><input type="text" data-set="msClientId" value="${esc(s.msClientId)}" placeholder="00000000-0000-0000-0000-000000000000"></label>
      <p class="hint">Optional. Only for the device code sign-in with your own Azure app; the normal "Sign in with Microsoft" button works without it.</p>

      <h2 class="sec"><span>Data</span></h2>
      <p class="hint" style="margin-top:12px">${esc(state.info?.dataDir || '')}</p>
      <button class="btn" style="margin-top:10px" data-act="data-folder">${svg('folder')} Open data folder</button>`;
  },
};

const servers = () => state.settings.servers || [];

/** Fills in the status of each server row on Home. */
function pingServers() {
  servers().forEach(async (a, n) => {
    const r = await call('servers:ping', a).catch(() => ({ online: false }));
    const sub = document.querySelector(`[data-srv-sub="${n}"]`);
    if (!sub || servers()[n] !== a) return;
    sub.textContent = r.online ? `${r.players}/${r.max} players · ${r.version} · ${r.ms} ms${r.motd ? ` · ${r.motd}` : ''}` : 'Offline or not reachable';
    if (r.icon) { const img = new Image(); img.src = r.icon; img.alt = ''; const t = document.querySelector(`[data-srv-icon="${n}"]`); t.classList.add('pic'); t.replaceChildren(img); }
  });
}

const words = k => k.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/_/g, ' ').toLowerCase();

/** Shows the on/off options of qclient and qtiers under the instance settings. */
async function loadModCfg() {
  const i = getInst(state.detail.id);
  const mods = i ? CM.filter(m => i[m] && !state.cm[m]?.wip) : [];
  const got = await Promise.all(mods.map(m => call('modcfg:get', i.id, m).catch(() => null)));
  const el = $('#cmcfg');
  if (!el || state.detail.id !== i?.id) return;
  el.innerHTML = mods.map((mod, n) => {
    const list = got[n];
    if (!list) return `<h2 class="sec"><span>${mod} options</span></h2><p class="hint" style="margin-top:12px">${mod} writes its settings on the first start. Play this instance once, then they show up here.</p>`;
    const groups = [...new Set(list.map(s => s.group))];
    return groups.map(g => `<h2 class="sec"><span>${mod} ${esc(words(g))}</span><span>${String(list.filter(s => s.group === g).length).padStart(2, '0')}</span></h2>
      <div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(230px,1fr));gap:14px 28px;margin-top:16px">${list.filter(s => s.group === g).map(s =>
        `<label class="switch"><input type="checkbox" data-cfg="${esc(JSON.stringify(s.path))}" data-mod="${mod}" ${s.value ? 'checked' : ''}><i></i>${esc(words(s.label))}</label>`).join('')}</div>`).join('');
  }).join('');
}

/** Play time of the last 14 days as [{ day, ms }], oldest first. */
function last14(i) {
  return Array.from({ length: 14 }, (_x, n) => {
    const day = new Date(Date.now() - (13 - n) * 86400000).toISOString().slice(0, 10);
    return { day, ms: i.stats?.[day] || 0 };
  });
}

/** Best tier of each watched player, and what changed since the last look. */
async function loadWatch() {
  const el = $('#watch-rows');
  if (!el) return;
  const names = state.settings.watch || [];
  if (!names.length) { el.innerHTML = '<li class="empty small">Nobody on the list. Look a player up and press Watch.</li>'; return; }
  el.innerHTML = names.map((n, k) => `<li class="row row-plain" style="grid-template-columns:1fr auto"><span><span class="name">${esc(n)}</span><span class="sub" data-watch="${k}">asking…</span></span>
    <span class="acts"><button class="btn sm" data-act="tiers-of" data-name="${esc(n)}">Open</button><button class="btn sm danger" data-act="watch-del" data-n="${k}" title="Stop watching">${svg('trash')}</button></span></li>`).join('');
  const seen = { ...(state.settings.watchSeen || {}) };
  await Promise.all(names.map(async (n, k) => {
    const r = await lookupTiers(n).catch(() => null);
    const best = r && r.sources.filter(x => x.profile).flatMap(x => sortedModes(x.profile).slice(0, 1).map(([m, t]) => ({ x, m, t }))).sort((a, b) => tierScore(a.t) - tierScore(b.t))[0];
    const now = !r ? null : best ? `${best.x.short} ${tierCode(best.t)} ${best.m}` : 'unranked';
    const sub = document.querySelector(`[data-watch="${k}"]`);
    if (sub) sub.textContent = now === null ? 'could not load' : seen[n] && seen[n] !== now ? `${now} (was ${seen[n]})` : now;
    if (now !== null) seen[n] = now;
  }));
  if (JSON.stringify(seen) !== JSON.stringify(state.settings.watchSeen || {})) await saveSetting('watchSeen', seen);
}

const SUBDIR = { worlds: 'saves', resourcepacks: 'resourcepacks', shaders: 'shaderpacks', screenshots: 'screenshots' };

/** Worlds, resource packs, shaders or screenshots of the open instance. */
async function loadContent(kind) {
  const i = getInst(state.detail.id);
  const body = $('#tab-body');
  if (!i || !body || !SUBDIR[kind]) return;
  const list = await call('content:list', i.id, kind).catch(e => { toast(e.message, true); return []; });
  if (state.view !== 'detail' || state.detail.tab !== kind || state.detail.id !== i.id) return;
  const type = { resourcepacks: 'resourcepack', shaders: 'shader' }[kind];
  const acts = o => `${kind === 'worlds' ? `<button class="btn sm" data-act="world-datapacks" data-name="${esc(o.name)}" title="Copy the datapacks downloaded for this instance into the world">Add datapacks</button><button class="btn sm" data-act="world-backup" data-name="${esc(o.name)}" title="Zip into the backups folder">Backup</button>` : ''}
    ${'enabled' in o ? `<label class="switch" title="Use in the game"><input type="checkbox" data-toggle="${kind}" data-name="${esc(o.name)}" ${o.enabled ? 'checked' : ''}><i></i></label>` : ''}
    <button class="btn sm" data-act="content-open" data-kind="${kind}" data-name="${esc(o.name)}">Open</button>
    <button class="btn sm danger" data-act="content-del" data-kind="${kind}" data-name="${esc(o.name)}" title="Move to recycle bin">${svg('trash')}</button>`;
  const size = o => (o.size == null ? '' : ` · ${(o.size / 1048576).toFixed(1)} MB`);
  body.innerHTML = `
    <div class="toolbar"><span class="muted small">${list.length} ${kind === 'resourcepacks' ? 'resource packs' : kind}</span><span class="grow"></span>
      <button class="btn" data-act="folder" data-id="${esc(i.id)}" data-sub="${SUBDIR[kind]}">${svg('folder')} Folder</button>
      ${type ? `<button class="btn primary" data-act="browse-type" data-id="${esc(i.id)}" data-type="${type}">${svg('mods')} Browse</button>` : ''}
    </div>
    ${kind === 'screenshots'
      ? `<div class="shots">${list.map(o => `<figure>${o.image ? `<img src="${o.image}" alt="${esc(o.name)}" data-act="shot-view" data-name="${esc(o.name)}">` : ''}
          <figcaption><span>${esc(o.name)}</span>${acts(o)}</figcaption></figure>`).join('')}</div>${list.length ? '' : '<div class="empty small">No screenshots yet. Press F2 in the game.</div>'}`
      : `<ul class="rows">${list.map(o => `<li class="row row-plain" style="grid-template-columns:44px 1fr auto">
          <span class="tile${o.image ? ' pic' : ''}">${o.image ? `<img src="${o.image}" alt="">` : esc((o.name[0] || '?').toUpperCase())}</span>
          <span style="min-width:0"><span class="name">${esc(o.name)}</span><span class="sub">changed ${ago(o.time)}${size(o)}</span></span>
          <span class="acts">${acts(o)}</span></li>`).join('') || `<li class="empty small">Nothing in ${SUBDIR[kind]} yet.</li>`}</ul>`}`;
}

/** Reads the game's server list, lets `change` edit it, writes it back and redraws the tab. */
async function saveGameServers(change) {
  const id = state.detail.id;
  const list = await call('content:servers', id).catch(() => []);
  change(list);
  if (await attempt(() => call('content:saveServers', id, list).then(() => true))) loadGameServers();
}

/** Servers saved in the game's own multiplayer list. */
async function loadGameServers() {
  const i = getInst(state.detail.id);
  const body = $('#tab-body');
  if (!i || !body) return;
  const list = await call('content:servers', i.id).catch(() => []);
  if (state.view !== 'detail' || state.detail.tab !== 'servers' || state.detail.id !== i.id) return;
  body.innerHTML = `<ul class="rows" style="margin-top:18px">${list.map((s, n) => `<li class="row row-plain" style="grid-template-columns:1fr auto">
      <span style="min-width:0"><input type="text" data-gs-name="${n}" value="${esc(s.name)}" maxlength="80" aria-label="Server name" style="max-width:320px"><span class="sub">${esc(s.address)} · <span data-gs="${n}">asking…</span></span></span>
      <span class="acts"><button class="btn sm" data-act="gs-home" data-address="${esc(s.address)}">Add to Home</button>
        <button class="btn sm primary" data-act="gs-join" data-address="${esc(s.address)}" ${i.running || state.busy.has(i.id) ? 'disabled' : ''}>Join</button>
        <button class="btn sm danger" data-act="gs-del" data-n="${n}" title="Remove from the game's list">${svg('trash')}</button></span></li>`).join('')
    || '<li class="empty small">No servers saved in this instance yet.</li>'}</ul>
    <div style="display:flex;gap:10px;margin-top:14px;max-width:640px">
      <input type="text" id="gs-name" placeholder="Name" maxlength="80"><input type="text" id="gs-addr" placeholder="play.example.com" maxlength="260">
      <button class="btn" data-act="gs-add">${svg('plus')} Add</button></div>`;
  list.forEach(async (s, n) => {
    const r = await call('servers:ping', s.address).catch(() => ({ online: false }));
    const el = document.querySelector(`[data-gs="${n}"]`);
    if (el) el.textContent = r.online ? `${r.players}/${r.max} players · ${r.ms} ms` : 'offline or not reachable';
  });
}

async function loadCrashes() {
  const i = getInst(state.detail.id);
  const list = i ? await call('content:list', i.id, 'crashes').catch(() => []) : [];
  const el = $('#crashes');
  if (!el) return;
  el.innerHTML = list.slice(0, 20).map(o => `<li class="row row-plain" style="grid-template-columns:1fr auto">
    <span style="min-width:0"><span class="name" style="font-size:13px">${esc(o.name)}</span><span class="sub">${ago(o.time)}</span></span>
    <span class="acts"><button class="btn sm" data-act="log-load" data-name="${esc(o.name)}">View</button>
      <button class="btn sm danger" data-act="content-del" data-kind="crashes" data-name="${esc(o.name)}" title="Move to recycle bin">${svg('trash')}</button></span></li>`).join('')
    || '<li class="empty small">No crash reports. Good.</li>';
}

function activeAccount() {
  return state.accounts.accounts.find(a => a.id === state.accounts.active) || null;
}

async function showTiers(query, force) {
  const out = $('#tier-out');
  if (!out) return;
  out.innerHTML = '<div class="empty"><span class="dot"></span> Asking seven tier lists…</div>';
  let r;
  try { r = await lookupTiers(query, force); } catch (e) { out.innerHTML = `<div class="empty">${esc(e.message)}</div>`; return; }
  if (state.view !== 'tiers' || $('#tier-out') !== out) return;
  const ranked = r.sources.filter(x => x.profile && Object.keys(x.profile.rankings).length);
  const best = ranked.flatMap(x => sortedModes(x.profile).slice(0, 1).map(([m, t]) => ({ x, m, t }))).sort((a, b) => tierScore(a.t) - tierScore(b.t))[0];
  const peakDiff = t => t.peakTier !== t.tier || t.peakPos !== t.pos;
  out.innerHTML = `
    <div class="ihead" style="margin-top:22px"><span id="tier-head"></span>
      <div class="grow">
        <h1 class="page" style="font-size:40px">${esc(r.name)}</h1>
        <div class="muted small" style="margin-top:8px">${esc(r.uuid)} · ranked on ${ranked.length} of ${r.sources.length}${best ? ` · best ${esc(best.x.short)} ${tierCode(best.t)} ${esc(best.m)}` : ''}</div>
      </div>
      <button class="btn" data-act="link" data-url="https://namemc.com/profile/${esc(r.uuid)}">NameMC ↗</button>
    </div>
    <div class="grid3" style="margin-top:30px">${r.sources.map(src => {
      const p = src.profile;
      const modes = p ? sortedModes(p) : [];
      return `<section>
        <h2 class="sec"><span style="color:${src.color}">${esc(src.name)}</span><span>${p ? esc(p.summary) : ''}</span></h2>
        <div style="padding:14px 0">
          ${!src.ok ? `<span class="muted small">Could not load (${esc(src.error || 'error')}).</span>`
            : !p ? '<span class="muted small">Not on this tier list.</span>'
            : !modes.length ? '<span class="muted small">Listed, but unranked.</span>'
            : `<div class="tchips">${modes.map(([m, t]) => tierChip(m, t)).join('')}</div>
               ${modes.some(([, t]) => peakDiff(t)) ? `<div class="hint" style="margin-top:10px">peak: ${modes.filter(([, t]) => peakDiff(t)).map(([m, t]) => `${esc(m)} ${'HMLS'[t.peakPos]}T${t.peakTier}`).join(' · ')}</div>` : ''}`}
          ${p?.region ? `<div style="margin-top:10px"><span class="chip">${esc(p.region)}</span></div>` : ''}
        </div>
        <button class="btn sm" data-act="link" data-url="${esc(src.site)}">${esc(src.site.replace(/^https:\/\/(www\.)?/, ''))} ↗</button>
      </section>`;
    }).join('')}</div>`;
  $('#tier-head').replaceWith(headCanvas({ name: r.name, skin: r.skin }, 84));
}

function instRows() {
  const f = (state.instFilter || '').toLowerCase();
  const list = state.instances.filter(i => !f || `${i.name} ${i.mcVersion} ${i.loader}`.toLowerCase().includes(f));
  if (!state.instances.length) {
    return `<li class="empty"><div class="big">No instances yet.</div>Create one: plain vanilla, Fabric, or Fabric with qtiers.<br><br>
      <button class="btn primary" data-act="new" data-preset="all">${svg('plus')} Fabric + qtiers</button>
      <button class="btn" data-act="new">${svg('plus')} Custom</button></li>`;
  }
  const row = i => `
    <li class="row row-fill" data-act="open" data-id="${esc(i.id)}">${tile(i)}
      <span><span class="name">${esc(i.name)}</span><span class="sub">${esc(instSub(i))} · ${ago(i.lastPlayed)} · ${playtime(i.playTime)}</span></span>
      <span class="acts">${CM.filter(m => i[m]).map(m => `<span class="chip acc">${m}</span>`).join('')}
        <button class="btn sm ${i.running ? '' : 'primary'}" data-act="${i.running ? 'kill' : 'play'}" data-id="${esc(i.id)}" ${state.busy.has(i.id) ? 'disabled' : ''}>${i.running ? 'Stop' : 'Play'}</button>
        <span class="arrow">↗</span></span>
    </li>`;
  // named groups first, instances without a group last; no headers while nothing is grouped
  const groups = [...new Set(list.map(i => i.group || ''))].sort((a, b) => !a - !b || a.localeCompare(b));
  return groups.map(g => (groups.length > 1 ? `<li class="grp">${esc(g || 'No group')}</li>` : '') + list.filter(i => (i.group || '') === g).map(row).join('')).join('')
    || '<li class="empty small">No match.</li>';
}

function settingsTab(i) {
  const s = state.settings;
  return `
    <div class="row2">
      <label class="field"><span>Name</span><input type="text" data-iset="name" value="${esc(i.name)}"></label>
      <label class="field"><span>Minecraft version</span><input type="text" data-iset="mcVersion" value="${esc(i.mcVersion)}"></label>
    </div>
    <label class="field"><span>Group</span><input type="text" data-iset="group" value="${esc(i.group || '')}" placeholder="none" maxlength="40" list="grp-list">
      <datalist id="grp-list">${[...new Set(state.instances.map(x => x.group).filter(Boolean))].map(g => `<option value="${esc(g)}">`).join('')}</datalist></label>
    <label class="field"><span>Loader</span>
      <div class="seg">${['vanilla', 'fabric', 'quilt', 'forge', 'neoforge'].map(l => `<button class="${i.loader === l ? 'on' : ''}" data-act="iloader" data-loader="${l}">${LOADER_NAME[l] || 'Vanilla'}</button>`).join('')}</div></label>
    ${modded(i) ? `
    <label class="field"><span>${LOADER_NAME[i.loader]} build</span><select data-iset="loaderVersion" id="loader-sel"><option value="">Latest stable</option></select></label>
    ${i.loader !== 'fabric' ? '' : CM.map(mod => `<div style="margin-top:18px"><label class="switch"><input type="checkbox" data-iset="${mod}" ${i[mod] && !state.cm[mod]?.wip ? 'checked' : ''} ${cmCovers(mod, i.mcVersion) || (i[mod] && !state.cm[mod]?.wip) ? '' : 'disabled'}><i></i>${mod} <span class="muted small">${state.cm[mod]?.wip ? '(WIP)' : cmCovers(mod, i.mcVersion) ? `(${esc(state.cm[mod]?.desc || '')})` : `(no build for ${esc(i.mcVersion)})`}</span></label></div>`).join('')}` : ''}
    <div class="row2">
      <label class="field"><span>Min memory (MB)</span><input type="number" data-iset="memoryMin" value="${i.memoryMin ?? ''}" placeholder="${s.memoryMin}"></label>
      <label class="field"><span>Max memory (MB)</span><input type="number" data-iset="memoryMax" value="${i.memoryMax ?? ''}" placeholder="${s.memoryMax}"></label>
      <label class="field"><span>Window width</span><input type="number" data-iset="width" value="${i.width ?? ''}" placeholder="${s.width ?? 854}"></label>
      <label class="field"><span>Window height</span><input type="number" data-iset="height" value="${i.height ?? ''}" placeholder="${s.height ?? 480}"></label>
    </div>
    <label class="field"><span>Java</span>
      <div style="display:flex;gap:8px"><input type="text" data-iset="javaPath" value="${esc(i.javaPath ?? '')}" placeholder="Automatic"><button class="btn" data-act="pick-java">Browse</button></div></label>
    <label class="field"><span>Extra JVM arguments</span><input type="text" data-iset="jvmArgs" value="${esc(i.jvmArgs)}"></label>
    <h2 class="sec"><span>Play time, last 14 days</span><span>${playtime(last14(i).reduce((a, b) => a + b.ms, 0))}</span></h2>
    <div class="chart" role="img" aria-label="Play time per day">${(() => { const d = last14(i); const max = Math.max(...d.map(x => x.ms), 1); return d.map(x => `<i class="${x.ms ? '' : 'zero'}" style="height:${Math.max(2, x.ms / max * 100)}%" title="${x.day}: ${playtime(x.ms)}"></i>`).join(''); })()}</div>
    <h2 class="sec"><span>Setup</span></h2>
    <div style="display:flex;gap:10px;margin-top:14px;flex-wrap:wrap;align-items:center">
      <select id="copy-from" aria-label="Copy settings from" style="width:auto;min-width:220px">${state.instances.filter(x => x.id !== i.id).map(x => `<option value="${esc(x.id)}">${esc(x.name)}</option>`).join('') || '<option value="">No other instance</option>'}</select>
      <button class="btn" data-act="copy-settings" data-id="${esc(i.id)}" title="Options, key binds, server list, qclient and qtiers settings">Copy settings from it</button>
      <button class="btn" data-act="pvp-setup" data-id="${esc(i.id)}" ${i.loader === 'fabric' ? '' : 'disabled title="Fabric instances only"'}>PvP setup</button>
      <button class="btn" data-act="mod-check" data-id="${esc(i.id)}">Check mods for problems</button>
    </div>
    <div id="cmcfg"></div>
    <h2 class="sec"><span>Danger zone</span></h2>
    <div style="display:flex;gap:10px;margin-top:14px">
      <button class="btn" data-act="dup" data-id="${esc(i.id)}">Duplicate</button>
      <button class="btn" data-act="export" data-id="${esc(i.id)}" title="Save as a Modrinth .mrpack file">Export .mrpack</button>
      <button class="btn" data-act="icon" data-id="${esc(i.id)}">Change icon</button>
      ${i.pack?.project ? `<button class="btn" data-act="pack-update" data-id="${esc(i.id)}">Check pack update</button>` : ''}
      <button class="btn danger" data-act="del" data-id="${esc(i.id)}">${svg('trash')} Move to recycle bin</button>
    </div>`;
}

function logTab(i) {
  return `<p class="hint" style="margin-top:16px">The log opens in the panel at the bottom. ${state.logs.get(i.id)?.length || 0} lines so far.</p>
    <button class="btn" style="margin-top:12px" data-act="show-log" data-id="${esc(i.id)}">Show log</button>
    <button class="btn" style="margin-top:12px" data-act="folder" data-id="${esc(i.id)}" data-sub="logs">${svg('folder')} logs folder</button>
    <button class="btn" style="margin-top:12px" data-act="folder" data-id="${esc(i.id)}" data-sub="crash-reports">${svg('folder')} crash-reports</button>
    <button class="btn" style="margin-top:12px" data-act="log-load">Load latest.log</button>
    <h2 class="sec"><span>Crash reports</span></h2>
    <ul class="rows" id="crashes"><li class="empty small">Looking…</li></ul>`;
}

// ---------- after-render loaders ----------

const AFTER = {
  async home() {
    pingServers();
    const acc = activeAccount();
    if (!acc) return;
    const r = await lookupTiers(acc.name).catch(e => ({ error: e.message }));
    const el = $('#home-tiers');
    if (!el) return;
    if (r.error) { el.innerHTML = `<li class="empty small">${esc(r.error)}</li>`; return; }
    el.innerHTML = r.sources.map(src => {
      const best = src.ok && src.profile ? sortedModes(src.profile)[0] : null;
      return `<li class="row row-fill" data-act="tiers-of" data-name="${esc(r.name)}" style="padding-top:9px;padding-bottom:9px">
        <span class="tile" style="color:${src.color};font:500 11px 'JetBrains Mono',monospace">${esc(src.short)}</span>
        <span><span class="name" style="font-size:13px">${esc(src.name)}</span><span class="sub">${!src.ok ? 'could not load' : src.profile ? esc(src.profile.summary) : 'not ranked'}</span></span>
        <span>${best ? tierChip(best[0], best[1]) : '<span class="muted small">—</span>'}</span></li>`;
    }).join('');
  },
  async tiers() {
    $('#tier-q')?.addEventListener('keydown', e => { if (e.key === 'Enter') ACTIONS['tier-search'](); });
    loadWatch();
    if (state.tierQuery) await showTiers(state.tierQuery);
  },
  detail() {
    const t = state.detail.tab;
    if (t === 'mods') loadMods();
    else if (t === 'settings') { loadLoaders(); loadModCfg(); }
    else if (t === 'servers') loadGameServers();
    else if (t === 'log') loadCrashes();
    else loadContent(t);
  },
  mods() { if (state.instances.length) searchMods(true); },
  packs() { searchPacks(true); },
  skins() { loadSkins(); },
  accounts() { renderAccRows(); },
  async settings() {
    const list = await call('java:list').catch(() => []);
    const rows = $('#java-rows');
    if (!rows) return;
    $('#java-count').textContent = String(list.length).padStart(2, '0');
    rows.innerHTML = list.map(j => `<li class="row row-plain" style="grid-template-columns:44px 1fr auto">
      <span class="tile">${j.major}</span><span><span class="name">Java ${j.major}</span><span class="sub">${esc(j.path)}</span></span>
      <span class="chip ${j.managed ? 'acc' : ''}">${j.managed ? 'qlauncher' : 'system'}</span></li>`).join('') || '<li class="empty small">No Java found. qlauncher downloads one on first launch.</li>';
  },
};

async function loadMods() {
  const i = getInst(state.detail.id);
  const body = $('#tab-body');
  if (!i || !body) return;
  const mods = await call('instances:mods', i.id).catch(e => { toast(e.message, true); return []; });
  if (state.view !== 'detail' || state.detail.tab !== 'mods') return;
  body.innerHTML = `
    <div class="toolbar">
      <input type="search" placeholder="Filter ${mods.length} mods" data-input="mod-filter">
      <span class="grow"></span>
      <button class="btn" data-act="folder" data-id="${esc(i.id)}" data-sub="mods">${svg('folder')} Folder</button>
      <button class="btn" data-act="add-jar" data-id="${esc(i.id)}">${svg('plus')} Add .jar</button>
      <button class="btn" data-act="mod-updates" data-id="${esc(i.id)}" ${modded(i) ? '' : 'disabled'}>${svg('dl')} Check updates</button>
      <button class="btn" data-act="perf" data-id="${esc(i.id)}" ${modded(i) ? '' : 'disabled'} title="Sodium, Lithium, FerriteCore, Entity Culling, ImmediatelyFast, Dynamic FPS">${svg('bars')} Performance mods</button>
      <button class="btn primary" data-act="browse-mods" data-id="${esc(i.id)}" ${modded(i) ? '' : 'disabled'}>${svg('mods')} Browse mods</button>
    </div>
    ${!modded(i) ? '<p class="hint">Vanilla instance: switch the loader to Fabric in Settings to use mods.</p>' : ''}
    <ul class="rows" id="imods">${mods.map(m => `
      <li class="row row-plain ${m.enabled ? '' : 'off'}" data-filter="${esc(`${m.title} ${m.file}`.toLowerCase())}">
        <span class="tile">${m.icon ? `<img src="${m.icon}" alt="">` : esc((m.title[0] || '?').toUpperCase())}</span>
        <span><span class="name">${esc(m.title)}</span><span class="sub">${esc(m.version)} · ${esc(m.file)}</span></span>
        <span class="acts">
          <label class="switch" title="Enabled"><input type="checkbox" data-act="mod-toggle" data-file="${esc(m.file)}" ${m.enabled ? 'checked' : ''}><i></i></label>
          <button class="btn sm danger" data-act="mod-del" data-file="${esc(m.file)}" title="Move to recycle bin">${svg('trash')}</button>
        </span>
      </li>`).join('') || '<li class="empty">No mods yet.</li>'}</ul>`;
}

async function loadLoaders() {
  const i = getInst(state.detail.id);
  const sel = $('#loader-sel');
  if (!i || !sel) return;
  const list = await call('fabric:loaders', i.mcVersion, i.loader).catch(() => []);
  sel.innerHTML = '<option value="">Latest stable</option>' + list.slice(0, 40).map(l =>
    `<option value="${esc(l.version)}" ${l.version === i.loaderVersion ? 'selected' : ''}>${esc(l.version)}${l.stable ? '' : ' (beta)'}</option>`).join('');
}

let searchSeq = 0;
async function searchMods(reset) {
  const mv = state.modsView;
  const inst = getInst(mv.inst);
  if (!inst) return;
  const seq = ++searchSeq;
  if (reset) { mv.hits = []; mv.total = 0; }
  const cf = mv.source === 'curseforge';
  if (needsKey(mv.source)) { $('#mod-rows').innerHTML = cfNoKey(); $('#mods-more').innerHTML = ''; return; }
  const [res, installed] = await Promise.all([
    call(cf ? 'cf:search' : 'modrinth:search', { query: mv.query, mcVersion: inst.mcVersion, loader: modded(inst) ? (inst.loader === 'quilt' ? 'fabric' : inst.loader) : null, offset: mv.hits.length, type: mv.type }),
    call(cf ? 'cf:installed' : 'modrinth:installed', inst.id),
  ]).catch(e => { toast(e.message, true); return [null, []]; });
  if (seq !== searchSeq || state.view !== 'mods' || !res) return;
  mv.hits.push(...res.hits);
  mv.total = res.total;
  mv.installed = new Set(installed);
  renderModHits();
}

function renderModHits() {
  const mv = state.modsView;
  const el = $('#mod-rows');
  if (!el) return;
  const inst = getInst(mv.inst);
  const canInstall = mv.type !== 'mod' || modded(inst);
  el.innerHTML = mv.hits.map(h => `
    <li class="row row-plain">
      <span class="tile pic">${h.icon ? `<img src="${esc(h.icon)}" alt="" loading="lazy">` : esc(h.title[0])}</span>
      <span style="min-width:0"><span class="name">${esc(h.title)} <span class="muted small">by ${esc(h.author)}</span></span>
        <span class="sub">${esc(h.description)}</span>
        <span class="chips" style="margin-top:7px">${(h.categories || []).slice(0, 4).map(c => `<span class="chip">${esc(c)}</span>`).join('')}<span class="chip">${fmtNum(h.downloads)} ↓</span></span></span>
      <span class="acts">${mv.installed.has(h.id)
        ? '<span class="chip acc">installed</span>'
        : `<button class="btn sm primary" data-act="install" data-project="${esc(h.id)}" ${canInstall ? '' : 'disabled'}>${svg('dl')} Install</button>`}</span>
    </li>`).join('') || '<li class="empty">Nothing found.</li>';
  $('#mods-more').innerHTML = mv.hits.length < mv.total ? '<button class="btn" data-act="mods-more">Load more</button>' : '';
}

function renderAccRows() {
  const el = $('#acc-rows');
  if (!el) return;
  el.innerHTML = '';
  if (!state.accounts.accounts.length) { el.innerHTML = '<li class="empty small">No accounts yet.</li>'; return; }
  for (const a of state.accounts.accounts) {
    const li = document.createElement('li');
    li.className = 'row row-plain';
    li.appendChild(headCanvas(a, 44));
    const mid = document.createElement('span');
    mid.innerHTML = `<span class="name">${esc(a.name)}</span><span class="sub">${a.type === 'microsoft' ? 'Microsoft' : 'Offline'} · ${esc(a.uuid)}</span>`;
    li.appendChild(mid);
    const acts = document.createElement('span');
    acts.className = 'acts';
    acts.innerHTML = (a.id === state.accounts.active ? '<span class="chip acc">active</span>' : `<button class="btn sm" data-act="acc-use" data-id="${esc(a.id)}">Use</button>`)
      + `<button class="btn sm danger" data-act="acc-del" data-id="${esc(a.id)}">${svg('trash')}</button>`;
    li.appendChild(acts);
    el.appendChild(li);
  }
}

// ---------- sources (Modrinth / CurseForge) ----------

const srcSeg = (cur, act) => `<div class="seg">${[['modrinth', 'Modrinth'], ['curseforge', 'CurseForge']].map(([v, l]) =>
  `<button class="${cur === v ? 'on' : ''}" data-act="${act}" data-source="${v}">${l}</button>`).join('')}</div>`;
const needsKey = src => src === 'curseforge' && !state.settings.curseforgeKey;
const cfNoKey = () => `<li class="empty"><div class="big">CurseForge needs an API key.</div>
  CurseForge only answers launchers that send a key. Get a free one at console.curseforge.com and paste it in Settings.<br><br>
  <button class="btn primary" data-act="nav" data-view="settings">Open Settings</button>
  <button class="btn" data-act="link" data-url="https://console.curseforge.com/">Get a key ↗</button></li>`;

/** Lists files that CurseForge authors only allow to be downloaded from the site. */
function blockedModal(list, instId) {
  const bg = document.createElement('div');
  bg.className = 'modal-bg';
  bg.innerHTML = `<div class="modal"><h3>Manual downloads</h3>
    <p class="tag" style="margin-top:12px">The authors of ${list.length === 1 ? 'this file' : `these ${list.length} files`} only allow downloads from the CurseForge site. Download each one, then put it in the folder named under it.</p>
    <ul class="rows" style="margin-top:14px">${list.map(b => `<li class="row row-plain" style="grid-template-columns:1fr auto">
      <span style="min-width:0"><span class="name" style="font-size:13px">${esc(b.name)}</span><span class="sub">${esc(b.folder || 'mods')} folder</span></span>
      <button class="btn sm" data-act="link" data-url="${esc(b.url)}">Open page ↗</button></li>`).join('')}</ul>
    <div class="foot"><button class="btn" data-act="folder" data-id="${esc(instId)}">${svg('folder')} Open instance folder</button><button class="btn primary" id="b-ok">Done</button></div></div>`;
  document.body.appendChild(bg);
  bg.querySelector('#b-ok').addEventListener('click', () => bg.remove());
}

// ---------- modpacks ----------

let packSeq = 0;
async function searchPacks(reset) {
  const pv = state.packsView;
  const el = $('#pack-rows');
  if (!el) return;
  const seq = ++packSeq;
  if (reset) { pv.hits = []; pv.total = 0; }
  if (needsKey(pv.source)) { el.innerHTML = cfNoKey(); $('#packs-more').innerHTML = ''; return; }
  const res = await call(pv.source === 'curseforge' ? 'cf:search' : 'modrinth:search', { query: pv.query, loader: null, offset: pv.hits.length, type: 'modpack' })
    .catch(e => { toast(e.message, true); return null; });
  if (seq !== packSeq || state.view !== 'packs') return;
  if (!res) { if (!pv.hits.length) el.innerHTML = '<li class="empty">Could not search.</li>'; return; }
  pv.hits.push(...res.hits);
  pv.total = res.total;
  el.innerHTML = pv.hits.map(h => `
    <li class="row row-plain">
      <span class="tile pic">${h.icon ? `<img src="${esc(h.icon)}" alt="" loading="lazy">` : esc(h.title[0])}</span>
      <span style="min-width:0"><span class="name">${esc(h.title)} <span class="muted small">by ${esc(h.author)}</span></span>
        <span class="sub">${esc(h.description)}</span>
        <span class="chips" style="margin-top:7px">${(h.categories || []).slice(0, 4).map(c => `<span class="chip">${esc(c)}</span>`).join('')}<span class="chip">${fmtNum(h.downloads)} ↓</span></span></span>
      <span class="acts"><button class="btn sm primary" data-act="pack-open" data-project="${esc(h.id)}">${svg('dl')} Install</button></span>
    </li>`).join('') || '<li class="empty">Nothing found.</li>';
  $('#packs-more').innerHTML = pv.hits.length < pv.total ? '<button class="btn" data-act="packs-more">Load more</button>' : '';
}

/** Runs a pack install, then opens the new instance. */
async function installPack(fn, label) {
  if (state.packBusy) return toast('Another pack is still installing.', true);
  state.packBusy = true;
  if (label) toast(`Installing ${label}. This can take a few minutes.`);
  const r = await attempt(fn);
  state.packBusy = false;
  setStatus('Ready.');
  if (!r) return;
  await refresh();
  state.selected = r.inst.id;
  localStorage.setItem('selected', r.inst.id);
  toast(`Installed ${r.inst.name}.`);
  go('detail', { detail: { id: r.inst.id, tab: 'mods' } });
  if (r.missing) toast(`${r.missing} file${r.missing === 1 ? '' : 's'} of this pack no longer exist on CurseForge.`, true);
  if (r.blocked?.length) blockedModal(r.blocked, r.inst.id);
}

async function openPack(hit) {
  const source = state.packsView.source;
  const bg = document.createElement('div');
  bg.className = 'modal-bg';
  bg.innerHTML = `<div class="modal" role="dialog" aria-label="Install modpack">
    <h3>Install pack</h3>
    <p class="tag" style="margin-top:12px"><b>${esc(hit.title)}</b> by ${esc(hit.author)}, from ${source === 'curseforge' ? 'CurseForge' : 'Modrinth'}. It becomes a new instance.</p>
    <label class="field"><span>Instance name</span><input type="text" id="p-name" placeholder="${esc(hit.title)}"></label>
    <label class="field"><span>Version</span><select id="p-ver" disabled><option>Loading versions…</option></select></label>
    <div class="foot"><button class="btn" id="p-cancel">Cancel</button><button class="btn primary" id="p-ok" disabled>${svg('dl')} Install</button></div></div>`;
  document.body.appendChild(bg);
  const close = () => bg.remove();
  bg.addEventListener('mousedown', e => { if (e.target === bg) close(); });
  bg.querySelector('#p-cancel').addEventListener('click', close);
  const versions = await call('packs:versions', source, hit.id).catch(e => { toast(e.message, true); return null; });
  if (!bg.isConnected) return;
  if (!versions) return close();
  const sel = bg.querySelector('#p-ver');
  if (!versions.length) { sel.innerHTML = '<option>No Fabric version of this pack</option>'; return; }
  sel.innerHTML = versions.slice(0, 100).map(v => `<option value="${esc(v.id)}">${esc(v.name)}</option>`).join('');
  sel.disabled = false;
  const ok = bg.querySelector('#p-ok');
  ok.disabled = false;
  ok.addEventListener('click', () => {
    const opts = { source, project: hit.id, version: sel.value, name: bg.querySelector('#p-name').value.trim() || hit.title, icon: hit.icon };
    close();
    installPack(() => call('packs:install', opts), hit.title);
  });
}

// ---------- update screens ----------

/** One window for launcher, mod and pack updates. `versions` and `body` are HTML; without `onOk` it only has Close. */
function updateModal({ label, title, versions = '', body, ok, onOk }) {
  document.querySelector('.modal-bg.updates')?.remove();
  const bg = document.createElement('div');
  bg.className = 'modal-bg updates';
  bg.innerHTML = `<div class="modal upd" role="dialog" aria-label="${esc(title)}">
    <header><span class="upd-ic">${svg('dl')}</span><div><span class="upd-label">${esc(label || 'Updates')}</span><h3>${esc(title)}</h3>${versions ? `<div class="upd-ver">${versions}</div>` : ''}</div></header>
    <div class="upd-body">${body}</div>
    <div class="upd-bar"><i></i></div>
    <div class="foot"><button class="btn" id="u-no">${onOk ? 'Later' : 'Close'}</button>${onOk ? `<button class="btn primary" id="u-ok">${esc(ok)}</button>` : ''}</div></div>`;
  document.body.appendChild(bg);
  bg.addEventListener('mousedown', e => { if (e.target === bg && !bg.querySelector('#u-no').disabled) bg.remove(); });
  bg.querySelector('#u-no').addEventListener('click', () => bg.remove());
  bg.querySelector('#u-ok')?.addEventListener('click', () => onOk(bg));
  (bg.querySelector('#u-ok') || bg.querySelector('#u-no')).focus();
  return bg;
}

const jump = (from, to) => `<s>${esc(from)}</s> <span>→</span> <b>${esc(to)}</b>`;

/** Release notes: headings, lists, bold and code; everything else stays text. */
function notesHtml(md) {
  return esc(md.replace(/\r/g, '').replace(/\n {2,}(?=\S)/g, ' ')).split('\n').map(l => l.trim()).filter(Boolean)
    .map(l => /^#+ /.test(l) ? `<h4>${l.replace(/^#+ /, '')}</h4>` : `<p${/^[-*] /.test(l) ? ' class="li"' : ''}>${l.replace(/^[-*] /, '')}</p>`)
    .join('').replace(/\*\*(.+?)\*\*/g, '<b>$1</b>').replace(/`([^`]+)`/g, '<code>$1</code>');
}

function modUpdateScreen(id, { list, own }) {
  const row = (m, sub, end) => `<li class="row row-plain"><span class="tile">${m.icon ? `<img src="${m.icon}" alt="">` : esc((m.title[0] || '?').toUpperCase())}</span>
    <span style="min-width:0"><span class="name">${esc(m.title)}</span><span class="sub upd-ver">${sub}</span></span>${end}</li>`;
  const body = `<ul class="rows">${list.map(u => row(u, jump(u.current || u.from, u.version || u.to),
    `<label class="switch" title="Update ${esc(u.title)}"><input type="checkbox" checked value="${esc(`${u.source}:${u.project}`)}"><i></i></label>`)).join('')}${
    own.map(o => row(o, esc(o.version), '<span class="chip acc">Updates itself</span>')).join('')}</ul>${
    list.length ? '' : `<p class="upd-ok">Every mod is up to date.</p>`}`;
  const n = list.length;
  const bg = updateModal({
    label: getInst(id)?.name, title: n ? `${n} mod update${n === 1 ? '' : 's'}` : 'All up to date', body, ok: `Update ${n}`,
    onOk: n ? async w => {
      const picked = [...w.querySelectorAll('input:checked')].map(c => c.value);
      const ok = w.querySelector('#u-ok');
      ok.disabled = w.querySelector('#u-no').disabled = true;
      ok.textContent = 'Updating…';
      w.querySelector('.upd-bar').classList.add('busy');
      const done = await attempt(() => call('mods:updateAll', id, picked));
      w.remove();
      if (done !== undefined) toast(`Updated ${done} mod${done === 1 ? '' : 's'}.`);
      await refresh();
      loadMods();
    } : null,
  });
  bg.addEventListener('change', () => {
    const c = bg.querySelectorAll('input:checked').length;
    const ok = bg.querySelector('#u-ok');
    ok.textContent = `Update ${c}`;
    ok.disabled = !c;
  });
}

const askedUpdates = new Set();
/** Shows the update window when GitHub has a newer launcher. Each version is offered once per run. */
async function checkAppUpdate() {
  const u = await call('app:update').catch(() => null);
  if (!u || askedUpdates.has(u.version) || $('.modal-bg')) return; // another window is open: ask at the next check
  askedUpdates.add(u.version);
  updateModal({
    label: 'New version', title: 'qlauncher', versions: jump(u.current, u.version),
    body: notesHtml(u.notes) || '<p>No release notes.</p>', ok: u.portable ? 'Open download page' : 'Update and restart',
    onOk: async bg => {
      const [ok, no] = [bg.querySelector('#u-ok'), bg.querySelector('#u-no')];
      ok.disabled = no.disabled = true;
      ok.textContent = 'Starting…';
      try {
        await call('app:install');
        if (u.portable) bg.remove();
      } catch (e) {
        no.disabled = false;
        ok.textContent = 'Failed';
        bg.querySelector('.upd-body').innerHTML = `<p class="upd-err">The update could not be installed: ${esc(e.message)}</p>
          <button class="btn" data-act="link" data-url="https://github.com/Adrian1337afk/qlauncher/releases/latest">Open download page ↗</button>`;
      }
    },
  });
}

/** Brings qtiers and qclient up to date in every instance and says what changed. */
async function syncClientMods() {
  const done = await call('clientmods:sync').catch(() => []);
  for (const mod of new Set(done.map(u => u.mod))) {
    const of = done.filter(u => u.mod === mod);
    toast(`${mod} updated to ${of[0].to} in ${of.length === 1 ? of[0].name : `${of.length} instances`}.`);
  }
  if (done.length) { state.cm = await call('clientmods:status', null).catch(() => state.cm); loadMods(); }
}

// ---------- skins ----------

const msAccounts = () => state.accounts.accounts.filter(a => a.type === 'microsoft');

/** Front view of a skin on a 16x32 canvas, with the second layer on top. */
function drawSkin(c, img, slim) {
  const g = c.getContext('2d');
  g.imageSmoothingEnabled = false;
  g.clearRect(0, 0, 16, 32);
  const legacy = img.naturalHeight === 32; // old 64x32 skins: left limbs mirror the right ones
  const w = slim ? 3 : 4;
  const part = (sx, sy, sw, sh, dx, dy, flip) => {
    if (!flip) return g.drawImage(img, sx, sy, sw, sh, dx, dy, sw, sh);
    g.save(); g.translate(dx + sw, dy); g.scale(-1, 1); g.drawImage(img, sx, sy, sw, sh, 0, 0, sw, sh); g.restore();
  };
  part(8, 8, 8, 8, 4, 0);
  part(20, 20, 8, 12, 4, 8);
  part(44, 20, w, 12, 4 - w, 8);
  if (legacy) part(44, 20, w, 12, 12, 8, true); else part(36, 52, w, 12, 12, 8);
  part(4, 20, 4, 12, 4, 20);
  if (legacy) part(4, 20, 4, 12, 8, 20, true); else part(20, 52, 4, 12, 8, 20);
  // old skins sometimes fill the hat layer with solid colour; the game ignores such a hat
  let hat = true;
  if (legacy) {
    try {
      const t = document.createElement('canvas');
      t.width = t.height = 8;
      const tg = t.getContext('2d');
      tg.drawImage(img, 40, 8, 8, 8, 0, 0, 8, 8);
      hat = tg.getImageData(0, 0, 8, 8).data.some((v, i) => i % 4 === 3 && v < 255);
    } catch { /* remote image: pixels are not readable, draw the hat */ }
  }
  if (hat) part(40, 8, 8, 8, 4, 0);
  if (!legacy) { part(20, 36, 8, 12, 4, 8); part(44, 36, w, 12, 4 - w, 8); part(52, 52, w, 12, 12, 8); part(4, 36, 4, 12, 4, 20); part(4, 52, 4, 12, 8, 20); }
}

/** Builds a turnable 3D model of a skin (and cape) out of textured boxes. */
function skin3d(el) {
  const img = new Image();
  img.onload = () => {
    const S = 6; // screen pixels per skin pixel
    const tall = img.naturalHeight >= 64;
    const arm = el.dataset.variant === 'slim' ? 3 : 4;
    const model = document.createElement('div');
    model.className = 'model';
    const face = (box, w, h, u, v, transform, src = el.dataset.skin, sheet = [64, tall ? 64 : 32]) => {
      const f = document.createElement('div');
      f.className = 'face';
      f.style.cssText = `width:${w * S}px;height:${h * S}px;left:${-w * S / 2}px;top:${-h * S / 2}px;transform:${transform};background-size:${sheet[0] * S}px ${sheet[1] * S}px;background-position:${-u * S}px ${-v * S}px`;
      f.style.backgroundImage = `url("${src}")`;
      box.appendChild(f);
    };
    // a box of w x h x d skin pixels whose texture starts at (u, v), centred at (x, y)
    const box = (x, y, w, h, d, u, v, grow = 1) => {
      const b = document.createElement('div');
      b.className = 'box';
      b.style.transform = `translate3d(${x * S}px, ${y * S}px, 0) scale3d(${grow}, ${grow}, ${grow})`;
      face(b, w, h, u + d, v + d, `translateZ(${d * S / 2}px)`);
      face(b, w, h, u + d + w + d, v + d, `rotateY(180deg) translateZ(${d * S / 2}px)`);
      face(b, d, h, u, v + d, `rotateY(-90deg) translateZ(${w * S / 2}px)`);
      face(b, d, h, u + d + w, v + d, `rotateY(90deg) translateZ(${w * S / 2}px)`);
      face(b, w, d, u + d, v, `rotateX(90deg) translateZ(${h * S / 2}px)`);
      face(b, w, d, u + d + w, v, `rotateX(-90deg) translateZ(${h * S / 2}px)`);
      model.appendChild(b);
    };
    box(0, 4, 8, 8, 8, 0, 0);
    if (tall) box(0, 4, 8, 8, 8, 32, 0, 1.12); // hat layer
    box(0, 14, 8, 12, 4, 16, 16);
    box(-4 - arm / 2, 14, arm, 12, 4, 40, 16);
    box(4 + arm / 2, 14, arm, 12, 4, tall ? 32 : 40, tall ? 48 : 16);
    box(-2, 26, 4, 12, 4, 0, 16);
    box(2, 26, 4, 12, 4, tall ? 16 : 0, tall ? 48 : 16);
    if (el.dataset.cape) {
      const c = document.createElement('div');
      c.className = 'box';
      c.style.transform = `translate3d(0, ${16 * S}px, ${-3 * S}px) rotateX(-8deg)`;
      face(c, 10, 16, 1, 1, 'rotateY(180deg)', el.dataset.cape, [64, 32]);
      face(c, 10, 16, 12, 1, 'translateZ(1px)', el.dataset.cape, [64, 32]);
      model.appendChild(c);
    }
    let angle = -28;
    const turn = () => { model.style.transform = `rotateX(-8deg) rotateY(${angle}deg)`; };
    turn();
    el.replaceChildren(model);
    el.onpointerdown = e => {
      el.setPointerCapture(e.pointerId);
      let last = e.clientX;
      el.onpointermove = m => { angle += (m.clientX - last) * 0.9; last = m.clientX; turn(); };
      el.onpointerup = () => { el.onpointermove = null; };
    };
  };
  img.src = el.dataset.skin;
}

function paintSkins() {
  document.querySelectorAll('.skin3d').forEach(skin3d);
  document.querySelectorAll('canvas[data-skin]').forEach(c => {
    const img = new Image();
    img.onload = () => drawSkin(c, img, c.dataset.variant === 'slim');
    img.src = c.dataset.skin;
  });
  document.querySelectorAll('canvas[data-cape]').forEach(c => {
    const img = new Image();
    img.onload = () => {
      const g = c.getContext('2d'), k = img.naturalWidth / 64;
      g.imageSmoothingEnabled = false;
      g.drawImage(img, k, k, 10 * k, 16 * k, 0, 0, 10, 16);
    };
    img.src = c.dataset.cape;
  });
}

async function syncAccounts() {
  state.accounts = await call('accounts:list');
  renderAccount();
}

async function loadSkins() {
  const sk = state.skins;
  const ms = msAccounts();
  if (!ms.some(a => a.id === sk.acc)) sk.acc = (ms.find(a => a.id === state.accounts.active) || ms[0])?.id || null;
  sk.profile = null;
  sk.error = null;
  sk.library = await call('skins:library').catch(() => []);
  drawSkinsView();
  if (!sk.acc) return;
  const acc = sk.acc;
  try { sk.profile = await call('skins:profile', acc); } catch (e) { sk.error = e.message; }
  if (sk.acc !== acc) return;
  await syncAccounts();
  drawSkinsView();
}

async function reloadLibrary() {
  state.skins.library = await call('skins:library').catch(() => []);
  drawSkinsView();
}

function drawSkinsView() {
  const el = $('#skins-body');
  if (!el || state.view !== 'skins') return;
  const sk = state.skins, ms = msAccounts(), p = sk.profile;
  const canApply = !!p;
  let account;
  if (!ms.length) {
    account = `<div class="empty"><div class="big">No Microsoft account.</div>Skins and capes are changed on a Microsoft account. You can still collect skins in the library below.<br><br>
      <button class="btn primary" data-act="nav" data-view="accounts">Sign in</button></div>`;
  } else if (sk.error) {
    account = `<div class="empty">${esc(sk.error)}<br><br><button class="btn" data-act="skin-reload">Try again</button></div>`;
  } else if (!p) {
    account = '<div class="empty"><span class="dot"></span> Loading your skin…</div>';
  } else {
    const worn = p.capes.find(c => c.active);
    account = `
      <div class="skin-now">
        ${p.skin ? `<div class="skin3d" data-skin="${esc(p.skin.url)}" data-variant="${p.skin.variant}" data-cape="${esc(worn?.url || '')}" title="Drag to turn"></div>` : '<span class="skin big ph">default</span>'}
        <div>
          <div class="name" style="font-size:22px;font-weight:500">${esc(p.name)}</div>
          <div class="sub" style="margin-top:6px">${p.skin ? `${p.skin.variant === 'slim' ? 'Slim' : 'Classic'} model` : 'Default skin'} · ${worn ? `${esc(worn.name)} cape` : 'no cape'}</div>
          ${ms.length > 1 ? `<select data-change="skin-acc" style="margin-top:14px;width:auto;min-width:200px">${ms.map(a => `<option value="${esc(a.id)}" ${a.id === sk.acc ? 'selected' : ''}>${esc(a.name)}</option>`).join('')}</select>` : ''}
          <div style="display:flex;gap:8px;margin-top:16px;flex-wrap:wrap">
            <button class="btn" data-act="skin-save" ${p.skin ? '' : 'disabled'}>${svg('dl')} Save to library</button>
            <button class="btn" data-act="skin-reset" ${p.skin ? '' : 'disabled'}>Reset to default</button>
          </div>
        </div>
      </div>
      <h2 class="sec"><span>Capes</span><span>${String(p.capes.length).padStart(2, '0')}</span></h2>
      ${p.capes.length ? `<div class="skgrid">
        <div class="skcard ${worn ? '' : 'on'}"><span class="cape ph">—</span><span class="name">No cape</span>
          ${worn ? '<button class="btn sm" data-act="cape" data-cape="">Wear none</button>' : '<span class="chip acc">active</span>'}</div>
        ${p.capes.map(c => `<div class="skcard ${c.active ? 'on' : ''}"><canvas class="cape" width="10" height="16" data-cape="${esc(c.url)}"></canvas><span class="name">${esc(c.name)}</span>
          ${c.active ? '<span class="chip acc">active</span>' : `<button class="btn sm primary" data-act="cape" data-cape="${esc(c.id)}">Wear</button>`}</div>`).join('')}
      </div>` : '<p class="hint" style="margin-top:14px">This account owns no capes.</p>'}`;
  }
  el.innerHTML = `${account}
    <h2 class="sec"><span>Library</span><span>${String(sk.library.length).padStart(2, '0')}</span></h2>
    <div class="toolbar" style="margin-top:14px">
      <button class="btn" data-act="skin-import">${svg('plus')} Add PNG</button>
      <input type="text" id="skin-player" placeholder="Player name" maxlength="16" style="max-width:200px">
      <button class="btn" data-act="skin-copy">Copy that player's skin</button>
    </div>
    ${sk.library.length ? `<div class="skgrid">${sk.library.map(s => `
      <div class="skcard"><canvas class="skin" width="16" height="32" data-skin="${s.data}" data-variant="${s.variant}"></canvas>
        <span class="name">${esc(s.name)}</span>
        <div class="seg sm">${[['classic', 'Classic'], ['slim', 'Slim']].map(([v, l]) => `<button class="${s.variant === v ? 'on' : ''}" data-act="skin-variant" data-id="${s.id}" data-variant="${v}">${l}</button>`).join('')}</div>
        <div style="display:flex;gap:6px">
          <button class="btn sm primary" data-act="skin-apply" data-id="${s.id}" ${canApply ? '' : 'disabled'}>Wear</button>
          <button class="btn sm danger" data-act="skin-del" data-id="${s.id}" title="Move to recycle bin">${svg('trash')}</button>
        </div></div>`).join('')}</div>`
      : '<div class="empty small">No skins saved yet. Add a PNG file or copy a player\'s skin.</div>'}`;
  paintSkins();
  $('#skin-player')?.addEventListener('keydown', e => { if (e.key === 'Enter') ACTIONS['skin-copy'](); });
}

/** Runs a skin or cape change on the account and shows the new profile. */
async function skinChange(el, fn, msg) {
  if (el) el.disabled = true;
  const r = await attempt(fn);
  if (!r) { if (el) el.disabled = false; return; }
  state.skins.profile = r;
  await syncAccounts();
  drawSkinsView();
  toast(msg);
}

// ---------- new instance modal ----------

async function openNew(preset, mc) {
  const want = (preset === 'all' ? CM : CM.includes(preset) ? [preset] : []).filter(mod => !state.cm[mod]?.wip);
  const m = { name: '', mc: mc || null, loader: want.length ? 'fabric' : 'vanilla', qclient: want.includes('qclient'), qtiers: want.includes('qtiers'), filter: '' };
  if (!state.versions) state.versions = await attempt(() => call('versions:list'));
  if (!state.fabricGames) state.fabricGames = await call('fabric:games').catch(() => []);
  if (!state.versions) return;
  if (!m.mc) {
    const ok = v => v.type === 'release' && state.fabricGames.includes(v.id) && want.every(mod => cmCovers(mod, v.id));
    m.mc = (want.length && state.versions.versions.find(ok))?.id || state.versions.latest.release;
  }

  const bg = document.createElement('div');
  bg.className = 'modal-bg';
  document.body.appendChild(bg);
  const close = () => bg.remove();
  bg.addEventListener('mousedown', e => { if (e.target === bg) close(); });

  const draw = () => {
    const vs = state.versions.versions.filter(v => (state.settings.showSnapshots || v.type === 'release') && v.id.includes(m.filter));
    const fabricOk = state.fabricGames.includes(m.mc);
    const ok = Object.fromEntries(CM.map(mod => [mod, fabricOk && cmCovers(mod, m.mc)]));
    if (!fabricOk && m.loader === 'fabric') m.loader = 'vanilla';
    for (const mod of CM) if (m.loader !== 'fabric' || !ok[mod]) m[mod] = false;
    bg.innerHTML = `<div class="modal" role="dialog" aria-label="New instance">
      <h3>New instance</h3>
      <label class="field"><span>Name</span><input type="text" id="n-name" value="${esc(m.name)}" placeholder="${esc(`${m.mc}${m.loader === 'fabric' ? ' Fabric' : ''}${CM.filter(x => m[x]).map(x => ` ${x}`).join('')}`)}"></label>
      <label class="field"><span>Minecraft version · ${esc(m.mc)}</span><input type="search" id="n-filter" placeholder="Filter versions" value="${esc(m.filter)}">
        <div class="verlist">${vs.slice(0, 300).map(v => `<button class="${v.id === m.mc ? 'on' : ''}" data-v="${esc(v.id)}"><span>${esc(v.id)}</span><span class="muted small">${v.type} · ${v.released.slice(0, 10)}</span></button>`).join('')}</div></label>
      <label class="field"><span>Loader</span><div class="seg">
        <button class="${m.loader === 'vanilla' ? 'on' : ''}" data-l="vanilla">Vanilla</button>
        <button class="${m.loader === 'fabric' ? 'on' : ''}" data-l="fabric" ${fabricOk ? '' : 'disabled title="Fabric does not support this version"'}>Fabric</button>
        ${['quilt', 'forge', 'neoforge'].map(l => `<button class="${m.loader === l ? 'on' : ''}" data-l="${l}">${LOADER_NAME[l]}</button>`).join('')}</div></label>
      ${CM.map(mod => `<div style="margin-top:14px"><label class="switch"><input type="checkbox" data-cm="${mod}" ${m[mod] ? 'checked' : ''} ${ok[mod] && m.loader === 'fabric' ? '' : 'disabled'}><i></i>
        ${mod} <span class="muted small">${state.cm[mod]?.wip ? '(WIP)' : ok[mod] ? `(${esc(state.cm[mod]?.desc || '')})` : `(Fabric only · builds: ${esc((state.cm[mod]?.labels || []).join(', ') || 'none')})`}</span></label></div>`).join('')}
      <p class="hint">Turning one on also adds Fabric API and Mod Menu.</p>
      <div class="foot"><button class="btn" id="n-cancel">Cancel</button><button class="btn primary" id="n-ok">${svg('plus')} Create</button></div>
    </div>`;
    const nm = bg.querySelector('#n-name');
    nm.addEventListener('input', () => { m.name = nm.value; });
    const fl = bg.querySelector('#n-filter');
    fl.addEventListener('input', () => { m.filter = fl.value.trim(); draw(); const f = bg.querySelector('#n-filter'); f.focus(); f.setSelectionRange(f.value.length, f.value.length); });
    bg.querySelectorAll('[data-v]').forEach(b => b.addEventListener('click', () => { m.mc = b.dataset.v; draw(); }));
    bg.querySelectorAll('[data-l]').forEach(b => b.addEventListener('click', () => { m.loader = b.dataset.l; draw(); }));
    bg.querySelectorAll('[data-cm]').forEach(c => c.addEventListener('change', e => { m[c.dataset.cm] = e.target.checked; draw(); }));
    bg.querySelector('#n-cancel').addEventListener('click', close);
    bg.querySelector('#n-ok').addEventListener('click', async () => {
      const inst = await attempt(() => call('instances:create', { name: m.name, mcVersion: m.mc, loader: m.loader, qclient: m.qclient, qtiers: m.qtiers }));
      if (!inst) return;
      close();
      state.selected = inst.id;
      localStorage.setItem('selected', inst.id);
      await refresh();
      toast(`Created ${inst.name}.`);
      go('detail', { detail: { id: inst.id, tab: 'mods' } });
    });
    bg.querySelector('.on[data-v]')?.scrollIntoView({ block: 'center' });
  };
  draw();
}

function msModal(code) {
  document.querySelector('.modal-bg.ms')?.remove();
  const bg = document.createElement('div');
  bg.className = 'modal-bg ms';
  bg.innerHTML = `<div class="modal"><h3>Sign in</h3>
    <p class="tag" style="margin-top:12px">Your browser opened <b>${esc(code.url)}</b>. Enter this code there:</p>
    <div class="code">${esc(code.userCode)}</div>
    <p class="hint"><span class="dot"></span> Waiting for Microsoft…</p>
    <div class="foot"><button class="btn" data-act="copy-code" data-code="${esc(code.userCode)}">Copy code</button><button class="btn" id="ms-hide">Hide</button></div></div>`;
  document.body.appendChild(bg);
  bg.querySelector('#ms-hide').addEventListener('click', () => bg.remove());
}

// ---------- actions ----------

async function play(id, server) {
  if (!state.accounts.accounts.length) {
    toast('Add an account first: offline or Microsoft.');
    return go('accounts');
  }
  state.busy.add(id);
  state.logInst = id;
  refreshLogSelect();
  rerenderSoft();
  try {
    await call('instances:launch', id, server);
  } catch (e) {
    toast(e.message, true);
    openConsole(true);
  } finally {
    state.busy.delete(id);
    await refresh();
    rerenderSoft();
  }
}

/** Re-renders views that show run state without losing scroll or inputs on others. */
function rerenderSoft() {
  if (state.view === 'home') render();
  else if (state.view === 'instances') { const el = $('#inst-rows'); if (el) el.innerHTML = instRows(); }
  else if (state.view === 'detail') {
    const keep = $('#main').scrollTop;
    render();
    $('#main').scrollTop = keep;
  }
}

const ACTIONS = {
  nav: d => go(d.view),
  link: d => call('shell:open', d.url),
  open: d => go('detail', { detail: { id: d.id, tab: 'mods' } }),
  tab: d => { state.detail.tab = d.tab; render(); },
  new: d => openNew(d.preset, d.mc),
  play: d => play(d.id),
  kill: d => call('instances:kill', d.id),
  folder: d => attempt(() => call('instances:open', d.id, d.sub || '')),
  'data-folder': () => call('shell:data'),
  'show-log': d => { state.logInst = d.id; refreshLogSelect(); openConsole(true); },
  'add-jar': async d => { await attempt(() => call('instances:addMods', d.id)); loadMods(); },
  'browse-mods': d => { state.modsView.inst = d.id; state.modsView.type = 'mod'; go('mods'); },
  'mod-toggle': async d => { await attempt(() => call('instances:toggleMod', state.detail.id, d.file)); loadMods(); },
  'mod-del': async d => { await attempt(() => call('instances:removeMod', state.detail.id, d.file)); await refresh(); loadMods(); },
  'mods-type': d => { state.modsView.type = d.type; render(); },
  'mods-more': () => searchMods(false),
  install: async (d, el) => {
    el.disabled = true;
    el.textContent = 'Installing…';
    const mv = state.modsView, cf = mv.source === 'curseforge';
    const r = await attempt(() => call(cf ? 'cf:install' : 'modrinth:install', mv.inst, d.project, mv.type));
    const files = r && (cf ? r.installed : r);
    if (files?.length) {
      toast(`Installed ${files.join(', ')}`);
      mv.installed.add(d.project);
      await refresh();
      renderModHits();
    } else { el.disabled = false; el.textContent = 'Install'; }
    if (cf && r?.blocked.length) blockedModal(r.blocked, mv.inst);
  },
  iloader: async d => { await saveInst({ loader: d.loader }); },
  'pick-java': async () => { const p = await call('java:pick'); if (p) await saveInst({ javaPath: p }); },
  dup: async d => { const c = await attempt(() => call('instances:duplicate', d.id)); if (c) { await refresh(); toast(`Duplicated as ${c.name}.`); go('detail', { detail: { id: c.id, tab: 'settings' } }); } },
  del: async d => {
    const i = getInst(d.id);
    if (!confirm(`Move "${i.name}" to the recycle bin? Its worlds and mods go with it. You can restore it from the recycle bin.`)) return;
    await attempt(() => call('instances:remove', d.id));
    await refresh();
    go('instances');
  },
  'ms-browser': async (_d, el) => {
    el.disabled = true;
    const r = await attempt(() => call('accounts:browser'));
    el.disabled = false;
    if (r) { state.accounts = r; renderAccount(); renderAccRows(); state.tierCache.clear(); toast(`Signed in as ${activeAccount()?.name}.`); }
  },
  'ms-login': async () => {
    const r = await attempt(() => call('accounts:microsoft'));
    document.querySelector('.modal-bg.ms')?.remove();
    if (r) { state.accounts = r; renderAccount(); renderAccRows(); toast('Signed in.'); }
  },
  'add-offline': async () => {
    const r = await attempt(() => call('accounts:offline', $('#off-name').value.trim()));
    if (r) { state.accounts = r; renderAccount(); renderAccRows(); $('#off-name').value = ''; }
  },
  'acc-use': async d => { state.accounts = await call('accounts:select', d.id); renderAccount(); renderAccRows(); },
  'acc-del': async d => {
    if (!confirm('Remove this account from qlauncher?')) return;
    state.accounts = await call('accounts:remove', d.id); renderAccount(); renderAccRows();
  },
  'java-install': async (d, el) => {
    el.disabled = true;
    const p = await attempt(() => call('java:install', Number(d.major)));
    el.disabled = false;
    setStatus('Ready.');
    if (p) { toast(`Java ${d.major} ready.`); AFTER.settings(); }
  },
  'pick-jar': async d => { const p = await call('file:pickJar'); if (p) { await saveSetting(`${d.mod}Jar`, p); state.cm = await call('clientmods:status', null); render(); } },
  'tier-search': () => { const q = $('#tier-q')?.value.trim(); if (q) { state.tierQuery = q; showTiers(q, true); } },
  'tiers-of': d => { state.tierQuery = d.name; go('tiers'); },
  'mods-source': d => { state.modsView.source = d.source; render(); },
  'packs-source': d => { state.packsView.source = d.source; render(); },
  'packs-more': () => searchPacks(false),
  'pack-open': d => { const h = state.packsView.hits.find(x => x.id === d.project); if (h) openPack(h); },
  'packs-app': async () => {
    const list = await attempt(() => call('packs:appList'));
    if (!list) return;
    const bg = document.createElement('div');
    bg.className = 'modal-bg';
    bg.innerHTML = `<div class="modal" role="dialog" aria-label="Import from another launcher"><h3>Import from another launcher</h3>
      <p class="tag" style="margin-top:12px">Importing copies the instance with its mods, worlds and settings. The original stays where it is.</p>
      <ul class="rows" style="margin-top:14px">${list.map((p, n) => { const ok = p.loader === 'vanilla' || p.loader in LOADER_NAME; return `<li class="row row-plain" style="grid-template-columns:1fr auto">
        <span style="min-width:0"><span class="name" style="font-size:13px">${esc(p.name)}</span><span class="sub">${esc(p.source)} · ${esc(p.mcVersion)} · ${esc(p.loader)}</span></span>
        <button class="btn sm" data-n="${n}" ${ok ? '' : 'disabled title="qlauncher does not run this loader"'}>Import</button></li>`; }).join('')
        || '<li class="empty small">No Modrinth App, Prism Launcher or CurseForge instances found in their usual folders.</li>'}</ul>
      <div class="foot"><button class="btn" id="b-dir" title="A Prism Launcher, MultiMC or CurseForge instance folder">${svg('folder')} Choose folder</button><button class="btn primary" id="b-ok">Close</button></div></div>`;
    document.body.appendChild(bg);
    bg.addEventListener('click', e => {
      const b = e.target.closest('button');
      if (!b) return;
      bg.remove();
      const p = list[b.dataset.n];
      if (p) installPack(() => call('packs:importApp', p.dir), p.name);
      else if (b.id === 'b-dir') installPack(async () => (await call('packs:importFolder')) || undefined, null);
    });
  },
  'mod-updates': async (d, el) => {
    el.disabled = true;
    const bg = updateModal({ label: getInst(d.id)?.name, title: 'Checking mods', body: '<div class="upd-wait"><i></i></div>' });
    const r = await attempt(() => call('mods:updates', d.id));
    el.disabled = false;
    if (!bg.isConnected) return;
    bg.remove();
    if (!r) return;
    loadMods();
    modUpdateScreen(d.id, r);
  },
  'content-open': d => attempt(() => call('content:open', state.detail.id, d.kind, d.name)),
  'content-del': async d => {
    if (d.kind === 'worlds' && !confirm(`Move the world "${d.name}" to the recycle bin?`)) return;
    await attempt(() => call('content:remove', state.detail.id, d.kind, d.name));
    if (d.kind === 'crashes') loadCrashes(); else loadContent(d.kind);
  },
  'world-backup': async d => { const f = await attempt(() => call('content:backup', state.detail.id, d.name)); if (f) toast(`Backup saved: ${f}`); },
  'browse-type': d => { state.modsView.inst = d.id; state.modsView.type = d.type; go('mods'); },
  'gs-join': d => play(state.detail.id, d.address),
  'gs-del': d => saveGameServers(list => { list.splice(Number(d.n), 1); }),
  'gs-add': () => {
    const address = $('#gs-addr').value.trim();
    if (!address || /\s/.test(address)) return toast('Type a server address without spaces.', true);
    saveGameServers(list => { list.push({ name: $('#gs-name').value.trim() || address, address }); });
  },
  'world-datapacks': async d => {
    const n = await attempt(() => call('content:datapacks', state.detail.id, d.name));
    if (n !== undefined) toast(n ? `Copied ${n} datapack${n === 1 ? '' : 's'} into ${d.name}.` : 'No datapacks downloaded yet. Get some under Mods > Datapacks.', !n);
  },
  'shot-view': async d => {
    const src = await attempt(() => call('content:image', state.detail.id, d.name));
    if (!src) return;
    const bg = document.createElement('div');
    bg.className = 'modal-bg';
    bg.innerHTML = `<div class="modal viewer" role="dialog" aria-label="Screenshot" style="width:min(1100px, calc(100vw - 32px))"><h3 style="font-size:18px">${esc(d.name)}</h3>
      <img src="${src}" alt="${esc(d.name)}">
      <div class="foot"><button class="btn" id="v-copy">Copy picture</button><button class="btn" id="v-show">${svg('folder')} Show in folder</button><button class="btn primary" id="v-ok">Close</button></div></div>`;
    document.body.appendChild(bg);
    bg.querySelector('#v-ok').addEventListener('click', () => bg.remove());
    bg.querySelector('#v-copy').addEventListener('click', async () => { await attempt(() => call('content:copyImage', state.detail.id, d.name)); toast('Picture copied.'); });
    bg.querySelector('#v-show').addEventListener('click', () => call('content:reveal', state.detail.id, 'screenshots', d.name));
  },
  'copy-settings': async d => {
    const from = $('#copy-from').value;
    if (!from) return toast('There is no other instance to copy from.', true);
    if (!confirm(`Replace this instance's options, key binds, server list and client mod settings with those of "${getInst(from)?.name}"?`)) return;
    const done = await attempt(() => call('content:copySettings', from, d.id));
    if (done) toast(done.length ? `Copied ${done.join(', ')}.` : 'That instance has no settings yet. Start it once.', !done.length);
  },
  'pvp-setup': async (d, el) => {
    el.disabled = true;
    await saveInst({ qtiers: true });
    toast('Installing performance mods.');
    const r = await attempt(() => call('modrinth:preset', d.id));
    if (r) toast(`PvP setup done: qtiers and ${r.installed.length} performance file${r.installed.length === 1 ? '' : 's'}.`);
    await refresh();
    render();
  },
  'mod-check': async d => {
    const list = await attempt(() => call('instances:check', d.id));
    if (!list) return;
    if (!list.length) return toast('No problems found.');
    alert(`${list.length} possible problem${list.length === 1 ? '' : 's'}:\n\n${list.join('\n')}`);
  },
  'watch-add': async () => {
    const n = ($('#tier-q').value || '').trim();
    if (!/^[A-Za-z0-9_]{1,16}$/.test(n)) return toast('Type a player name first.', true);
    const cur = state.settings.watch || [];
    if (!cur.some(x => x.toLowerCase() === n.toLowerCase())) await saveSetting('watch', [...cur, n]);
    render();
  },
  'watch-del': async d => { await saveSetting('watch', (state.settings.watch || []).filter((_x, k) => k !== Number(d.n))); render(); },
  'gs-home': async d => {
    if (!/^[A-Za-z0-9][A-Za-z0-9.-]*(:\d{1,5})?$/.test(d.address)) return toast('That address cannot be used from the launcher.', true);
    if (!servers().includes(d.address)) await saveSetting('servers', [...servers(), d.address]);
    toast('Added to Home.');
  },
  'log-load': async d => {
    const id = state.detail.id;
    const lines = await attempt(() => call('content:text', id, d.name || null));
    if (!lines) return;
    state.logs.set(id, lines);
    state.logInst = id;
    refreshLogSelect();
    openConsole(true);
  },
  icon: async d => { if (await attempt(() => call('instances:setIcon', d.id))) { await refresh(); render(); } },
  'pack-update': async d => {
    const u = await attempt(() => call('packs:checkUpdate', d.id));
    if (u === undefined) return;
    if (!u) return toast('This pack is up to date.');
    updateModal({
      label: getInst(d.id)?.name, title: 'Pack update', versions: `<b>${esc(u.name)}</b>`, ok: 'Update pack',
      body: '<p>Worlds, screenshots, options, the server list and mods you added are kept. The old files go to the recycle bin.</p>',
      onOk: bg => { bg.remove(); installPack(() => call('packs:update', d.id), u.name); },
    });
  },
  export: async d => {
    const r = await attempt(() => call('packs:export', d.id));
    setStatus('Ready.');
    if (r) toast(`Exported to ${r.file}. ${r.hosted} file${r.hosted === 1 ? '' : 's'} from Modrinth, ${r.bundled} bundled.`);
  },
  'srv-add': async () => {
    const a = $('#srv-addr').value.trim();
    if (!/^[A-Za-z0-9][A-Za-z0-9.-]*(:\d{1,5})?$/.test(a)) return toast('That is not a server address. Use a name like play.example.com.', true);
    if (!servers().includes(a)) await saveSetting('servers', [...servers(), a]);
    render();
  },
  'srv-del': async d => { await saveSetting('servers', servers().filter((_a, n) => n !== Number(d.n))); render(); },
  'srv-join': d => play(state.selected, servers()[d.n]),
  perf: async (d, el) => {
    el.disabled = true;
    toast('Installing performance mods.');
    const r = await attempt(() => call('modrinth:preset', d.id));
    if (r) toast(r.installed.length ? `Installed ${r.installed.length} file${r.installed.length === 1 ? '' : 's'}.${r.skipped.length ? ` No build for this version: ${r.skipped.join(', ')}.` : ''}` : 'None of the performance mods has a build for this version.', !r.installed.length);
    await refresh();
    loadMods();
  },
  'packs-import': () => installPack(async () => (await call('packs:import')) || undefined, null),
  'skin-reload': () => loadSkins(),
  'skin-import': async () => { const n = await attempt(() => call('skins:import')); if (n) { toast(`Added ${n} skin${n === 1 ? '' : 's'}.`); reloadLibrary(); } },
  'skin-copy': async () => {
    const name = $('#skin-player')?.value.trim();
    if (!name) return;
    if (await attempt(() => call('skins:fromPlayer', name))) { toast(`Saved the skin of ${name}.`); reloadLibrary(); }
  },
  'skin-save': async () => { if (await attempt(() => call('skins:saveCurrent', state.skins.acc))) { toast('Saved to the library.'); reloadLibrary(); } },
  'skin-variant': async d => { await attempt(() => call('skins:variant', d.id, d.variant)); reloadLibrary(); },
  'skin-del': async d => {
    if (!confirm('Move this skin to the recycle bin?')) return;
    await attempt(() => call('skins:remove', d.id));
    reloadLibrary();
  },
  'skin-apply': (d, el) => skinChange(el, () => call('skins:apply', state.skins.acc, d.id), 'Skin changed.'),
  'skin-reset': (_d, el) => {
    if (!confirm('Go back to the default skin? Save the current one to the library first if you want to keep it.')) return;
    skinChange(el, () => call('skins:reset', state.skins.acc), 'Skin reset to default.');
  },
  cape: (d, el) => skinChange(el, () => call('skins:cape', state.skins.acc, d.cape || null), d.cape ? 'Cape changed.' : 'Cape hidden.'),
  'copy-code': d => { navigator.clipboard.writeText(d.code); toast('Code copied.'); },
};

async function saveInst(patch) {
  const id = state.detail.id;
  if (patch.mcVersion) patch.loaderVersion = null; // loader builds are per game version
  const r = await attempt(() => call('instances:update', id, patch));
  if (!r) return;
  await refresh();
  const keep = $('#main').scrollTop;
  if (patch.loader || 'qclient' in patch || 'qtiers' in patch || patch.mcVersion) { render(); $('#main').scrollTop = keep; }
}

async function saveSetting(key, val) {
  state.settings = await call('settings:set', { [key]: val });
}

// ---------- events ----------

document.addEventListener('click', e => {
  const el = e.target.closest('[data-act]');
  if (!el || el.disabled) return;
  if (el.tagName === 'INPUT') return; // checkboxes use change
  e.stopPropagation();
  ACTIONS[el.dataset.act]?.(el.dataset, el);
});

document.addEventListener('change', e => {
  const t = e.target;
  if (t.dataset.act === 'mod-toggle') return ACTIONS['mod-toggle'](t.dataset, t);
  if (t.dataset.toggle) {
    return attempt(() => call('content:toggle', state.detail.id, t.dataset.toggle, t.dataset.name).then(() => true)).then(ok => { if (ok) loadContent(t.dataset.toggle); else t.checked = !t.checked; });
  }
  if (t.dataset.gsName !== undefined) return saveGameServers(list => { list[t.dataset.gsName].name = t.value.trim() || list[t.dataset.gsName].address; });
  if (t.dataset.cfg) {
    return attempt(() => call('modcfg:set', state.detail.id, t.dataset.mod, JSON.parse(t.dataset.cfg), t.checked))
      .then(ok => { if (!ok) t.checked = !t.checked; });
  }
  if (t.dataset.change === 'pick') {
    state.selected = t.value;
    localStorage.setItem('selected', t.value);
    return render();
  }
  if (t.dataset.change === 'mods-inst') { state.modsView.inst = t.value; return render(); }
  if (t.dataset.change === 'skin-acc') { state.skins.acc = t.value; return loadSkins(); }
  if (t.dataset.set) {
    const k = t.dataset.set;
    let v = t.type === 'checkbox' ? t.checked : t.type === 'number' ? (t.value === '' ? null : Number(t.value)) : t.value.trim();
    saveSetting(k, v).then(async () => { if (/Repo$|Jar$/.test(k)) state.cm = await call('clientmods:status', null); toast('Saved.'); });
  }
  if (t.dataset.iset) {
    const k = t.dataset.iset;
    let v = t.type === 'checkbox' ? t.checked : t.type === 'number' ? (t.value === '' ? null : Number(t.value)) : t.value.trim();
    if (k === 'javaPath' && !v) v = null;
    if (k === 'loaderVersion' && !v) v = null;
    if (k === 'name' && !v) return;
    saveInst({ [k]: v }).then(() => toast('Saved.'));
  }
});

let qTimer;
document.addEventListener('input', e => {
  const t = e.target;
  if (t.dataset.input === 'inst-filter') { state.instFilter = t.value; $('#inst-rows').innerHTML = instRows(); }
  if (t.dataset.input === 'mod-filter') {
    const f = t.value.toLowerCase();
    document.querySelectorAll('#imods [data-filter]').forEach(li => { li.style.display = li.dataset.filter.includes(f) ? '' : 'none'; });
  }
  if (t.dataset.input === 'packs-q') {
    clearTimeout(qTimer);
    qTimer = setTimeout(() => { state.packsView.query = t.value.trim(); searchPacks(true); }, 300);
  }
  if (t.dataset.input === 'mods-q') {
    clearTimeout(qTimer);
    qTimer = setTimeout(() => { state.modsView.query = t.value.trim(); searchMods(true); }, 300);
  }
});

$('#acct').addEventListener('click', () => go('accounts'));
document.addEventListener('keydown', e => {
  if (e.key === 'Escape') document.querySelector('.modal-bg')?.remove();
  if (e.key === '`' && !/INPUT|TEXTAREA/.test(document.activeElement.tagName)) openConsole();
});

// ---------- log console ----------

const MAX_LINES = 5000;
function openConsole(force) {
  const c = $('#console');
  const open = force === true ? true : !c.classList.contains('open');
  c.classList.toggle('open', open);
  $('#log-toggle').classList.toggle('on', open);
  if (open) drawLog();
}
function lineClass(l) {
  if (l.startsWith('[qlauncher]')) return 'l-q';
  if (/\bERROR\b|Exception|FATAL/.test(l)) return 'l-err';
  if (/\bWARN\b/.test(l)) return 'l-warn';
  return '';
}
function drawLog() {
  const pre = $('#log');
  const q = $('#log-q').value.toLowerCase();
  const lines = (state.logs.get(state.logInst) || []).filter(l => !q || l.toLowerCase().includes(q));
  pre.innerHTML = lines.map(l => { const c = lineClass(l); return c ? `<span class="${c}">${esc(l)}</span>` : esc(l); }).join('\n');
  pre.scrollTop = pre.scrollHeight;
}
function refreshLogSelect() {
  const sel = $('#log-inst');
  const ids = [...new Set([...state.logs.keys(), ...(state.logInst ? [state.logInst] : [])])];
  sel.innerHTML = ids.map(id => `<option value="${esc(id)}" ${id === state.logInst ? 'selected' : ''}>${esc(getInst(id)?.name || id)}</option>`).join('') || '<option>No logs</option>';
}
$('#log-inst').addEventListener('change', e => { state.logInst = e.target.value; drawLog(); });
$('#log-toggle').addEventListener('click', () => openConsole());
$('#log-q').addEventListener('input', drawLog);
$('#log-up').addEventListener('click', async () => {
  const lines = state.logs.get(state.logInst) || [];
  if (!lines.length) return toast('The log is empty.', true);
  if (!confirm('Upload this log to mclo.gs? Anyone with the link can read it. Logs contain your player name and folder paths.')) return;
  const url = await attempt(() => call('content:upload', lines));
  if (!url) return;
  navigator.clipboard.writeText(url);
  toast(`Link copied: ${url}`);
});
$('#log-clear').addEventListener('click', () => { state.logs.set(state.logInst, []); drawLog(); });
$('#log-copy').addEventListener('click', () => { navigator.clipboard.writeText((state.logs.get(state.logInst) || []).join('\n')); toast('Log copied.'); });

let drawPending = false;
window.q.on('log', ({ id, line }) => {
  if (!state.logs.has(id)) { state.logs.set(id, []); if (!state.logInst) state.logInst = id; refreshLogSelect(); }
  const arr = state.logs.get(id);
  arr.push(line);
  if (arr.length > MAX_LINES) arr.splice(0, arr.length - MAX_LINES);
  if (id === state.logInst && $('#console').classList.contains('open') && !drawPending) {
    drawPending = true;
    requestAnimationFrame(() => { drawPending = false; drawLog(); });
  }
});

// ---------- status ----------

function setStatus(text, frac) {
  $('#status-txt').innerHTML = text;
  $('#bar').style.width = frac == null ? '0' : `${Math.round(frac * 100)}%`;
}
window.q.on('progress', p => {
  if (p.done) { setStatus(p.text ? `<span class="dot"></span> <b>${esc(p.text)}</b>` : 'Ready.'); return; }
  const n = p.total ? ` ${p.current}/${p.total}` : '';
  setStatus(`<span class="dot"></span> <b>${esc(p.text)}</b>${n}`, p.total ? p.current / p.total : null);
});
window.q.on('state', async s => {
  await refresh();
  rerenderSoft();
  if (s.running) setStatus(`<b>${esc(getInst(s.id)?.name || s.id)}</b> is running.`);
  else {
    setStatus('Ready.');
    if (s.code && s.code !== 0) { toast(`Minecraft exited with code ${s.code}. Check the log.`, true); state.logInst = s.id; refreshLogSelect(); openConsole(true); }
  }
});
window.q.on('ms-code', msModal);
window.q.on('update', percent => { const b = $('.upd .upd-bar i'); if (b) b.style.width = `${percent}%`; const t = $('.upd #u-ok'); if (t) t.textContent = `${Math.round(percent)} %`; });

// ---------- clock & globe ----------

const fmt = new Intl.DateTimeFormat('de-DE', { timeZone: 'Europe/Berlin', hour: '2-digit', minute: '2-digit', second: '2-digit' });
const tick = () => { $('#clock').textContent = `DE ${fmt.format(new Date())}`; };
tick();
setInterval(tick, 1000);

(() => {
  const c = $('#globe');
  const ctx = c.getContext('2d');
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const pts = [];
  const N = 1400, golden = Math.PI * (3 - Math.sqrt(5));
  for (let i = 0; i < N; i++) {
    const y = 1 - (i / (N - 1)) * 2, r = Math.sqrt(1 - y * y), t = golden * i;
    pts.push([Math.cos(t) * r, y, Math.sin(t) * r]);
  }
  let W, H, dpr, rot = 0, mx = 0, my = 0, tx = 0, ty = 0;
  const size = () => { dpr = Math.min(devicePixelRatio || 1, 2); W = c.clientWidth; H = c.clientHeight; c.width = W * dpr; c.height = H * dpr; };
  addEventListener('resize', size); size();
  addEventListener('pointermove', e => { tx = (e.clientY / innerHeight - .5) * .5; ty = (e.clientX / innerWidth - .5) * .6; });
  const tilt = .38;
  const draw = () => {
    requestAnimationFrame(draw);
    if (c.style.display === 'none') return;
    mx += (tx - mx) * .04; my += (ty - my) * .04;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, W, H);
    const R = W * .42, cx = W / 2, cy = H / 2;
    const a = rot + my, b = tilt + mx;
    const ca = Math.cos(a), sa = Math.sin(a), cb = Math.cos(b), sb = Math.sin(b);
    for (const [x, y, z] of pts) {
      const x1 = x * ca - z * sa, z1 = x * sa + z * ca;
      const y2 = y * cb - z1 * sb, z2 = y * sb + z1 * cb;
      const depth = (z2 + 1) / 2;
      if (depth < .08) continue;
      const front = z2 > 0;
      ctx.fillStyle = front ? `rgba(200,255,61,${.2 + depth * .6})` : `rgba(236,235,230,${depth * .12})`;
      const s = (front ? 1.1 : .7) + depth * 1.1;
      ctx.fillRect(cx + x1 * R - s / 2, cy + y2 * R - s / 2, s, s);
    }
    if (!reduce) rot += .0022;
  };
  draw();
})();

// ---------- boot ----------

(async () => {
  state.info = await call('app:info');
  $('#meta').textContent = `v${state.info.version}`;
  state.settings = await call('settings:get');
  state.cm = await call('clientmods:status', null).catch(() => ({}));
  await refresh();
  if (!state.accounts.accounts.length) state.view = 'home';
  render();
  checkAppUpdate();
  syncClientMods();
  setInterval(checkAppUpdate, 3600 * 1000);
  setInterval(syncClientMods, 10 * 60 * 1000);
  refreshLogSelect();
})();
