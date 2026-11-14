import fs from 'node:fs';import os from 'node:os';import path from 'node:path';import {createHash,randomUUID} from 'node:crypto';
import Database from 'better-sqlite3';import {expect,it} from 'vitest';
import {createWindowsQaEnrollmentKey} from '../electron/security/windowsDeviceKey';
import {deviceThumbprint,parseCanonicalJson} from '../control-plane/src/license-format';
import {exportRecoveryContainer,generateOwnerRecoveryKey,openRecoveryContainer,type RecoveryHeader,type RecoverySource} from '../electron/security/recoveryContainer';
import {recoverySnapshotFixture} from './support/recoverySnapshot';
import {accepted,services,snapshot as snapshotRows,independentFinance} from './support/reliability';

it('actual Windows CNG signs a consistent SQLite snapshot; an independently pinned public key and owner key recover after A signing key destruction',async()=>{
 const root=fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(),'fox-qa-recovery-native-')));fs.writeFileSync(path.join(root,'.fox-qa.json'),JSON.stringify({version:1,directory:root}));
 const binding={businessId:randomUUID(),locationId:randomUUID(),deviceId:randomUUID()},policy={root,release:false,packaged:false,explicitQA:true},native=createWindowsQaEnrollmentKey(root,binding,{...policy,qaDirectory:root});
 let keyCreated=false;const owner=generateOwnerRecoveryKey();
 try{
  const material=await native.generate();keyCreated=true;
  const source:RecoverySource={tenantId:binding.businessId,locationId:binding.locationId,deviceId:binding.deviceId,profileId:randomUUID(),registryId:randomUUID(),enrollmentId:randomUUID(),generation:1,keyThumbprint:deviceThumbprint(material.publicKey),operationalSchema:10,registryVersion:3};
  const file=path.join(root,'live.sqlite'),snapshot=path.join(root,'snapshot.sqlite'),fixture=recoverySnapshotFixture(file),db=fixture.db;
  let saved:ReturnType<typeof snapshotRows>;let receipt:ReturnType<typeof fixture.s.receipts.document>;
  try{saved=snapshotRows(db);receipt=fixture.s.receipts.document(fixture.orderId);await db.backup(snapshot);
   const next=accepted(fixture.s.orders.addProduct({tableId:fixture.tableId,productId:'p'})).order!;accepted(fixture.s.checkout.completeOrder({orderId:next.id}));
   expect(independentFinance(db).revenue).toBe(200);
  }finally{db.close();}
  const history=[{id:randomUUID(),name:'Synthetic A',role:'OWNER' as const,createdAt:1}],prefix=Buffer.from('FOX_RECOVERY_BACKUP_QA_V1\0');
  const backup=await exportRecoveryContainer({policy,source,snapshot,history,ownerKey:owner,signHeader:async bytes=>{
   expect(bytes.subarray(0,prefix.length)).toEqual(prefix);const unsigned=parseCanonicalJson(bytes.subarray(prefix.length)) as Omit<RecoveryHeader,'signature'>;
   await expect(native.signRecoveryBackup({...unsigned,source:{...source,locationId:randomUUID()},signature:''})).rejects.toThrow('BINDING');
   return native.signRecoveryBackup({...unsigned,signature:''});
  }});
  await native.destroyQaKey();keyCreated=false;await expect(native.open()).rejects.toThrow('KEY_UNAVAILABLE');
  const opened=await openRecoveryContainer({policy,file:backup.file,ownerKey:owner,expectedSource:source,trustedPublicKey:material.publicKey});
  expect(createHash('sha256').update(fs.readFileSync(opened.snapshot)).digest('hex')).toBe(createHash('sha256').update(fs.readFileSync(snapshot)).digest('hex'));
  const recovered=new Database(opened.snapshot,{readonly:true});try{
   // Full row equality, not totals only. The known later 100-cent sale is absent.
   expect(snapshotRows(recovered)).toEqual(saved!);expect(independentFinance(recovered)).toMatchObject({revenue:100,cogs:50,gross:50});
   expect(services(recovered).receipts.document(fixture.orderId)).toEqual(receipt!);
   expect(recovered.prepare("SELECT quantity FROM inventory_balances WHERE product_id='p'").get()).toEqual({quantity:199});
   expect(recovered.pragma('integrity_check')).toEqual([{integrity_check:'ok'}]);expect(recovered.pragma('foreign_key_check')).toEqual([]);
  }finally{recovered.close();}
  expect(opened.history).toEqual(history);
 }finally{
  owner.fill(0);if(keyCreated)await native.destroyQaKey();
  const resolved=fs.realpathSync.native(root);if(path.dirname(resolved)!==fs.realpathSync.native(os.tmpdir())||!path.basename(resolved).startsWith('fox-qa-recovery-native-'))throw Error('QA cleanup');fs.rmSync(resolved,{recursive:true,force:true});
 }
},60000);
