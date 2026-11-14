import {it,expect} from 'vitest';import Database from 'better-sqlite3';import fs from 'node:fs';import path from 'node:path';import {randomUUID} from 'node:crypto';
import {dynamicFixture} from './support/dynamic';import {governanceFixture} from './support/governance';
import {openQaStaff,provisionQaStaffStore} from '../electron/security/staffSession';
import {upgradeQaGovernance,recoverQaGovernance} from '../electron/security/governanceUpgrade';
import {openOperationalContext} from '../electron/main/localOperationalContext';
import {openDatabase} from '../electron/database/connection';import {inspectDatabase} from '../electron/database/health';

async function source(){const f=dynamicFixture('Boundary',1,'dynamic-v9'),id=randomUUID();try{await provisionQaStaffStore(f.ctx,[{id,name:'Boundary Owner',role:'OWNER',permissions:['staff.upgrade'],pin:'58392617'}]);const staff=openQaStaff(f.ctx);expect(await staff.login({staffId:id,pin:'58392617'})).toEqual({ok:true});return {f,staff};}catch(error){f.cleanup();throw error;}}

it('schema10 startup cannot create a blank DB or silently upgrade schema9',async()=>{
 const t=await source();try{
  expect(()=>openDatabase(path.join(t.f.directory,'missing.sqlite'),undefined,{initialization:'empty',profile:'dynamic-v10'})).toThrow('EXPLICIT_UPGRADE_REQUIRED');expect(fs.existsSync(path.join(t.f.directory,'missing.sqlite'))).toBe(false);
  expect(()=>openDatabase(path.join(t.f.ctx.directory,'fox.sqlite'),undefined,{initialization:'empty',profile:'dynamic-v10'})).toThrow('SCHEMA_VERSION');expect(inspectDatabase(t.f.db,true,'dynamic-v9')).toBe(9);
 }finally{t.staff.close();t.f.cleanup();}
},10000);
it.each(['journal','target'])('prepared recovery rejects tampered %s without fallback/recreation',async tamper=>{
 const t=await source();let next:ReturnType<typeof openOperationalContext>|undefined;try{
  const before=t.f.db.prepare('SELECT * FROM inventory_balances').all();
  await expect(upgradeQaGovernance(t.f.ctx,t.staff,p=>{if(p==='PREPARED')throw Error('QA interruption');})).rejects.toThrow('QA interruption');t.staff.close();t.f.close();
  if(tamper==='journal'){const file=path.join(t.f.directory,'fox-governance-upgrade.json'),value=JSON.parse(fs.readFileSync(file,'utf8'));value.mac='0'.repeat(64);fs.writeFileSync(file,JSON.stringify(value));}
  else {const id=JSON.parse(fs.readFileSync(path.join(t.f.directory,'fox-location-binding.json'),'utf8')).identity.databaseId as string;const db=new Database(path.join(t.f.directory,'governance-v2','locations',id,'fox.sqlite'));try{db.prepare("UPDATE products SET name='Tampered QA' WHERE id='p'").run();}finally{db.close();}}
  await expect(recoverQaGovernance(t.f.directory)).rejects.toThrow(tamper==='journal'?'RECOVERY_INVALID':'RECOVERY_HASH');expect(()=>openOperationalContext(t.f.directory,'0.7.2-rc.4')).toThrow('RECOVERY_REQUIRED');
  const original=new Database(path.join(t.f.ctx.directory,'fox.sqlite'),{readonly:true,fileMustExist:true});try{expect(inspectDatabase(original,true,'dynamic-v9')).toBe(9);expect(original.prepare('SELECT * FROM inventory_balances').all()).toEqual(before);}finally{original.close();}
 }finally{next?.close();t.staff.close();t.f.cleanup();}
},12000);
it('a junction cannot redirect the generation into another café',async()=>{
 const t=await source(),b=dynamicFixture('Other');try{
  const before=b.db.prepare('SELECT * FROM products').all();fs.symlinkSync(b.directory,path.join(t.f.directory,'governance-v2'),'junction');
  await expect(upgradeQaGovernance(t.f.ctx,t.staff)).rejects.toThrow('PATH');expect(b.db.prepare('SELECT * FROM products').all()).toEqual(before);expect(inspectDatabase(t.f.db,true,'dynamic-v9')).toBe(9);
 }finally{t.staff.close();const link=path.join(t.f.directory,'governance-v2');try{if(fs.existsSync(link)){if(!fs.lstatSync(link).isSymbolicLink()||path.resolve(fs.readlinkSync(link))!==path.resolve(b.directory))throw Error('Unexpected QA junction');fs.rmdirSync(link);}}finally{try{t.f.cleanup();}finally{b.cleanup();}}}
},10000);
it('missing registry2 fails closed despite a preserved legacy registry1; provisioning cannot bypass migration',async()=>{
 const t=await governanceFixture();try{
  t.staff.close();fs.renameSync(t.file,t.file+'.held');expect(()=>t.openStaff()).toThrow('STORE_MISSING');expect(fs.existsSync(t.file)).toBe(false);
  await expect(provisionQaStaffStore(t.context,[{id:randomUUID(),name:'Forbidden',role:'OWNER',permissions:['staff.read'],pin:'58392617'}])).rejects.toThrow('EXPLICIT_UPGRADE_REQUIRED');expect(fs.existsSync(t.file)).toBe(false);
  fs.copyFileSync(path.join(t.f.directory,'fox-staff-security.sqlite'),t.file,fs.constants.COPYFILE_EXCL);expect(()=>t.openStaff()).toThrow('STAFF_BINDING');
 }finally{t.cleanup();}
},12000);
