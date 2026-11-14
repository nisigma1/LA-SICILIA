import fs from 'node:fs';import os from 'node:os';import path from 'node:path';import assert from 'node:assert/strict';
import {build} from 'esbuild';import electron from 'electron';import {runVerificationProcess} from './verification-process.mjs';
const directory=fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(),'fox-qa-floor-builder-'))),output=path.resolve('outputs/universal-u3c');fs.mkdirSync(output,{recursive:true});
await build({entryPoints:['electron/main/floor-builder-fixture.ts'],outfile:'work/floor-builder-fixture.cjs',bundle:true,platform:'node',format:'cjs',external:['better-sqlite3']});
const env={...process.env};for(const key of Object.keys(env))if(key.startsWith('FOX_VERIFY_')||['FOX_DEV_URL','ELECTRON_RUN_AS_NODE','NODE_ENV','VITEST'].includes(key))delete env[key];
const setup=await runVerificationProcess(electron,['work/floor-builder-fixture.cjs',directory],{env:{...env,ELECTRON_RUN_AS_NODE:'1',NODE_ENV:'test'},timeoutMs:30000});assert.equal(setup.status,0,JSON.stringify(setup));
const runs=[];for(const phase of ['first','restart','performance']){const r=await runVerificationProcess(electron,['.'],{env:{...env,NODE_ENV:'test',FOX_VERIFY_DIR:directory,FOX_VERIFY_FLOOR_BUILDER:'1',FOX_VERIFY_FLOOR_PHASE:phase},timeoutMs:180000});runs.push({phase,...r});fs.writeFileSync(path.join(output,'electron-processes.json'),JSON.stringify({directory,runs},null,2));assert.equal(r.status,0,JSON.stringify(r));}
console.log('Floor Builder real Electron evidence: '+directory);
