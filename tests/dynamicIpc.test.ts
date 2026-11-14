import {testAuthority} from './support/ipcAuthority';
import {afterEach,expect,it,vi} from 'vitest';import {randomUUID} from 'node:crypto';
import type {BrowserWindow,IpcMainInvokeEvent} from 'electron';
const handlers=vi.hoisted(()=>new Map<string,(event:IpcMainInvokeEvent,...args:unknown[])=>unknown>());
vi.mock('electron',()=>({ipcMain:{handle:(channel:string,handler:(event:IpcMainInvokeEvent,...args:unknown[])=>unknown)=>handlers.set(channel,handler)}}));
import {registerIpc} from '../electron/ipc/register';import {IPC,POSITION_CONTEXT_IPC,FINANCE_IPC} from '../src/types/api';
import {createReceiptService,PrintManager,PrintError} from '../electron/receipts/manager';import {validatePayload} from '../electron/receipts/repository';
import {dynamicFixture} from './support/dynamic';import {accepted,snapshot,assertCashInvariants,assertInventoryInvariants} from './support/reliability';
const fixtures:ReturnType<typeof dynamicFixture>[]=[];const fixture=(name='A')=>{const c=dynamicFixture(name);fixtures.push(c);return c;};
afterEach(()=>{vi.restoreAllMocks();for(const c of fixtures.splice(0))c.cleanup();});
function ipc(c:ReturnType<typeof fixture>){const contents={mainFrame:{}},window={webContents:contents} as unknown as BrowserWindow;
 const adapter={list:async()=>[],submit:async()=>{throw Error('No physical printer');}},manager=new PrintManager(c.s.receipts,adapter);manager.stop();handlers.clear();
 registerIpc(window,c.s.repo,c.s.configuration,c.s.orders,c.s.checkout,createReceiptService(c.s.receipts,adapter,manager),manager,undefined,c.s.finance,c.s.reservations,c.ctx,undefined,testAuthority(c.ctx));
 const current=new Map(handlers),event={sender:contents,senderFrame:contents.mainFrame} as unknown as IpcMainInvokeEvent;return {current,event,call:(channel:string,...args:unknown[])=>current.get(channel)!(event,...args)};
}
it('dynamic IPC uses the main-owned profile/DB and exposes no floor mutation capability',()=>{
 const a=fixture(),b=fixture('B'),request=ipc(a),beforeB=snapshot(b.db);expect(request.call(POSITION_CONTEXT_IPC)).toEqual({profile:'dynamic-v8'});
 expect([...request.current.keys()].some(k=>/floor|geometry|archive|position:(create|update|restore)/.test(k))).toBe(false);
 expect(request.call(IPC.tables)).toMatchObject([{id:a.tableId,displayLabel:'T1'}]);expect(()=>request.call(IPC.getOrder,b.tableId)).toThrow();
 for(const key of ['businessId','locationId','databaseId','databasePath','filename','userDataPath'])expect(()=>request.call(IPC.addProduct,{tableId:a.tableId,productId:'p',[key]:b.directory})).toThrow('RENDERER_SELECTION');
 expect(()=>request.current.get(POSITION_CONTEXT_IPC)!({...request.event,senderFrame:{}} as IpcMainInvokeEvent)).toThrow('Unauthorized');
 expect(()=>request.call(POSITION_CONTEXT_IPC,'dynamic-v7')).toThrow('Unauthorized');expect(request.call(IPC.addProduct,{tableId:b.tableId,productId:'p'})).toMatchObject({ok:false});expect(snapshot(b.db)).toEqual(beforeB);
 const order=accepted(a.s.orders.addProduct({tableId:a.tableId,productId:'p'})).order!;expect(request.call(IPC.completeOrder,{orderId:order.id})).toMatchObject({ok:true});
 expect(request.call(FINANCE_IPC.report,{period:'ALL'})).toMatchObject({sales:{summary:{salesCents:100,costCents:50}}});expect(snapshot(b.db)).toEqual(beforeB);
 a.ctx.retire();expect(()=>request.call(IPC.tables)).toThrow('RETIRED');
});
it('dynamic receipt format2 is strict without relaxing historical format1',()=>{
 const c=fixture(),o=accepted(c.s.orders.addProduct({tableId:c.tableId,productId:'p'})).order!;accepted(c.s.checkout.completeOrder({orderId:o.id}));const payload=c.s.receipts.document(o.id).payload;
 expect(()=>validatePayload(payload)).not.toThrow();
 for(const patch of [{tableCode:'M1'},{tableDisplayCode:''},{tableDisplayCode:'e\u0301'},{tableDisplayCode:null},{schemaVersion:3},{kind:'TEST'},{paymentMethod:'CARD'},{totalCents:99},{extra:true},{schemaVersion:1}])expect(()=>validatePayload({...payload,...patch} as never)).toThrow();
 const {tableDisplayCode:_label,...withoutLabel}=payload;expect(()=>validatePayload(withoutLabel as never)).toThrow();
});
it('dynamic immutable receipt copies/retries/UNKNOWN change no financial or stock effect',async()=>{
 const c=fixture();c.s.receipts.saveSettings({deviceName:'QA',displayName:'QA',autoPrint:true,paperWidth:80,copies:1});
 const o=accepted(c.s.orders.addProduct({tableId:c.tableId,productId:'p'})).order!;accepted(c.s.checkout.completeOrder({orderId:o.id}));const doc=c.s.receipts.document(o.id),before=snapshot(c.db);
 let fail=true;const adapter={list:async()=>[{deviceName:'QA',displayName:'QA',description:'Synthetic adapter',isDefault:true}],submit:async(html:string)=>{expect(html).toContain('Tavolina T1');if(fail)throw new PrintError('QA_NOT_SUBMITTED');}},manager=new PrintManager(c.s.receipts,adapter);
 manager.start();await manager.idle();const job=c.s.receipts.recentJobs()[0]!;expect(job.status).toBe('FAILED');fail=false;c.s.receipts.retry(job.id);manager.kick();await manager.idle();expect(c.s.receipts.recentJobs()[0]!.status).toBe('SUBMITTED');manager.stop();
 const request={saleId:o.id,requestId:randomUUID()},copy=c.s.receipts.enqueueCopy(request);expect(c.s.receipts.enqueueCopy(request).id).toBe(copy.id);c.s.receipts.claim();c.s.receipts.recover();expect(c.s.receipts.state(o.id).jobs.find(j=>j.id===copy.id)?.status).toBe('UNKNOWN');expect(()=>c.s.receipts.retry(copy.id)).toThrow();
 const after=snapshot(c.db);for(const name of ['orders','order_items','order_payments','inventory_balances','inventory_movements','cash_events','receipt_documents'])expect(after[name]).toEqual(before[name]);expect(c.s.receipts.document(o.id)).toEqual(doc);assertCashInvariants(c.db);assertInventoryInvariants(c.db);
});
