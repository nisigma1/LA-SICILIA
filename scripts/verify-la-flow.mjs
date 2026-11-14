import fs from 'node:fs';
import path from 'node:path';
import { randomInt } from 'node:crypto';
import { spawn } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
import { build } from 'esbuild';
import electron from 'electron';
import { createQaDirectory } from './qa-directory.mjs';
import { runVerificationProcess } from './verification-process.mjs';

const root = createQaDirectory('la-flow');
const out = path.resolve('outputs/la-flow', path.basename(root));
const fixture = path.resolve('work', `fixture-${path.basename(root)}.mjs`);
fs.mkdirSync(out, { recursive: true });
const env = { ...process.env };
for (const key of Object.keys(env)) {
  if (key.startsWith('FOX_') || key === 'ELECTRON_RUN_AS_NODE' || key === 'NODE_OPTIONS') delete env[key];
}
Object.assign(env, {
  NODE_ENV: 'test', FOX_VERIFY_DIR: root, FOX_VERIFY_LA_FLOW: '1',
  FOX_QA_OWNER_SECRET: String(randomInt(10000000, 100000000)),
});
await build({
  entryPoints: ['tests/support/laFlowFixture.ts'], outfile: fixture, bundle: true,
  platform: 'node', format: 'esm', packages: 'external',
});
try {
  const prepared = await runVerificationProcess(electron, [fixture, root], {
    env: { ...env, ELECTRON_RUN_AS_NODE: '1' },
  });
  if (prepared.status !== 0 || prepared.timedOut) throw Error('Synthetic LA profile preparation failed');
  if (process.argv.includes('--show')) {
    const ready = path.join(root, 'presentation-ready.json');
    const child = spawn(electron, ['.'], {
      env: { ...env, FOX_VERIFY_LA_PRESENTATION: '1', FOX_VERIFY_MANUAL: '1' },
      detached: true, stdio: 'ignore', windowsHide: false,
    });
    let failure;
    child.once('error', error => { failure = error; });
    child.unref();
    for (let attempt = 0; !fs.existsSync(ready); attempt++) {
      if (failure || child.exitCode !== null || attempt >= 100) {
        throw failure ?? Error('LA SICILIA presentation did not open');
      }
      await delay(200);
    }
    if (JSON.parse(fs.readFileSync(ready, 'utf8')).pid !== child.pid) throw Error('Unexpected presentation process');
    console.log(`LA SICILIA ready: PID ${child.pid}`);
    process.exitCode = 0;
  } else {
  for (const phase of ['first', 'restart']) {
    const result = await runVerificationProcess(electron, ['--force-device-scale-factor=1', '.'], { env });
    const name = `la-flow-${phase}.json`;
    const evidence = path.join(root, name);
    if (result.status !== 0 || result.timedOut || !fs.existsSync(evidence)) throw Error(`LA flow ${phase} failed`);
    fs.copyFileSync(evidence, path.join(out, name));
    if (phase === 'first') {
      fs.copyFileSync(path.join(root, 'la-flow-tables-free.png'), path.join(out, 'la-flow-tables-free.png'));
      for (const page of ['tables', 'stock', 'reports']) {
        for (const size of ['', '-1600x900', '-1920x1080']) {
          const screenshot = `la-flow-${page}${size}.png`;
          fs.copyFileSync(path.join(root, screenshot), path.join(out, screenshot));
        }
      }
    }
    console.log(`PASS: LA flow ${phase}`);
  }
  console.log(`Evidence: ${out}`);
  }
} finally {
  fs.rmSync(fixture, { force: true });
}
