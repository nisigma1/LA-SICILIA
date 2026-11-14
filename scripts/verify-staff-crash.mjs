import fs from 'node:fs';import path from 'node:path';import os from 'node:os';import crypto from 'node:crypto';import assert from 'node:assert/strict';import {spawn,spawnSync} from 'node:child_process';import {build} from 'esbuild';import electron from 'electron';import {runVerificationProcess} from './verification-process.mjs';
const out='outputs/universal-u4b2',env={...process.env,NODE_ENV:'test',ELECTRON_RUN_AS_NODE:'1'};for(const k of Object.keys(env))if(k.startsWith('FOX_VERIFY_'))delete env[k];
await build({entryPoints:['tests/support/staffFixture.ts'],outfile:'work/staff-fixture.cjs',bundle:true,platform:'node',format:'cjs',external:['better-sqlite3']});
await build({entryPoints:['tests/support/staffCrash.ts'],outfile:'work/staff-crash.cjs',bundle:true,platform:'node',format:'cjs',external:['better-sqlite3']});const results=[];
for(const phase of ['reservation','precommit','postcommit']){
 const root=fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(),'fox-qa-staff-crash-'))),secret=()=>crypto.randomInt(10000000,99999999).toString(),local={...env,FOX_QA_OWNER_SECRET:secret(),FOX_QA_WAITER_SECRET:secret()};
 assert.equal((await runVerificationProcess(electron,['work/staff-fixture.cjs',root],{env:local,timeoutMs:30000})).status,0);
 const child=spawn(electron,['work/staff-crash.cjs',root,phase,'crash'],{env:local,windowsHide:true,stdio:['ignore','pipe','pipe']});let stderr='';child.stderr.on('data',b=>stderr+=b);
 try{await new Promise((resolve,reject)=>{let text='';const timer=setTimeout(()=>reject(Error('Staff owned crash barrier timeout')),30000);child.stdout.on('data',b=>{text+=b;if(text.includes('STAFF_CRASH_READY')){clearTimeout(timer);resolve();}});child.once('exit',code=>{clearTimeout(timer);reject(Error('Early staff crash exit '+code+' '+stderr));});});}
 finally{if(child.exitCode===null){const killed=spawnSync('taskkill',['/PID',String(child.pid),'/T','/F'],{windowsHide:true,encoding:'utf8'});assert.equal(killed.status,0);if(child.exitCode===null)await new Promise(r=>child.once('exit',r));}}
 const recovered=await runVerificationProcess(electron,['work/staff-crash.cjs',root,phase,'recover'],{env:local,timeoutMs:30000});assert.equal(recovered.status,0);results.push({phase,passed:true,ownedProcessKilled:true,recovery:recovered});fs.writeFileSync(path.join(out,'staff-crash.json'),JSON.stringify(results,null,2));
}
console.log('Staff KDF reservation and pre/post CASH commit killed-process recovery PASS');
