import fs from 'node:fs';import path from 'node:path';import os from 'node:os';
import {afterEach,expect,it} from 'vitest';
import {beginQaOwnerRecoverySetup,decodeOwnerRecoveryCopy,exportConfirmedRecoveryContainer,type ConfirmedOwnerRecoveryKey} from '../electron/security/ownerRecoveryMaterial';
import {openRecoveryContainer,type RecoverySource} from '../electron/security/recoveryContainer';
import {recoverySnapshotFixture} from './support/recoverySnapshot';
import {deviceThumbprint} from '../control-plane/src/license-format';
import {generateKeyPairSync,randomUUID,sign} from 'node:crypto';
const roots:string[]=[];
function fixture(){const root=fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(),'fox-qa-owner-recovery-')));roots.push(root);fs.writeFileSync(path.join(root,'.fox-qa.json'),JSON.stringify({version:1,directory:root}));return{root,release:false,packaged:false,explicitQA:true};}
afterEach(()=>{for(const root of roots.splice(0)){const resolved=fs.realpathSync.native(root);if(path.dirname(resolved)!==fs.realpathSync.native(os.tmpdir())||!path.basename(resolved).startsWith('fox-qa-owner-recovery-'))throw Error('QA cleanup boundary');fs.rmSync(resolved,{recursive:true,force:true});}});
it('issues the owner copy exactly once and confirms it by authenticating an encrypted test envelope',()=>{
 const policy=fixture(),setup=beginQaOwnerRecoverySetup(policy);try{expect(setup.status()).toBe('CREATED');expect(()=>setup.confirmSavedCopy('0000')).toThrow();const copy=setup.takeOwnerCopy();expect(setup.status()).toBe('COPY_ISSUED');expect(()=>setup.takeOwnerCopy()).toThrow('COPY_ALREADY_ISSUED');expect(decodeOwnerRecoveryCopy(copy).length).toBe(32);const cap=setup.confirmSavedCopy(copy);expect(cap.keyId).toMatch(/^[a-f0-9]{64}$/);expect(setup.status()).toBe('CONFIRMED');expect(()=>setup.confirmSavedCopy(copy)).toThrow();expect(Object.keys(cap).sort()).toEqual(['id','keyId']);}finally{setup.close();}
});
it('refuses a valid saved copy belonging to another setup without activating authority',()=>{
 const policy=fixture(),a=beginQaOwnerRecoverySetup(policy),b=beginQaOwnerRecoverySetup(policy);try{const ac=a.takeOwnerCopy(),bc=b.takeOwnerCopy();expect(ac).not.toBe(bc);expect(()=>a.confirmSavedCopy(bc)).toThrow('RECOVERY_COPY_NOT_CONFIRMED');expect(a.status()).toBe('COPY_ISSUED');a.confirmSavedCopy(ac);}finally{a.close();b.close();}
});
it.each(['0000','FOX-RECOVERY-QA1-not-a-key',' '.repeat(1000)])('rejects malformed or low-entropy input rather than accepting it as a PIN',value=>{expect(()=>decodeOwnerRecoveryCopy(value)).toThrow('RECOVERY KEY UNAVAILABLE');});
it('rejects a changed checksum and closes pending material without leaving files',()=>{
 const policy=fixture(),setup=beginQaOwnerRecoverySetup(policy),before=fs.readdirSync(policy.root);const copy=setup.takeOwnerCopy();const last=copy.at(-1);expect(()=>setup.confirmSavedCopy(copy.slice(0,-1)+(last==='0'?'1':'0'))).toThrow('RECOVERY KEY UNAVAILABLE');setup.close();expect(setup.status()).toBe('CLOSED');expect(()=>setup.takeOwnerCopy()).toThrow();expect(()=>setup.confirmSavedCopy(copy)).toThrow();expect(fs.readdirSync(policy.root)).toEqual(before);
});
it('refuses forged capabilities, cross-root capabilities and a closed confirmed capability',async()=>{
 const policy=fixture(),other=fixture(),setup=beginQaOwnerRecoverySetup(policy),copy=setup.takeOwnerCopy(),cap=setup.confirmSavedCopy(copy);
 const attempt=(candidate:ConfirmedOwnerRecoveryKey,p=policy)=>exportConfirmedRecoveryContainer(candidate,{policy:p} as Parameters<typeof exportConfirmedRecoveryContainer>[1]);
 await expect(attempt({...cap})).rejects.toThrow('RECOVERY_COPY_NOT_CONFIRMED');await expect(attempt(cap,other)).rejects.toThrow('RECOVERY_COPY_NOT_CONFIRMED');setup.close();await expect(attempt(cap)).rejects.toThrow('RECOVERY_COPY_NOT_CONFIRMED');
});
it('exports only after saved-copy confirmation; the independent saved copy decrypts after local setup closure',async()=>{
 const policy=fixture(),setup=beginQaOwnerRecoverySetup(policy),copy=setup.takeOwnerCopy(),cap=setup.confirmSavedCopy(copy),pair=generateKeyPairSync('ec',{namedCurve:'prime256v1'}),publicKey=pair.publicKey.export({format:'jwk'}),snapshot=path.join(policy.root,'snapshot.sqlite'),db=recoverySnapshotFixture(snapshot).db;db.pragma('wal_checkpoint(TRUNCATE)');db.close();
 const source:RecoverySource={tenantId:randomUUID(),locationId:randomUUID(),profileId:randomUUID(),registryId:randomUUID(),deviceId:randomUUID(),enrollmentId:randomUUID(),generation:1,keyThumbprint:deviceThumbprint(publicKey),operationalSchema:10,registryVersion:3};
 const backup=await exportConfirmedRecoveryContainer(cap,{policy,source,snapshot,history:[],signHeader:async bytes=>sign('sha256',bytes,{key:pair.privateKey,dsaEncoding:'ieee-p1363'}).toString('base64url')});setup.close();
 const owner=decodeOwnerRecoveryCopy(copy);try{const opened=await openRecoveryContainer({policy,file:backup.file,ownerKey:owner,expectedSource:source,trustedPublicKey:publicKey});expect(fs.readFileSync(opened.snapshot)).toEqual(fs.readFileSync(snapshot));}finally{owner.fill(0);}
});
it('rejects release/packaged policies and roots without the synthetic QA marker',()=>{
 const policy=fixture();for(const invalid of [{...policy,release:true},{...policy,packaged:true},{...policy,explicitQA:false}])expect(()=>beginQaOwnerRecoverySetup(invalid)).toThrow('QA_ONLY');fs.unlinkSync(path.join(policy.root,'.fox-qa.json'));expect(()=>beginQaOwnerRecoverySetup(policy)).toThrow();
});
it('revokes in-flight export before publication if setup closes while signing is pending',async()=>{
 const policy=fixture(),setup=beginQaOwnerRecoverySetup(policy),cap=setup.confirmSavedCopy(setup.takeOwnerCopy()),pair=generateKeyPairSync('ec',{namedCurve:'prime256v1'}),publicKey=pair.publicKey.export({format:'jwk'}),snapshot=path.join(policy.root,'snapshot.sqlite'),db=recoverySnapshotFixture(snapshot).db;db.pragma('wal_checkpoint(TRUNCATE)');db.close();
 const source:RecoverySource={tenantId:randomUUID(),locationId:randomUUID(),profileId:randomUUID(),registryId:randomUUID(),deviceId:randomUUID(),enrollmentId:randomUUID(),generation:1,keyThumbprint:deviceThumbprint(publicKey),operationalSchema:10,registryVersion:3};
 const before=fs.readdirSync(policy.root);let release!:()=>void,entered!:()=>void;const waiting=new Promise<void>(resolve=>{release=resolve;}),started=new Promise<void>(resolve=>{entered=resolve;});
 const pending=exportConfirmedRecoveryContainer(cap,{policy,source,snapshot,history:[],async signHeader(bytes){entered();await waiting;return sign('sha256',bytes,{key:pair.privateKey,dsaEncoding:'ieee-p1363'}).toString('base64url');}});
 await started;setup.close();release();await expect(pending).rejects.toThrow('RECOVERY_COPY_NOT_CONFIRMED');expect(fs.readdirSync(policy.root)).toEqual(before);
});
