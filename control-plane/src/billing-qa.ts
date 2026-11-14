import fs from 'node:fs';import {createHash,randomUUID} from 'node:crypto';import {Pool,type PoolClient} from 'pg';
import type {HumanIdentity} from './oidc.js';import {transaction} from './database.js';import {uuid} from './validation.js';
import {applyBilling,emptyBilling,entitlement,balance,must,key,paymentIntentKey,assertJournalIdentity,type BillingCommand,type BillingState} from './billing-domain.js';
import type {QaEventVerifier,QaBillingEvent} from './billing-events.js';
export const billingSql=()=>fs.readFileSync(new URL('../qa/billing-phase1.sql',import.meta.url),'utf8');
const digest=(v:unknown)=>createHash('sha256').update(JSON.stringify(v)).digest('hex');
const contractDigest=()=>digest(billingSql());
/** Explicit disposable QA installer; never imported by server/main startup. */
export async function installQaBilling(c:PoolClient,afterDdl?:()=>Promise<void>){await c.query('BEGIN');try{
 const p=(await c.query("SELECT current_database() db,profile FROM fox_control.deployment WHERE id=1")).rows[0];must(p?.profile==='ISOLATED_QA'&&/^fox_u6_[a-f0-9]+$/.test(p.db),'BILLING_QA_ONLY');await c.query('SELECT pg_advisory_xact_lock(64787329)');
 const exists=(await c.query("SELECT to_regclass('fox_billing_qa.contract') name")).rows[0].name;
 if(exists){const r=(await c.query('SELECT * FROM fox_billing_qa.contract')).rows;must(r.length===1&&r[0].version===2&&r[0].digest===contractDigest(),'BILLING_SCHEMA');}
 else{await c.query(billingSql());await afterDdl?.();await c.query('INSERT INTO fox_billing_qa.contract VALUES(2,$1)',[contractDigest()]);}await c.query('COMMIT');
 }catch(e){await c.query('ROLLBACK');throw e;}}
/** Explicit QA infrastructure upgrade. It preserves stored financial JSON and rejects ambiguous legacy journal identities. */
export async function upgradeQaBilling(c:PoolClient,afterDdl?:()=>Promise<void>){await c.query('BEGIN');try{
 const p=(await c.query("SELECT current_database() db,profile FROM fox_control.deployment WHERE id=1")).rows[0];must(p?.profile==='ISOLATED_QA'&&/^fox_u6_[a-f0-9]+$/.test(p.db),'BILLING_QA_ONLY');await c.query('SELECT pg_advisory_xact_lock(64787329)');
 const rows=(await c.query('SELECT version,digest FROM fox_billing_qa.contract FOR UPDATE')).rows;must(rows.length===1,'BILLING_SCHEMA');if(rows[0].version===2){must(rows[0].digest===contractDigest(),'BILLING_SCHEMA');await c.query('COMMIT');return;}
 must(rows[0].version===1&&rows[0].digest==='9a247e92071289a868dfc92a2bf0f126614300fb9e54dffc59f662fdc3a98471','BILLING_SCHEMA');
 await c.query(fs.readFileSync(new URL('../qa/billing-phase1-v1-v2.sql',import.meta.url),'utf8'));await afterDdl?.();await c.query('UPDATE fox_billing_qa.contract SET version=2,digest=$1',[contractDigest()]);await c.query('ALTER TABLE fox_billing_qa.contract ADD CONSTRAINT contract_version_check CHECK(version=2)');await c.query('COMMIT');
 }catch(error){await c.query('ROLLBACK');if((error as {constraint?:string}).constraint==='state_journal_unique')must(false,'BILLING_LEGACY_ID_CONFLICT');throw error;}}
async function verify(c:PoolClient,worker:boolean){const row=(await c.query("SELECT current_user role,current_database() db,profile FROM fox_control.deployment WHERE id=1")).rows[0];must(row?.profile==='ISOLATED_QA'&&/^fox_u6_[a-f0-9]+$/.test(row.db)&&row.role===(worker?'fox_billing_worker_qa':'fox_cp_api'),'BILLING_QA_ONLY');const roles=(await c.query('SELECT rolsuper,rolbypassrls FROM pg_roles WHERE rolname=current_user')).rows[0];must(!roles.rolsuper&&!roles.rolbypassrls,'BILLING_ROLE');const v=(await c.query('SELECT * FROM fox_billing_qa.contract')).rows;must(v.length===1&&v[0].version===2&&v[0].digest===contractDigest(),'BILLING_SCHEMA');}
async function bind(c:PoolClient,tenant:string){uuid(tenant);await c.query("SELECT set_config('fox.tenant',$1,true)",[tenant]);}
async function authorize(c:PoolClient,identity:HumanIdentity,tenant:string,write:boolean){await verify(c,false);const a=(await c.query('SELECT id,state FROM fox_control.accounts WHERE issuer=$1 AND subject=$2 FOR SHARE',[identity.issuer,identity.subject])).rows[0];must(a?.state==='ACTIVE','BILLING_DENIED');await c.query("SELECT set_config('fox.actor',$1,true)",[a.id]);const m=(await c.query("SELECT m.role,m.state,t.state tenant_state,t.owner_account_id FROM fox_control.memberships m JOIN fox_control.tenants t ON t.id=m.tenant_id WHERE m.account_id=$1 AND m.tenant_id=$2 FOR SHARE OF m,t",[a.id,uuid(tenant)])).rows[0];must(m?.role==='OWNER'&&m.state==='ACTIVE'&&m.tenant_state==='VERIFIED'&&m.owner_account_id===a.id&&(!write||identity.freshStepUp),'BILLING_DENIED');await bind(c,tenant);return String(a.id);}
async function state(c:PoolClient,t:string){await c.query('INSERT INTO fox_billing_qa.state(tenant_id,data) VALUES($1,$2) ON CONFLICT DO NOTHING',[t,emptyBilling()]);const r=(await c.query('SELECT revision,data FROM fox_billing_qa.state WHERE tenant_id=$1 FOR UPDATE',[t])).rows[0];must(r,'BILLING_DENIED');must(r.data.version===1,'BILLING_VERSION');assertJournalIdentity(r.data);return r as {revision:number;data:BillingState};}
async function save(c:PoolClient,t:string,revision:number,data:BillingState,actor:string|null,action:string,request:string){const updated=await c.query('UPDATE fox_billing_qa.state SET revision=revision+1,data=$3 WHERE tenant_id=$1 AND revision=$2',[t,revision,data]);must(updated.rowCount===1,'BILLING_STALE_REVISION');await c.query('INSERT INTO fox_billing_qa.audit(id,tenant_id,revision,actor_id,source,action,request_id,digest) VALUES($1,$2,$3,$4,$5,$6,$7,$8)',[randomUUID(),t,revision+1,actor,actor?'OWNER':'WORKER',action,request,digest(data)]);}
/** Main/backend-owned service only. HumanIdentity must come from the existing verified OIDC boundary. No HTTP/IPC route is added. */
export function createQaBillingService(pool:Pool){return{
 read:(identity:HumanIdentity,tenant:string)=>transaction(pool,async c=>{await authorize(c,identity,tenant,false);const r=(await c.query('SELECT revision,data FROM fox_billing_qa.state WHERE tenant_id=$1',[tenant])).rows[0];return r??{revision:0,data:emptyBilling()};}),
 command:(identity:HumanIdentity,tenant:string,input:{requestId:string;expectedRevision:number;command:BillingCommand})=>transaction(pool,async c=>{must(Object.keys(input).sort().join(',')==='command,expectedRevision,requestId','BILLING_INPUT');uuid(input.requestId);must(Number.isSafeInteger(input.expectedRevision)&&input.expectedRevision>=0);const actor=await authorize(c,identity,tenant,true);if(['PLAN','CREDIT'].includes(input.command.type)){const permission=input.command.type==='PLAN'?'plan.publish':'invoice.correct',grant=(await c.query('SELECT revision FROM fox_billing_qa.grants WHERE tenant_id=$1 AND account_id=$2 AND capability=$3 AND active=true FOR SHARE',[tenant,actor,permission])).rows[0];must(grant,'BILLING_ADMIN_REQUIRED');}const r=await state(c,tenant),hash=digest(input);const previous=(await c.query('SELECT actor_id,digest,result FROM fox_billing_qa.requests WHERE tenant_id=$1 AND id=$2',[tenant,input.requestId])).rows[0];if(previous){must(previous.actor_id===actor&&previous.digest===hash,'BILLING_REPLAY_CONFLICT');return previous.result;}
 must(input.expectedRevision===r.revision,'BILLING_STALE_REVISION');must(['PLAN','CREATE','ACTIVATE','SCHEDULE','CANCEL','CREDIT'].includes(input.command.type),'BILLING_DENIED');const now=(await c.query('SELECT clock_timestamp() now')).rows[0].now.toISOString(),data=applyBilling(r.data,input.command,now);await save(c,tenant,r.revision,data,actor,input.command.type,input.requestId);const result={revision:r.revision+1,data};await c.query('INSERT INTO fox_billing_qa.requests VALUES($1,$2,$3,$4,$5)',[tenant,input.requestId,actor,hash,result]);return result;})
};}
export interface ProviderEvidence {status:'UNKNOWN'|'PENDING'|'DECLINED'|'SUCCEEDED';reference:string;currency:string;amount:string}
export interface SimulatedProvider {collect(tenant:string,intent:{id:string;currency:string;amount:string}):Promise<void|ProviderEvidence>;lookup(tenant:string,intent:string):Promise<ProviderEvidence|null>}
export interface QaClockPolicy {version:1;qaOnly:true;maxAttempts:3;retrySeconds:number;leaseSeconds:number;maxReconciliationObservations?:number}
export interface QaRecoveryRequest {requestId:string;intent:string;reference:string;reason:'PROVIDER_RECOVERED'|'MANUAL_REVIEW'}
/** Dedicated worker role; no renderer/API entrypoint or automatic scheduler. */
export function createQaBillingWorker(pool:Pool,provider:SimulatedProvider,policy:QaClockPolicy,clock?:()=>Date,eventVerifier?:QaEventVerifier){
 must(policy?.version===1&&policy.qaOnly===true&&policy.maxAttempts===3&&Number.isSafeInteger(policy.retrySeconds)&&policy.retrySeconds>=1&&Number.isSafeInteger(policy.leaseSeconds)&&policy.leaseSeconds>=1,'BILLING_POLICY_REQUIRED');
 const maxObservations=policy.maxReconciliationObservations??12;
 must(Number.isSafeInteger(maxObservations)&&maxObservations>=1&&maxObservations<=32,'BILLING_POLICY_REQUIRED');
 type Job={id:string;kind:'RENEW'|'COLLECT'|'RECONCILE';target:string;token:string;attempt:number;observations:number;provider_reference:string|null};
 const virtualNow=()=>clock?.()??null;
 const tx=<T>(tenant:string,work:(c:PoolClient,now:Date)=>Promise<T>)=>transaction(pool,async c=>{
  await verify(c,true);await bind(c,tenant);
  const now=clock?.()??(await c.query('SELECT clock_timestamp() now')).rows[0].now as Date;
  return work(c,now);
 });
 // Controlled worker identity only: verified database role/deployment, never a renderer-selected actor.
 // New generation rows preserve the original DEAD job and reuse its original intent/payment.
 async function recoveryAudit(c:PoolClient,tenant:string,r:{revision:number;data:BillingState},action:string,id:string,result:unknown){
  await save(c,tenant,r.revision,r.data,null,action,id);
  await c.query('INSERT INTO fox_billing_qa.requests VALUES($1,$2,NULL,$3,$4)',[tenant,id,digest(result),result]);
 }
 async function requestRecovery(tenant:string,input:QaRecoveryRequest){
  must(Object.keys(input).sort().join(',')==='intent,reason,reference,requestId','BILLING_INPUT');uuid(input.requestId);paymentIntentKey(input.intent);key(input.reference);
  must(['PROVIDER_RECOVERED','MANUAL_REVIEW'].includes(input.reason),'BILLING_RECOVERY_REASON');
  return tx(tenant,async(c,now)=>{
   must((await c.query("SELECT state FROM fox_control.tenants WHERE id=$1",[tenant])).rows[0]?.state==='VERIFIED','BILLING_DENIED');
   const r=await state(c,tenant),id='recovery-'+input.requestId,hash=digest(input),previous=(await c.query('SELECT actor_id,digest,result FROM fox_billing_qa.requests WHERE tenant_id=$1 AND id=$2',[tenant,id])).rows[0];
   if(previous){must(previous.actor_id===null&&previous.digest===hash,'BILLING_REPLAY_CONFLICT');return previous.result as {generation:string;intent:string;terminal?:boolean};}
   const intent=r.data.intents.find(i=>i.id===input.intent);must(intent,'BILLING_INTENT');
   const jobs=(await c.query("SELECT * FROM fox_billing_qa.jobs WHERE tenant_id=$1 AND kind='RECONCILE' AND target=$2 ORDER BY id FOR UPDATE",[tenant,input.intent])).rows;
   const original=jobs.find(j=>j.id==='reconcile-'+input.intent);must(original?.state==='DEAD','BILLING_RECOVERY_ELIGIBILITY');
   // Failed manual generations contain expected references, not verified provider evidence.
   for(const reference of [intent.reference,intent.providerReference,original.provider_reference])if(reference)must(reference===input.reference,'BILLING_PROVIDER_REFERENCE');
   if(intent.state==='SUCCEEDED'||intent.state==='DECLINED')return{generation:'',intent:input.intent,terminal:true};
   must(!jobs.some(j=>j.state==='READY'||j.state==='LEASED'),'BILLING_RECOVERY_ACTIVE');
   // A supplied reference is an expected value, not evidence: execution must independently match provider truth.
   const result={generation:id,intent:input.intent,reference:input.reference,reason:input.reason,principal:'fox_billing_worker_qa',previous:JSON.parse(JSON.stringify(jobs)) as unknown[],requestedAt:now.toISOString()};
   await c.query("INSERT INTO fox_billing_qa.jobs(tenant_id,id,kind,target,due,provider_reference) VALUES($1,$2,'RECONCILE',$3,$4,$5)",[tenant,id,input.intent,now,input.reference]);
   await save(c,tenant,r.revision,r.data,null,'RECOVERY_REQUESTED',id);
   await c.query('INSERT INTO fox_billing_qa.requests VALUES($1,$2,NULL,$3,$4)',[tenant,id,hash,result]);return result;
  });
 }
 async function ensureReconciliation(c:PoolClient,tenant:string,data:BillingState,now:Date,accelerate?:string){
  for(const intent of data.intents){
   if((intent.state==='SUCCEEDED'||intent.state==='DECLINED')&&(intent.reference||intent.providerReference||intent.id!==accelerate))continue;
   await c.query("INSERT INTO fox_billing_qa.jobs(tenant_id,id,kind,target,due,provider_reference) VALUES($1,$2,'RECONCILE',$3,$4,$5) ON CONFLICT DO NOTHING",[tenant,'reconcile-'+intent.id,intent.id,new Date(+now+policy.retrySeconds*1000),intent.providerReference??null]);
  }
  if(accelerate)await c.query("UPDATE fox_billing_qa.jobs SET due=LEAST(due,$3) WHERE tenant_id=$1 AND id=$2 AND state='READY' AND attempt=0 AND observations=0",[tenant,'reconcile-'+accelerate,now]);
 }
 async function enqueue(tenant:string){return tx(tenant,async(c,now)=>{
  const r=await state(c,tenant);let data=r.data;const sub=data.subscription;
  if(sub?.state==='ACTIVE'){const latest=data.invoices.at(-1)!;await c.query("INSERT INTO fox_billing_qa.jobs(tenant_id,id,kind,target,due) VALUES($1,$2,'RENEW',$3,$4) ON CONFLICT DO NOTHING",[tenant,'renew-'+latest.id,latest.id,latest.end]);}
  for(const invoice of data.invoices){
   if(balance(data,invoice.id)<=0n)continue;
   data=applyBilling(data,{type:'INTENT',invoice:invoice.id},now.toISOString());
   await c.query("INSERT INTO fox_billing_qa.jobs(tenant_id,id,kind,target,due) VALUES($1,$2,'COLLECT',$3,$4) ON CONFLICT DO NOTHING",[tenant,'collect-'+invoice.id,'pay-'+invoice.id,now]);
  }
  await ensureReconciliation(c,tenant,data,now);
  if(JSON.stringify(data)!==JSON.stringify(r.data))await save(c,tenant,r.revision,data,null,'INTENTS_PREPARED','prepare-'+randomUUID());
  return{jobs:(await c.query('SELECT id,state,attempt,due,last_error FROM fox_billing_qa.jobs WHERE tenant_id=$1 ORDER BY due,id',[tenant])).rows,entitlement:entitlement(data)};
 });}
 async function claimJob(tenant:string,reconciliation:boolean,id?:string){return tx(tenant,async(c,now)=>{
  const r=(await c.query("SELECT * FROM fox_billing_qa.jobs WHERE tenant_id=$1 AND (kind='RECONCILE')=$3 AND ($4::text IS NULL OR id=$4) AND due<=$2 AND (state='READY' OR (state='LEASED' AND lease_until<=$2)) ORDER BY due,id FOR UPDATE SKIP LOCKED LIMIT 1",[tenant,now,reconciliation,id??null])).rows[0];
  if(!r)return null;
  const failedClaims=r.kind==='RECONCILE'&&r.state==='LEASED'?r.attempt+1:r.attempt;
  if(failedClaims>=3){await c.query("UPDATE fox_billing_qa.jobs SET state='DEAD',attempt=3,token=NULL,lease_until=NULL,last_error='EXHAUSTED' WHERE tenant_id=$1 AND id=$2",[tenant,r.id]);return null;}
  const token=randomUUID(),attempt=r.kind==='RECONCILE'?failedClaims:r.attempt+1;
  await c.query("UPDATE fox_billing_qa.jobs SET state='LEASED',attempt=$5,token=$3,lease_until=$4 WHERE tenant_id=$1 AND id=$2",[tenant,r.id,token,new Date(+now+policy.leaseSeconds*1000),attempt]);
  return{...r,token,attempt} as Job;
 });}
 const claim=(tenant:string)=>claimJob(tenant,false);
 async function lockJob(c:PoolClient,tenant:string,job:Job){
  const row=(await c.query('SELECT * FROM fox_billing_qa.jobs WHERE tenant_id=$1 AND id=$2 FOR UPDATE',[tenant,job.id])).rows[0];
  must(row?.state==='LEASED'&&row.token===job.token&&row.kind===job.kind&&row.target===job.target,'BILLING_STALE_LEASE');
  const live=(await c.query("SELECT lease_until>COALESCE($4::timestamptz,clock_timestamp()) live FROM fox_billing_qa.jobs WHERE tenant_id=$1 AND id=$2 AND token=$3",[tenant,job.id,job.token,virtualNow()])).rows[0];
  must(live?.live,'BILLING_STALE_LEASE');return row;
 }
 async function finishJob(c:PoolClient,tenant:string,job:Job,status:'READY'|'DONE'|'DEAD',due:Date,observations:number,reference:string|null,error:string|null){
  // Row is already locked. clock_timestamp() is evaluated in the final protected UPDATE, after all lock waits/state/audit work.
  const result=await c.query("UPDATE fox_billing_qa.jobs SET state=$5,due=$6,observations=$7,provider_reference=$8,last_error=$9,token=NULL,lease_until=NULL WHERE tenant_id=$1 AND id=$2 AND state='LEASED' AND token=$3 AND lease_until>COALESCE($4::timestamptz,clock_timestamp()) RETURNING id",[tenant,job.id,job.token,virtualNow(),status,due,observations,reference,error]);
  must(result.rowCount===1,'BILLING_STALE_LEASE');
 }
 async function releaseFailed(tenant:string,job:Job,error:unknown){return tx(tenant,async(c,now)=>{
  const recovery=job.id.startsWith('recovery-'),r=recovery?await state(c,tenant):null;
  const code=error instanceof Error&&/^BILLING_[A-Z_]+$/.test(error.message)?error.message:'PROVIDER_UNAVAILABLE';
  const q=await c.query("UPDATE fox_billing_qa.jobs SET attempt=CASE WHEN kind='RECONCILE' THEN LEAST(attempt+1,3) ELSE attempt END,state=CASE WHEN (CASE WHEN kind='RECONCILE' THEN attempt+1 ELSE attempt END)>=3 THEN 'DEAD' ELSE 'READY' END,due=$4,token=NULL,lease_until=NULL,last_error=$5 WHERE tenant_id=$1 AND id=$2 AND state='LEASED' AND token=$3 RETURNING state,attempt,due",[tenant,job.id,job.token,new Date(+now+policy.retrySeconds*1000*2**Math.min(job.kind==='RECONCILE'?job.attempt:Math.max(0,job.attempt-1),2)),code]);
  if(job.kind==='RECONCILE'&&q.rowCount===1){const row=q.rows[0];await c.query("UPDATE fox_billing_qa.inbox SET state=$3,attempt=$4,due=$5,last_error=$6 WHERE tenant_id=$1 AND payload->>'intent'=$2 AND state='PENDING'",[tenant,job.target,row.state==='DEAD'?'DEAD':'PENDING',row.attempt,row.due,code]);}
  if(recovery&&r&&q.rowCount===1)await recoveryAudit(c,tenant,r,'RECOVERY_LOOKUP_FAILED','recovery-failure-'+job.token,{generation:job.id,intent:job.target,previousAttempt:job.attempt,...q.rows[0],error:code});
 });}
 async function run(tenant:string,job:Job,afterProvider?:()=>Promise<void>){
  must(job&&typeof job.id==='string'&&typeof job.token==='string','BILLING_JOB');
  let evidence:ProviderEvidence|null=null;
  try{
   await tx(tenant,async c=>{await lockJob(c,tenant,job);});
   if(job.kind==='RECONCILE')return processReconciliation(tenant,job);
   if(job.kind==='COLLECT'){
    const intent=await tx(tenant,async c=>(await state(c,tenant)).data.intents.find(i=>i.id===job.target));must(intent,'BILLING_INTENT');
    evidence=await provider.lookup(tenant,intent.id);if(!evidence){await provider.collect(tenant,intent);evidence=await provider.lookup(tenant,intent.id);}
    await afterProvider?.();must(evidence&&evidence.status!=='PENDING','BILLING_OUTCOME_UNKNOWN');
   }
   return await tx(tenant,async(c,now)=>{
    const r=await state(c,tenant),row=await lockJob(c,tenant,job);let data=r.data;
    if(job.kind==='RENEW'){if(data.subscription?.state==='ACTIVE'&&data.invoices.at(-1)?.id===job.target)data=applyBilling(data,{type:'RENEW'},now.toISOString());}
    else{must(evidence);data=applyBilling(data,{type:'OUTCOME',intent:job.target,...evidence},now.toISOString());}
    await save(c,tenant,r.revision,data,null,job.kind,'job-'+job.id);
    await finishJob(c,tenant,job,'DONE',now,row.observations,row.provider_reference,null);return{done:true};
   });
  }catch(error){await releaseFailed(tenant,job,error);throw error;}
 }
 async function acknowledge(c:PoolClient,tenant:string,data:BillingState,intent:string,reference:string){
  const messages=(await c.query("SELECT id,digest,payload FROM fox_billing_qa.inbox WHERE tenant_id=$1 AND payload->>'intent'=$2 AND state='PENDING' ORDER BY id FOR UPDATE",[tenant,intent])).rows;
  for(const m of messages){
   if(m.payload.reference!==reference){await c.query("UPDATE fox_billing_qa.inbox SET state='DEAD',last_error='BILLING_EVENT_MAPPING' WHERE tenant_id=$1 AND id=$2",[tenant,m.id]);continue;}
   const prior=data.events.find(e=>e.id===m.id);must(!prior||prior.digest===m.digest,'BILLING_EVENT_CONFLICT');if(!prior)data.events.push({id:m.id,digest:m.digest});
   await c.query("UPDATE fox_billing_qa.inbox SET state='APPLIED',last_error=NULL WHERE tenant_id=$1 AND id=$2",[tenant,m.id]);
  }
 }
 async function processReconciliation(tenant:string,job:Job,origin?:QaBillingEvent):Promise<{duplicate:false}|{queued:true}>{
  try{
   const first=await tx(tenant,async c=>{const r=await state(c,tenant);await lockJob(c,tenant,job);return r.data.intents.find(i=>i.id===job.target);});must(first,'BILLING_INTENT');
   const evidence=await provider.lookup(tenant,job.target);
   if(evidence){must(['UNKNOWN','PENDING','DECLINED','SUCCEEDED'].includes(evidence.status)&&evidence.currency===first.currency&&evidence.amount===first.amount,'BILLING_PROVIDER_MISMATCH');must(!origin||origin.reference===evidence.reference,'BILLING_EVENT_MAPPING');}
   return await tx(tenant,async(c,now)=>{
    const r=await state(c,tenant),row=await lockJob(c,tenant,job),current=r.data.intents.find(i=>i.id===job.target);must(current,'BILLING_INTENT');
    const reference=evidence?.reference??row.provider_reference??current.providerReference??null;
    if(evidence)must((!row.provider_reference||row.provider_reference===evidence.reference)&&(!current.providerReference||current.providerReference===evidence.reference),'BILLING_PROVIDER_REFERENCE');
    let data=r.data;const alreadyTerminal=current.state==='SUCCEEDED'||current.state==='DECLINED';
    if(evidence&&!alreadyTerminal)data=applyBilling(data,{type:'OUTCOME',intent:job.target,...evidence},now.toISOString());
    const updated=data.intents.find(i=>i.id===job.target)!;const terminal=updated.state==='SUCCEEDED'||updated.state==='DECLINED';
    const observations=terminal?row.observations:row.observations+1,status=terminal?'DONE':observations>=maxObservations?'DEAD':'READY',due=new Date(+now+policy.retrySeconds*1000);
    if(terminal){must(reference,'BILLING_PROVIDER_REFERENCE');await acknowledge(c,tenant,data,job.target,reference);}
    else await c.query("UPDATE fox_billing_qa.inbox SET state=$3,attempt=$4,due=$5,last_error=$6 WHERE tenant_id=$1 AND payload->>'intent'=$2 AND state='PENDING'",[tenant,job.target,status==='DEAD'?'DEAD':'PENDING',row.attempt,due,status==='DEAD'?'BILLING_OUTCOME_UNRESOLVED':null]);
    if(job.id.startsWith('recovery-'))await recoveryAudit(c,tenant,{revision:r.revision,data},'RECOVERY_'+(terminal?'TERMINAL':'PENDING'),'recovery-outcome-'+job.token,{generation:job.id,intent:job.target,reference,outcome:updated.state,observations,attempt:row.attempt,jobState:status});
    else await save(c,tenant,r.revision,data,null,'RECONCILIATION_'+(terminal?'TERMINAL':'PENDING'),'reconcile-'+job.token);
    await finishJob(c,tenant,job,status,due,observations,reference,status==='DEAD'?'BILLING_OUTCOME_UNRESOLVED':null);
    return terminal?{duplicate:false}:{queued:true};
   });
  }catch(error){await releaseFailed(tenant,job,error);throw error;}
 }
 async function reconcileStored(tenant:string,id:string){
  const stored=await tx(tenant,async(c,now)=>{
   const message=(await c.query('SELECT payload,digest,state FROM fox_billing_qa.inbox WHERE tenant_id=$1 AND id=$2',[tenant,id])).rows[0];must(message&&message.state!=='DEAD','BILLING_INBOX_TERMINAL');
   if(message.state==='APPLIED')return{message,terminal:true};
   const r=await state(c,tenant),event=message.payload as QaBillingEvent,intent=r.data.intents.find(i=>i.id===event.intent);must(intent,'BILLING_EVENT_MAPPING');
   if(intent.state==='SUCCEEDED'||intent.state==='DECLINED'){
    const known=(await c.query('SELECT provider_reference FROM fox_billing_qa.jobs WHERE tenant_id=$1 AND id=$2',[tenant,'reconcile-'+intent.id])).rows[0];
    const reference=intent.reference??intent.providerReference??known?.provider_reference;
    if(reference){must(reference===event.reference,'BILLING_EVENT_MAPPING');await acknowledge(c,tenant,r.data,event.intent,reference);await save(c,tenant,r.revision,r.data,null,'EVENT_RECONCILED','event-'+event.id);return{message,terminal:true,newReceipt:true};}
   }
   await ensureReconciliation(c,tenant,r.data,now,event.intent);return{message,terminal:false};
  });
  if(stored.terminal)return{duplicate:!stored.newReceipt};
  const event=stored.message.payload as QaBillingEvent,job=await claimJob(tenant,true,'reconcile-'+event.intent);
  if(!job)return{queued:true};
  return processReconciliation(tenant,job,event);
 }
 async function ingest(raw:string,signature:string){
  must(eventVerifier,'BILLING_EVENT_AUTH_REQUIRED');const event=eventVerifier(raw,signature),tenant=event.tenant,hash=digest(raw);
  await tx(tenant,async(c,now)=>{
   const r=await state(c,tenant);must(r.data.intents.some(i=>i.id===event.intent),'BILLING_EVENT_MAPPING');
   await c.query('INSERT INTO fox_billing_qa.inbox(tenant_id,id,digest,payload,due) VALUES($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING',[tenant,event.id,hash,event,now]);
   const prior=(await c.query('SELECT digest FROM fox_billing_qa.inbox WHERE tenant_id=$1 AND id=$2',[tenant,event.id])).rows[0];must(prior?.digest===hash,'BILLING_EVENT_CONFLICT');
  });return reconcileStored(tenant,event.id);
 }
 async function resumeInbox(tenant:string,limit=50){
  must(Number.isSafeInteger(limit)&&limit>=1&&limit<=100,'BILLING_BATCH');
  const rows=await tx(tenant,async(c,now)=>(await c.query("SELECT id FROM fox_billing_qa.inbox WHERE tenant_id=$1 AND state='PENDING' AND due<=$2 ORDER BY due,id LIMIT $3",[tenant,now,limit])).rows),results=[];
  for(const row of rows){try{results.push({id:row.id,ok:true,...await reconcileStored(tenant,String(row.id))});}catch{results.push({id:row.id,ok:false});}}return results;
 }
 async function reconcileUnresolved(tenant:string,limit=50){
  must(Number.isSafeInteger(limit)&&limit>=1&&limit<=100,'BILLING_BATCH');
  await tx(tenant,async(c,now)=>{const r=await state(c,tenant);await ensureReconciliation(c,tenant,r.data,now);});
  const results=[];for(let n=0;n<limit;n++){const job=await claimJob(tenant,true);if(!job)break;try{results.push({id:job.id,ok:true,...await processReconciliation(tenant,job)});}catch{results.push({id:job.id,ok:false});}}return results;
 }
  return{enqueue,claim,run,ingest,resumeInbox,reconcileUnresolved,requestRecovery,inspect:(tenant:string)=>tx(tenant,async c=>({...(await state(c,tenant)),jobs:(await c.query('SELECT id,kind,target,state,attempt,observations,provider_reference,due,last_error FROM fox_billing_qa.jobs WHERE tenant_id=$1 ORDER BY id',[tenant])).rows,inbox:(await c.query('SELECT id,state FROM fox_billing_qa.inbox WHERE tenant_id=$1 ORDER BY id',[tenant])).rows}))};
}

/** Fake provider's ledger commits separately from billing, allowing real lost-response simulation. No network or card data. */
export function createDurableFakeProvider(pool:Pool){let mode:'SUCCESS'|'DECLINE'|'BEFORE_TIMEOUT'|'AFTER_TIMEOUT'|'PENDING'='SUCCESS';const tx=<T>(tenant:string,f:(c:PoolClient)=>Promise<T>)=>transaction(pool,async c=>{await verify(c,true);await bind(c,tenant);return f(c);});
 const adapter:SimulatedProvider={async collect(tenant,intent){if(mode==='BEFORE_TIMEOUT')throw Error('BILLING_OUTCOME_UNKNOWN');const accepted=await tx(tenant,async c=>{await c.query('INSERT INTO fox_billing_qa.provider VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT(tenant_id,intent_id) DO NOTHING',[tenant,intent.id,intent.currency,intent.amount,mode==='DECLINE'?'DECLINED':mode==='PENDING'?'PENDING':'SUCCEEDED','fake-'+randomUUID()]);const row=(await c.query('SELECT status,reference,currency,amount FROM fox_billing_qa.provider WHERE tenant_id=$1 AND intent_id=$2',[tenant,intent.id])).rows[0] as ProviderEvidence;must(row.currency===intent.currency&&row.amount===intent.amount,'BILLING_PROVIDER_CONFLICT');return row;});if(mode==='AFTER_TIMEOUT')throw Error('BILLING_OUTCOME_UNKNOWN');return accepted;},lookup:(tenant,id)=>tx(tenant,async c=>(await c.query('SELECT status,reference,currency,amount FROM fox_billing_qa.provider WHERE tenant_id=$1 AND intent_id=$2',[tenant,id])).rows[0]??null)};
 return{adapter,setMode:(v:typeof mode)=>{mode=v;},resolve:(tenant:string,intent:string,status:'SUCCEEDED'|'DECLINED'='SUCCEEDED')=>tx(tenant,async c=>{must(['SUCCEEDED','DECLINED'].includes(status),'BILLING_PROVIDER_STATUS');await c.query("UPDATE fox_billing_qa.provider SET status=$3 WHERE tenant_id=$1 AND intent_id=$2 AND status='PENDING'",[tenant,intent,status]);})};
}
