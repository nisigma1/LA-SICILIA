import fs from 'node:fs';import path from 'node:path';import {createHash,createPublicKey,verify} from 'node:crypto';
import type {LocalOperationalContext} from '../main/localOperationalContext';import {allowQaLayoutEdit} from '../main/layoutPermission';
import {base64url,canonicalJson,deviceThumbprint,exact,integer,licenseCheck,parseCanonicalJson,publicDeviceKey,verifyEntitlement,type EntitlementClaims,type LicenseBinding,type QaLicenseTrust} from '../../control-plane/src/license-format';
import {evaluateEntitlement} from '../../control-plane/src/entitlement-state';import {ipcPolicy} from '../main/permissions';
import {checkpointBytes,type DeviceCheckpoint,type QaDevicePolicy,type WindowsQaDeviceKey} from './windowsDeviceKey';
import {qaRecoveryForContext,recoveredProfile} from '../main/recoveryGuard';
import {qaProvisioningForContext} from '../main/provisioningGuard';
export interface QaClock {wall():number;monotonic():number}
/** Untrusted selector until both signed server claims and device checkpoint verify. */
export function untrustedQaCacheBinding(context:LocalOperationalContext,policy:QaDevicePolicy):LicenseBinding {
 const file=filename(context,policy);if(!fs.existsSync(file))throw Error('FOX_LICENSE_RECOVERY_REQUIRED:MISSING_CACHE');const r=exact(parseCanonicalJson(fs.readFileSync(file)),['document','checkpoint','signature']);
 checkpointBytes(r.checkpoint as DeviceCheckpoint);const binding=(r.checkpoint as DeviceCheckpoint).binding;bound(context,binding);return Object.freeze({...binding});
}
const clockDefault:QaClock={wall:()=>Date.now()/1000,monotonic:()=>performance.now()/1000};
interface Stored {document:string;checkpoint:DeviceCheckpoint;signature:string}
interface Known {revision:number;hash:string;status:'ACTIVE'|'SUSPENDED'|'REVOKED';epoch:number;wall:number}
const known=new WeakMap<LocalOperationalContext,Known>(),queues=new WeakMap<LocalOperationalContext,Promise<unknown>>();
const hash=(text:string)=>createHash('sha256').update(text).digest('hex');
function guard(context:LocalOperationalContext,policy:QaDevicePolicy){const provisioned=qaProvisioningForContext(context),v10=context.profile==='dynamic-v10',recovery=qaRecoveryForContext(context),v11=context.profile==='dynamic-v11'&&((provisioned?.profile==='dynamic-v11'&&provisioned.generation==='catalog-v1'&&provisioned.grant.policyId==='QA-ACT02-OWNER-V2')||(recovery&&recoveredProfile(recovery.grant).profile==='dynamic-v11'));if(process.env.NODE_ENV!=='test'||(!v10&&!v11)||!context.binding||!allowQaLayoutEdit(context,policy))throw Error('FOX_LICENSE_QA_ONLY');context.assertActive();}
function filename(context:LocalOperationalContext,policy:QaDevicePolicy,next=false):string {
 guard(context,policy);const directory=context.directory,stat=fs.lstatSync(directory);licenseCheck(stat.isDirectory()&&!stat.isSymbolicLink(),'PATH');const file=path.join(directory,'fox-qa-entitlement.json'+(next?'.next':''));
 if(fs.existsSync(file)){const s=fs.lstatSync(file);licenseCheck(s.isFile()&&!s.isSymbolicLink()&&s.nlink===1&&s.size<=32768,'PATH');}return file;
}
function bound(context:LocalOperationalContext,binding:LicenseBinding){licenseCheck(context.binding?.businessId===binding.tenantId&&context.binding?.locationId===binding.locationId&&context.binding?.deviceId===binding.deviceId,'BINDING');}
function remember(context:LocalOperationalContext,claims:EntitlementClaims,document:string,wall:number){
 const previous=known.get(context),digest=hash(document);licenseCheck(!previous||claims.revision>=previous.revision,'REVISION');licenseCheck(!previous||claims.revision!==previous.revision||digest===previous.hash,'REVISION_CONFLICT');
 licenseCheck(previous?.status!=='REVOKED'||claims.status==='REVOKED','REVOCATION');
 const changed=!previous||previous.hash!==digest;known.set(context,{revision:claims.revision,hash:digest,status:claims.status,epoch:(previous?.epoch??0)+(changed?1:0),wall:Math.max(wall,previous?.wall??0)});
}
function trusted(trust:QaLicenseTrust):QaLicenseTrust {licenseCheck(trust.environment==='ISOLATED_QA','PRODUCTION_NOT_ENABLED');return{environment:'ISOLATED_QA',keys:new Map([...trust.keys].map(([id,key])=>[id,publicDeviceKey(key)]))};}
async function load(context:LocalOperationalContext,policy:QaDevicePolicy,key:WindowsQaDeviceKey,trust:QaLicenseTrust,binding:LicenseBinding,next=false,recoveryInspection=false):Promise<{stored:Stored;claims:EntitlementClaims}>{
 bound(context,binding);const file=filename(context,policy,next);if(!fs.existsSync(file))throw Error('FOX_LICENSE_RECOVERY_REQUIRED:MISSING_CACHE');
 const r=exact(parseCanonicalJson(fs.readFileSync(file)),['document','checkpoint','signature']),checkpoint=r.checkpoint as DeviceCheckpoint;
 checkpointBytes(checkpoint);licenseCheck(canonicalJson(checkpoint.binding)===canonicalJson(binding),'BINDING');licenseCheck(typeof r.document==='string'&&hash(r.document)===checkpoint.documentHash,'CACHE');
 const material=await key.open();licenseCheck(deviceThumbprint(material.publicKey)===binding.keyThumbprint,'BINDING');
 licenseCheck(verify('sha256',checkpointBytes(checkpoint),{key:createPublicKey({key:material.publicKey,format:'jwk'}),dsaEncoding:'ieee-p1363'},base64url(r.signature,64)),'CACHE_SIGNATURE');
 const claims=verifyEntitlement(r.document,trust,binding,Math.max(checkpoint.highestRevision,recoveryInspection?0:known.get(context)?.revision??0));licenseCheck(claims.revision===checkpoint.highestRevision,'REVISION');
 guard(context,policy);return{stored:{document:r.document,checkpoint,signature:r.signature as string},claims};
}
async function locked<T>(context:LocalOperationalContext,work:()=>Promise<T>):Promise<T>{const previous=queues.get(context)??Promise.resolve(),current=previous.catch(()=>{}).then(work);queues.set(context,current);try{return await current;}finally{if(queues.get(context)===current)queues.delete(context);}}
export async function persistQaEntitlement(context:LocalOperationalContext,policy:QaDevicePolicy,key:WindowsQaDeviceKey,trustValue:QaLicenseTrust,binding:LicenseBinding,document:string,options:{initial:boolean;clock?:QaClock;inject?:(stage:'STAGED'|'PUBLISHED')=>void}):Promise<void>{
 return locked(context,async()=>{
  guard(context,policy);bound(context,binding);const trust=trusted(trustValue),clock=options.clock??clockDefault,file=filename(context,policy),stage=filename(context,policy,true);
  licenseCheck(!fs.existsSync(stage),'RECOVERY_REQUIRED');let minimum=known.get(context)?.revision??0,lastWall=0;
  const incoming=verifyEntitlement(document,trust,binding,minimum),learnNegative=known.has(context)&&incoming.status!=='ACTIVE';
  if(learnNegative)remember(context,incoming,document,integer(Math.floor(clock.wall()),1));
  if(options.initial)licenseCheck(!fs.existsSync(file),'INITIALIZATION_EXISTS');else{const current=await load(context,policy,key,trust,binding,false,learnNegative);minimum=Math.max(minimum,current.claims.revision);lastWall=current.stored.checkpoint.lastWall;}
  const claims=verifyEntitlement(document,trust,binding,minimum),wall=integer(Math.floor(clock.wall()),1);
  licenseCheck(claims.status==='REVOKED'||wall+claims.policy.clockToleranceSeconds>=Math.max(lastWall,known.get(context)?.wall??0),'CLOCK');
  const checkpoint:DeviceCheckpoint={format:1,binding:{...binding},documentHash:hash(document),highestRevision:claims.revision,lastWall:Math.max(wall,lastWall,known.get(context)?.wall??0)};
  remember(context,claims,document,checkpoint.lastWall);const signature=await key.signCheckpoint(checkpoint);
  const stored:Stored={document,checkpoint,signature},fd=fs.openSync(stage,'wx',0o600);try{fs.writeFileSync(fd,canonicalJson(stored));fs.fsyncSync(fd);}finally{fs.closeSync(fd);}
  options.inject?.('STAGED');guard(context,policy);fs.renameSync(stage,file);options.inject?.('PUBLISHED');
 });
}
/** Explicit same-context staged-publication recovery; not cross-device recovery. */
export async function recoverQaEntitlement(context:LocalOperationalContext,policy:QaDevicePolicy,key:WindowsQaDeviceKey,trustValue:QaLicenseTrust,binding:LicenseBinding):Promise<void>{
 return locked(context,async()=>{const trust=trusted(trustValue),current=await load(context,policy,key,trust,binding,false,true),next=await load(context,policy,key,trust,binding,true);licenseCheck(next.claims.revision>=current.claims.revision&&next.stored.checkpoint.lastWall>=current.stored.checkpoint.lastWall,'REVISION');remember(context,next.claims,next.stored.document,next.stored.checkpoint.lastWall);guard(context,policy);fs.renameSync(filename(context,policy,true),filename(context,policy));});
}
export async function createQaEntitlementAuthority(context:LocalOperationalContext,policy:QaDevicePolicy,key:WindowsQaDeviceKey,trustValue:QaLicenseTrust,binding:LicenseBinding,clock:QaClock=clockDefault){
 const trust=trusted(trustValue);guard(context,policy);if(fs.existsSync(filename(context,policy,true)))throw Error('FOX_LICENSE_RECOVERY_REQUIRED:STAGED');
 const loaded=await load(context,policy,key,trust,binding);const possession=await key.signCheckpoint(loaded.stored.checkpoint),material=await key.open();licenseCheck(verify('sha256',checkpointBytes(loaded.stored.checkpoint),{key:createPublicKey({key:material.publicKey,format:'jwk'}),dsaEncoding:'ieee-p1363'},base64url(possession,64)),'KEY_PROOF');
 remember(context,loaded.claims,loaded.stored.document,loaded.stored.checkpoint.lastWall);const anchorWall=Math.max(clock.wall(),loaded.stored.checkpoint.lastWall),anchorMonotonic=clock.monotonic();let retired=false;
 const decision=()=>{guard(context,policy);if(retired)throw Error('FOX_LICENSE_RETIRED');const current=known.get(context)!;const result=evaluateEntitlement(loaded.claims,{wall:clock.wall(),monotonic:clock.monotonic(),anchorWall,anchorMonotonic,lastWall:Math.max(loaded.stored.checkpoint.lastWall,current.wall),keyAvailable:true,online:false,knownStatus:current.status,highestRevision:current.revision});if(result.effectiveTime!==null)current.wall=Math.max(current.wall,Math.floor(result.effectiveTime));return result;};
 const status=()=>{const result=decision();return Object.freeze({state:result.state,access:result.access,revision:loaded.claims.revision,generation:loaded.claims.generation,environment:'ISOLATED_QA' as const,commercialPolicy:'PENDING' as const});};
 function assertOperation(channel:string){const s=status();if(channel==='fox:staff:login'){licenseCheck(s.access.staffAuthentication==='NORMAL'||s.access.staffAuthentication==='HISTORY','DENIED');return;}const permissions=ipcPolicy(channel)?.permissions;licenseCheck(permissions,'DENIED');const readHistory=permissions.some(p=>p==='reports.financial.read'||p==='backup.export'||p==='receipt.copy'||p==='receipt.state');
  const allowed=readHistory?s.access.history:permissions.includes('checkout.cash')?s.access.cashCheckout:permissions.some(p=>p.startsWith('staff.')||p==='security.audit.read')?s.access.staffManagement:s.access.newOpen;
  licenseCheck(allowed,'DENIED');
 }
 return Object.freeze({status,assertOperation,capture(channel:string){if(ipcPolicy(channel)?.classification==='system/recovery')return()=>context.assertActive();assertOperation(channel);const epoch=known.get(context)!.epoch;return()=>{licenseCheck(known.get(context)?.epoch===epoch,'STALE');assertOperation(channel);};},retire(){retired=true;}});
}
