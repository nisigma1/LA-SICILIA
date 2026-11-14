import {beforeAll,beforeEach,afterEach,afterAll,it,expect,inject} from 'vitest';
import {Pool} from 'pg';import {randomUUID,generateKeyPairSync,sign,createHash} from 'node:crypto';
import {createServer} from 'node:http';
import {issuerFixture} from './support/issuer.js';import type {QaDatabase} from './support/postgres-setup.js';
import {startControlApi} from '../src/http.js';import {migrateControlPlane} from '../src/database.js';
import {migrateDeviceControlPlane,deviceMigrationSql,deviceMigrationDigest} from '../src/device-migration.js';
import {createEphemeralQaSigner,type QaSigner} from '../src/license-signer.js';
import {deviceProofBytes,type DeviceChallenge} from '../src/device-proof.js';
import {verifyEntitlement,publicDeviceKey,deviceThumbprint,type LicenseBinding} from '../src/license-format.js';

type Json=Record<string,unknown>;
const policy={version:1 as const,id:'QA-U5C-600-120-V1',leaseSeconds:600,graceSeconds:120,renewAfterSeconds:300,clockToleranceSeconds:2,settlementSeconds:0,allowPreCutoffSettlement:false,capabilities:['pos.work','history.read','staff.manage']};
let clusterAdmin:Pool,admin:Pool,owner:Pool,pool:Pool,issuer:Awaited<ReturnType<typeof issuerFixture>>,api:Awaited<ReturnType<typeof startControlApi>>,database:string,now=1900000000,tenantId:string,locationId:string,accounts:Record<string,string>,failSigner=false,holdSigner:(()=>Promise<void>)|undefined;
const signer=createEphemeralQaSigner({environment:'ISOLATED_QA',kid:'qa-u5c-cloud'}),qaSigner:QaSigner={...signer,async signDer(input){if(failSigner)throw Error('QA_SIGNER_UNAVAILABLE');const hold=holdSigner;holdSigner=undefined;if(hold)await hold();return signer.signDer(input);}};
const fresh=()=>({requestId:randomUUID()}),prefix=(t=tenantId,l=locationId)=>`/v1/tenants/${t}/locations/${l}/device`;
async function call(subject:string|null,method:string,path:string,data?:unknown,claims:Json={}){const token=subject===null?null:await issuer.token(subject,claims);const response=await fetch(api.url+path,{method,headers:{...(token?{authorization:'Bearer '+token}:{}),...(data!==undefined?{'content-type':'application/json'}:{})},...(data===undefined?{}:{body:JSON.stringify(data)})});return{status:response.status,data:await response.json() as Json};}
async function createTenant(subject:string){const claim=await call(subject,'POST','/v1/claims',{...fresh(),businessName:'QA Device '+randomUUID(),evidenceRef:'qa-evidence:'+randomUUID()});expect(claim.status).toBe(200);const reviewed=await call('reviewer','POST',`/v1/claims/${claim.data.id}/review`,{...fresh(),expectedRevision:1,decision:'APPROVE',reviewEvidenceRef:'qa-review:'+randomUUID()});expect(reviewed.status).toBe(200);return reviewed.data.tenantId as string;}
const key=()=>{const pair=generateKeyPairSync('ec',{namedCurve:'prime256v1'});return{...pair,publicKey:publicDeviceKey(pair.publicKey.export({format:'jwk'})),deviceId:randomUUID()};};
async function challenge(k=key(),purpose='ENROLL',expectedGeneration=0,subject='owner',base=prefix()){
 const operationId=randomUUID(),input={...fresh(),operationId,purpose,deviceId:k.deviceId,publicKey:k.publicKey,expectedGeneration,protection:'QA_CNG_SOFTWARE'};
 const response=await call(subject,'POST',base+'/challenge',input);return{k,input,response,wire:response.data.challenge as DeviceChallenge,operationId,base};
}
function completion(c:Awaited<ReturnType<typeof challenge>>,extra:Json={}){return{requestId:c.operationId,challengeId:c.wire.id,nonce:c.wire.nonce,signature:sign('sha256',deviceProofBytes(c.wire),{key:c.k.privateKey,dsaEncoding:'ieee-p1363'}).toString('base64url'),...extra};}
async function enroll(){const c=await challenge();expect(c.response.status).toBe(200);const input=completion(c),response=await call('owner','POST',c.base+'/enroll',input);expect(response.status).toBe(200);return{c,input,response};}
beforeAll(async()=>{
 const original=inject('qaDatabase') as QaDatabase;clusterAdmin=new Pool({connectionString:original.adminUrl,max:4});database='fox_u5c_qa_'+randomUUID().replaceAll('-','');
 await clusterAdmin.query('CREATE DATABASE '+database+' OWNER fox_cp_owner');const url=(value:string)=>{const parsed=new URL(value);parsed.pathname='/'+database;return parsed.href;};admin=new Pool({connectionString:url(original.adminUrl),max:4});owner=new Pool({connectionString:url(original.ownerUrl),max:2});pool=new Pool({connectionString:url(original.apiUrl),max:6});
 const c=await owner.connect();try{await migrateControlPlane(c);await migrateDeviceControlPlane(c);}finally{c.release();}issuer=await issuerFixture();
});
beforeEach(async()=>{
 now=1900000000;failSigner=false;holdSigner=undefined;await admin.query('SELECT 1');await admin.query('TRUNCATE fox_control.accounts CASCADE');
 api=await startControlApi(pool,{issuer:issuer.issuer,audience:issuer.audience,clientIds:['fox-qa-native'],isolatedQa:true,cooldownMs:0},{requestsPerMinute:10000,devices:{signer:qaSigner,policy,challengeTtlSeconds:60,now:()=>now}});
 accounts={};for(const name of ['owner','other','reviewer'])accounts[name]=(await call(name,'GET','/v1/me')).data.accountId as string;
 await admin.query("INSERT INTO fox_control.platform_grants(account_id,capability,active) VALUES($1,'claim.review',true)",[accounts.reviewer]);tenantId=await createTenant('owner');const loc=await call('owner','POST',`/v1/tenants/${tenantId}/locations`,{...fresh(),name:'Device QA'});expect(loc.status).toBe(200);locationId=loc.data.id as string;
});
afterEach(async()=>{await api.close();await admin.query('DROP TRIGGER IF EXISTS qa_device_fail ON fox_control.audit_events');await admin.query('DROP FUNCTION IF EXISTS fox_control.qa_device_fail()');});
afterAll(async()=>{await pool?.end();await owner?.end();await admin?.end();await issuer?.close();if(!/^fox_u5c_qa_[a-f0-9]{32}$/.test(database))throw Error('QA database guard');await clusterAdmin.query('DROP DATABASE '+database+' WITH (FORCE)');await clusterAdmin.end();});

it('explicit v2 migration is repeatable, checksum-verified, RLS-protected and non-owner API cannot alter it',async()=>{
 const c=await owner.connect();try{await migrateDeviceControlPlane(c);}finally{c.release();}
 expect((await admin.query('SELECT version,digest FROM fox_control.schema_migrations ORDER BY version')).rows[1]).toEqual({version:2,digest:deviceMigrationDigest()});
 expect(deviceMigrationSql()).toContain('one_active_device_per_location');await expect(pool.query('DROP TABLE fox_control.device_enrollments')).rejects.toThrow();
 expect((await admin.query("SELECT relrowsecurity,relforcerowsecurity FROM pg_class WHERE oid='fox_control.device_enrollments'::regclass")).rows[0]).toEqual({relrowsecurity:true,relforcerowsecurity:true});
});
it.each([null,'other'])('rejects missing account/current ownership %s and forged OWNER metadata',async subject=>{
 const c=await challenge(key(),'ENROLL',0,subject as string);expect(c.response.status).toBe(subject===null?401:404);
 expect((await call('other','GET',prefix()+'/status',undefined,{roles:['OWNER'],owner:true})).status).toBe(404);
 expect((await admin.query('SELECT count(*)::int AS n FROM fox_control.device_challenges')).rows[0].n).toBe(0);
});
it('rejects extra actor, fake attestation and delegated ADMIN without enrollment authority',async()=>{
 const c=await challenge();for(const extra of [{actorId:accounts.owner},{hardwareAttested:true},{owner:true}])expect((await call('owner','POST',prefix()+'/challenge',{...c.input,...fresh(),...extra})).status).toBe(422);
 await call('owner','POST',`/v1/tenants/${tenantId}/memberships`,{...fresh(),accountId:accounts.other,expectedRevision:0,capabilities:['locations.read','locations.write']});expect((await challenge(key(),'ENROLL',0,'other')).response.status).toBe(404);
});
it('actual P256 proof enrolls once, signs server-owned claims and stores no raw nonce in durable outcome/audit',async()=>{
 const e=await enroll();expect(e.response.data.signingState).toBe('SIGNED');const binding=e.response.data.binding as LicenseBinding;
 const claims=verifyEntitlement(e.response.data.document,{environment:'ISOLATED_QA',keys:new Map([[signer.kid,signer.publicKey]])},binding,0);expect(claims.deviceId).toBe(e.c.k.deviceId);expect(claims.policy).toEqual(policy);expect(claims.keyThumbprint).toBe(deviceThumbprint(e.c.k.publicKey));
 const durable=JSON.stringify((await admin.query('SELECT result FROM fox_control.idempotency')).rows)+(JSON.stringify((await admin.query('SELECT metadata FROM fox_control.audit_events')).rows));expect(durable.includes(e.c.wire.nonce)).toBe(false);
 expect((await admin.query('SELECT nonce_hash FROM fox_control.device_challenges')).rows[0].nonce_hash).toBe(createHash('sha256').update(e.c.wire.nonce).digest('hex'));
});
it('two real connections racing enrollment complete yield one active row and one generation',async()=>{
 const a=await challenge(),b=await challenge();const responses=await Promise.all([call('owner','POST',prefix()+'/enroll',completion(a)),call('owner','POST',prefix()+'/enroll',completion(b))]);expect(responses.map(r=>r.status).sort()).toEqual([200,409]);
 expect((await admin.query("SELECT state,generation FROM fox_control.device_enrollments WHERE state='ACTIVE'")).rows).toEqual([{state:'ACTIVE',generation:1}]);
});
it('lost committed response retries same exact operation without duplicate enrollment, revision or audit',async()=>{
 const e=await enroll();const before=(await admin.query('SELECT count(*)::int AS n FROM fox_control.audit_events')).rows[0].n;
 const retry=await call('owner','POST',prefix()+'/enroll',e.input);expect(retry).toEqual(e.response);expect((await admin.query('SELECT count(*)::int AS n FROM fox_control.audit_events')).rows[0].n).toBe(before);
 expect((await call('owner','POST',prefix()+'/enroll',{...e.input,signature:Buffer.alloc(64).toString('base64url')})).status).toBe(409);
});
it('nonce/key/purpose tampering and expired proof do not mutate enrollment or consume a valid challenge',async()=>{
 const c=await challenge(),good=completion(c);for(const extra of [{nonce:Buffer.alloc(32).toString('base64url')},{signature:Buffer.alloc(64).toString('base64url')},{signature:sign('sha256',deviceProofBytes({...c.wire,purpose:'RENEW'}),{key:c.k.privateKey,dsaEncoding:'ieee-p1363'}).toString('base64url')}])expect((await call('owner','POST',prefix()+'/enroll',{...good,...extra})).status).not.toBe(200);
 expect((await admin.query('SELECT count(*)::int AS n FROM fox_control.device_enrollments')).rows[0].n).toBe(0);now+=61;expect((await call('owner','POST',prefix()+'/enroll',good)).status).toBe(410);
});
it('disabled authority between challenge and commit, foreign location, or archived location denies completion',async()=>{
 const c=await challenge(),input=completion(c);await admin.query("UPDATE fox_control.accounts SET state='DISABLED' WHERE id=$1",[accounts.owner]);expect((await call('owner','POST',prefix()+'/enroll',input)).status).toBe(403);
 await admin.query("UPDATE fox_control.accounts SET state='ACTIVE' WHERE id=$1",[accounts.owner]);expect((await call('owner','POST',prefix(tenantId,randomUUID())+'/enroll',input)).status).toBe(404);
 await call('owner','PATCH',`/v1/tenants/${tenantId}/locations/${locationId}`,{...fresh(),expectedRevision:1,name:'Device QA',state:'ARCHIVED'});expect((await call('owner','POST',prefix()+'/enroll',input)).status).toBe(404);
});
it('audit failure rolls back challenge consumption, enrollment, decision and request outcome together',async()=>{
 const c=await challenge(),input=completion(c);await admin.query("CREATE FUNCTION fox_control.qa_device_fail() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.action='device.enrolled' THEN RAISE EXCEPTION 'QA_DEVICE_AUDIT'; END IF; RETURN NEW; END $$;CREATE TRIGGER qa_device_fail BEFORE INSERT ON fox_control.audit_events FOR EACH ROW EXECUTE FUNCTION fox_control.qa_device_fail()");
 expect((await call('owner','POST',prefix()+'/enroll',input)).status).toBe(503);expect((await admin.query('SELECT consumed FROM fox_control.device_challenges')).rows[0].consumed).toBe(false);expect((await admin.query('SELECT count(*)::int AS n FROM fox_control.entitlement_decisions')).rows[0].n).toBe(0);
 await admin.query('DROP TRIGGER qa_device_fail ON fox_control.audit_events');expect((await call('owner','POST',prefix()+'/enroll',input)).status).toBe(200);
});
it('signer failure leaves a recoverable immutable queued decision; retry publishes the same decision',async()=>{
 failSigner=true;const e=await enroll();expect(e.response.data.signingState).toBe('PENDING');expect(e.response.data.document).toBeNull();failSigner=false;
 const retry=await call('owner','POST',prefix()+'/enroll',e.input);expect(retry.status).toBe(200);expect(retry.data.decisionId).toBe(e.response.data.decisionId);expect(retry.data.signingState).toBe('SIGNED');
 expect((await admin.query('SELECT count(*)::int AS n FROM fox_control.entitlement_decisions')).rows[0].n).toBe(1);
});
it('revocation survives API restart, denies stale enrollment replay and renewal, and never grants a second device',async()=>{
 const e=await enroll(),binding=e.response.data.binding as LicenseBinding;const revoked=await call('owner','POST',prefix()+'/revoke',{...fresh(),enrollmentId:binding.enrollmentId,expectedRevision:1,reason:'QA_SECURITY_TEST'});expect(revoked.status).toBe(200);
 await api.close();api=await startControlApi(pool,{issuer:issuer.issuer,audience:issuer.audience,clientIds:['fox-qa-native'],isolatedQa:true},{devices:{signer:qaSigner,policy,challengeTtlSeconds:60,now:()=>now}});
 expect((await call('owner','POST',prefix()+'/enroll',e.input)).status).toBe(409);expect((await challenge(e.c.k,'RENEW',1)).response.status).toBe(409);expect((await challenge()).response.status).toBe(409);
 expect((await call('owner','GET',prefix()+'/status')).data.state).toBe('REVOKED');
});
it('a real fresh renewal proof advances entitlement revision once and rejects an old generation',async()=>{
 const e=await enroll(),c=await challenge(e.c.k,'RENEW',1);expect(c.response.status).toBe(200);const input=completion(c);const renewed=await call('owner','POST',prefix()+'/renew',input);expect(renewed.status).toBe(200);expect(renewed.data.revision).toBe(2);
 expect(await call('owner','POST',prefix()+'/renew',input)).toEqual(renewed);expect((await challenge(e.c.k,'RENEW',0)).response.status).toBe(409);
});
it('an actual lost HTTP response leaves one durable enrollment and retry outcome',async()=>{
 const c=await challenge(),input=completion(c),token=await issuer.token('owner');
 const proxy=createServer(async(req,res)=>{const chunks:Buffer[]=[];for await(const b of req)chunks.push(Buffer.from(b));await fetch(api.url+prefix()+'/enroll',{method:'POST',headers:{authorization:req.headers.authorization!,'content-type':'application/json'},body:Buffer.concat(chunks).toString()});res.destroy();});
 await new Promise<void>(resolve=>proxy.listen(0,'127.0.0.1',resolve));const address=proxy.address();if(!address||typeof address==='string')throw Error('QA proxy');
 try{
  await expect(fetch(`http://127.0.0.1:${address.port}/drop`,{method:'POST',headers:{authorization:'Bearer '+token,'content-type':'application/json'},body:JSON.stringify(input)})).rejects.toThrow();
  const result=await call('owner','POST',prefix()+'/enroll',input);expect(result.status).toBe(200);expect(result.data.signingState).toBe('SIGNED');
  expect((await admin.query('SELECT count(*)::int AS n FROM fox_control.device_enrollments')).rows[0].n).toBe(1);expect((await admin.query("SELECT count(*)::int AS n FROM fox_control.audit_events WHERE action='device.enrolled'")).rows[0].n).toBe(1);
 }finally{proxy.closeAllConnections();await new Promise<void>(resolve=>proxy.close(()=>resolve()));}
});
it('SQL NULL/extra/private public-key inputs fail CHECK constraints rather than three-valued logic',async()=>{
 const k=key(),location=await call('owner','POST',`/v1/tenants/${tenantId}/locations`,{...fresh(),name:'SQL constraints'});expect(location.status).toBe(200);
 for(const publicKey of [{},{...k.publicKey,x:null},{...k.publicKey,d:'PUBLIC_INVALID_TEST'},{kty:'EC',crv:'P-256',x:k.publicKey.x}]){
  await expect(admin.query('INSERT INTO fox_control.device_enrollments(id,tenant_id,location_id,device_id,public_key,key_thumbprint,protection,generation,created_by) VALUES($1,$2,$3,$4,$5,$6,$7,1,$8)',[randomUUID(),tenantId,location.data.id,randomUUID(),publicKey,createHash('sha256').update(randomUUID()).digest('hex'),'QA_CNG_SOFTWARE',accounts.owner])).rejects.toMatchObject({code:'23514'});
 }
 expect((await admin.query('SELECT count(*)::int AS n FROM fox_control.device_enrollments')).rows[0].n).toBe(0);
});
it('normal SQL APIs cannot delete history or mutate an enrollment identity or reactivate a revoked identity',async()=>{
 const e=await enroll(),id=(e.response.data.binding as LicenseBinding).enrollmentId;
 for(const [field,value] of [['device_id',randomUUID()],['key_thumbprint','0'.repeat(64)],['public_key',{}],['generation',2],['created_by',accounts.other],['hardware_attested',true]]){
  await expect(admin.query(`UPDATE fox_control.device_enrollments SET ${field}= $1,revision=revision+1,entitlement_revision=entitlement_revision+1 WHERE id=$2`,[value,id])).rejects.toMatchObject({code:'P0001'});
 }
 await expect(pool.query('DELETE FROM fox_control.device_enrollments')).rejects.toThrow();await expect(pool.query('TRUNCATE fox_control.audit_events')).rejects.toThrow();
 expect((await call('owner','POST',prefix()+'/revoke',{...fresh(),enrollmentId:id,expectedRevision:1,reason:'QA_SECURITY_TEST'})).status).toBe(200);
 await expect(admin.query("UPDATE fox_control.device_enrollments SET state='ACTIVE',revocation_reason=NULL,revision=revision+1,entitlement_revision=entitlement_revision+1 WHERE id=$1",[id])).rejects.toMatchObject({code:'P0001'});
 expect((await admin.query('SELECT state FROM fox_control.device_enrollments WHERE id=$1',[id])).rows[0].state).toBe('REVOKED');
});
it('a delayed signer cannot publish old ACTIVE after a committed revocation',async()=>{
 const c=await challenge(),input=completion(c);let release!:()=>void,entered!:()=>void;const started=new Promise<void>(resolve=>entered=resolve),waiting=new Promise<void>(resolve=>release=resolve);holdSigner=async()=>{entered();await waiting;};
 const completionRequest=call('owner','POST',prefix()+'/enroll',input);await started;
 try{
  const row=(await admin.query('SELECT id FROM fox_control.device_enrollments')).rows[0];expect(row).toBeDefined();const revoked=await call('owner','POST',prefix()+'/revoke',{...fresh(),enrollmentId:row.id,expectedRevision:1,reason:'QA_SECURITY_TEST'});expect(revoked.status).toBe(200);
 }finally{release();}
 expect((await completionRequest).status).toBe(409);
 expect((await admin.query('SELECT revision,signing_state FROM fox_control.entitlement_decisions ORDER BY revision')).rows).toEqual([{revision:1,signing_state:'PENDING'},{revision:2,signing_state:'SIGNED'}]);
 expect((await call('owner','POST',prefix()+'/enroll',input)).status).toBe(409);
});
it('new device RLS refuses foreign records and pooled scope does not persist after rollback',async()=>{
 const foreignTenant=await createTenant('other'),foreignLocation=await call('other','POST',`/v1/tenants/${foreignTenant}/locations`,{...fresh(),name:'Foreign'}),foreignPrefix=prefix(foreignTenant,foreignLocation.data.id as string),c=await challenge(key(),'ENROLL',0,'other',foreignPrefix);expect(c.response.status).toBe(200);
 expect((await call('other','POST',foreignPrefix+'/enroll',completion(c))).status).toBe(200);expect((await call('owner','GET',foreignPrefix+'/status')).status).toBe(404);
 const connection=await pool.connect();try{await connection.query('BEGIN');await connection.query("SELECT set_config('fox.actor',$1,true),set_config('fox.tenant',$2,true)",[accounts.owner,tenantId]);expect((await connection.query('SELECT * FROM fox_control.device_enrollments')).rows).toEqual([]);await connection.query('ROLLBACK');expect((await connection.query('SELECT * FROM fox_control.device_enrollments')).rows).toEqual([]);}finally{await connection.query('ROLLBACK').catch(()=>{});connection.release();}
 expect((await admin.query('SELECT count(*)::int AS n FROM fox_control.device_enrollments')).rows[0].n).toBe(1);
});
