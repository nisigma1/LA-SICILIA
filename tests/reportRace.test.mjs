import { beforeAll, describe, expect, it } from 'vitest';
import { buildSync } from 'esbuild';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import electron from 'electron';
import { createQaDirectory } from '../scripts/qa-directory.mjs';

let results;
beforeAll(() => {
  const directory = createQaDirectory('report-race');
  buildSync({ entryPoints: ['tests/fixtures/report-race-renderer.jsx'],
    outfile: path.join(directory, 'renderer.js'), bundle: true, platform: 'browser', format: 'iife' });
  buildSync({ entryPoints: ['tests/fixtures/report-race-main.mjs'],
    outfile: path.join(directory, 'main.cjs'), bundle: true, platform: 'node', format: 'cjs',
    external: ['electron', 'better-sqlite3'],
    // Electron's browser process does not inherit NODE_PATH module resolution.
    // Only this owned test main resolves the existing project's native addon.
    banner: { js: `module.paths.unshift(${JSON.stringify(path.resolve('node_modules'))});` } });
  fs.copyFileSync('tests/fixtures/report-race-preload.cjs', path.join(directory, 'preload.cjs'));
  fs.writeFileSync(path.join(directory, 'index.html'),
    '<html><head><meta charset="UTF-8"></head><body><div id="root"></div><script src="renderer.js"></script></body></html>');
  const env = { ...process.env, NODE_PATH: path.resolve('node_modules') };
  delete env.ELECTRON_RUN_AS_NODE;
  for (const key of Object.keys(env)) if (key.startsWith('FOX_')) delete env[key];
  const run = spawnSync(electron, [path.join(directory, 'main.cjs'), directory],
    { env, windowsHide: true, encoding: 'utf8', timeout: 35000 });
  expect(run.status, run.error?.message ?? run.stderr).toBe(0);
  results = JSON.parse(fs.readFileSync(path.join(directory, 'results.json'), 'utf8'));
  fs.mkdirSync('outputs/post-audit-remediation', { recursive: true });
  fs.writeFileSync('outputs/post-audit-remediation/report-race-latest.json',
    JSON.stringify({ directory, results }, null, 2));
}, 40000);

describe('Reports request/period regression in isolated Electron', () => {
  for (const [name, description] of [
    ['ALL_TODAY', 'retains TODAY when the old ALL expense refresh resolves last'],
    ['TODAY_CUSTOM', 'retains CUSTOM when an old TODAY refresh resolves last'],
    ['TAB_CONTEXT', 'keeps valid shared-period data through a pending tab change'],
    ['UNMOUNT', 'cannot publish an old refresh into a remounted Reports view'],
    ['EXPENSE_ONCE', 'persists one expense even with duplicate submit and refresh'],
    ['CASH_FEEDBACK', 'preserves cash-close confirmation during same-period report refresh'],
  ]) it(description, () => {
    const result = results.find(row => row.name === name);
    expect(result?.passed, result?.error).toBe(true);
    expect(result.expenseWrites).toBe(name === 'CASH_FEEDBACK' ? 0 : 1);
    if (name === 'CASH_FEEDBACK') expect(result.cashCloses).toBe(1);
  });
});
