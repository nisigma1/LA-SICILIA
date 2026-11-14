import fs from 'node:fs';import os from 'node:os';import path from 'node:path';import crypto from 'node:crypto';import {spawnSync,spawn} from 'node:child_process';import {build} from 'esbuild';import electron from 'electron';import {runVerificationProcess} from './verification-process.mjs';
// A caller may isolate evidence from historical tracked reports. This changes
// report custody only; every scenario/assertion and deadline below is unchanged.
const output=path.resolve(process.env.FOX_BR_OUTPUT??'outputs/universal-u5b/remediation/evidence/native');
if(process.env.FOX_BR_OUTPUT){const base=fs.realpathSync.native(os.tmpdir());if(path.dirname(output)!==base||!/^fox-qa-u5d-native-evidence-[a-f0-9-]{36}$/.test(path.basename(output))||fs.existsSync(output))throw Error('FOX_RESTART_EVIDENCE_PATH');fs.mkdirSync(output);}else fs.mkdirSync(output,{recursive:true});
await build({entryPoints:['tests/support/governanceNativeFixture.ts'],outfile:'work/u5br-native-fixture.mjs',bundle:true,platform:'node',format:'esm',packages:'external'});
await build({entryPoints:['electron/main/verify-staff-ui.ts'],outfile:'work/u5br-native-driver.cjs',bundle:true,platform:'node',format:'cjs',external:['electron']});
await build({entryPoints:['electron/main/permissions.ts'],outfile:'work/u5br-native-policy.cjs',bundle:true,platform:'node',format:'cjs'});
await build({entryPoints:['electron/security/staffCredential.ts'],outfile:'work/u5br-native-credential.cjs',bundle:true,platform:'node',format:'cjs'});
const {validQaPin}=await import(new URL('../work/u5br-native-credential.cjs',import.meta.url));const pin=()=>{while(true){const p=String(crypto.randomInt(10000000,99999999));if(validQaPin(p))return p;}};
const appDir=path.resolve('work/u5br-native-app');fs.mkdirSync(appDir,{recursive:true});fs.copyFileSync('tests/support/nativeStaffRestart.cjs',path.join(appDir,'probe.cjs'));fs.writeFileSync(path.join(appDir,'package.json'),JSON.stringify({name:'fox-native-restart-qa',version:'0.7.2-rc.4',main:'probe.cjs'}));
const cases=['logged-out','valid-session','deactivated','downgraded','pending-switch','reload','location-mismatch','admin-audit','valid-session-load','logged-out-load'],results=[];
for(const cycle of cases){
 const env={...process.env};for(const key of Object.keys(env))if(key.startsWith('FOX_VERIFY_')||key.startsWith('FOX_QA_')||['ELECTRON_RUN_AS_NODE','FOX_DEV_URL'].includes(key))delete env[key];Object.assign(env,{NODE_ENV:'test',FOX_QA_OWNER_SECRET:pin(),FOX_QA_WAITER_SECRET:pin(),FOX_QA_ROTATED_SECRET:pin()});
 const redact=s=>[env.FOX_QA_OWNER_SECRET,env.FOX_QA_WAITER_SECRET,env.FOX_QA_ROTATED_SECRET].reduce((v,p)=>v.replaceAll(p,'[REDACTED]'),String(s));
 const root=fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(),'fox-qa-u5br-'+cycle+'-')));let load;
 if(cycle.endsWith('-load'))load=spawn(process.execPath,['-e','const {performance}=require("node:perf_hooks");setInterval(()=>{let end=performance.now()+20;while(performance.now()<end){}},100)'],{stdio:'ignore',windowsHide:true});
 try{
  const f=spawnSync(electron,['work/u5br-native-fixture.mjs',root],{env:{...env,ELECTRON_RUN_AS_NODE:'1'},encoding:'utf8',windowsHide:true});fs.writeFileSync(path.join(output,cycle+'-fixture.log'),redact(f.stdout)+redact(f.stderr));if(f.status!==0)throw Error('Restart fixture failed: '+cycle);
  Object.assign(env,{FOX_VERIFY_DIR:root,FOX_VERIFY_MANUAL:'1',FOX_BR_OUT:output,FOX_BR_CYCLE:cycle,FOX_BR_MAIN:path.resolve('dist-electron/main.cjs'),FOX_BR_POLICY:path.resolve('work/u5br-native-policy.cjs'),FOX_BR_DRIVER:path.resolve('work/u5br-native-driver.cjs')});
  for(const stage of ['before','after']){const result=await runVerificationProcess(electron,[appDir],{env:{...env,FOX_BR_STAGE:stage}});results.push({cycle,stage,root,moderateCpuLoad:cycle.endsWith('-load'),...result});fs.writeFileSync(path.join(output,'processes.json'),JSON.stringify(results,null,2));console.log(JSON.stringify({cycle,stage,status:result.status,timedOut:result.timedOut}));if(result.status!==0||result.timedOut)throw Error('Restart phase failed: '+cycle+'/'+stage);}
 }finally{load?.kill();}
}
console.log('10 isolated real Electron restart cycles PASS (20 application processes)');
