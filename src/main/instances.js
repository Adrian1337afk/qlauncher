// Instances: one folder per instance under <data>/instances/<id>, like Prism Launcher.
// <id>/instance.json holds the settings, <id>/minecraft is the game directory.
const fs = require('fs');
const fsp = require('fs/promises');
const path = require('path');
const AdmZip = require('adm-zip');
const { shell } = require('electron');
const paths = require('./paths');
const { readJson, writeJson } = require('./store');

const metaFile = id => path.join(paths.instances, id, 'instance.json');
const gameDir = id => path.join(paths.instances, id, 'minecraft');

function hydrate(id, data) {
  // a custom icon is a small PNG next to instance.json; pack icons are https links
  let icon = data.icon || null;
  if (!icon) {
    try { icon = `data:image/png;base64,${fs.readFileSync(path.join(paths.instances, id, 'icon.png')).toString('base64')}`; } catch { /* no custom icon */ }
  }
  return { ...data, icon, id, gameDir: gameDir(id), modsDir: path.join(gameDir(id), 'mods') };
}

function get(id) {
  const data = readJson(metaFile(id), null);
  if (!data) throw new Error(`Instance ${id} not found.`);
  return hydrate(id, data);
}

function list() {
  let dirs = [];
  try { dirs = fs.readdirSync(paths.instances); } catch { return []; }
  return dirs
    .map(id => { const d = readJson(metaFile(id), null); return d && hydrate(id, d); })
    .filter(Boolean)
    .sort((a, b) => (b.lastPlayed || b.created || 0) - (a.lastPlayed || a.created || 0));
}

function slug(name) {
  const base = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'instance';
  let id = base, n = 2;
  while (fs.existsSync(path.join(paths.instances, id))) id = `${base}-${n++}`;
  return id;
}

async function create(opts) {
  const name = (opts.name || '').trim() || `${opts.mcVersion}${opts.loader === 'fabric' ? ' Fabric' : ''}`;
  const id = slug(name);
  const data = {
    name,
    mcVersion: opts.mcVersion,
    loader: ['fabric', 'quilt', 'forge', 'neoforge'].includes(opts.loader) ? opts.loader : 'vanilla',
    group: String(opts.group || '').slice(0, 40),
    loaderVersion: opts.loaderVersion || null,
    qclient: !!opts.qclient && opts.loader === 'fabric',
    qtiers: !!opts.qtiers && opts.loader === 'fabric',
    memoryMin: null,
    memoryMax: opts.memoryMax || null,
    javaPath: null,
    jvmArgs: '',
    width: null,
    height: null,
    created: Date.now(),
    lastPlayed: null,
    playTime: 0,
    modrinth: {},
    curseforge: {},
    icon: typeof opts.icon === 'string' && opts.icon.startsWith('https://') ? opts.icon : null,
    pack: opts.pack || null,
  };
  await fsp.mkdir(path.join(gameDir(id), 'mods'), { recursive: true });
  await writeJson(metaFile(id), data);
  return hydrate(id, data);
}

const EDITABLE = ['name', 'loaderVersion', 'qclient', 'qtiers', 'memoryMin', 'memoryMax', 'javaPath', 'jvmArgs', 'width', 'height', 'lastPlayed', 'playTime', 'modrinth', 'curseforge', 'mcVersion', 'loader', 'group', 'lastServer', 'stats'];

async function update(id, patch) {
  const data = readJson(metaFile(id), null);
  if (!data) throw new Error(`Instance ${id} not found.`);
  for (const k of EDITABLE) if (k in patch) data[k] = patch[k];
  if (data.loader !== 'fabric') { data.qclient = false; data.qtiers = false; }
  await writeJson(metaFile(id), data);
  return hydrate(id, data);
}

/** Moves the instance folder to the recycle bin (recoverable). */
async function remove(id) {
  await shell.trashItem(path.join(paths.instances, id));
}

async function duplicate(id) {
  const src = get(id);
  const copy = await create({ ...src, name: `${src.name} copy` });
  await fsp.cp(src.gameDir, copy.gameDir, { recursive: true });
  return update(copy.id, { ...src, name: copy.name, lastPlayed: null, playTime: 0 });
}

// ---------- mods ----------

/** What a mod jar says about itself. `deep` also reads the mods bundled inside it (for the conflict check). */
function modInfo(file, deep = false) {
  try {
    const zip = new AdmZip(file);
    const pic = p => { const e = p && zip.getEntry(p.replace(/^\//, '')); return e && e.header.size < 200_000 ? `data:image/png;base64,${e.getData().toString('base64')}` : null; };
    const fmj = zip.getEntry('fabric.mod.json');
    const toml = zip.getEntry('META-INF/neoforge.mods.toml') || zip.getEntry('META-INF/mods.toml');
    if (fmj) {
      const j = JSON.parse(fmj.getData().toString('utf8').replace(/^﻿/, ''));
      const iconPath = typeof j.icon === 'string' ? j.icon : j.icon && Object.values(j.icon).pop();
      const info = { modId: j.id, title: j.name || j.id, version: j.version, description: j.description || '', icon: pic(iconPath), kind: toml ? 'both' : 'fabric' };
      if (deep) {
        info.depends = Object.keys(j.depends || {});
        info.provides = Array.isArray(j.provides) ? j.provides : [];
        for (const n of j.jars || []) {
          try {
            const inner = JSON.parse(new AdmZip(zip.getEntry(n.file).getData()).getEntry('fabric.mod.json').getData().toString('utf8'));
            info.provides.push(inner.id, ...(inner.provides || []));
          } catch { /* a bundled jar that is not a Fabric mod */ }
        }
      }
      return info;
    }
    if (toml) {
      const t = toml.getData().toString('utf8');
      const get = k => new RegExp(`^\\s*${k}\\s*=\\s*["']([^"'\\n]*)["']`, 'm').exec(t)?.[1];
      let version = get('version') || '';
      // most Forge mods leave the version to the jar manifest
      if (version.includes('${')) version = /^Implementation-Version:\s*(\S+)/m.exec(zip.readAsText('META-INF/MANIFEST.MF') || '')?.[1] || '';
      return { modId: get('modId'), title: get('displayName') || get('modId') || path.basename(file), version, description: '', icon: pic(get('logoFile')), kind: 'forge' };
    }
  } catch { /* not a readable jar */ }
  return { title: path.basename(file).replace(/\.jar(\.disabled)?$/, ''), version: '', description: '', icon: null };
}

async function mods(id, deep = false) {
  const dir = get(id).modsDir;
  let files = [];
  try { files = await fsp.readdir(dir); } catch { return []; }
  return files
    .filter(f => /\.jar(\.disabled)?$/i.test(f))
    .map(f => ({ file: f, enabled: !f.endsWith('.disabled'), ...modInfo(path.join(dir, f), deep) }))
    .sort((a, b) => a.title.localeCompare(b.title));
}

// ids a Fabric mod may depend on that are not jars in the mods folder
const BUILT_IN = ['minecraft', 'java', 'fabricloader', 'fabric-loader', 'quilt_loader', 'quilt_base', 'mixinextras'];

/** Problems worth a warning before a launch: duplicates, mods for another loader, missing dependencies. */
async function checkMods(id) {
  const inst = get(id);
  if (inst.loader === 'vanilla') return [];
  const list = (await mods(id, true)).filter(m => m.enabled);
  const out = [];
  const first = new Map();
  for (const m of list) {
    if (!m.modId) continue;
    if (first.has(m.modId)) out.push(`${m.modId} is installed twice: ${first.get(m.modId)} and ${m.file}.`);
    else first.set(m.modId, m.file);
  }
  const forgeLike = inst.loader === 'forge' || inst.loader === 'neoforge';
  for (const m of list) {
    if (m.kind === (forgeLike ? 'fabric' : 'forge')) out.push(`${m.file} is a ${forgeLike ? 'Fabric' : 'Forge'} mod, but this instance runs ${inst.loader}.`);
  }
  if (!forgeLike) {
    const have = new Set([...BUILT_IN, ...list.flatMap(m => [m.modId, ...(m.provides || [])])]);
    for (const m of list) for (const dep of m.depends || []) if (!have.has(dep)) out.push(`${m.title} needs ${dep}, which is not installed.`);
  }
  return out;
}

function safeModPath(id, file) {
  const dir = get(id).modsDir;
  const p = path.join(dir, path.basename(file));
  if (path.dirname(p) !== dir) throw new Error('Bad file name.');
  return p;
}

async function toggleMod(id, file) {
  const p = safeModPath(id, file);
  const next = p.endsWith('.disabled') ? p.slice(0, -'.disabled'.length) : `${p}.disabled`;
  await fsp.rename(p, next);
}

async function removeMod(id, file) {
  await shell.trashItem(safeModPath(id, file));
  const inst = get(id);
  const name = path.basename(file).replace(/\.disabled$/, '');
  const without = m => Object.fromEntries(Object.entries(m || {}).filter(([, f]) => f !== name));
  await update(id, { modrinth: without(inst.modrinth), curseforge: without(inst.curseforge) });
}

/** Copies dropped .jar files into the mods folder. */
async function addModFiles(id, files) {
  const dir = get(id).modsDir;
  await fsp.mkdir(dir, { recursive: true });
  for (const f of files) if (/\.jar$/i.test(f)) await fsp.copyFile(f, path.join(dir, path.basename(f)));
}

module.exports = { list, get, create, update, remove, duplicate, mods, checkMods, toggleMod, removeMod, addModFiles, gameDir };
