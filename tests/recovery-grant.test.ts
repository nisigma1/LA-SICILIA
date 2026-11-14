import {it,expect} from 'vitest';
import {syntheticRecoveryGrant} from './support/recoveryGrant';
import {createEphemeralQaSigner} from '../control-plane/src/license-signer';
import {decodeRecovery,signRecovery,verifyRecoveryGrant,verifyRecoveryActivation,recoveryDeviceProofBytes,type RecoveryActivation} from '../control-plane/src/recovery-format';
it('recovery claims bind both devices, generations, epochs, policy and independent reviewers',()=>{
 const g=syntheticRecoveryGrant();expect(decodeRecovery(g)).toEqual(g);
 for(const patch of [{generation:1},{securityEpoch:1},{deviceId:g.sourceDeviceId},{profileId:g.sourceProfileId},{registryId:g.sourceRegistryId},{publicKey:g.sourcePublicKey},{reviewers:[g.reviewers[0],g.reviewers[0]]},{reviewers:[{id:g.cloudActorId,revision:1},g.reviewers[1]]},{policyDigest:'0'.repeat(64)},{sourceSecurityEpoch:null},{extra:true}])expect(()=>decodeRecovery({...g,...patch})).toThrow();
});
it.each([10,11])('schema %i pinned signatures reject wrong roots, purpose, binding and out-of-window grants',async(schema)=>{
 const legacy=syntheticRecoveryGrant(),g=schema===11?{...legacy,version:2 as const,operationalSchema:11 as const}:legacy,signer=createEphemeralQaSigner({environment:'ISOLATED_QA',kid:'qa-recovery-contract'}),doc=await signRecovery(g,signer),trust={environment:'ISOLATED_QA' as const,keys:new Map([[signer.kid,signer.publicKey]])};
 expect(verifyRecoveryGrant(doc,trust,{deviceId:g.deviceId},g.issuedAt)).toEqual(g);
 const [header,,signature]=doc.split('.'),changed=Buffer.from(JSON.stringify({...g,tenantId:g.locationId})).toString('base64url');
 expect(()=>verifyRecoveryGrant([header,changed,signature].join('.'),trust,{},g.issuedAt)).toThrow('SIGNATURE');
 expect(()=>verifyRecoveryGrant(doc,trust,{tenantId:g.locationId},g.issuedAt)).toThrow('BINDING');
 expect(()=>verifyRecoveryGrant(doc,trust,{deviceId:g.sourceDeviceId},g.issuedAt)).toThrow('BINDING');
 if(schema===11){expect(()=>decodeRecovery({...legacy,version:2})).toThrow();expect(()=>decodeRecovery({...legacy,operationalSchema:11})).toThrow();expect(()=>decodeRecovery({...g,operationalSchema:10})).toThrow();}
 for(const time of [g.issuedAt-1,g.expiresAt])expect(()=>verifyRecoveryGrant(doc,trust,{},time)).toThrow('EXPIRED');
 expect(()=>verifyRecoveryGrant(doc,trust,{locationId:g.deviceId},g.issuedAt)).toThrow('BINDING');expect(()=>verifyRecoveryGrant(doc,{...trust,keys:new Map()}, {},g.issuedAt)).toThrow('ROOT');
 const a:RecoveryActivation={...g,purpose:'ACTIVATE_RECOVERED_PROFILE',confirmationId:g.id,grantDigest:'d'.repeat(64),preparedCommitment:'e'.repeat(64),registryDigest:'f'.repeat(64),operationalDigest:'0'.repeat(64),licenseDocument:'synthetic-contract-only',confirmedAt:g.oldAuthorityUntil};
 const receipt=await signRecovery(a,signer);expect(verifyRecoveryActivation(receipt,trust,g)).toEqual(a);if(schema===11)expect(()=>verifyRecoveryActivation(receipt,trust,legacy)).toThrow('BINDING');expect(()=>verifyRecoveryGrant(receipt,trust,{},g.issuedAt)).toThrow();expect(()=>decodeRecovery({...a,confirmedAt:g.oldAuthorityUntil-1})).toThrow('CONFIRMATION');
});
it('device proofs are purpose-separated and reject missing commitments or unexpected actor fields',()=>{
 const g=syntheticRecoveryGrant(),p={purpose:'REQUEST_RECOVERY' as const,requestId:g.id,operationId:g.operationId,cloudActorId:g.cloudActorId,tenantId:g.tenantId,locationId:g.locationId,deviceId:g.deviceId,keyThumbprint:g.keyThumbprint,backupDigest:g.backupDigest,nonce:g.nonce};
 expect(recoveryDeviceProofBytes(p).equals(recoveryDeviceProofBytes({...p,purpose:'ISSUE_RECOVERY_GRANT'}))).toBe(false);
 expect(()=>recoveryDeviceProofBytes({...p,purpose:'PREPARE_RECOVERY'})).toThrow();expect(()=>recoveryDeviceProofBytes({...p,role:'OWNER'} as typeof p)).toThrow();
});
