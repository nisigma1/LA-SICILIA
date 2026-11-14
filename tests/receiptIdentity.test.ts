import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type Database from 'better-sqlite3';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { openDatabase } from '../electron/database/connection';
import { createRepositories } from '../electron/database/repositories';
import { createOrderService } from '../electron/database/orders';
import { createCheckoutService } from '../electron/database/checkout';
import { createFinanceService } from '../electron/database/finance';
import { createReservationService } from '../electron/database/reservations';
import { createBackup } from '../electron/database/backups';
import { replaceDatabase } from '../electron/database/restore';
import { createReceiptRepository, receiptHash, validatePayload } from '../electron/receipts/repository';
import { renderReceipt } from '../electron/receipts/render';
import { PrintManager } from '../electron/receipts/manager';
import * as identity from '../src/presentation/tableIdentity';
import { FLOOR_PLAN_BY_CODE } from '../src/presentation/floorPlan';
import { formatLocalDateTime } from '../src/domain/display';
import type { ReceiptPayload } from '../src/domain/receipts';
import historical from './fixtures/lot3-historical-receipt.json';

// Frozen owner-approved oracle: deliberately independent of runtime mapping.
const expected = Object.freeze({
 M1:'B1',M2:'B2',M3:'B3',M4:'B4',M5:'B5',M6:'B6',M7:'B7',M8:'B8',M9:'B9',M10:'B10',M11:'B11',M12:'B12',M13:'J11',
 SH1:'SH1',SH2:'SH2',SH3:'SH3',SH4:'SH4',T1:'J1',T2:'J2',T3:'J3',T4:'J4',T5:'J5',T6:'J6',T7:'J7',T8:'J8',T9:'J9',T10:'J10',
});
let db:Database.Database;
const directories:string[]=[];
const rows=(table:string)=>db.prepare(`SELECT * FROM ${table} ORDER BY rowid`).all();
const repo=()=>createReceiptRepository(db);
const orders=()=>createOrderService(db,createRepositories(db));
function sale(code:string){
 const service=orders(),added=service.addProduct({tableId:code,productId:'KAFE-1'});
 if(!added.ok)throw Error(added.message);const id=added.data.order!.id;
 expect(createCheckoutService(db,service).completeOrder({orderId:id}).ok).toBe(true);
 return id;
}
function installHistorical(document=true){
 for(const [table,records] of [['orders',[{...historical.order,status:'OPEN',closed_at:null,sale_number:null}]],['order_items',historical.items],['order_payments',[historical.payment]]] as const){
  for(const row of records){const keys=Object.keys(row);db.prepare(`INSERT INTO ${table} (${keys.join(',')}) VALUES (${keys.map(()=>'?').join(',')})`).run(...Object.values(row));}
 }
 db.prepare('UPDATE orders SET status=?,closed_at=?,sale_number=? WHERE id=?').run(historical.order.status,historical.order.closed_at,historical.order.sale_number,historical.order.id);
 if(document){const row=historical.document,keys=Object.keys(row);db.prepare(`INSERT INTO receipt_documents (${keys.join(',')}) VALUES (${keys.map(()=>'?').join(',')})`).run(...Object.values(row));}
 return historical.document.sale_id;
}
function accounting(){const f=createFinanceService(db);return {report:f.report({period:'ALL'}),cash:f.cashPreview({openingCents:0}),
 tables:Object.fromEntries(['orders','order_items','order_payments','inventory_balances','inventory_movements','products','cafe_tables','expenses','table_reservations'].map(t=>[t,rows(t)]))};}
function historicalHtml(copy=false){
 // The baseline stored local date rendering. Normalize only the test machine's
 // timezone to compare every other byte of the original HTML across machines.
 return (copy?historical.copyHtml:historical.html).replace('14.10.2026 23:40',formatLocalDateTime(historical.order.closed_at));
}
beforeEach(()=>{db=openDatabase(':memory:');db.prepare("UPDATE products SET selling_price_cents=100,purchase_cost_cents=50,track_inventory=1 WHERE id='KAFE-1'").run();db.prepare("UPDATE inventory_balances SET quantity=200 WHERE product_id='KAFE-1'").run();});
afterEach(()=>{vi.restoreAllMocks();if(db.open)db.close();for(const directory of directories.splice(0)){
 const relative=path.relative(fs.realpathSync.native(os.tmpdir()),fs.realpathSync.native(directory));
 if(!relative.startsWith('fox-receipt-identity-')||relative.includes(path.sep)||path.isAbsolute(relative))throw Error('Unsafe receipt identity test cleanup');
 fs.rmSync(directory,{recursive:true});
}});

describe('BUG-03 pure identity contract',()=>{
 it('maps exactly the frozen 27 canonical IDs bijectively and reversibly',()=>{
  expect(rows('cafe_tables').map(row=>(row as {code:string}).code).sort()).toEqual(Object.keys(expected).sort());
  const actual=Object.fromEntries(Object.keys(expected).map(code=>[code,identity.tableDisplayCode(code)]));
  expect(actual).toEqual(expected);expect(new Set(Object.values(actual)).size).toBe(27);
  for(const [code,label] of Object.entries(expected))expect(Object.entries(actual).filter(([,v])=>v===label).map(([k])=>k)).toEqual([code]);
  expect(FLOOR_PLAN_BY_CODE.M13).toMatchObject({area:'TERRACE',rotation:45});
 });
 it.each(['M14','T11','J1','B5','UNKNOWN','SH5',''])('rejects noncanonical input %j',code=>expect(()=>identity.tableDisplayCode(code)).toThrow());
});

describe('BUG-03 new receipt model and rendering',()=>{
 it.each(Object.entries(expected))('snapshots canonical %s as %s in real checkout', (code,label)=>{
  const id=sale(code),doc=repo().document(id),payload=JSON.parse(doc.json);
  expect(payload).toMatchObject({schemaVersion:1,tableCode:code,tableDisplayCode:label,paymentMethod:'CASH',totalCents:100});
  expect(identity.tableDisplayCode(code)).toBe(label);expect(renderReceipt(doc.payload)).toContain(`<p>Tavolina ${label}</p>`);
  expect(doc.hash).toBe(receiptHash(doc.json));expect(db.prepare('SELECT table_id FROM orders WHERE id=?').get(id)).toEqual({table_id:code});
 });
 it('validates additive snapshot syntax without reinterpreting old identity',()=>{
  const p=repo().document(sale('M5')).payload;
  for(const value of [null,0,'','M5','B13','J12','<script>','B05'])expect(()=>validatePayload({...p,tableDisplayCode:value} as ReceiptPayload)).toThrow();
  expect(()=>validatePayload({...p,tableDisplayCode:'B6'} as ReceiptPayload)).not.toThrow(); // frozen future label: no live mapping lookup
  const old={...p} as ReceiptPayload & {tableDisplayCode?:string};delete old.tableDisplayCode;expect(()=>validatePayload(old)).not.toThrow();
 });
 it('retains receipt business content, financial values, Albanian text and copy marker',()=>{
  db.prepare("UPDATE products SET name='Çaj me ë' WHERE id='KAFE-1'").run();
  const p=repo().document(sale('M5')).payload,html=renderReceipt(p);
  for(const text of ['FOX','Shitja #000001',formatLocalDateTime(p.completedAt),'Tavolina B5','1 × Çaj me ë','1.00 € / njësi','TOTALI','Para të gatshme','KUPON JO-FISKAL','kuponin fiskal'])expect(html).toContain(text);
  expect(renderReceipt(p,true)).toBe(html.replace('<div class="meta">','<p class="copy">KOPJE</p><div class="meta">'));
 });
});

describe('BUG-03 checkout and historical compatibility',()=>{
 it('keeps checkout atomic and duplicate-safe with one sale/payment/number/deduction/document',()=>{
  const id=sale('M5');expect(createCheckoutService(db,orders()).completeOrder({orderId:id})).toMatchObject({ok:false,code:'ALREADY_COMPLETED'});
  expect(rows('orders')).toMatchObject([{table_id:'M5',status:'CLOSED',sale_number:1}]);
  expect(rows('order_payments')).toHaveLength(1);expect(rows('receipt_documents')).toHaveLength(1);
  expect(rows('inventory_movements')).toMatchObject([{type:'SALE',quantity_delta:-1}]);
  expect(db.prepare("SELECT quantity FROM inventory_balances WHERE product_id='KAFE-1'").get()).toEqual({quantity:199});
  const finance=createFinanceService(db);expect(finance.report({period:'ALL'})).toMatchObject({sales:{summary:{salesCents:100,costCents:50,grossProfitCents:50}},stockLossCents:0,operatingResultCents:50});
  expect(finance.cashPreview({openingCents:0})).toMatchObject({cashSalesCents:100,expectedCents:100});
 });
 it('reads the actual pre-fix stored row without changing payload/hash/timestamps or original/reprint content',()=>{
  const id=installHistorical(),before=rows('receipt_documents'),business=accounting();
  const doc=repo().document(id);expect(doc.id).toBe(historical.document.id);expect(doc.json).toBe(historical.document.payload_json);expect(doc.hash).toBe(historical.document.payload_hash);
  expect(receiptHash(doc.json)).toBe(historical.document.payload_hash);expect(renderReceipt(doc.payload)).toBe(historicalHtml());expect(renderReceipt(doc.payload,true)).toBe(historicalHtml(true));
  expect(rows('receipt_documents')).toEqual(before);expect(accounting()).toEqual(business);expect(rows('receipt_print_jobs')).toEqual([]);
 });
 it('leaves lazy historical sale documents canonical instead of relabeling history',()=>{
  installHistorical(false);
  const p=repo().document(historical.order.id).payload;expect(p.tableCode).toBe('M5');expect(p).not.toHaveProperty('tableDisplayCode');expect(renderReceipt(p)).toBe(historicalHtml());
 });
 it('reprints old and new snapshots through the real queue without consulting a changed live mapper or changing accounts/reservations',async()=>{
  const oldId=installHistorical(),id=sale('M5');
  const reservations=createReservationService(db,orders());
  expect(reservations.reserve({requestId:randomUUID(),tableId:'M13',customerName:'Arben',phone:'044123456',startsAt:new Date(Date.now()+86400000).toISOString(),guests:2,note:''}).ok).toBe(true);
  const before=accounting(),oldDoc=rows('receipt_documents'),original=repo().document(id),html=renderReceipt(original.payload);
  const mapper=vi.spyOn(identity,'tableDisplayCode').mockImplementation(()=>{throw Error('Future live mapping must not be consulted');});
  db.prepare("UPDATE settings SET value='Changed after sale' WHERE key='business_name'").run();
  repo().saveSettings({deviceName:'QA receipt',displayName:'QA receipt',autoPrint:false,paperWidth:80,copies:1});
  const output:string[]=[],manager=new PrintManager(repo(),{list:async()=>[{deviceName:'QA receipt',displayName:'QA receipt',description:'mock'}],submit:async content=>{output.push(content);}});
  try{for(const saleId of [oldId,id]){const token=randomUUID();repo().enqueueCopy({saleId,requestId:token});repo().enqueueCopy({saleId,requestId:token});manager.start();manager.kick();await manager.idle();}
   expect(output).toEqual([historicalHtml(true),renderReceipt(original.payload,true)]);
   expect(repo().document(id)).toEqual(original);expect(renderReceipt(repo().document(id).payload)).toBe(html);expect(mapper).not.toHaveBeenCalled();
   expect(rows('receipt_documents')).toEqual(oldDoc);expect(accounting()).toEqual(before);expect(rows('receipt_print_jobs')).toHaveLength(2);
   expect(rows('table_reservations')).toMatchObject([{table_id:'M13',status:'BOOKED'}]);
  }finally{manager.stop();}
 });
 it('preserves both formats through backup, working-state mutation, restore and restart',async()=>{
  db.close();const directory=fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(),'fox-receipt-identity-')));directories.push(directory);
  const file=path.join(directory,'fox.sqlite');db=openDatabase(file);
  db.prepare("UPDATE products SET selling_price_cents=100,purchase_cost_cents=50,track_inventory=0 WHERE id='KAFE-1'").run();
  installHistorical();const id=sale('M13'),doc=repo().document(id),before=rows('receipt_documents'),business=accounting(),html=renderReceipt(doc.payload);
  const backup=path.join(directory,'snapshot.sqlite');await createBackup(db,backup,'0.7.2-rc.4');sale('T1');expect(rows('receipt_documents')).toHaveLength(3);
  await replaceDatabase(db,backup,directory,'0.7.2-rc.4',()=>{});db=openDatabase(file);
  expect(rows('receipt_documents')).toEqual(before);expect(repo().document(id)).toEqual(doc);expect(JSON.parse(doc.json)).toMatchObject({tableCode:'M13',tableDisplayCode:'J11'});
  expect(renderReceipt(repo().document(id).payload)).toBe(html);expect(renderReceipt(repo().document(historical.order.id).payload)).toBe(historicalHtml());expect(accounting()).toEqual(business);
  expect(db.prepare('SELECT MAX(version) v FROM schema_migrations').get()).toEqual({v:6});
 });
});
