import {createHash,createPublicKey,verify} from 'node:crypto';

export class LicenseError extends Error {constructor(readonly code:string){super('FOX_LICENSE_'+code);}}
export function licenseCheck(value:unknown,code='FORMAT'):asserts value {if(!value)throw new LicenseError(code);}
export function exact(value:unknown,fields:readonly string[]):Record<string,unknown>{
 licenseCheck(value&&typeof value==='object'&&!Array.isArray(value));const r=value as Record<string,unknown>;
 licenseCheck(Object.keys(r).length===fields.length&&fields.every(k=>Object.hasOwn(r,k)));return r;
}
export function integer(value:unknown,min=0,max=Number.MAX_SAFE_INTEGER):number {licenseCheck(typeof value==='number'&&Number.isSafeInteger(value)&&value>=min&&value<=max);return value;}
export function identifier(value:unknown):string {licenseCheck(typeof value==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(value));return value;}
export function canonicalJson(value:unknown):string {
 if(value===null||typeof value==='boolean'||typeof value==='string')return JSON.stringify(value);
 if(typeof value==='number'){integer(value,-Number.MAX_SAFE_INTEGER);return JSON.stringify(value);}
 if(Array.isArray(value))return '['+value.map(canonicalJson).join(',')+']';
 licenseCheck(value&&typeof value==='object');const r=value as Record<string,unknown>;
 licenseCheck(Object.getPrototypeOf(r)===Object.prototype||Object.getPrototypeOf(r)===null);
 return '{'+Object.keys(r).sort().map(k=>JSON.stringify(k)+':'+canonicalJson(r[k])).join(',')+'}';
}
export function parseCanonicalJson(bytes:Uint8Array):unknown {
 licenseCheck(bytes.byteLength>0&&bytes.byteLength<=16384);
 try{const text=new TextDecoder('utf-8',{fatal:true}).decode(bytes),value:unknown=JSON.parse(text);licenseCheck(canonicalJson(value)===text);return value;}catch{throw new LicenseError('FORMAT');}
}
export function base64url(value:unknown,length?:number):Buffer {
 licenseCheck(typeof value==='string'&&value.length>0&&value.length<=24000&&/^[A-Za-z0-9_-]+$/.test(value));const bytes=Buffer.from(value,'base64url');
 licenseCheck(bytes.toString('base64url')===value&&(length===undefined||bytes.length===length));return bytes;
}
export function publicDeviceKey(value:unknown):JsonWebKey {
 const r=exact(value,['kty','crv','x','y']);licenseCheck(r.kty==='EC'&&r.crv==='P-256');base64url(r.x,32);base64url(r.y,32);
 const key={kty:'EC',crv:'P-256',x:r.x as string,y:r.y as string};try{createPublicKey({format:'jwk',key});}catch{throw new LicenseError('KEY');}return Object.freeze(key);
}
export function deviceThumbprint(value:unknown):string {return createHash('sha256').update(canonicalJson(publicDeviceKey(value))).digest('hex');}
export interface LicenseBinding {tenantId:string;locationId:string;deviceId:string;enrollmentId:string;keyThumbprint:string;generation:number}
export interface QaLeasePolicy {version:1;id:string;leaseSeconds:number;graceSeconds:number;renewAfterSeconds:number;clockToleranceSeconds:number;settlementSeconds:number;allowPreCutoffSettlement:boolean;capabilities:readonly string[]}
export function decodePolicy(value:unknown):QaLeasePolicy {
 const r=exact(value,['version','id','leaseSeconds','graceSeconds','renewAfterSeconds','clockToleranceSeconds','settlementSeconds','allowPreCutoffSettlement','capabilities']);
 licenseCheck(r.version===1&&typeof r.id==='string'&&/^QA-[A-Z0-9-]{1,60}$/.test(r.id));
 const leaseSeconds=integer(r.leaseSeconds,1,86400),graceSeconds=integer(r.graceSeconds,0,86400),renewAfterSeconds=integer(r.renewAfterSeconds,0,leaseSeconds),clockToleranceSeconds=integer(r.clockToleranceSeconds,0,300),settlementSeconds=integer(r.settlementSeconds,0,3600);
 licenseCheck(typeof r.allowPreCutoffSettlement==='boolean'&&(r.allowPreCutoffSettlement||settlementSeconds===0));
 licenseCheck(Array.isArray(r.capabilities)&&r.capabilities.length>0&&r.capabilities.length<=3&&r.capabilities.every(c=>['pos.work','history.read','staff.manage'].includes(c))&&new Set(r.capabilities).size===r.capabilities.length);
 return Object.freeze({version:1,id:r.id,leaseSeconds,graceSeconds,renewAfterSeconds,clockToleranceSeconds,settlementSeconds,allowPreCutoffSettlement:r.allowPreCutoffSettlement,capabilities:Object.freeze([...r.capabilities] as string[])});
}
export interface EntitlementClaims extends LicenseBinding {version:1;environment:'ISOLATED_QA';issuer:'urn:fox:licensing:qa';audience:'fox-pos';id:string;revision:number;issuedAt:number;notBefore:number;renewAfter:number;expiresAt:number;graceUntil:number;settlementUntil:number;status:'ACTIVE'|'SUSPENDED'|'REVOKED';policy:QaLeasePolicy}
export function decodeClaims(value:unknown):EntitlementClaims {
 const r=exact(value,['version','environment','issuer','audience','id','tenantId','locationId','deviceId','enrollmentId','keyThumbprint','generation','revision','issuedAt','notBefore','renewAfter','expiresAt','graceUntil','settlementUntil','status','policy']);
 licenseCheck(r.version===1&&r.environment==='ISOLATED_QA'&&r.issuer==='urn:fox:licensing:qa'&&r.audience==='fox-pos');
 for(const key of ['id','tenantId','locationId','deviceId','enrollmentId'])identifier(r[key]);
 licenseCheck(typeof r.keyThumbprint==='string'&&/^[a-f0-9]{64}$/.test(r.keyThumbprint));integer(r.generation,1);integer(r.revision,1);
 const policy=decodePolicy(r.policy),issuedAt=integer(r.issuedAt,1),notBefore=integer(r.notBefore,1),renewAfter=integer(r.renewAfter,1),expiresAt=integer(r.expiresAt,1),graceUntil=integer(r.graceUntil,1),settlementUntil=integer(r.settlementUntil,1);
 licenseCheck(notBefore===issuedAt&&renewAfter===issuedAt+policy.renewAfterSeconds&&expiresAt===issuedAt+policy.leaseSeconds&&graceUntil===expiresAt+policy.graceSeconds&&settlementUntil===graceUntil+policy.settlementSeconds);
 licenseCheck(r.status==='ACTIVE'||r.status==='SUSPENDED'||r.status==='REVOKED');
 return Object.freeze({...r,policy}) as unknown as EntitlementClaims;
}
export interface QaLicenseTrust {environment:'ISOLATED_QA'|'PRODUCTION';keys:ReadonlyMap<string,JsonWebKey>}
export function verifyEntitlement(document:unknown,trust:QaLicenseTrust,binding:LicenseBinding,highestRevision:number):EntitlementClaims {
 licenseCheck(trust.environment==='ISOLATED_QA','PRODUCTION_NOT_ENABLED');licenseCheck(typeof document==='string'&&document.length<=24000);
 const parts=document.split('.');licenseCheck(parts.length===3);const [h,p,s]=parts as [string,string,string],header=exact(parseCanonicalJson(base64url(h)),['alg','kid','typ']);
 licenseCheck(header.alg==='ES256'&&header.typ==='fox-entitlement+jws'&&typeof header.kid==='string'&&/^qa-[a-z0-9-]{1,50}$/.test(header.kid),'HEADER');
 const jwk=trust.keys.get(header.kid);licenseCheck(jwk,'UNKNOWN_KEY');const key=createPublicKey({key:publicDeviceKey(jwk),format:'jwk'});
 licenseCheck(verify('sha256',Buffer.from(h+'.'+p),{key,dsaEncoding:'ieee-p1363'},base64url(s,64)),'SIGNATURE');
 const c=decodeClaims(parseCanonicalJson(base64url(p)));for(const k of ['tenantId','locationId','deviceId','enrollmentId','keyThumbprint','generation'] as const)licenseCheck(c[k]===binding[k],'BINDING');
 licenseCheck(c.revision>=integer(highestRevision),'REVISION');return c;
}
/** Strict encoding adaptation only. Signature verification stays in platform crypto. */
export function derToP1363(value:Uint8Array):Buffer {
 const b=Buffer.from(value);licenseCheck(b.length>=8&&b.length<=72&&b[0]===0x30&&b[1]===b.length-2,'SIGNATURE_ENCODING');let offset=2;
 const scalar=()=>{licenseCheck(b[offset++]===2,'SIGNATURE_ENCODING');const length=b[offset++]!;licenseCheck(length>=1&&length<=33&&offset+length<=b.length,'SIGNATURE_ENCODING');let n=b.subarray(offset,offset+length);offset+=length;licenseCheck((n[0]!&0x80)===0,'SIGNATURE_ENCODING');if(n[0]===0&&n.length>1){licenseCheck((n[1]!&0x80)!==0,'SIGNATURE_ENCODING');n=n.subarray(1);}licenseCheck(n.length<=32,'SIGNATURE_ENCODING');return Buffer.concat([Buffer.alloc(32-n.length),n]);};
 const r=scalar(),s=scalar();licenseCheck(offset===b.length,'SIGNATURE_ENCODING');return Buffer.concat([r,s]);
}
export function p1363ToDer(value:Uint8Array):Buffer {
 const b=Buffer.from(value);licenseCheck(b.length===64,'SIGNATURE_ENCODING');const scalar=(v:Buffer)=>{let i=0;while(i<v.length-1&&v[i]===0)i++;let n=v.subarray(i);if(n[0]!&0x80)n=Buffer.concat([Buffer.from([0]),n]);return Buffer.concat([Buffer.from([2,n.length]),n]);};
 const body=Buffer.concat([scalar(b.subarray(0,32)),scalar(b.subarray(32))]);return Buffer.concat([Buffer.from([0x30,body.length]),body]);
}
