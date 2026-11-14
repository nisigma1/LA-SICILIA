import type Database from 'better-sqlite3';import {randomUUID} from 'node:crypto';
import {enrollPin} from './staffCredential';
import type {LocalOperationalContext} from '../main/localOperationalContext';
import type {Authorization,ActionAuthority} from '../main/authorization';
import {STAFF_PERMISSIONS,knownPermission,type Permission} from '../main/permissions';
import {GOVERNANCE_IPC,type GovernanceRequest,type StaffSummary} from '../../src/domain/governance';
import {hospitalityUuidV1} from '../../src/domain/hospitality';
interface Row {id:string;name:string;role:string;active:number;permissions:string;revision:number;credential_version:number}
export interface StaffActor {id:string;name:string;revision:number;credentialVersion:number;generation:number;role:string}
const adminCaps:readonly Permission[]=['staff.read','staff.create','staff.policy','staff.credentials','security.audit.read'];
const summary=(r:Row)=>({id:r.id,name:r.name,role:r.role as StaffSummary['role'],active:r.active===1,revision:r.revision,cashCheckout:(JSON.parse(r.permissions) as string[]).includes('checkout.cash'),permissions:JSON.parse(r.permissions) as string[]});
const safe=(r:Row|undefined)=>r?{...summary(r),permissions:JSON.parse(r.permissions) as string[]}:{};
const actions=['CREATE','STATUS','POLICY','CREDENTIAL_ROTATE','RECOVER'] as const;
function input(value:unknown):GovernanceRequest {
 if(!value||typeof value!=='object'||Object.getPrototypeOf(value)!==Object.prototype)throw Error('FOX_STAFF_INPUT');
 const r=value as GovernanceRequest;
 if(!actions.includes(r.action)||!hospitalityUuidV1(r.requestId)||!hospitalityUuidV1(r.targetId)||!Number.isSafeInteger(r.expectedRevision)||r.expectedRevision<0||typeof r.currentPin!=='string'||!/^\d{6,8}$/.test(r.currentPin))throw Error('FOX_STAFF_INPUT');
 const fields={CREATE:['name','role','permissions','pin'],STATUS:['active'],POLICY:['role','permissions',...(Object.hasOwn(r,'name')?['name']:[])],CREDENTIAL_ROTATE:['pin'],RECOVER:['pin']}[r.action];
 const expected=['action','requestId','targetId','expectedRevision','currentPin',...fields].sort();
 if(Object.keys(r).sort().join(',')!==expected.join(','))throw Error('FOX_STAFF_INPUT');
 if(r.action==='CREATE'&&r.expectedRevision!==0)throw Error('FOX_STAFF_INPUT');
 if(fields.includes('name')&&(typeof r.name!=='string'||r.name!==r.name.trim()||!r.name||r.name.length>80||/[\u0000-\u001f\u007f]/.test(r.name)))throw Error('FOX_STAFF_INPUT');
 if(r.action!=='CREATE'&&r.expectedRevision<1)throw Error('FOX_STAFF_INPUT');
 if(fields.includes('pin')&&(typeof r.pin!=='string'||!/^\d{6,8}$/.test(r.pin)))throw Error('FOX_STAFF_INPUT');
 if(fields.includes('active')&&typeof r.active!=='boolean')throw Error('FOX_STAFF_INPUT');
 if(fields.includes('role')){
  if(!['OWNER','MANAGER','WAITER'].includes(r.role!)||!Array.isArray(r.permissions)||r.permissions.some(p=>!knownPermission(p))||new Set(r.permissions).size!==r.permissions.length)throw Error('FOX_STAFF_POLICY');
  if(r.role!=='OWNER'&&r.permissions.some(p=>(STAFF_PERMISSIONS as readonly string[]).includes(p)))throw Error('FOX_STAFF_POLICY');
  if(r.role==='OWNER'&&adminCaps.some(p=>!r.permissions!.includes(p)))throw Error('FOX_STAFF_POLICY');
 }
 return r;
}
export function createStaffGovernance(deps:{context:LocalOperationalContext;db:Database.Database;authorization:Authorization;actor():StaffActor;stepUp(pin:string,grant:ActionAuthority):Promise<void>;now():number;seal?():void;published?():void}){
 const {context,db,authorization}=deps;let busy=false;
 function admit(channel:string,args:readonly unknown[]){if(context.profile!=='dynamic-v10'&&context.profile!=='dynamic-v11')throw Error('FOX_STAFF_GOVERNANCE_SCHEMA');const grant=authorization.admit(channel,args),actor=deps.actor();if(actor.role!=='OWNER')throw Error('FOX_AUTH_DENIED');return {grant,actor};}
 const read=(id:string)=>db.prepare('SELECT id,name,role,active,permissions,revision,credential_version FROM staff WHERE id=?').get(id) as Row|undefined;
 function audit(r:GovernanceRequest,a:StaffActor,outcome:'SUCCEEDED'|'DENIED'|'FAILED',reason:string,before:object,after:object){
  const insert=()=>db.prepare('INSERT INTO staff_admin_audit VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)').run(randomUUID(),r.requestId,outcome==='SUCCEEDED'?r.requestId:null,a.id,a.name,a.revision,a.credentialVersion,a.generation,context.binding!.locationId,r.targetId,r.action,outcome,reason,JSON.stringify(before),JSON.stringify(after),deps.now());
  if(deps.seal&&!db.inTransaction){db.transaction(()=>{insert();deps.seal!();}).immediate();deps.published?.();}else insert();
 }
 return {
  list():StaffSummary[]{const {grant}=admit(GOVERNANCE_IPC.list,[]);const rows=db.prepare('SELECT id,name,role,active,permissions,revision,credential_version FROM staff ORDER BY name,id').all() as Row[];grant.assertCurrent();return rows.map(summary);},
  audit(){const {grant}=admit(GOVERNANCE_IPC.audit,[]);const rows=db.prepare('SELECT * FROM staff_admin_audit ORDER BY at,rowid').all();grant.assertCurrent();return rows;},
  async change(value:unknown):Promise<{ok:true}>{
   // Reject unknown fields before retaining any request data. No caller actor,
   // location, credential verifier or arbitrary JSON can enter an audit event.
   const r=input(value),{grant,actor}=admit(GOVERNANCE_IPC.change,[value]);
   const required:readonly Permission[]=r.action==='CREATE'?['staff.create','staff.policy']:r.action==='RECOVER'?['staff.credentials','staff.policy']:r.action==='STATUS'||r.action==='POLICY'?['staff.policy']:['staff.credentials'];
   if(required.some(capability=>!grant.has(capability))){audit(r,actor,'DENIED','AUTHORIZATION',{},{});throw Error('FOX_AUTH_DENIED');}
   if(busy)throw Error('FOX_STAFF_BUSY');busy=true;
   try{
    await deps.stepUp(r.currentPin,grant);
    const credential=r.pin===undefined?undefined:await enrollPin(r.pin);
    grant.assertCurrent();
    const result=db.transaction(()=>{
     grant.assertCurrent();const current=deps.actor();if(current.id!==actor.id||current.generation!==actor.generation)throw Error('FOX_AUTH_DENIED');
     if(db.prepare('SELECT 1 FROM staff_admin_requests WHERE request_id=?').get(r.requestId))throw Error('FOX_STAFF_REPLAY');
     const before=read(r.targetId);
     if(r.targetId===actor.id)throw Error('FOX_STAFF_SELF_CHANGE');
     if((r.action==='CREATE'&&before)||(r.action!=='CREATE'&&(!before||before.revision!==r.expectedRevision)))throw Error('FOX_STAFF_REVISION');
     if(r.action==='STATUS'&&before!.active===Number(r.active))throw Error('FOX_STAFF_NO_CHANGE');
     if(before?.role==='OWNER'&&r.action==='CREDENTIAL_ROTATE'&&!grant.has('staff.policy'))throw Error('FOX_AUTH_DENIED');
     const at=deps.now();
     if(r.action==='CREATE')db.prepare('INSERT INTO staff VALUES (?,?,?,?,?,?,1,1,?,?)').run(r.targetId,r.name,r.role,1,JSON.stringify(r.permissions),JSON.stringify(credential),at,at);
     else if(r.action==='STATUS')db.prepare('UPDATE staff SET active=?,revision=revision+1,updated_at=? WHERE id=? AND revision=?').run(Number(r.active),at,r.targetId,r.expectedRevision);
     else if(r.action==='POLICY')db.prepare('UPDATE staff SET name=COALESCE(?,name),role=?,permissions=?,revision=revision+1,updated_at=? WHERE id=? AND revision=?').run(r.name??null,r.role,JSON.stringify(r.permissions),at,r.targetId,r.expectedRevision);
     else {
      if(r.action==='RECOVER'&&before!.active!==0)throw Error('FOX_STAFF_RECOVERY_STATE');
      db.prepare('UPDATE staff SET credential=?,credential_version=credential_version+1,revision=revision+1,active=?,updated_at=? WHERE id=? AND revision=?').run(JSON.stringify(credential),r.action==='RECOVER'?1:before!.active,at,r.targetId,r.expectedRevision);
     }
     const owners=db.prepare("SELECT permissions FROM staff WHERE role='OWNER' AND active=1").all() as {permissions:string}[];
     if(!owners.some(row=>adminCaps.every(p=>(JSON.parse(row.permissions) as string[]).includes(p))))throw Error('FOX_STAFF_LAST_ADMIN');
     const after=read(r.targetId)!;
     const safeRequest={action:r.action,targetId:r.targetId,expectedRevision:r.expectedRevision};
     db.prepare('INSERT INTO staff_admin_requests VALUES (?,?,?,?,?,?,?,?,?,?,?,?)').run(r.requestId,actor.id,actor.revision,actor.credentialVersion,actor.generation,context.binding!.locationId,r.action,r.targetId,r.expectedRevision,after.revision,JSON.stringify(safeRequest),at);
     audit(r,actor,'SUCCEEDED','COMMITTED',safe(before),safe(after));deps.seal?.();grant.assertCurrent();return {ok:true as const};
    }).immediate();deps.published?.();return result;
   }catch(error){
    // Successful mutation/audit is atomic above. This failure row is separate;
    // if even it cannot be written, the caller still receives only failure.
    const code=error instanceof Error?error.message:'';
    const denied=code.includes('AUTH')||code.includes('SELF_CHANGE');
    const reason=code.includes('LAST_ADMIN')?'LAST_ADMIN':denied?'AUTHORIZATION':code.includes('PIN_POLICY')||code.includes('INPUT')?'INPUT':code.includes('REVISION')||code.includes('REPLAY')||code.includes('NO_CHANGE')||code.includes('RECOVERY_STATE')?'CONFLICT':'STORAGE';
    try{grant.assertCurrent();audit(r,actor,denied?'DENIED':'FAILED',reason,{},{});}catch{/* No raw exception/payload is logged. */}
    throw error;
   }finally{busy=false;}
  },
 };
}
