/** Isolated QA process driver. Connection secrets enter only on stdin and are never echoed. */
import {Pool} from 'pg';
import {createQaBillingWorker,createDurableFakeProvider,type QaClockPolicy} from '../../src/billing-qa.js';
import {createQaEventTransport} from '../../src/billing-events.js';
type Input={url:string;tenant:string;now:string;action:'COMMIT_BARRIER'|'RECOVERY_LOOKUP_BARRIER'|'RECONCILE'|'REPLAY'|'INSPECT';job?:Parameters<ReturnType<typeof createQaBillingWorker>['run']>[1];packet?:{raw:string;signature:string};qaSecretHex?:string};
let raw='';for await(const chunk of process.stdin)raw+=String(chunk);
const input=JSON.parse(raw) as Input,u=new URL(input.url);
if(u.hostname!=='127.0.0.1'||u.username!=='fox_billing_worker_qa'||!/^\/fox_u6_[a-f0-9]+$/.test(u.pathname))throw Error('QA_PROCESS_BINDING');
const pool=new Pool({connectionString:input.url,max:3}),clock=()=>new Date(input.now),transport=createQaEventTransport(()=>Math.floor(+clock()/1000),input.qaSecretHex?Buffer.from(input.qaSecretHex,'hex'):undefined);
const policy:QaClockPolicy={version:1,qaOnly:true,maxAttempts:3,retrySeconds:2,leaseSeconds:10},provider=createDurableFakeProvider(pool),worker=createQaBillingWorker(pool,provider.adapter,policy,clock,transport.verify);
try{
 let result:unknown;
 if(input.action==='COMMIT_BARRIER'){
  if(!input.job)throw Error('QA_PROCESS_JOB');await worker.run(input.tenant,input.job);
  process.stdout.write('U6_BARRIER AFTER_FINANCIAL_COMMIT\n');
  await new Promise(resolve=>setTimeout(resolve,10000));throw Error('QA_PROCESS_NOT_KILLED');
 }else if(input.action==='RECOVERY_LOOKUP_BARRIER'){
  const blocked=createQaBillingWorker(pool,{...provider.adapter,async lookup(t,i){const evidence=await provider.adapter.lookup(t,i);process.stdout.write('U6_BARRIER AFTER_PROVIDER_LOOKUP\n');await new Promise(resolve=>setTimeout(resolve,10000));return evidence;}},policy,clock);
  result=await blocked.reconcileUnresolved(input.tenant,1);
 }else if(input.action==='RECONCILE')result=await worker.reconcileUnresolved(input.tenant);
 else if(input.action==='REPLAY'){
  if(!input.packet)throw Error('QA_PROCESS_EVENT');
  // The identical authenticated bytes/MAC are replayed under a synthetic test key received privately on stdin.
  result=await worker.ingest(input.packet.raw,input.packet.signature);
 }else if(input.action==='INSPECT'){
  const r=await worker.inspect(input.tenant);result={revision:r.revision,journal:r.data.journal,events:r.data.events,jobs:r.jobs};
 }else throw Error('QA_PROCESS_ACTION');
 process.stdout.write('U6_RESULT '+JSON.stringify({pid:process.pid,result})+'\n');
}catch(error){process.stdout.write('U6_ERROR '+JSON.stringify({code:error instanceof Error&&/^(BILLING|QA_PROCESS)_[A-Z_]+$/.test(error.message)?error.message:'QA_PROCESS_FAILURE'})+'\n');process.exitCode=1;}
finally{transport.destroy();await pool.end();}
