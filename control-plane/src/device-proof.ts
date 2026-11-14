import {createPublicKey,verify} from 'node:crypto';
import {base64url,canonicalJson,exact,identifier,integer,licenseCheck,publicDeviceKey} from './license-format.js';
export interface DeviceChallenge {version:1;environment:'ISOLATED_QA';purpose:'ENROLL'|'RENEW';id:string;operationId:string;actorId:string;tenantId:string;locationId:string;deviceId:string;keyThumbprint:string;expectedGeneration:number;expiresAt:number;nonce:string}
export function decodeDeviceChallenge(value:unknown):DeviceChallenge {
 const r=exact(value,['version','environment','purpose','id','operationId','actorId','tenantId','locationId','deviceId','keyThumbprint','expectedGeneration','expiresAt','nonce']);
 licenseCheck(r.version===1&&r.environment==='ISOLATED_QA'&&(r.purpose==='ENROLL'||r.purpose==='RENEW'));
 for(const k of ['id','operationId','actorId','tenantId','locationId','deviceId'])identifier(r[k]);
 licenseCheck(typeof r.keyThumbprint==='string'&&/^[a-f0-9]{64}$/.test(r.keyThumbprint));integer(r.expectedGeneration);integer(r.expiresAt,1);base64url(r.nonce,32);
 return Object.freeze({...r}) as unknown as DeviceChallenge;
}
export function deviceProofBytes(value:unknown):Buffer {return Buffer.from('FOX_DEVICE_CHALLENGE_V1\0'+canonicalJson(decodeDeviceChallenge(value)),'utf8');}
export function verifyDeviceProof(challenge:DeviceChallenge,key:unknown,signature:unknown):boolean {
 return verify('sha256',deviceProofBytes(challenge),{key:createPublicKey({key:publicDeviceKey(key),format:'jwk'}),dsaEncoding:'ieee-p1363'},base64url(signature,64));
}
