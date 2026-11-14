import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import Database from 'better-sqlite3';
import {openDatabase} from '../database/connection';
import {inspectDatabase} from '../database/health';
import {profileSchema,type DatabaseProfile} from '../database/dynamicSchema';
import {durableWrite,fileHash,type BackupManifest} from '../database/backups';
import {recoverInterruptedRestore} from '../database/restore';
import {attachIsolationPolicy,LOCAL_BINDING_SETTING,type DatabaseIsolationPolicy} from '../database/isolationPolicy';
import {assertTestDatabasePath} from '../database/safety';
import type {OperationalDatabaseBinding} from './operationalContext';
import {assertVerifiedQaOpen,assertVerifiedQaProfile,bindVerifiedQaContext,type QaProfileOpen} from './provisioningGuard';
import {assertVerifiedRecoveryOpen,bindVerifiedRecoveryContext,recoveredProfile,type QaRecoveryOpen} from './recoveryGuard';

const manifestName='fox-location-binding.json',keyName='fox-location-key';
const activeRoots=new Map<string,Database.Database>();
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
function identity(value:unknown):OperationalDatabaseBinding {
  if(!value||typeof value!=='object'||Array.isArray(value))throw Error('FOX_LOCATION_IDENTITY');
  const v=value as Record<string,unknown>,keys=['businessId','locationId','databaseId','deviceId','databaseEpoch'];
  if(Object.keys(v).length!==keys.length||keys.some(k=>!(k in v))||keys.slice(0,4).some(k=>typeof v[k]!=='string'||!uuid.test(v[k] as string))||!Number.isSafeInteger(v.databaseEpoch)||Number(v.databaseEpoch)<1)throw Error('FOX_LOCATION_IDENTITY');
  return Object.freeze({businessId:v.businessId,locationId:v.locationId,databaseId:v.databaseId,deviceId:v.deviceId,databaseEpoch:v.databaseEpoch}) as OperationalDatabaseBinding;
}
function lstat(filename:string){try{return fs.lstatSync(filename);}catch(e){if((e as NodeJS.ErrnoException).code==='ENOENT')return undefined;throw e;}}
// Root is supplied only by main. All descendants are fixed names or validated UUIDs.
function safePath(root:string,...parts:string[]):string {
  const absolute=path.resolve(root),base=lstat(absolute);
  if(!base?.isDirectory()||base.isSymbolicLink())throw Error('FOX_LOCATION_ROOT');
  const anchor=fs.realpathSync.native(absolute);let current=absolute;
  for(const part of parts){
    if(!part||part==='.'||part==='..'||/[\\/:\0]/.test(part))throw Error('FOX_LOCATION_PATH');
    current=path.join(current,part);const stat=lstat(current);if(!stat)continue;
    if(stat.isSymbolicLink()||(!stat.isFile()&&!stat.isDirectory())||(stat.isFile()&&stat.nlink!==1))throw Error('FOX_LOCATION_PATH');
    const relative=path.relative(anchor,fs.realpathSync.native(current));if(relative.startsWith('..')||path.isAbsolute(relative))throw Error('FOX_LOCATION_PATH');
  }
  return current;
}
function jsonFile(filename:string):unknown {
  const stat=lstat(filename);if(!stat?.isFile()||stat.isSymbolicLink()||stat.nlink!==1||stat.size>4096)throw Error('FOX_LOCATION_METADATA');return JSON.parse(fs.readFileSync(filename,'utf8'));
}
function readKey(root:string):Buffer {
  const filename=safePath(root,keyName),stat=lstat(filename);if(!stat?.isFile()||stat.size!==32)throw Error('FOX_LOCATION_KEY_MISSING');return fs.readFileSync(filename);
}
const mac=(key:Buffer,domain:string,value:unknown)=>crypto.createHmac('sha256',key).update(domain+'\0'+JSON.stringify(value)).digest('hex');
function checkMac(key:Buffer,domain:string,value:unknown,signature:unknown):void {
  if(typeof signature!=='string'||! /^[a-f0-9]{64}$/.test(signature)||!crypto.timingSafeEqual(Buffer.from(signature,'hex'),Buffer.from(mac(key,domain,value),'hex')))throw Error('FOX_BACKUP_OWNERSHIP_MAC');
}
function verifyDatabase(filename:string,binding:OperationalDatabaseBinding,key:Buffer,profile:DatabaseProfile='legacy-v6'):void {
  const db=new Database(filename,{readonly:true,fileMustExist:true});
  try{
    if(inspectDatabase(db,true,profile)!==profileSchema(profile))throw Error('FOX_LOCATION_SCHEMA');
    const row=db.prepare('SELECT value FROM settings WHERE key=?').get(LOCAL_BINDING_SETTING) as {value:string}|undefined;
    if(!row||row.value.length>4096)throw Error('FOX_DB_OWNERSHIP_MISSING');
    const proof=JSON.parse(row.value),id=identity(proof.identity);if(proof.format!==1||JSON.stringify(id)!==JSON.stringify(binding))throw Error('FOX_DB_OWNERSHIP_MISMATCH');
    checkMac(key,'FOX_DATABASE_BINDING_V1',id,proof.mac);
  }finally{db.close();}
}
function checkedDirectory(root:string,binding:OperationalDatabaseBinding):string {
  identity(binding);return safePath(root,'locations',binding.databaseId);
}
function checkLocationPaths(root:string,binding:OperationalDatabaseBinding):void {
  for(const name of ['fox.sqlite','fox.sqlite-wal','fox.sqlite-shm','backups','fox-restore-original.sqlite','fox-restore-original.sqlite-wal','fox-restore-original.sqlite-shm','fox-restore-stage.sqlite','fox-restore-stage.sqlite-wal','fox-restore-stage.sqlite-shm','fox-restore-journal.json','fox-restore-journal.json.next'])safePath(root,'locations',binding.databaseId,name);
}
export interface OperationalRequestGuard {
  assertActive():void;
  run<T>(operation:()=>T):T;
}
export interface LocalOperationalContext extends OperationalRequestGuard {
  readonly kind:'legacy'|'location';
  readonly profile:DatabaseProfile;
  readonly binding:OperationalDatabaseBinding|undefined;
  readonly database:Database.Database;
  readonly directory:string;
  retire():void;
  close():void;
}
// Legacy-only consumers retain this explicit admission guard. U3-B main composes
// schema-aware services instead; keeping the guard preserves U3-A call contracts.
export function requireLegacyOperationalProfile(value:LocalOperationalContext):void {
  if(value.profile!=='legacy-v6'){value.close();throw Error('FOX_DYNAMIC_OPERATIONAL_ADAPTER_PENDING');}
}
function context(root:string,directory:string,db:Database.Database,binding?:OperationalDatabaseBinding,key?:Buffer,profile:DatabaseProfile='legacy-v6',provisioning?:QaProfileOpen,recovery?:QaRecoveryOpen):LocalOperationalContext {
  const token=fs.realpathSync.native(root).toLowerCase();if(activeRoots.get(token)?.open){db.close();throw Error('FOX_CONTEXT_ALREADY_ACTIVE');}activeRoots.set(token,db);let active=true;
  const staffProfile=profile==='dynamic-v9'||profile==='dynamic-v10'||profile==='dynamic-v11';
  const manifestSnapshot=staffProfile?fs.readFileSync(path.join(root,manifestName),'utf8'):undefined;
  const storageRoot=profile==='dynamic-v10'||profile==='dynamic-v11'?path.dirname(path.dirname(directory)):root;
  const assertActive=()=>{if(!active||!db.open)throw Error('FOX_CONTEXT_RETIRED');
   if(provisioning)assertVerifiedQaOpen(root,provisioning);
   if(recovery)assertVerifiedRecoveryOpen(root,recovery);
   if(staffProfile&&(fs.existsSync(path.join(root,'fox-governance-upgrade.json'))||fs.existsSync(path.join(root,'fox-catalog-upgrade.json'))||(profile!=='dynamic-v11'&&fs.existsSync(path.join(root,'catalog-v1','upgrade-acceptance.json')))||fs.readFileSync(path.join(root,manifestName),'utf8')!==manifestSnapshot))throw Error('FOX_CONTEXT_BINDING_CHANGED');};
  const retire=()=>{active=false;};
  const run=<T>(operation:()=>T):T=>{assertActive();const result=operation();if(result instanceof Promise)return result.then(value=>{assertActive();return value;},error=>{assertActive();throw error;}) as T;assertActive();return result;};
  const result=Object.freeze({profile,kind:binding?'location' as const:'legacy' as const,binding,database:db,directory,assertActive,run,retire,close:()=>{retire();if(db.open)db.close();if(activeRoots.get(token)===db)activeRoots.delete(token);}});
  if(binding&&key){
    const envelope=(m:BackupManifest)=>({identity:binding,sha256:m.sha256,format:m.format,formatVersion:m.formatVersion,schemaVersion:m.schemaVersion,applicationVersion:m.applicationVersion,createdAt:m.createdAt,kind:m.kind});
    const policy:DatabaseIsolationPolicy={profile,
      stamp(m){assertActive();const bound={...m,formatVersion:2 as const};return {...bound,localProvenance:{format:1,identity:binding,mac:mac(key,'FOX_LOCAL_BACKUP_V1',envelope(bound))}};},
      authorize(filename,m){
        assertActive();checkLocationPaths(storageRoot,binding);
        const proof=m.localProvenance as {format?:unknown;identity?:unknown;mac?:unknown}|undefined;
        if(!proof||proof.format!==1)throw Error('FOX_BACKUP_OWNERSHIP_UNKNOWN');
        const id=identity(proof.identity);if(JSON.stringify(id)!==JSON.stringify(binding))throw Error('FOX_BACKUP_OWNERSHIP_MISMATCH');
        checkMac(key,'FOX_LOCAL_BACKUP_V1',envelope(m),proof.mac);verifyDatabase(filename,binding,key,profile);
      },
      async staged(filename,m){if(await fileHash(filename)!==m.sha256)throw Error('FOX_BACKUP_OWNERSHIP_STAGE');verifyDatabase(filename,binding,key,profile);},
      onClose:retire,
    };attachIsolationPolicy(db,policy);
  }
  if(provisioning)bindVerifiedQaContext(result,provisioning);if(recovery)bindVerifiedRecoveryContext(result,recovery);return result;
}

// Only main supplies this root. No location selector or path is accepted by IPC.
export function openOperationalContext(root:string,version:string,allowLegacyFirstRun=false,provisioning?:QaProfileOpen,recovery?:QaRecoveryOpen):LocalOperationalContext {
  if(provisioning&&recovery)throw Error('FOX_CONTEXT_AMBIGUOUS_AUTHORITY');
  if(['fox-recovered-qa.json','fox-recovery-journal.json'].some(name=>fs.existsSync(path.join(root,name)))){if(!recovery)throw Error('FOX_RECOVERY_CONTEXT_REQUIRED');assertVerifiedRecoveryOpen(root,recovery);}
  if(['fox-provisioned-qa.json','fox-provisioning-journal.json'].some(name=>fs.existsSync(path.join(root,name)))){if(!provisioning)throw Error('FOX_PROVISIONING_CONTEXT_REQUIRED');assertVerifiedQaOpen(root,provisioning);}
  const bindingFile=safePath(root,manifestName),legacy=safePath(root,'fox.sqlite');
  if(activeRoots.get(fs.realpathSync.native(root).toLowerCase())?.open)throw Error('FOX_CONTEXT_ALREADY_ACTIVE');
  if(lstat(bindingFile)){
    if(['fox.sqlite','fox.sqlite-wal','fox.sqlite-shm','fox-data-identity.json','fox-restore-original.sqlite','fox-restore-journal.json'].some(name=>lstat(safePath(root,name))))throw Error('FOX_LOCATION_AMBIGUOUS_LEGACY');
    if(lstat(safePath(root,'fox-governance-upgrade.json')))throw Error('FOX_GOVERNANCE_RECOVERY_REQUIRED');
    if(lstat(safePath(root,'fox-catalog-upgrade.json')))throw Error('FOX_CATALOG_RECOVERY_REQUIRED');
    const manifest=jsonFile(bindingFile) as {format:unknown;state:unknown;identity:unknown;mac:unknown;profile?:unknown};
    const binding=identity(manifest.identity),key=readKey(root);
    if(typeof manifest.format!=='number'||![1,2,3,4,5,6].includes(manifest.format)||manifest.state!=='READY')throw Error('FOX_LOCATION_INITIALIZATION_INCOMPLETE');
    const profile:DatabaseProfile=manifest.format===1?'legacy-v6':manifest.format===2?'dynamic-v7':manifest.format===3?'dynamic-v8':manifest.format===4?'dynamic-v9':manifest.format===5?'dynamic-v10':'dynamic-v11';
    if(profile!=='dynamic-v11'&&fs.existsSync(safePath(root,'catalog-v1','upgrade-acceptance.json')))throw Error('FOX_CATALOG_RECOVERY_REQUIRED');
    if((profile==='dynamic-v9'||profile==='dynamic-v10'||profile==='dynamic-v11')&&process.env.NODE_ENV!=='test')throw Error('FOX_SCHEMA9_QA_ONLY');
    if(recovery&&profile!==recoveredProfile(recovery.data.grant).profile)throw Error('FOX_RECOVERY_PROFILE');
    if(profile==='dynamic-v11'&&provisioning)assertVerifiedQaProfile(root,provisioning,'dynamic-v11','catalog-v1');
    if(profile==='dynamic-v10'&&provisioning)assertVerifiedQaProfile(root,provisioning,'dynamic-v10','governance-v2');
    if(manifest.format!==1&&manifest.profile!==profile)throw Error('FOX_LOCATION_PROFILE');
    checkMac(key,'FOX_LOCAL_LOCATION_V1',{format:manifest.format,state:'READY',identity:binding,...(manifest.format!==1?{profile}: {})},manifest.mac);
    const storageRoot=profile==='dynamic-v11'?safePath(root,'catalog-v1'):profile==='dynamic-v10'?safePath(root,'governance-v2'):root;
    const directory=checkedDirectory(storageRoot,binding);
    checkLocationPaths(storageRoot,binding);
    // Recovery cannot rename a foreign DB into the selected location.
    for(const name of ['fox.sqlite','fox-restore-original.sqlite','fox-restore-stage.sqlite']){const filename=path.join(directory,name);if(lstat(filename))verifyDatabase(filename,binding,key,profile);}
    recoverInterruptedRestore(directory,profile);
    const filename=path.join(directory,'fox.sqlite');if(!lstat(filename))throw Error('FOX_DB_MISSING_EXISTING');
    verifyDatabase(filename,binding,key,profile);
    return context(root,directory,openDatabase(filename,version,{initialization:'empty',mustExist:true,profile}),binding,key,profile,provisioning,recovery);
  }
  if(lstat(safePath(root,keyName))||lstat(safePath(root,'locations')))throw Error('FOX_LOCATION_BINDING_MISSING');
  recoverInterruptedRestore(root);
  if(!lstat(legacy)&&(!allowLegacyFirstRun||lstat(safePath(root,'fox-data-identity.json'))))throw Error('FOX_DB_MISSING_EXISTING');
  // No ID is invented for the unenrolled pilot. Do not silently claim a bound DB.
  if(lstat(legacy)){const check=new Database(legacy,{readonly:true,fileMustExist:true});try{inspectDatabase(check);if(check.prepare('SELECT 1 FROM settings WHERE key=?').get(LOCAL_BINDING_SETTING))throw Error('FOX_DB_OWNERSHIP_UNBOUND');}finally{check.close();}}
  return context(root,root,openDatabase(legacy,version,{mustExist:!allowLegacyFirstRun}));
}

// Developer fixture enrollment only. There is no production provisioning path.
export function initializeSyntheticLocation(root:string,input:unknown,version='0.7.2-rc.4',profile:DatabaseProfile='legacy-v6'):void {
  if(process.env.NODE_ENV!=='test')throw Error('FOX_LOCATION_ENROLLMENT_NOT_AVAILABLE');
  assertTestDatabasePath(path.join(root,'fox.sqlite'));const binding=identity(input);
  if(fs.readdirSync(root).length)throw Error('FOX_LOCATION_INITIALIZATION_NOT_EMPTY');
  if(!['legacy-v6','dynamic-v7','dynamic-v8','dynamic-v9'].includes(profile))throw Error('FOX_LOCATION_PROFILE');
  const format=profile==='dynamic-v9'?4:profile==='dynamic-v8'?3:profile==='dynamic-v7'?2:1,profileField=format!==1?{profile}:{};
  const key=crypto.randomBytes(32);fs.writeFileSync(safePath(root,keyName),key,{flag:'wx',mode:0o600});
  durableWrite(safePath(root,manifestName),JSON.stringify({format,state:'PREPARING',identity:binding,...profileField}));
  fs.mkdirSync(safePath(root,'locations'));const directory=checkedDirectory(root,binding);fs.mkdirSync(directory);
  const filename=safePath(root,'locations',binding.databaseId,'fox.sqlite'),db=openDatabase(filename,version,{initialization:'empty',profile});
  try{db.prepare('INSERT INTO settings VALUES (?,?)').run(LOCAL_BINDING_SETTING,JSON.stringify({format:1,identity:binding,mac:mac(key,'FOX_DATABASE_BINDING_V1',binding)}));inspectDatabase(db,true,profile);db.pragma('wal_checkpoint(TRUNCATE)');}finally{db.close();}
  durableWrite(safePath(root,manifestName+'.next'),JSON.stringify({format,state:'READY',identity:binding,...profileField,mac:mac(key,'FOX_LOCAL_LOCATION_V1',{format,state:'READY',identity:binding,...profileField})}));
  fs.renameSync(safePath(root,manifestName+'.next'),safePath(root,manifestName));
}
