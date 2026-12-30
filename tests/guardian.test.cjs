'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const cdp = require('../sidecars/guardian-orb/cdp.cjs');
const daemon = require('../sidecars/guardian-orb/daemon.cjs');
const updates = require('../sidecars/guardian-orb/updates.cjs');
const orbScript = require('../sidecars/guardian-orb/orb-script.cjs');

function mkTempDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function loadSandboxedChecker(pluginsDir, dataDir) {
  const prevPlugins = process.env.AG_GUARDIAN_PLUGINS_DIR;
  const prevData = process.env.AG_GUARDIAN_DATA_DIR;
  process.env.AG_GUARDIAN_PLUGINS_DIR = pluginsDir;
  process.env.AG_GUARDIAN_DATA_DIR = dataDir;
  for (const mod of ['../sidecars/guardian-orb/health.cjs', '../sidecars/guardian-orb/checker.cjs']) {
    delete require.cache[require.resolve(mod)];
  }
  const health = require('../sidecars/guardian-orb/health.cjs');
  const checker = require('../sidecars/guardian-orb/checker.cjs');
  const restore = () => {
    if (prevPlugins === undefined) delete process.env.AG_GUARDIAN_PLUGINS_DIR;
    else process.env.AG_GUARDIAN_PLUGINS_DIR = prevPlugins;
    if (prevData === undefined) delete process.env.AG_GUARDIAN_DATA_DIR;
    else process.env.AG_GUARDIAN_DATA_DIR = prevData;
  };
  return { health, checker, restore };
}

test('updates: compareSemver and extractGithubRepo handle standard formats', () => {
  assert.equal(updates.compareSemver('v1.3.0', '1.2.9') > 0, true);
  assert.equal(updates.compareSemver('1.2.0', 'v1.2.0'), 0);
  assert.equal(updates.compareSemver('1.0.0', '1.0.1') < 0, true);

  assert.equal(updates.extractGithubRepo('owner/repo'), 'owner/repo');
  assert.equal(updates.extractGithubRepo('https://github.com/owner/repo.git'), 'owner/repo');
  assert.equal(updates.extractGithubRepo({ url: 'git@github.com:owner/repo.git' }), 'owner/repo');
  assert.equal(updates.extractGithubRepo('https://example.com/not-github'), null);
});

test('updates: incremental cache reuses fresh entries without network calls', async () => {
  const tmp = mkTempDir('ag-upd-');
  try {
    const cacheFile = path.join(tmp, 'release-cache.json');
    fs.writeFileSync(cacheFile, JSON.stringify({
      checkedAtMs: Date.now(),
      byId: {
        'demo-plugin': { ok: true, latestTag: 'v2.0.0', url: 'https://github.com/demo/plugin/releases/tag/v2.0.0' }
      }
    }), 'utf8');
    const res = await updates.checkAllUpdatesCached(
      [{ id: 'demo-plugin', version: '1.0.0', repo: 'demo/plugin' }],
      cacheFile,
      { force: false }
    );
    assert.equal(res.cached, true);
    assert.equal(res.updates.length, 1);
    assert.equal(res.updates[0].latestTag, 'v2.0.0');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('cdp: cross-platform DevToolsActivePort candidates and target filter', () => {
  const win = cdp.getDevToolsPortCandidates('win32', { APPDATA: 'C:\\Users\\demo\\AppData\\Roaming' }, 'C:\\Users\\demo');
  assert.equal(win[0].includes('Antigravity'), true);

  const mac = cdp.getDevToolsPortCandidates('darwin', {}, '/Users/demo');
  assert.equal(mac[0].includes('Library'), true);

  const lin = cdp.getDevToolsPortCandidates('linux', { XDG_CONFIG_HOME: '/home/demo/.cfg' }, '/home/demo');
  assert.equal(lin.length, 2);

  assert.equal(cdp.discoverActivePort({ env: { AG_CDP_PORT: '9222' } }), 9222);

  const tmp = mkTempDir('ag-cdp-');
  try {
    const portFile = path.join(tmp, 'DevToolsActivePort');
    fs.writeFileSync(portFile, '9333\n/devtools/browser/abc\n', 'utf8');
    assert.equal(cdp.discoverActivePort({ env: {}, candidates: [portFile] }), 9333);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }

  assert.equal(cdp.isEligibleTarget({ type: 'page', webSocketDebuggerUrl: 'ws://127.0.0.1:9222/1', url: 'vscode-file://vscode-app/workbench.html', title: 'Antigravity' }), true);
  assert.equal(cdp.isEligibleTarget({ type: 'page', webSocketDebuggerUrl: 'ws://127.0.0.1:9222/2', url: 'devtools://devtools/bundled/inspector.html', title: 'DevTools' }), false);
  assert.equal(cdp.isEligibleTarget({ type: 'page', webSocketDebuggerUrl: 'ws://127.0.0.1:9222/3', url: 'agy-browser-stream://live', title: 'Stream' }), false);

  const frame = cdp.encodeWsFrame(0x1, Buffer.from('hi', 'utf8'));
  assert.equal(frame[0], 0x81);
  assert.equal(frame[1], 0x82);
  assert.equal(frame.length, 8);
});

test('daemon: URL allowlist blocks unsafe URLs and maps OS open commands', () => {
  assert.equal(daemon.isSafeGithubUrl('https://github.com/litgalire123-blip/antigravity-plugin-guardian/releases/tag/v1.3.0'), true);
  assert.equal(daemon.isSafeGithubUrl('http://github.com/a/b'), false);
  assert.equal(daemon.isSafeGithubUrl('https://evil.example/a/b'), false);
  assert.equal(daemon.isSafeGithubUrl('https://github.com/a/b?x=1&calc.exe'), false);
  assert.equal(daemon.isSafeGithubUrl('javascript:alert(1)'), false);

  assert.equal(daemon.getOpenUrlCommand('https://github.com/a/b', 'win32').cmd, 'cmd.exe');
  assert.equal(daemon.getOpenUrlCommand('https://github.com/a/b', 'darwin').cmd, 'open');
  assert.equal(daemon.getOpenUrlCommand('https://github.com/a/b', 'linux').cmd, 'xdg-open');
});

test('checker & health: zero-polling baseline, new-plugin discovery, ack, and smart auto drift', async () => {
  const root = mkTempDir('ag-guardian-e2e-');
  const pluginsDir = path.join(root, 'plugins');
  const dataDir = path.join(root, 'data');
  fs.mkdirSync(pluginsDir, { recursive: true });
  fs.mkdirSync(dataDir, { recursive: true });

  // Seed fresh release cache so CI runs completely offline and deterministically
  fs.writeFileSync(path.join(dataDir, 'release-cache.json'), JSON.stringify({
    checkedAtMs: Date.now(),
    byId: {
      'obsidian-prism': { ok: true, latestTag: 'v1.0.0', url: 'https://github.com/RMvdesi/obsidian-prism/releases/tag/v1.0.0' }
    }
  }));

  // Install a single obsidian-prism plugin with mascot ON (valid for solo users!)
  const prismDir = path.join(pluginsDir, 'obsidian-prism');
  fs.mkdirSync(prismDir, { recursive: true });
  fs.writeFileSync(path.join(prismDir, 'plugin.json'), JSON.stringify({ name: 'obsidian-prism', version: '1.0.0' }));
  fs.writeFileSync(path.join(prismDir, '.daemon.pid'), JSON.stringify({ pid: process.pid }));
  fs.writeFileSync(path.join(prismDir, 'config.json'), JSON.stringify({
    telemetryModule: 'on',
    mascot: 'on',
    composerPrismRim: true,
    homeLayout: 'on'
  }));

  const { checker, restore } = loadSandboxedChecker(pluginsDir, dataDir);
  try {
    // 1. Baseline check: solo obsidian-prism in default "auto" drift mode should NOT false-alarm!
    const rep1 = await checker.runGuardianCheck({ appRunning: true, forceUpdates: false, source: 'test-init' });
    assert.equal(rep1.hasNewPlugins, false);
    assert.equal(rep1.drifts.length, 0);
    assert.equal(rep1.healthy, true);

    // 2. Install a brand-new generic plugin -> should be flagged as NEW
    const alphaDir = path.join(pluginsDir, 'alpha-tool');
    fs.mkdirSync(alphaDir, { recursive: true });
    fs.writeFileSync(path.join(alphaDir, 'plugin.json'), JSON.stringify({
      name: 'alpha-tool',
      displayName: 'Alpha Tool',
      version: '0.5.0'
    }));
    const rep2 = await checker.runGuardianCheck({ appRunning: true, forceUpdates: false, source: 'test-new' });
    assert.equal(rep2.hasNewPlugins, true);
    assert.deepEqual(rep2.newPlugins.map((p) => p.dir), ['alpha-tool']);
    assert.equal(rep2.items.find((it) => it.dir === 'alpha-tool')?.isNew, true);

    // 3. Acknowledge new plugins -> clears NEW state
    const rep3 = checker.acknowledgeNewPlugins(rep2);
    assert.equal(rep3.hasNewPlugins, false);
    assert.equal(rep3.newPlugins.length, 0);

    // 4. Re-check after ack -> stays clean
    const rep4 = await checker.runGuardianCheck({ appRunning: true, forceUpdates: false, source: 'test-after-ack' });
    assert.equal(rep4.hasNewPlugins, false);

    // 5. Strict checkDrift: true DOES flag prism preferences
    fs.writeFileSync(path.join(dataDir, 'guardian-config.json'), JSON.stringify({ checkDrift: true }));
    const rep5 = await checker.runGuardianCheck({ appRunning: true, forceUpdates: false, source: 'test-strict' });
    assert.equal(rep5.drifts.length > 0, true);
    assert.equal(rep5.healthy, false);
  } finally {
    restore();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('orb-script: builds injectable Shadow DOM script cleanly', () => {
  const src = orbScript.buildOrbInjectSource({ pos: { x: 24, y: 400 }, report: null });
  assert.equal(typeof src, 'string');
  assert.equal(src.includes('agy-guardian-orb-host'), true);
  assert.equal(src.includes(orbScript.BINDING_NAME), true);
});
