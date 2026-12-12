// Native tier lookup: the same seven tier lists and parsing rules as the qtiers mod
// (MCTiers, PvPTiers, SubTiers, MCPVP, PVPHQ, TierMC, Minemen Club).
const { net: chromium } = require('electron');
const net = require('./net');

const POSITIONS = 'HML'; // High, Mid, Low; mcpvp's "S" handled in parseCode
const HIGH = 0, LOW = 2;

function parseCode(code) {
  if (!code) return null;
  const c = String(code).trim().toUpperCase();
  if (c.length !== 3 || c[1] !== 'T') return null;
  const pos = c[0] === 'S' ? 3 : POSITIONS.indexOf(c[0]);
  const tier = c.charCodeAt(2) - 48;
  if (pos < 0 || tier < 1 || tier > 6) return null;
  return { tier, pos };
}

const region = r => (!r || r === '??' ? '' : r);

// ---------- parsers (ported from qtiers TierParsers) ----------

function tierList(status, body) {
  if (status === 404) return null;
  if (status !== 200) throw new Error(`HTTP ${status}`);
  const j = JSON.parse(body);
  if (j.error) return null;
  const rankings = {};
  for (const [mode, r] of Object.entries(j.rankings || {})) {
    if (!r || typeof r !== 'object' || !(r.tier >= 1 && r.tier <= 5)) continue;
    rankings[mode] = {
      tier: r.tier, pos: (r.pos ?? 1) === 0 ? HIGH : LOW,
      peakTier: r.peak_tier ?? r.tier, peakPos: (r.peak_pos ?? r.pos ?? 1) === 0 ? HIGH : LOW,
      retired: !!r.retired,
    };
  }
  return { name: j.name || '', summary: `#${j.overall || 0} · ${j.points || 0} pts`, region: region(j.region), rankings };
}

function pvphq(status, body) {
  if (status === 404) return null;
  if (status !== 200) throw new Error(`HTTP ${status}`);
  const j = JSON.parse(body);
  const rankings = {};
  for (const r of j.ranked || []) {
    if (!r || r.unranked) continue;
    const c = parseCode(r.tier);
    if (!c || !r.gametype) continue;
    rankings[r.gametype] = { ...c, peakTier: c.tier, peakPos: c.pos, retired: !!r.inactive };
  }
  const rating = j.best?.rating;
  return { name: j.name || '', summary: rating > 0 ? `Best rating ${rating}` : '', region: region(j.regions?.[0]), rankings };
}

function tiermc(status, body) {
  if (status === 404) return null;
  if (status !== 200) throw new Error(`HTTP ${status}`);
  const j = JSON.parse(body);
  if (j.error) return null;
  const rankings = {};
  for (const r of j.rankings || []) {
    const c = parseCode(r.tier);
    if (!c || !r.gamemode) continue;
    const p = parseCode(r.peak_tier) || c;
    rankings[r.gamemode] = { ...c, peakTier: p.tier, peakPos: p.pos, retired: !!r.retired };
  }
  return { name: j.name || '', summary: `${j.position > 0 ? `#${j.position} · ` : ''}${j.points || 0} pts`, region: region(j.region), rankings };
}

function mcpvp(status, body, finalUrl) {
  if (status !== 200) throw new Error(`HTTP ${status}`);
  const pathname = new URL(finalUrl).pathname;
  if (!pathname.startsWith('/@')) return null; // unknown players redirect to the home page
  const title = /<title>\s*MCPVP\s*\|\s*([^<]+?)\s*<\/title>/.exec(body);
  const rankings = {};
  const kit = /<button class="ranking-kit"[^>]*?data-kit="([^"]+)"[^>]*>([\s\S]*?)<\/button>/g;
  let m;
  while ((m = kit.exec(body))) {
    if (m[1] === 'overall' || rankings[m[1]]) continue;
    const code = /data-tier-code="([^"]+)"/.exec(m[2]);
    const c = code && parseCode(code[1]);
    if (c) rankings[m[1]] = { ...c, peakTier: c.tier, peakPos: c.pos, retired: false };
  }
  let summary = '';
  const ov = /class="overall-tier[^"]*"[^>]*data-tier-code="([^"]+)"/.exec(body);
  if (ov && parseCode(ov[1])) {
    summary = `Overall ${ov[1].toUpperCase()}`;
    const after = body.slice(ov.index + ov[0].length, ov.index + ov[0].length + 1500).replace(/<[^>]+>/g, ' ').trim().split(/\s+/);
    const pts = after.find(t => /^[0-9][0-9,]*(\.[0-9]+)?$/.test(t));
    if (pts) summary += ` · ${pts} pts`;
  }
  return { name: title ? title[1] : pathname.slice(2), summary, region: '', rankings };
}

// Minemen ladder ids that have tiers, mapped to the gamemode names of the qtiers mod
const MINEMEN_MODES = {
  spear: 'spear_mace', diamond_smp: 'diamond_smp', sword: 'sword', macefight: 'mace', crystal_netherrite: 'crystal', cart: 'cart', uhc: 'uhc',
  potion_netherrite: 'netherite_pot', smp: 'smp', shieldless_uhc: 'shieldless_uhc', axe: 'axe', potion_diamond: 'diamond_pot',
};

function minemen(status, body) {
  if (status === 404) return null;
  if (status !== 200) throw new Error(`HTTP ${status}`);
  const title = /<title>\s*([A-Za-z0-9_]{1,16}) - Modern Practice/.exec(body);
  if (!title) throw new Error('unexpected page');
  const rankings = {};
  let best = 0;
  // split keeps the ladder id of each card: [before, id, html, id, html, ...]
  const cards = body.split(/class="practice-kit-card" href="[^"]*\/practice\/modern\/([a-z0-9_]+)"/);
  for (let i = 1; i < cards.length; i += 2) {
    const card = cards[i + 1].split('</a>')[0]; // the page goes on after the last card, with tiers that are not its own
    const mode = Object.hasOwn(MINEMEN_MODES, cards[i]) && MINEMEN_MODES[cards[i]];
    const c = parseCode(/practice-ranked-title"[^>]*>(?:<[^>]*>|\s)*([A-Z0-9]+)/.exec(card)?.[1]);
    if (!mode || !c) continue;
    rankings[mode] = { ...c, peakTier: c.tier, peakPos: c.pos, retired: false };
    best = Math.max(best, Number(/<span>([0-9,]+) (?:ELO|RATING)<\/span>/.exec(card)?.[1].replace(/,/g, '') || 0));
  }
  return { name: title[1], summary: best ? `Best rating ${best}` : '', region: '', rankings };
}

const SOURCES = [
  { key: 'mctiers', name: 'MCTiers', short: 'MCT', color: '#ff5555', site: 'https://mctiers.net', url: u => `https://mctiers.net/api/v2/profile/${u.nodash}`, parse: tierList },
  { key: 'pvptiers', name: 'PvPTiers', short: 'PVP', color: '#e0544e', site: 'https://pvptiers.com', url: u => `https://pvptiers.com/api/profile/${u.nodash}`, parse: tierList },
  { key: 'subtiers', name: 'SubTiers', short: 'SUB', color: '#7ed957', site: 'https://subtiers.net', url: u => `https://subtiers.net/api/v2/profile/${u.nodash}`, parse: tierList },
  { key: 'mcpvp', name: 'MCPVP', short: 'MC', color: '#ffb547', site: 'https://www.mcpvp.com', url: u => `https://www.mcpvp.com/@${u.nodash}`, parse: mcpvp, html: true },
  { key: 'pvphq', name: 'PVPHQ', short: 'HQ', color: '#a78bfa', site: 'https://pvphq.com', url: u => `https://pvphq.com/api/v1/players/${u.dashed}`, parse: pvphq },
  { key: 'tiermc', name: 'TierMC', short: 'TMC', color: '#5ec8e5', site: 'https://tiermc.com', url: u => `https://tiermc.com/api/v2/profile/${u.dashed}`, parse: tiermc },
  // its pages only take names, and it turns away Node's fetch, so Electron's network stack asks
  { key: 'minemen', name: 'Minemen', short: 'MMT', color: '#3dd6a0', site: 'https://minemen.club', url: async u => `https://minemen.club/player/${await u.name}/practice/modern`, parse: minemen, html: true, fetch: (u, o) => chromium.fetch(u, o) },
];

async function fetchSource(src, ids) {
  const url = await src.url(ids);
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const res = await (src.fetch || fetch)(url, {
        headers: { 'User-Agent': net.UA, Accept: src.html ? 'text/html' : 'application/json' },
        redirect: 'follow',
        signal: AbortSignal.timeout(10000),
      });
      return { ok: true, profile: src.parse(res.status, await res.text(), res.url) };
    } catch (e) {
      if (attempt === 1) return { ok: false, error: e.message };
    }
  }
  return { ok: false, error: 'failed' };
}

/** Skin URL and current name from Mojang's session server. */
async function skinOf(id) {
  try {
    const r = await fetch(`https://sessionserver.mojang.com/session/minecraft/profile/${id}`, { headers: { 'User-Agent': net.UA }, signal: AbortSignal.timeout(8000) });
    if (!r.ok) return {};
    const j = await r.json();
    const tex = JSON.parse(Buffer.from(j.properties.find(p => p.name === 'textures').value, 'base64').toString('utf8'));
    return { name: j.name, url: tex.textures?.SKIN?.url?.replace(/^http:/, 'https:') || null };
  } catch { return {}; }
}

/** Resolves a name (or dashed/undashed UUID) and fetches every tier list in parallel. */
async function lookup(query) {
  const q = String(query || '').trim();
  let id, name;
  if (/^[0-9a-f]{32}$|^[0-9a-f-]{36}$/i.test(q)) {
    id = q.replace(/-/g, '').toLowerCase();
    name = q;
  } else {
    if (!/^[A-Za-z0-9_]{1,16}$/.test(q)) throw new Error('Enter a Minecraft name or UUID.');
    const r = await fetch(`https://api.mojang.com/users/profiles/minecraft/${encodeURIComponent(q)}`, { headers: { 'User-Agent': net.UA } });
    if (r.status === 404 || r.status === 204) throw new Error(`No Minecraft account named "${q}".`);
    if (!r.ok) throw new Error(`Mojang lookup failed (HTTP ${r.status}).`);
    const j = await r.json();
    id = j.id;
    name = j.name;
  }
  const skinJob = skinOf(id);
  const ids = { name: skinJob.then(s => s.name || name), nodash: id, dashed: id.replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5') };
  const [results, skin] = await Promise.all([Promise.all(SOURCES.map(s => fetchSource(s, ids))), skinJob]);
  return {
    name: skin.name || name, uuid: ids.dashed, skin: skin.url,
    sources: SOURCES.map((s, i) => ({ key: s.key, name: s.name, short: s.short, color: s.color, site: s.site, ...results[i] })),
  };
}

module.exports = { lookup };
