import fs from 'node:fs';
import path from 'node:path';
import {runVerificationProcess} from './verification-process.mjs';
import { createQaDirectory } from './qa-directory.mjs';
import electron from 'electron';
const directory = createQaDirectory('runtime');
const env = { ...process.env };
for(const key of Object.keys(env))if(key.startsWith('FOX_VERIFY_'))delete env[key];
env.FOX_VERIFY_DIR=directory;
delete env.ELECTRON_RUN_AS_NODE;
delete env.FOX_DEV_URL;
delete env.FOX_VERIFY_MANUAL;
delete env.FOX_VERIFY_ORDER_RESTART;
const phases=[];
for(const [phase,phaseEnv] of [['runtime',env],['restart',{...env,FOX_VERIFY_ORDER_RESTART:'1'}]]){
  const result=await runVerificationProcess(electron,['--force-device-scale-factor=1','.'],{env:phaseEnv});
  phases.push({phase,...result});
  fs.writeFileSync(path.join(directory,'runtime-process-result.json'),JSON.stringify({passed:phases.length===2&&phases.every(p=>p.status===0&&!p.timedOut),phases},null,2));
  if(result.status!==0||result.timedOut){console.error(result);process.exitCode=1;break;}
}
console.log(`Isolated runtime verification files: ${directory}`);
