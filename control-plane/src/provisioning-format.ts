import {createHash,createPublicKey,verify} from 'node:crypto';
import {base64url,canonicalJson,derToP1363,exact,identifier,integer,licenseCheck,parseCanonicalJson,publicDeviceKey,type QaLicenseTrust} from './license-format.js';
import type {QaSigner} from './license-signer.js';
export interface InitialGrant {version:1;environment:'ISOLATED_QA';issuer:'urn:fox:provisioning:qa';audience:'fox-pos-initial-owner';purpose:'INITIAL_OWNER';id:string;operationId:string;cloudActorId:string;tenantId:string;locationId:string;deviceId:string;enrollmentId:string;generation:number;keyThumbprint:string;membershipRevision:number;enrollmentRevision:number;entitlementRevision:number;entitlementId:string;entitlementDigest:string;profileId:string;registryId:string;localOwnerId:string;policyId:string;policyDigest:string;businessName:string;locationName:string;issuedAt:number;expiresAt:number;nonce:string}
export interface ActivationReceipt extends Omit<InitialGrant,'purpose'> {purpose:'ACTIVATE_LOCAL_PROFILE';grantDigest:string;preparedCommitment:string;registryDigest:string;operationalDigest:string}
const fields=['version','environment','issuer','audience','purpose','id','operationId','cloudActorId','tenantId','locationId','deviceId','enrollmentId','generation','keyThumbprint','membershipRevision','enrollmentRevision','entitlementRevision','entitlementId','entitlementDigest','profileId','registryId','localOwnerId','policyId','policyDigest','businessName','locationName','issuedAt','expiresAt','nonce'];
const receiptFields=['grantDigest','preparedCommitment','registryDigest','operationalDigest'];
export const provisioningHash=(value:string|Uint8Array)=>createHash('sha256').update(value).digest('hex');
export function decodeProvisioning(value:unknown):InitialGrant|ActivationReceipt{
 const isReceipt=!!value&&typeof value==='object'&&(value as Record<string,unknown>).purpose==='ACTIVATE_LOCAL_PROFILE',r=exact(value,isReceipt?[...fields,...receiptFields]:fields);
 licenseCheck(r.version===1&&r.environment==='ISOLATED_QA'&&r.issuer==='urn:fox:provisioning:qa'&&r.audience==='fox-pos-initial-owner'&&(r.purpose==='INITIAL_OWNER'||isReceipt),'PROVISION_FORMAT');
 for(const f of ['id','operationId','cloudActorId','tenantId','locationId','deviceId','enrollmentId','entitlementId','profileId','registryId','localOwnerId'])identifier(r[f]);
 for(const f of ['generation','membershipRevision','enrollmentRevision','entitlementRevision'])integer(r[f],1);
 for(const f of ['keyThumbprint','entitlementDigest','policyDigest',...(isReceipt?receiptFields:[])])licenseCheck(typeof r[f]==='string'&&/^[a-f0-9]{64}$/.test(r[f] as string),'PROVISION_FORMAT');
 licenseCheck(typeof r.policyId==='string'&&/^QA-[A-Z0-9-]{1,60}$/.test(r.policyId));
 for(const f of ['businessName','locationName'])licenseCheck(typeof r[f]==='string'&&(r[f] as string).trim()===r[f]&&(r[f] as string).length>=1&&(r[f] as string).length<=120&&!/[\u0000-\u001f\u007f]/.test(r[f] as string));
 const issued=integer(r.issuedAt,1),expires=integer(r.expiresAt,1);licenseCheck(expires>issued&&expires<=issued+600,'PROVISION_TIME');base64url(r.nonce,32);
 return Object.freeze({...r}) as unknown as InitialGrant|ActivationReceipt;
}
const typ=(purpose:InitialGrant['purpose']|ActivationReceipt['purpose'])=>purpose==='INITIAL_OWNER'?'fox-initial-owner+jws':'fox-activation-receipt+jws';
export async function signProvisioning(value:InitialGrant|ActivationReceipt,signer:QaSigner):Promise<string>{
 const claims=decodeProvisioning(value);licenseCheck(signer.environment==='ISOLATED_QA'&&/^qa-[a-z0-9-]{1,50}$/.test(signer.kid));
 const input=Buffer.from(canonicalJson({alg:'ES256',kid:signer.kid,typ:typ(claims.purpose)})).toString('base64url')+'.'+Buffer.from(canonicalJson(claims)).toString('base64url');return input+'.'+derToP1363(await signer.signDer(Buffer.from(input))).toString('base64url');
}
function read(document:unknown,trust:QaLicenseTrust,purpose:InitialGrant['purpose']|ActivationReceipt['purpose']){
 licenseCheck(trust.environment==='ISOLATED_QA','PRODUCTION_NOT_ENABLED');licenseCheck(typeof document==='string'&&document.length<=32768,'PROVISION_FORMAT');const parts=document.split('.');licenseCheck(parts.length===3);const h=exact(parseCanonicalJson(base64url(parts[0])),['alg','kid','typ']);licenseCheck(h.alg==='ES256'&&h.typ===typ(purpose)&&typeof h.kid==='string'&&/^qa-/.test(h.kid),'PROVISION_HEADER');const key=trust.keys.get(h.kid as string);licenseCheck(key,'PROVISION_ROOT');licenseCheck(verify('sha256',Buffer.from(parts[0]+'.'+parts[1]),{key:createPublicKey({key:publicDeviceKey(key),format:'jwk'}),dsaEncoding:'ieee-p1363'},base64url(parts[2],64)),'PROVISION_SIGNATURE');const value=decodeProvisioning(parseCanonicalJson(base64url(parts[1])));licenseCheck(value.purpose===purpose,'PROVISION_PURPOSE');return value;
}
function binding(value:InitialGrant|ActivationReceipt,expected:Partial<InitialGrant>){
 for(const k of ['id','operationId','cloudActorId','tenantId','locationId','deviceId','enrollmentId','generation','keyThumbprint','membershipRevision','enrollmentRevision','entitlementRevision','entitlementId','entitlementDigest','profileId','registryId','localOwnerId','policyId','policyDigest'] as const)if(expected[k]!==undefined)licenseCheck(value[k]===expected[k],'PROVISION_BINDING');
}
/** Signature/claim verification only. Durable one-use eligibility is server/registry state. */
export function verifyInitialGrant(document:unknown,trust:QaLicenseTrust,expected:Partial<InitialGrant>,now:number,historyOnly=false):InitialGrant{
 const v=read(document,trust,'INITIAL_OWNER') as InitialGrant;binding(v,expected);integer(now,1);if(!historyOnly)licenseCheck(now>=v.issuedAt&&now<v.expiresAt,'PROVISION_EXPIRED');return v;
}
export function verifyActivationReceipt(document:unknown,trust:QaLicenseTrust,grant:InitialGrant):ActivationReceipt{
 const v=read(document,trust,'ACTIVATE_LOCAL_PROFILE') as ActivationReceipt;binding(v,grant);licenseCheck(v.nonce===grant.nonce&&v.issuedAt===grant.issuedAt&&v.expiresAt===grant.expiresAt,'PROVISION_BINDING');return v;
}
export interface ProvisioningProof {purpose:'REQUEST_INITIAL_OWNER'|'CONFIRM_INITIAL_OWNER';requestId:string;operationId:string;cloudActorId:string;tenantId:string;locationId:string;deviceId:string;enrollmentId:string;generation:number;nonce:string;preparedCommitment?:string;registryDigest?:string;operationalDigest?:string;grantDigest?:string}
export function provisioningProofBytes(value:ProvisioningProof):Buffer{
 const confirmation=value.purpose==='CONFIRM_INITIAL_OWNER';exact(value,['purpose','requestId','operationId','cloudActorId','tenantId','locationId','deviceId','enrollmentId','generation','nonce',...(confirmation?receiptFields:[])]);licenseCheck(confirmation||value.purpose==='REQUEST_INITIAL_OWNER');for(const k of ['requestId','operationId','cloudActorId','tenantId','locationId','deviceId','enrollmentId'] as const)identifier(value[k]);integer(value.generation,1);base64url(value.nonce,32);if(confirmation)for(const k of receiptFields)licenseCheck(/^[a-f0-9]{64}$/.test((value as unknown as Record<string,string>)[k]!));return Buffer.from('FOX_PROVISIONING_PROOF_V1\0'+canonicalJson(value));
}
