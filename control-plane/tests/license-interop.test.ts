import {it,expect} from 'vitest';
import {randomUUID} from 'node:crypto';
import {CompactSign,compactVerify,importJWK,generateKeyPair,exportJWK} from 'jose';
import {createEphemeralQaSigner,signQaEntitlement} from '../src/license-signer.js';
import {canonicalJson,verifyEntitlement,type EntitlementClaims} from '../src/license-format.js';
const binding={tenantId:randomUUID(),locationId:randomUUID(),deviceId:randomUUID(),enrollmentId:randomUUID(),keyThumbprint:'a'.repeat(64),generation:1};
const claims:EntitlementClaims={version:1,environment:'ISOLATED_QA',issuer:'urn:fox:licensing:qa',audience:'fox-pos',id:randomUUID(),...binding,revision:1,issuedAt:1900000000,notBefore:1900000000,renewAfter:1900000005,expiresAt:1900000010,graceUntil:1900000010,settlementUntil:1900000010,status:'ACTIVE',policy:{version:1,id:'QA-INTEROP-V1',leaseSeconds:10,renewAfterSeconds:5,graceSeconds:0,settlementSeconds:0,clockToleranceSeconds:1,allowPreCutoffSettlement:false,capabilities:['pos.work','history.read']}};
it('actual Node DER signer → strict P1363 JWS is verified independently by jose ES256',async()=>{
 const signer=createEphemeralQaSigner({environment:'ISOLATED_QA',kid:'qa-interop-a'}),document=await signQaEntitlement(claims,signer);
 const result=await compactVerify(document,await importJWK(signer.publicKey,'ES256'),{algorithms:['ES256']});
 expect(Buffer.from(result.payload).toString()).toBe(canonicalJson(claims));expect(result.protectedHeader.alg).toBe('ES256');expect(Buffer.from(document.split('.')[2]!,'base64url').length).toBe(64);
});
it('independent jose ES256 signer → Electron-shared verifier with exact canonical claims',async()=>{
 const pair=await generateKeyPair('ES256',{extractable:true}),jwk=await exportJWK(pair.publicKey),kid='qa-interop-b';
 const key={kty:jwk.kty!,crv:jwk.crv!,x:jwk.x!,y:jwk.y!};
 const header=Buffer.from(canonicalJson({alg:'ES256',kid,typ:'fox-entitlement+jws'}));
 // jose's protected header serialization uses insertion order; this object is
 // already in the protocol's canonical key order, not a new parser exception.
 const document=await new CompactSign(Buffer.from(canonicalJson(claims))).setProtectedHeader(JSON.parse(header.toString())).sign(pair.privateKey);
 expect(verifyEntitlement(document,{environment:'ISOLATED_QA',keys:new Map([[kid,key]])},binding,1)).toEqual(claims);
});
it('explicit QA rotation overlap accepts only pinned keys; production never accepts either QA root',async()=>{
 const old=createEphemeralQaSigner({environment:'ISOLATED_QA',kid:'qa-old'}),next=createEphemeralQaSigner({environment:'ISOLATED_QA',kid:'qa-next'}),unknown=createEphemeralQaSigner({environment:'ISOLATED_QA',kid:'qa-unknown'}),trust={environment:'ISOLATED_QA' as const,keys:new Map([[old.kid,old.publicKey],[next.kid,next.publicKey]])};
 for(const signer of [old,next]){const document=await signQaEntitlement(claims,signer);expect(verifyEntitlement(document,trust,binding,1)).toEqual(claims);expect(()=>verifyEntitlement(document,{...trust,environment:'PRODUCTION'},binding,1)).toThrow('PRODUCTION_NOT_ENABLED');}
 expect(()=>verifyEntitlement('',trust,binding,1)).toThrow();const document=await signQaEntitlement(claims,unknown);expect(()=>verifyEntitlement(document,trust,binding,1)).toThrow();
});
