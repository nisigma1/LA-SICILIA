import Database from 'better-sqlite3';
import {legacyStaffDdl} from './staffSchema';
import {validateStaffStore} from './staffStore';
import {createStaffGovernance} from './staffGovernance';
import {operationProjection,resourceKind} from './operationAudit';
import fs from 'node:fs';import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {assertTestDatabasePath} from '../database/safety';
import type {LocalOperationalContext} from '../main/localOperationalContext';
import {createAuthorization,type Authorization,type ActionAuthority} from '../main/authorization';
import {PERMISSIONS,STAFF_PERMISSIONS,ipcPolicy,knownPermission,type Permission} from '../main/permissions';
import {enrollPin,verifyPin,type PinVerifier} from './staffCredential';
import {hospitalityUuidV1} from '../../src/domain/hospitality';
import {qaProvisioningForContext} from '../main/provisioningGuard';
import {validateRegistry3,assertRegistryState,appendRegistrySeal,publishRegistryHead,installRegistry3StaffAdapter} from './registry3';
import {qaRecoveryForContext} from '../main/recoveryGuard';
import {validateRegistry4,assertRegistry4State,appendRegistry4Seal,publishRegistry4Head,installRegistry4StaffAdapter} from './registry4';
import {DATA_IPC} from '../../src/types/api';
import {offlineFilesForContext} from '../main/laOfflineProfile';
import {enrollLaShifts,hasConfiguredShifts,isShiftId,shifts} from './laShifts';
import {isCatalogMaintenance} from '../main/catalogMaintenance';

// QA infrastructure only. Imported by the isolated non-release main branch.
// This store is deliberately outside the operational DB/backup directory.
const ddl=legacyStaffDdl;
export interface QaStaffInput {id:string;name:string;role:'OWNER'|'MANAGER'|'WAITER';permissions:readonly Permission[];pin:string}
interface Staff {id:string;name:string;role:string;active:number;permissions:string;credential:string;revision:number;credential_version:number}
interface Attempt {failures:number;next_at:number;last_at:number}
export type SessionState='UNAUTHENTICATED'|'AUTHENTICATING'|'AUTHENTICATED'|'LOCKED'|'EXPIRED'|'LOGGED_OUT'|'REVOKED'|'CONTEXT_INVALIDATED';
function checkedFile(context:LocalOperationalContext):string{
 context.assertActive();
 const offline=offlineFilesForContext(context);if(offline)return offline.staff;
 if(process.env.NODE_ENV!=='test'||context.kind!=='location'||context.profile==='legacy-v6'||!context.binding)throw Error('FOX_STAFF_QA_ONLY');
 const root=path.dirname(path.dirname(context.directory));assertTestDatabasePath(path.join(root,'fox.sqlite'));
 for(const file of [root,path.join(root,'fox-staff-security.sqlite'),path.join(root,'fox-staff-security.sqlite-wal'),path.join(root,'fox-staff-security.sqlite-shm')]){
  if(fs.existsSync(file)){const s=fs.lstatSync(file);if(s.isSymbolicLink()||(!s.isDirectory()&&(!s.isFile()||s.nlink!==1)))throw Error('FOX_STAFF_PATH');}
 }
 return path.join(root,'fox-staff-security.sqlite');
}
function permissions(input:unknown):Permission[]{
 if(!Array.isArray(input)||input.length>PERMISSIONS.length+STAFF_PERMISSIONS.length||input.some(p=>!knownPermission(p)))throw Error('FOX_STAFF_POLICY');
 return [...new Set(input)] as Permission[];
}
function event(db:Database.Database,id:string|null,action:string,at:number){db.prepare('INSERT INTO events VALUES (?,?,?,?)').run(randomUUID(),id,action,at);}
function open(file:string):Database.Database{
 const db=new Database(file,{fileMustExist:true});try{db.pragma('journal_mode=WAL');db.pragma('synchronous=FULL');db.pragma('busy_timeout=5000');db.pragma('recursive_triggers=ON');db.pragma('foreign_keys=ON');return db;}catch(error){db.close();throw error;}
}
/** Trusted test provisioning, never renderer IPC; caller supplies individual secrets. */
export async function provisionQaStaffStore(context:LocalOperationalContext,inputs:readonly QaStaffInput[]):Promise<void>{
 if(context.profile==='dynamic-v10'||context.profile==='dynamic-v11')throw Error('FOX_STAFF_EXPLICIT_UPGRADE_REQUIRED');
 const file=checkedFile(context);if(fs.existsSync(file)||!inputs.length||inputs.length>100)throw Error('FOX_STAFF_INITIALIZATION');
 const records:(QaStaffInput&{credential:PinVerifier})[]=[];
 for(const i of inputs){
  if(!hospitalityUuidV1(i.id)||!i.name.trim()||i.name.length>80||!['OWNER','MANAGER','WAITER'].includes(i.role))throw Error('FOX_STAFF_INPUT');
  records.push({...i,permissions:permissions(i.permissions),credential:await enrollPin(i.pin)});
 }
 context.assertActive();const fd=fs.openSync(file,'wx',0o600);fs.closeSync(fd);
 const db=open(file);try{db.transaction(()=>{db.exec(ddl);db.prepare('INSERT INTO binding VALUES (?,1)').run(JSON.stringify(context.binding));
  db.prepare('INSERT INTO attempts VALUES (?,0,0,0)').run('*');const now=Date.now();
  for(const r of records){db.prepare('INSERT INTO staff VALUES (?,?,?,?,?,?,1,1,?,?)').run(r.id,r.name,r.role,1,JSON.stringify(r.permissions),JSON.stringify(r.credential),now,now);event(db,r.id,'QA_PROVISIONED',now);}
 }).immediate();}finally{db.close();}
}
export function openQaStaff(context:LocalOperationalContext,options:{idleMs?:number;wall?:()=>number;monotonic?:()=>number;captureProduct?:(channel:string)=>()=>void;localOpenAccess?:boolean;laShiftAccess?:boolean;laReceiptPrinting?:boolean}={}){
 const localOpenAccess=options.localOpenAccess===true,laShiftAccess=options.laShiftAccess===true;
 if(((localOpenAccess||laShiftAccess)&&!offlineFilesForContext(context))||(localOpenAccess&&laShiftAccess))throw Error('FOX_AUTH_DENIED');
 const file=checkedFile(context);if(!fs.existsSync(file))throw Error('FOX_STAFF_STORE_MISSING');
 const db=open(file);
 const governanceProfile=context.profile==='dynamic-v10'||context.profile==='dynamic-v11';
 const provisioned=qaProvisioningForContext(context),recovered=qaRecoveryForContext(context),storageCurrent=()=>{if(provisioned)assertRegistryState(db,provisioned);if(recovered)assertRegistry4State(db,recovered);};
 try{
  if(provisioned){validateRegistry3(db,context.binding!,provisioned);storageCurrent();installRegistry3StaffAdapter(db);}else if(recovered){validateRegistry4(db,context.binding!,recovered);storageCurrent();installRegistry4StaffAdapter(db);}else validateStaffStore(db,context.binding!,governanceProfile?2:1);
  if((localOpenAccess||laShiftAccess)&&hasConfiguredShifts(db)&&localOpenAccess)throw Error('FOX_AUTH_DENIED');
 }catch(error){db.close();throw error;}
 if(governanceProfile)db.transaction(()=>{
  const pending=db.prepare("SELECT * FROM security_external_audit r WHERE phase='REQUEST' AND NOT EXISTS (SELECT 1 FROM security_external_audit e WHERE e.correlation_id=r.correlation_id AND e.phase IN ('RESULT','RECOVERY'))").all() as Record<string,string|number>[];
  for(const row of pending)db.prepare('INSERT INTO security_external_audit VALUES (?,?,?,?,?,?,?,?,?,?,?,?)').run(randomUUID(),row.correlation_id!,row.actor_id!,row.actor_name!,row.actor_revision!,row.credential_version!,row.session_generation!,row.location_id!,row.action!,'RECOVERY','UNKNOWN',Date.now());
 }).immediate();
 const wall=options.wall??Date.now,mono=options.monotonic??(()=>performance.now()),idleMs=options.idleMs??900000;
 if(![300000,900000].includes(idleMs)){db.close();throw Error('FOX_STAFF_POLICY');}
 const initialMono=mono(),high=(db.prepare('SELECT MAX(last_at) n FROM attempts').get() as {n:number}).n;
 const initialClock=Math.max(wall(),high);let lastLogical=initialClock,lastMono=initialMono;
 const logical=()=>{const current=mono();lastLogical=Math.max(wall(),lastLogical+Math.max(0,current-lastMono));lastMono=current;return lastLogical;};
 const authNow=()=>initialClock+Math.max(0,mono()-initialMono);
 const authority=createAuthorization(context,authNow);let state:SessionState='UNAUTHENTICATED',generation=0,busy=false,closed=false,viewId=randomUUID();
 let session:{id:string;revision:number;credentialVersion:number;started:number;activity:number;name:string;permissions:Permission[]}|undefined;
 const localActor=localOpenAccess?{id:context.binding!.deviceId,name:'Pajisja lokale LA SICILIA',revision:1,credentialVersion:1}:undefined;
 const localCapabilities=localActor?permissions(PERMISSIONS.filter(p=>!['printer.manage','receipt.copy','receipt.retry','receipt.queue'].includes(p))):[];
 if(localActor){
  const at=Date.now(),role='LOCAL_DEVICE',credential='{}',caps=JSON.stringify(localCapabilities);
  // External audit refers to the existing staff table. Store a non-login
  // device identity there to preserve its foreign key without an account.
  try{db.transaction(()=>{
   const {locationId}=context.binding!;
   db.prepare("UPDATE staff SET role=?,name=?,credential=? WHERE id=? AND name='LA SICILIA' AND role='OWNER' AND active=0 AND revision=1 AND credential_version=1 AND permissions=?").run(role,localActor.name,credential,locationId,caps);
   db.prepare("INSERT OR IGNORE INTO staff VALUES (?,?,?,0,?,?,1,1,?,?)").run(localActor.id,localActor.name,role,caps,credential,at,at);
   const row=db.prepare('SELECT role,active,credential FROM staff WHERE id=?').get(localActor.id) as Pick<Staff,'role'|'active'|'credential'>;
   if(row.role!==role||row.active!==0||row.credential!==credential)throw Error('FOX_AUTH_DENIED');
  }).immediate();}catch(error){db.close();throw error;}
  generation=1;
 }
 function admitLocalDevice(channel:string):ActionAuthority{
  const policy=ipcPolicy(channel);
  if(!localActor||!policy||policy.permissions.some(permission=>!localCapabilities.includes(permission)))throw Error('FOX_AUTH_DENIED');
  return Object.freeze({operatorId:null,generation,has:(permission:Permission)=>localCapabilities.includes(permission),assertCurrent:check});
 }
 const invalidate=(next:SessionState)=>{generation++;viewId=randomUUID();authority.reset();session=undefined;state=next;};
 const read=(id:string)=>db.prepare('SELECT * FROM staff WHERE id=?').get(id) as Staff|undefined;
 function reserveAttempt(staffId:string,now:number):number {
  return db.transaction(()=>{
   const global=db.prepare("SELECT * FROM attempts WHERE id='*'").get() as Attempt;
   const own=db.prepare('SELECT * FROM attempts WHERE id=?').get(staffId) as Attempt|undefined;
   const wait=Math.max(global.next_at,own?.next_at??0)-now;if(wait>0)return wait;
   db.prepare("UPDATE attempts SET next_at=?,last_at=? WHERE id='*'").run(now+1000,now);
   if(read(staffId)){const failures=(own?.failures??0)+1,delay=failures>=5?Math.min(60000,1000*2**Math.min(6,failures-5)):1000;
    db.prepare('INSERT INTO attempts VALUES (?,?,?,?) ON CONFLICT(id) DO UPDATE SET failures=excluded.failures,next_at=excluded.next_at,last_at=excluded.last_at').run(staffId,failures,now+delay,now);}
   return 0;
  }).immediate();
 }
 async function stepUp(pin:string,grant:ActionAuthority){
  grant.assertCurrent();if(busy)throw Error('FOX_STAFF_BUSY');busy=true;const actor=read(session!.id)!;
  try{
   if(reserveAttempt(actor.id,Math.floor(logical())))throw Error('FOX_STAFF_DELAY');
   const correct=await verifyPin(pin,JSON.parse(actor.credential));grant.assertCurrent();
   if(!correct)throw Error('FOX_AUTH_DENIED');
   db.prepare('UPDATE attempts SET failures=0 WHERE id=?').run(actor.id);
  }finally{busy=false;}
 }
 function check(){
  if(closed)throw Error('FOX_AUTH_DENIED');
  storageCurrent();
  try{context.assertActive();}catch{invalidate('CONTEXT_INVALIDATED');throw Error('FOX_AUTH_DENIED');}
  try{options.captureProduct?.('fox:staff:login')?.();}catch{invalidate('LOCKED');throw Error('FOX_AUTH_DENIED');}
  if(localActor)return;
  if(!session)throw Error('FOX_AUTH_DENIED');
  if(mono()-session.activity>=idleMs||mono()-session.started>=8*60*60*1000){invalidate('EXPIRED');throw Error('FOX_AUTH_DENIED');}
  const r=read(session.id);if(!r||r.active!==1||r.revision!==session.revision||r.credential_version!==session.credentialVersion){invalidate('REVOKED');throw Error('FOX_AUTH_DENIED');}
 }
 function auditedMutation<T>(channel:string,args:readonly unknown[],operation:()=>T,actor:{id:string;name:string;revision:number;credentialVersion:number},captured:number):T{
  if(context.profile!=='dynamic-v9'&&!governanceProfile)throw Error('FOX_STAFF_ATTRIBUTION_SCHEMA');
  return context.database.transaction(()=>{
   check();if(generation!==captured)throw Error('FOX_AUTH_DENIED');
   if(channel==='fox:products:create'||channel==='fox:products:import-menu'||channel==='fox:categories:change'||channel.startsWith('fox:onboarding:'))assertCatalogOwner(channel);
   const draft=channel==='fox:orders:submit-draft',menuImport=channel==='fox:products:import-menu';
   const requestChannel=draft||menuImport||channel==='fox:products:create'||channel==='fox:categories:change'||channel==='fox:onboarding:complete';
   const createRequest=requestChannel&&args[0]&&typeof args[0]==='object'?(args[0] as {requestId?:unknown}).requestId:undefined;
   const alreadyAudited=typeof createRequest==='string'&&requestChannel?context.database.prepare('SELECT o.resource_id,o.location_id FROM security_operation_audit a JOIN operation_attributions o ON o.id=a.attribution_id WHERE a.correlation_id=? AND o.action=?').get(createRequest,channel) as {resource_id:string;location_id:string}|undefined:undefined;
   const onboardingCompleteBefore=channel==='fox:onboarding:complete'&&Boolean(context.database.prepare("SELECT 1 FROM settings WHERE key='fox_onboarding_completion_v1'").get());
   const requestCategory=channel==='fox:categories:change'&&args[0]&&typeof args[0]==='object'?(args[0] as {id?:unknown}).id:undefined;
   const categoryBefore=typeof requestCategory==='string'?context.database.prepare('SELECT id,name,active,revision FROM categories WHERE id=?').get(requestCategory):undefined;
   const before=governanceProfile?{...operationProjection(context.database,channel,args),...(channel==='fox:categories:change'?{category:categoryBefore??null}:{})}:undefined;
   const result=operation();if(result instanceof Promise)throw Error('FOX_STAFF_ASYNC_TRANSACTION');
   check();if(generation!==captured)throw Error('FOX_AUTH_DENIED');
   if(alreadyAudited&&result&&typeof result==='object'&&'ok' in result&&result.ok===true){
    const data=(result as {data?:{id?:unknown}}).data;
    const expected=menuImport?createRequest:draft?(args[0] as {tableId?:unknown}).tableId:channel==='fox:onboarding:complete'?createRequest:data?.id;
    if(expected!==alreadyAudited.resource_id||alreadyAudited.location_id!==context.binding!.locationId)throw Error('FOX_CATALOG_CREATE_AUDIT_MISMATCH');
   }
   if(!alreadyAudited&&!onboardingCompleteBefore&&(!result||typeof result!=='object'||!('ok' in result)||result.ok!==false)){
    const request=args[0]&&typeof args[0]==='object'?args[0] as Record<string,unknown>:undefined;
    const output=result&&typeof result==='object'?result as {id?:unknown;data?:{id?:unknown;order?:{id?:unknown}}}:undefined;
    const resource=menuImport?createRequest:draft?request?.tableId:governanceProfile?[request?.orderId,request?.id,request?.productId,output?.data?.order?.id,output?.data?.id,output?.id,request?.tableId,request?.requestId,channel==='fox:receipts:save-settings'?'receipt_settings':undefined].find(v=>typeof v==='string'):request?[request.orderId,request.id,request.productId,request.tableId,output?.data?.id,output?.data?.order?.id,request.requestId].find(v=>typeof v==='string'):undefined;
    const attribution=randomUUID();
    context.database.prepare('INSERT INTO operation_attributions VALUES (?,?,?,?,?,?,?,?,?)').run(attribution,actor.id,actor.name,actor.revision,actor.credentialVersion,context.binding!.locationId,channel,typeof resource==='string'?resource:null,new Date().toISOString());
    const after=governanceProfile?operationProjection(context.database,channel,args):undefined;
    const creation=channel==='fox:products:create'?context.database.prepare('SELECT id,category_id,active,selling_price_cents,purchase_cost_cents,track_inventory FROM products WHERE id=?').get(typeof resource==='string'?resource:''):undefined;
    const category=channel==='fox:categories:change'?context.database.prepare('SELECT id,name,active,revision FROM categories WHERE id=?').get(typeof resource==='string'?resource:''):undefined;
    if(governanceProfile)context.database.prepare('INSERT INTO security_operation_audit VALUES (?,?,?,?,?,?,?,?)').run(randomUUID(),attribution,typeof createRequest==='string'?createRequest:randomUUID(),captured,resourceKind(channel),'SUCCEEDED',JSON.stringify(before),JSON.stringify(category?{...after,category}:creation?{...after,product:creation}:after));
   }
   return result;
  }).immediate();
 }
 // Same trusted-record OWNER check used by governance/upgrade and local QA setup.
 const isCatalogAdministrator=()=>localOpenAccess||Boolean(session&&(laShiftAccess?isShiftId(session.id):read(session.id)?.role==='OWNER'));
 function assertPortableOwner(){if(!offlineFilesForContext(context)||!isCatalogAdministrator())throw Error('FOX_AUTH_DENIED');}
 function assertCatalogOwner(channel='fox:products:create'){check();if(!governanceProfile||((channel==='fox:categories:change'||channel.startsWith('fox:onboarding:'))&&context.profile!=='dynamic-v11')||!isCatalogAdministrator())throw Error('FOX_AUTH_DENIED');}
 const authorization:Authorization=Object.freeze({context,admit(channel:string,args:readonly unknown[]){check();const admitted=localActor?admitLocalDevice(channel):authority.authorization.admit(channel,args),product=options.captureProduct?.(channel);const captured=generation,actor=localActor??session!;
  if(channel===DATA_IPC.backupPortable)assertPortableOwner();
  if(channel!=='fox:categories:upgrade'&&isCatalogMaintenance(context))throw Error('FOX_DATA_MAINTENANCE');
  if(channel==='fox:products:create'||channel==='fox:products:import-menu'||channel==='fox:categories:change'||channel.startsWith('fox:onboarding:'))assertCatalogOwner(channel);
  // Background refreshes cannot silently keep a staff session alive forever.
  if(session&&/orders:(get-for-table|add-product|increment-item|decrement-item|remove-item|submit-draft|complete)$/.test(channel))session.activity=mono();
  return Object.freeze({...admitted,assertCurrent(){check();if(captured!==generation)throw Error('FOX_AUTH_DENIED');if(channel!=='fox:categories:upgrade'&&isCatalogMaintenance(context))throw Error('FOX_DATA_MAINTENANCE');admitted.assertCurrent();if(channel===DATA_IPC.backupPortable)assertPortableOwner();if(channel==='fox:products:create'||channel==='fox:products:import-menu'||channel==='fox:categories:change'||channel.startsWith('fox:onboarding:'))assertCatalogOwner(channel);product?.();},...(governanceProfile&&['fox:receipts:save-settings','fox:receipts:test','fox:receipts:copy','fox:receipts:retry'].includes(channel)?{commitLocal<T>(operation:()=>T){if(isCatalogMaintenance(context))throw Error('FOX_DATA_MAINTENANCE');admitted.assertCurrent();product?.();return auditedMutation(channel,args,operation,actor,captured);}}:{})});
 },execute<T>(channel:string,args:readonly unknown[],operation:()=>T):T{
  check();const actor=localActor??session!,captured=generation;
  if(channel!=='fox:categories:upgrade'&&isCatalogMaintenance(context))throw Error('FOX_DATA_MAINTENANCE');
  const mutations=['fox:layout:publish','fox:orders:add-product','fox:orders:increment-item','fox:orders:decrement-item','fox:orders:remove-item','fox:orders:submit-draft','fox:orders:complete','fox:products:update','fox:inventory:add-supply','fox:settings:business-name','fox:reports:restart-sales','fox:finance:expense','fox:finance:loss','fox:finance:cash-close','fox:finance:cash-movement','fox:reservations:reserve','fox:reservations:arrive','fox:reservations:cancel','fox:onboarding:complete'];
  if(channel!=='fox:products:create'&&channel!=='fox:products:import-menu'&&channel!=='fox:categories:change'&&!mutations.includes(channel)){
   const external=['fox:data:backup',DATA_IPC.backupPortable,'fox:data:restore','fox:receipts:save-settings','fox:receipts:test','fox:receipts:copy','fox:receipts:retry',...(governanceProfile?['fox:data:copy-diagnostics']:[])];
   if(!external.includes(channel))return operation();
   if(governanceProfile){
    const correlation=randomUUID(),action=({'fox:data:backup':'BACKUP',[DATA_IPC.backupPortable]:'BACKUP','fox:data:restore':'RESTORE','fox:data:copy-diagnostics':'DIAGNOSTICS_EXPORT','fox:receipts:save-settings':'PRINTER_SETTINGS','fox:receipts:test':'PRINT_TEST','fox:receipts:copy':'PRINT_COPY','fox:receipts:retry':'PRINT_RETRY'} as Record<string,string>)[channel]!;
    const append=(phase:string,outcome:string)=>db.prepare('INSERT INTO security_external_audit VALUES (?,?,?,?,?,?,?,?,?,?,?,?)').run(randomUUID(),correlation,actor.id,actor.name,actor.revision,actor.credentialVersion,captured,context.binding!.locationId,action,phase,outcome,Math.floor(logical()));
    append('REQUEST','REQUESTED');
    const completed=(value:unknown)=>{const r=value as {ok?:boolean;cancelled?:boolean;data?:{saved?:boolean}}|undefined;append('RESULT',r?.cancelled?'CANCELLED':r?.ok===false||r?.data?.saved===false?'FAILED':r?.ok===true&&!action.startsWith('PRINT_')?'CONFIRMED':'UNKNOWN');return value;};
    try{const value=operation();return (value instanceof Promise?value.then(completed,error=>{append('RESULT','UNKNOWN');throw error;}):completed(value)) as T;}
    catch(error){if(!db.prepare("SELECT 1 FROM security_external_audit WHERE correlation_id=? AND phase='RESULT'").get(correlation))append('RESULT','UNKNOWN');throw error;}
   }
   event(db,actor.id,'ADMITTED:'+channel,Math.floor(logical()));
   const result=operation();
   const completed=(value:unknown)=>{event(db,actor.id,'FINISHED:'+channel,Math.floor(logical()));return value;};
   return (result instanceof Promise?result.then(completed):completed(result)) as T;
  }
  return auditedMutation(channel,args,operation,actor,captured);
 }});
 function status(){if(session)try{check();}catch{}return {state,viewId,staff:session?{id:session.id,name:session.name,permissions:[...session.permissions]}:null};}
 async function login(input:unknown):Promise<{ok:true}|{ok:false;code:'BUSY'|'DELAY'|'INVALID'|'CANCELLED'|'UNAVAILABLE';retryAfterMs?:number}>{
  if(localOpenAccess)throw Error('FOX_AUTH_DENIED');
  if(!input||typeof input!=='object'||Array.isArray(input)||Object.keys(input).sort().join(',')!=='pin,staffId')throw Error('FOX_AUTH_INPUT');
  const {staffId,pin}=input as {staffId:unknown;pin:unknown};if(typeof staffId!=='string'||staffId.length>80||typeof pin!=='string'||!(laShiftAccess?/^\d{4}$/:/^\d{6,8}$/).test(pin))throw Error('FOX_AUTH_INPUT');
  if(closed)throw Error('FOX_AUTH_DENIED');context.assertActive();if(busy)return {ok:false,code:'BUSY'};
  invalidate('AUTHENTICATING');const captured=generation;busy=true;
  try{
   storageCurrent();const product=options.captureProduct?.('fox:staff:login');product?.();
   const now=Math.floor(logical()),r=laShiftAccess&&!isShiftId(staffId)?undefined:read(staffId);
   const reserve=db.transaction(()=>{
    const global=db.prepare("SELECT * FROM attempts WHERE id='*'").get() as Attempt;
    const own=db.prepare('SELECT * FROM attempts WHERE id=?').get(staffId) as Attempt|undefined;
    const wait=Math.max(global.next_at,own?.next_at??0)-now;if(wait>0)return wait;
    db.prepare("UPDATE attempts SET next_at=?,last_at=? WHERE id='*'").run(now+1000,now);
    if(r){const failures=(own?.failures??0)+1,delay=failures>=5?Math.min(60000,1000*2**Math.min(6,failures-5)):1000;
     db.prepare('INSERT INTO attempts VALUES (?,?,?,?) ON CONFLICT(id) DO UPDATE SET failures=excluded.failures,next_at=excluded.next_at,last_at=excluded.last_at').run(staffId,failures,now+delay,now);}
    return 0;
   }).immediate();
   if(reserve){state='LOCKED';return {ok:false,code:'DELAY',retryAfterMs:reserve};}
   const dummy={version:1,algorithm:'scrypt',parameters:{N:131072,r:8,p:1,keyLength:32},salt:'0'.repeat(32),verifier:'0'.repeat(64)};
   const correct=await verifyPin(pin,r?.credential&&r.role!=='LOCAL_DEVICE'?JSON.parse(r.credential):dummy,laShiftAccess);
   if(closed||captured!==generation)return {ok:false,code:'CANCELLED'};
   context.assertActive();storageCurrent();product?.();const current=read(staffId);
   if(!correct||!r||!current||current.active!==1||current.revision!==r.revision||current.credential_version!==r.credential_version){state='UNAUTHENTICATED';event(db,r?.id??null,'LOGIN_DENIED',Math.floor(logical()));return {ok:false,code:'INVALID'};}
   const caps=permissions(JSON.parse(current.permissions));
   if(laShiftAccess&&options.laReceiptPrinting&&isShiftId(staffId)){
    for(const capability of ['printer.manage','receipt.copy','receipt.retry','receipt.queue'] as const){
     if(!caps.includes(capability))caps.push(capability);
    }
   }
   db.transaction(()=>{db.prepare('UPDATE attempts SET failures=0 WHERE id=?').run(staffId);event(db,staffId,'LOGIN',Math.floor(logical()));}).immediate();
   authority.replace({operatorId:staffId,locationId:context.binding!.locationId,permissions:caps,expiresAt:authNow()+8*60*60*1000});
   session={id:staffId,revision:current.revision,credentialVersion:current.credential_version,started:mono(),activity:mono(),name:current.name,permissions:caps};state='AUTHENTICATED';return {ok:true};
  }catch{if(!closed)invalidate('LOCKED');return {ok:false,code:'UNAVAILABLE'};}finally{busy=false;}
 }
 const governance=createStaffGovernance({context,db,authorization,stepUp,now:()=>Math.floor(logical()),...(provisioned?{seal:()=>appendRegistrySeal(db,provisioned),published:()=>publishRegistryHead(db,provisioned)}:recovered?{seal:()=>appendRegistry4Seal(db,recovered),published:()=>publishRegistry4Head(db,recovered)}:{}),actor(){check();const r=read(session!.id)!;return {id:r.id,name:r.name,role:r.role,revision:r.revision,credentialVersion:r.credential_version,generation};}});
 async function enrollShifts(input:unknown){
  if(!laShiftAccess||closed||busy||session)throw Error('FOX_AUTH_DENIED');
  const currentGeneration=generation;
  busy=true;
  try{
   await enrollLaShifts(db,input,()=>{
    context.assertActive();
    if(closed||generation!==currentGeneration)throw Error('FOX_AUTH_DENIED');
   });
   return {ok:true} as const;
  }finally{busy=false;}
 }
 return {authorization,status,login,governance,enrollShifts,logout(){if(localActor)throw Error('FOX_AUTH_DENIED');invalidate('LOGGED_OUT');},
  admitCatalogUpgrade(){check();const grant=authorization.admit('fox:categories:upgrade',[]);assertCatalogOwner();
   if(provisioned||recovered)throw Error('FOX_CATALOG_LOCAL_QA_ONLY');
   return {file,assertCurrent:()=>{grant.assertCurrent();assertCatalogOwner();}};
  },
  // Main-only offline maintenance admission. Never exposed by preload/IPC.
  admitUpgrade(){check();const grant=authorization.admit('fox:staff:upgrade',[]),actor=read(session!.id);
   if(context.profile!=='dynamic-v9'||actor?.role!=='OWNER')throw Error('FOX_AUTH_DENIED');
   return {file,actor:{id:actor.id,revision:actor.revision,credentialVersion:actor.credential_version,generation},assertCurrent:()=>grant.assertCurrent()};
  },
  list(){context.assertActive();storageCurrent();if(closed)throw Error('FOX_AUTH_DENIED');
   if(laShiftAccess)return hasConfiguredShifts(db)?shifts.map(({id,name})=>({id,name})):[];
   return db.prepare("SELECT id,name FROM staff WHERE active=1 AND role<>'LOCAL_DEVICE' ORDER BY name,id").all() as {id:string;name:string}[];},
  // This administration object is test/main-owned and MUST NEVER be put on IPC.
  admin:{update(id:string,change:{active?:boolean;permissions?:readonly Permission[];role?:'OWNER'|'MANAGER'|'WAITER'}){
   if(governanceProfile)throw Error('FOX_STAFF_USE_GOVERNANCE');
   checkedFile(context);if(closed||!read(id)||!Object.keys(change).length||Object.keys(change).some(k=>!['active','permissions','role'].includes(k))||(change.active!==undefined&&typeof change.active!=='boolean')||(change.role!==undefined&&(!['OWNER','MANAGER','WAITER'].includes(change.role)||change.permissions===undefined)))throw Error('FOX_STAFF_INPUT');
   const caps=change.permissions===undefined?undefined:permissions(change.permissions);
   db.transaction(()=>{db.prepare('UPDATE staff SET active=COALESCE(?,active),permissions=COALESCE(?,permissions),role=COALESCE(?,role),revision=revision+1,updated_at=? WHERE id=?').run(change.active===undefined?null:Number(change.active),caps?JSON.stringify(caps):null,change.role??null,Math.floor(logical()),id);event(db,id,'QA_POLICY_CHANGED',Math.floor(logical()));}).immediate();
   if(session?.id===id)invalidate('REVOKED');
  },async rotatePin(id:string,pin:unknown){
   if(governanceProfile)throw Error('FOX_STAFF_USE_GOVERNANCE');
   checkedFile(context);if(closed)throw Error('FOX_AUTH_DENIED');const before=read(id);if(!before)throw Error('FOX_STAFF_INPUT');
   const credential=await enrollPin(pin);checkedFile(context);if(closed)throw Error('FOX_AUTH_DENIED');
   db.transaction(()=>{const current=read(id);if(!current||current.revision!==before.revision)throw Error('FOX_STAFF_REVISION');
    db.prepare('UPDATE staff SET credential=?,credential_version=credential_version+1,revision=revision+1,updated_at=? WHERE id=?').run(JSON.stringify(credential),Math.floor(logical()),id);event(db,id,'QA_CREDENTIAL_CHANGED',Math.floor(logical()));
   }).immediate();if(session?.id===id)invalidate('REVOKED');
  }},
  close(){if(closed)return;invalidate('CONTEXT_INVALIDATED');closed=true;db.close();},
 };
}
