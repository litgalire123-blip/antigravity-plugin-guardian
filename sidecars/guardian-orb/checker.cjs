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
const HUB_MAIN_BEGIN = Buffer.from('AG_PLUGIN_HUB_MAIN_BEGIN', 'utf8');
const HUB_PRELOAD_BEGIN = Buffer.from('AG_PLUGIN_HUB_PRELOAD_BEGIN', 'utf8');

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
  const candidates = [];
  if (env.ANTIGRAVITY_RESOURCES_DIR) {
    candidates.push(path.join(env.ANTIGRAVITY_RESOURCES_DIR, 'app.asar'));
  }
  if (platform === 'win32') {
    const localApp = env.LOCALAPPDATA || path.join(homeDir, 'AppData', 'Local');
    candidates.push(
      path.join(localApp, 'Programs', 'antigravity', 'resources', 'app.asar'),
      path.join(localApp, 'Programs', 'Antigravity', 'resources', 'app.asar')
    );
  } else if (platform === 'darwin') {
    candidates.push(
      '/Applications/Antigravity.app/Contents/Resources/app.asar',
      path.join(homeDir, 'Applications', 'Antigravity.app', 'Contents', 'Resources', 'app.asar')
    );
  } else {
    candidates.push(
      '/usr/share/antigravity/resources/app.asar',
      '/opt/Antigravity/resources/app.asar',
      '/opt/antigravity/resources/app.asar'
    );
  }
  return candidates;
}

function readExactSync(fd, target, length, position) {
  let offset = 0;
  while (offset < length) {
    const n = fs.readSync(fd, target, offset, length - offset, position + offset);
    if (n <= 0) {
      throw new Error(`ASAR 读取提前结束 (期望 ${length} 字节，实际 ${offset} 字节)`);
    }
    offset += n;
  }
  return target;
}

function isHubNekoPluginActive(hubHome = process.env.AG_PLUGIN_HUB_HOME || path.join(HOME, '.ag-plugin-hub')) {
  try {
    const hubStatePath = path.join(hubHome, 'state.json');
    const hubPreloadPath = path.join(hubHome, 'plugins', 'gemini-neko-cockpit', 'hud', 'preload_hud.js');
    if (!fs.existsSync(hubStatePath) || !fs.existsSync(hubPreloadPath)) return false;
    const hubState = JSON.parse(fs.readFileSync(hubStatePath, 'utf8'));
    const st = hubState && hubState.runtimeStatuses && hubState.runtimeStatuses['gemini-neko-cockpit'];
    return Boolean(st && st.status === 'active');
  } catch {
    return false;
  }
}

function resolveAsarEntry(header, parts) {
  let node = header;
  let unpacked = false;
  for (const part of parts) {
    if (!node || !node.files || typeof node.files !== 'object') return { node: null, unpacked };
    node = node.files[part];
    if (!node) return { node: null, unpacked };
    if (node.unpacked) unpacked = true;
  }
  return { node, unpacked };
}

function checkNekoAsar(opts = {}) {
  const candidates = opts.asarPath ? [opts.asarPath] : getNekoAsarCandidates();
  const asarPath = candidates.find((p) => fs.existsSync(p));
  if (!asarPath) return { ok: false, error: 'app.asar 未找到', detail: 'app.asar 未找到' };
  let st;
  try { st = fs.statSync(asarPath); } catch (err) {
    const msg = `无法读取 app.asar: ${err.code || err.message}`;
    return { ok: false, asarPath, error: msg, detail: msg };
  }
  const hubPluginActive = isHubNekoPluginActive(opts.hubHome);
  const sig = `${asarPath}:${st.mtimeMs}:${st.size}:${hubPluginActive ? 1 : 0}`;
  if (!opts.asarPath && !opts.hubHome && asarCache.sig === sig && asarCache.result) return asarCache.result;

  let fd;
  try {
    fd = fs.openSync(asarPath, 'r');
    if (st.size < 16) throw new Error('无效的 ASAR 文件头（小于 16 字节）');
    const pre = readExactSync(fd, Buffer.allocUnsafe(16), 16, 0);
    if (pre.readUInt32LE(0) !== 4) throw new Error('无效的 ASAR magic');
    const headerPayloadLen = pre.readUInt32LE(4);
    const strLen = pre.readUInt32LE(12);
    if (headerPayloadLen < 8 || strLen > headerPayloadLen - 8 || 8 + headerPayloadLen > st.size) {
      throw new Error('ASAR 文件头截断或长度异常');
    }
    const headerBuf = readExactSync(fd, Buffer.allocUnsafe(strLen), strLen, 16);
    const header = JSON.parse(headerBuf.toString('utf8'));
    const dataOffset = 8 + headerPayloadLen;
    const payloadLimit = st.size - dataOffset;

    const readEntry = (parts) => {
      const label = parts.join('/');
      const { node, unpacked } = resolveAsarEntry(header, parts);
      if (!node) return { buf: null, issue: `${label} 缺失` };
      if (node.link !== undefined) return { buf: null, issue: `${label} 为符号链接` };
      if (unpacked) return { buf: null, issue: `${label} 位于 unpacked 目录` };
      if (!Number.isSafeInteger(node.size) || node.size < 0) return { buf: null, issue: `${label} size 无效` };
      const offsetStr = String(node.offset);
      const offset = Number(node.offset);
      if (!/^\d+$/.test(offsetStr) || !Number.isSafeInteger(offset) || offset + node.size > payloadLimit) {
        return { buf: null, issue: `${label} offset 越界` };
      }
      const buf = Buffer.allocUnsafe(node.size);
      readExactSync(fd, buf, node.size, dataOffset + offset);
      return { buf, issue: null };
    };

    const mainEntry = readEntry(['dist', 'main.js']);
    const preloadEntry = readEntry(['dist', 'preload.js']);

    const hudMainPatched = Boolean(mainEntry.buf && mainEntry.buf.includes(HUD_BEGIN));
    const hudPreloadPatched = Boolean(preloadEntry.buf && preloadEntry.buf.includes(HUD_BEGIN));
    const hubMainPatched = Boolean(mainEntry.buf && mainEntry.buf.includes(HUB_MAIN_BEGIN));
    const hubPreloadPatched = Boolean(preloadEntry.buf && preloadEntry.buf.includes(HUB_PRELOAD_BEGIN));
    const hubBootstrapPatched = hubMainPatched && hubPreloadPatched;
    const ok = (hudMainPatched && hudPreloadPatched) || (hubBootstrapPatched && hubPluginActive);

    const reasons = [];
    if (!ok) {
      if (mainEntry.issue) reasons.push(mainEntry.issue);
      else if (!hudMainPatched) reasons.push('dist/main.js 未命中标记');
      if (preloadEntry.issue) reasons.push(preloadEntry.issue);
      else if (!hudPreloadPatched) reasons.push('dist/preload.js 未命中标记');
    }

    const res = {
      ok,
      asarPath,
      hudMainPatched,
      hudPreloadPatched,
      hubBootstrapPatched,
      hubPluginActive,
      ...(reasons.length ? { detail: reasons.join(', ') } : {})
    };
    if (ok && !opts.asarPath && !opts.hubHome) {
      asarCache = { sig, result: res };
    }
    return res;
  } catch (err) {
    const msg = `ASAR 解析失败: ${err.message}`;
    return { ok: false, asarPath, error: msg, detail: msg };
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
    if (!asar.ok) {
      const reason = asar.detail || asar.error;
      issues.push(reason ? `猫猫头 app.asar 补丁未注入 (${reason})` : '猫猫头 app.asar 补丁未注入');
    }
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
  checkNekoAsar,
  runGuardianCheck,
  getPluginSnapshot,
  syncRemovedPluginDirs,
  acknowledgeNewPlugins
};
