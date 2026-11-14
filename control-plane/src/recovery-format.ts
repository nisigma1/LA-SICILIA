import {createHash,createPublicKey,verify} from 'node:crypto';
import {base64url,canonicalJson,derToP1363,deviceThumbprint,exact,identifier,integer,licenseCheck,parseCanonicalJson,publicDeviceKey,type QaLicenseTrust} from './license-format.js';
import type {QaSigner} from './license-signer.js';
export interface RecoveryReviewer {id:string;revision:number}
type RecoverySchemaClaims={version:1;operationalSchema?:never}|{version:2;operationalSchema:11};
interface RecoveryClaims {
 environment:'ISOLATED_QA';issuer:'urn:fox:recovery:qa';audience:'fox-pos-recovery';
 id:string;operationId:string;cloudActorId:string;tenantId:string;locationId:string;membershipRevision:number;
 sourceEnrollmentId:string;sourceDeviceId:string;sourceGeneration:number;sourceKeyThumbprint:string;sourcePublicKey:JsonWebKey;sourceProfileId:string;sourceRegistryId:string;sourceSecurityEpoch:number;
 deviceId:string;enrollmentId:string;generation:number;keyThumbprint:string;publicKey:JsonWebKey;profileId:string;registryId:string;localOwnerId:string;securityEpoch:number;
 backupDigest:string;backupHeaderDigest:string;snapshotDigest:string;historyDigest:string;policyId:string;policyDigest:string;nonce:string;reviewers:readonly RecoveryReviewer[];
 oldAuthorityUntil:number;issuedAt:number;expiresAt:number;
}
export type RecoveryGrant=RecoverySchemaClaims & RecoveryClaims & {purpose:'RECOVER_LOCATION'};
export type RecoveryActivation=RecoverySchemaClaims & RecoveryClaims & {purpose:'ACTIVATE_RECOVERED_PROFILE';confirmationId:string;grantDigest:string;preparedCommitment:string;registryDigest:string;operationalDigest:string;licenseDocument:string;confirmedAt:number};
const fields=['version','environment','issuer','audience','purpose','id','operationId','cloudActorId','tenantId','locationId','membershipRevision','sourceEnrollmentId','sourceDeviceId','sourceGeneration','sourceKeyThumbprint','sourcePublicKey','sourceProfileId','sourceRegistryId','sourceSecurityEpoch','deviceId','enrollmentId','generation','keyThumbprint','publicKey','profileId','registryId','localOwnerId','securityEpoch','backupDigest','backupHeaderDigest','snapshotDigest','historyDigest','policyId','policyDigest','nonce','reviewers','oldAuthorityUntil','issuedAt','expiresAt'] as const;
const schemaField=['operationalSchema'] as const;
const activationFields=['confirmationId','grantDigest','preparedCommitment','registryDigest','operationalDigest','licenseDocument','confirmedAt'] as const;
export const recoveryHash=(value:string|Uint8Array)=>createHash('sha256').update(value).digest('hex');
export function recoveryPreparedCommitment(operationId:string,grantDigest:string,registryDigest:string,operationalDigest:string){identifier(operationId);for(const v of [grantDigest,registryDigest,operationalDigest])digest(v);return recoveryHash(canonicalJson({version:1,purpose:'RECOVERY_PREPARED',operationId,grantDigest,registryDigest,operationalDigest}));}
export function qaRecoveryPolicy(){return Object.freeze({id:'QA-U5E-RECOVERY-V1',digest:recoveryHash(canonicalJson({version:1,oldAuthority:'MAX_SIGNED_SOURCE_LEASE_PLUS_TOLERANCE',review:'CURRENT_OWNER_PLUS_TWO_CURRENT_INDEPENDENT_REVIEWERS',key:'OWNER_HELD_NO_ESCROW',staff:'HISTORY_ONLY_RESET_ACTIVE_AUTHORITY',activation:'TRUSTED_SERVER_CONFIRMATION_REQUIRED'}))});}
function digest(value:unknown){licenseCheck(typeof value==='string'&&/^[a-f0-9]{64}$/.test(value),'RECOVERY_FORMAT');}
// Legacy signed version 1 implies schema 10. Version 2 must explicitly bind schema 11.
export function recoveryOperationalSchema(grant: Pick<RecoveryGrant,'version'>):10|11 {return grant.version===2?11:10;}
export function decodeRecovery(value:unknown):RecoveryGrant|RecoveryActivation {
 const claims=value&&typeof value==='object'?value as Record<string,unknown>:undefined;
 const activation=claims?.purpose==='ACTIVATE_RECOVERED_PROFILE';
 const r=exact(value,[...fields,...(claims?.version===2?schemaField:[]),...(activation?activationFields:[])]);
 licenseCheck((r.version===1||r.version===2&&r.operationalSchema===11)&&r.environment==='ISOLATED_QA'&&r.issuer==='urn:fox:recovery:qa'&&r.audience==='fox-pos-recovery'&&(r.purpose==='RECOVER_LOCATION'||activation),'RECOVERY_PURPOSE');
 for(const k of ['id','operationId','cloudActorId','tenantId','locationId','sourceEnrollmentId','sourceDeviceId','sourceProfileId','sourceRegistryId','deviceId','enrollmentId','profileId','registryId','localOwnerId'])identifier(r[k]);
 for(const k of ['membershipRevision','sourceGeneration','sourceSecurityEpoch','generation','securityEpoch','oldAuthorityUntil','issuedAt','expiresAt'])integer(r[k],1);
 for(const k of ['sourceKeyThumbprint','keyThumbprint','backupDigest','backupHeaderDigest','snapshotDigest','historyDigest','policyDigest'])digest(r[k]);
 licenseCheck(r.generation===(r.sourceGeneration as number)+1&&r.securityEpoch===(r.sourceSecurityEpoch as number)+1&&r.deviceId!==r.sourceDeviceId&&r.enrollmentId!==r.sourceEnrollmentId&&r.profileId!==r.sourceProfileId&&r.registryId!==r.sourceRegistryId&&r.keyThumbprint!==r.sourceKeyThumbprint,'RECOVERY_BINDING');
 const sourceKey=publicDeviceKey(r.sourcePublicKey),targetKey=publicDeviceKey(r.publicKey);licenseCheck(deviceThumbprint(sourceKey)===r.sourceKeyThumbprint&&deviceThumbprint(targetKey)===r.keyThumbprint,'RECOVERY_BINDING');
 const policy=qaRecoveryPolicy();licenseCheck(r.policyId===policy.id&&r.policyDigest===policy.digest,'RECOVERY_POLICY');
 base64url(r.nonce,32);licenseCheck(Array.isArray(r.reviewers)&&r.reviewers.length===2,'RECOVERY_REVIEWERS');const reviewers=(r.reviewers as unknown[]).map(v=>{const p=exact(v,['id','revision']);return Object.freeze({id:identifier(p.id),revision:integer(p.revision,1)});});
 licenseCheck(reviewers[0]!.id<reviewers[1]!.id&&reviewers.every(v=>v.id!==r.cloudActorId),'RECOVERY_REVIEWERS');
 licenseCheck((r.expiresAt as number)>(r.issuedAt as number)&&(r.expiresAt as number)<=(r.issuedAt as number)+600,'RECOVERY_TIME');
 if(activation){identifier(r.confirmationId);for(const k of ['grantDigest','preparedCommitment','registryDigest','operationalDigest'])digest(r[k]);integer(r.confirmedAt,1);licenseCheck((r.confirmedAt as number)>=(r.oldAuthorityUntil as number)&&typeof r.licenseDocument==='string'&&r.licenseDocument.length>0&&r.licenseDocument.length<=24000,'RECOVERY_CONFIRMATION');}
 return Object.freeze({...r,sourcePublicKey:sourceKey,publicKey:targetKey,reviewers:Object.freeze(reviewers)}) as unknown as RecoveryGrant|RecoveryActivation;
}
const typ=(purpose:RecoveryGrant['purpose']|RecoveryActivation['purpose'])=>purpose==='RECOVER_LOCATION'?'fox-recovery-grant+jws':'fox-recovery-activation+jws';
export async function signRecovery(value:RecoveryGrant|RecoveryActivation,signer:QaSigner){
 const v=decodeRecovery(value);licenseCheck(signer.environment==='ISOLATED_QA'&&/^qa-[a-z0-9-]{1,50}$/.test(signer.kid),'QA_SIGNER');
 const input=Buffer.from(canonicalJson({alg:'ES256',kid:signer.kid,typ:typ(v.purpose)})).toString('base64url')+'.'+Buffer.from(canonicalJson(v)).toString('base64url');return input+'.'+derToP1363(await signer.signDer(Buffer.from(input))).toString('base64url');
}
function read(document:unknown,trust:QaLicenseTrust,purpose:RecoveryGrant['purpose']|RecoveryActivation['purpose']){
 licenseCheck(trust.environment==='ISOLATED_QA','PRODUCTION_NOT_ENABLED');licenseCheck(typeof document==='string'&&document.length<=32768,'RECOVERY_FORMAT');const p=document.split('.');licenseCheck(p.length===3);const h=exact(parseCanonicalJson(base64url(p[0])),['alg','kid','typ']);licenseCheck(h.alg==='ES256'&&h.typ===typ(purpose)&&typeof h.kid==='string'&&/^qa-/.test(h.kid),'RECOVERY_HEADER');const key=trust.keys.get(h.kid as string);licenseCheck(key,'RECOVERY_ROOT');licenseCheck(verify('sha256',Buffer.from(p[0]+'.'+p[1]),{key:createPublicKey({key:publicDeviceKey(key),format:'jwk'}),dsaEncoding:'ieee-p1363'},base64url(p[2],64)),'RECOVERY_SIGNATURE');const value=decodeRecovery(parseCanonicalJson(base64url(p[1])));licenseCheck(value.purpose===purpose,'RECOVERY_PURPOSE');return value;
}
function expected(v:RecoveryGrant|RecoveryActivation,binding:Partial<RecoveryGrant>){for(const k of [...fields,...schemaField]){if(k==='purpose')continue;if(binding[k]!==undefined)licenseCheck(v[k]!==undefined&&canonicalJson(v[k])===canonicalJson(binding[k]),'RECOVERY_BINDING');}}
/** Signature/claim check only. Consumed operation/current-owner gates live in PG. */
export function verifyRecoveryGrant(document:unknown,trust:QaLicenseTrust,binding:Partial<RecoveryGrant>,now:number,historyOnly=false):RecoveryGrant {
 const v=read(document,trust,'RECOVER_LOCATION') as RecoveryGrant;expected(v,binding);integer(now,1);if(!historyOnly)licenseCheck(now>=v.issuedAt&&now<v.expiresAt,'RECOVERY_EXPIRED');return v;
}
export function verifyRecoveryActivation(document:unknown,trust:QaLicenseTrust,g:RecoveryGrant):RecoveryActivation {const v=read(document,trust,'ACTIVATE_RECOVERED_PROFILE') as RecoveryActivation;expected(v,g);return v;}
export interface RecoveryDeviceProof {purpose:'REQUEST_RECOVERY'|'ISSUE_RECOVERY_GRANT'|'PREPARE_RECOVERY'|'CONFIRM_RECOVERY';requestId:string;operationId:string;cloudActorId:string;tenantId:string;locationId:string;deviceId:string;keyThumbprint:string;backupDigest:string;nonce:string;preparedCommitment?:string;registryDigest?:string;operationalDigest?:string;grantDigest?:string}
export function recoveryDeviceProofBytes(value:RecoveryDeviceProof){
 const complete=value.purpose==='PREPARE_RECOVERY'||value.purpose==='CONFIRM_RECOVERY';exact(value,['purpose','requestId','operationId','cloudActorId','tenantId','locationId','deviceId','keyThumbprint','backupDigest','nonce',...(complete?['preparedCommitment','registryDigest','operationalDigest','grantDigest']:[])]);licenseCheck(['REQUEST_RECOVERY','ISSUE_RECOVERY_GRANT','PREPARE_RECOVERY','CONFIRM_RECOVERY'].includes(value.purpose),'RECOVERY_PURPOSE');for(const k of ['requestId','operationId','cloudActorId','tenantId','locationId','deviceId'] as const)identifier(value[k]);digest(value.keyThumbprint);digest(value.backupDigest);base64url(value.nonce,32);if(complete)for(const k of ['preparedCommitment','registryDigest','operationalDigest','grantDigest'] as const)digest(value[k]);return Buffer.from('FOX_RECOVERY_DEVICE_PROOF_QA_V1\0'+canonicalJson(value));
}
