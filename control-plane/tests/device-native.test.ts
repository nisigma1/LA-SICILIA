import {beforeAll,beforeEach,afterEach,afterAll,it,expect,inject} from 'vitest';
import {Pool} from 'pg';import fs from 'node:fs';import path from 'node:path';import {pathToFileURL} from 'node:url';import {randomUUID,randomInt,createHash} from 'node:crypto';import {spawn,spawnSync} from 'node:child_process';import {build} from 'esbuild';import electronModule from 'electron';
import type {QaDatabase} from './support/postgres-setup.js';import {issuerFixture} from './support/issuer.js';import {startControlApi} from '../src/http.js';import {migrateControlPlane} from '../src/database.js';import {migrateDeviceControlPlane} from '../src/device-migration.js';import {createEphemeralQaSigner} from '../src/license-signer.js';
const repo=path.resolve('..'),out=path.join(repo,'outputs/universal-u5c/evidence/native'),work=path.join(repo,'work','u5c-native-'+randomUUID());
const electron=electronModule as unknown as string;
const signer=createEphemeralQaSigner({environment:'ISOLATED_QA',kid:'qa-u5c-native'}),policy={version:1 as const,id:'QA-U5C-NATIVE-600-V1',leaseSeconds:600,graceSeconds:0,renewAfterSeconds:300,clockToleranceSeconds:2,settlementSeconds:0,allowPreCutoffSettlement:false,capabilities:['pos.work','history.read','staff.manage']};
type Json=Record<string,unknown>;interface Prepared {directory:string;contextDirectory:string;owner:string;table:string;binding:{enrollmentId:string;deviceId:string};publicKey:JsonWebKey;timings:Json}
let cluster:Pool,owner:Pool,pool:Pool,admin:Pool,issuer:Awaited<ReturnType<typeof issuerFixture>>,api:Awaited<ReturnType<typeof startControlApi>>,database:string,tenantId:string,locationId:string,pin:string;let counter=0;const cleanupRoots=new Set<string>(),processes:Json[]=[];
const baseEnv=()=>{const env={...process.env};for(const k of Object.keys(env))if(k.startsWith('FOX_')||k==='ELECTRON_RUN_AS_NODE')delete env[k];return{...env,NODE_ENV:'test'};};
async function call(subject:string,method:string,url:string,body?:unknown){const token=await issuer.token(subject),r=await fetch(api.url+url,{method,headers:{authorization:'Bearer '+token,...(body?{'content-type':'application/json'}:{})},...(body?{body:JSON.stringify(body)}:{})});const data=await r.json() as Json;expect(r.status).toBe(200);return data;}
const config=()=>({issuer:issuer.issuer,audience:issuer.audience,clientIds:['fox-qa-native'],isolatedQa:true,cooldownMs:0});
async function helper(action:string,extra:Json={}):Promise<Json>{
 const token=action==='PREPARE'||action==='DEVICE_ONLY'?await issuer.token('owner'):'';const cfg={action,apiUrl:api.url,token,tenantId,locationId,deviceId:randomUUID(),pin,kid:signer.kid,publicKey:signer.publicKey,...extra};
 // Keep this process's real HTTP/JWKS server responsive while the client runs.
 const r=await new Promise<{status:number|null;stdout:string;stderr:string;error?:string}>(resolve=>{
  const child=spawn(electron,[path.join(work,'prepare.mjs')],{cwd:repo,env:{...baseEnv(),ELECTRON_RUN_AS_NODE:'1'},stdio:['pipe','pipe','pipe'],windowsHide:true});let stdout='',stderr='',done=false;
  const finish=(status:number|null,error?:string)=>{if(done)return;done=true;clearTimeout(timer);resolve({status,stdout,stderr,error});};
  const timer=setTimeout(()=>{if(child.pid)spawnSync('taskkill',['/PID',String(child.pid),'/T','/F'],{windowsHide:true,timeout:5000,stdio:'ignore'});finish(null,'Owned QA helper exceeded original30000ms');},30000);
  child.stdout.on('data',b=>{stdout+=String(b);});child.stderr.on('data',b=>{stderr+=String(b);});child.on('error',()=>finish(null,'QA helper start'));child.on('close',status=>finish(status));child.stdin.on('error',()=>{});child.stdin.end(JSON.stringify(cfg));
 });
 const lines=String(r.stdout).split(/\r?\n/).filter(l=>l.startsWith('U5C_RESULT ')).map(l=>JSON.parse(l.slice(11)) as Json);for(const line of lines)if(line.initialRoot&&typeof line.directory==='string')cleanupRoots.add(line.directory);
 const clean=(text:string)=>[token,pin].filter(Boolean).reduce((s,v)=>s.replaceAll(v,'[REDACTED]'),text);fs.writeFileSync(path.join(out,`helper-${++counter}-${action}.log`),clean(String(r.stdout)+String(r.stderr)));
 expect(r.status,String(r.error??'helper exit')).toBe(0);expect(lines.length).toBeGreaterThan(0);return lines.at(-1)!;
}
async function native(prepared:Prepared,stage:string,directory:string){
 const module=await import(pathToFileURL(path.join(repo,'scripts/verification-process.mjs')).href) as {runVerificationProcess(executable:string,args:string[],options:{env:NodeJS.ProcessEnv;timeoutMs:number}):Promise<Json>};
 const env={...baseEnv(),FOX_VERIFY_DIR:prepared.directory,FOX_VERIFY_MANUAL:'1',FOX_VERIFY_LICENSE_QA:'1',FOX_QA_OWNER_SECRET:pin,FOX_U5C_STAGE:stage,FOX_U5C_OUT:directory,FOX_U5C_DRIVER:path.join(work,'driver.cjs')};
 const result=await module.runVerificationProcess(electron,[path.join(work,'app')],{env,timeoutMs:60000});processes.push({stage,directory:prepared.directory,...result});fs.writeFileSync(path.join(out,'processes.json'),JSON.stringify(processes,null,2));expect(result.timedOut).toBe(false);return result;
}
beforeAll(async()=>{
 fs.mkdirSync(out,{recursive:true});fs.mkdirSync(path.join(work,'app'),{recursive:true});fs.cpSync(path.join(repo,'dist'),path.join(work,'dist'),{recursive:true});
 await build({entryPoints:[path.join(repo,'tests/support/u5cNativePrepare.ts')],outfile:path.join(work,'prepare.mjs'),bundle:true,platform:'node',format:'esm',packages:'external',target:'node22'});
 await build({entryPoints:[path.join(repo,'electron/main/verify-staff-ui.ts')],outfile:path.join(work,'driver.cjs'),bundle:true,platform:'node',format:'cjs',external:['electron']});
 await build({entryPoints:{main:path.join(repo,'electron/main/index.ts'),preload:path.join(repo,'electron/preload/index.ts')},outdir:path.join(work,'app'),outExtension:{'.js':'.cjs'},bundle:true,platform:'node',format:'cjs',target:'node22',external:['electron','better-sqlite3'],define:{FOX_RELEASE:'false',FOX_QA_LICENSE_TRUST:JSON.stringify({kid:signer.kid,publicKey:signer.publicKey,provider:'SOFTWARE'})}});
 fs.copyFileSync(path.join(repo,'tests/support/u5cNativeHost.cjs'),path.join(work,'app/host.cjs'));fs.writeFileSync(path.join(work,'app/package.json'),JSON.stringify({name:'fox-u5c-isolated-qa',version:'0.7.2-rc.4',main:'host.cjs'}));
 const original=inject('qaDatabase') as QaDatabase;cluster=new Pool({connectionString:original.adminUrl});database='fox_u5c_native_'+randomUUID().replaceAll('-','');await cluster.query('CREATE DATABASE '+database+' OWNER fox_cp_owner');const url=(v:string)=>{const u=new URL(v);u.pathname='/'+database;return u.href;};
 owner=new Pool({connectionString:url(original.ownerUrl)});pool=new Pool({connectionString:url(original.apiUrl),max:5});admin=new Pool({connectionString:url(original.adminUrl)});const c=await owner.connect();try{await migrateControlPlane(c);await migrateDeviceControlPlane(c);}finally{c.release();}issuer=await issuerFixture();
},60000);
beforeEach(async()=>{
 await admin.query('TRUNCATE fox_control.accounts CASCADE');api=await startControlApi(pool,config(),{requestsPerMinute:10000,devices:{signer,policy,challengeTtlSeconds:60}});
 const reviewer=await call('reviewer','GET','/v1/me');await call('owner','GET','/v1/me');await admin.query("INSERT INTO fox_control.platform_grants(account_id,capability,active) VALUES($1,'claim.review',true)",[reviewer.accountId]);
 const claim=await call('owner','POST','/v1/claims',{requestId:randomUUID(),businessName:'QA Native '+randomUUID(),evidenceRef:'qa-evidence:'+randomUUID()});const reviewed=await call('reviewer','POST',`/v1/claims/${claim.id}/review`,{requestId:randomUUID(),expectedRevision:1,decision:'APPROVE',reviewEvidenceRef:'qa-review:'+randomUUID()});tenantId=reviewed.tenantId as string;
 const loc=await call('owner','POST',`/v1/tenants/${tenantId}/locations`,{requestId:randomUUID(),name:'Native QA'});locationId=loc.id as string;
 do{pin=String(randomInt(10000000,99999999));}while(/^(\d)\1+$|^(\d{2})\2+$|^(\d{3})\3+$/.test(pin)||'01234567890123456789'.includes(pin)||'98765432109876543210'.includes(pin));
});
afterEach(async()=>{for(const directory of cleanupRoots){try{await helper('CLEANUP',{directory});}catch(error){fs.writeFileSync(path.join(out,'cleanup-failure-'+createHash('sha256').update(directory).digest('hex').slice(0,8)+'.json'),JSON.stringify({directory,error:String(error)}));throw error;}}cleanupRoots.clear();if(api?.server.listening)await api.close();});
afterAll(async()=>{await pool?.end();await owner?.end();await admin?.end();await issuer?.close();if(database){if(!/^fox_u5c_native_[a-f0-9]{32}$/.test(database))throw Error('QA DB boundary');await cluster.query('DROP DATABASE '+database+' WITH (FORCE)');}await cluster?.end();});
it.each([1,2,3])('native cycle %i: actual enrollment → offline main → CASH → restart → backup/restore',async cycle=>{
 const prepared=await helper('PREPARE') as unknown as Prepared;const directory=path.join(out,'cycle-'+cycle);fs.mkdirSync(directory,{recursive:true});fs.writeFileSync(path.join(prepared.directory,'u5c-public.json'),JSON.stringify(prepared));await api.close();
 expect((await native(prepared,'BEFORE',directory)).status).toBe(0);expect((await native(prepared,'AFTER',directory)).status).toBe(0);
 const before=JSON.parse(fs.readFileSync(path.join(directory,'BEFORE.json'),'utf8')),after=JSON.parse(fs.readFileSync(path.join(directory,'AFTER.json'),'utf8'));expect(before.networkAttempts).toBe(0);expect(after.networkAttempts).toBe(0);
 expect((await admin.query("SELECT state,generation FROM fox_control.device_enrollments")).rows).toEqual([{state:'ACTIVE',generation:1}]);expect((await admin.query("SELECT count(*)::int AS n FROM fox_control.audit_events WHERE action='device.enrolled'")).rows[0].n).toBe(1);
 fs.writeFileSync(path.join(directory,'enrollment.json'),JSON.stringify({passed:true,tenantLocationAuthority:'real JWT plus independently reviewed synthetic claim',enrollment:prepared.binding,protection:'QA_CNG_SOFTWARE',hardwareAttested:false,timings:prepared.timings},null,2));
},180000);
it('native copied license/data rejection, learned revocation, and honest whole-snapshot offline limitation',async()=>{
 const a=await helper('PREPARE') as unknown as Prepared,b=await helper('DEVICE_ONLY',{locationId:randomUUID()}) as unknown as Prepared,directory=path.join(out,'clone-revocation');fs.mkdirSync(directory,{recursive:true});
 for(const p of [a,b])fs.writeFileSync(path.join(p.directory,'u5c-public.json'),JSON.stringify(p));
 const cache=(p:Prepared)=>path.join(p.contextDirectory,'fox-qa-entitlement.json'),db=(p:Prepared)=>path.join(p.contextDirectory,'fox.sqlite'),oldCache=fs.readFileSync(cache(a)),bOriginal=fs.readFileSync(db(b)),hash=(p:string)=>createHash('sha256').update(fs.readFileSync(p)).digest('hex');
 await api.close();expect((await native(a,'BEFORE',directory)).status).toBe(0);
 fs.writeFileSync(cache(b),oldCache);const bHash=hash(db(b));expect((await native(b,'COPY-LICENSE',directory)).status).toBe(1);
 expect(JSON.parse(fs.readFileSync(path.join(directory,'COPY-LICENSE-startup.json'),'utf8')).error).toContain('FOX_LICENSE_BINDING');expect(hash(db(b))).toBe(bHash);
 fs.copyFileSync(db(a),db(b));try{expect((await native(b,'COPY-DATA',directory)).status).toBe(1);expect(JSON.parse(fs.readFileSync(path.join(directory,'COPY-DATA-startup.json'),'utf8')).error).toContain('OWNERSHIP');}finally{fs.writeFileSync(db(b),bOriginal);}
 api=await startControlApi(pool,config(),{requestsPerMinute:10000,devices:{signer,policy,challengeTtlSeconds:60}});
 const revoked=await call('owner','POST',`/v1/tenants/${tenantId}/locations/${locationId}/device/revoke`,{requestId:randomUUID(),enrollmentId:a.binding.enrollmentId,expectedRevision:1,reason:'QA_SECURITY_TEST'});expect(revoked.signingState).toBe('SIGNED');
 await helper('ACCEPT',{directory:a.directory,document:revoked.document});await api.close();expect((await native(a,'REVOKED',directory)).status).toBe(0);
 // Deliberately roll back *all* independently held local high-water memory by
 // using a fresh app process and its old authenticated cache. This is a measured
 // offline limitation, not a claimed anti-rollback PASS or a new recovery API.
 fs.writeFileSync(cache(a),oldCache);expect((await native(a,'SNAPSHOT',directory)).status).toBe(0);
 api=await startControlApi(pool,config(),{requestsPerMinute:10000,devices:{signer,policy,challengeTtlSeconds:60}});const token=await issuer.token('owner'),response=await fetch(api.url+`/v1/tenants/${tenantId}/locations/${locationId}/device/challenge`,{method:'POST',headers:{authorization:'Bearer '+token,'content-type':'application/json'},body:JSON.stringify({requestId:randomUUID(),operationId:randomUUID(),purpose:'RENEW',deviceId:a.binding.deviceId,publicKey:a.publicKey,expectedGeneration:1,protection:'QA_CNG_SOFTWARE'})});expect(response.status).toBe(409);
 fs.writeFileSync(path.join(directory,'limitations.json'),JSON.stringify({differentDeviceLicenseRejected:true,copiedSqliteRejected:true,learnedRevocationDenied:true,oldSnapshotInFreshProcessAcceptedUntilLeaseExpiry:true,serverRenewalAfterRevocation:response.status,commercialSnapshotResistance:'NOT IMPLEMENTED; independent remote/hardware state required'},null,2));
},180000);
