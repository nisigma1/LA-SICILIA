import {afterEach,expect,it,vi} from 'vitest';
import fs from 'node:fs';import os from 'node:os';import path from 'node:path';import {randomUUID} from 'node:crypto';
import {initializeSyntheticLocation,openOperationalContext,type LocalOperationalContext} from '../electron/main/localOperationalContext';
import {createFloorConfiguration} from '../electron/database/floorConfiguration';
import {services,accepted,snapshot,independentFinance,injected,assertDatabaseIntegrity,assertInventoryInvariants,assertCashInvariants,assertCheckoutInvariants} from './support/reliability';
import {createBackup} from '../electron/database/backups';import {replaceDatabase} from '../electron/database/restore';
import {receiptHash} from '../electron/receipts/repository';
import {renderReceipt} from '../electron/receipts/render';
const roots:string[]=[],contexts:LocalOperationalContext[]=[];
function root(){const r=fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(),'fox-u3b-ops-')));roots.push(r);return r;}
export function café(name='A',profile:'dynamic-v7'|'dynamic-v8'='dynamic-v8'){
 const directory=root();initializeSyntheticLocation(directory,{businessId:randomUUID(),locationId:randomUUID(),databaseId:randomUUID(),deviceId:randomUUID(),databaseEpoch:1},undefined,profile);
 function connect(){const ctx=openOperationalContext(directory,'0.7.2-rc.4');contexts.push(ctx);return {ctx,db:ctx.database,f:createFloorConfiguration(ctx),s:services(ctx.database)};}
 const c=connect();c.db.prepare("INSERT INTO settings VALUES ('business_name',?)").run('Synthetic initial '+name);accepted(c.s.configuration.updateBusinessName({businessName:'Synthetic Café '+name}));
 const areaId=randomUUID();c.f.apply('area.create',{requestId:randomUUID(),id:areaId,name:'Brenda '+name});
 const tableId=randomUUID();c.f.apply('position.create',{requestId:randomUUID(),id:tableId,areaId,displayLabel:'T1',capacity:4});
 c.db.prepare("INSERT INTO categories VALUES ('PIJE',?,0)").run('Synthetic '+name);
 c.db.prepare("INSERT INTO products(id,name,category_id,selling_price_cents,purchase_cost_cents,track_inventory,active,created_at,updated_at) VALUES ('p',?,'PIJE',150,60,1,1,'now','now'),('q',?,'PIJE',100,50,0,1,'now','now')").run('Drink '+name,'Other '+name);
 c.db.exec("INSERT INTO inventory_balances VALUES ('p',0,'now'),('q',NULL,'now')");accepted(c.s.configuration.addSupply({requestId:randomUUID(),productId:'p',quantity:20}));
 return {directory,areaId,tableId,...c,connect};
}
afterEach(()=>{vi.restoreAllMocks();for(const c of contexts.splice(0))c.close();for(const r of roots.splice(0)){if(path.dirname(r)!==fs.realpathSync.native(os.tmpdir())||!path.basename(r).startsWith('fox-u3b-'))throw Error('Unsafe cleanup');fs.rmSync(r,{recursive:true,force:true});}});
const rev=(c:ReturnType<typeof café>,id=c.tableId)=>(c.db.prepare('SELECT revision FROM cafe_tables WHERE id=?').get(id) as {revision:number}).revision;
it.each(['dynamic-v7','dynamic-v8'] as const)('real %s checkout creates immutable version2 receipt and exact shared finance/stock/cash',profile=>{
 const c=café('A',profile),order=accepted(c.s.orders.addProduct({tableId:c.tableId,productId:'p'})).order!;
 const done=accepted(c.s.checkout.completeOrder({orderId:order.id,expectedRevision:order.revision}));expect(done.totalCents).toBe(150);
 const doc=c.s.receipts.document(order.id);expect(doc.payload).toMatchObject({schemaVersion:2,tableCode:c.tableId,tableDisplayCode:'T1'});expect(receiptHash(doc.json)).toBe(doc.hash);
 expect(independentFinance(c.db)).toMatchObject({revenue:150,cogs:60,gross:90});expect(c.s.finance.cashPreview({openingCents:0}).cashSalesCents).toBe(150);assertDatabaseIntegrity(c.db);assertInventoryInvariants(c.db);assertCashInvariants(c.db);assertCheckoutInvariants(c.db);
});
it('foreign, malformed and archived IDs never redirect operations to another café',()=>{
 const a=café(),b=café('B'),beforeB=snapshot(b.db),beforeA=snapshot(a.db);
 for(const id of ['M1','../escape',randomUUID(),b.tableId]){expect(()=>a.s.orders.getForTable(id)).toThrow();expect(()=>a.f.apply('position.update',{requestId:randomUUID(),id,expectedRevision:1,displayLabel:'Attack'})).toThrow();}
 expect(snapshot(a.db)).toEqual(beforeA);expect(snapshot(b.db)).toEqual(beforeB);
 const order=accepted(b.s.orders.addProduct({tableId:b.tableId,productId:'p'})).order!;expect(a.s.checkout.completeOrder({orderId:order.id})).toMatchObject({ok:false,code:'ORDER_NOT_OPEN'});expect(()=>a.s.receipts.document(order.id)).toThrow();
});
it.each([/INSERT INTO inventory_movements/,/INSERT INTO receipt_documents/])('real checkout rolls back all effects after injected failure at %s',pattern=>{
 const c=café(),order=accepted(c.s.orders.addProduct({tableId:c.tableId,productId:'p'})).order!,before=snapshot(c.db),bad=services(injected(c.db,pattern,'before'));
 expect(bad.checkout.completeOrder({orderId:order.id})).toMatchObject({ok:false,code:'CHECKOUT_FAILED'});expect(snapshot(c.db)).toEqual(before);
 accepted(c.s.checkout.completeOrder({orderId:order.id}));const committed=snapshot(c.db);for(let i=0;i<5;i++)expect(c.s.checkout.completeOrder({orderId:order.id})).toMatchObject({ok:false,code:'ALREADY_COMPLETED'});expect(snapshot(c.db)).toEqual(committed);assertCashInvariants(c.db);assertInventoryInvariants(c.db);
});
it('reservations survive restart, enforce capacity and resolve idempotently on a dynamic table',()=>{
 let c=café();expect(c.s.reservations.reserve({requestId:randomUUID(),tableId:c.tableId,customerName:'Synthetic',phone:'',startsAt:new Date(Date.now()+3600000).toISOString(),guests:5,note:''})).toMatchObject({ok:false});
 const input={requestId:randomUUID(),tableId:c.tableId,customerName:'Synthetic',phone:'',startsAt:new Date(Date.now()+3600000).toISOString(),guests:2,note:''};accepted(c.s.reservations.reserve(input));c.ctx.close();c={...c,...c.connect()};expect(c.s.orders.getForTable(c.tableId).reservation?.id).toBe(input.requestId);
 accepted(c.s.reservations.arrive({tableId:c.tableId,reservationId:input.requestId}));const order=accepted(c.s.orders.addProduct({tableId:c.tableId,productId:'p'})).order!;accepted(c.s.reservations.arrive({tableId:c.tableId,reservationId:input.requestId}));expect(c.s.orders.getForTable(c.tableId).order?.id).toBe(order.id);
});
it('configuration validates geometry/Unicode, request payload identity and stale area saves',()=>{
 const c=café(),before=snapshot(c.db);for(const displayLabel of ['', 'e\u0301','x'.repeat(81),'\u202eVIP'])expect(()=>c.f.apply('position.update',{requestId:randomUUID(),id:c.tableId,expectedRevision:1,displayLabel})).toThrow();
 for(const x of [NaN,Infinity,-1])expect(()=>c.f.apply('geometry.update',{requestId:randomUUID(),id:c.tableId,expectedRevision:1,x,y:50,width:20,height:20,rotation:0,shape:'ROUND'})).toThrow();expect(snapshot(c.db)).toEqual(before);
 const request={requestId:randomUUID(),id:c.tableId,expectedRevision:1,capacity:null};c.f.apply('position.update',request);expect(()=>c.f.apply('position.update',{...request,capacity:NaN})).toThrow('Non-finite');expect(()=>c.f.apply('position.update',{...request,capacity:3})).toThrow('identity conflict');
 c.f.apply('area.update',{requestId:randomUUID(),id:c.areaId,expectedRevision:1,name:'New name'});expect(()=>c.f.apply('area.update',{requestId:randomUUID(),id:c.areaId,expectedRevision:1,name:'Stale'})).toThrow('Stale');
});
it('configuration replay, stale revision, restoration strict fields and label collisions are atomic',()=>{
 const c=café(),request={requestId:randomUUID(),id:c.tableId,expectedRevision:rev(c),lifecycle:'ARCHIVED'};
 const archived=c.f.apply('position.update',request);expect(c.f.apply('position.update',request)).toEqual(archived);
 const before=snapshot(c.db);expect(()=>c.f.apply('position.restore',{requestId:randomUUID(),id:c.tableId,expectedRevision:1})).toThrow('Stale');expect(snapshot(c.db)).toEqual(before);
 expect(()=>c.f.apply('position.restore',{requestId:randomUUID(),id:c.tableId,expectedRevision:rev(c),displayLabel:'evil'})).toThrow('Unexpected');
 const restore={requestId:randomUUID(),id:c.tableId,expectedRevision:rev(c)},value=c.f.apply('position.restore',restore);expect(value.revision).toBe(3);expect(c.f.apply('position.restore',restore)).toEqual(value);expect(rev(c)).toBe(3);
 expect(()=>c.f.apply('position.restore',{...restore,requestId:randomUUID(),expectedRevision:3})).toThrow('not archived');expect(rev(c)).toBe(3);
});
it.each([NaN,Infinity,-Infinity,-1,1.5,1001])('backend rejects invalid capacity %s without record/ledger writes',capacity=>{
 const c=café(),before=snapshot(c.db);expect(()=>c.f.apply('position.update',{requestId:randomUUID(),id:c.tableId,expectedRevision:rev(c),capacity})).toThrow();expect(snapshot(c.db)).toEqual(before);
});
it('OPEN and BOOKED conflicts reject config writes without stranding references',()=>{
 const c=café(),view=accepted(c.s.orders.addProduct({tableId:c.tableId,productId:'p'})),before=snapshot(c.db);
 for(const patch of [{lifecycle:'ARCHIVED'},{displayLabel:'New'},{areaId:c.areaId,capacity:3}])expect(()=>c.f.apply('position.update',{requestId:randomUUID(),id:c.tableId,expectedRevision:rev(c),...patch})).toThrow();expect(snapshot(c.db)).toEqual(before);
 accepted(c.s.orders.removeItem({tableId:c.tableId,itemId:view.order!.items[0]!.id}));
 accepted(c.s.reservations.reserve({requestId:randomUUID(),tableId:c.tableId,customerName:'Synthetic',phone:'',startsAt:new Date(Date.now()+3600000).toISOString(),guests:2,note:''}));
 const reserved=snapshot(c.db);expect(()=>c.f.apply('position.update',{requestId:randomUUID(),id:c.tableId,expectedRevision:rev(c),lifecycle:'ARCHIVED'})).toThrow();expect(snapshot(c.db)).toEqual(reserved);
});
it.each(['dynamic-v7','dynamic-v8'] as const)('complete real-service %s A/B workflow survives rename, restart and owned backup/restore',async profile=>{
 const a=café('A',profile),b=café('B',profile);let c=a;const beforeB=snapshot(b.db),vip=randomUUID(),outside=randomUUID();
 c.f.apply('area.create',{requestId:randomUUID(),id:outside,name:'Terrasa'});for(const [id,displayLabel] of [[vip,'VIP 1'],[randomUUID(),'T2']])c.f.apply('position.create',{requestId:randomUUID(),id,areaId:outside,displayLabel,capacity:4});
 let view=accepted(c.s.orders.addProduct({tableId:c.tableId,productId:'p'}));view=accepted(c.s.orders.incrementItem({tableId:c.tableId,itemId:view.order!.items[0]!.id}));view=accepted(c.s.orders.addProduct({tableId:c.tableId,productId:'q'}));
 accepted(c.s.orders.addProduct({tableId:vip,productId:'q'}));expect(c.s.orders.getForTable(c.tableId).order).toEqual(view.order);
 c.ctx.close();c={...a,...a.connect()};expect(c.s.orders.getForTable(c.tableId).order).toEqual(view.order);
 const first=accepted(c.s.checkout.completeOrder({orderId:view.order!.id})),doc=c.s.receipts.document(first.orderId);expect(first.totalCents).toBe(400);
 c.f.apply('position.update',{requestId:randomUUID(),id:c.tableId,expectedRevision:rev(c),displayLabel:'Dritarja 1'});expect(c.s.receipts.document(first.orderId)).toEqual(doc);expect(renderReceipt(doc.payload,true)).toContain('Tavolina T1');
 const next=accepted(c.s.orders.addProduct({tableId:c.tableId,productId:'p'})).order!;accepted(c.s.checkout.completeOrder({orderId:next.id}));accepted(c.s.checkout.completeOrder({orderId:c.s.orders.getForTable(vip).order!.id}));
 expect(c.s.finance.report({period:'ALL'}).sales.summary).toMatchObject({salesCents:650,costCents:280,grossProfitCents:370,completedOrders:3,productsSold:5});expect(c.s.finance.cashPreview({openingCents:0}).cashSalesCents).toBe(650);expect(c.db.prepare("SELECT quantity FROM inventory_balances WHERE product_id='p'").get()).toEqual({quantity:17});
 expect(snapshot(b.db)).toEqual(beforeB);const beforeBCheckout=snapshot(c.db);b.db.exec("UPDATE products SET selling_price_cents=200,purchase_cost_cents=100 WHERE id='p'");const bOrder=accepted(b.s.orders.addProduct({tableId:b.tableId,productId:'p'})).order!;accepted(b.s.checkout.completeOrder({orderId:bOrder.id}));expect(b.s.finance.report({period:'ALL'}).sales.summary).toMatchObject({salesCents:200,costCents:100,grossProfitCents:100});expect(snapshot(c.db)).toEqual(beforeBCheckout);
 if(profile==='dynamic-v8'){
  c.f.apply('position.update',{requestId:randomUUID(),id:c.tableId,expectedRevision:rev(c),lifecycle:'ARCHIVED'});
  const archived=c.db.prepare('SELECT * FROM cafe_tables WHERE id=?').get(c.tableId) as Record<string,unknown>;
  const restored=c.f.apply('position.restore',{requestId:randomUUID(),id:c.tableId,expectedRevision:rev(c)});
  expect(restored).toEqual({...archived,lifecycle:'ACTIVE',enabled:1,status:'FREE',revision:Number(archived.revision)+1});
  expect(c.s.receipts.document(first.orderId)).toEqual(doc);
 }
 const backup=path.join(root(),'a.sqlite');await createBackup(c.db,backup,'0.7.2-rc.4');const saved=snapshot(c.db);
 // A real extra checkout proves restore rewinds records, rather than replacing
 // a database with an already identical snapshot. B must remain untouched.
 const savedB=snapshot(b.db),extra=accepted(c.s.orders.addProduct({tableId:c.tableId,productId:'p'})).order!;
 accepted(c.s.checkout.completeOrder({orderId:extra.id}));
 expect(c.s.finance.report({period:'ALL'}).sales.summary.salesCents).toBe(800);
 expect(c.db.prepare("SELECT quantity FROM inventory_balances WHERE product_id='p'").get()).toEqual({quantity:16});
 await replaceDatabase(c.db,backup,c.ctx.directory,'0.7.2-rc.4',()=>{});c={...a,...a.connect()};expect(snapshot(c.db)).toEqual(saved);expect(snapshot(b.db)).toEqual(savedB);expect(c.s.receipts.document(first.orderId)).toEqual(doc);
 expect(c.s.finance.report({period:'ALL'}).sales.summary.salesCents).toBe(650);
 expect(c.db.prepare("SELECT quantity FROM inventory_balances WHERE product_id='p'").get()).toEqual({quantity:17});
 const backupB=path.join(root(),'b.sqlite');await createBackup(b.db,backupB,'0.7.2-rc.4');await expect(replaceDatabase(c.db,backupB,c.ctx.directory,'0.7.2-rc.4',()=>{})).rejects.toThrow('OWNERSHIP');expect(snapshot(c.db)).toEqual(saved);
 assertDatabaseIntegrity(c.db);assertInventoryInvariants(c.db);assertCashInvariants(c.db);assertCheckoutInvariants(c.db);
},20000);
