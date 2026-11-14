import {expect,it,vi} from 'vitest';
import {randomUUID} from 'node:crypto';
import Database from 'better-sqlite3';
import type {BrowserWindow,IpcMainInvokeEvent} from 'electron';
const handlers=vi.hoisted(()=>new Map<string,(event:IpcMainInvokeEvent,...args:unknown[])=>unknown>());
vi.mock('electron',()=>({ipcMain:{handle:(channel:string,listener:(...args:unknown[])=>unknown)=>handlers.set(channel,listener as never)},app:{getVersion:()=> '0.7.2-rc.4',getPath:()=>process.cwd(),isPackaged:false}}));
import {governanceFixture,ownerPin,waiterPin} from './support/governance';
import {registerIpc} from '../electron/ipc/register';
import {PrintManager,createReceiptService} from '../electron/receipts/manager';
import {withAuthority} from '../electron/main/authorization';
import {accepted,snapshot,assertCashInvariants,assertInventoryInvariants,assertDatabaseIntegrity} from './support/reliability';
const channel='fox:products:create';
const request=()=>({requestId:randomUUID(),name:'CAT-01 Lëng prove',categoryId:'PIJE' as const});
async function fixture(){
 const f=await governanceFixture(),s=f.services;
 const adapter={list:async()=>[],submit:async()=>{}},manager=new PrintManager(s.receipts,adapter);manager.stop();
 const contents={mainFrame:{}},window={webContents:contents} as unknown as BrowserWindow,event={sender:contents,senderFrame:contents.mainFrame} as unknown as IpcMainInvokeEvent;
 handlers.clear();registerIpc(window,s.repo,s.configuration,s.orders,s.checkout,createReceiptService(s.receipts,adapter,manager),manager,undefined,s.finance,s.reservations,f.context,undefined,f.staff.authorization);
 const registered=new Map(handlers),call=(input:unknown,e=event)=>registered.get(channel)!(e,input);
 return Object.assign(f,{call,event,contents,registered});
}
it('OWNER creates a main-generated inactive unknown product; retry/concurrent IPC creates one product and one audit across restart',async()=>{
 const f=await fixture();try{
  const input=request(),before=f.services.repo.listProducts().length;
  expect(f.registered.get('fox:products:creation-categories')!(f.event)).toEqual([{id:'PIJE',name:'Synthetic Governance',sortOrder:0}]);
  const results=await Promise.all(Array.from({length:12},()=>Promise.resolve().then(()=>f.call(input)))) as {ok:true;data:{id:string}}[];
  const id=results[0]!.data.id;expect(new Set(results.map(r=>r.data.id)).size).toBe(1);expect(id).not.toBe(input.requestId);
  expect(f.services.repo.listProducts()).toHaveLength(before+1);
  const p=f.services.repo.listProducts().find(p=>p.id===id)!;expect(p).toMatchObject({active:false,sellingPriceCents:null,purchaseCostCents:null,trackInventory:null,stockQuantity:null,lowStockThreshold:null});
  expect(f.services.orders.addProduct({tableId:f.f.tableId,productId:id}).ok).toBe(false);
  const rows=f.context.database.prepare('SELECT o.actor_id,o.location_id,o.resource_id,a.correlation_id FROM operation_attributions o JOIN security_operation_audit a ON a.attribution_id=o.id WHERE o.action=?').all(channel);
  expect(rows).toEqual([{actor_id:f.owner,location_id:f.context.binding!.locationId,resource_id:id,correlation_id:input.requestId}]);
  expect(f.call({...input,name:'Conflict'})).toMatchObject({ok:false});
  const reopened=f.reopen();f.tick();expect((await reopened.login({staffId:f.owner,pin:ownerPin})).ok).toBe(true);
  const grant=reopened.authorization.admit(channel,[input]);
  const retry=withAuthority(grant,()=>reopened.authorization.execute!(channel,[input],()=>f.services.configuration.createProduct(input)));
  expect(retry).toMatchObject({ok:true,data:{id}});expect(f.context.database.prepare('SELECT count(*) n FROM operation_attributions WHERE action=?').get(channel)).toEqual({n:1});
  assertDatabaseIntegrity(f.context.database);
 }finally{f.cleanup();}
});
it('denies WAITER, forged actor/role/location/id, bad categories/inputs and foreign IPC frames without mutation',async()=>{
 const f=await fixture();try{
  const initial=snapshot(f.context.database),r=request();
  for(const bad of [null,{}, {...r,id:randomUUID()},{...r,actorId:f.owner},{...r,role:'OWNER'},{...r,tenantId:randomUUID()},{...r,locationId:f.context.binding!.locationId},{...r,categoryId:'MISSING'},{...r,name:''},{...r,name:'bad\u0000name'},{...r,requestId:'bad'},{...r,categoryId:'UJE'}]){
   try{expect(f.call(bad)).toMatchObject({ok:false});}catch(error){expect(String(error)).toMatch(/AUTH_DENIED|CONTEXT_RENDERER_SELECTION/);}
  }
  expect(()=>f.call(r,{...f.event,senderFrame:{}} as IpcMainInvokeEvent)).toThrow('Unauthorized');
  expect(snapshot(f.context.database)).toEqual(initial);
  f.staff.logout();f.tick();expect((await f.staff.login({staffId:f.waiter,pin:waiterPin})).ok).toBe(true);
  expect(()=>f.call(r)).toThrow('AUTH_DENIED');expect(snapshot(f.context.database)).toEqual(initial);
  // Even granting all capabilities to WAITER must not turn it into OWNER.
  f.staff.logout();const privateDb=new Database(f.file);try{privateDb.prepare('UPDATE staff SET permissions=?,revision=revision+1 WHERE id=?').run(JSON.stringify(['catalog.metadata.write','catalog.price.write','catalog.cost.write','stock.policy.write']),f.waiter);}finally{privateDb.close();}
  f.tick();expect((await f.staff.login({staffId:f.waiter,pin:waiterPin})).ok).toBe(true);expect(()=>f.call(r)).toThrow('AUTH_DENIED');
 }finally{f.cleanup();}
});
it('expired/revoked/logged-out owner and stale grants cannot create',async()=>{
 const f=await fixture();try{
  const r=request(),initial=snapshot(f.context.database),grant=f.staff.authorization.admit(channel,[r]);
  f.tick(900001);expect(()=>f.call(r)).toThrow('AUTH_DENIED');expect(()=>grant.assertCurrent()).toThrow('AUTH_DENIED');
  f.tick();expect((await f.staff.login({staffId:f.owner,pin:ownerPin})).ok).toBe(true);
  const privateDb=new Database(f.file);try{privateDb.prepare('UPDATE staff SET active=0,revision=revision+1 WHERE id=?').run(f.owner);}finally{privateDb.close();}
  expect(()=>f.call(r)).toThrow('AUTH_DENIED');expect(snapshot(f.context.database)).toEqual(initial);
 }finally{f.cleanup();}
});
it('audit failure rolls back product, NULL balance and idempotency record; safe retry succeeds',async()=>{
 const f=await fixture();try{
  const db=f.context.database,r=request(),initial=snapshot(db);
  db.exec("CREATE TEMP TRIGGER cat01_fail_audit BEFORE INSERT ON main.security_operation_audit BEGIN SELECT RAISE(ABORT,'CAT01_TEST_AUDIT_FAILURE'); END;");
  expect(()=>f.call(r)).toThrow('CAT01_TEST_AUDIT_FAILURE');expect(snapshot(db)).toEqual(initial);
  db.exec('DROP TRIGGER temp.cat01_fail_audit');expect(f.call(r)).toMatchObject({ok:true});
  assertDatabaseIntegrity(db);
 }finally{f.cleanup();}
});
it('real service configuration/supply/CASH preserve historic price/cost, receipt and financial/stock reconciliation',async()=>{
 const f=await fixture();try{
  const input=request(),product=accepted(f.call(input) as ReturnType<typeof f.services.configuration.createProduct>),s=f.services;
  accepted(s.configuration.updateProduct({...product,active:true,purchaseCostCents:60,sellingPriceCents:150,trackInventory:true}));
  accepted(s.configuration.addSupply({requestId:randomUUID(),productId:product.id,quantity:10}));
  const order=accepted(s.orders.addProduct({tableId:f.f.tableId,productId:product.id})).order!;
  expect(s.checkout.completeOrder({orderId:order.id})).toMatchObject({ok:true});
  const doc=s.receipts.document(order.id);
  accepted(s.configuration.updateProduct({...s.repo.listProducts().find(p=>p.id===product.id)!,purchaseCostCents:80,sellingPriceCents:200}));
  expect(s.finance.report({period:'ALL'})).toMatchObject({sales:{summary:{salesCents:150,costCents:60}}});
  expect(s.repo.listProducts().find(p=>p.id===product.id)?.stockQuantity).toBe(9);expect(s.receipts.document(order.id)).toEqual(doc);
  assertInventoryInvariants(f.context.database);assertCashInvariants(f.context.database);assertDatabaseIntegrity(f.context.database);
  // Retry must preserve the existing catalog.cost.read redaction contract.
  f.staff.logout();const privateDb=new Database(f.file);try{
   const row=privateDb.prepare('SELECT permissions FROM staff WHERE id=?').get(f.owner) as {permissions:string};
   privateDb.prepare('UPDATE staff SET permissions=?,revision=revision+1 WHERE id=?').run(JSON.stringify((JSON.parse(row.permissions) as string[]).filter(p=>p!=='catalog.cost.read')),f.owner);
  }finally{privateDb.close();}
  f.tick();expect((await f.staff.login({staffId:f.owner,pin:ownerPin})).ok).toBe(true);
  expect(f.call(input)).toMatchObject({ok:true,data:{id:product.id,purchaseCostCents:null}});
 }finally{f.cleanup();}
});
