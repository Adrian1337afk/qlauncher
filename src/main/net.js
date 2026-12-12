// Small HTTP helpers: JSON fetch and verified file downloads with a concurrency pool.
const fs = require('fs');
const fsp = require('fs/promises');
const path = require('path');
const crypto = require('crypto');
const { Readable } = require('stream');
const { pipeline } = require('stream/promises');

const UA = 'qlauncher/0.1.0';

async function getJson(url, opts = {}) {
  const res = await fetch(url, { ...opts, headers: { 'User-Agent': UA, Accept: 'application/json', ...(opts.headers || {}) } });
  if (!res.ok) {
    const body = await res.text().catch(() => '');
    const err = new Error(`HTTP ${res.status} for ${url}${body ? `: ${body.slice(0, 300)}` : ''}`);
    err.status = res.status;
    throw err;
  }
  return res.json();
}

async function postJson(url, body, headers = {}) {
  return getJson(url, { method: 'POST', body: JSON.stringify(body), headers: { 'Content-Type': 'application/json', ...headers } });
}

async function postForm(url, form) {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'User-Agent': UA, 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(form).toString(),
  });
  const json = await res.json().catch(() => ({}));
  return { ok: res.ok, status: res.status, json };
}

async function hashFile(file, algo = 'sha1') {
  const h = crypto.createHash(algo);
  await pipeline(fs.createReadStream(file), h);
  return h.digest('hex');
}

async function exists(file) {
  try { await fsp.access(file); return true; } catch { return false; }
}

/** True when `file` exists and matches the expected hash (or size, when no hash is known). */
async function isValid(file, { sha1, sha256, size } = {}) {
  let st;
  try { st = await fsp.stat(file); } catch { return false; }
  if (size != null && st.size !== size) return false;
  if (sha1) return (await hashFile(file, 'sha1')) === sha1.toLowerCase();
  if (sha256) return (await hashFile(file, 'sha256')) === sha256.toLowerCase();
  return st.size > 0;
}

/** Downloads `url` to `dest` unless a valid copy is already there. Retries 3 times. */
async function download(url, dest, check = {}) {
  if (await isValid(dest, check)) return false;
  await fsp.mkdir(path.dirname(dest), { recursive: true });
  const tmp = `${dest}.part`;
  let lastErr;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const res = await fetch(url, { headers: { 'User-Agent': UA, ...check.headers } });
      if (!res.ok || !res.body) throw new Error(`HTTP ${res.status} for ${url}`);
      await pipeline(Readable.fromWeb(res.body), fs.createWriteStream(tmp));
      if (!(await isValid(tmp, check))) throw new Error(`Checksum mismatch for ${url}`);
      await fsp.rename(tmp, dest);
      return true;
    } catch (e) {
      lastErr = e;
      await fsp.rm(tmp, { force: true });
      await new Promise(r => setTimeout(r, 500 * (attempt + 1)));
    }
  }
  throw lastErr;
}

/** Runs `tasks` (functions returning promises) with at most `limit` in flight. */
async function pool(tasks, limit, onDone) {
  let i = 0, done = 0;
  const worker = async () => {
    while (i < tasks.length) {
      const t = tasks[i++];
      await t();
      done++;
      onDone?.(done, tasks.length);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, tasks.length) }, worker));
}

module.exports = { UA, getJson, postJson, postForm, download, pool, exists, hashFile, isValid };
