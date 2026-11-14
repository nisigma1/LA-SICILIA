import fs from 'node:fs';import path from 'node:path';import {spawn,spawnSync} from 'node:child_process';import {createHash,randomUUID} from 'node:crypto';
import type {LocalOperationalContext} from '../main/localOperationalContext';import {allowQaLayoutEdit} from '../main/layoutPermission';
import {base64url,canonicalJson,deviceThumbprint,exact,identifier,integer,licenseCheck,publicDeviceKey,type LicenseBinding} from '../../control-plane/src/license-format';
import {decodeDeviceChallenge,deviceProofBytes,type DeviceChallenge} from '../../control-plane/src/device-proof';
import {provisioningProofBytes,type ProvisioningProof} from '../../control-plane/src/provisioning-format';
import {registrySealBytes,type RegistrySeal} from './provisioningProof';
import {assertQaDirectory} from '../database/safety';
import {recoveryHeaderBytes,type RecoveryHeader} from './recoveryContainer';
import {recoveryDeviceProofBytes,type RecoveryDeviceProof} from '../../control-plane/src/recovery-format';
export interface DeviceCheckpoint {format:1;binding:LicenseBinding;documentHash:string;highestRevision:number;lastWall:number}
export interface DeviceKeyEvidence {available:boolean;protection:'QA_CNG_SOFTWARE'|'QA_CNG_TPM_UNATTESTED';hardwareAttested:false;privateExportRefused?:boolean;publicKey?:JsonWebKey;code?:string}
export interface QaDevicePolicy {release:boolean;packaged:boolean;qaDirectory?:string;explicitQA:boolean}
export function checkpointBytes(value:DeviceCheckpoint):Buffer {
 const r=exact(value,['format','binding','documentHash','highestRevision','lastWall']);licenseCheck(r.format===1&&typeof r.documentHash==='string'&&/^[a-f0-9]{64}$/.test(r.documentHash));integer(r.highestRevision,1);integer(r.lastWall,1);
 const b=exact(r.binding,['tenantId','locationId','deviceId','enrollmentId','keyThumbprint','generation']);for(const k of ['tenantId','locationId','deviceId','enrollmentId'])identifier(b[k]);integer(b.generation,1);licenseCheck(typeof b.keyThumbprint==='string'&&/^[a-f0-9]{64}$/.test(b.keyThumbprint));
 return Buffer.from('FOX_LOCAL_ENTITLEMENT_STATE_V1\0'+canonicalJson(value),'utf8');
}
/** User-scope, explicit synthetic provider. Never creates a commercial identity. */
export function createWindowsQaDeviceKey(context:LocalOperationalContext,policy:QaDevicePolicy,kind:'TPM'|'SOFTWARE'){
 licenseCheck(kind==='TPM'||kind==='SOFTWARE','PROVIDER');
 if(process.platform!=='win32'||process.env.NODE_ENV!=='test'||context.profile!=='dynamic-v10'||!allowQaLayoutEdit(context,policy)||!context.binding)throw Error('FOX_DEVICE_QA_ONLY');
 return keyBridge({directory:context.directory,binding:context.binding,assertActive(){context.assertActive();if(!allowQaLayoutEdit(context,policy))throw Error('FOX_DEVICE_QA_ONLY');}},kind);
}
/** Main-only pre-profile namespace; no donor QA OWNER or renderer path. */
export function createWindowsQaEnrollmentKey(root:string,binding:{businessId:string;locationId:string;deviceId:string},policy:QaDevicePolicy){
 if(process.platform!=='win32'||process.env.NODE_ENV!=='test'||policy.release||policy.packaged||!policy.explicitQA||policy.qaDirectory!==root)throw Error('FOX_DEVICE_QA_ONLY');assertQaDirectory(root);for(const v of [binding.businessId,binding.locationId,binding.deviceId])identifier(v);
 const directory=path.join(root,'device-enrollment');if(!fs.existsSync(directory))fs.mkdirSync(directory);const check=()=>{assertQaDirectory(root);const s=fs.lstatSync(directory);if(!s.isDirectory()||s.isSymbolicLink()||path.dirname(fs.realpathSync.native(directory))!==fs.realpathSync.native(root))throw Error('FOX_DEVICE_PATH');};check();return keyBridge({directory,binding:Object.freeze({...binding}),assertActive:check},'SOFTWARE');
}
function keyBridge(context:{directory:string;binding:{businessId:string;locationId:string;deviceId:string};assertActive():void},kind:'TPM'|'SOFTWARE'){
 const bound=context.binding,protection=kind==='TPM'?'QA_CNG_TPM_UNATTESTED' as const:'QA_CNG_SOFTWARE' as const;
 const provider=kind==='TPM'?'Microsoft Platform Crypto Provider':'Microsoft Software Key Storage Provider';
 const keyName='FOX-QA-U5C-'+createHash('sha256').update(canonicalJson({directory:fs.realpathSync.native(context.directory),deviceId:bound.deviceId,provider})).digest('hex');
 const helper=path.resolve('tests/support/u5c-device-key.ps1'),shell=path.join(process.env.SystemRoot??'C:\\Windows','System32','WindowsPowerShell','v1.0','powershell.exe');
 if(!fs.statSync(helper).isFile())throw Error('FOX_DEVICE_NATIVE_HELPER_MISSING');
 const check=()=>context.assertActive();
 async function bridge(action:string,data:Buffer=Buffer.alloc(0),name=keyName):Promise<Record<string,unknown>> {
  check();const env={...process.env};for(const k of Object.keys(env))if(k.startsWith('FOX_'))delete env[k];
  const value=await new Promise<Record<string,unknown>>((resolve,reject)=>{
   const child=spawn(shell,['-NoProfile','-NonInteractive','-WindowStyle','Hidden','-ExecutionPolicy','Bypass','-File',helper],{env,windowsHide:true,stdio:['pipe','pipe','pipe']});let output='',bytes=0,finished=false;
   const finish=(error?:Error,result?:Record<string,unknown>)=>{if(finished)return;finished=true;clearTimeout(timer);if(error)reject(error);else resolve(result!);};
   const timer=setTimeout(()=>{child.kill();finish(Error('FOX_DEVICE_KEY_UNAVAILABLE:HELPER_TIMEOUT'));},15000);
   child.on('error',()=>finish(Error('FOX_DEVICE_KEY_UNAVAILABLE:HELPER_START')));child.stdout.on('data',(part:Buffer)=>{bytes+=part.length;if(bytes>16384){child.kill();finish(Error('FOX_DEVICE_KEY_UNAVAILABLE:HELPER_SIZE'));}else output+=part.toString('utf8');});child.stderr.resume();
   child.on('close',code=>{try{const parsed=JSON.parse(output) as Record<string,unknown>;if(code!==0||parsed.ok!==true)throw Error('FOX_DEVICE_KEY_UNAVAILABLE:'+String(parsed.code??'NATIVE_FAILURE'));finish(undefined,parsed);}catch(error){finish(error instanceof Error?error:Error('FOX_DEVICE_KEY_UNAVAILABLE:NATIVE_FORMAT'));}});
   child.stdin.on('error',()=>finish(Error('FOX_DEVICE_KEY_UNAVAILABLE:HELPER_INPUT')));child.stdin.end(JSON.stringify({action,data:data.toString('base64'),keyName:name,provider}));
  });check();return value;
 }
 function evidence(r:Record<string,unknown>):DeviceKeyEvidence&{publicKey:JsonWebKey}{licenseCheck(r.provider===provider&&r.privateExportRefused===true&&r.hardwareAttested===false,'KEY_POLICY');return{available:true,protection,hardwareAttested:false,privateExportRefused:true,publicKey:publicDeviceKey(r.publicKey)};}
 async function checkBinding(binding:LicenseBinding){licenseCheck(binding.tenantId===bound.businessId&&binding.locationId===bound.locationId&&binding.deviceId===bound.deviceId,'BINDING');const key=evidence(await bridge('OPEN')).publicKey;licenseCheck(deviceThumbprint(key)===binding.keyThumbprint,'BINDING');}
 return Object.freeze({
  protection,
  async probe():Promise<DeviceKeyEvidence>{const name='FOX-QA-U5C-'+createHash('sha256').update(keyName+randomUUID()).digest('hex');try{return evidence(await bridge('PROBE',Buffer.alloc(0),name));}catch(error){return{available:false,protection,hardwareAttested:false,code:error instanceof Error?error.message:'NATIVE_UNAVAILABLE'};}},
  async generate(){return evidence(await bridge('CREATE'));},
  async open(){return evidence(await bridge('OPEN'));},
  async signChallenge(value:DeviceChallenge){const c=decodeDeviceChallenge(value);await checkBinding({...c,enrollmentId:c.id,generation:Math.max(1,c.expectedGeneration)});return base64url((await bridge('SIGN_CHALLENGE',deviceProofBytes(c))).signature,64).toString('base64url');},
  async signCheckpoint(value:DeviceCheckpoint){await checkBinding(value.binding);return base64url((await bridge('SIGN_CHECKPOINT',checkpointBytes(value))).signature,64).toString('base64url');},
  async signProvisioning(value:ProvisioningProof){licenseCheck(value.tenantId===bound.businessId&&value.locationId===bound.locationId&&value.deviceId===bound.deviceId,'BINDING');return base64url((await bridge('SIGN_PROVISIONING',provisioningProofBytes(value))).signature,64).toString('base64url');},
  async signRecoveryProof(value:RecoveryDeviceProof){const bytes=recoveryDeviceProofBytes(value);await checkBinding({tenantId:value.tenantId,locationId:value.locationId,deviceId:value.deviceId,enrollmentId:value.operationId,generation:1,keyThumbprint:value.keyThumbprint});return base64url((await bridge('SIGN_RECOVERY_PROOF',bytes)).signature,64).toString('base64url');},
  async signRecoveryBackup(value:RecoveryHeader){const s=value.source;const bytes=recoveryHeaderBytes(value);licenseCheck(bytes.length<=8192,'RECOVERY_HEADER_SIZE');await checkBinding({tenantId:s.tenantId,locationId:s.locationId,deviceId:s.deviceId,enrollmentId:s.enrollmentId,generation:s.generation,keyThumbprint:s.keyThumbprint});return base64url((await bridge('SIGN_RECOVERY_BACKUP',bytes)).signature,64).toString('base64url');},
  signRegistrySealSync(value:RegistrySeal){check();licenseCheck(value.tenantId===bound.businessId&&value.locationId===bound.locationId&&value.deviceId===bound.deviceId,'BINDING');const env={...process.env};for(const k of Object.keys(env))if(k.startsWith('FOX_'))delete env[k];const r=spawnSync(shell,['-NoProfile','-NonInteractive','-WindowStyle','Hidden','-ExecutionPolicy','Bypass','-File',helper],{env,windowsHide:true,input:JSON.stringify({action:'SIGN_REGISTRY',data:registrySealBytes(value).toString('base64'),keyName,provider}),encoding:'utf8',timeout:15000,maxBuffer:16384});let parsed:Record<string,unknown>;try{parsed=JSON.parse(r.stdout);}catch{throw Error('FOX_DEVICE_KEY_UNAVAILABLE');}if(r.status!==0||parsed.ok!==true)throw Error('FOX_DEVICE_KEY_UNAVAILABLE');licenseCheck(deviceThumbprint(evidence(parsed).publicKey)===value.keyThumbprint,'BINDING');check();return base64url(parsed.signature,64).toString('base64url');},
  // Fixed computed QA key only. No identifier/path/delete capability crosses IPC.
  async destroyQaKey(){await bridge('DELETE_QA');},
 });
}
export type WindowsQaDeviceKey=ReturnType<typeof createWindowsQaDeviceKey>;
