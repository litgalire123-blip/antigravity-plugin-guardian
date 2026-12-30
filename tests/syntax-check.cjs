'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const root = path.resolve(__dirname, '..');
const targetDir = path.join(root, 'sidecars', 'guardian-orb');
const files = fs.readdirSync(targetDir)
  .filter((f) => f.endsWith('.cjs'))
  .sort()
  .map((f) => path.join(targetDir, f));

for (const fp of files) {
  const res = spawnSync(process.execPath, ['--check', fp], { encoding: 'utf8' });
  if (res.status !== 0) {
    console.error(`Syntax check failed: ${fp}`);
    if (res.stderr) console.error(res.stderr);
    process.exit(res.status || 1);
  }
}

for (const rel of ['plugin.json', 'package.json', 'sidecars/guardian-orb/sidecar.json']) {
  const fp = path.join(root, rel);
  JSON.parse(fs.readFileSync(fp, 'utf8'));
}

console.log(`OK: verified ${files.length} .cjs modules and 3 JSON manifests.`);
