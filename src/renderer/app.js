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
  dl: 'M11 3h2v10.17l3.59-3.58L18 11l-6 6-6-6 1.41-1.41L11 13.17V3ZM4 19h16v2H4v-2Z',
};
const svg = (name, cls = '') => `<svg class="${cls}" viewBox="0 0 24 24" aria-hidden="true"><path d="${ICON[name]}"/></svg>`;

const state = {
  view: 'home',
  instances: [],
  accounts: { active: null, accounts: [] },
  settings: {},
  selected: localStorage.getItem('selected') || null,
  detail: { id: null, tab: 'mods' },
  logs: new Map(),
  logInst: null,
  qcVersions: [],
  versions: null,
  fabricGames: null,
  modsView: { inst: null, type: 'mod', query: '', hits: [], total: 0, installed: new Set(), loading: false },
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

const instSub = i => [i.mcVersion, i.loader === 'fabric' ? 'Fabric' : 'Vanilla', i.qclient ? 'qclient' : null].filter(Boolean).join(' · ');
const tile = i => `<span class="tile${i.qclient ? ' qc' : ''}">${esc((i.name[0] || '?').toUpperCase())}</span>`;
const instChips = i => `<span class="chips"><span class="chip">${esc(i.mcVersion)}</span><span class="chip">${i.loader}</span>${i.qclient ? '<span class="chip acc">qclient</span>' : ''}${i.running ? '<span class="chip acc">running</span>' : ''}</span>`;
const getInst = id => state.instances.find(i => i.id === id);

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
    : '<span class="acct-name">No account</span><span class="acct-sub">Click to add one</span>';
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
        <p class="tag">Instances, mods and <b>qclient</b> in one place. Pick an instance and press play.</p>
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
          <div class="pick"><span style="font-size:16px;font-weight:500">No instances yet</span><span class="sub">Create one with qclient preinstalled, or a plain one.</span></div>
          <button class="btn play primary" data-act="new" data-preset="qclient">Create</button>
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
          <h2 class="sec"><span>qclient</span><span>${String(state.qcVersions.length).padStart(2, '0')}</span></h2>
          <ul class="rows" id="qc-rows">${state.qcVersions.map(v => `
            <li class="row row-fill" data-act="new" data-preset="qclient" data-mc="${esc(v)}"><span class="tile qc">q</span>
              <span><span class="name">qclient ${esc(v)}</span><span class="sub" data-qc="${esc(v)}">checking build…</span></span>
              <span class="arrow">+</span></li>`).join('')}
          </ul>
        </section>
        <section class="links">
          <h2 class="sec"><span>qdran</span><span>03</span></h2>
          <ul class="rows">
            ${[['https://qdran.de', 'qdran.de', 'Projects & socials'], ['https://qdran.de/qsearch/', 'qsearch', 'Privacy-first browser'], ['https://modrinth.com', 'Modrinth', 'Mods, packs & shaders']]
              .map(([u, n, s]) => `<li class="row row-fill" data-act="link" data-url="${u}"><span class="tile">${n[0]}</span><span><span class="name">${n}</span><span class="sub">${s}</span></span><span class="arrow">↗</span></li>`).join('')}
          </ul>
        </section>
      </div>`;
  },

  instances() {
    return `
      <h1 class="page">Instances</h1>
      <div class="toolbar">
        <input type="search" placeholder="Filter instances" data-input="inst-filter" value="${esc(state.instFilter || '')}">
        <span class="grow"></span>
        <button class="btn" data-act="data-folder">${svg('folder')} Data folder</button>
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
        <button class="btn" data-act="folder" data-id="${esc(i.id)}">${svg('folder')} Folder</button>
        <button class="btn primary ${i.running ? 'stop' : ''}" data-act="${i.running ? 'kill' : 'play'}" data-id="${esc(i.id)}" ${busy ? 'disabled' : ''}>
          ${svg('play')} ${busy ? 'Preparing' : i.running ? 'Stop' : 'Play'}</button>
      </div>
      <div class="tabs">
        ${[['mods', 'Mods'], ['settings', 'Settings'], ['log', 'Log']].map(([t, l]) => `<button class="${tab === t ? 'on' : ''}" data-act="tab" data-tab="${t}">${l}</button>`).join('')}
      </div>
      <div id="tab-body">${tab === 'settings' ? settingsTab(i) : tab === 'log' ? logTab(i) : '<div class="empty">Loading mods…</div>'}</div>`;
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
        <div class="seg">${[['mod', 'Mods'], ['resourcepack', 'Resource packs'], ['shader', 'Shaders']].map(([t, l]) =>
          `<button class="${mv.type === t ? 'on' : ''}" data-act="mods-type" data-type="${t}">${l}</button>`).join('')}</div>
        <input type="search" placeholder="Search Modrinth" data-input="mods-q" value="${esc(mv.query)}">
      </div>
      ${inst.loader !== 'fabric' && mv.type === 'mod' ? '<p class="hint">This is a vanilla instance. Switch it to Fabric in its Settings tab to install mods.</p>' : ''}
      <ul class="rows" id="mod-rows"><li class="empty">Searching…</li></ul>
      <div style="text-align:center;margin-top:18px" id="mods-more"></div>`;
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
          <p class="hint" style="margin-top:14px">Signs in with a code in your browser. Needs an Azure app (client) ID with public client flows on and Minecraft API access, set in Settings.</p>
          <button class="btn primary" style="margin-top:14px" data-act="ms-login" ${s.msClientId ? '' : 'disabled'}>Sign in with Microsoft</button>
          ${s.msClientId ? '' : '<button class="btn" style="margin-top:14px" data-act="nav" data-view="settings">Set client ID</button>'}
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
        <label class="switch"><input type="checkbox" data-set="showSnapshots" ${s.showSnapshots ? 'checked' : ''}><i></i>Show snapshots</label>
      </div>

      <h2 class="sec"><span>Java</span><span id="java-count"></span></h2>
      <p class="hint" style="margin-top:12px">qlauncher picks the Java version each Minecraft version asks for and downloads Eclipse Temurin when it is missing.</p>
      <ul class="rows" id="java-rows"><li class="empty small">Looking for Java…</li></ul>
      <div style="display:flex;gap:8px;margin-top:14px;flex-wrap:wrap">
        ${[8, 17, 21, 25].map(v => `<button class="btn sm" data-act="java-install" data-major="${v}">${svg('dl')} Java ${v}</button>`).join('')}
      </div>

      <h2 class="sec"><span>qclient</span></h2>
      <label class="field"><span>qclient source folder</span><input type="text" data-set="qclientRepo" value="${esc(s.qclientRepo)}" placeholder="${esc(state.qcRepoDefault || '')}"></label>
      <p class="hint">qlauncher uses the newest build in <span class="kbd">versions/&lt;mc&gt;/build/libs</span> there, then the latest GitHub release.</p>
      <label class="field"><span>Override jar</span>
        <div style="display:flex;gap:8px"><input type="text" data-set="qclientJar" value="${esc(s.qclientJar)}" placeholder="none"><button class="btn" data-act="pick-qc">Browse</button></div></label>

      <h2 class="sec"><span>Microsoft login</span></h2>
      <label class="field"><span>Azure application (client) ID</span><input type="text" data-set="msClientId" value="${esc(s.msClientId)}" placeholder="00000000-0000-0000-0000-000000000000"></label>
      <p class="hint">Register an app at entra.microsoft.com (personal accounts, "Allow public client flows" on), then request Minecraft API access from Mojang.</p>

      <h2 class="sec"><span>Data</span></h2>
      <p class="hint" style="margin-top:12px">${esc(state.info?.dataDir || '')}</p>
      <button class="btn" style="margin-top:10px" data-act="data-folder">${svg('folder')} Open data folder</button>`;
  },
};

function instRows() {
  const f = (state.instFilter || '').toLowerCase();
  const list = state.instances.filter(i => !f || `${i.name} ${i.mcVersion} ${i.loader}`.toLowerCase().includes(f));
  if (!state.instances.length) {
    return `<li class="empty"><div class="big">No instances yet.</div>Create one: plain vanilla, Fabric, or Fabric with qclient.<br><br>
      <button class="btn primary" data-act="new" data-preset="qclient">${svg('plus')} qclient instance</button>
      <button class="btn" data-act="new">${svg('plus')} Custom</button></li>`;
  }
  return list.map(i => `
    <li class="row row-fill" data-act="open" data-id="${esc(i.id)}">${tile(i)}
      <span><span class="name">${esc(i.name)}</span><span class="sub">${esc(instSub(i))} · ${ago(i.lastPlayed)} · ${playtime(i.playTime)}</span></span>
      <span class="acts">${i.qclient ? '<span class="chip acc">qclient</span>' : ''}
        <button class="btn sm ${i.running ? '' : 'primary'}" data-act="${i.running ? 'kill' : 'play'}" data-id="${esc(i.id)}" ${state.busy.has(i.id) ? 'disabled' : ''}>${i.running ? 'Stop' : 'Play'}</button>
        <span class="arrow">↗</span></span>
    </li>`).join('') || '<li class="empty small">No match.</li>';
}

function settingsTab(i) {
  const s = state.settings;
  return `
    <div class="row2">
      <label class="field"><span>Name</span><input type="text" data-iset="name" value="${esc(i.name)}"></label>
      <label class="field"><span>Minecraft version</span><input type="text" data-iset="mcVersion" value="${esc(i.mcVersion)}"></label>
    </div>
    <label class="field"><span>Loader</span>
      <div class="seg">${['vanilla', 'fabric'].map(l => `<button class="${i.loader === l ? 'on' : ''}" data-act="iloader" data-loader="${l}">${l[0].toUpperCase() + l.slice(1)}</button>`).join('')}</div></label>
    ${i.loader === 'fabric' ? `
    <label class="field"><span>Fabric loader</span><select data-iset="loaderVersion" id="loader-sel"><option value="">Latest stable</option></select></label>
    <div style="margin-top:18px"><label class="switch"><input type="checkbox" data-iset="qclient" ${i.qclient ? 'checked' : ''}><i></i>qclient (adds qclient, Fabric API and Mod Menu)</label></div>` : ''}
    <div class="row2">
      <label class="field"><span>Min memory (MB)</span><input type="number" data-iset="memoryMin" value="${i.memoryMin ?? ''}" placeholder="${s.memoryMin}"></label>
      <label class="field"><span>Max memory (MB)</span><input type="number" data-iset="memoryMax" value="${i.memoryMax ?? ''}" placeholder="${s.memoryMax}"></label>
      <label class="field"><span>Window width</span><input type="number" data-iset="width" value="${i.width ?? ''}" placeholder="${s.width ?? 854}"></label>
      <label class="field"><span>Window height</span><input type="number" data-iset="height" value="${i.height ?? ''}" placeholder="${s.height ?? 480}"></label>
    </div>
    <label class="field"><span>Java</span>
      <div style="display:flex;gap:8px"><input type="text" data-iset="javaPath" value="${esc(i.javaPath ?? '')}" placeholder="Automatic"><button class="btn" data-act="pick-java">Browse</button></div></label>
    <label class="field"><span>Extra JVM arguments</span><input type="text" data-iset="jvmArgs" value="${esc(i.jvmArgs)}"></label>
    <h2 class="sec"><span>Danger zone</span></h2>
    <div style="display:flex;gap:10px;margin-top:14px">
      <button class="btn" data-act="dup" data-id="${esc(i.id)}">Duplicate</button>
      <button class="btn danger" data-act="del" data-id="${esc(i.id)}">${svg('trash')} Move to recycle bin</button>
    </div>`;
}

function logTab(i) {
  return `<p class="hint" style="margin-top:16px">The log opens in the panel at the bottom. ${state.logs.get(i.id)?.length || 0} lines so far.</p>
    <button class="btn" style="margin-top:12px" data-act="show-log" data-id="${esc(i.id)}">Show log</button>
    <button class="btn" style="margin-top:12px" data-act="folder" data-id="${esc(i.id)}" data-sub="logs">${svg('folder')} logs folder</button>
    <button class="btn" style="margin-top:12px" data-act="folder" data-id="${esc(i.id)}" data-sub="crash-reports">${svg('folder')} crash-reports</button>`;
}

// ---------- after-render loaders ----------

const AFTER = {
  async home() {
    for (const v of state.qcVersions) {
      const st = await call('qclient:status', v).catch(() => null);
      const el = document.querySelector(`[data-qc="${CSS.escape(v)}"]`);
      if (el) el.textContent = st?.jar ? `build ready · ${st.jar.split(/[\\/]/).pop()}` : 'no local build · uses GitHub release';
    }
  },
  detail() { if (state.detail.tab === 'mods') loadMods(); if (state.detail.tab === 'settings') loadLoaders(); },
  mods() { if (state.instances.length) searchMods(true); },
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
      <button class="btn primary" data-act="browse-mods" data-id="${esc(i.id)}" ${i.loader !== 'fabric' ? 'disabled' : ''}>${svg('mods')} Browse Modrinth</button>
    </div>
    ${i.loader !== 'fabric' ? '<p class="hint">Vanilla instance: switch the loader to Fabric in Settings to use mods.</p>' : ''}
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
  const list = await call('fabric:loaders', i.mcVersion).catch(() => []);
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
  const [res, installed] = await Promise.all([
    call('modrinth:search', { query: mv.query, mcVersion: inst.mcVersion, loader: inst.loader === 'fabric' ? 'fabric' : null, offset: mv.hits.length, type: mv.type }),
    call('modrinth:installed', inst.id),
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
  const canInstall = mv.type !== 'mod' || inst.loader === 'fabric';
  el.innerHTML = mv.hits.map(h => `
    <li class="row row-plain">
      <span class="tile">${h.icon ? `<img src="${esc(h.icon)}" alt="" loading="lazy">` : esc(h.title[0])}</span>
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

// ---------- new instance modal ----------

async function openNew(preset, mc) {
  const m = { name: '', mc: mc || null, loader: preset === 'qclient' ? 'fabric' : 'vanilla', qclient: preset === 'qclient', filter: '' };
  if (!state.versions) state.versions = await attempt(() => call('versions:list'));
  if (!state.fabricGames) state.fabricGames = await call('fabric:games').catch(() => []);
  if (!state.versions) return;
  if (!m.mc) m.mc = m.qclient ? state.qcVersions.find(v => state.versions.versions.some(x => x.id === v)) || state.versions.latest.release : state.versions.latest.release;

  const bg = document.createElement('div');
  bg.className = 'modal-bg';
  document.body.appendChild(bg);
  const close = () => bg.remove();
  bg.addEventListener('mousedown', e => { if (e.target === bg) close(); });

  const draw = () => {
    const vs = state.versions.versions.filter(v => (state.settings.showSnapshots || v.type === 'release') && v.id.includes(m.filter));
    const fabricOk = state.fabricGames.includes(m.mc);
    const qcOk = fabricOk && state.qcVersions.includes(m.mc);
    if (!fabricOk && m.loader === 'fabric') m.loader = 'vanilla';
    if (m.loader !== 'fabric' || !qcOk) m.qclient = false;
    bg.innerHTML = `<div class="modal" role="dialog" aria-label="New instance">
      <h3>New instance</h3>
      <label class="field"><span>Name</span><input type="text" id="n-name" value="${esc(m.name)}" placeholder="${esc(`${m.mc}${m.loader === 'fabric' ? ' Fabric' : ''}${m.qclient ? ' qclient' : ''}`)}"></label>
      <label class="field"><span>Minecraft version · ${esc(m.mc)}</span><input type="search" id="n-filter" placeholder="Filter versions" value="${esc(m.filter)}">
        <div class="verlist">${vs.slice(0, 300).map(v => `<button class="${v.id === m.mc ? 'on' : ''}" data-v="${esc(v.id)}"><span>${esc(v.id)}</span><span class="muted small">${v.type} · ${v.released.slice(0, 10)}</span></button>`).join('')}</div></label>
      <label class="field"><span>Loader</span><div class="seg">
        <button class="${m.loader === 'vanilla' ? 'on' : ''}" data-l="vanilla">Vanilla</button>
        <button class="${m.loader === 'fabric' ? 'on' : ''}" data-l="fabric" ${fabricOk ? '' : 'disabled title="Fabric does not support this version"'}>Fabric</button></div></label>
      <div style="margin-top:18px"><label class="switch"><input type="checkbox" id="n-qc" ${m.qclient ? 'checked' : ''} ${qcOk && m.loader === 'fabric' ? '' : 'disabled'}><i></i>
        qclient <span class="muted small">${qcOk ? '(adds qclient, Fabric API and Mod Menu)' : `(available for ${state.qcVersions.join(', ')})`}</span></label></div>
      <div class="foot"><button class="btn" id="n-cancel">Cancel</button><button class="btn primary" id="n-ok">${svg('plus')} Create</button></div>
    </div>`;
    const nm = bg.querySelector('#n-name');
    nm.addEventListener('input', () => { m.name = nm.value; });
    const fl = bg.querySelector('#n-filter');
    fl.addEventListener('input', () => { m.filter = fl.value.trim(); draw(); const f = bg.querySelector('#n-filter'); f.focus(); f.setSelectionRange(f.value.length, f.value.length); });
    bg.querySelectorAll('[data-v]').forEach(b => b.addEventListener('click', () => { m.mc = b.dataset.v; if (m.loader === 'fabric' && state.qcVersions.includes(m.mc)) m.qclient = true; draw(); }));
    bg.querySelectorAll('[data-l]').forEach(b => b.addEventListener('click', () => { m.loader = b.dataset.l; draw(); }));
    bg.querySelector('#n-qc').addEventListener('change', e => { m.qclient = e.target.checked; draw(); });
    bg.querySelector('#n-cancel').addEventListener('click', close);
    bg.querySelector('#n-ok').addEventListener('click', async () => {
      const inst = await attempt(() => call('instances:create', { name: m.name, mcVersion: m.mc, loader: m.loader, qclient: m.qclient }));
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

async function play(id) {
  if (!state.accounts.accounts.length) {
    toast('Add an account first: offline or Microsoft.');
    return go('accounts');
  }
  state.busy.add(id);
  state.logInst = id;
  refreshLogSelect();
  rerenderSoft();
  try {
    await call('instances:launch', id);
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
    const r = await attempt(() => call('modrinth:install', state.modsView.inst, d.project, state.modsView.type));
    if (r) {
      toast(`Installed ${r.join(', ')}`);
      state.modsView.installed.add(d.project);
      await refresh();
      renderModHits();
    } else { el.disabled = false; el.textContent = 'Install'; }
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
  'pick-qc': async () => { const p = await call('file:pickJar'); if (p) { await saveSetting('qclientJar', p); render(); } },
  'copy-code': d => { navigator.clipboard.writeText(d.code); toast('Code copied.'); },
};

async function saveInst(patch) {
  const id = state.detail.id;
  if (patch.mcVersion) patch.loaderVersion = null; // loader builds are per game version
  const r = await attempt(() => call('instances:update', id, patch));
  if (!r) return;
  await refresh();
  const keep = $('#main').scrollTop;
  if (patch.loader || 'qclient' in patch || patch.mcVersion) { render(); $('#main').scrollTop = keep; }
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
  if (t.dataset.change === 'pick') {
    state.selected = t.value;
    localStorage.setItem('selected', t.value);
    return render();
  }
  if (t.dataset.change === 'mods-inst') { state.modsView.inst = t.value; return render(); }
  if (t.dataset.set) {
    const k = t.dataset.set;
    let v = t.type === 'checkbox' ? t.checked : t.type === 'number' ? (t.value === '' ? null : Number(t.value)) : t.value.trim();
    saveSetting(k, v).then(() => toast('Saved.'));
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
  const lines = state.logs.get(state.logInst) || [];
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

// ---------- clock & globe (from qdran.de) ----------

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
  state.qcVersions = await call('qclient:versions').catch(() => []);
  state.qcRepoDefault = (await call('qclient:status', state.qcVersions[0] || '').catch(() => null))?.repo;
  await refresh();
  if (!state.accounts.accounts.length) state.view = 'home';
  render();
  refreshLogSelect();
})();
