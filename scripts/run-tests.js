'use strict';
const { spawnSync } = require('child_process');
const path = require('path');
const fs = require('fs');

const root = path.join(__dirname, '..');
const listJs = (dir) =>
  fs
    .readdirSync(path.join(root, dir))
    .filter((f) => f.endsWith('.test.js'))
    .sort()
    .map((f) => path.join(dir, f));

const run = (files, env) => {
  const res = spawnSync(process.execPath, ['--test', ...files], {
    cwd: root,
    stdio: 'inherit',
    env: { ...process.env, ...env },
  });
  return res.status ?? 1;
};

const r1 = run(listJs('test'), {
  PAYMENT_MODE: 'live',
  CATALOG_FILE: '',
  COACHINGS_FILE: 'test/fixtures/coachings.json',
  MENUS_FILE: 'test/fixtures/menus.json',
});
if (r1 !== 0) process.exit(r1);

const liveEnv = { ...process.env, PAYMENT_MODE: 'live' };
delete liveEnv.CATALOG_FILE;
delete liveEnv.COACHINGS_FILE;
delete liveEnv.MENUS_FILE;

const r2 = spawnSync(process.execPath, ['--test', ...listJs('test/live')], {
  cwd: root,
  stdio: 'inherit',
  env: liveEnv,
});
process.exit(r2.status ?? 1);
