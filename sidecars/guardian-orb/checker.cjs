'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');

const {
  PLUGINS_DIR,
  readJson,
  isDirInstalled,
  listPluginDirNames,
  detectNewPluginDirs,
  saveKnownPluginDirs,
  checkObsidianPrism,
  checkContextViewer,
  checkNekoDrift,
  checkTavernInAgy,
  discoverOtherPlugins
} = require('./health.cjs');
const { checkAllUpdatesCached, extractGithubRepo } = require('./updates.cjs');

const HOME = os.homedir();
const NEKO_DIR = path.join(PLUGINS_DIR, 'gemini-neko-cockpit');
const DATA_DIR = process.env.AG_GUARDIAN_DATA_DIR || path.join(HOME, '.gemini', 'antigravity-observer-check');
const REPORT_FILE = path.join(DATA_DIR, 'last-report.json');
const LOG_FILE = path.join(DATA_DIR, 'check.log');
const CACHE_FILE = path.join(DATA_DIR, 'release-cache.json');
const CONFIG_FILE = path.join(DATA_DIR, 'guardian-config.json');
const KNOWN_PLUGINS_FILE = path.join(DATA_DIR, 'known-plugins.json');
const HUD_BEGIN = Buffer.from('// ===== GEMINI_NEKO_HUD_BEGIN =====', 'utf8');

const BUILTIN_REPOS = {
  'gemini-neko-cockpit': 'yunjuanyunshu114-byte/antigravity-observer',
  'obsidian-prism': 'RMvdesi/obsidian-prism',
  'context-viewer': 'elvisc06/antigravity-context-viewer'
};

let asarCache = { sig: '', result: null };

function loadUserConfig() {
  const raw = readJson(CONFIG_FILE) || {};
  const checkDrift = (raw.checkDrift === true || raw.checkDrift === false || raw.checkDrift === 'auto')
    ? raw.checkDrift
    : 'auto';
  return {
    checkDrift,
    discoverOthers: raw.discoverOthers !== false,
    watchNewPlugins: raw.watchNewPlugins !== false,
    ignorePlugins: Array.isArray(raw.ignorePlugins) ? raw.ignorePlugins.map(String) : [],
    extraRepos: raw.extraRepos && typeof raw.extraRepos === 'object' ? raw.extraRepos : {}
  };
}

function getIgnoredSet(userCfg = loadUserConfig()) {
  return new Set(['plugin-guardian-orb', ...userCfg.ignorePlugins]);
}

function getPluginSnapshot() {
  const userCfg = loadUserConfig();
  const ignored = getIgnoredSet(userCfg);
  return {
    pluginsDir: PLUGINS_DIR,
    watchEnabled: userCfg.watchNewPlugins,
    dirs: listPluginDirNames(ignored)
  };
}

function syncRemovedPluginDirs(currentDirs) {
  const prev = readJson(KNOWN_PLUGINS_FILE);
  if (!prev || !Array.isArray(prev.dirs)) return;
  const curSet = new Set(currentDirs);
  const pruned = prev.dirs.filter((d) => curSet.has(d));
  if (pruned.length !== prev.dirs.length) saveKnownPluginDirs(KNOWN_PLUGINS_FILE, pruned);
}

function acknowledgeNewPlugins(latestReport = null) {
  const snap = getPluginSnapshot();
  saveKnownPluginDirs(KNOWN_PLUGINS_FILE, snap.dirs);
  const rep = latestReport || readJson(REPORT_FILE);
  if (!rep) return null;
  const updated = {
    ...rep,
    hasNewPlugins: false,
    newPlugins: [],
    items: Array.isArray(rep.items) ? rep.items.map((it) => ({ ...it, isNew: false })) : []
  };
  try { fs.writeFileSync(REPORT_FILE, JSON.stringify(updated, null, 2) + '\n', 'utf8'); } catch {}
  return updated;
}

function getNekoAsarCandidates(platform = process.platform, env = process.env, homeDir = HOME) {
  if (platform === 'win32') {
    const localApp = env.LOCALAPPDATA || path.join(homeDir, 'AppData', 'Local');
    return [
      path.join(localApp, 'Programs', 'antigravity', 'resources', 'app.asar'),
      path.join(localApp, 'Programs', 'Antigravity', 'resources', 'app.asar')
    ];
  }
  if (platform === 'darwin') {
    return [
      '/Applications/Antigravity.app/Contents/Resources/app.asar',
      path.join(homeDir, 'Applications', 'Antigravity.app', 'Contents', 'Resources', 'app.asar')
    ];
  }
  return [
    '/usr/share/antigravity/resources/app.asar',
    '/opt/Antigravity/resources/app.asar',
    '/opt/antigravity/resources/app.asar'
  ];
}

function checkNekoAsar() {
  const asarPath = getNekoAsarCandidates().find((p) => fs.existsSync(p));
  if (!asarPath) return { ok: false, error: 'app.asar 未找到' };
  let st;
  try { st = fs.statSync(asarPath); } catch { return { ok: false, error: '无法读取 app.asar' }; }
  const sig = `${asarPath}:${st.mtimeMs}:${st.size}`;
  if (asarCache.sig === sig && asarCache.result) return asarCache.result;
  let fd;
  try {
    fd = fs.openSync(asarPath, 'r');
    const pre = Buffer.alloc(16);
    fs.readSync(fd, pre, 0, 16, 0);
    const headerPayloadLen = pre.readUInt32LE(4);
    const strLen = pre.readUInt32LE(12);
    const headerBuf = Buffer.alloc(strLen);
    fs.readSync(fd, headerBuf, 0, strLen, 16);
    const header = JSON.parse(headerBuf.toString('utf8'));
    const dataOffset = 8 + headerPayloadLen;
    const hasMarker = (parts) => {
      let node = header;
      for (const p of parts) node = node && node.files && node.files[p];
      if (!node || typeof node.size !== 'number' || node.unpacked) return false;
      const chunkSz = 65536;
      const overlap = HUD_BEGIN.length;
      const buf = Buffer.allocUnsafe(chunkSz + overlap);
      let remaining = node.size;
      let pos = dataOffset + Number(node.offset);
      let carry = 0;
      while (remaining > 0) {
        const toRead = Math.min(chunkSz, remaining);
        const n = fs.readSync(fd, buf, carry, toRead, pos);
        if (n <= 0) break;
        const total = carry + n;
        if (buf.subarray(0, total).includes(HUD_BEGIN)) return true;
        carry = Math.min(overlap, total);
        buf.copy(buf, 0, total - carry, total);
        pos += n;
        remaining -= n;
      }
      return false;
    };
    const res = { ok: hasMarker(['dist', 'main.js']) && hasMarker(['dist', 'preload.js']) };
    asarCache = { sig, result: res };
    return res;
  } catch (err) {
    return { ok: false, error: err.message };
  } finally {
    if (fd !== undefined) try { fs.closeSync(fd); } catch {}
  }
}

function checkNekoSidecar() {
  return new Promise((resolve) => {
    let rt;
    try { rt = JSON.parse(fs.readFileSync(path.join(NEKO_DIR, 'runtime_server.json'), 'utf8')); }
    catch { return resolve({ ok: false, reason: 'runtime_server.json 缺失' }); }
    const url = `http://${rt.host || '127.0.0.1'}:${rt.port}/api/status?token=${encodeURIComponent(rt.token || '')}`;
    const req = http.get(url, { timeout: 2500 }, (resp) => {
      resp.resume();
      resolve(resp.statusCode === 200 ? { ok: true, pid: rt.pid, port: rt.port } : { ok: false, reason: `HTTP ${resp.statusCode}` });
    });
    req.on('timeout', () => { req.destroy(); resolve({ ok: false, reason: '超时' }); });
    req.on('error', (err) => resolve({ ok: false, reason: err.code || err.message }));
  });
}

async function runGuardianCheck(opts = {}) {
  const forceUpdates = Boolean(opts.forceUpdates);
  const appRunning = opts.appRunning !== false;
  const userCfg = loadUserConfig();
  const ignored = getIgnoredSet(userCfg);
  fs.mkdirSync(DATA_DIR, { recursive: true });

  const currentDirs = listPluginDirNames(ignored);
  syncRemovedPluginDirs(currentDirs);
  const newDirSet = new Set(detectNewPluginDirs(KNOWN_PLUGINS_FILE, currentDirs));

  const nekoInstalled = !ignored.has('gemini-neko-cockpit') && isDirInstalled('gemini-neko-cockpit');
  const prismInstalled = !ignored.has('obsidian-prism') && isDirInstalled('obsidian-prism');
  const cvInstalled = !ignored.has('context-viewer') && isDirInstalled('context-viewer');
  const driftOpts = { ...userCfg, coInstalled: { neko: nekoInstalled, prism: prismInstalled, cv: cvInstalled } };

  const prism = ignored.has('obsidian-prism') ? { installed: false, ok: true, issues: [], drift: [] } : checkObsidianPrism(appRunning, driftOpts);
  const cv = ignored.has('context-viewer') ? { installed: false, ok: true, issues: [], drift: [] } : checkContextViewer(appRunning, driftOpts);
  const tavern = ignored.has('tavern-in-agy') ? { installed: false, ok: true, issues: [], drift: [] } : checkTavernInAgy();

  let nekoVer = '0.0.0';
  let asar = { ok: true };
  let nekoDrift = { ok: true, drift: [] };
  if (nekoInstalled) {
    nekoVer = readJson(path.join(NEKO_DIR, 'plugin.json'))?.version || '0.0.0';
    asar = checkNekoAsar();
    nekoDrift = checkNekoDrift(driftOpts);
  }

  const deepIds = new Set(['context-viewer', 'obsidian-prism', 'gemini-neko-cockpit', 'tavern-in-agy', ...ignored]);
  const others = userCfg.discoverOthers ? discoverOtherPlugins(deepIds) : [];

  const updateTargets = [];
  const addTarget = (id, version, defaultRepo) => {
    const repo = extractGithubRepo(userCfg.extraRepos[id]) || defaultRepo;
    if (repo) updateTargets.push({ id, version, repo });
  };
  if (nekoInstalled) addTarget('gemini-neko-cockpit', nekoVer, BUILTIN_REPOS['gemini-neko-cockpit']);
  if (prism.installed) addTarget('obsidian-prism', prism.version, BUILTIN_REPOS['obsidian-prism']);
  if (cv.installed) addTarget('context-viewer', cv.version, BUILTIN_REPOS['context-viewer']);
  if (tavern.installed) addTarget('tavern-in-agy', tavern.version, null);
  for (const p of others) addTarget(p.id, p.version, p.repo);

  const [nekoSc, upd] = await Promise.all([
    nekoInstalled ? checkNekoSidecar() : Promise.resolve({ ok: true }),
    checkAllUpdatesCached(updateTargets, CACHE_FILE, { force: forceUpdates })
  ]);

  const issues = [];
  if (nekoInstalled) {
    if (!asar.ok) issues.push('猫猫头 app.asar 补丁未注入');
    if (appRunning && !nekoSc.ok) issues.push(`猫猫头 Sidecar 未响应 (${nekoSc.reason})`);
  }
  issues.push(...prism.issues, ...cv.issues, ...tavern.issues);
  for (const p of others) issues.push(...p.issues);

  const drifts = [...prism.drift, ...cv.drift, ...nekoDrift.drift];
  const updates = upd.updates || [];
  const items = [];
  if (cv.installed) items.push({ id: 'context-viewer', dir: 'context-viewer', label: 'AGY-Context', version: cv.version, alive: cv.sidecarAlive, ok: cv.ok, isNew: newDirSet.has('context-viewer'), update: upd.items['context-viewer'] || null });
  if (prism.installed) items.push({ id: 'obsidian-prism', dir: 'obsidian-prism', label: 'Obsidian Prism', version: prism.version, alive: prism.daemonAlive, ok: prism.ok, isNew: newDirSet.has('obsidian-prism'), update: upd.items['obsidian-prism'] || null });
  if (nekoInstalled) items.push({ id: 'gemini-neko-cockpit', dir: 'gemini-neko-cockpit', label: '猫猫头', version: nekoVer, alive: nekoSc.ok && asar.ok, ok: nekoSc.ok && asar.ok, isNew: newDirSet.has('gemini-neko-cockpit'), update: upd.items['gemini-neko-cockpit'] || null });
  if (tavern.installed) items.push({ id: 'tavern-in-agy', dir: 'tavern-in-agy', label: 'TavernInAGY', version: tavern.version, alive: tavern.ok, ok: tavern.ok, isNew: newDirSet.has('tavern-in-agy'), update: upd.items['tavern-in-agy'] || null });
  for (const p of others) {
    items.push({ id: p.id, dir: p.dir, label: p.label, version: p.version, alive: p.ok, ok: p.ok, isNew: newDirSet.has(p.dir), update: upd.items[p.id] || null });
  }

  const newPlugins = items
    .filter((it) => it.isNew)
    .map((it) => ({ id: it.id, dir: it.dir, label: it.label, version: it.version, ok: it.ok }));

  const report = {
    checkedAt: new Date().toISOString(),
    source: opts.source || 'orb',
    healthy: issues.length === 0 && drifts.length === 0,
    hasUpdates: updates.length > 0,
    hasNewPlugins: newPlugins.length > 0,
    updatesCached: upd.cached,
    items,
    newPlugins,
    issues,
    drifts,
    updates
  };
  try {
    fs.writeFileSync(REPORT_FILE, JSON.stringify(report, null, 2) + '\n', 'utf8');
    const uStr = updates.length ? updates.map((u) => `${u.id}:${u.latestTag}`).join(',') : 'none';
    const nStr = newPlugins.length ? newPlugins.map((p) => p.dir).join(',') : 'none';
    fs.appendFileSync(LOG_FILE, `[${report.checkedAt}] ${report.source} healthy=${report.healthy} count=${items.length} new=${nStr} updCache=${upd.cached} updates=${uStr} drift=${drifts.length} issues=${issues.join('; ') || 'none'}\n`, 'utf8');
  } catch {}
  return report;
}

module.exports = {
  DATA_DIR,
  REPORT_FILE,
  loadUserConfig,
  getNekoAsarCandidates,
  runGuardianCheck,
  getPluginSnapshot,
  syncRemovedPluginDirs,
  acknowledgeNewPlugins
};
