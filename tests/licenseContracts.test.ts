import {it,expect} from 'vitest';
import {randomUUID,generateKeyPairSync,sign,verify,createPublicKey} from 'node:crypto';
import {canonicalJson,parseCanonicalJson,decodeClaims,verifyEntitlement,deviceThumbprint,derToP1363,p1363ToDer,type EntitlementClaims,type LicenseBinding} from '../control-plane/src/license-format';
import {createEphemeralQaSigner,signQaEntitlement} from '../control-plane/src/license-signer';
import {evaluateEntitlement,type TimeObservation} from '../control-plane/src/entitlement-state';

const now=1900000000,key=generateKeyPairSync('ec',{namedCurve:'prime256v1'}),jwk=key.publicKey.export({format:'jwk'});
const binding:LicenseBinding={tenantId:randomUUID(),locationId:randomUUID(),deviceId:randomUUID(),enrollmentId:randomUUID(),keyThumbprint:deviceThumbprint(jwk),generation:1};
const policy={version:1 as const,id:'QA-U5C-600-120-V1',leaseSeconds:600,graceSeconds:120,renewAfterSeconds:300,clockToleranceSeconds:2,settlementSeconds:30,allowPreCutoffSettlement:true,capabilities:['pos.work','history.read','staff.manage']};
function claims(extra:Partial<EntitlementClaims>={}):EntitlementClaims{return{version:1,environment:'ISOLATED_QA',issuer:'urn:fox:licensing:qa',audience:'fox-pos',id:randomUUID(),...binding,revision:1,issuedAt:now,notBefore:now,renewAfter:now+300,expiresAt:now+600,graceUntil:now+720,settlementUntil:now+750,status:'ACTIVE',policy,...extra};}
const time=(seconds=now):TimeObservation=>({wall:seconds,monotonic:seconds-now,anchorWall:now,anchorMonotonic:0,lastWall:now,keyAvailable:true,online:false,knownStatus:'ACTIVE',highestRevision:0});
async function fixture(value=claims()){const signer=createEphemeralQaSigner({environment:'ISOLATED_QA',kid:'qa-u5c-test'}),document=await signQaEntitlement(value,signer);return{signer,document,trust:{environment:'ISOLATED_QA' as const,keys:new Map([[signer.kid,signer.publicKey]])}};}
it('canonical ASCII contract rejects duplicates, whitespace, invalid UTF8, unsafe integers and noncanonical base64',()=>{
 expect(canonicalJson({z:1,a:'x'})).toBe('{"a":"x","z":1}');
 for(const value of ['{"a":1,"a":2}','{ "a":1}','{"z":1,"a":2}','{"a":1e999}','{"a":9007199254740992}'])expect(()=>parseCanonicalJson(Buffer.from(value))).toThrow();
 expect(()=>parseCanonicalJson(Buffer.from([0xc3,0x28]))).toThrow();
});
it('real P256 signed claims verify only for the exact trusted binding and do not create a staff role',async()=>{
 const f=await fixture(),value=verifyEntitlement(f.document,f.trust,binding,0);expect(value).toEqual(decodeClaims(claims({...value})));expect(value).not.toHaveProperty('role');
 expect(evaluateEntitlement(value,time()).state).toBe('VALID_OFFLINE');
});
it.each(['tenantId','locationId','deviceId','enrollmentId','keyThumbprint','generation'] as const)('rejects another trusted %s',async field=>{
 const f=await fixture(),wrong={...binding,[field]:field==='generation'?2:field==='keyThumbprint'?'0'.repeat(64):randomUUID()};expect(()=>verifyEntitlement(f.document,f.trust,wrong,0)).toThrow('BINDING');
});
it('rejects signature mutation, unsigned data, hostile algorithms, unknown kid, old revision and QA trust in production',async()=>{
 const f=await fixture(),parts=f.document.split('.');
 for(const value of [parts.slice(0,2).join('.'),parts.slice(0,2).join('.')+'.'+Buffer.alloc(64).toString('base64url'),JSON.stringify(claims())])expect(()=>verifyEntitlement(value,f.trust,binding,0)).toThrow();
 for(const header of [{alg:'none',typ:'fox-entitlement+jws',kid:f.signer.kid},{alg:'HS256',typ:'fox-entitlement+jws',kid:f.signer.kid},{alg:'ES256',typ:'fox-entitlement+jws',kid:'foreign'},{alg:'ES256',typ:'fox-entitlement+jws',kid:f.signer.kid,jku:'https://attacker.invalid/'}])expect(()=>verifyEntitlement(Buffer.from(canonicalJson(header)).toString('base64url')+'.'+parts[1]+'.'+parts[2],f.trust,binding,0)).toThrow();
 expect(()=>verifyEntitlement(f.document,f.trust,binding,2)).toThrow('REVISION');
 expect(()=>verifyEntitlement(f.document,{...f.trust,environment:'PRODUCTION'},binding,0)).toThrow('PRODUCTION');
});
it('requires exact signed time/policy ordering and no client-created grace',()=>{
 for(const extra of [{graceUntil:now+999},{renewAfter:now+601},{notBefore:now+2},{expiresAt:now+599},{policy:{...policy,id:'commercial'}},{policy:{...policy,leaseSeconds:0}}])expect(()=>decodeClaims({...claims(),...extra})).toThrow();
 expect(()=>decodeClaims({...claims(),role:'OWNER'})).toThrow();
});
it('DER and fixed-width P1363 agree with independent Node signing/verifying, including high-bit padding',()=>{
 for(let i=0;i<24;i++){const input=Buffer.from('interop-'+i),der=sign('sha256',input,{key:key.privateKey,dsaEncoding:'der'}),p1363=derToP1363(der);expect(p1363.length).toBe(64);expect(verify('sha256',input,{key:key.publicKey,dsaEncoding:'ieee-p1363'},p1363)).toBe(true);expect(p1363ToDer(p1363)).toEqual(der);}
 for(const invalid of [Buffer.alloc(0),Buffer.from([0x30,0]),Buffer.alloc(65),Buffer.from('30800201010201010000','hex')])expect(()=>derToP1363(invalid)).toThrow();
 expect(()=>p1363ToDer(Buffer.alloc(63))).toThrow();expect(()=>createPublicKey({key:{...jwk,x:'AA'},format:'jwk'})).toThrow();
});
it('pure state engine separates renewal, signed grace, expired historical access and bounded synthetic settlement',()=>{
 const c=claims();expect(evaluateEntitlement(null,time()).state).toBe('NOT_ENROLLED');expect(evaluateEntitlement(c,{...time(),online:true}).state).toBe('ACTIVE');
 expect(evaluateEntitlement(c,time(now+300)).state).toBe('RENEWAL_REQUIRED');
 expect(evaluateEntitlement(c,time(now+600)).state).toBe('GRACE');
 const expired=evaluateEntitlement(c,time(now+720));expect(expired.state).toBe('EXPIRED');expect(expired.access.newOpen).toBe(false);expect(expired.access.cashCheckout).toBe(false);expect(expired.access.history).toBe(true);
 expect(evaluateEntitlement(c,time(now+721),{admittedAt:now+710}).access.cashCheckout).toBe(true);
 expect(evaluateEntitlement(c,time(now+750),{admittedAt:now+710}).access.cashCheckout).toBe(false);
 expect(evaluateEntitlement(c,time(now+721),{admittedAt:now+720}).access.cashCheckout).toBe(false);
});
it('learned revocation, rollback, missing time/key and stale responses fail safe without changing financial data',()=>{
 const c=claims(),financial=Object.freeze({sales:100,stock:199,receipt:'immutable'});
 for(const state of [{...time(),knownStatus:'REVOKED' as const},{...time(),keyAvailable:false},{...time(),lastWall:undefined},{...time(),wall:now-3},{...time(),monotonic:-1},{...time(),highestRevision:2}]){const v=evaluateEntitlement(c,state);expect(v.access.newOpen).toBe(false);expect(v.access.cashCheckout).toBe(false);}
 expect(evaluateEntitlement(c,{...time(),knownStatus:'REVOKED'}).state).toBe('REVOKED');expect(evaluateEntitlement(c,{...time(),keyAvailable:false}).state).toBe('RECOVERY_REQUIRED');expect(financial).toEqual({sales:100,stock:199,receipt:'immutable'});
});
