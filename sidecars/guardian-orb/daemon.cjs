'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { discoverActivePort, listEligiblePages, connectCdp } = require('./cdp.cjs');
const { DATA_DIR, REPORT_FILE, runGuardianCheck, getPluginSnapshot, syncRemovedPluginDirs, acknowledgeNewPlugins } = require('./checker.cjs');
const { BINDING_NAME, buildOrbInjectSource } = require('./orb-script.cjs');

const PID_FILE = path.join(DATA_DIR, 'orb-daemon.pid');
const STATE_FILE = path.join(DATA_DIR, 'orb-state.json');

function readJson(fp, fallback = null) {
  try { return JSON.parse(fs.readFileSync(fp, 'utf8')); } catch { return fallback; }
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

function acquireLock(replace) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const prev = readJson(PID_FILE);
  if (prev && prev.pid && prev.pid !== process.pid && isPidAlive(prev.pid)) {
    if (!replace) return false;
    try { process.kill(prev.pid); } catch {}
  }
  writeJsonAtomic(PID_FILE, { pid: process.pid, startedAt: new Date().toISOString() });
  return true;
}

function releaseLock() {
  const cur = readJson(PID_FILE);
  if (cur && cur.pid === process.pid) {
    try { fs.unlinkSync(PID_FILE); } catch {}
  }
}

function loadSavedPos() {
  const st = readJson(STATE_FILE);
  if (st && st.pos && Number.isFinite(st.pos.x) && Number.isFinite(st.pos.y)) {
    return { x: Math.round(st.pos.x), y: Math.round(st.pos.y) };
  }
  return null;
}

function savePos(pos) {
  const clean = pos && Number.isFinite(Number(pos.x)) && Number.isFinite(Number(pos.y))
    ? { x: Math.round(Number(pos.x)), y: Math.round(Number(pos.y)) }
    : null;
  writeJsonAtomic(STATE_FILE, { pos: clean, updatedAt: new Date().toISOString() });
  return clean;
}

function isSafeGithubUrl(rawUrl) {
  const url = String(rawUrl || '').trim();
  return /^https:\/\/github\.com\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+(\/[^\s"'<>`$|;&]*)?$/.test(url);
}

function getOpenUrlCommand(url, platform = process.platform) {
  if (platform === 'win32') {
    return { cmd: 'cmd.exe', args: ['/c', 'start', '', url], options: { detached: true, stdio: 'ignore', windowsHide: true } };
  }
  if (platform === 'darwin') {
    return { cmd: 'open', args: [url], options: { detached: true, stdio: 'ignore' } };
  }
  return { cmd: 'xdg-open', args: [url], options: { detached: true, stdio: 'ignore' } };
}

function openSafeGithubUrl(rawUrl) {
  const url = String(rawUrl || '').trim();
  if (!isSafeGithubUrl(url)) {
    throw new Error('仅允许打开 GitHub 发布页链接');
  }
  const spec = getOpenUrlCommand(url);
  const child = spawn(spec.cmd, spec.args, spec.options);
  child.on('error', () => {});
  child.unref();
}

const sessions = new Map();
let latestReport = readJson(REPORT_FILE);
let checkInFlight = null;

function runCheckShared(opts = {}) {
  if (checkInFlight) return checkInFlight;
  checkInFlight = runGuardianCheck(opts)
    .then((rep) => { latestReport = rep; return rep; })
    .finally(() => { checkInFlight = null; });
  return checkInFlight;
}

function broadcastReport(report, showBanner = false) {
  const expr = `window.__AG_GUARDIAN_ORB__ && window.__AG_GUARDIAN_ORB__.applyReport(${JSON.stringify(report)}, ${Boolean(showBanner)})`;
  for (const s of sessions.values()) {
    s.client.send('Runtime.evaluate', { expression: expr }).catch(() => {});
  }
}

async function handleBinding(client, rawPayload) {
  let msg;
  try { msg = JSON.parse(String(rawPayload || '')); } catch { return; }
  const id = String(msg && msg.id || '');
  const reply = (ok, data, err) => {
    if (!id) return;
    const expr = `window.__AG_GUARDIAN_ORB__ && window.__AG_GUARDIAN_ORB__.resolveRpc(${JSON.stringify(id)}, ${Boolean(ok)}, ${JSON.stringify(data || null)}, ${JSON.stringify(err || '')})`;
    client.send('Runtime.evaluate', { expression: expr }).catch(() => {});
  };
  try {
    if (msg.action === 'recheck') {
      const report = await runCheckShared({ forceUpdates: Boolean(msg.forceUpdates), source: 'click' });
      broadcastReport(report, false);
      reply(true, { report });
    } else if (msg.action === 'getState') {
      reply(true, { pos: loadSavedPos(), report: latestReport });
    } else if (msg.action === 'savePos') {
      const pos = savePos(msg.pos);
      reply(true, { pos });
    } else if (msg.action === 'ackNew') {
      const updated = acknowledgeNewPlugins(latestReport);
      if (updated) {
        latestReport = updated;
        broadcastReport(updated, false);
      }
      reply(true, { report: latestReport });
    } else if (msg.action === 'openUrl') {
      openSafeGithubUrl(msg.url);
      reply(true, { opened: true });
    } else {
      reply(false, null, '未知操作');
    }
  } catch (err) {
    reply(false, null, err && err.message ? err.message : String(err));
  }
}

async function attachTarget(target) {
  if (sessions.has(target.id)) return;
  const client = await connectCdp(target.webSocketDebuggerUrl);
  sessions.set(target.id, { id: target.id, client });
  client.on('close', () => {
    sessions.delete(target.id);
    if (sessions.size === 0) scheduleScan(1500);
  });
  await client.send('Runtime.enable');
  await client.send('Runtime.addBinding', { name: BINDING_NAME });
  client.on('Runtime.bindingCalled', (params) => {
    if (params && params.name === BINDING_NAME) handleBinding(client, params.payload);
  });
  const source = buildOrbInjectSource({ pos: loadSavedPos(), report: latestReport });
  await client.send('Page.addScriptToEvaluateOnNewDocument', { source }).catch(() => {});
  await client.send('Runtime.evaluate', { expression: source });
}

let scanning = false;
let scanTimer = null;
let scanDelay = 1500;

function scheduleScan(delayMs) {
  if (scanTimer) return;
  scanTimer = setTimeout(() => { scanTimer = null; scanAndAttach(); }, delayMs);
}

async function scanAndAttach() {
  if (scanning || sessions.size > 0) return;
  scanning = true;
  try {
    const port = discoverActivePort();
    if (!port) return;
    const pages = await listEligiblePages(port);
    for (const p of pages) {
      if (!sessions.has(p.id)) {
        try { await attachTarget(p); } catch {}
      }
    }
  } catch {} finally {
    scanning = false;
    if (sessions.size > 0) {
      scanDelay = 1500; // Event-driven: stop polling while attached (0 idle CPU)
    } else {
      scheduleScan(scanDelay);
      scanDelay = Math.min(scanDelay * 2, 15000);
    }
  }
}

let pluginWatcher = null;
let watchDebounce = null;
let watchedDirs = new Set();

function startPluginWatcher() {
  const snap = getPluginSnapshot();
  watchedDirs = new Set(snap.dirs);
  if (!snap.watchEnabled || !fs.existsSync(snap.pluginsDir)) return;
  try {
    // Non-recursive OS-level watcher: 0 idle CPU, ignores noisy log writes inside plugin subfolders
    pluginWatcher = fs.watch(snap.pluginsDir, { recursive: false, persistent: false }, () => {
      if (watchDebounce) clearTimeout(watchDebounce);
      watchDebounce = setTimeout(async () => {
        watchDebounce = null;
        try {
          const next = getPluginSnapshot();
          const nextSet = new Set(next.dirs);
          const added = next.dirs.filter((d) => !watchedDirs.has(d));
          const removed = Array.from(watchedDirs).filter((d) => !nextSet.has(d));
          if (added.length === 0 && removed.length === 0) return;
          watchedDirs = nextSet;
          if (removed.length > 0) syncRemovedPluginDirs(next.dirs);
          if (added.length > 0) {
            const report = await runCheckShared({ forceUpdates: false, source: 'new-plugin' });
            broadcastReport(report, true);
          } else {
            const report = await runCheckShared({ forceUpdates: false, source: 'plugin-removed' });
            broadcastReport(report, false);
          }
        } catch {}
      }, 1800);
    });
    pluginWatcher.on('error', () => {
      try { pluginWatcher.close(); } catch {}
      pluginWatcher = null;
    });
  } catch {
    pluginWatcher = null;
  }
}

function stopPluginWatcher() {
  if (watchDebounce) { clearTimeout(watchDebounce); watchDebounce = null; }
  if (pluginWatcher) { try { pluginWatcher.close(); } catch {} pluginWatcher = null; }
}

function main() {
  const args = process.argv.slice(2);
  if (!acquireLock(args.includes('--replace'))) process.exit(0);
  const cleanup = () => {
    stopPluginWatcher();
    for (const s of sessions.values()) s.client.close();
    sessions.clear();
    releaseLock();
    process.exit(0);
  };
  process.on('SIGINT', cleanup);
  process.on('SIGTERM', cleanup);
  process.on('exit', () => { stopPluginWatcher(); releaseLock(); });

  scanAndAttach();
  startPluginWatcher();
  const startupDelay = args.includes('--immediate') ? 1500 : 10000;
  setTimeout(async () => {
    try {
      const report = await runCheckShared({ forceUpdates: false, source: 'startup' });
      broadcastReport(report, true);
    } catch {}
  }, startupDelay);
}

if (require.main === module) {
  main();
}

module.exports = { isSafeGithubUrl, getOpenUrlCommand, openSafeGithubUrl };
