import assert from 'node:assert/strict';import fs from 'node:fs';import path from 'node:path';import Database from 'better-sqlite3';
import {assertQaDirectory} from '../../electron/database/safety';import {validateStaffStore} from '../../electron/security/staffStore';
// Independent read-only acceptance of the actual native restore/restart result.
// Never query credential, salt, verifier or attempt rows.
const root=process.argv[2]!;assertQaDirectory(root);assert.ok(path.basename(root).startsWith('fox-qa-governance-primary-'));
const manifest=JSON.parse(fs.readFileSync(path.join(root,'fox-location-binding.json'),'utf8'));
assert.equal(manifest.format,5);assert.equal(manifest.profile,'dynamic-v10');
const {owner,waiter}=JSON.parse(fs.readFileSync(path.join(root,'governance-qa-ids.json'),'utf8'));
assert.ok(owner&&waiter);const file=path.join(root,'governance-v2','fox-staff-security.sqlite');
const db=new Database(file,{readonly:true,fileMustExist:true});try{
 validateStaffStore(db,manifest.identity,2);
 const row=db.prepare('SELECT id,role,active,permissions,revision,credential_version FROM staff WHERE id=?').get(waiter) as {id:string;role:string;active:number;permissions:string;revision:number;credential_version:number};
 assert.deepEqual({...row,permissions:JSON.parse(row.permissions)},{id:waiter,role:'MANAGER',active:0,permissions:['tables.read','orders.read'],revision:4,credential_version:2});
 const audit=db.prepare("SELECT actor_id,action,outcome FROM staff_admin_audit WHERE outcome='SUCCEEDED' ORDER BY rowid").all() as {actor_id:string;action:string;outcome:string}[];
 assert.equal(audit.length,4);assert.ok(audit.every(r=>r.actor_id===owner));assert.deepEqual(audit.map(r=>r.action),['CREATE','POLICY','CREDENTIAL_ROTATE','STATUS']);
 const output='outputs/universal-u4b3/implementation/native/restored-authority.json';fs.mkdirSync(path.dirname(output),{recursive:true});
 fs.writeFileSync(output,JSON.stringify({passed:true,readOnly:true,privateRegistryVersion:2,disabledPreserved:true,roleDowngradePreserved:true,cashPermissionRevoked:true,financialPermissionAbsent:true,credentialVersionPreserved:2,staffRevisionPreserved:4,successfulActorAudit:4,credentialsReadOrExported:false},null,2));
}finally{db.close();}
