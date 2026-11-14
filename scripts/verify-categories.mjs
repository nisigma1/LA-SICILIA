import fs from 'node:fs';import path from 'node:path';import os from 'node:os';import {randomInt} from 'node:crypto';
import {spawnSync} from 'node:child_process';import {build} from 'esbuild';import electron from 'electron';import {runVerificationProcess} from './verification-process.mjs';
const out=path.resolve('outputs/product-completion/cat-02/native');fs.mkdirSync(out,{recursive:true});
const env={...process.env};for(const key of Object.keys(env))if(key.startsWith('FOX_VERIFY_')||key.startsWith('FOX_QA_'))delete env[key];delete env.ELECTRON_RUN_AS_NODE;delete env.FOX_DEV_URL;
Object.assign(env,{NODE_ENV:'test',FOX_VERIFY_CAT02:'1',FOX_QA_OWNER_SECRET:String(randomInt(10000000,99999999))});
const root=fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(),'fox-qa-cat02-'))),fixture=path.resolve('work/cat02-native-fixture.mjs');
await build({entryPoints:['tests/support/catalogNativeFixture.ts'],outfile:fixture,bundle:true,platform:'node',format:'esm',packages:'external'});
const prepared=spawnSync(electron,[fixture,root],{env:{...env,ELECTRON_RUN_AS_NODE:'1'},encoding:'utf8',windowsHide:true,timeout:120000});fs.writeFileSync(path.join(out,'fixture.log'),(String(prepared.stdout)+String(prepared.stderr)).replaceAll(env.FOX_QA_OWNER_SECRET,'[REDACTED]'));if(prepared.status!==0)throw Error('CAT02 native fixture failed');
const results=[];env.FOX_VERIFY_DIR=root;
for(const phase of ['first','restart']){const result=await runVerificationProcess(electron,['--force-device-scale-factor=1','.'],{env});results.push({phase,...result});fs.writeFileSync(path.join(out,'processes.json'),JSON.stringify({root,results},null,2));for(const name of ['cat02-first.json','cat02-restart.json','cat02-created.png','cat02-managed.png','cat02-menu.png','cat02-report.png'])if(fs.existsSync(path.join(root,name)))fs.copyFileSync(path.join(root,name),path.join(out,name));console.log(JSON.stringify({phase,...result}));if(result.status!==0||result.timedOut){process.exitCode=1;break;}}
