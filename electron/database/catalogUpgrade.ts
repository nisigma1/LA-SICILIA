import fs from 'node:fs';import path from 'node:path';import crypto from 'node:crypto';
import Database from 'better-sqlite3';
import type {LocalOperationalContext} from '../main/localOperationalContext';
import {assertTestDatabasePath} from './safety';
import {createBackup,validateBackup,durableWrite,fileHash} from './backups';
import {attachIsolationPolicy,isolationPolicy} from './isolationPolicy';
import {inspectDatabase} from './health';
import {registerDynamicFunctions} from './dynamicSchema';
import {categoryMigrationSql} from './schema11';
import {validateStaffStore} from '../security/staffStore';
import type {OperationalDatabaseBinding} from '../main/operationalContext';
import {beginCatalogMaintenance,isCatalogMaintenance} from '../main/catalogMaintenance';

const journalName='fox-catalog-upgrade.json',manifestName='fox-location-binding.json';
const sign=(key:Buffer,domain:string,value:unknown)=>crypto.createHmac('sha256',key).update(domain+'\0'+JSON.stringify(value)).digest('hex');
function child(root:string,...parts:string[]):string{
 const anchor=fs.realpathSync.native(root);let current=root;
 if(fs.lstatSync(root).isSymbolicLink())throw Error('FOX_CATALOG_PATH');
 for(const p of parts){if(!p||p==='.'||p==='..'||/[\\/:\0]/.test(p))throw Error('FOX_CATALOG_PATH');current=path.join(current,p);if(fs.existsSync(current)){const s=fs.lstatSync(current),r=path.relative(anchor,fs.realpathSync.native(current));if(s.isSymbolicLink()||(!s.isDirectory()&&(!s.isFile()||s.nlink!==1))||r.startsWith('..')||path.isAbsolute(r))throw Error('FOX_CATALOG_PATH');}}
 return current;
}
function rootCheck(root:string){if(process.env.NODE_ENV!=='test')throw Error('FOX_CATALOG_QA_ONLY');assertTestDatabasePath(path.join(root,'fox.sqlite'));child(root);for(const p of ['fox-provisioned-qa.json','fox-recovered-qa.json','fox-provisioning-journal.json','fox-recovery-journal.json','fox-governance-upgrade.json'])if(fs.existsSync(child(root,p)))throw Error('FOX_CATALOG_LOCAL_QA_ONLY');}
function json(file:string){if(fs.statSync(file).size>16384)throw Error('FOX_CATALOG_METADATA');return JSON.parse(fs.readFileSync(file,'utf8'));}
function key(root:string){const b=fs.readFileSync(child(root,'fox-location-key'));if(b.length!==32)throw Error('FOX_CATALOG_KEY');return b;}
function authentic(k:Buffer,domain:string,value:unknown,signature:unknown){return typeof signature==='string'&&/^[a-f0-9]{64}$/.test(signature)&&crypto.timingSafeEqual(Buffer.from(sign(k,domain,value),'hex'),Buffer.from(signature,'hex'));}
function manifest(root:string){const m=json(child(root,manifestName)),{mac,...body}=m;if(![5,6].includes(m.format)||m.state!=='READY'||m.profile!==(m.format===5?'dynamic-v10':'dynamic-v11')||!authentic(key(root),'FOX_LOCAL_LOCATION_V1',body,mac))throw Error('FOX_CATALOG_BINDING');return m;}
function rows(db:Database.Database,table:string){return db.prepare('SELECT * FROM "'+table+'" ORDER BY rowid').safeIntegers().all();}
const canonical=(value:unknown)=>JSON.stringify(value,(_key,v)=>typeof v==='bigint'?'integer:'+v:v);
const digest=(value:unknown)=>crypto.createHash('sha256').update(canonical(value)).digest('hex');
function allRecords(db:Database.Database){return Object.fromEntries((db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all() as {name:string}[]).map(({name})=>[name,rows(db,name)]));}
function preserved(db:Database.Database){return Object.fromEntries((db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' AND name NOT IN ('categories','schema_migrations') ORDER BY name").all() as {name:string}[]).map(({name})=>[name,rows(db,name)]));}
function pair(root:string,binding:OperationalDatabaseBinding,generation='catalog-v1'){
 if(!/^[a-f0-9-]{36}$/.test(binding.databaseId))throw Error('FOX_CATALOG_BINDING');
 const file=child(root,generation,'locations',binding.databaseId,'fox.sqlite'),db=new Database(file,{readonly:true,fileMustExist:true});
 try{inspectDatabase(db,true,'dynamic-v11');const p=JSON.parse((db.prepare("SELECT value FROM settings WHERE key='fox_local_binding_v1'").get() as {value:string}).value);if(p.format!==1||canonical(p.identity)!==canonical(binding)||!authentic(key(root),'FOX_DATABASE_BINDING_V1',binding,p.mac))throw Error('FOX_CATALOG_BINDING');}finally{db.close();}
 const store=new Database(child(root,generation,'fox-staff-security.sqlite'),{readonly:true,fileMustExist:true});try{validateStaffStore(store,binding,2);}finally{store.close();}
}
export type CatalogUpgradePoint='BACKED_UP'|'BEFORE_COMMIT'|'OPERATIONAL_COMMITTED'|'STAGE_PREPARED'|'GENERATION_PUBLISHED'|'JOURNAL_PREPARED'|'POINTER_COMMITTED'|'FINISHED';
interface Admission {file:string;assertCurrent():void}
/** Explicit offline local-QA maintenance. Not exposed by renderer or normal startup. */
export async function upgradeQaCatalog(context:LocalOperationalContext,staff:{admitCatalogUpgrade():Admission},checkpoint:(p:CatalogUpgradePoint)=>void=()=>{}):Promise<void>{
 const grant=staff.admitCatalogUpgrade();grant.assertCurrent();if(!context.binding)throw Error('FOX_CATALOG_BINDING');
 if(isCatalogMaintenance(context))throw Error('FOX_DATA_MAINTENANCE');
 const root=path.dirname(path.dirname(path.dirname(context.directory)));rootCheck(root);const source=manifest(root);
 if(context.profile==='dynamic-v11'){inspectDatabase(context.database,true,'dynamic-v11');return;}
 if(context.profile!=='dynamic-v10'||source.format!==5||canonical(source.identity)!==canonical(context.binding)||grant.file!==child(root,'governance-v2','fox-staff-security.sqlite'))throw Error('FOX_CATALOG_UPGRADE_SOURCE');
 if(fs.existsSync(child(root,'catalog-v1'))||fs.existsSync(child(root,journalName))||context.database.inTransaction)throw Error('FOX_CATALOG_EXISTING_STAGE');
 const security=new Database(grant.file,{fileMustExist:true});security.pragma('foreign_keys=ON');security.pragma('busy_timeout=5000');let leased=false,securityLeased=false;
 const finishMaintenance=beginCatalogMaintenance(context);
 try{
  context.database.exec('BEGIN IMMEDIATE');leased=true;security.exec('BEGIN IMMEDIATE');securityLeased=true;grant.assertCurrent();validateStaffStore(security,context.binding,2);
  if((context.database.prepare("SELECT count(*) n FROM receipt_print_jobs WHERE status IN ('PENDING','SUBMITTING')").get() as {n:number}).n)throw Error('FOX_CATALOG_PRINT_BUSY');
  const stage=child(root,'catalog-stage-'+crypto.randomUUID());fs.mkdirSync(stage);fs.mkdirSync(child(stage,'locations'));fs.mkdirSync(child(stage,'locations',context.binding.databaseId));fs.mkdirSync(child(stage,'upgrade-backups'));
  const backup=child(stage,'upgrade-backups','operational-schema10.sqlite'),reader=new Database(context.database.name,{readonly:true,fileMustExist:true}),policy=isolationPolicy(context.database);if(!policy)throw Error('FOX_CATALOG_BINDING');attachIsolationPolicy(reader,policy);
  try{await createBackup(reader,backup,'0.7.2-rc.4','MANUAL',grant.assertCurrent);}finally{reader.close();}
  const verified=await validateBackup(backup);policy.authorize(backup,verified);
  const securityBackup=child(stage,'upgrade-backups','security-store2.sqlite'),sr=new Database(grant.file,{readonly:true,fileMustExist:true});try{await sr.backup(securityBackup);}finally{sr.close();}
  checkpoint('BACKED_UP');grant.assertCurrent();
  if(await fileHash(backup)!==verified.sha256)throw Error('FOX_CATALOG_BACKUP_CHANGED');
  const targetFile=child(stage,'locations',context.binding.databaseId,'fox.sqlite');fs.copyFileSync(backup,targetFile,fs.constants.COPYFILE_EXCL);
  if(await fileHash(targetFile)!==verified.sha256)throw Error('FOX_CATALOG_BACKUP_CHANGED');
  const target=new Database(targetFile,{fileMustExist:true});try{
   registerDynamicFunctions(target);target.pragma('foreign_keys=ON');target.pragma('recursive_triggers=ON');target.pragma('synchronous=FULL');
   const before=canonical(preserved(context.database)),categories=canonical(context.database.prepare('SELECT id,name,sort_order FROM categories ORDER BY id').safeIntegers().all());
   target.transaction(()=>{target.pragma('defer_foreign_keys=ON');target.exec(categoryMigrationSql);target.prepare('INSERT INTO schema_migrations VALUES(11,?)').run(new Date().toISOString());
    if(canonical(preserved(target))!==before||canonical(target.prepare('SELECT id,name,sort_order FROM categories ORDER BY id').safeIntegers().all())!==categories)throw Error('FOX_CATALOG_RECONCILIATION');
    inspectDatabase(target,true,'dynamic-v11');checkpoint('BEFORE_COMMIT');
   }).immediate();
  }finally{target.close();}checkpoint('OPERATIONAL_COMMITTED');
  const securityTarget=child(stage,'fox-staff-security.sqlite');fs.copyFileSync(securityBackup,securityTarget,fs.constants.COPYFILE_EXCL);
  const next=new Database(securityTarget,{readonly:true,fileMustExist:true});try{validateStaffStore(next,context.binding,2);if(canonical(Object.fromEntries(['binding','staff','attempts','events','staff_admin_requests','staff_admin_audit','security_external_audit'].map(t=>[t,rows(next,t)])))!==canonical(Object.fromEntries(['binding','staff','attempts','events','staff_admin_requests','staff_admin_audit','security_external_audit'].map(t=>[t,rows(security,t)]))))throw Error('FOX_CATALOG_SECURITY_RECONCILIATION');}finally{next.close();}
  pair(root,context.binding,path.basename(stage));
  grant.assertCurrent();const body={format:6,state:'READY',identity:context.binding,profile:'dynamic-v11'},destination={...body,mac:sign(key(root),'FOX_LOCAL_LOCATION_V1',body)};
  const evidence={format:1,source,destination,operationalHash:await fileHash(targetFile),securityHash:await fileHash(securityTarget),backupHash:verified.sha256,sourceDigest:digest(allRecords(context.database)),securitySourceDigest:digest(allRecords(security))};
  const signed=JSON.stringify({...evidence,mac:sign(key(root),'FOX_CATALOG_UPGRADE_V1',evidence)});grant.assertCurrent();durableWrite(child(stage,'upgrade-acceptance.json'),signed);checkpoint('STAGE_PREPARED');
  fs.renameSync(stage,child(root,'catalog-v1'));checkpoint('GENERATION_PUBLISHED');durableWrite(child(root,journalName),signed);checkpoint('JOURNAL_PREPARED');
  durableWrite(child(root,manifestName+'.catalog-next'),JSON.stringify(destination));fs.renameSync(child(root,manifestName+'.catalog-next'),child(root,manifestName));checkpoint('POINTER_COMMITTED');fs.unlinkSync(child(root,journalName));checkpoint('FINISHED');
 }finally{try{if(securityLeased)security.exec('ROLLBACK');security.close();if(leased)context.database.exec('ROLLBACK');}finally{finishMaintenance();}}
}
/** Reuse the signed prepared-generation publication/recovery pattern. Never guess ownership. */
export async function recoverQaCatalog(root:string):Promise<boolean>{
 rootCheck(root);const current=manifest(root),journal=child(root,journalName),acceptance=child(root,'catalog-v1','upgrade-acceptance.json');
 if(!fs.existsSync(journal)&&(current.format===6||!fs.existsSync(acceptance)))return false;
 const value=json(fs.existsSync(journal)?journal:acceptance),{mac,...body}=value;
 if(body.format!==1||!authentic(key(root),'FOX_CATALOG_UPGRADE_V1',body,mac)||body.source?.format!==5||body.destination?.format!==6||canonical(body.source.identity)!==canonical(body.destination.identity)||![canonical(body.source),canonical(body.destination)].includes(canonical(current)))throw Error('FOX_CATALOG_RECOVERY_INVALID');
 pair(root,body.destination.identity);const id=body.destination.identity.databaseId;
 const sourceDb=new Database(child(root,'governance-v2','locations',id,'fox.sqlite'),{readonly:true,fileMustExist:true}),sourceStaff=new Database(child(root,'governance-v2','fox-staff-security.sqlite'),{readonly:true,fileMustExist:true});
 try{inspectDatabase(sourceDb,true,'dynamic-v10');validateStaffStore(sourceStaff,body.destination.identity,2);if(digest(allRecords(sourceDb))!==body.sourceDigest||digest(allRecords(sourceStaff))!==body.securitySourceDigest)throw Error('FOX_CATALOG_SOURCE_CHANGED');}finally{sourceDb.close();sourceStaff.close();}
 if(await fileHash(child(root,'catalog-v1','locations',id,'fox.sqlite'))!==body.operationalHash||await fileHash(child(root,'catalog-v1','fox-staff-security.sqlite'))!==body.securityHash)throw Error('FOX_CATALOG_RECOVERY_HASH');
 if(current.format===5){durableWrite(child(root,manifestName+'.catalog-next'),JSON.stringify(body.destination));fs.renameSync(child(root,manifestName+'.catalog-next'),child(root,manifestName));}
 if(fs.existsSync(journal))fs.unlinkSync(journal);return true;
}
