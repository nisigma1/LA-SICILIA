import {it,expect} from 'vitest';import {buildSync} from 'esbuild';
import {spawnSync} from 'node:child_process';import fs from 'node:fs';import path from 'node:path';import os from 'node:os';import {randomUUID} from 'node:crypto';
import {dynamicFixture} from './support/dynamic';
import {provisionQaStaffStore,openQaStaff} from '../electron/security/staffSession';
import {openOperationalContext} from '../electron/main/localOperationalContext';
import {recoverQaGovernance,type UpgradePoint} from '../electron/security/governanceUpgrade';
import {inspectDatabase} from '../electron/database/health';

const points:UpgradePoint[]=['BACKED_UP','OPERATIONAL_BEFORE_COMMIT','OPERATIONAL_COMMITTED','SECURITY_BEFORE_COMMIT','SECURITY_COMMITTED','PREPARED','POINTER_COMMITTED','FINISHED'];
it.each(points)('owned process killed at %s preserves an unambiguous pair',async point=>{
 const f=dynamicFixture('Crash',1,'dynamic-v9'),id=randomUUID();let next:ReturnType<typeof openOperationalContext>|undefined,staff:ReturnType<typeof openQaStaff>|undefined;
 const worker=path.join(os.tmpdir(),'fox-governance-worker-'+randomUUID()+'.mjs');
 try{
  await provisionQaStaffStore(f.ctx,[{id,name:'Crash QA Owner',role:'OWNER',permissions:['staff.upgrade','tables.read'],pin:'58392617'}]);
  const before=f.db.prepare('SELECT * FROM inventory_balances').all();f.close();
  buildSync({entryPoints:['tests/support/governanceCrashWorker.ts'],outfile:worker,bundle:true,platform:'node',format:'esm',packages:'external'});
  // The worker is copied beside node_modules for native-module resolution.
  const localWorker=path.resolve('work','governance-crash-'+randomUUID()+'.mjs');fs.mkdirSync(path.dirname(localWorker),{recursive:true});fs.copyFileSync(worker,localWorker);
  let result:ReturnType<typeof spawnSync>;try{result=spawnSync(process.execPath,[localWorker,f.directory,id,point],{env:{...process.env,NODE_ENV:'test',ELECTRON_RUN_AS_NODE:'1'},encoding:'utf8',timeout:15000});}finally{fs.unlinkSync(localWorker);}
  expect(result.error).toBeUndefined();expect(result.status).not.toBe(0);expect(fs.readFileSync(path.join(f.directory,'qa-crash-point.txt'),'utf8')).toBe(point);
  const prepared=['PREPARED','POINTER_COMMITTED'].includes(point);
  if(prepared){expect(()=>openOperationalContext(f.directory,'0.7.2-rc.4')).toThrow('RECOVERY_REQUIRED');expect(await recoverQaGovernance(f.directory)).toBe(true);}
  else expect(await recoverQaGovernance(f.directory)).toBe(false);
  next=openOperationalContext(f.directory,'0.7.2-rc.4');const version=prepared||point==='FINISHED'?10:9;
  expect(next.profile).toBe('dynamic-v'+version);expect(inspectDatabase(next.database,true,next.profile)).toBe(version);expect(next.database.prepare('SELECT * FROM inventory_balances').all()).toEqual(before);
  staff=openQaStaff(next);expect(staff.list()).toEqual([{id,name:'Crash QA Owner'}]);
 }finally{staff?.close();next?.close();f.cleanup();if(fs.existsSync(worker))fs.unlinkSync(worker);}
},20000);
