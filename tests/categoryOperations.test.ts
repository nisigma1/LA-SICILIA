import {it,expect,vi} from 'vitest';import {randomUUID} from 'node:crypto';import Database from 'better-sqlite3';
import type {BrowserWindow,IpcMainInvokeEvent} from 'electron';
const routes=vi.hoisted(()=>new Map<string,(event:IpcMainInvokeEvent,...args:unknown[])=>unknown>());
vi.mock('electron',()=>({ipcMain:{handle:(c:string,h:(...args:unknown[])=>unknown)=>routes.set(c,h as never)},app:{getVersion:()=> '0.7.2-rc.4',getPath:()=>process.cwd(),isPackaged:false}}));
import {catalogFixture} from './support/catalog';import {ownerPin,waiterPin} from './support/governance';
import {registerIpc} from '../electron/ipc/register';import {PrintManager,createReceiptService} from '../electron/receipts/manager';
import {accepted,snapshot,assertDatabaseIntegrity,assertInventoryInvariants,assertCashInvariants} from './support/reliability';
import type {CategoryChange,ManagedCategory} from '../src/domain/categories';
import type {MutationResult} from '../src/domain/configuration';
import {inspectDatabase} from '../electron/database/health';
const change='fox:categories:change',create=(name='Ushqim'):CategoryChange=>({action:'CREATE',requestId:randomUUID(),name});
async function fixture(){
 const f=await catalogFixture(),adapter={list:async()=>[],submit:async()=>{}},contents={mainFrame:{}},event={sender:contents,senderFrame:contents.mainFrame} as unknown as IpcMainInvokeEvent;let registered=new Map(routes);
 function bind(){const s=f.services,manager=new PrintManager(s.receipts,adapter);manager.stop();routes.clear();registerIpc({webContents:contents} as unknown as BrowserWindow,s.repo,s.configuration,s.orders,s.checkout,createReceiptService(s.receipts,adapter,manager),manager,undefined,s.finance,s.reservations,f.context,undefined,f.staff.authorization);registered=new Map(routes);}
 bind();const call=(c:string,...args:unknown[])=>registered.get(c)!(event,...args);
 return Object.assign(f,{call,bind,event,forged:(input:unknown)=>registered.get(change)!({...event,senderFrame:{}} as IpcMainInvokeEvent,input),mutate:(input:unknown)=>call(change,input) as MutationResult<ManagedCategory>});
}
it('OWNER category creation/rename/status is idempotent, main-generated, normalized, concurrent-safe and persists across restart',async()=>{
 const f=await fixture();try{
  const request=create('  Ëmbëlsira   të ftohta '),responses=await Promise.all(Array.from({length:12},()=>Promise.resolve().then(()=>f.mutate(request))));
  const first=accepted(responses[0]!);expect(first).toMatchObject({name:'Ëmbëlsira të ftohta',active:true,revision:1});expect(first.id).not.toBe(request.requestId);expect(new Set(responses.map(r=>accepted(r).id)).size).toBe(1);
  expect(f.mutate({...request,name:'Conflict'})).toMatchObject({ok:false});expect(f.mutate(create('ËMBËLSIRA TË FTOHTA'))).toMatchObject({ok:false});
  const rename:CategoryChange={action:'RENAME',requestId:randomUUID(),id:first.id,expectedRevision:1,name:'Ushqime'};expect(accepted(f.mutate(rename))).toMatchObject({revision:2});expect(accepted(f.mutate(rename))).toMatchObject({revision:2});
  expect(f.mutate({...rename,requestId:randomUUID(),name:'Stale'})).toMatchObject({ok:false});
  const status:CategoryChange={action:'STATUS',requestId:randomUUID(),id:first.id,expectedRevision:2,active:false};expect(accepted(f.mutate(status))).toMatchObject({revision:3,active:false});expect(accepted(f.mutate(status))).toMatchObject({revision:3});
  expect(f.mutate(create('ushqime'))).toMatchObject({ok:false});
  const audit=f.context.database.prepare('SELECT o.actor_id,o.location_id,a.before_values,a.after_values FROM operation_attributions o JOIN security_operation_audit a ON a.attribution_id=o.id WHERE o.action=?').all(change) as {actor_id:string;location_id:string;before_values:string;after_values:string}[];
  expect(audit).toHaveLength(3);expect(audit.every(r=>r.actor_id===f.owner&&r.location_id===f.context.binding!.locationId)).toBe(true);expect(JSON.parse(audit[2]!.after_values).category.active).toBe(0);
  f.staff=f.reopen();f.tick();expect((await f.staff.login({staffId:f.owner,pin:ownerPin})).ok).toBe(true);f.bind();expect(f.call('fox:categories:list')).toContainEqual(expect.objectContaining({id:first.id,name:'Ushqime',active:false,revision:3}));expect(accepted(f.mutate(status))).toMatchObject({revision:3});
  expect(accepted(f.mutate({action:'STATUS',requestId:randomUUID(),id:first.id,expectedRevision:3,active:true}))).toMatchObject({revision:4,active:true});
  expect(inspectDatabase(f.context.database,true,'dynamic-v11')).toBe(11);
  const race=await Promise.all([create('Darka'),create(' darka ')].map(r=>Promise.resolve().then(()=>f.mutate(r))));expect(race.filter(r=>r.ok)).toHaveLength(1);expect(race.filter(r=>!r.ok)).toHaveLength(1);
  const renames=await Promise.all(['Emri A','Emri B'].map(name=>Promise.resolve().then(()=>f.mutate({action:'RENAME',requestId:randomUUID(),id:first.id,expectedRevision:4,name}))));expect(renames.filter(r=>r.ok)).toHaveLength(1);expect(renames.filter(r=>!r.ok)).toHaveLength(1);
 }finally{f.cleanup();}
},15000);
it('invalid, unauthorized, forged, cross-location, expired and revoked requests cannot change categories or financial state',async()=>{
 const f=await fixture();try{
  const original=snapshot(f.context.database),r=create();
  for(const invalid of [null,{}, {...r,role:'OWNER'},{...r,actorId:f.owner},{...r,locationId:f.context.binding!.locationId},{...r,tenantId:randomUUID()},{...r,id:randomUUID()},{...r,name:'\u0000bad'},{...r,name:' '},{...r,name:'a'.repeat(81)},{...r,action:'DELETE'},{...r,requestId:'x'}]){try{expect(f.mutate(invalid).ok).toBe(false);}catch(error){expect(String(error)).toMatch(/AUTH_DENIED|CONTEXT_RENDERER_SELECTION/);}}
  expect(()=>f.forged(r)).toThrow('Unauthorized');
  expect(f.mutate({action:'RENAME',requestId:randomUUID(),id:randomUUID(),expectedRevision:1,name:'Foreign café'})).toMatchObject({ok:false});
  expect(snapshot(f.context.database)).toEqual(original);
  f.staff.logout();f.tick();expect((await f.staff.login({staffId:f.waiter,pin:waiterPin})).ok).toBe(true);expect(()=>f.mutate(r)).toThrow('AUTH_DENIED');
  f.staff.logout();const delegated=new Database(f.file);try{delegated.prepare('UPDATE staff SET permissions=?,revision=revision+1 WHERE id=?').run(JSON.stringify(['catalog.metadata.write']),f.waiter);}finally{delegated.close();}
  f.tick();expect((await f.staff.login({staffId:f.waiter,pin:waiterPin})).ok).toBe(true);expect(()=>f.mutate(r)).toThrow('AUTH_DENIED');
  f.staff.logout();f.tick();expect((await f.staff.login({staffId:f.owner,pin:ownerPin})).ok).toBe(true);const grant=f.staff.authorization.admit(change,[r]);f.tick(900001);expect(()=>f.mutate(r)).toThrow('AUTH_DENIED');expect(()=>grant.assertCurrent()).toThrow('AUTH_DENIED');
  f.tick();expect((await f.staff.login({staffId:f.owner,pin:ownerPin})).ok).toBe(true);const privateDb=new Database(f.file);try{privateDb.prepare('UPDATE staff SET active=0,revision=revision+1 WHERE id=?').run(f.owner);}finally{privateDb.close();}
  expect(()=>f.mutate(r)).toThrow('AUTH_DENIED');expect(snapshot(f.context.database)).toEqual(original);
 }finally{f.cleanup();}
},15000);
it('audit failure rolls back creation, rename/status and request metadata without orphan effects',async()=>{
 const f=await fixture();try{
  const category=accepted(f.mutate(create())),db=f.context.database;
  const inputs:CategoryChange[]=[create('Darka'),{action:'RENAME',requestId:randomUUID(),id:category.id,expectedRevision:1,name:'Drekë'},{action:'STATUS',requestId:randomUUID(),id:category.id,expectedRevision:1,active:false}];
  for(const input of inputs){const before=snapshot(db);db.exec("CREATE TEMP TRIGGER cat02_audit_failure BEFORE INSERT ON main.security_operation_audit BEGIN SELECT RAISE(ABORT,'CAT02_AUDIT_FAILURE'); END;");expect(()=>f.mutate(input)).toThrow('CAT02_AUDIT_FAILURE');expect(snapshot(db)).toEqual(before);db.exec('DROP TRIGGER temp.cat02_audit_failure');}
  expect(f.mutate(inputs[1])).toMatchObject({ok:true,data:{revision:2}});assertDatabaseIntegrity(db);
 }finally{f.cleanup();}
},15000);
it('new-category product/supply/CASH, category changes and deactivation preserve financial snapshots and allow finishing existing OPEN orders',async()=>{
 const f=await fixture();try{
  const category=accepted(f.mutate(create())),s=f.services,request={requestId:randomUUID(),name:'Sanduiç QA',categoryId:category.id};
  const product=accepted(f.call('fox:products:create',request) as ReturnType<typeof s.configuration.createProduct>);
  accepted(f.call('fox:products:update',{...product,active:true,purchaseCostCents:80,sellingPriceCents:200,trackInventory:true}) as ReturnType<typeof s.configuration.updateProduct>);
  accepted(f.call('fox:inventory:add-supply',{requestId:randomUUID(),productId:product.id,quantity:10}) as ReturnType<typeof s.configuration.addSupply>);
  const order=accepted(f.call('fox:orders:add-product',{tableId:f.f.tableId,productId:product.id}) as ReturnType<typeof s.orders.addProduct>).order!;
  expect(f.call('fox:orders:complete',{orderId:order.id})).toMatchObject({ok:true});
  const tables=['orders','order_items','order_payments','cash_events','inventory_balances','inventory_movements','receipt_documents'],before=Object.fromEntries(tables.map(t=>[t,f.context.database.prepare('SELECT * FROM '+t+' ORDER BY rowid').all()]));
  const renamed=accepted(f.mutate({action:'RENAME',requestId:randomUUID(),id:category.id,expectedRevision:1,name:'Ushqime QA'}));
  const second=accepted(f.mutate(create('Speciale')));accepted(f.call('fox:products:update',{...s.repo.listProducts().find(p=>p.id===product.id)!,categoryId:second.id}) as ReturnType<typeof s.configuration.updateProduct>);
  accepted(f.mutate({action:'STATUS',requestId:randomUUID(),id:category.id,expectedRevision:renamed.revision,active:false}));
  expect(f.call('fox:products:create',{requestId:randomUUID(),name:'Inactive',categoryId:category.id})).toMatchObject({ok:false});expect(f.call('fox:products:update',{...s.repo.listProducts().find(p=>p.id===product.id)!,categoryId:category.id})).toMatchObject({ok:false});
  for(const t of tables)expect(f.context.database.prepare('SELECT * FROM '+t+' ORDER BY rowid').all()).toEqual(before[t]);
  expect(s.finance.report({period:'ALL'})).toMatchObject({sales:{summary:{salesCents:200,costCents:80}},operatingResultCents:120});
  const open=accepted(f.call('fox:orders:add-product',{tableId:f.f.tableId,productId:product.id}) as ReturnType<typeof s.orders.addProduct>).order!;
  accepted(f.mutate({action:'STATUS',requestId:randomUUID(),id:second.id,expectedRevision:1,active:false}));
  expect(f.call('fox:orders:add-product',{tableId:f.f.tableId,productId:product.id})).toMatchObject({ok:false});expect(f.call('fox:orders:complete',{orderId:open.id})).toMatchObject({ok:true});
  expect(s.finance.report({period:'ALL'})).toMatchObject({sales:{summary:{salesCents:400,costCents:160}},operatingResultCents:240});
  expect(s.repo.listProducts().find(p=>p.id===product.id)?.stockQuantity).toBe(8);assertCashInvariants(f.context.database);assertInventoryInvariants(f.context.database);assertDatabaseIntegrity(f.context.database);
  accepted(f.call('fox:finance:loss',{requestId:randomUUID(),productId:product.id,quantity:1,reason:'DAMAGED',note:'Synthetic QA'}) as ReturnType<typeof s.finance.recordLoss>);
  expect(s.repo.listProducts().find(p=>p.id===product.id)?.stockQuantity).toBe(7);expect(s.finance.report({period:'ALL'})).toMatchObject({stockLossCents:80,operatingResultCents:160});assertInventoryInvariants(f.context.database);assertCashInvariants(f.context.database);
 }finally{f.cleanup();}
},15000);

it('two real isolated cafés cannot assign or mutate each other’s category identities',async()=>{
 const a=await fixture(),b=await fixture();try{
  const category=accepted(b.mutate(create('Vetëm B'))),before=snapshot(b.context.database);
  expect(a.mutate({action:'RENAME',requestId:randomUUID(),id:category.id,expectedRevision:1,name:'Spoof'})).toMatchObject({ok:false});
  expect(a.call('fox:products:create',{requestId:randomUUID(),name:'Foreign product',categoryId:category.id})).toMatchObject({ok:false});
  expect(()=>a.mutate({...create(),locationId:b.context.binding!.locationId})).toThrow('CONTEXT_RENDERER_SELECTION');
  expect(a.call('fox:categories:list')).not.toContainEqual(expect.objectContaining({id:category.id}));expect(snapshot(b.context.database)).toEqual(before);
 }finally{a.cleanup();b.cleanup();}
},15000);
