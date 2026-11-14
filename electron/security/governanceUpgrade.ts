import fs from 'node:fs';import path from 'node:path';import crypto from 'node:crypto';
import Database from 'better-sqlite3';
import type {LocalOperationalContext} from '../main/localOperationalContext';
import {assertTestDatabasePath} from '../database/safety';
import {createBackup,validateBackup,durableWrite,fileHash} from '../database/backups';
import {attachIsolationPolicy,isolationPolicy,LOCAL_BINDING_SETTING} from '../database/isolationPolicy';
import {inspectDatabase} from '../database/health';
import {registerDynamicFunctions} from '../database/dynamicSchema';
import {governanceMigrationSql} from '../database/schema10';
import {governanceStaffDdl} from './staffSchema';import {validateStaffStore} from './staffStore';
import type {OperationalDatabaseBinding} from '../main/operationalContext';

const manifestName='fox-location-binding.json',journalName='fox-governance-upgrade.json';
const sign=(key:Buffer,domain:string,value:unknown)=>crypto.createHmac('sha256',key).update(domain+'\0'+JSON.stringify(value)).digest('hex');
const authentic=(key:Buffer,domain:string,value:unknown,signature:unknown)=>typeof signature==='string'&&/^[a-f0-9]{64}$/.test(signature)&&crypto.timingSafeEqual(Buffer.from(sign(key,domain,value),'hex'),Buffer.from(signature,'hex'));
function rootCheck(root:string){if(process.env.NODE_ENV!=='test')throw Error('FOX_GOVERNANCE_QA_ONLY');assertTestDatabasePath(path.join(root,'fox.sqlite'));checked(root);}
function checked(root:string,...parts:string[]):string {
 const absolute=path.resolve(root);let current=absolute;
 for(const part of ['',...parts]){
  if(part&&(part==='..'||/[\\/:\0]/.test(part)))throw Error('FOX_GOVERNANCE_PATH');
  if(part)current=path.join(current,part);
  if(fs.existsSync(current)){const s=fs.lstatSync(current);if(s.isSymbolicLink()||(!s.isDirectory()&&(!s.isFile()||s.nlink!==1)))throw Error('FOX_GOVERNANCE_PATH');}
 }
 return current;
}
function readKey(root:string){const file=checked(root,'fox-location-key'),key=fs.readFileSync(file);if(key.length!==32)throw Error('FOX_GOVERNANCE_KEY');return key;}
function readJson(file:string){if(fs.statSync(file).size>16384)throw Error('FOX_GOVERNANCE_METADATA');return JSON.parse(fs.readFileSync(file,'utf8'));}
function verifiedManifest(root:string){
 const value=readJson(checked(root,manifestName));const body={format:value.format,state:value.state,identity:value.identity,profile:value.profile};
 if(value.state!=='READY'||![4,5].includes(value.format)||value.profile!==(value.format===4?'dynamic-v9':'dynamic-v10')||!authentic(readKey(root),'FOX_LOCAL_LOCATION_V1',body,value.mac))throw Error('FOX_GOVERNANCE_BINDING');
 return value as {format:number;state:string;identity:OperationalDatabaseBinding;profile:string;mac:string};
}
function validatePair(root:string,binding:OperationalDatabaseBinding){
 if(!/^[0-9a-f-]{36}$/.test(binding.databaseId))throw Error('FOX_GOVERNANCE_BINDING');
 const filename=checked(root,'governance-v2','locations',binding.databaseId,'fox.sqlite');
 const db=new Database(filename,{readonly:true,fileMustExist:true});try{
  inspectDatabase(db,true,'dynamic-v10');
  const p=JSON.parse((db.prepare('SELECT value FROM settings WHERE key=?').get(LOCAL_BINDING_SETTING) as {value:string}).value);
  if(p.format!==1||JSON.stringify(p.identity)!==JSON.stringify(binding)||!authentic(readKey(root),'FOX_DATABASE_BINDING_V1',binding,p.mac))throw Error('FOX_GOVERNANCE_BINDING');
 }finally{db.close();}
 const security=new Database(checked(root,'governance-v2','fox-staff-security.sqlite'),{readonly:true,fileMustExist:true});try{validateStaffStore(security,binding,2);}finally{security.close();}
}
export type UpgradePoint='BACKED_UP'|'OPERATIONAL_BEFORE_COMMIT'|'OPERATIONAL_COMMITTED'|'SECURITY_BEFORE_COMMIT'|'SECURITY_COMMITTED'|'PREPARED'|'POINTER_COMMITTED'|'FINISHED';
interface Admission {file:string;actor:{id:string;revision:number;credentialVersion:number;generation:number};assertCurrent():void}
/** QA main/test maintenance only. No renderer route, no automatic migration. */
export async function upgradeQaGovernance(context:LocalOperationalContext,staff:{admitUpgrade():Admission},checkpoint:(point:UpgradePoint)=>void=()=>{}):Promise<void>{
 const admission=staff.admitUpgrade();admission.assertCurrent();
 if(context.profile!=='dynamic-v9'||!context.binding)throw Error('FOX_GOVERNANCE_UPGRADE_SOURCE');
 const root=path.dirname(path.dirname(context.directory));rootCheck(root);
 const source=verifiedManifest(root);if(source.format!==4||JSON.stringify(source.identity)!==JSON.stringify(context.binding))throw Error('FOX_GOVERNANCE_BINDING');
 if(admission.file!==checked(root,'fox-staff-security.sqlite'))throw Error('FOX_GOVERNANCE_BINDING');
 if(fs.existsSync(checked(root,journalName))||fs.existsSync(checked(root,'governance-v2')))throw Error('FOX_GOVERNANCE_EXISTING_STAGE');
 // No in-flight printer job may be transferred/replayed by this maintenance.
 const jobs=context.database.prepare("SELECT count(*) n FROM receipt_print_jobs WHERE status IN ('PENDING','SUBMITTING')").get() as {n:number};
 if(jobs.n)throw Error('FOX_GOVERNANCE_PRINT_BUSY');
 const security=new Database(admission.file,{fileMustExist:true});security.pragma('busy_timeout=5000');security.pragma('foreign_keys=ON');
 let opLease=false,securityLease=false;
 try{
  context.database.exec('BEGIN IMMEDIATE');opLease=true;security.exec('BEGIN IMMEDIATE');securityLease=true;
  if((context.database.prepare("SELECT count(*) n FROM receipt_print_jobs WHERE status IN ('PENDING','SUBMITTING')").get() as {n:number}).n)throw Error('FOX_GOVERNANCE_PRINT_BUSY');
  admission.assertCurrent();validateStaffStore(security,context.binding,1);
  const generation=checked(root,'governance-v2');fs.mkdirSync(generation);fs.mkdirSync(checked(generation,'locations'));
  const directory=checked(generation,'locations',context.binding.databaseId);fs.mkdirSync(directory);
  const backups=checked(generation,'upgrade-backups');fs.mkdirSync(backups);
  const opReader=new Database(path.join(context.directory,'fox.sqlite'),{readonly:true,fileMustExist:true});
  const sourcePolicy=isolationPolicy(context.database);if(!sourcePolicy)throw Error('FOX_GOVERNANCE_BINDING');attachIsolationPolicy(opReader,sourcePolicy);
  const opBackup=checked(backups,'operational-schema9.sqlite');try{await createBackup(opReader,opBackup,'0.7.2-rc.4','MANUAL',admission.assertCurrent);}finally{opReader.close();}
  const verified=await validateBackup(opBackup);sourcePolicy.authorize(opBackup,verified);
  const securityBackup=checked(backups,'security-store1.sqlite');const reader=new Database(admission.file,{readonly:true,fileMustExist:true});
  try{await reader.backup(securityBackup);}finally{reader.close();}
  const old=new Database(securityBackup,{readonly:true,fileMustExist:true});try{validateStaffStore(old,context.binding,1);}finally{old.close();}
  checkpoint('BACKED_UP');admission.assertCurrent();
  const opTarget=checked(directory,'fox.sqlite');fs.copyFileSync(opBackup,opTarget,fs.constants.COPYFILE_EXCL);
  const target=new Database(opTarget,{fileMustExist:true});try{
   registerDynamicFunctions(target);target.pragma('foreign_keys=ON');target.pragma('recursive_triggers=ON');target.pragma('synchronous=FULL');
   target.transaction(()=>{target.exec(governanceMigrationSql);target.prepare('INSERT INTO schema_migrations VALUES (10,?)').run(new Date().toISOString());inspectDatabase(target,true,'dynamic-v10');checkpoint('OPERATIONAL_BEFORE_COMMIT');}).immediate();
  }finally{target.close();}checkpoint('OPERATIONAL_COMMITTED');
  const securityTarget=checked(generation,'fox-staff-security.sqlite');const fd=fs.openSync(securityTarget,'wx',0o600);fs.closeSync(fd);
  const next=new Database(securityTarget,{fileMustExist:true}),prior=new Database(securityBackup,{readonly:true,fileMustExist:true});
  try{
   next.pragma('foreign_keys=ON');next.pragma('recursive_triggers=ON');next.pragma('synchronous=FULL');
   next.transaction(()=>{next.exec(governanceStaffDdl);next.prepare('INSERT INTO binding VALUES (?,2)').run(JSON.stringify(context.binding));
    for(const table of ['staff','attempts','events']){
     const rows=prior.prepare('SELECT * FROM '+table).all() as Record<string,unknown>[];
     for(const row of rows){const values=Object.values(row) as (string|number|null)[];next.prepare('INSERT INTO '+table+' VALUES ('+values.map(()=>'?').join(',')+')').run(...values);}
    }
    validateStaffStore(next,context.binding!,2);
    checkpoint('SECURITY_BEFORE_COMMIT');
   }).immediate();
  }finally{next.close();prior.close();}checkpoint('SECURITY_COMMITTED');
  validatePair(root,context.binding);admission.assertCurrent();
  const key=readKey(root),body={format:5,state:'READY',identity:context.binding,profile:'dynamic-v10'};
  const destination={...body,mac:sign(key,'FOX_LOCAL_LOCATION_V1',body)};
  const journal={format:1,source,destination,actor:admission.actor,operationalHash:await fileHash(opTarget),securityHash:await fileHash(securityTarget),operationalBackupHash:verified.sha256,securityBackupHash:await fileHash(securityBackup)};
  admission.assertCurrent();const signed=JSON.stringify({...journal,mac:sign(key,'FOX_GOVERNANCE_UPGRADE_V1',journal)});
  durableWrite(checked(generation,'upgrade-acceptance.json'),signed);durableWrite(checked(root,journalName),signed);
  checkpoint('PREPARED');
  durableWrite(checked(root,manifestName+'.governance-next'),JSON.stringify(destination));fs.renameSync(checked(root,manifestName+'.governance-next'),checked(root,manifestName));
  checkpoint('POINTER_COMMITTED');fs.unlinkSync(checked(root,journalName));checkpoint('FINISHED');
 }finally{if(securityLease)security.exec('ROLLBACK');security.close();if(opLease)context.database.exec('ROLLBACK');}
}
/** Explicit QA recovery completes only a signed, fully verified prepared pair.
 * Unprepared stages never trigger guessing, removal or silent recreation. */
export async function recoverQaGovernance(root:string):Promise<boolean>{
 rootCheck(root);const file=checked(root,journalName);if(!fs.existsSync(file))return false;
 const value=readJson(file),{mac,...body}=value;
 if(body.format!==1||!authentic(readKey(root),'FOX_GOVERNANCE_UPGRADE_V1',body,mac)||body.source?.format!==4||body.destination?.format!==5||JSON.stringify(body.source.identity)!==JSON.stringify(body.destination.identity))throw Error('FOX_GOVERNANCE_RECOVERY_INVALID');
 const current=verifiedManifest(root);if(JSON.stringify(current)!==JSON.stringify(body.source)&&JSON.stringify(current)!==JSON.stringify(body.destination))throw Error('FOX_GOVERNANCE_RECOVERY_BINDING');
 const binding=body.destination.identity as OperationalDatabaseBinding;validatePair(root,binding);
 if(await fileHash(checked(root,'governance-v2','locations',binding.databaseId,'fox.sqlite'))!==body.operationalHash||await fileHash(checked(root,'governance-v2','fox-staff-security.sqlite'))!==body.securityHash)throw Error('FOX_GOVERNANCE_RECOVERY_HASH');
 if(current.format===4){durableWrite(checked(root,manifestName+'.governance-next'),JSON.stringify(body.destination));fs.renameSync(checked(root,manifestName+'.governance-next'),checked(root,manifestName));}
 fs.unlinkSync(file);return true;
}
