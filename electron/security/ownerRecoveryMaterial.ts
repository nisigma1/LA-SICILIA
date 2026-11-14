import fs from 'node:fs';
import {createCipheriv,createDecipheriv,createHash,randomBytes,randomUUID,timingSafeEqual} from 'node:crypto';
import {assertQaDirectory} from '../database/safety';
import {exportRecoveryContainer,type RecoveryPolicy} from './recoveryContainer';

// Main-only ephemeral QA custody. No IPC, persistence, escrow, cloud authority,
// operator permission, or production owner-identity claim is established here.
export interface ConfirmedOwnerRecoveryKey {readonly id:string;readonly keyId:string}
const confirmed=new WeakMap<ConfirmedOwnerRecoveryKey,{key:Buffer;root:string}>();
const PREFIX='FOX-RECOVERY-QA1-',DOMAIN='FOX_OWNER_COPY_CONFIRM_QA_V1\0';
const sha=(b:Uint8Array)=>createHash('sha256').update(b).digest();
function guard(p:RecoveryPolicy){
 if(process.env.NODE_ENV!=='test'||p.release||p.packaged||!p.explicitQA)throw Error('FOX_RECOVERY_QA_ONLY');assertQaDirectory(p.root);
 const s=fs.lstatSync(p.root);if(!s.isDirectory()||s.isSymbolicLink())throw Error('FOX_RECOVERY_PATH');return fs.realpathSync.native(p.root);
}
function unavailable():never {throw Error('RECOVERY KEY UNAVAILABLE — BACKUP CANNOT BE DECRYPTED');}
function checksum(k:Buffer){return createHash('sha256').update('FOX_OWNER_COPY_CHECK_QA_V1\0').update(k).digest('hex').slice(0,8);}
/** Sensitive return value: owner input only. Never serialize into audit/logs. */
export function decodeOwnerRecoveryCopy(value:unknown):Buffer {
 if(typeof value!=='string'||value.length>100)unavailable();
 const match=/^FOX-RECOVERY-QA1-([A-Za-z0-9_-]{43})-([a-f0-9]{8})$/.exec(value);if(!match)unavailable();
 const k=Buffer.from(match[1]!,'base64url');
 if(k.length!==32||k.toString('base64url')!==match[1]||!timingSafeEqual(Buffer.from(checksum(k)),Buffer.from(match[2]!))){k.fill(0);unavailable();}
 return k;
}
function admitted(cap:ConfirmedOwnerRecoveryKey,p:RecoveryPolicy){
 const root=guard(p),entry=confirmed.get(cap);if(!entry||entry.root!==root)throw Error('FOX_RECOVERY_COPY_NOT_CONFIRMED');return entry;
}
export function beginQaOwnerRecoverySetup(policy:RecoveryPolicy){
 const root=guard(policy),id=randomUUID(),key=randomBytes(32),nonce=randomBytes(12),challenge=randomBytes(32),expected=sha(challenge),aad=Buffer.from(DOMAIN+id+'\0'+root);
 const cipher=createCipheriv('aes-256-gcm',key,nonce);cipher.setAAD(aad);const envelope=Buffer.concat([cipher.update(challenge),cipher.final()]),tag=cipher.getAuthTag();challenge.fill(0);
 let state:'CREATED'|'COPY_ISSUED'|'CONFIRMED'|'CLOSED'='CREATED',cap:ConfirmedOwnerRecoveryKey|undefined;
 return Object.freeze({
  status(){return state;},
  takeOwnerCopy(){guard(policy);if(state==='CLOSED')throw Error('FOX_RECOVERY_SETUP_CLOSED');if(state!=='CREATED')throw Error('FOX_RECOVERY_COPY_ALREADY_ISSUED');state='COPY_ISSUED';return PREFIX+key.toString('base64url')+'-'+checksum(key);},
  confirmSavedCopy(value:unknown):ConfirmedOwnerRecoveryKey {
   guard(policy);if(state!=='COPY_ISSUED')throw Error('FOX_RECOVERY_COPY_NOT_CONFIRMABLE');
   const saved=decodeOwnerRecoveryCopy(value);let plain:Buffer|undefined;
   try{
    const test=createDecipheriv('aes-256-gcm',saved,nonce);test.setAAD(aad);test.setAuthTag(tag);
    try{plain=Buffer.concat([test.update(envelope),test.final()]);}catch{throw Error('FOX_RECOVERY_COPY_NOT_CONFIRMED');}
    if(!timingSafeEqual(sha(plain),expected))throw Error('FOX_RECOVERY_COPY_NOT_CONFIRMED');
    cap=Object.freeze({id,keyId:sha(saved).toString('hex')});confirmed.set(cap,{key:Buffer.from(saved),root});key.fill(0);state='CONFIRMED';return cap;
   }finally{saved.fill(0);plain?.fill(0);}
  },
  close(){if(state==='CLOSED')return;if(cap){const entry=confirmed.get(cap);entry?.key.fill(0);confirmed.delete(cap);}key.fill(0);expected.fill(0);envelope.fill(0);nonce.fill(0);tag.fill(0);state='CLOSED';},
 });
}
/** Only a genuine confirmed local handle may reach this QA export adapter. */
export async function exportConfirmedRecoveryContainer(cap:ConfirmedOwnerRecoveryKey,input:Omit<Parameters<typeof exportRecoveryContainer>[0],'ownerKey'>){
 const key=Buffer.from(admitted(cap,input.policy).key);
 try{return await exportRecoveryContainer({...input,ownerKey:key,assertAuthority(){admitted(cap,input.policy);input.assertAuthority?.();}});}finally{key.fill(0);}
}
