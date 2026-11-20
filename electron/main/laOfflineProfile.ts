import fs from 'node:fs';
import path from 'node:path';
import {createHmac,randomBytes,randomUUID,timingSafeEqual} from 'node:crypto';
import Database from 'better-sqlite3';
import confirmedMenu from '../../docs/catalog/la-sicilia-menu.json';
import {createConfigurationService} from '../database/configuration';
import {createMenuImport} from '../database/menuImport';
import {createRepositories} from '../database/repositories';
import {migrations} from '../database/migrations';
import {dynamicMigrationSql,registerDynamicFunctions} from '../database/dynamicSchema';
import {restorationMigrationSql} from '../database/schema8';
import {staffAttributionSql} from '../database/schema9';
import {governanceMigrationSql} from '../database/schema10';
import {categoryMigrationSql} from '../database/schema11';
import {inspectDatabase} from '../database/health';
import {durableWrite} from '../database/backups';
import {LOCAL_BINDING_SETTING} from '../database/isolationPolicy';
import {recoverInterruptedRestore} from '../database/restore';
import {PERMISSIONS,STAFF_PERMISSIONS} from './permissions';
import {governanceStaffDdl} from '../security/staffSchema';
import {enrollPin,verifyPin} from '../security/staffCredential';
import {validateStaffStore} from '../security/staffStore';
import {hasConfiguredShifts,shiftIds} from '../security/laShifts';
import type {OperationalDatabaseBinding} from './operationalContext';
import type {LocalOperationalContext} from './localOperationalContext';
import {seedLaSiciliaDatabase,laSiciliaVariant,LA_SICILIA_CATEGORY_IDS} from './laSicilia';

const profileDirectory='profile-v1',edition='LA_SICILIA_OFFLINE_V1';
const mainFile='fox.sqlite',staffFile='fox-staff-security.sqlite';
const manifestFile='la-offline.json',protectedKeyFile='la-profile-key',recoveryMarker='la-recovery-stage';
const boundContexts=new WeakMap<LocalOperationalContext,OfflineFiles>();
const ownerMenuUpdate='la_menu_owner_update_v1';
const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
export interface OfflineProtector {protect(value:Buffer):Buffer;unprotect(value:Buffer):Buffer}
export interface OfflineFiles {root:string;directory:string;database:string;staff:string;binding:OperationalDatabaseBinding;key:Buffer;assertProfile():void;verifyDatabase(filename:string):void;databaseProof():string}
export const offlineFilesForContext=(context:LocalOperationalContext)=>boundContexts.get(context);

function sign(key:Buffer,domain:string,value:unknown){return createHmac('sha256',key).update(domain+'\0'+JSON.stringify(value)).digest('hex');}
function verify(key:Buffer,domain:string,value:unknown,mac:unknown){
 if(typeof mac!=='string'||!/^[a-f0-9]{64}$/.test(mac)||!timingSafeEqual(Buffer.from(sign(key,domain,value),'hex'),Buffer.from(mac,'hex')))throw Error('FOX_LA_OFFLINE_AUTHENTICITY');
}
function stat(file:string){try{return fs.lstatSync(file);}catch(error){if((error as NodeJS.ErrnoException).code==='ENOENT')return undefined;throw error;}}
function checkedDir(dir:string){
 const state=stat(dir);
 if(!state?.isDirectory()||state.isSymbolicLink()||path.relative(fs.realpathSync.native(dir),path.resolve(dir))!=='')throw Error('FOX_LA_OFFLINE_PATH');
 return dir;
}
export function offlinePath(root:string,name:string,required=false){
 if(path.basename(name)!==name||name==='.'||name==='..'||/[\\/:\0]/.test(name))throw Error('FOX_LA_OFFLINE_PATH');
 const file=path.join(checkedDir(root),name),state=stat(file);
 if((required&&!state)||(state&&(!state.isFile()||state.isSymbolicLink()||state.nlink!==1)))throw Error('FOX_LA_OFFLINE_PATH');
 return file;
}
function read(root:string,name:string,max:number){
 const file=offlinePath(root,name,true);if(fs.statSync(file).size>max)throw Error('FOX_LA_OFFLINE_PATH');return fs.readFileSync(file);
}
function bindingValue(value:unknown):OperationalDatabaseBinding{
 if(!value||typeof value!=='object')throw Error('FOX_LA_OFFLINE_BINDING');
 const b=value as OperationalDatabaseBinding;
 if(Object.keys(b).sort().join(',')!=='businessId,databaseEpoch,databaseId,deviceId,locationId'||!Number.isSafeInteger(b.databaseEpoch)||b.databaseEpoch<1||![b.businessId,b.locationId,b.databaseId,b.deviceId].every(id=>typeof id==='string'&&uuid.test(id)))throw Error('FOX_LA_OFFLINE_BINDING');
 return {businessId:b.businessId,locationId:b.locationId,databaseId:b.databaseId,deviceId:b.deviceId,databaseEpoch:b.databaseEpoch};
}
function databaseProof(key:Buffer,binding:OperationalDatabaseBinding){return {edition,binding,mac:sign(key,'LA_OFFLINE_DATABASE_V1',binding)};}
function readDatabaseProof(filename:string,binding:OperationalDatabaseBinding):string{
 const d=new Database(filename,{readonly:true,fileMustExist:true});
 try{
  inspectDatabase(d,true,'dynamic-v11');
  const row=d.prepare('SELECT value FROM settings WHERE key=?').get(LOCAL_BINDING_SETTING) as {value:string}|undefined;
  if(!row||row.value.length>4096||laSiciliaVariant(d)!=='la-sicilia')throw Error('FOX_LA_OFFLINE_BINDING');
  const proof=JSON.parse(row.value);
  if(proof.edition!==edition||JSON.stringify(bindingValue(proof.binding))!==JSON.stringify(binding))throw Error('FOX_LA_OFFLINE_BINDING');
  if(typeof proof.mac!=='string'||!/^[a-f0-9]{64}$/.test(proof.mac))throw Error('FOX_LA_OFFLINE_AUTHENTICITY');
  return proof.mac;
 }finally{d.close();}
}
function verifyDatabase(filename:string,key:Buffer,binding:OperationalDatabaseBinding){
 verify(key,'LA_OFFLINE_DATABASE_V1',binding,readDatabaseProof(filename,binding));
}
/** Apply the owner's confirmed update once so subsequent owner edits survive restarts. */
export function applyOwnerMenuUpdate(context:LocalOperationalContext){
 context.assertActive();
 if(!offlineFilesForContext(context))throw Error('FOX_LA_OFFLINE_BINDING');
 const db=context.database;
 db.transaction(()=>{
  const marker=db.prepare('SELECT 1 FROM settings WHERE key=?');
  if(marker.get(ownerMenuUpdate))return;
  const repositories=createRepositories(db);
  const configuration=createConfigurationService(db,repositories,true);
  const products=repositories.listProducts();
  const activeCategories=new Set(configuration.creationCategories().map(category=>category.id));
  const nameKey=(name:string)=>name.normalize('NFKC').trim().replace(/\s+/g,' ').toLowerCase();
  const added=new Set(['Espresso dopio','Çaj','Çokollatë e nxehtë','Birra Peja']);
  for(const item of confirmedMenu.items){
   const isNew=added.has(item.name);
   if(!isNew&&item.categoryId!==LA_SICILIA_CATEGORY_IDS.beverages)continue;
   const matches=products.filter(product=>product.categoryId===item.categoryId&&nameKey(product.name)===nameKey(item.name));
   if(isNew&&matches.length===0&&activeCategories.has(item.categoryId)){
    const created=configuration.createProduct({requestId:randomUUID(),name:item.name,categoryId:item.categoryId});
    if(!created.ok)throw Error('LA_SICILIA_MENU_IMPORT_FAILED');
    if(!configuration.updateProduct({...created.data,sellingPriceCents:item.sellingPriceCents,trackInventory:false,active:true}).ok)
     throw Error('LA_SICILIA_MENU_ACTIVATION_FAILED');
   }else if(!isNew&&matches.length===1&&matches[0]!.sellingPriceCents!==null&&matches[0]!.sellingPriceCents!==item.sellingPriceCents){
    if(!configuration.updateProduct({...matches[0]!,sellingPriceCents:item.sellingPriceCents}).ok)
     throw Error('LA_SICILIA_MENU_UPDATE_FAILED');
   }
  }
  db.prepare('INSERT INTO settings VALUES (?,?)').run(ownerMenuUpdate,'1');
 }).immediate();
}
function initializeDatabase(file:string,binding:OperationalDatabaseBinding,key:Buffer,includeMenu:boolean){
 const d=new Database(file);
 try{
  registerDynamicFunctions(d);d.pragma('synchronous=FULL');d.pragma('recursive_triggers=ON');
  d.transaction(()=>{
   d.exec('CREATE TABLE schema_migrations (version INTEGER PRIMARY KEY, applied_at TEXT NOT NULL) STRICT');
   const chain=[...migrations,{version:7,sql:dynamicMigrationSql},{version:8,sql:restorationMigrationSql},{version:9,sql:staffAttributionSql},{version:10,sql:governanceMigrationSql},{version:11,sql:categoryMigrationSql}];
   for(const item of chain){d.exec(item.sql);d.prepare('INSERT INTO schema_migrations VALUES (?,?)').run(item.version,new Date().toISOString());}
   d.prepare('INSERT INTO settings VALUES (?,?)').run(LOCAL_BINDING_SETTING,JSON.stringify(databaseProof(key,binding)));
   seedLaSiciliaDatabase(d);
   if(includeMenu){
    const repositories=createRepositories(d);
    const configuration=createConfigurationService(d,repositories,true);
    const result=createMenuImport(d,configuration)(confirmedMenu);
    if(!result.ok)throw Error('LA_SICILIA_MENU_IMPORT_FAILED');
    for(const product of repositories.listProducts()){
     if(product.sellingPriceCents===null)continue;
     if(!configuration.updateProduct({...product,trackInventory:false,active:true}).ok)throw Error('LA_SICILIA_MENU_ACTIVATION_FAILED');
    }
    d.prepare('INSERT INTO settings VALUES (?,?)').run(ownerMenuUpdate,'1');
   }
   inspectDatabase(d,true,'dynamic-v11');
  }).immediate();
 }finally{d.close();}
}
export function createOfflineRecoveryStage(root:string){
 const directory=path.join(checkedDir(root),'pending-'+randomUUID());
 fs.mkdirSync(directory);
 durableWrite(offlinePath(directory,recoveryMarker),path.basename(directory));
 return directory;
}
export function discardOfflineRecoveryStage(root:string,directory:string){
 if(path.dirname(directory)!==root||!/^pending-[a-f0-9-]{36}$/.test(path.basename(directory)))throw Error('FOX_LA_RECOVERY_CONTEXT');
 if(!stat(directory))return;
 checkedDir(directory);
 if(read(directory,recoveryMarker,128).toString('utf8')!==path.basename(directory))throw Error('FOX_LA_RECOVERY_CONTEXT');
 const permitted=new Set([recoveryMarker,'archive.bin',manifestFile,protectedKeyFile]);
 for(const base of [mainFile,staffFile])for(const suffix of ['','-wal','-shm','-journal'])permitted.add(base+suffix);
 const names=fs.readdirSync(directory);
 if(names.some(name=>!permitted.has(name)))throw Error('FOX_LA_RECOVERY_CONTEXT');
 const files=names.map(name=>offlinePath(directory,name,true));
 for(const file of files)if(path.basename(file)!==recoveryMarker)fs.unlinkSync(file);
 fs.unlinkSync(offlinePath(directory,recoveryMarker,true));fs.rmdirSync(directory);
}
/** Called only after obtaining the Electron single-instance lock, before any profile opens. */
export function clearInterruptedOfflineRecovery(root:string){
 checkedDir(root);
 for(const name of fs.readdirSync(root)){
  const directory=path.join(root,name);
  if(/^pending-[a-f0-9-]{36}$/.test(name)&&stat(directory)?.isDirectory()&&!stat(directory)?.isSymbolicLink()&&stat(path.join(directory,recoveryMarker)))discardOfflineRecoveryStage(root,directory);
 }
 const profile=path.join(root,profileDirectory);
 if(!stat(profile))return;
 checkedDir(profile);
 for(const name of fs.readdirSync(profile)){
  if(/^portable-(?:op|staff)-[a-f0-9-]{36}\.sqlite(?:-(?:wal|shm|journal))?$/.test(name))fs.unlinkSync(offlinePath(profile,name,true));
 }
}
export function offlineProfileExists(root:string){
 checkedDir(root);
 const dir=path.join(root,profileDirectory);
 if(stat(dir)){checkedDir(dir);return true;}
 if(fs.readdirSync(root).some(name=>!/^pending-[a-f0-9-]{36}$/.test(name)))throw Error('FOX_LA_OFFLINE_EXISTING_DATA');
 return false;
}
export async function setupOfflineProfile(root:string,protector:OfflineProtector,input:unknown){
 if(offlineProfileExists(root))throw Error('FOX_LA_OFFLINE_ALREADY_SETUP');
 if(!input||typeof input!=='object'||Object.keys(input).sort().join(',')!=='confirmPin,name,pin')throw Error('FOX_LA_OFFLINE_SETUP_INPUT');
 const {name,pin,confirmPin}=input as {name:unknown;pin:unknown;confirmPin:unknown};
 if(typeof name!=='string'||name.trim().length<1||name.trim().length>80||/[\u0000-\u001f\u007f]/.test(name)||pin!==confirmPin)throw Error('FOX_LA_OFFLINE_SETUP_INPUT');
 const credential=await enrollPin(pin);
 initializeOfflineProfile(root,protector,{name:name.trim(),credential});
}
export function setupOpenOfflineProfile(root:string,protector:OfflineProtector){
 initializeOfflineProfile(root,protector);
}
function initializeOfflineProfile(root:string,protector:OfflineProtector,initialOwner?:{name:string;credential:Awaited<ReturnType<typeof enrollPin>>}){
 if(offlineProfileExists(root))throw Error('FOX_LA_OFFLINE_ALREADY_SETUP');
 const dir=path.join(root,'pending-'+randomUUID()),key=randomBytes(32);
 const binding=bindingValue({businessId:randomUUID(),locationId:randomUUID(),databaseId:randomUUID(),deviceId:randomUUID(),databaseEpoch:1});
 try{
  fs.mkdirSync(dir);durableWrite(path.join(dir,protectedKeyFile),protector.protect(key).toString('base64'));
  initializeDatabase(path.join(dir,mainFile),binding,key,!initialOwner);
  const staff=new Database(path.join(dir,staffFile));try{
   staff.pragma('synchronous=FULL');
   staff.transaction(()=>{
    staff.exec(governanceStaffDdl);staff.prepare('INSERT INTO binding VALUES (?,2)').run(JSON.stringify(binding));
    staff.prepare("INSERT INTO attempts VALUES ('*',0,0,0)").run();
    if(initialOwner){
     const at=Date.now(),owner=randomUUID();
     const permissions=[...PERMISSIONS,...STAFF_PERMISSIONS].filter(permission=>!['printer.manage','receipt.copy','receipt.retry','receipt.queue'].includes(permission)).sort();
     staff.prepare("INSERT INTO staff VALUES (?,?,'OWNER',1,?,?,1,1,?,?)").run(owner,initialOwner.name,JSON.stringify(permissions),JSON.stringify(initialOwner.credential),at,at);
     staff.prepare("INSERT INTO events VALUES (?,?,'LOCAL_OWNER_INITIALIZED',?)").run(randomUUID(),owner,at);
    }
   }).immediate();
   validateStaffStore(staff,binding,2);
  }finally{staff.close();}
  publishProfile(root,dir,binding,key);
 }finally{key.fill(0);}
}
export function admitOfflineFiles(root:string,protector:OfflineProtector):OfflineFiles{
 const directory=checkedDir(path.join(checkedDir(root),profileDirectory));
 const bytes=read(directory,manifestFile,4096),manifest=JSON.parse(bytes.toString('utf8'));
 if(Object.keys(manifest).sort().join(',')!=='binding,edition,format,mac'||manifest.edition!==edition||manifest.format!==1)throw Error('FOX_LA_OFFLINE_PROFILE');
 const binding=bindingValue(manifest.binding),protectedKey=read(directory,protectedKeyFile,4096);
 const key=protector.unprotect(Buffer.from(protectedKey.toString('utf8'),'base64'));
 try{
  if(key.length!==32)throw Error('FOX_LA_OFFLINE_KEY');
  verify(key,'LA_OFFLINE_PROFILE_V1',{format:1,edition,binding},manifest.mac);
  const database=offlinePath(directory,mainFile),staff=offlinePath(directory,staffFile,true);
  const assertProfile=()=>{
   if(!read(directory,manifestFile,4096).equals(bytes)||!read(directory,protectedKeyFile,4096).equals(protectedKey))throw Error('FOX_LA_OFFLINE_PROFILE_CHANGED');
   for(const name of [mainFile,staffFile])for(const suffix of ['','-wal','-shm'])offlinePath(directory,name+suffix);
  };
  assertProfile();
  const security=new Database(staff,{readonly:true,fileMustExist:true});try{validateStaffStore(security,binding,2);}finally{security.close();}
  for(const name of [mainFile,'fox-restore-original.sqlite','fox-restore-stage.sqlite','fox-restore-journal.json','fox-restore-journal.json.next']){
   const file=offlinePath(directory,name);
   if(name.endsWith('.sqlite')){for(const suffix of ['-wal','-shm'])offlinePath(directory,name+suffix);if(stat(file))verifyDatabase(file,key,binding);}
  }
  recoverInterruptedRestore(directory,'dynamic-v11');
  verifyDatabase(database,key,binding);
  return {root,directory,database,staff,binding,key,assertProfile,verifyDatabase:filename=>verifyDatabase(filename,key,binding),databaseProof:()=>sign(key,'LA_OFFLINE_DATABASE_V1',binding)};
 }catch(error){key.fill(0);throw error;}
}
export function openOfflineContext(files:OfflineFiles):LocalOperationalContext{
 files.assertProfile();const db=new Database(files.database,{fileMustExist:true});
 try{
  inspectDatabase(db,false,'dynamic-v11');db.pragma('foreign_keys=ON');db.pragma('recursive_triggers=ON');
  db.pragma('busy_timeout=5000');db.pragma('journal_mode=WAL');db.pragma('synchronous=FULL');
  let active=true;
  const assertActive=()=>{if(!active||!db.open)throw Error('FOX_CONTEXT_RETIRED');files.assertProfile();};
  const value:LocalOperationalContext=Object.freeze({kind:'location',profile:'dynamic-v11',binding:files.binding,database:db,directory:files.directory,assertActive,
   run<T>(operation:()=>T):T{assertActive();const result=operation();if(result instanceof Promise)return result.then(value=>{assertActive();return value;},error=>{assertActive();throw error;}) as T;assertActive();return result;},
   retire(){active=false;},close(){active=false;if(db.open)db.close();files.key.fill(0);}
  });
  boundContexts.set(value,files);return value;
 }catch(error){db.close();files.key.fill(0);throw error;}
}

function publishProfile(root:string,dir:string,binding:OperationalDatabaseBinding,key:Buffer,checkpoint?:(point:string)=>void){
 const body={format:1,edition,binding};
 durableWrite(offlinePath(dir,manifestFile),JSON.stringify({...body,mac:sign(key,'LA_OFFLINE_PROFILE_V1',body)}));
 checkpoint?.('BEFORE_PUBLICATION');
 if(offlineProfileExists(root))throw Error('FOX_LA_OFFLINE_ALREADY_SETUP');
 fs.renameSync(dir,path.join(root,profileDirectory));
 const marker=offlinePath(path.join(root,profileDirectory),recoveryMarker);
 if(stat(marker))fs.unlinkSync(marker);
}
export async function publishRecoveredOfflineProfile(root:string,dir:string,protector:OfflineProtector,source:unknown,sourceProof:string,pin:string|null,checkpoint?:(point:string)=>void){
 if(path.dirname(dir)!==root||!/^pending-[a-f0-9-]{36}$/.test(path.basename(dir))||offlineProfileExists(root)||!/^[a-f0-9]{64}$/.test(sourceProof))throw Error('FOX_LA_RECOVERY_CONTEXT');
 const original=bindingValue(source),op=offlinePath(dir,mainFile,true),staff=offlinePath(dir,staffFile,true);
 if(readDatabaseProof(op,original)!==sourceProof)throw Error('FOX_LA_OFFLINE_AUTHENTICITY');
 const security=new Database(staff,{fileMustExist:true});
 let owner:{id:string;credential:string}|undefined;
 try{
  validateStaffStore(security,original,2);
  const keepShifts=pin===null&&hasConfiguredShifts(security);
  if(pin!==null){
   const candidates=security.prepare("SELECT id,credential FROM staff WHERE active=1 AND role='OWNER' ORDER BY id LIMIT 17").all() as {id:string;credential:string}[];
   if(candidates.length<1||candidates.length>16)throw Error('FOX_LA_RECOVERY_OWNER');
   for(const candidate of candidates)if(await verifyPin(pin,JSON.parse(candidate.credential))){
    if(owner)throw Error('FOX_LA_RECOVERY_OWNER');owner=candidate;
   }
   if(!owner)throw Error('FOX_LA_RECOVERY_OWNER');
  }
  const binding=bindingValue({...original,deviceId:randomUUID(),databaseEpoch:original.databaseEpoch+1}),key=randomBytes(32);
  try{
   const operational=new Database(op,{fileMustExist:true});
   try{
    registerDynamicFunctions(operational);operational.pragma('synchronous=FULL');operational.pragma('foreign_keys=ON');operational.pragma('recursive_triggers=ON');
    operational.prepare('UPDATE settings SET value=? WHERE key=?').run(JSON.stringify(databaseProof(key,binding)),LOCAL_BINDING_SETTING);
    operational.pragma('wal_checkpoint(TRUNCATE)');
   }finally{operational.close();}
   verifyDatabase(op,key,binding);
   checkpoint?.('OPERATIONAL_REBOUND');
   security.pragma('synchronous=FULL');security.pragma('foreign_keys=ON');security.pragma('recursive_triggers=ON');
   security.transaction(()=>{
    const now=Date.now();
    security.prepare('UPDATE binding SET identity=? WHERE version=2').run(JSON.stringify(binding));
    if(keepShifts)security.prepare('UPDATE staff SET active=0,revision=revision+1,updated_at=? WHERE active=1 AND id NOT IN (?,?)').run(now,...shiftIds);
    else security.prepare('UPDATE staff SET active=0,revision=revision+1,updated_at=? WHERE (? IS NULL OR id<>?) AND active=1').run(now,owner?.id??null,owner?.id??null);
    security.prepare('UPDATE attempts SET failures=0,next_at=0,last_at=0').run();
    security.prepare('INSERT INTO events VALUES (?,?,?,?)').run(randomUUID(),owner?.id??null,owner?'PORTABLE_OWNER_RECOVERY':'PORTABLE_LOCAL_RECOVERY',now);
   }).immediate();
   validateStaffStore(security,binding,2);
   security.pragma('wal_checkpoint(TRUNCATE)');security.close();
   durableWrite(offlinePath(dir,protectedKeyFile),protector.protect(key).toString('base64'));
   publishProfile(root,dir,binding,key,checkpoint);
  }finally{key.fill(0);}
 }finally{if(security.open)security.close();}
}
