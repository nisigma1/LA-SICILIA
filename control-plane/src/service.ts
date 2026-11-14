import {randomUUID,createHash} from 'node:crypto';import {Pool,type PoolClient} from 'pg';
import type {HumanIdentity} from './oidc.js';import {transaction} from './database.js';import {ControlError,requireControl} from './errors.js';
import {object,uuid,text,revision,delegatedCapabilities,ownerCapabilities,canonical} from './validation.js';
import {createDeviceService,type DeviceOptions} from './device-service.js';
import {createProvisioningService,type ProvisioningOptions} from './provisioning-service.js';
import {createRecoveryService,type RecoveryOptions} from './recovery-service.js';
type Row=Record<string,unknown>;
interface Actor {id:string;identity:HumanIdentity}
export function createControlService(pool:Pool,deviceOptions?:DeviceOptions,provisioningOptions?:ProvisioningOptions,recoveryOptions?:RecoveryOptions){
 async function actor(c:PoolClient,identity:HumanIdentity):Promise<Actor>{
  await c.query('INSERT INTO fox_control.accounts(id,issuer,subject) VALUES($1,$2,$3) ON CONFLICT(issuer,subject) DO NOTHING',[randomUUID(),identity.issuer,identity.subject]);
  const account=(await c.query('SELECT id,state FROM fox_control.accounts WHERE issuer=$1 AND subject=$2 FOR SHARE',[identity.issuer,identity.subject])).rows[0]!;
  requireControl(account.state==='ACTIVE');await c.query("SELECT set_config('fox.actor',$1,true)",[account.id]);return{id:account.id,identity};
 }
 async function audit(c:PoolClient,a:Actor,action:string,target:string,request:string,tenant:string|null=null,location:string|null=null,metadata:Record<string,unknown>={}){
  await c.query('INSERT INTO fox_control.audit_events(id,actor_id,action,target_id,tenant_id,location_id,outcome,request_id,metadata) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)',[randomUUID(),a.id,action,target,tenant,location,'SUCCESS',request,metadata]);
 }
 async function tenant(c:PoolClient,a:Actor,id:string,capability:string,ownerOnly=false):Promise<Row>{
  // One tenant serialization point: concurrent revocation and mutation have a defined order.
  const t=(await c.query("SELECT t.* FROM fox_control.tenants t JOIN fox_control.memberships m ON m.tenant_id=t.id WHERE t.id=$1 AND m.account_id=$2 AND m.state='ACTIVE' FOR UPDATE OF t",[id,a.id])).rows[0];requireControl(t&&t.state==='VERIFIED',404,'FOX_CP_NOT_FOUND');
  const m=(await c.query("SELECT * FROM fox_control.memberships WHERE tenant_id=$1 AND account_id=$2 AND state='ACTIVE' FOR UPDATE",[id,a.id])).rows[0];
  requireControl(m&&m.capabilities.includes(capability)&&(!ownerOnly||(m.role==='OWNER'&&t.owner_account_id===a.id)),404,'FOX_CP_NOT_FOUND');
  await c.query("SELECT set_config('fox.tenant',$1,true)",[id]);return m;
 }
 function stepUp(a:Actor){requireControl(a.identity.freshStepUp,403,'FOX_CP_STEP_UP');}
 async function reviewer(c:PoolClient,a:Actor){stepUp(a);const grant=(await c.query("SELECT revision FROM fox_control.platform_grants WHERE account_id=$1 AND capability='claim.review' AND active=true FOR SHARE",[a.id])).rows[0];requireControl(grant);}
 async function mutation(identity:HumanIdentity,operation:string,input:Record<string,unknown>,gate:(c:PoolClient,a:Actor)=>Promise<Row|void>,change:(c:PoolClient,a:Actor,context:Row)=>Promise<Row>):Promise<Row>{
  const request=uuid(input.requestId),hash=createHash('sha256').update(canonical({operation,input})).digest('hex');
  return transaction(pool,async c=>{const a=await actor(c,identity);await c.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[a.id+':'+request]);
   // Authorization always precedes replay lookup: a revoked caller cannot recover privileged outcomes.
   const context=await gate(c,a);const prior=(await c.query('SELECT operation,payload_hash,result FROM fox_control.idempotency WHERE actor_id=$1 AND request_id=$2',[a.id,request])).rows[0];
   if(prior){requireControl(prior.operation===operation&&prior.payload_hash===hash,409,'FOX_CP_IDEMPOTENCY_CONFLICT');return prior.result;}
   const result=await change(c,a,context??{});await c.query('INSERT INTO fox_control.idempotency(actor_id,request_id,operation,payload_hash,result) VALUES($1,$2,$3,$4,$5)',[a.id,request,operation,hash,result]);return result;
  });
 }
 async function read(identity:HumanIdentity,work:(c:PoolClient,a:Actor)=>Promise<Row>){return transaction(pool,async c=>work(c,await actor(c,identity)));}
 return {
  devices:deviceOptions?createDeviceService({mutation,read,tenant,stepUp,audit},deviceOptions):undefined,
  provisioning:provisioningOptions?createProvisioningService({mutation,read,tenant,stepUp,audit},provisioningOptions):undefined,
  recovery:recoveryOptions?createRecoveryService({mutation,read,tenant,stepUp,audit},recoveryOptions):undefined,
  me:(identity:HumanIdentity)=>read(identity,async(_c,a)=>({accountId:a.id,issuer:identity.issuer,subject:identity.subject})),
  tenants:(identity:HumanIdentity)=>read(identity,async(c,a)=>({items:(await c.query("SELECT t.id,t.name,t.revision,m.role,m.capabilities FROM fox_control.tenants t JOIN fox_control.memberships m ON m.tenant_id=t.id WHERE m.account_id=$1 AND m.state='ACTIVE' AND t.state='VERIFIED' ORDER BY t.id LIMIT 100",[a.id])).rows})),
  submitClaim(identity:HumanIdentity,value:unknown){const r=object(value,['requestId','businessName','evidenceRef']);const name=text(r.businessName,120),evidence=text(r.evidenceRef,60);requireControl(name.startsWith('QA ')&&/^qa-evidence:[0-9a-f-]{36}$/.test(evidence),422,'FOX_CP_SYNTHETIC_ONLY');uuid(evidence.slice(12));
   return mutation(identity,'claim.submit',r,async(_c,a)=>{stepUp(a);},async(c,a)=>{const id=randomUUID();await c.query('INSERT INTO fox_control.claims(id,applicant_id,business_name,evidence_ref) VALUES($1,$2,$3,$4)',[id,a.id,name,evidence]);await audit(c,a,'claim.submitted',id,uuid(r.requestId));return{id,state:'PENDING',revision:1};});
  },
  claim(identity:HumanIdentity,idValue:unknown){const id=uuid(idValue);return read(identity,async(c,a)=>{const row=(await c.query('SELECT id,applicant_id,state,revision FROM fox_control.claims WHERE id=$1',[id])).rows[0];requireControl(row,404,'FOX_CP_NOT_FOUND');if(row.applicant_id!==a.id)await reviewer(c,a);return row;});},
  reviewClaim(identity:HumanIdentity,idValue:unknown,value:unknown){const id=uuid(idValue),r=object(value,['requestId','expectedRevision','decision','reviewEvidenceRef']),expected=revision(r.expectedRevision),evidence=text(r.reviewEvidenceRef,60);requireControl(['APPROVE','REJECT'].includes(String(r.decision))&&/^qa-review:[0-9a-f-]{36}$/.test(evidence),422,'FOX_CP_INPUT');uuid(evidence.slice(10));
   return mutation(identity,'claim.review:'+id,r,async(c,a)=>{await reviewer(c,a);const claim=(await c.query('SELECT * FROM fox_control.claims WHERE id=$1 FOR UPDATE',[id])).rows[0];requireControl(claim,404,'FOX_CP_NOT_FOUND');requireControl(claim.applicant_id!==a.id,403,'FOX_CP_SELF_REVIEW');return claim;},async(c,a,claim)=>{
    requireControl(claim.state==='PENDING'&&claim.revision===expected,409,'FOX_CP_STALE_REVISION');
    // A disabled claimant cannot acquire new authority during review.
    const applicant=(await c.query('SELECT state FROM fox_control.accounts WHERE id=$1 FOR SHARE',[claim.applicant_id])).rows[0];requireControl(applicant?.state==='ACTIVE');
    await c.query('INSERT INTO fox_control.claim_reviews(claim_id,reviewer_id,decision,evidence_ref) VALUES($1,$2,$3,$4)',[id,a.id,r.decision,evidence]);
    const state=r.decision==='APPROVE'?'APPROVED':'REJECTED';await c.query('UPDATE fox_control.claims SET state=$2,revision=revision+1,updated_at=now() WHERE id=$1',[id,state]);
    let tenantId:string|null=null;
    if(state==='APPROVED'){tenantId=randomUUID();await c.query('INSERT INTO fox_control.tenants(id,owner_account_id,approved_claim_id,name) VALUES($1,$2,$3,$4)',[tenantId,claim.applicant_id,id,claim.business_name]);
     const membership=randomUUID();await c.query("INSERT INTO fox_control.memberships(id,tenant_id,account_id,role,state,capabilities) VALUES($1,$2,$3,'OWNER','ACTIVE',$4)",[membership,tenantId,claim.applicant_id,ownerCapabilities]);
     await audit(c,a,'tenant.authority',tenantId,uuid(r.requestId),tenantId,null,{claimId:id,ownerAccountId:claim.applicant_id});await audit(c,a,'membership.created',membership,uuid(r.requestId),tenantId,null,{role:'OWNER',accountId:claim.applicant_id});
    }
    await audit(c,a,state==='APPROVED'?'claim.approved':'claim.rejected',id,uuid(r.requestId),tenantId,null,{state,revision:expected+1});return{id,state,revision:expected+1,tenantId};
   });
  },
  locations(identity:HumanIdentity,tValue:unknown,idValue?:unknown){const t=uuid(tValue),id=idValue===undefined?null:uuid(idValue);return read(identity,async(c,a)=>{await tenant(c,a,t,'locations.read');const rows=(await c.query('SELECT id,tenant_id,name,state,revision FROM fox_control.locations WHERE tenant_id=$1 AND ($2::uuid IS NULL OR id=$2) ORDER BY id LIMIT 100',[t,id])).rows;if(id){requireControl(rows[0],404,'FOX_CP_NOT_FOUND');return rows[0];}return{items:rows};});},
  createLocation(identity:HumanIdentity,tValue:unknown,value:unknown){const t=uuid(tValue),r=object(value,['requestId','name']),name=text(r.name,80);
   return mutation(identity,'location.create:'+t,r,async(c,a)=>{stepUp(a);return tenant(c,a,t,'locations.write');},async(c,a)=>{const id=randomUUID();await c.query('INSERT INTO fox_control.locations(id,tenant_id,name) VALUES($1,$2,$3)',[id,t,name]);await audit(c,a,'location.created',id,uuid(r.requestId),t,id,{revision:1});return{id,tenantId:t,name,state:'ACTIVE',revision:1};});
  },
  updateLocation(identity:HumanIdentity,tValue:unknown,idValue:unknown,value:unknown){const t=uuid(tValue),id=uuid(idValue),r=object(value,['requestId','expectedRevision','name','state']),expected=revision(r.expectedRevision),name=text(r.name,80);requireControl(['ACTIVE','ARCHIVED'].includes(String(r.state)),422,'FOX_CP_INPUT');
   return mutation(identity,'location.update:'+t+':'+id,r,async(c,a)=>{stepUp(a);await tenant(c,a,t,'locations.write');const row=(await c.query('SELECT id,revision FROM fox_control.locations WHERE tenant_id=$1 AND id=$2 FOR UPDATE',[t,id])).rows[0];requireControl(row,404,'FOX_CP_NOT_FOUND');return row;},async(c,a,row)=>{requireControl(row.revision===expected,409,'FOX_CP_STALE_REVISION');await c.query('UPDATE fox_control.locations SET name=$3,state=$4,revision=revision+1,updated_at=now() WHERE tenant_id=$1 AND id=$2',[t,id,name,r.state]);await audit(c,a,'location.updated',id,uuid(r.requestId),t,id,{fromRevision:expected,revision:expected+1,state:r.state});return{id,tenantId:t,name,state:r.state,revision:expected+1};});
  },
  memberships(identity:HumanIdentity,tValue:unknown){const t=uuid(tValue);return read(identity,async(c,a)=>{await tenant(c,a,t,'memberships.read');return{items:(await c.query('SELECT id,account_id,role,state,capabilities,revision FROM fox_control.memberships WHERE tenant_id=$1 ORDER BY id LIMIT 100',[t])).rows};});},
  grantMembership(identity:HumanIdentity,tValue:unknown,value:unknown){const t=uuid(tValue),r=object(value,['requestId','accountId','expectedRevision','capabilities']),target=uuid(r.accountId),expected=revision(r.expectedRevision),caps=delegatedCapabilities(r.capabilities);
   return mutation(identity,'membership.grant:'+t,r,async(c,a)=>{stepUp(a);await tenant(c,a,t,'memberships.manage',true);requireControl(a.id!==target,403,'FOX_CP_SELF_CHANGE');const account=(await c.query("SELECT id FROM fox_control.accounts WHERE id=$1 AND state='ACTIVE'",[target])).rows[0];requireControl(account,404,'FOX_CP_NOT_FOUND');return(await c.query('SELECT * FROM fox_control.memberships WHERE tenant_id=$1 AND account_id=$2 FOR UPDATE',[t,target])).rows[0]??{};},async(c,a,row)=>{
    requireControl(row.role!=='OWNER');requireControl((row.revision??0)===expected,409,'FOX_CP_STALE_REVISION');const id=uuid(row.id??randomUUID());
    if(row.id)await c.query("UPDATE fox_control.memberships SET state='ACTIVE',capabilities=$3,revision=revision+1,updated_at=now() WHERE tenant_id=$1 AND id=$2",[t,id,caps]);
    else await c.query("INSERT INTO fox_control.memberships(id,tenant_id,account_id,role,state,capabilities) VALUES($1,$2,$3,'ADMIN','ACTIVE',$4)",[id,t,target,caps]);
    await audit(c,a,row.id?'membership.policy':'membership.delegated',id,uuid(r.requestId),t,null,{accountId:target,role:'ADMIN',revision:expected+1,capabilities:caps});return{id,accountId:target,role:'ADMIN',state:'ACTIVE',revision:expected+1,capabilities:caps};
   });
  },
  revokeMembership(identity:HumanIdentity,tValue:unknown,idValue:unknown,value:unknown){const t=uuid(tValue),id=uuid(idValue),r=object(value,['requestId','expectedRevision']),expected=revision(r.expectedRevision);
   return mutation(identity,'membership.revoke:'+t+':'+id,r,async(c,a)=>{stepUp(a);await tenant(c,a,t,'memberships.manage',true);const row=(await c.query('SELECT * FROM fox_control.memberships WHERE tenant_id=$1 AND id=$2 FOR UPDATE',[t,id])).rows[0];requireControl(row,404,'FOX_CP_NOT_FOUND');requireControl(row.role!=='OWNER'&&row.account_id!==a.id,403,'FOX_CP_SELF_CHANGE');return row;},async(c,a,row)=>{requireControl(row.state==='ACTIVE'&&row.revision===expected,409,'FOX_CP_STALE_REVISION');await c.query("UPDATE fox_control.memberships SET state='REVOKED',revision=revision+1,updated_at=now() WHERE tenant_id=$1 AND id=$2",[t,id]);await audit(c,a,'membership.revoked',id,uuid(r.requestId),t,null,{revision:expected+1});return{id,state:'REVOKED',revision:expected+1};});
  },
  audit(identity:HumanIdentity,tValue:unknown){const t=uuid(tValue);return read(identity,async(c,a)=>{await tenant(c,a,t,'audit.read',true);return{items:(await c.query('SELECT id,actor_id,action,target_id,tenant_id,location_id,outcome,request_id,metadata,created_at FROM fox_control.audit_events WHERE tenant_id=$1 ORDER BY created_at,id LIMIT 100',[t])).rows};});},
  /** Non-mutating foundation only; no recovery/ownership action or HTTP route exists. */
  async assessDualControl(requestId:string){return transaction(pool,async c=>{const rows=(await c.query("SELECT DISTINCT a.reviewer_id FROM fox_control.critical_approvals a JOIN fox_control.critical_review_requests r ON r.id=a.request_id JOIN fox_control.platform_grants g ON g.account_id=a.reviewer_id AND g.capability='recovery.review' AND g.active=true AND g.revision=a.reviewer_revision JOIN fox_control.accounts p ON p.id=a.reviewer_id AND p.state='ACTIVE' JOIN fox_control.tenants t ON t.id=r.tenant_id WHERE r.id=$1 AND r.expires_at>now() AND a.reviewer_id<>t.owner_account_id",[uuid(requestId)])).rows;return{ready:rows.length>=2,distinctCurrentReviewers:rows.length,executableRecovery:false};});},
  async denied(identity:HumanIdentity,requestId:string){try{await transaction(pool,async c=>{const a=await actor(c,identity);await c.query("INSERT INTO fox_control.audit_events(id,actor_id,action,target_id,outcome,request_id,metadata) VALUES($1,$2,'request.denied',$2,'DENIED',$3,'{}')",[randomUUID(),a.id,requestId]);});}catch{/* No successful mutation is inferred from a failed denial log. */}}
 };
}
export type ControlService=ReturnType<typeof createControlService>;
export function notFound():never {throw new ControlError(404,'FOX_CP_NOT_FOUND');}
