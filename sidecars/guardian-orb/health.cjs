'use strict';

const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { extractGithubRepo } = require('./updates.cjs');

const HOME = os.homedir();
const PLUGINS_DIR = process.env.AG_GUARDIAN_PLUGINS_DIR || path.join(HOME, '.gemini', 'config', 'plugins');

function readJson(fp) {
  try { return JSON.parse(fs.readFileSync(fp, 'utf8')); } catch { return null; }
}

function writeJsonAtomic(fp, obj) {
  fs.mkdirSync(path.dirname(fp), { recursive: true });
  const tmp = `${fp}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(obj, null, 2) + '\n', 'utf8');
  fs.renameSync(tmp, fp);
}

function isPidAlive(pid) {
  const n = Number(pid);
  if (!Number.isInteger(n) || n <= 0) return false;
  try { process.kill(n, 0); return true; } catch (e) { return e && e.code === 'EPERM'; }
}

function isDirInstalled(dirName) {
  try { return fs.statSync(path.join(PLUGINS_DIR, dirName)).isDirectory(); } catch { return false; }
}

function listPluginDirNames(ignoreSet = new Set()) {
  let entries = [];
  try { entries = fs.readdirSync(PLUGINS_DIR, { withFileTypes: true }); } catch { return []; }
  const names = [];
  for (const ent of entries) {
    if (!ent.isDirectory() || ent.name.startsWith('.')) continue;
    if (ignoreSet.has(ent.name)) continue;
    names.push(ent.name);
  }
  return names.sort();
}

function detectNewPluginDirs(knownFile, currentDirs) {
  const cur = Array.from(new Set(currentDirs)).sort();
  const prev = readJson(knownFile);
  if (!prev || !Array.isArray(prev.dirs)) {
    try { writeJsonAtomic(knownFile, { dirs: cur, updatedAt: new Date().toISOString() }); } catch {}
    return [];
  }
  const knownSet = new Set(prev.dirs);
  return cur.filter((d) => !knownSet.has(d));
}

function saveKnownPluginDirs(knownFile, currentDirs) {
  const cur = Array.from(new Set(currentDirs)).sort();
  try { writeJsonAtomic(knownFile, { dirs: cur, updatedAt: new Date().toISOString() }); } catch {}
  return cur;
}

function getContextViewerLeaseCandidates(platform = process.platform, env = process.env, homeDir = os.homedir()) {
  if (platform === 'win32') {
    const localApp = env.LOCALAPPDATA || path.join(homeDir, 'AppData', 'Local');
    return [path.join(localApp, 'AntigravityContextMeter', '.sidecar-lease.json')];
  }
  if (platform === 'darwin') {
    return [path.join(homeDir, 'Library', 'Application Support', 'AntigravityContextMeter', '.sidecar-lease.json')];
  }
  const dataHome = env.XDG_DATA_HOME || path.join(homeDir, '.local', 'share');
  const cfgHome = env.XDG_CONFIG_HOME || path.join(homeDir, '.config');
  return [
    path.join(dataHome, 'AntigravityContextMeter', '.sidecar-lease.json'),
    path.join(cfgHome, 'AntigravityContextMeter', '.sidecar-lease.json')
  ];
}

function resolveDriftMode(checkDrift) {
  if (checkDrift === true || checkDrift === false || checkDrift === 'auto') return checkDrift;
  return 'auto';
}

function checkObsidianPrism(appRunning, opts = {}) {
  const dir = path.join(PLUGINS_DIR, 'obsidian-prism');
  if (!isDirInstalled('obsidian-prism')) {
    return { installed: false, ok: true, version: '0.0.0', daemonPid: null, daemonAlive: false, issues: [], drift: [] };
  }
  const manifest = readJson(path.join(dir, 'plugin.json'));
  const pidInfo = readJson(path.join(dir, '.daemon.pid'));
  const cfg = readJson(path.join(dir, 'config.json'));
  const daemonAlive = Boolean(pidInfo && isPidAlive(pidInfo.pid));
  const issues = [];
  const drift = [];
  if (!manifest) issues.push('obsidian-prism 缺失 plugin.json');
  if (appRunning && !daemonAlive) issues.push('obsidian-prism 守护进程未运行');
  const mode = resolveDriftMode(opts.checkDrift);
  const co = opts.coInstalled || {};
  if (mode !== false && cfg) {
    const strict = mode === true;
    if ((strict || co.cv) && cfg.telemetryModule !== 'off') {
      drift.push(`obsidian-prism.telemetryModule=${cfg.telemetryModule}(期望 off)`);
    }
    if ((strict || co.neko) && cfg.mascot !== 'off') {
      drift.push(`obsidian-prism.mascot=${cfg.mascot}(期望 off)`);
    }
    if (strict && cfg.composerPrismRim !== false) {
      drift.push('obsidian-prism.composerPrismRim 被重置为 true');
    }
    if (strict && cfg.homeLayout !== 'off') {
      drift.push(`obsidian-prism.homeLayout=${cfg.homeLayout}(期望 off)`);
    }
  }
  return { installed: true, ok: issues.length === 0, version: manifest?.version || '0.0.0', daemonPid: pidInfo?.pid || null, daemonAlive, issues, drift };
}

function checkContextViewer(appRunning, opts = {}) {
  const dir = path.join(PLUGINS_DIR, 'context-viewer');
  if (!isDirInstalled('context-viewer')) {
    return { installed: false, ok: true, version: '0.0.0', sidecarPid: null, sidecarAlive: false, issues: [], drift: [] };
  }
  const manifest = readJson(path.join(dir, 'plugin.json'));
  const leaseCandidates = Array.isArray(opts.leaseCandidates) ? opts.leaseCandidates : getContextViewerLeaseCandidates();
  let lease = null;
  for (const fp of leaseCandidates) {
    lease = readJson(fp);
    if (lease) break;
  }
  const plan = readJson(path.join(HOME, '.gemini', 'antigravity', 'custom_plan_v1.json'));
  const sidecarAlive = Boolean(lease && isPidAlive(lease.pid));
  const issues = [];
  const drift = [];
  if (!manifest) issues.push('context-viewer 缺失 plugin.json');
  if (appRunning && !sidecarAlive) issues.push('AGY-Context Sidecar 未运行');
  const mode = resolveDriftMode(opts.checkDrift);
  if (mode === true && plan && plan.uiPreferences) {
    const ui = plan.uiPreferences;
    if (ui.autoQuotaRefreshEnabled !== true) drift.push('AGY-Context.autoQuotaRefreshEnabled 未开启');
    if (ui.perTurnQuotaStatsEnabled !== true) drift.push('AGY-Context.perTurnQuotaStatsEnabled 未开启');
  }
  return { installed: true, ok: issues.length === 0, version: manifest?.version || '0.0.0', sidecarPid: lease?.pid || null, sidecarAlive, issues, drift };
}

function checkNekoDrift(opts = {}) {
  const mode = resolveDriftMode(opts.checkDrift);
  if (!isDirInstalled('gemini-neko-cockpit') || mode === false) {
    return { ok: true, drift: [] };
  }
  const prefs = readJson(path.join(PLUGINS_DIR, 'gemini-neko-cockpit', 'hud_prefs.json'));
  const drift = [];
  const co = opts.coInstalled || {};
  if (prefs) {
    const strict = mode === true;
    if ((strict || co.cv) && prefs.showStatsBar !== false) {
      drift.push('猫猫头 showStatsBar 被重置为 true（底部会重复）');
    }
    if (strict && prefs.enabled !== true) {
      drift.push('猫猫头挂件 enabled 被关闭');
    }
  }
  return { ok: drift.length === 0, drift };
}

function checkTavernInAgy() {
  const dir = path.join(PLUGINS_DIR, 'tavern-in-agy');
  if (!isDirInstalled('tavern-in-agy')) {
    return { installed: false, ok: true, version: '0.0.0', mcpOk: false, issues: [], drift: [] };
  }
  const manifest = readJson(path.join(dir, 'plugin.json'));
  const mcpOk = fs.existsSync(path.join(dir, 'dist', 'agy', 'mcp-server.js'));
  const issues = [];
  if (!manifest || !mcpOk) issues.push('tavern-in-agy 核心文件缺失');
  return { installed: true, ok: issues.length === 0, version: manifest?.version || '0.0.0', mcpOk, issues, drift: [] };
}

function discoverOtherPlugins(excludeIds = new Set()) {
  const dirNames = listPluginDirNames(excludeIds);
  const found = [];
  for (const dirName of dirNames) {
    const manifestPath = path.join(PLUGINS_DIR, dirName, 'plugin.json');
    const manifest = readJson(manifestPath);
    const id = (manifest && typeof manifest.name === 'string' && manifest.name.trim()) || dirName;
    if (excludeIds.has(id)) continue;
    const label = (manifest && (manifest.displayName || manifest.name)) || dirName;
    const version = (manifest && manifest.version) || '0.0.0';
    const repo = manifest ? (extractGithubRepo(manifest.repository) || extractGithubRepo(manifest.homepage)) : null;
    const issues = manifest ? [] : [`${dirName} 缺失或损坏 plugin.json`];
    found.push({ id, dir: dirName, label, version, repo, ok: issues.length === 0, issues });
  }
  return found.sort((a, b) => a.label.localeCompare(b.label));
}

module.exports = {
  PLUGINS_DIR,
  readJson,
  isPidAlive,
  isDirInstalled,
  listPluginDirNames,
  detectNewPluginDirs,
  saveKnownPluginDirs,
  getContextViewerLeaseCandidates,
  checkObsidianPrism,
  checkContextViewer,
  checkNekoDrift,
  checkTavernInAgy,
  discoverOtherPlugins
};
