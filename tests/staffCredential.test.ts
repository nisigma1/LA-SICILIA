import {expect,it} from 'vitest';
import {enrollPin,verifyPin,validQaPin} from '../electron/security/staffCredential';

it('versioned salted scrypt authenticates only the supplied individual PIN',async()=>{
 const pin='58392617',a=await enrollPin(pin),b=await enrollPin(pin);
 expect(a.version).toBe(1);expect(a.algorithm).toBe('scrypt');
 expect(a.parameters).toEqual({N:131072,r:8,p:1,keyLength:32});
 expect(a.salt).not.toBe(b.salt);expect(a.verifier).not.toBe(b.verifier);
 expect(JSON.stringify(a)).not.toContain(pin);
 expect(await verifyPin(pin,a)).toBe(true);expect(await verifyPin('58392618',a)).toBe(false);
},10000);
it('malformed parameters or missing verifier fail closed before KDF allocation',async()=>{
 const a=await enrollPin('58392617');
 for(const x of [null,{}, {...a,version:2},{...a,verifier:''},{...a,salt:'x'},{...a,parameters:{...a.parameters,N:2**30}},{...a,extra:'unrecognized'}])await expect(verifyPin('58392617',x)).rejects.toThrow('FOX_CREDENTIAL_INVALID');
},10000);
it('QA PIN policy rejects short, common, sequential and repeated values',()=>{
 for(const pin of ['1234','123456','654321','12345678','87654321','111111','121212','123123','112233','00000000','12345a',' 583926','583926123'])expect(validQaPin(pin)).toBe(false);
 expect(validQaPin('583926')).toBe(true);expect(validQaPin('58392617')).toBe(true);
});
