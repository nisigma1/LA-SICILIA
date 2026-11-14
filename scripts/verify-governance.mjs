import fs from 'node:fs';import path from 'node:path';import os from 'node:os';import {randomInt} from 'node:crypto';
import {spawnSync} from 'node:child_process';import {build} from 'esbuild';import electron from 'electron';
import {runVerificationProcess} from './verification-process.mjs';
const out=path.resolve('outputs/universal-u4b3/implementation/native');fs.mkdirSync(out,{recursive:true});
const env={...process.env};for(const key of Object.keys(env))if(key.startsWith('FOX_VERIFY_'))delete env[key];
delete env.ELECTRON_RUN_AS_NODE;delete env.FOX_DEV_URL;
Object.assign(env,{NODE_ENV:'test',FOX_VERIFY_GOVERNANCE:'1',FOX_QA_OWNER_SECRET:String(randomInt(10000000,99999999)),FOX_QA_WAITER_SECRET:String(randomInt(10000000,99999999)),FOX_QA_ROTATED_SECRET:String(randomInt(10000000,99999999))});
const redact=text=>[env.FOX_QA_OWNER_SECRET,env.FOX_QA_WAITER_SECRET,env.FOX_QA_ROTATED_SECRET].reduce((s,p)=>s.replaceAll(p,'[REDACTED]'),text);
const fixture=path.resolve('work/governance-native-fixture.mjs');fs.mkdirSync(path.dirname(fixture),{recursive:true});
await build({entryPoints:['tests/support/governanceNativeFixture.ts'],outfile:fixture,bundle:true,platform:'node',format:'esm',packages:'external'});
const roots=[];for(const name of ['foreign','primary']){
 const root=fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(),'fox-qa-governance-'+name+'-')));roots.push(root);
 const result=spawnSync(electron,[fixture,root],{env:{...env,ELECTRON_RUN_AS_NODE:'1'},encoding:'utf8',windowsHide:true});
 fs.writeFileSync(path.join(out,'fixture-'+name+'.log'),redact(String(result.stdout)+String(result.stderr)));
 if(result.status!==0)throw Error('Governance synthetic fixture failed');
}
env.FOX_QA_FOREIGN_BACKUP=path.join(roots[0],'initial-schema10.sqlite');env.FOX_VERIFY_DIR=roots[1];
const results=[];for(const phase of ['first','restart']){
 const result=await runVerificationProcess(electron,['--force-device-scale-factor=1','.'],{env});
 results.push({phase,...JSON.parse(redact(JSON.stringify(result)))});fs.writeFileSync(path.join(out,'processes.json'),JSON.stringify({roots,results},null,2));
 for(const name of ['governance-first.json','governance-restart.json','governance-management.png'])if(fs.existsSync(path.join(roots[1],name)))fs.copyFileSync(path.join(roots[1],name),path.join(out,name));
 console.log(JSON.stringify({phase,status:result.status,timedOut:result.timedOut}));if(result.status!==0||result.timedOut){process.exitCode=1;break;}
}
if(results.length===2&&results.every(r=>r.status===0&&!r.timedOut)){
 const observer=path.resolve('work/governance-restored-state.mjs');await build({entryPoints:['tests/support/governanceRestoredState.ts'],outfile:observer,bundle:true,platform:'node',format:'esm',packages:'external'});
 const checked=spawnSync(electron,[observer,roots[1]],{env:{...env,ELECTRON_RUN_AS_NODE:'1'},encoding:'utf8',windowsHide:true});
 fs.writeFileSync(path.join(out,'restored-authority.log'),redact(String(checked.stdout)+String(checked.stderr)));if(checked.status!==0)throw Error('Restored authority verification failed');
}
// Device-local synthetic credential stores intentionally remain outside reports.
// Cleanup is separate; no customer path is ever passed to this runner.
