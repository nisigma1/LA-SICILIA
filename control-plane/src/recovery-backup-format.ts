import {createPublicKey,verify} from 'node:crypto';
import {base64url,canonicalJson,deviceThumbprint,exact,identifier,integer,licenseCheck,publicDeviceKey} from './license-format.js';
export interface RecoverySource {tenantId:string;locationId:string;profileId:string;registryId:string;deviceId:string;enrollmentId:string;generation:number;keyThumbprint:string;operationalSchema:10|11;registryVersion:3|4}
export interface RecoverySecurityState {epoch:number;sequence:number;digest:string}
export interface Metadata {format:'FOX_RECOVERY_BACKUP_QA';version:1|2;environment:'ISOLATED_QA';backupId:string;snapshotId:string;createdAt:number;source:RecoverySource;snapshotBytes:number;snapshotSha256:string;historyBytes:number;historySha256:string;cipher:'AES-256-GCM';ownerKeyId:string;salt:string;wrapNonce:string;dataNonce:string;securityState?:RecoverySecurityState}
export interface RecoveryHeader extends Metadata {wrappedKey:string;wrapTag:string;ciphertextBytes:number;ciphertextSha256:string;authTag:string;signature:string}
const MAX_SNAPSHOT=8*1024**3,MAX_HISTORY=1024**2;const DOMAIN='FOX_RECOVERY_BACKUP_QA_V1\0';
const sourceFields=['tenantId','locationId','profileId','registryId','deviceId','enrollmentId','generation','keyThumbprint','operationalSchema','registryVersion'] as const;
const metaFields=['format','version','environment','backupId','snapshotId','createdAt','source','snapshotBytes','snapshotSha256','historyBytes','historySha256','cipher','ownerKeyId','salt','wrapNonce','dataNonce'] as const;
const headerFields=[...metaFields,'wrappedKey','wrapTag','ciphertextBytes','ciphertextSha256','authTag','signature'] as const;
function digest(value:unknown){licenseCheck(typeof value==='string'&&/^[a-f0-9]{64}$/.test(value));}
export function decodeRecoverySource(value:unknown):RecoverySource {
 const r=exact(value,sourceFields);for(const k of ['tenantId','locationId','profileId','registryId','deviceId','enrollmentId'])identifier(r[k]);
 integer(r.generation,1);digest(r.keyThumbprint);licenseCheck((r.operationalSchema===10||r.operationalSchema===11)&&(r.registryVersion===3||r.registryVersion===4),'RECOVERY_SCHEMA');
 return Object.freeze({...r}) as unknown as RecoverySource;
}
export function backupMetadata(h:Metadata):Metadata {return {...Object.fromEntries(metaFields.map(k=>[k,h[k]])),...(h.version===2?{securityState:h.securityState}:{})} as unknown as Metadata;}
export function recoveryHeaderBytes(value:RecoveryHeader):Buffer {
 decodeRecoveryBackupHeader({...value,signature:Buffer.alloc(64).toString('base64url')});
 const {signature:_,...signed}=value;void _;return Buffer.from(DOMAIN+canonicalJson(signed));
}
export function decodeRecoveryBackupHeader(value:unknown):RecoveryHeader {
 const version=!!value&&typeof value==='object'?(value as Record<string,unknown>).version:undefined;
 const r=exact(value,[...headerFields,...(version===2?['securityState']:[])]);licenseCheck(r.format==='FOX_RECOVERY_BACKUP_QA'&&(r.version===1||r.version===2)&&r.environment==='ISOLATED_QA'&&r.cipher==='AES-256-GCM');
 if(r.version===2)decodeRecoverySecurityState(r.securityState);
 identifier(r.backupId);identifier(r.snapshotId);integer(r.createdAt,1);licenseCheck(decodeRecoverySource(r.source).operationalSchema===10||r.version===2,'RECOVERY_SCHEMA');integer(r.snapshotBytes,16,MAX_SNAPSHOT);integer(r.historyBytes,2,MAX_HISTORY);
 for(const k of ['snapshotSha256','historySha256','ownerKeyId','ciphertextSha256'])digest(r[k]);
 for(const [k,n] of [['salt',32],['wrapNonce',12],['dataNonce',12],['wrappedKey',32],['wrapTag',16],['authTag',16],['signature',64]] as const)base64url(r[k],n);
 licenseCheck(r.ciphertextBytes===16+(r.snapshotBytes as number)+(r.historyBytes as number));return r as unknown as RecoveryHeader;
}
export function decodeRecoverySecurityState(value:unknown):RecoverySecurityState {const r=exact(value,['epoch','sequence','digest']);integer(r.epoch,1);integer(r.sequence,1);digest(r.digest);return Object.freeze({...r}) as unknown as RecoverySecurityState;}

/** The verification key is supplied by independently authenticated enrollment history. */
export function verifyRecoveryBackupHeader(value:unknown,publicKey:JsonWebKey,expected:RecoverySource){const h=decodeRecoveryBackupHeader(value),source=decodeRecoverySource(expected),key=publicDeviceKey(publicKey);licenseCheck(canonicalJson(h.source)===canonicalJson(source)&&deviceThumbprint(key)===source.keyThumbprint,'RECOVERY_SOURCE');licenseCheck(verify('sha256',recoveryHeaderBytes(h),{key:createPublicKey({key,format:'jwk'}),dsaEncoding:'ieee-p1363'},base64url(h.signature,64)),'RECOVERY_SIGNATURE');return h;}
