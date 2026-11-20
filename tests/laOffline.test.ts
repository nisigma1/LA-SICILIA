import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import Database from 'better-sqlite3';
import {randomUUID} from 'node:crypto';
import {afterEach,expect,it} from 'vitest';
import {admitOfflineFiles,applyOwnerMenuUpdate,clearInterruptedOfflineRecovery,createOfflineRecoveryStage,offlineProfileExists,openOfflineContext,setupOfflineProfile,setupOpenOfflineProfile} from '../electron/main/laOfflineProfile';
import {createPortableOfflineBackup,recoverPortableOfflineProfile} from '../electron/database/laPortableRecovery';
import {createOfflineBackup,restoreOfflineBackup} from '../electron/database/laOfflineBackup';
import {openQaStaff} from '../electron/security/staffSession';
import {createConfigurationService} from '../electron/database/configuration';
import {createRepositories} from '../electron/database/repositories';
import {createOrderService} from '../electron/database/orders';
import {createCheckoutService} from '../electron/database/checkout';
import {createFinanceService} from '../electron/database/finance';
import {IPC} from '../src/types/api';
import {createReceiptRepository} from '../electron/receipts/repository';
import {LA_SICILIA_CATEGORY_IDS} from '../electron/main/laSicilia';
import {accepted,independentFinance,assertCashInvariants,assertInventoryInvariants} from './support/reliability';

const roots:string[]=[];
const protector={protect(value:Buffer){return Buffer.from(value);},unprotect(value:Buffer){return Buffer.from(value);}};
const identity={name:'Pronari sintetik',pin:'58392617',confirmPin:'58392617'};
const root=()=>{const dir=fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(),'fox-qa-la-offline-')));roots.push(dir);return dir;};
afterEach(()=>{for(const dir of roots.splice(0)){
 const resolved=fs.realpathSync.native(dir);
 if(path.dirname(resolved)!==fs.realpathSync.native(os.tmpdir())||!path.basename(resolved).startsWith('fox-qa-la-offline-'))throw Error('QA cleanup');
 fs.rmSync(resolved,{recursive:true,force:true});
}});
const version='0.7.2-rc.4';
const open=(directory:string)=>openOfflineContext(admitOfflineFiles(directory,protector));

it('applies the confirmed drinks update once to an existing LA SICILIA profile',async()=>{
 const directory=root();
 await setupOfflineProfile(directory,protector,identity);
 const context=open(directory);
 try{
  const db=context.database,repositories=createRepositories(db);
  const configuration=createConfigurationService(db,repositories,true);
  const water=accepted(configuration.createProduct({requestId:randomUUID(),name:'Ujë natyral',categoryId:LA_SICILIA_CATEGORY_IDS.beverages}));
  accepted(configuration.updateProduct({...water,sellingPriceCents:100,trackInventory:true,active:true}));
  accepted(configuration.addSupply({requestId:randomUUID(),productId:water.id,quantity:12}));
  applyOwnerMenuUpdate(context);
  const products=repositories.listProducts();
  expect(products.find(p=>p.id===water.id)).toMatchObject({sellingPriceCents:150,stockQuantity:12,trackInventory:true,active:true});
  expect(products.map(p=>[p.name,p.sellingPriceCents])).toEqual(expect.arrayContaining([
   ['Espresso dopio',200],['Çaj',100],['Çokollatë e nxehtë',200],['Birra Peja',150],
  ]));
  accepted(configuration.updateProduct({...products.find(p=>p.id===water.id)!,sellingPriceCents:175}));
  applyOwnerMenuUpdate(context);
  expect(repositories.listProducts()).toHaveLength(5);
  expect(repositories.listProducts().find(p=>p.id===water.id)?.sellingPriceCents).toBe(175);
 }finally{context.close();}
});

it('records stock counts without booking a loss and rejects an out-of-date count',()=>{
 const directory=root();
 setupOpenOfflineProfile(directory,protector);
 const context=open(directory);
 try{
  const db=context.database,repositories=createRepositories(db);
  const configuration=createConfigurationService(db,repositories,true);
  const product=repositories.listProducts()[0]!;
  const count={...product,trackInventory:true,stockCount:{expected:null,quantity:12.3}};
  expect(createConfigurationService(db,repositories).updateProduct(count)).toMatchObject({ok:false});
  expect(accepted(configuration.updateProduct(count)).stockQuantity).toBe(12.3);
  expect(configuration.updateProduct({...count,name:'Ndryshim i vjetruar'})).toMatchObject({ok:false,errors:{stockCount:expect.any(String)}});
  expect(accepted(configuration.updateProduct({...count,stockCount:{expected:12.3,quantity:0}})).stockQuantity).toBe(0);
  expect(db.prepare('SELECT quantity_delta FROM inventory_movements WHERE product_id=? ORDER BY rowid').pluck().all(product.id)).toEqual([12.3,-12.3]);
  expect(db.prepare('SELECT count(*) FROM stock_losses').pluck().get()).toBe(0);
  expect(db.prepare('SELECT count(*) FROM cash_events').pluck().get()).toBe(0);
  expect(repositories.listProducts().find(p=>p.id===product.id)?.name).toBe(product.name);
 }finally{context.close();}
});

it('uses the supply panel to start tracking, add stock and set an idempotent total',()=>{
 const directory=root();
 setupOpenOfflineProfile(directory,protector);
 const context=open(directory);
 try{
  const db=context.database,repositories=createRepositories(db);
  const configuration=createConfigurationService(db,repositories,true);
  const product=repositories.listProducts()[0]!;
  const add={requestId:randomUUID(),productId:product.id,quantity:8,enableTracking:true as const};
  expect(createConfigurationService(db,repositories).addSupply(add)).toMatchObject({ok:false});
  expect(accepted(configuration.addSupply(add))).toMatchObject({trackInventory:true,stockQuantity:8});
  expect(accepted(configuration.addSupply(add)).stockQuantity).toBe(8);
  const count={requestId:randomUUID(),productId:product.id,quantity:0,expectedStock:8};
  expect(configuration.addSupply({...count,drawerPaymentCents:100})).toMatchObject({ok:false});
  expect(accepted(configuration.addSupply(count)).stockQuantity).toBe(0);
  expect(accepted(configuration.addSupply(count)).stockQuantity).toBe(0);
  expect(configuration.addSupply({...count,requestId:randomUUID(),quantity:5})).toMatchObject({ok:false});
  expect(configuration.addSupply({...count,expectedStock:0,quantity:5})).toMatchObject({ok:false});
  expect(db.prepare('SELECT type,quantity_delta AS delta FROM inventory_movements WHERE product_id=? ORDER BY rowid').all(product.id)).toEqual([
   {type:'SUPPLY',delta:8},{type:'MANUAL_ADJUSTMENT',delta:-8},
  ]);
  expect(db.prepare('SELECT count(*) FROM cash_events').pluck().get()).toBe(0);
 }finally{context.close();}
});

it('boots offline with OWNER, creates CASH and receipts, and safely restores only the same profile',async()=>{
 const directory=root(),exports=root(),other=root();
 expect(offlineProfileExists(directory)).toBe(false);
 await expect(setupOfflineProfile(directory,protector,{...identity,confirmPin:'000000'})).rejects.toThrow();
 await setupOfflineProfile(directory,protector,identity);
 await expect(setupOfflineProfile(directory,protector,identity)).rejects.toThrow('ALREADY_SETUP');
 await setupOfflineProfile(other,protector,identity);
 let context=open(directory);
 let tick=0;
 const staff=openQaStaff(context,{wall:()=>Date.now()+tick,monotonic:()=>tick});
 try{
  const owner=staff.list()[0]!;
  expect(()=>staff.authorization.admit('fox:orders:complete',[])).toThrow('DENIED');
  expect((await staff.login({staffId:owner.id,pin:'63582714'})).ok).toBe(false);
  tick+=2200;
  expect((await staff.login({staffId:owner.id,pin:identity.pin})).ok).toBe(true);
  const db=context.database,configuration=createConfigurationService(db,createRepositories(db),true);
  const created=accepted(configuration.createProduct({requestId:randomUUID(),name:'Pizza sintetike',categoryId:LA_SICILIA_CATEGORY_IDS.pizza}));
  const productId=created.id;
  accepted(configuration.updateProduct({id:productId,name:created.name,categoryId:created.categoryId,sellingPriceCents:650,purchaseCostCents:150,trackInventory:true,active:true,lowStockThreshold:null}));
  accepted(configuration.addSupply({requestId:randomUUID(),productId,quantity:10}));
  const orders=createOrderService(db,createRepositories(db)),checkout=createCheckoutService(db,orders,{internalOnly:true});
  const table=(db.prepare("SELECT id FROM cafe_tables WHERE display_label='B1'").get() as {id:string}).id;
  const sell=()=>{
   const order=accepted(orders.addProduct({tableId:table,productId})).order!;
   const input={orderId:order.id,expectedRevision:order.revision};
   const result=accepted(checkout.completeOrder(input));
   expect(checkout.completeOrder(input)).toMatchObject({ok:false,code:'ALREADY_COMPLETED'});
   expect(createReceiptRepository(db,{internalOnly:true}).state(order.id)).toMatchObject({hasDocument:true,jobs:[]});
   return result;
  };
  sell();
  const filename=path.join(exports,'valid.lasiciliabackup');
  await createOfflineBackup(context,filename,()=>staff.authorization.admit('fox:data:backup',[]).assertCurrent());
  const archive=fs.readFileSync(filename);
  expect(archive.includes(Buffer.from('SQLite format 3'))).toBe(false);
  const foreign=open(other);try{await expect(restoreOfflineBackup(foreign,filename,version,()=>{},()=>{})).rejects.toThrow();}finally{foreign.close();}
  const corrupted=path.join(exports,'tampered.lasiciliabackup');
  archive[archive.length-1]=archive[archive.length-1]!^1;fs.writeFileSync(corrupted,archive);
  await expect(restoreOfflineBackup(context,corrupted,version,()=>{},()=>{})).rejects.toThrow();
  sell();
  expect(independentFinance(db)).toMatchObject({revenue:1300,cogs:300});
  const before=staff.authorization.admit('fox:data:restore',[]);
  await expect(restoreOfflineBackup(context,filename,version,()=>context.retire(),()=>before.assertCurrent(),stage=>{if(stage==='ORIGINAL_RENAMED')throw Error('QA_INTERRUPTED');})).rejects.toThrow('QA_INTERRUPTED');
  staff.close();context.close();
  context=open(directory);
  expect(independentFinance(context.database)).toMatchObject({revenue:1300,cogs:300});
  tick+=2200;
  const resumed=openQaStaff(context,{wall:()=>Date.now()+tick,monotonic:()=>tick});
  try{
   expect((await resumed.login({staffId:owner.id,pin:identity.pin})).ok).toBe(true);
   const grant=resumed.authorization.admit('fox:data:restore',[]);
   const safety=await restoreOfflineBackup(context,filename,version,()=>context.retire(),()=>grant.assertCurrent());
   expect(path.extname(safety)).toBe('.lasiciliabackup');
  }finally{resumed.close();}
  context.close();context=open(directory);
  expect(independentFinance(context.database)).toMatchObject({revenue:650,cogs:150});
  expect(context.database.pragma('integrity_check')).toEqual([{integrity_check:'ok'}]);
  expect(context.database.pragma('foreign_key_check')).toEqual([]);
  assertCashInvariants(context.database);assertInventoryInvariants(context.database);
 }finally{staff.close();context.close();}
},90000);

it('fails closed for foreign operational files and non-empty bootstrap roots',async()=>{
 const first=root(),second=root(),unsafe=root();
 fs.writeFileSync(path.join(unsafe,'fox.sqlite'),'foreign sentinel');
 expect(()=>offlineProfileExists(unsafe)).toThrow('EXISTING_DATA');
 await setupOfflineProfile(first,protector,identity);
 await setupOfflineProfile(second,protector,identity);
 const a=admitOfflineFiles(first,protector),b=admitOfflineFiles(second,protector);
 a.key.fill(0);b.key.fill(0);
 fs.copyFileSync(a.database,b.database);
 expect(()=>admitOfflineFiles(second,protector)).toThrow('BINDING');
},30000);

it('recovers both stores to a different protected profile and retires inherited staff sessions',async()=>{
 const original=root(),destination=root(),out=root(),kits=root(),rejected=root(),openDestination=root();
 const protectFor=(byte:number)=>({
  protect(key:Buffer){return Buffer.concat([Buffer.from([byte]),key]);},
  unprotect(box:Buffer){if(box[0]!==byte)throw Error('QA_WRONG_DEVICE');return Buffer.from(box.subarray(1));}
 });
 const sourceProtector=protectFor(1),targetProtector=protectFor(2);
 await setupOfflineProfile(original,sourceProtector,identity);
 const first=openOfflineContext(admitOfflineFiles(original,sourceProtector)),oldBinding=first.binding!,db=first.database;
 let tick=0;
 const staff=openQaStaff(first,{wall:()=>Date.now()+tick,monotonic:()=>tick}),owner=staff.list()[0]!,otherId=randomUUID();
 const archive=path.join(out,'portable.lasiciliarecovery'),key=path.join(kits,'portable.lasiciliakey');
 let receipt:unknown,receiptHash:string,staffAudit:unknown;
 try{
  expect((await staff.login({staffId:owner.id,pin:identity.pin})).ok).toBe(true);
  tick+=2500;
  await staff.governance.change({action:'CREATE',requestId:randomUUID(),targetId:otherId,expectedRevision:0,currentPin:identity.pin,name:'Kamarieri QA',role:'WAITER',permissions:['tables.read','backup.export'],pin:'63582714'});
  expect(staff.list().map(x=>x.id)).toContain(otherId);
  const configuration=createConfigurationService(db,createRepositories(db),true);
  const created=accepted(configuration.createProduct({requestId:randomUUID(),name:'Pasta sintetike',categoryId:LA_SICILIA_CATEGORY_IDS.pasta}));
  accepted(configuration.updateProduct({id:created.id,name:created.name,categoryId:created.categoryId,sellingPriceCents:925,purchaseCostCents:175,trackInventory:true,active:true,lowStockThreshold:null}));
  accepted(configuration.addSupply({requestId:randomUUID(),productId:created.id,quantity:8}));
  const orders=createOrderService(db,createRepositories(db)),checkout=createCheckoutService(db,orders,{internalOnly:true});
  const table=(db.prepare("SELECT id FROM cafe_tables WHERE display_label='B1'").get() as {id:string}).id;
  const order=accepted(orders.addProduct({tableId:table,productId:created.id})).order!;
  accepted(checkout.completeOrder({orderId:order.id,expectedRevision:order.revision}));
  receipt=db.prepare('SELECT sale_id,payload_hash,payload_json FROM receipt_documents').get();
  receiptHash=(receipt as {payload_hash:string}).payload_hash;
  staffAudit=staff.governance.audit();
  const grant=staff.authorization.admit('fox:data:backup-portable',[]);
  await expect(createPortableOfflineBackup(first,archive,path.join(out,'same.lasiciliakey'),()=>grant.assertCurrent())).rejects.toThrow('DESTINATION');
  await createPortableOfflineBackup(first,archive,key,()=>grant.assertCurrent());
  expect(fs.readFileSync(archive).includes(Buffer.from(receiptHash))).toBe(false);
  expect(fs.readFileSync(archive).includes(fs.readFileSync(key).subarray(-32))).toBe(false);
  staff.logout();tick+=2500;
  expect((await staff.login({staffId:otherId,pin:'63582714'})).ok).toBe(true);
  expect(()=>staff.authorization.admit('fox:data:backup-portable',[])).toThrow('DENIED');
 }finally{staff.close();first.close();}

 const wrongKey=path.join(kits,'wrong.lasiciliakey'),badArchive=path.join(out,'corrupted.lasiciliarecovery');
 const changedKey=fs.readFileSync(key),changedArchive=fs.readFileSync(archive);
 changedKey[changedKey.length-1]=changedKey[changedKey.length-1]!^1;
 changedArchive[changedArchive.length-1]=changedArchive[changedArchive.length-1]!^1;
 fs.writeFileSync(wrongKey,changedKey);fs.writeFileSync(badArchive,changedArchive);
 for(const [file,kit,pin] of [[archive,wrongKey,identity.pin],[badArchive,key,identity.pin],[archive,key,'63582714']] as const){
  await expect(recoverPortableOfflineProfile(rejected,targetProtector,file,kit,pin)).rejects.toThrow();
  expect(offlineProfileExists(rejected)).toBe(false);
  expect(fs.readdirSync(rejected)).toEqual([]);
 }
 for(const interrupted of ['ARCHIVE_AUTHENTICATED','OPERATIONAL_REBOUND','BEFORE_PUBLICATION']){
  await expect(recoverPortableOfflineProfile(destination,targetProtector,archive,key,identity.pin,point=>{if(point===interrupted)throw Error('QA_INTERRUPTED');})).rejects.toThrow('QA_INTERRUPTED');
  expect(offlineProfileExists(destination)).toBe(false);
  expect(fs.readdirSync(destination)).toEqual([]);
 }
 await recoverPortableOfflineProfile(destination,targetProtector,archive,key,identity.pin);
 await expect(recoverPortableOfflineProfile(destination,targetProtector,archive,key,identity.pin)).rejects.toThrow('ALREADY_SETUP');
 expect(()=>admitOfflineFiles(destination,sourceProtector)).toThrow('QA_WRONG_DEVICE');
 // Existing pre-open-access archives must also restore through the current kit-only route.
 await recoverPortableOfflineProfile(openDestination,targetProtector,archive,key,null);
 const openRestored=openOfflineContext(admitOfflineFiles(openDestination,targetProtector)),localDevice=openQaStaff(openRestored,{localOpenAccess:true});
 try{
  expect(localDevice.list()).toEqual([]);
  expect(localDevice.authorization.admit('fox:finance:report',[]).operatorId).toBeNull();
  expect(openRestored.database.prepare('SELECT sale_id,payload_hash,payload_json FROM receipt_documents').get()).toEqual(receipt);
 }finally{localDevice.close();openRestored.close();}
 const restored=openOfflineContext(admitOfflineFiles(destination,targetProtector)),recoveredStaff=openQaStaff(restored);
 try{
  expect(restored.binding).toMatchObject({businessId:oldBinding.businessId,locationId:oldBinding.locationId,databaseId:oldBinding.databaseId,databaseEpoch:oldBinding.databaseEpoch+1});
  expect(restored.binding!.deviceId).not.toBe(oldBinding.deviceId);
  expect(recoveredStaff.list()).toEqual([owner]);
  expect((await recoveredStaff.login({staffId:owner.id,pin:identity.pin})).ok).toBe(true);
  expect(recoveredStaff.governance.audit()).toEqual(staffAudit);
  expect(restored.database.prepare('SELECT sale_id,payload_hash,payload_json FROM receipt_documents').get()).toEqual(receipt);
  expect(independentFinance(restored.database)).toMatchObject({revenue:925,cogs:175});
  expect(restored.database.pragma('integrity_check')).toEqual([{integrity_check:'ok'}]);
  expect(restored.database.pragma('foreign_key_check')).toEqual([]);
  assertCashInvariants(restored.database);assertInventoryInvariants(restored.database);
 }finally{recoveredStaff.close();restored.close();}
},90000);
it('cleans only marked recovery staging and reserved regular snapshot files on startup',async()=>{
 const directory=root(),interrupted=createOfflineRecoveryStage(directory);
 fs.writeFileSync(path.join(interrupted,'archive.bin'),'staged plaintext');
 const unknown=path.join(directory,'pending-'+randomUUID());fs.mkdirSync(unknown);
 fs.writeFileSync(path.join(unknown,'keep.txt'),'unowned');
 clearInterruptedOfflineRecovery(directory);
 expect(fs.existsSync(interrupted)).toBe(false);
 expect(fs.readFileSync(path.join(unknown,'keep.txt'),'utf8')).toBe('unowned');
 await setupOfflineProfile(directory,protector,identity);
 const profile=admitOfflineFiles(directory,protector);profile.key.fill(0);
 const snapshot=path.join(profile.directory,'portable-op-'+randomUUID()+'.sqlite');
 fs.writeFileSync(snapshot,'owned snapshot');
 clearInterruptedOfflineRecovery(directory);
 expect(fs.existsSync(snapshot)).toBe(false);
 expect(fs.existsSync(profile.database)).toBe(true);
});
it('uses a non-login device authority for local operations and backup audit',async()=>{
 const directory=root();
 setupOpenOfflineProfile(directory,protector);
 const files=admitOfflineFiles(directory,protector),context=openOfflineContext(files);
 const store=new Database(files.staff,{fileMustExist:true});
 // Previous builds wrote an inactive placeholder OWNER under the location ID.
 const caps=['printer.manage','receipt.copy','receipt.retry','receipt.queue'];
 const {PERMISSIONS}=await import('../electron/main/permissions');
 store.prepare("INSERT INTO staff VALUES (?,'LA SICILIA','OWNER',0,?,'{}',1,1,1,1)")
  .run(files.binding.locationId,JSON.stringify(PERMISSIONS.filter(value=>!caps.includes(value))));
 const staff=openQaStaff(context,{localOpenAccess:true});
 try{
  expect(staff.status()).toMatchObject({state:'UNAUTHENTICATED',staff:null});
  expect(staff.list()).toEqual([]);
  await expect(staff.login({staffId:files.binding.deviceId,pin:identity.pin})).rejects.toThrow('DENIED');
  expect(()=>staff.authorization.admit('fox:staff:change',[])).toThrow('DENIED');
  expect(()=>staff.authorization.admit('fox:receipts:printers',[])).toThrow('DENIED');
  expect(staff.authorization.admit('fox:data:backup-portable',[]).operatorId).toBeNull();
  expect(staff.authorization.execute!('fox:data:backup-portable',[],()=>({ok:true}))).toEqual({ok:true});
  expect(store.prepare('SELECT id,role,active,credential FROM staff ORDER BY id').all()).toEqual(
   [files.binding.deviceId,files.binding.locationId].sort().map(id=>({id,role:'LOCAL_DEVICE',active:0,credential:'{}'})));
  expect(store.prepare('SELECT DISTINCT actor_id,actor_name FROM security_external_audit').all()).toEqual([{actor_id:files.binding.deviceId,actor_name:'Pajisja lokale LA SICILIA'}]);
  const args=[{requestId:randomUUID(),name:'Test local device',categoryId:LA_SICILIA_CATEGORY_IDS.pizza}];
  const config=createConfigurationService(context.database,createRepositories(context.database),true);
  staff.authorization.admit('fox:products:create',args).assertCurrent();
  accepted(staff.authorization.execute!('fox:products:create',args,()=>config.createProduct(args[0])));
  expect(context.database.prepare('SELECT actor_id,actor_name FROM operation_attributions').get())
   .toEqual({actor_id:files.binding.deviceId,actor_name:'Pajisja lokale LA SICILIA'});
 }finally{staff.close();store.close();context.close();}
});

it('reports sales by the shift that accepted payment, including historical and bounded views',async()=>{
 const directory=root();
 setupOpenOfflineProfile(directory,protector);
 const context=open(directory);
 const db=context.database,repository=createRepositories(db),orders=createOrderService(db,repository);
 const checkout=createCheckoutService(db,orders,{internalOnly:true});
 const tableId=repository.listTables()[0]!.id;
 const product=repository.listProducts().find(p=>p.name==='Margherita')!;
 const unitPrice=product.sellingPriceCents!;
 const add=()=>accepted(orders.addProduct({tableId,productId:product.id})).order!;
 const payment=(order:ReturnType<typeof add>)=>({orderId:order.id,expectedRevision:order.revision});
 const old=add();
 accepted(checkout.completeOrder(payment(old)));
 const staff=openQaStaff(context,{laShiftAccess:true});
 try{
  await staff.enrollShifts({morning:'4093',afternoon:'8615'});
  const [morning,afternoon]=staff.list();
  const signIn=async(id:string,pin:string)=>{
   await new Promise(resolve=>setTimeout(resolve,1100));
   expect(await staff.login({staffId:id,pin})).toEqual({ok:true});
  };
  const settle=(order:ReturnType<typeof add>)=>{
   const input=payment(order);
   staff.authorization.admit(IPC.completeOrder,[input]).assertCurrent();
   return staff.authorization.execute!(IPC.completeOrder,[input],()=>checkout.completeOrder(input));
  };
  await signIn(morning!.id,'4093');
  accepted(settle(add()));
  const handedOff=add();
  staff.logout();
  await signIn(afternoon!.id,'8615');
  accepted(settle(handedOff));
  expect(settle(handedOff)).toMatchObject({ok:false,code:'ALREADY_COMPLETED'});
  for(let i=0;i<51;i++)accepted(settle(add()));

  const finance=createFinanceService(db,undefined,context.binding!.locationId);
  const all=finance.report({period:'ALL'});
  expect(all.sales.summary).toMatchObject({salesCents:54*unitPrice,completedOrders:54});
  expect(all.shiftSales).toEqual({
   totals:{morning:{salesCents:unitPrice,completedOrders:1},afternoon:{salesCents:52*unitPrice,completedOrders:52}},
   unassigned:{salesCents:unitPrice,completedOrders:1},
  });
  expect(finance.report({period:'ALL',shift:'morning'}).shiftSales!.selected!.sales.recentSales).toHaveLength(1);
  const afternoonReport=finance.report({period:'TODAY',shift:'afternoon'}).shiftSales!.selected!.sales;
  expect(afternoonReport.summary.completedOrders).toBe(52);
  expect(afternoonReport.recentSales).toHaveLength(50);
  expect(afternoonReport.cashCents).toBe(52*unitPrice);
  expect(finance.report({period:'CUSTOM',startDate:'2000-06-01',endDate:'2000-06-02'}).shiftSales!.totals.afternoon.completedOrders).toBe(0);
  expect(()=>finance.report({period:'ALL',shift:'invalid'})).toThrow();
  expect(()=>createFinanceService(db).report({period:'ALL',shift:'morning'})).toThrow();
 } finally {staff.close();context.close();}
},30000);
