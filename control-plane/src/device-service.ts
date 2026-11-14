import {createHash,randomBytes,randomUUID,timingSafeEqual} from 'node:crypto';
import type {PoolClient} from 'pg';import type {HumanIdentity} from './oidc.js';
import {ControlError,requireControl} from './errors.js';import {object,uuid,revision} from './validation.js';
import {LicenseError,base64url,canonicalJson,decodeClaims,decodePolicy,deviceThumbprint,integer,publicDeviceKey,verifyEntitlement,type LicenseBinding,type QaLeasePolicy} from './license-format.js';
import {deviceProofBytes,verifyDeviceProof,type DeviceChallenge} from './device-proof.js';
import {signQaEntitlement,type QaSigner} from './license-signer.js';
type Row=Record<string,unknown>;
interface Actor {id:string;identity:HumanIdentity}
export interface DeviceOptions {signer:QaSigner;policy:QaLeasePolicy;challengeTtlSeconds:number;now?:()=>number}
export interface DeviceInfrastructure {
 mutation(identity:HumanIdentity,operation:string,input:Row,gate:(c:PoolClient,a:Actor)=>Promise<Row|void>,change:(c:PoolClient,a:Actor,context:Row)=>Promise<Row>):Promise<Row>;
 read(identity:HumanIdentity,work:(c:PoolClient,a:Actor)=>Promise<Row>):Promise<Row>;
 tenant(c:PoolClient,a:Actor,t:string,capability:string,ownerOnly?:boolean):Promise<Row>;
 stepUp(a:Actor):void;
 audit(c:PoolClient,a:Actor,action:string,target:string,request:string,tenant?:string|null,location?:string|null,metadata?:Row):Promise<void>;
}
const digest=(value:string)=>createHash('sha256').update(value).digest('hex');
function input<T>(work:()=>T):T {try{return work();}catch(error){if(error instanceof LicenseError)throw new ControlError(422,'FOX_CP_INPUT');throw error;}}
export function createDeviceService(core:DeviceInfrastructure,options:DeviceOptions){
 const policy=input(()=>decodePolicy(options.policy)),ttl=input(()=>integer(options.challengeTtlSeconds,1,600)),signer=options.signer;
 requireControl(signer.environment==='ISOLATED_QA',503,'FOX_CP_QA_ONLY');publicDeviceKey(signer.publicKey);
 const now=()=>integer((options.now??(()=>Math.floor(Date.now()/1000)))(),1);
 async function gate(c:PoolClient,a:Actor,t:string,l:string){
  core.stepUp(a);const member=await core.tenant(c,a,t,'memberships.manage',true);
  const location=(await c.query("SELECT id FROM fox_control.locations WHERE tenant_id=$1 AND id=$2 AND state='ACTIVE' FOR UPDATE",[t,l])).rows[0];requireControl(location,404,'FOX_CP_NOT_FOUND');return member;
 }
 const enrollment=async(c:PoolClient,t:string,l:string)=>(await c.query('SELECT * FROM fox_control.device_enrollments WHERE tenant_id=$1 AND location_id=$2 ORDER BY generation DESC LIMIT 1 FOR UPDATE',[t,l])).rows[0] as Row|undefined;
 function binding(row:Row):LicenseBinding{return{tenantId:uuid(row.tenant_id),locationId:uuid(row.location_id),deviceId:uuid(row.device_id),enrollmentId:uuid(row.id),keyThumbprint:String(row.key_thumbprint),generation:revision(row.generation)};}
 function wire(row:Row,nonce:string):DeviceChallenge{return{version:1,environment:'ISOLATED_QA',purpose:row.purpose as 'ENROLL'|'RENEW',id:uuid(row.id),operationId:uuid(row.operation_id),actorId:uuid(row.actor_id),tenantId:uuid(row.tenant_id),locationId:uuid(row.location_id),deviceId:uuid(row.device_id),keyThumbprint:String(row.key_thumbprint),expectedGeneration:revision(row.expected_generation),expiresAt:Number(row.expires_at),nonce};}
 async function decision(c:PoolClient,a:Actor,row:Row,request:string,status:'ACTIVE'|'REVOKED'){
  const id=randomUUID(),issuedAt=now(),rev=revision(row.entitlement_revision),b=binding(row);
  const claims=decodeClaims({version:1,environment:'ISOLATED_QA',issuer:'urn:fox:licensing:qa',audience:'fox-pos',id,...b,revision:rev,issuedAt,notBefore:issuedAt,renewAfter:issuedAt+policy.renewAfterSeconds,expiresAt:issuedAt+policy.leaseSeconds,graceUntil:issuedAt+policy.leaseSeconds+policy.graceSeconds,settlementUntil:issuedAt+policy.leaseSeconds+policy.graceSeconds+policy.settlementSeconds,status,policy});
  await c.query('INSERT INTO fox_control.entitlement_decisions(id,tenant_id,location_id,enrollment_id,actor_id,request_id,revision,claims,claims_digest) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)',[id,b.tenantId,b.locationId,b.enrollmentId,a.id,request,rev,claims,digest(canonicalJson(claims))]);
  await core.audit(c,a,'license.queued',id,request,b.tenantId,b.locationId,{enrollmentId:b.enrollmentId,revision:rev,status});
  return{enrollmentId:b.enrollmentId,decisionId:id,binding:b,revision:rev,state:status};
 }
 async function publish(identity:HumanIdentity,t:string,l:string,id:string):Promise<Row>{
  const first=await core.read(identity,async(c,a)=>{await gate(c,a,t,l);const row=(await c.query('SELECT * FROM fox_control.entitlement_decisions WHERE tenant_id=$1 AND location_id=$2 AND id=$3',[t,l,id])).rows[0];requireControl(row,404,'FOX_CP_NOT_FOUND');const current=await enrollment(c,t,l);requireControl(current&&current.id===row.enrollment_id&&current.entitlement_revision===row.revision&&(decodeClaims(row.claims).status==='REVOKED'?current.state==='REVOKED':current.state==='ACTIVE'),409,'FOX_CP_STALE_DEVICE');return row;});
  if(first.signing_state==='SIGNED')return{document:first.document,signingState:'SIGNED'};
  const claims=decodeClaims(first.claims);let document:string;
  // External signing is deliberately outside PostgreSQL's mutation transaction.
  try{document=await signQaEntitlement(claims,signer);}catch{throw new ControlError(503,'FOX_CP_SIGNER_PENDING');}
  return core.read(identity,async(c,a)=>{
   await gate(c,a,t,l);const row=(await c.query('SELECT * FROM fox_control.entitlement_decisions WHERE tenant_id=$1 AND location_id=$2 AND id=$3 FOR UPDATE',[t,l,id])).rows[0];requireControl(row,404,'FOX_CP_NOT_FOUND');
   const current=await enrollment(c,t,l);requireControl(current&&current.id===row.enrollment_id&&current.entitlement_revision===row.revision&&(claims.status==='REVOKED'?current.state==='REVOKED':current.state==='ACTIVE'),409,'FOX_CP_STALE_DEVICE');
   if(row.signing_state==='SIGNED')return{document:row.document,signingState:'SIGNED'};
   requireControl(row.claims_digest===digest(canonicalJson(claims)),503,'FOX_CP_DECISION');
   verifyEntitlement(document,{environment:'ISOLATED_QA',keys:new Map([[signer.kid,signer.publicKey]])},binding(current),row.revision);
   await c.query("UPDATE fox_control.entitlement_decisions SET signing_state='SIGNED',document=$4,document_digest=$5,signed_at=now() WHERE tenant_id=$1 AND location_id=$2 AND id=$3",[t,l,id,document,digest(document)]);
   await core.audit(c,a,'license.signed',id,uuid(row.request_id),t,l,{enrollmentId:row.enrollment_id,revision:row.revision,kid:signer.kid,status:claims.status});return{document,signingState:'SIGNED'};
  });
 }
 async function finish(identity:HumanIdentity,t:string,l:string,result:Row){
  try{return{...result,...await publish(identity,t,l,uuid(result.decisionId))};}catch(error){if(error instanceof ControlError&&error.code==='FOX_CP_SIGNER_PENDING')return{...result,document:null,signingState:'PENDING'};throw error;}
 }
 return{
  async challenge(identity:HumanIdentity,tValue:unknown,lValue:unknown,value:unknown){
   const t=uuid(tValue),l=uuid(lValue),r=object(value,['requestId','operationId','purpose','deviceId','publicKey','expectedGeneration','protection']),operationId=uuid(r.operationId),deviceId=uuid(r.deviceId),expected=revision(r.expectedGeneration),publicKey=input(()=>publicDeviceKey(r.publicKey)),thumb=deviceThumbprint(publicKey);
   requireControl(r.purpose==='ENROLL'||r.purpose==='RENEW',422,'FOX_CP_INPUT');requireControl(r.protection==='QA_CNG_SOFTWARE'||r.protection==='QA_CNG_TPM_UNATTESTED',422,'FOX_CP_INPUT');let delivered:DeviceChallenge|undefined;
   const result=await core.mutation(identity,'device.challenge:'+t+':'+l,r,async(c,a)=>{
    const member=await gate(c,a,t,l),current=await enrollment(c,t,l);
    requireControl(r.purpose==='ENROLL'?!current&&expected===0:current?.state==='ACTIVE'&&current.device_id===deviceId&&current.key_thumbprint===thumb&&current.generation===expected,409,'FOX_CP_DEVICE_OCCUPIED');
    const count=(await c.query('SELECT count(*)::int AS n FROM fox_control.device_challenges WHERE actor_id=$1 AND location_id=$2 AND consumed=false AND expires_at>$3',[a.id,l,now()])).rows[0].n;requireControl(count<4,429,'FOX_CP_CHALLENGE_LIMIT');return member;
   },async(c,a,member)=>{
    const id=randomUUID(),nonce=randomBytes(32).toString('base64url'),expiresAt=now()+ttl;
    await c.query('INSERT INTO fox_control.device_challenges(id,tenant_id,location_id,actor_id,member_revision,device_id,public_key,key_thumbprint,protection,purpose,operation_id,expected_generation,nonce_hash,expires_at) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)',[id,t,l,a.id,member.revision,deviceId,publicKey,thumb,r.protection,r.purpose,operationId,expected,digest(nonce),expiresAt]);
    delivered={version:1,environment:'ISOLATED_QA',purpose:r.purpose as 'ENROLL'|'RENEW',id,operationId,actorId:a.id,tenantId:t,locationId:l,deviceId,keyThumbprint:thumb,expectedGeneration:expected,expiresAt,nonce};
    await core.audit(c,a,'device.challenge',id,uuid(r.requestId),t,l,{purpose:r.purpose,expectedGeneration:expected});return{challengeId:id,operationId,state:'PENDING'};
   });
   // Raw nonce is delivered once and never persisted in outcomes/audit. A lost
   // challenge delivery requires a new explicit challenge request, not replay.
   return{...result,challenge:delivered??null,retryRequiresFreshChallenge:!delivered};
  },
  async complete(identity:HumanIdentity,tValue:unknown,lValue:unknown,value:unknown,purpose:'ENROLL'|'RENEW'){
   const t=uuid(tValue),l=uuid(lValue),r=object(value,['requestId','challengeId','nonce','signature']),challengeId=uuid(r.challengeId);input(()=>base64url(r.nonce,32));input(()=>base64url(r.signature,64));
   const result=await core.mutation(identity,'device.'+purpose.toLowerCase()+':'+t+':'+l,r,async(c,a)=>{
    const member=await gate(c,a,t,l),challenge=(await c.query('SELECT * FROM fox_control.device_challenges WHERE tenant_id=$1 AND location_id=$2 AND id=$3 FOR UPDATE',[t,l,challengeId])).rows[0];
    requireControl(challenge&&challenge.actor_id===a.id&&challenge.operation_id===r.requestId&&challenge.purpose===purpose&&challenge.member_revision===member.revision,409,'FOX_CP_CHALLENGE');
    const current=await enrollment(c,t,l);
    if(challenge.consumed||purpose==='RENEW')requireControl(current?.state==='ACTIVE'&&current.device_id===challenge.device_id&&current.key_thumbprint===challenge.key_thumbprint,409,'FOX_CP_STALE_DEVICE');
    else requireControl(!current,409,'FOX_CP_DEVICE_OCCUPIED');return{challenge,current};
   },async(c,a,context)=>{
    const challenge=context.challenge as Row,current=context.current as Row|undefined;requireControl(challenge.consumed===false,410,'FOX_CP_CHALLENGE_CONSUMED');requireControl(Number(challenge.expires_at)>now(),410,'FOX_CP_CHALLENGE_EXPIRED');
    requireControl(timingSafeEqual(Buffer.from(String(challenge.nonce_hash),'hex'),Buffer.from(digest(r.nonce as string),'hex')),403,'FOX_CP_DEVICE_PROOF');
    const proof=wire(challenge,r.nonce as string);deviceProofBytes(proof);requireControl(verifyDeviceProof(proof,challenge.public_key,r.signature),403,'FOX_CP_DEVICE_PROOF');
    if(purpose==='RENEW')requireControl(current?.generation===challenge.expected_generation,409,'FOX_CP_STALE_DEVICE');
    let row:Row;
    if(purpose==='ENROLL')row=(await c.query('INSERT INTO fox_control.device_enrollments(id,tenant_id,location_id,device_id,public_key,key_thumbprint,protection,generation,created_by) VALUES($1,$2,$3,$4,$5,$6,$7,1,$8) RETURNING *',[randomUUID(),t,l,challenge.device_id,challenge.public_key,challenge.key_thumbprint,challenge.protection,a.id])).rows[0];
    else row=(await c.query('UPDATE fox_control.device_enrollments SET revision=revision+1,entitlement_revision=entitlement_revision+1,updated_at=now() WHERE tenant_id=$1 AND location_id=$2 AND id=$3 RETURNING *',[t,l,current!.id])).rows[0];
    await c.query('UPDATE fox_control.device_challenges SET consumed=true WHERE id=$1',[challengeId]);
    if(purpose==='ENROLL')await core.audit(c,a,'device.enrolled',uuid(row.id),uuid(r.requestId),t,l,{deviceId:row.device_id,generation:row.generation,protection:row.protection,hardwareAttested:false});
    return decision(c,a,row,uuid(r.requestId),'ACTIVE');
   });return finish(identity,t,l,result);
  },
  async revoke(identity:HumanIdentity,tValue:unknown,lValue:unknown,value:unknown){
   const t=uuid(tValue),l=uuid(lValue),r=object(value,['requestId','enrollmentId','expectedRevision','reason']),id=uuid(r.enrollmentId),expected=revision(r.expectedRevision);requireControl(r.reason==='QA_SECURITY_TEST',422,'FOX_CP_INPUT');
   const result=await core.mutation(identity,'device.revoke:'+t+':'+l,r,async(c,a)=>{await gate(c,a,t,l);const current=await enrollment(c,t,l);requireControl(current?.id===id,404,'FOX_CP_NOT_FOUND');return current;},async(c,a,current)=>{
    requireControl(current.state==='ACTIVE'&&current.revision===expected,409,'FOX_CP_STALE_DEVICE');const row=(await c.query("UPDATE fox_control.device_enrollments SET state='REVOKED',revocation_reason=$4,revision=revision+1,entitlement_revision=entitlement_revision+1,updated_at=now() WHERE tenant_id=$1 AND location_id=$2 AND id=$3 RETURNING *",[t,l,id,r.reason])).rows[0];
    await core.audit(c,a,'device.revoked',id,uuid(r.requestId),t,l,{revision:row.revision,reason:r.reason});return decision(c,a,row,uuid(r.requestId),'REVOKED');
   });return finish(identity,t,l,result);
  },
  status(identity:HumanIdentity,tValue:unknown,lValue:unknown){const t=uuid(tValue),l=uuid(lValue);return core.read(identity,async(c,a)=>{await gate(c,a,t,l);const row=await enrollment(c,t,l);return row?{enrollmentId:row.id,deviceId:row.device_id,state:row.state,generation:row.generation,revision:row.revision,entitlementRevision:row.entitlement_revision,hardwareAttested:false}:{state:'NOT_ENROLLED'};});},
  entitlement(identity:HumanIdentity,tValue:unknown,lValue:unknown,idValue:unknown){const t=uuid(tValue),l=uuid(lValue),id=uuid(idValue);return core.read(identity,async(c,a)=>{await gate(c,a,t,l);const row=(await c.query('SELECT * FROM fox_control.entitlement_decisions WHERE tenant_id=$1 AND location_id=$2 AND id=$3',[t,l,id])).rows[0];requireControl(row,404,'FOX_CP_NOT_FOUND');const current=await enrollment(c,t,l);requireControl(current?.id===row.enrollment_id&&current?.entitlement_revision===row.revision,409,'FOX_CP_STALE_DEVICE');return{decisionId:id,document:row.document,signingState:row.signing_state};});},
 };
}
