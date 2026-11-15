// On/off options of qclient and qtiers, read from and written to the instance's config/<mod>.json.
// The mod creates that file on its first run; before that there is nothing to edit.
const fsp = require('fs/promises');
const path = require('path');
const instances = require('./instances');
const { readJson, writeJson } = require('./store');

const MODS = ['qclient', 'qtiers'];

function fileOf(instId, mod) {
  if (!MODS.includes(mod)) throw new Error('Unknown client mod.');
  return path.join(instances.get(instId).gameDir, 'config', `${mod}.json`);
}

/**
 * Switches found in a config: booleans up to two levels deep, plus `<group>.<name>.enabled`
 * (qclient's modules). Each is { path, group, label, value }.
 */
function switches(cfg) {
  const out = [];
  const own = o => (o && typeof o === 'object' && !Array.isArray(o) ? Object.entries(o) : []);
  for (const [k, v] of own(cfg)) {
    if (typeof v === 'boolean') { out.push({ path: [k], group: 'options', label: k, value: v }); continue; }
    for (const [k2, v2] of own(v)) {
      if (typeof v2 === 'boolean') out.push({ path: [k, k2], group: k, label: k2, value: v2 });
      else if (typeof v2?.enabled === 'boolean') out.push({ path: [k, k2, 'enabled'], group: k, label: k2, value: v2.enabled });
    }
  }
  return out;
}

/** Switches of the mod's config, or null when the mod has not written its config yet. */
function get(instId, mod) {
  const cfg = readJson(fileOf(instId, mod), null);
  return cfg ? switches(cfg) : null;
}

/** Sets one switch. Only a path that `get` lists can be written. */
async function set(instId, mod, keys, value) {
  const file = fileOf(instId, mod);
  const cfg = readJson(file, null);
  if (!cfg) throw new Error(`${mod} has no settings file yet. Start the game once.`);
  if (!Array.isArray(keys) || typeof value !== 'boolean' || !switches(cfg).some(s => s.path.join('\n') === keys.join('\n'))) throw new Error('Unknown option.');
  let o = cfg;
  for (const k of keys.slice(0, -1)) o = o[k];
  o[keys[keys.length - 1]] = value;
  await fsp.mkdir(path.dirname(file), { recursive: true });
  await writeJson(file, cfg);
}

module.exports = { get, set, switches };
