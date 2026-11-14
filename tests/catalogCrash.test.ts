import {it,expect} from 'vitest';import {buildSync} from 'esbuild';import {spawnSync} from 'node:child_process';
import fs from 'node:fs';import path from 'node:path';import {randomUUID} from 'node:crypto';
import {governanceFixture} from './support/governance';import {recoverQaCatalog} from '../electron/database/catalogUpgrade';
import {snapshot} from './support/reliability';import {inspectDatabase} from '../electron/database/health';
it.each(['BEFORE_COMMIT','POINTER_COMMITTED'])('owned native process termination at %s recovers without blank DB or lost financial rows',async point=>{
 const f=await governanceFixture(),worker=path.resolve('work','cat02-crash-'+randomUUID()+'.mjs');try{
  const before=snapshot(f.context.database);f.staff.close();f.context.close();
  buildSync({entryPoints:['tests/support/catalogCrashWorker.ts'],outfile:worker,bundle:true,platform:'node',format:'esm',packages:'external'});
  const result=spawnSync(process.execPath,[worker,f.f.directory,f.owner,point],{env:{...process.env,NODE_ENV:'test',ELECTRON_RUN_AS_NODE:'1'},encoding:'utf8',timeout:15000,windowsHide:true});
  expect(result.error).toBeUndefined();expect(result.status).not.toBe(0);expect(fs.readFileSync(path.join(f.f.directory,'cat02-crash-point.txt'),'utf8')).toBe(point);
  expect(await recoverQaCatalog(f.f.directory)).toBe(point==='POINTER_COMMITTED');f.reopen();const version=point==='POINTER_COMMITTED'?11:10;expect(inspectDatabase(f.context.database,true,f.context.profile)).toBe(version);
  const after=snapshot(f.context.database);for(const t of Object.keys(before).filter(t=>!['categories','schema_migrations'].includes(t)))expect(after[t]).toEqual(before[t]);
 }finally{f.cleanup();if(fs.existsSync(worker))fs.unlinkSync(worker);}
},20000);
