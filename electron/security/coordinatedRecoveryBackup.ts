import fs from 'node:fs';import path from 'node:path';import {randomUUID} from 'node:crypto';import type Database from 'better-sqlite3';
import type {OperationalDatabaseBinding} from '../main/operationalContext';
import {assertQaDirectory} from '../database/safety';import {inspectDatabase} from '../database/health';
import {validateRegistry3,assertRegistryState,registryStateDigest,qaInitialOwnerPolicyForGrant,qaInitialOwnerPolicyV2,type RegistryAuthority} from './registry3';
import {validateRegistry4,assertRegistry4State,registry4StateDigest,type RecoveryRegistryAuthority} from './registry4';
import {recoveryOperationalSchema,verifyRecoveryGrant} from '../../control-plane/src/recovery-format';
import {exportConfirmedRecoveryContainer,type ConfirmedOwnerRecoveryKey} from './ownerRecoveryMaterial';
import type {RecoveryHistory,RecoveryHeader,RecoveryPolicy,RecoverySecurityState} from './recoveryContainer';
import {canonicalJson,licenseCheck,parseCanonicalJson} from '../../control-plane/src/license-format';
import {verifyInitialGrant} from '../../control-plane/src/provisioning-format';
import {LOCAL_BINDING_SETTING} from '../database/isolationPolicy';

interface SourceSnapshot {
 database:Database.Database;registry:Database.Database;binding:OperationalDatabaseBinding;
 authority:RegistryAuthority|RecoveryRegistryAuthority;policy:RecoveryPolicy;ownerKey:ConfirmedOwnerRecoveryKey;
 // Main supplies the already-admitted operator/product/context request guard.
 // A historical INITIAL_OWNER grant is provenance, not current backup permission.
 assertAuthority:()=>void;
}
/** Main-only DB-injected coordinator. No renderer path or recovery admission API. */
function isRecovery(a:SourceSnapshot['authority']):a is RecoveryRegistryAuthority{return a.grant.purpose==='RECOVER_LOCATION';}
export async function createCoordinatedRecoveryBackup(input:SourceSnapshot){
 const {policy,authority:a,registry:r,database:db,binding}=input;
 function current(){
  if(process.env.NODE_ENV!=='test'||policy.release||policy.packaged||!policy.explicitQA)throw Error('FOX_RECOVERY_QA_ONLY');
  assertQaDirectory(policy.root);if(typeof input.assertAuthority!=='function')throw Error('FOX_RECOVERY_AUTHORITY_REQUIRED');input.assertAuthority();
 }
 current();licenseCheck(!db.inTransaction&&!r.inTransaction,'RECOVERY_PENDING_TRANSACTION');const root=fs.realpathSync.native(policy.root);
 for(const file of [db.name,r.name,a.headFile]){const s=fs.lstatSync(file),real=fs.realpathSync.native(file),relative=path.relative(root,real);licenseCheck(s.isFile()&&!s.isSymbolicLink()&&s.nlink===1&&relative!==''&&!relative.startsWith('..')&&!path.isAbsolute(relative),'RECOVERY_PATH');}
 const expected={tenantId:binding.businessId,locationId:binding.locationId,deviceId:binding.deviceId,profileId:binding.databaseId},g=isRecovery(a)?verifyRecoveryGrant(a.grantDocument,a.trust,{...expected,securityEpoch:binding.databaseEpoch},Math.floor(Date.now()/1000),true):verifyInitialGrant(a.grantDocument,a.trust,expected,Math.floor(Date.now()/1000),true);
 licenseCheck(canonicalJson(g)===canonicalJson(a.grant),'RECOVERY_SOURCE');
 const operationalSchema=g.purpose==='RECOVER_LOCATION'?recoveryOperationalSchema(g):qaInitialOwnerPolicyForGrant(g).id===qaInitialOwnerPolicyV2().id?11:10;
 inspectDatabase(db,true,operationalSchema===11?'dynamic-v11':'dynamic-v10');
 const stamped=db.prepare('SELECT value FROM settings WHERE key=?').get(LOCAL_BINDING_SETTING) as {value:string}|undefined;
 licenseCheck(stamped&&stamped.value.length<=4096,'RECOVERY_BINDING');const embedded=JSON.parse(stamped.value) as {format?:unknown;identity?:unknown};
 licenseCheck(embedded.format===1&&canonicalJson(embedded.identity)===canonicalJson(binding),'RECOVERY_BINDING');
 function capture(){licenseCheck(!db.inTransaction&&!r.inTransaction,'RECOVERY_PENDING_TRANSACTION');return r.transaction(()=>{
  current();if(isRecovery(a)){validateRegistry4(r,binding,a);assertRegistry4State(r,a);}else{validateRegistry3(r,binding,a);assertRegistryState(r,a);}
  const origin=r.prepare('SELECT security_epoch FROM '+(isRecovery(a)?'recovery_origin':'provisioning_origin')+' WHERE singleton=1').get() as {security_epoch:number};
  const seal=r.prepare('SELECT MAX(sequence) sequence FROM security_state_seals').get() as {sequence:number};
  const state:RecoverySecurityState={epoch:origin.security_epoch,sequence:seal.sequence,digest:isRecovery(a)?registry4StateDigest(r):registryStateDigest(r)};
  const records=r.prepare('SELECT id,name,role,created_at AS createdAt FROM staff_principals ORDER BY id').all() as RecoveryHistory[];
  return{state,records};
 }).deferred();}
 const before=capture(),stable=()=>{const after=capture();licenseCheck(canonicalJson(after)===canonicalJson(before),'RECOVERY_SECURITY_CHANGED');};
 const snapshot=path.join(root,'coherent-snapshot-'+randomUUID()+'.sqlite');let owned=false;
 try{
  fs.closeSync(fs.openSync(snapshot,'wx',0o600));owned=true;
  const snapshotStartedAt=Date.now();await db.backup(snapshot);const snapshotCompletedAt=Date.now();stable();
  const backup=await exportConfirmedRecoveryContainer(input.ownerKey,{
   policy,snapshot,history:before.records,securityState:before.state,
   source:{tenantId:g.tenantId,locationId:g.locationId,profileId:g.profileId,registryId:g.registryId,deviceId:g.deviceId,enrollmentId:g.enrollmentId,generation:g.generation,keyThumbprint:g.keyThumbprint,operationalSchema,registryVersion:isRecovery(a)?4:3},
   assertAuthority:stable,
   async signHeader(bytes){stable();const prefix=Buffer.from('FOX_RECOVERY_BACKUP_QA_V1\0');licenseCheck(bytes.subarray(0,prefix.length).equals(prefix),'RECOVERY_HEADER');const h=parseCanonicalJson(bytes.subarray(prefix.length)) as Omit<RecoveryHeader,'signature'>;return a.key.signRecoveryBackup({...h,signature:''});},
  });
  return{...backup,snapshotStartedAt,snapshotCompletedAt,securityState:before.state};
 }finally{
  // Exact owned staging file only; never delete a source DB or non-empty WAL.
  if(owned){for(const suffix of ['-wal','-shm']){const file=snapshot+suffix;if(fs.existsSync(file)){const s=fs.lstatSync(file);licenseCheck(s.isFile()&&!s.isSymbolicLink()&&s.nlink===1&&(suffix!=='-wal'||s.size===0),'RECOVERY_STAGE_CLEANUP');fs.unlinkSync(file);}}if(fs.existsSync(snapshot))fs.unlinkSync(snapshot);}
 }
}
/** Compatibility entry point: existing Registry3 callers retain their contract. */
export const createCoordinatedRegistry3Backup=(input:SourceSnapshot&{authority:RegistryAuthority})=>createCoordinatedRecoveryBackup(input);
