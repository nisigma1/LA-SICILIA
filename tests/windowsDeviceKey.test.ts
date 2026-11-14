import {beforeAll,afterAll,it,expect} from 'vitest';
import {randomUUID} from 'node:crypto';import fs from 'node:fs';
import {licensingFixture} from './support/licensing';
import {createWindowsQaDeviceKey} from '../electron/security/windowsDeviceKey';
import {deviceProofBytes,verifyDeviceProof,type DeviceChallenge} from '../control-plane/src/device-proof';
import {deviceThumbprint} from '../control-plane/src/license-format';
let fixture:Awaited<ReturnType<typeof licensingFixture>>;
const records:unknown[]=[];
beforeAll(async()=>{fixture=await licensingFixture();},60000);
afterAll(()=>{fs.mkdirSync('outputs/universal-u5c/evidence',{recursive:true});fs.writeFileSync('outputs/universal-u5c/evidence/windows-device-key.json',JSON.stringify({records,remoteHardwareAttestation:false},null,2));fixture?.cleanup();});
const policy=()=>({release:false,packaged:false,qaDirectory:fixture.f.directory,explicitQA:true});
it('actual Windows software KSP keeps a nonexportable QA key usable across independent helper processes',async()=>{
 const first=createWindowsQaDeviceKey(fixture.context,policy(),'SOFTWARE');
 try{
  const capability=await first.probe();expect(capability.available).toBe(true);expect(capability.protection).toBe('QA_CNG_SOFTWARE');expect(capability.privateExportRefused).toBe(true);
  const created=await first.generate(),b=fixture.context.binding!;expect(created.privateExportRefused).toBe(true);expect(created.hardwareAttested).toBe(false);
  const challenge:DeviceChallenge={version:1,environment:'ISOLATED_QA',purpose:'ENROLL',id:randomUUID(),operationId:randomUUID(),actorId:fixture.owner,tenantId:b.businessId,locationId:b.locationId,deviceId:b.deviceId,keyThumbprint:deviceThumbprint(created.publicKey),expectedGeneration:0,expiresAt:2000000000,nonce:Buffer.alloc(32,7).toString('base64url')};
  const signature=await first.signChallenge(challenge);expect(verifyDeviceProof(challenge,created.publicKey,signature)).toBe(true);expect(deviceProofBytes(challenge).subarray(0,23).toString()).toContain('FOX_DEVICE_CHALLENGE');
  const reopened=createWindowsQaDeviceKey(fixture.context,policy(),'SOFTWARE');expect((await reopened.open()).publicKey).toEqual(created.publicKey);expect(verifyDeviceProof(challenge,created.publicKey,await reopened.signChallenge(challenge))).toBe(true);
  await expect(reopened.signChallenge({...challenge,locationId:randomUUID()})).rejects.toThrow('BINDING');await expect(first.generate()).rejects.toThrow();
  await first.destroyQaKey();await expect(reopened.open()).rejects.toThrow('KEY_UNAVAILABLE');
  records.push({case:'software-native',passed:true,nonexportable:true,reopenedInIndependentProcess:true,realSignature:true,keyLossRejected:true});
 }finally{await first.destroyQaKey().catch(()=>{});}
},60000);
it('detects actual TPM provider capability without confusing a provider report with remote attestation',async()=>{
 const provider=createWindowsQaDeviceKey(fixture.context,policy(),'TPM'),result=await provider.probe();expect(typeof result.available).toBe('boolean');expect(result.hardwareAttested).toBe(false);
 records.push({case:'tpm-native-capability',...result,certification:result.available?'LOCAL_PROVIDER_OBSERVED; REMOTE_ATTESTATION_PENDING':'TPM NATIVE CERTIFICATION PENDING'});
},30000);
it('release/packaged/unmarked contexts and generic signing cannot obtain the QA provider',()=>{
 for(const invalid of [{...policy(),release:true},{...policy(),packaged:true},{...policy(),explicitQA:false},{...policy(),qaDirectory:undefined}])expect(()=>createWindowsQaDeviceKey(fixture.context,invalid,'SOFTWARE')).toThrow('QA_ONLY');
 const key=createWindowsQaDeviceKey(fixture.context,policy(),'SOFTWARE');expect(key).not.toHaveProperty('signArbitraryData');expect(key).not.toHaveProperty('exportPrivateKey');
});
