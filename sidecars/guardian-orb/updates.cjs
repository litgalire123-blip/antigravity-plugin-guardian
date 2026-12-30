'use strict';

const fs = require('node:fs');
const https = require('node:https');

const DEFAULT_TTL_MS = 6 * 60 * 60 * 1000;

function compareSemver(a, b) {
  const pa = String(a || '').replace(/^v/i, '').split('.').map((n) => parseInt(n, 10) || 0);
  const pb = String(b || '').replace(/^v/i, '').split('.').map((n) => parseInt(n, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length, 3); i++) {
    const diff = (pa[i] || 0) - (pb[i] || 0);
    if (diff !== 0) return diff;
  }
  return 0;
}

function extractGithubRepo(repoField) {
  const raw = typeof repoField === 'string'
    ? repoField
    : (repoField && typeof repoField.url === 'string' ? repoField.url : '');
  const s = raw.trim();
  if (!s) return null;
  if (/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(s)) return s;
  const m = /github\.com[:/]([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+?)(?:\.git)?(?:[/?#]|$)/i.exec(s);
  return m ? `${m[1]}/${m[2]}` : null;
}

function fetchLatestTag(repo, timeoutMs = 4500) {
  return new Promise((resolve) => {
    const url = `https://api.github.com/repos/${repo}/releases/latest`;
    const req = https.get(url, { headers: { 'User-Agent': 'AntigravityPluginGuardian/1.2' }, timeout: timeoutMs }, (resp) => {
      let body = '';
      resp.on('data', (c) => (body += c));
      resp.on('end', () => {
        if (resp.statusCode !== 200) return resolve({ ok: false, error: `HTTP ${resp.statusCode}` });
        try {
          const data = JSON.parse(body);
          resolve({ ok: true, latestTag: data.tag_name || '', publishedAt: data.published_at || '', url: data.html_url || '' });
        } catch (err) {
          resolve({ ok: false, error: `parse: ${err.message}` });
        }
      });
    });
    req.on('timeout', () => { req.destroy(); resolve({ ok: false, error: 'timeout' }); });
    req.on('error', (err) => resolve({ ok: false, error: err.code || err.message }));
  });
}

async function checkAllUpdatesCached(targets, cacheFile, opts = {}) {
  if (!Array.isArray(targets) || targets.length === 0) {
    return { cached: true, checkedAt: new Date().toISOString(), items: {}, updates: [] };
  }
  const ttlMs = Number(opts.ttlMs) > 0 ? Number(opts.ttlMs) : DEFAULT_TTL_MS;
  const force = Boolean(opts.force);
  const now = Date.now();
  let cache = null;
  try { cache = JSON.parse(fs.readFileSync(cacheFile, 'utf8')); } catch {}

  const useCache = !force && cache && Number(cache.checkedAtMs) > 0 && (now - cache.checkedAtMs) < ttlMs && cache.byId;
  const results = {};
  if (useCache && targets.every((t) => cache.byId[t.id])) {
    for (const t of targets) {
      const prev = cache.byId[t.id] || { ok: false, error: 'cache_miss' };
      const hasUpdate = Boolean(prev.ok && prev.latestTag && compareSemver(prev.latestTag, t.version) > 0);
      results[t.id] = { ...prev, currentVersion: t.version, hasUpdate };
    }
    return {
      cached: true,
      checkedAt: new Date(cache.checkedAtMs).toISOString(),
      items: results,
      updates: Object.entries(results).filter(([, v]) => v.hasUpdate).map(([id, v]) => ({ id, ...v }))
    };
  }

  const fetched = await Promise.all(targets.map(async (t) => [t.id, t.version, await fetchLatestTag(t.repo)]));
  const byId = {};
  for (const [id, ver, r] of fetched) {
    const hasUpdate = Boolean(r.ok && r.latestTag && compareSemver(r.latestTag, ver) > 0);
    byId[id] = r;
    results[id] = { ...r, currentVersion: ver, hasUpdate };
  }
  try { fs.writeFileSync(cacheFile, JSON.stringify({ checkedAtMs: now, byId }, null, 2) + '\n', 'utf8'); } catch {}
  return {
    cached: false,
    checkedAt: new Date(now).toISOString(),
    items: results,
    updates: Object.entries(results).filter(([, v]) => v.hasUpdate).map(([id, v]) => ({ id, ...v }))
  };
}

module.exports = { compareSemver, extractGithubRepo, checkAllUpdatesCached };
