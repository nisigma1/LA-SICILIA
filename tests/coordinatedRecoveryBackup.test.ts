import fs from 'node:fs';import os from 'node:os';import path from 'node:path';import {randomUUID} from 'node:crypto';import {expect,it} from 'vitest';
import {createWindowsQaEnrollmentKey} from '../electron/security/windowsDeviceKey';
import {createRegistry3,openRegistry3File,qaInitialOwnerPolicy,appendRegistrySeal,publishRegistryHead,type RegistryAuthority} from '../electron/security/registry3';
import {createEphemeralQaSigner} from '../control-plane/src/license-signer';import {signProvisioning,type InitialGrant} from '../control-plane/src/provisioning-format';import {deviceThumbprint} from '../control-plane/src/license-format';
import {enrollPin} from '../electron/security/staffCredential';
import {beginQaOwnerRecoverySetup,decodeOwnerRecoveryCopy} from '../electron/security/ownerRecoveryMaterial';
import {createCoordinatedRegistry3Backup} from '../electron/security/coordinatedRecoveryBackup';
import {openRecoveryContainer,readRecoveryHeader,type RecoveryHeader} from '../electron/security/recoveryContainer';
import {recoverySnapshotFixture} from './support/recoverySnapshot';import {snapshot,accepted,independentFinance,assertCashInvariants,assertInventoryInvariants,assertCheckoutInvariants} from './support/reliability';
import {LOCAL_BINDING_SETTING} from '../electron/database/isolationPolicy';import type Database from 'better-sqlite3';
import type {OperationalDatabaseBinding} from '../electron/main/operationalContext';

async function fixture(){
 const root=fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(),'fox-qa-coherent-backup-')));fs.writeFileSync(path.join(root,'.fox-qa.json'),JSON.stringify({version:1,directory:root}));
 const binding={businessId:randomUUID(),locationId:randomUUID(),deviceId:randomUUID(),databaseId:randomUUID(),databaseEpoch:1} as OperationalDatabaseBinding,policy={root,release:false,packaged:false,explicitQA:true},key=createWindowsQaEnrollmentKey(root,binding,{...policy,qaDirectory:root}),material=await key.generate(),signer=createEphemeralQaSigner({environment:'ISOLATED_QA',kid:'qa-coherent-backup'}),ownerPolicy=qaInitialOwnerPolicy(),now=Math.floor(Date.now()/1000);
 const grant:InitialGrant={version:1,environment:'ISOLATED_QA',issuer:'urn:fox:provisioning:qa',audience:'fox-pos-initial-owner',purpose:'INITIAL_OWNER',id:randomUUID(),operationId:randomUUID(),cloudActorId:randomUUID(),tenantId:binding.businessId,locationId:binding.locationId,deviceId:binding.deviceId,enrollmentId:randomUUID(),generation:1,keyThumbprint:deviceThumbprint(material.publicKey),membershipRevision:1,enrollmentRevision:1,entitlementRevision:1,entitlementId:randomUUID(),entitlementDigest:'a'.repeat(64),profileId:binding.databaseId,registryId:randomUUID(),localOwnerId:randomUUID(),policyId:ownerPolicy.id,policyDigest:ownerPolicy.digest,businessName:'Synthetic',locationName:'Synthetic',issuedAt:now,expiresAt:now+300,nonce:Buffer.alloc(32,8).toString('base64url')};
 const authority:RegistryAuthority={grant,grantDocument:await signProvisioning(grant,signer),trust:{environment:'ISOLATED_QA',keys:new Map([[signer.kid,signer.publicKey]])},publicKey:material.publicKey,key,headFile:path.join(root,'head.json')},credential=await enrollPin('58392617'),file=path.join(root,'registry.sqlite');createRegistry3(file,binding,authority,credential,'QA owner');
 const registry=openRegistry3File(file),f=recoverySnapshotFixture(path.join(root,'operational.sqlite'));
 // Synthetic infrastructure stamp. The coordinator is DB-injected main code,
 // not an HMAC/path-admission API; production callers must use their bound guard.
 f.db.prepare('INSERT INTO settings VALUES(?,?)').run(LOCAL_BINDING_SETTING,JSON.stringify({format:1,identity:binding,mac:'test-only-not-an-admission-proof'}));
 const setup=beginQaOwnerRecoverySetup(policy),ownerCopy=setup.takeOwnerCopy(),ownerKey=setup.confirmSavedCopy(ownerCopy);
 const input={database:f.db,registry,binding,authority,policy,ownerKey,assertAuthority(){}};
 return{root,binding,policy,key,authority,registry,f,setup,ownerCopy,input,async cleanup(){setup.close();registry.close();f.db.close();await key.destroyQaKey();const resolved=fs.realpathSync.native(root);if(path.dirname(resolved)!==fs.realpathSync.native(os.tmpdir())||!path.basename(resolved).startsWith('fox-qa-coherent-backup-'))throw Error('QA cleanup boundary');fs.rmSync(resolved,{recursive:true,force:true});}};
}
it('coordinates actual SQLite online backup with authenticated registry3 bookends and exports auth-free history in version2',async()=>{
 const f=await fixture();try{const expected=snapshot(f.f.db),backup=await createCoordinatedRegistry3Backup(f.input),h=readRecoveryHeader(backup.file).header;expect(h.version).toBe(2);expect(h.securityState).toEqual(backup.securityState);expect(h.securityState?.epoch).toBe(1);expect(backup.snapshotCompletedAt).toBeGreaterThanOrEqual(backup.snapshotStartedAt);
 const owner=decodeOwnerRecoveryCopy(f.ownerCopy);try{const opened=await openRecoveryContainer({policy:f.policy,file:backup.file,ownerKey:owner,expectedSource:h.source,trustedPublicKey:f.authority.publicKey});const {default:Database}=await import('better-sqlite3'),db=new Database(opened.snapshot,{readonly:true});try{expect(snapshot(db)).toEqual(expected);}finally{db.close();}expect(opened.history).toEqual([{id:f.authority.grant.localOwnerId,name:'QA owner',role:'OWNER',createdAt:expect.any(Number)}]);expect(JSON.stringify(opened.history)).not.toMatch(/scrypt|verifier|permissions|credential/);}finally{owner.fill(0);}
 expect(fs.readdirSync(f.root).some(p=>p.startsWith('coherent-snapshot-'))).toBe(false);
 }finally{await f.cleanup();}
},60000);
it('rejects a legitimately resealed staff change during the SQLite snapshot, rather than publishing inconsistent resources',async()=>{
 const f=await fixture();try{const db=new Proxy(f.f.db,{get(target,k){if(k==='backup')return async(file:string)=>{const result=await target.backup(file);f.registry.transaction(()=>{f.registry.prepare('UPDATE staff_principals SET name=?,revision=revision+1,updated_at=updated_at+1 WHERE id=?').run('Changed',f.authority.grant.localOwnerId);appendRegistrySeal(f.registry,f.authority);}).immediate();publishRegistryHead(f.registry,f.authority);return result;};const v=Reflect.get(target,k);return typeof v==='function'?v.bind(target):v;}}) as Database.Database;
 await expect(createCoordinatedRegistry3Backup({...f.input,database:db})).rejects.toThrow('RECOVERY_SECURITY_CHANGED');expect(fs.readdirSync(f.root).some(p=>p.endsWith('.foxrecovery')||p.startsWith('coherent-snapshot-'))).toBe(false);
 }finally{await f.cleanup();}
},60000);
it('keeps a concurrent complete CASH sale atomic while accepting a coherent registry snapshot',async()=>{
 const f=await fixture();try{const db=new Proxy(f.f.db,{get(target,k){if(k==='backup')return async(file:string)=>{const pending=target.backup(file);const order=accepted(f.f.s.orders.addProduct({tableId:f.f.tableId,productId:'p'})).order!;accepted(f.f.s.checkout.completeOrder({orderId:order.id}));return pending;};const v=Reflect.get(target,k);return typeof v==='function'?v.bind(target):v;}}) as Database.Database;
 const backup=await createCoordinatedRegistry3Backup({...f.input,database:db}),h=readRecoveryHeader(backup.file).header,owner=decodeOwnerRecoveryCopy(f.ownerCopy);
 try{const opened=await openRecoveryContainer({policy:f.policy,file:backup.file,ownerKey:owner,expectedSource:h.source,trustedPublicKey:f.authority.publicKey}),{default:Database}=await import('better-sqlite3'),db=new Database(opened.snapshot,{readonly:true});try{const closed=db.prepare("SELECT COUNT(*) n FROM orders WHERE status='CLOSED'").get() as {n:number};expect([1,2]).toContain(closed.n);expect((db.prepare('SELECT COUNT(*) n FROM order_payments').get() as {n:number}).n).toBe(closed.n);expect((db.prepare('SELECT COUNT(*) n FROM receipt_documents').get() as {n:number}).n).toBe(closed.n);expect(independentFinance(db)).toMatchObject({revenue:closed.n*100,cogs:closed.n*50});expect(db.prepare("SELECT quantity FROM inventory_balances WHERE product_id='p'").get()).toEqual({quantity:200-closed.n});assertCashInvariants(db);assertInventoryInvariants(db);assertCheckoutInvariants(db);expect(db.pragma('integrity_check')).toEqual([{integrity_check:'ok'}]);expect(db.pragma('foreign_key_check')).toEqual([]);}finally{db.close();}}finally{owner.fill(0);}
 }finally{await f.cleanup();}
},60000);
it('refuses wrong operational binding before making a backup',async()=>{
 const f=await fixture();try{f.f.db.prepare('UPDATE settings SET value=? WHERE key=?').run(JSON.stringify({format:1,identity:{...f.binding,locationId:randomUUID()}}),LOCAL_BINDING_SETTING);await expect(createCoordinatedRegistry3Backup(f.input)).rejects.toThrow('RECOVERY_BINDING');expect(fs.readdirSync(f.root).some(p=>p.endsWith('.foxrecovery'))).toBe(false);}finally{await f.cleanup();}
},60000);
it('refuses pending operational or registry transactions rather than exporting uncommitted history',async()=>{
 const f=await fixture();try{for(const d of [f.f.db,f.registry]){d.exec('BEGIN');try{await expect(createCoordinatedRegistry3Backup(f.input)).rejects.toThrow('RECOVERY_PENDING_TRANSACTION');}finally{d.exec('ROLLBACK');}}expect(fs.readdirSync(f.root).some(p=>p.endsWith('.foxrecovery')||p.startsWith('coherent-snapshot-'))).toBe(false);}finally{await f.cleanup();}
},60000);
it('rejects a resealed registry change after asynchronous CNG signing but before final publication',async()=>{
 const f=await fixture();try{const original=f.authority.key;f.authority.key={...original,async signRecoveryBackup(h:RecoveryHeader){const signature=await original.signRecoveryBackup(h);f.registry.transaction(()=>{f.registry.prepare('UPDATE staff_principals SET name=?,revision=revision+1,updated_at=updated_at+1 WHERE id=?').run('Changed after signing',f.authority.grant.localOwnerId);appendRegistrySeal(f.registry,f.authority);}).immediate();publishRegistryHead(f.registry,f.authority);return signature;}};
 await expect(createCoordinatedRegistry3Backup(f.input)).rejects.toThrow('RECOVERY_SECURITY_CHANGED');expect(fs.readdirSync(f.root).some(p=>p.endsWith('.foxrecovery')||p.endsWith('.publishing')||p.startsWith('coherent-snapshot-'))).toBe(false);
 }finally{await f.cleanup();}
},60000);
