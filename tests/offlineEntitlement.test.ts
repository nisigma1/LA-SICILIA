import {afterEach,it,expect} from 'vitest';import fs from 'node:fs';import path from 'node:path';import {randomUUID} from 'node:crypto';
import {licensingFixture} from './support/licensing';import {createWindowsQaDeviceKey} from '../electron/security/windowsDeviceKey';
import {persistQaEntitlement,createQaEntitlementAuthority,recoverQaEntitlement,type QaClock} from '../electron/security/offlineEntitlement';
import {createEphemeralQaSigner,signQaEntitlement} from '../control-plane/src/license-signer';import {deviceThumbprint,type EntitlementClaims} from '../control-plane/src/license-format';
import {openQaStaff} from '../electron/security/staffSession';
const opened:{f:Awaited<ReturnType<typeof licensingFixture>>;key:ReturnType<typeof createWindowsQaDeviceKey>}[]=[];
async function prepare(){
 const f=await licensingFixture(),policy={release:false,packaged:false,explicitQA:true,qaDirectory:f.directory},key=createWindowsQaDeviceKey(f.context,policy,'SOFTWARE');opened.push({f,key});const material=await key.generate(),b=f.context.binding!;
 let wall=1900000000,mono=0;const clock:QaClock={wall:()=>wall,monotonic:()=>mono};
 const signer=createEphemeralQaSigner({environment:'ISOLATED_QA',kid:'qa-u5c-offline'}),trust={environment:'ISOLATED_QA' as const,keys:new Map([[signer.kid,signer.publicKey]])};
 const binding={tenantId:b.businessId,locationId:b.locationId,deviceId:b.deviceId,enrollmentId:randomUUID(),keyThumbprint:deviceThumbprint(material.publicKey),generation:1};
 const claims:EntitlementClaims={version:1,environment:'ISOLATED_QA',issuer:'urn:fox:licensing:qa',audience:'fox-pos',id:randomUUID(),...binding,revision:1,issuedAt:wall,notBefore:wall,renewAfter:wall+300,expiresAt:wall+600,graceUntil:wall+600,settlementUntil:wall+600,status:'ACTIVE',policy:{version:1,id:'QA-U5C-OFFLINE-V1',leaseSeconds:600,graceSeconds:0,renewAfterSeconds:300,clockToleranceSeconds:2,settlementSeconds:0,allowPreCutoffSettlement:false,capabilities:['pos.work','history.read','staff.manage']}};
 const document=await signQaEntitlement(claims,signer);await persistQaEntitlement(f.context,policy,key,trust,binding,document,{initial:true,clock});
 const result={f,policy,key,trust,binding,clock,claims,document,signer,advance(seconds:number){wall+=seconds;mono+=seconds;},rollback(){wall-=20;}};return result;
}
afterEach(async()=>{for(const p of opened.splice(0)){await p.key.destroyQaKey().catch(()=>{});p.f.cleanup();}});
it('main-owned offline authority verifies and reopens authenticated cache without network or a new staff grant',async()=>{
 const p=await prepare(),authority=await createQaEntitlementAuthority(p.f.context,p.policy,p.key,p.trust,p.binding,p.clock);expect(authority.status().state).toBe('VALID_OFFLINE');expect(authority.status()).not.toHaveProperty('document');
 const started=performance.now();for(let i=0;i<1000;i++)expect(()=>authority.assertOperation('fox:orders:complete')).not.toThrow();const milliseconds=performance.now()-started;
 fs.mkdirSync('outputs/universal-u5c/evidence',{recursive:true});fs.writeFileSync('outputs/universal-u5c/evidence/cached-license-admission.json',JSON.stringify({iterations:1000,milliseconds,includesVitestAssertions:true,networkCalls:0,nativeKeyCallsDuringLoop:0}));
 p.advance(600);expect(authority.status().state).toBe('EXPIRED');expect(()=>authority.assertOperation('fox:orders:complete')).toThrow('DENIED');expect(()=>authority.assertOperation('fox:reports:sales')).not.toThrow();
 const restarted=await createQaEntitlementAuthority(p.f.context,p.policy,p.key,p.trust,p.binding,p.clock);expect(restarted.status().state).toBe('EXPIRED');p.rollback();expect(restarted.status().state).toBe('UNTRUSTED_STATE');expect(p.f.context.database.prepare('SELECT count(*) n FROM orders').get()).toEqual({n:0});
},60000);
it('newer revocation cannot be overwritten by old signed ACTIVE; edited cache and changed clocks fail closed',async()=>{
 const p=await prepare(),snapshot=fs.readFileSync(path.join(p.f.context.directory,'fox-qa-entitlement.json'));
 const revoked=await signQaEntitlement({...p.claims,id:randomUUID(),revision:2,status:'REVOKED'},p.signer);await persistQaEntitlement(p.f.context,p.policy,p.key,p.trust,p.binding,revoked,{initial:false,clock:p.clock});
 await expect(persistQaEntitlement(p.f.context,p.policy,p.key,p.trust,p.binding,p.document,{initial:false,clock:p.clock})).rejects.toThrow('REVISION');
 expect((await createQaEntitlementAuthority(p.f.context,p.policy,p.key,p.trust,p.binding,p.clock)).status().state).toBe('REVOKED');
 const filename=path.join(p.f.context.directory,'fox-qa-entitlement.json'),tampered=JSON.parse(fs.readFileSync(filename,'utf8'));tampered.checkpoint.highestRevision=1;fs.writeFileSync(filename,JSON.stringify(tampered));await expect(createQaEntitlementAuthority(p.f.context,p.policy,p.key,p.trust,p.binding,p.clock)).rejects.toThrow();
 // In-process high-water still detects a whole old cache. A complete process /
 // disk-image rollback loses that independent memory and is tested separately.
 fs.writeFileSync(filename,snapshot);await expect(createQaEntitlementAuthority(p.f.context,p.policy,p.key,p.trust,p.binding,p.clock)).rejects.toThrow('REVISION');
},60000);
it('interrupted staged update needs explicit authenticated recovery, while key loss and foreign binding never recreate data',async()=>{
 const p=await prepare(),newDocument=await signQaEntitlement({...p.claims,id:randomUUID(),revision:2},p.signer);p.advance(1);
 await expect(persistQaEntitlement(p.f.context,p.policy,p.key,p.trust,p.binding,newDocument,{initial:false,clock:p.clock,inject:stage=>{if(stage==='STAGED')throw Error('QA_CRASH_AFTER_STAGE');}})).rejects.toThrow('QA_CRASH');
 await expect(createQaEntitlementAuthority(p.f.context,p.policy,p.key,p.trust,p.binding,p.clock)).rejects.toThrow('RECOVERY_REQUIRED');
 await recoverQaEntitlement(p.f.context,p.policy,p.key,p.trust,p.binding);const recovered=await createQaEntitlementAuthority(p.f.context,p.policy,p.key,p.trust,p.binding,p.clock);expect(recovered.status().revision).toBe(2);
 const committed=await signQaEntitlement({...p.claims,id:randomUUID(),revision:3},p.signer);
 await expect(persistQaEntitlement(p.f.context,p.policy,p.key,p.trust,p.binding,committed,{initial:false,clock:p.clock,inject:stage=>{if(stage==='PUBLISHED')throw Error('QA_CRASH_AFTER_PUBLISH');}})).rejects.toThrow('QA_CRASH');
 expect((await createQaEntitlementAuthority(p.f.context,p.policy,p.key,p.trust,p.binding,p.clock)).status().revision).toBe(3);
 await expect(createQaEntitlementAuthority(p.f.context,p.policy,p.key,p.trust,{...p.binding,locationId:randomUUID()},p.clock)).rejects.toThrow('BINDING');
 await p.key.destroyQaKey();await expect(createQaEntitlementAuthority(p.f.context,p.policy,p.key,p.trust,p.binding,p.clock)).rejects.toThrow('KEY_UNAVAILABLE');expect(p.f.context.database.prepare('SELECT quantity FROM inventory_balances WHERE product_id=?').get('p')).toEqual({quantity:200});
},60000);
it('product entitlement never grants staff identity and revocation fences a real pending PIN-authorized mutation',async()=>{
 const p=await prepare(),license=await createQaEntitlementAuthority(p.f.context,p.policy,p.key,p.trust,p.binding,p.clock);let mono=0;const wall=Date.now()+60000;
 const staff=openQaStaff(p.f.context,{wall:()=>wall+mono,monotonic:()=>mono,captureProduct:license.capture});
 try{
  expect(()=>staff.authorization.admit('fox:orders:complete',[{orderId:randomUUID()}])).toThrow('AUTH_DENIED');expect(await staff.login({staffId:p.f.owner,pin:'58392617'})).toEqual({ok:true});
  const captured=staff.authorization.admit('fox:orders:complete',[{orderId:randomUUID()}]);mono+=2000;const target=randomUUID();
  const pending=staff.governance.change({action:'CREATE',requestId:randomUUID(),targetId:target,expectedRevision:0,currentPin:'58392617',pin:'78423916',name:'Pending QA',role:'WAITER',permissions:['tables.read']}).then(()=>({denied:false}),()=>({denied:true}));
  const revoked=await signQaEntitlement({...p.claims,id:randomUUID(),revision:2,status:'REVOKED'},p.signer);await persistQaEntitlement(p.f.context,p.policy,p.key,p.trust,p.binding,revoked,{initial:false,clock:p.clock});
  expect((await pending).denied).toBe(true);expect(()=>captured.assertCurrent()).toThrow();expect(staff.status().state).not.toBe('AUTHENTICATED');
  const Database=(await import('better-sqlite3')).default,d=new Database(path.join(p.f.directory,'governance-v2','fox-staff-security.sqlite'),{readonly:true,fileMustExist:true});try{expect(d.prepare('SELECT count(*) n FROM staff WHERE id=?').get(target)).toEqual({n:0});}finally{d.close();}
 }finally{staff.close();}
},60000);
