import fs from 'node:fs';import os from 'node:os';import path from 'node:path';import assert from 'node:assert/strict';
import {build} from 'esbuild';import electron from 'electron';import {runVerificationProcess} from './verification-process.mjs';
const directory=fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(),'fox-qa-dynamic8-')));
await build({entryPoints:['electron/main/dynamic-fixture.ts'],outfile:'work/dynamic-fixture.cjs',bundle:true,platform:'node',format:'cjs',external:['better-sqlite3']});
const env={...process.env};for(const key of Object.keys(env))if(key.startsWith('FOX_VERIFY_')||['FOX_DEV_URL','ELECTRON_RUN_AS_NODE','NODE_ENV','VITEST'].includes(key))delete env[key];
const seed=await runVerificationProcess(electron,['work/dynamic-fixture.cjs',directory],{env:{...env,ELECTRON_RUN_AS_NODE:'1',NODE_ENV:'test'},timeoutMs:30000});assert.equal(seed.status,0,JSON.stringify(seed));
const results=[];for(const phase of ['first','restart']){const result=await runVerificationProcess(electron,['.'],{env:{...env,FOX_VERIFY_DIR:directory,FOX_VERIFY_DYNAMIC:phase},timeoutMs:60000});results.push({phase,...result});assert.equal(result.status,0,JSON.stringify(result));}
const evidence={directory,results,first:JSON.parse(fs.readFileSync(path.join(directory,'dynamic-result.json'))),restart:JSON.parse(fs.readFileSync(path.join(directory,'dynamic-restart-result.json')))};fs.writeFileSync('outputs/universal-u3b/dynamic-runtime-result.json',JSON.stringify(evidence,null,2));console.log('Dynamic Electron evidence: '+directory);
