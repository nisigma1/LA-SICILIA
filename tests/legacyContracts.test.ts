import {afterEach,describe,expect,it,vi} from 'vitest';
import Database from 'better-sqlite3';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {migrations,migrate} from '../electron/database/migrations';
import {openDatabase} from '../electron/database/connection';
import {inspectDatabase} from '../electron/database/health';
import {seed} from '../electron/database/seed';
import {createBackup,validateBackup} from '../electron/database/backups';
import {replaceDatabase} from '../electron/database/restore';
import {createReceiptRepository,receiptHash,validatePayload} from '../electron/receipts/repository';
import {tableDisplayCode} from '../src/presentation/tableIdentity';
import {FLOOR_PLAN_BY_CODE,FLOOR_VIEWBOX} from '../src/presentation/floorPlan';
import {accepted,configure,services,sale,snapshot,assertAll,independentFinance} from './support/reliability';
import baseline from './fixtures/u1-legacy-contract.json';
import historical from './fixtures/lot3-historical-receipt.json';
import type {ReceiptPayload} from '../src/domain/receipts';

const databases:Database.Database[]=[],directories:string[]=[];
const keep=(db:Database.Database)=>{databases.push(db);return db;};
const root=()=>{const directory=fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(),'fox-u1-')));directories.push(directory);return directory;};
const hash=(s:string|Buffer)=>createHash('sha256').update(s).digest('hex');
type Ddl={type:string;name:string;tbl_name:string;sql:string};
const normalizeSchema=(rows:Ddl[])=>rows.map(row=>({...row,sql:row.sql.replace(/\s+/g,'')}));
const schema=(db:Database.Database)=>normalizeSchema(db.prepare("SELECT type,name,tbl_name,sql FROM sqlite_schema WHERE name NOT LIKE 'sqlite_%' ORDER BY type,name").all() as Ddl[]);
// Only SQL captured from the unmodified c218c23 source constructs this reference.
function legacy(version:number,filename=':memory:') {
 const db=keep(new Database(filename));db.pragma('foreign_keys=ON');
 db.exec('CREATE TABLE schema_migrations(version INTEGER PRIMARY KEY,applied_at TEXT NOT NULL) STRICT');
 for(const m of baseline.versions.filter(m=>m.version<=version)){db.exec(m.sql);db.prepare('INSERT INTO schema_migrations VALUES (?,?)').run(m.version,'2026-10-18T00:00:00.000Z');}
 return db;
}
function installHistorical(db:Database.Database){
 for(const [table,records] of [['orders',[{...historical.order,status:'OPEN',closed_at:null,sale_number:null}]],['order_items',historical.items],['order_payments',[historical.payment]]] as const){
  for(const row of records){const keys=Object.keys(row);db.prepare(`INSERT INTO ${table} (${keys.join(',')}) VALUES (${keys.map(()=>'?').join(',')})`).run(...Object.values(row));}
 }
 db.prepare('UPDATE orders SET status=?,closed_at=?,sale_number=? WHERE id=?').run(historical.order.status,historical.order.closed_at,historical.order.sale_number,historical.order.id);
 const row=historical.document,keys=Object.keys(row);db.prepare(`INSERT INTO receipt_documents (${keys.join(',')}) VALUES (${keys.map(()=>'?').join(',')})`).run(...Object.values(row));
}
afterEach(()=>{
 vi.doUnmock('../src/domain/definitions');vi.restoreAllMocks();vi.resetModules();
 for(const db of databases.splice(0))if(db.open)db.close();
 for(const directory of directories.splice(0)){if(path.dirname(directory)!==fs.realpathSync.native(os.tmpdir())||!path.basename(directory).startsWith('fox-u1-'))throw Error('Unsafe U1 cleanup');fs.rmSync(directory,{recursive:true,force:true});}
});

describe('U1 historical schema contracts',()=>{
 it('M01 fresh schema preserves exact SQL bytes, DDL, indexes, triggers, FKs and user_version',()=>{
  const db=keep(openDatabase(':memory:'));
  expect(migrations.map(m=>({version:m.version,sql:m.sql,sqlSha256:hash(m.sql)}))).toEqual(baseline.versions.map(({version,sql,sqlSha256})=>({version,sql,sqlSha256})));
  expect(schema(db)).toEqual(normalizeSchema(baseline.versions.at(-1)!.schema));expect(db.pragma('user_version',{simple:true})).toBe(0);
  for(const detail of baseline.details){expect(db.pragma(`table_info(${detail.name})`)).toEqual(detail.columns);expect(db.pragma(`foreign_key_list(${detail.name})`)).toEqual(detail.foreignKeys);expect(db.pragma(`index_list(${detail.name})`)).toEqual(detail.indexes);}
  expect(inspectDatabase(db,true)).toBe(6);expect(migrations.map(m=>m.version)).toEqual([1,2,3,4,5,6]);
 });
 it.each([1,2,3,4,5,6])('M02 captured schema %i upgrades with unchanged OPEN items, custom settings and inventory',version=>{
  const filename=path.join(root(),'fox.sqlite'),old=legacy(version,filename);seed(old);
  old.prepare("INSERT INTO settings VALUES ('u1_custom','synthetic')").run();
  old.prepare("UPDATE products SET selling_price_cents=9876,purchase_cost_cents=NULL,track_inventory=1 WHERE id='KAFE-1'").run();
  old.prepare("UPDATE inventory_balances SET quantity=12.5 WHERE product_id='KAFE-1'").run();
  old.prepare("INSERT INTO orders(id,table_id,status,created_at,updated_at) VALUES ('u1-open','M13','OPEN','2026-01-01','2026-01-01')").run();
  old.prepare("INSERT INTO order_items VALUES ('u1-item','u1-open','KAFE-1','Synthetic historical item',2,9876,NULL,'2026-01-01')").run();
  const items=old.prepare('SELECT * FROM order_items').all(),balances=old.prepare('SELECT * FROM inventory_balances').all(),products=old.prepare('SELECT * FROM products').all();old.close();
  const db=keep(openDatabase(filename));expect(schema(db)).toEqual(normalizeSchema(baseline.versions.at(-1)!.schema));expect(inspectDatabase(db,true)).toBe(6);
  expect(db.prepare('SELECT * FROM order_items').all()).toEqual(items);expect(db.prepare('SELECT * FROM inventory_balances').all()).toEqual(balances);expect(db.prepare('SELECT * FROM products').all()).toEqual(products);
  expect(db.prepare("SELECT table_id,status FROM orders WHERE id='u1-open'").get()).toEqual({table_id:'M13',status:'OPEN'});expect(db.prepare("SELECT value FROM settings WHERE key='u1_custom'").get()).toEqual({value:'synthetic'});
  if(version<6){const directory=path.join(path.dirname(filename),'backups');const file=fs.readdirSync(directory).find(f=>f.endsWith('.sqlite'))!;const copy=keep(new Database(path.join(directory,file),{readonly:true}));expect(inspectDatabase(copy,true)).toBe(version);}
 });
 it('M03 future runtime definitions cannot alter migration SQL or reject the existing schema',async()=>{
  vi.resetModules();vi.doMock('../src/domain/definitions',async importOriginal=>({...await importOriginal<typeof import('../src/domain/definitions')>(),SERVICE_POSITIONS:[{code:'FUTURE-1',area:'MAIN',sortOrder:1,physicalSlotId:'future'}],CANONICAL_SERVICE_POSITION_CODES:['FUTURE-1'],CATEGORIES:[{id:'FUTURE',name:'Future',sortOrder:1}]}));
  const future=await import('../electron/database/migrations');expect(future.migrations.map(m=>m.sql)).toEqual(baseline.versions.map(m=>m.sql));
  const {inspectDatabase:inspectFuture}=await import('../electron/database/health');expect(inspectFuture(legacy(6),true)).toBe(6);
 });
 it('M04 permits exactly the 27 canonical codes and original area relationships',()=>{
  const db=keep(new Database(':memory:'));migrate(db);const insert=db.prepare("INSERT INTO cafe_tables(id,code,area,sort_order,created_at,updated_at) VALUES (?,?,?,1,'now','now')");
  for(const p of baseline.positions)insert.run(p.code,p.code,p.area);
  for(const code of ['M0','M14','SH5','T11','B1','J11','FUTURE-1'])expect(()=>insert.run(code,code,'MAIN')).toThrow(/CHECK/);
  db.prepare("DELETE FROM cafe_tables WHERE code='M13'").run();expect(()=>insert.run('M13','M13','TERRACE')).toThrow(/CHECK/);insert.run('M13','M13','MAIN');
 });
 it('M05 preserves the five literal category CHECK values independently of defaults',()=>{
  const db=keep(new Database(':memory:'));migrate(db);const insert=db.prepare('INSERT INTO categories VALUES (?,?,1)');for(const id of ['KAFE','CAJ','PIJE','UJE','ALKOOL'])insert.run(id,id);
  for(const id of ['FUTURE','kafe','','COFFEE'])expect(()=>insert.run(id,id)).toThrow(/CHECK/);
 });
 it('M06 interrupted existing migration rolls back DDL and leaves original data and backup',()=>{
  const filename=path.join(root(),'fox.sqlite'),old=legacy(5,filename);seed(old);const before=snapshot(old);old.close();const migration=migrations[5]!,sql=migration.sql;
  try{migration.sql=sql+'\nINVALID INJECTED INTERRUPTION;';expect(()=>openDatabase(filename)).toThrow();}finally{migration.sql=sql;}
  const failed=keep(new Database(filename));expect(snapshot(failed)).toEqual(before);expect(schema(failed)).toEqual(normalizeSchema(baseline.versions[4]!.schema));failed.close();
  const backups=path.join(path.dirname(filename),'backups'),backup=fs.readdirSync(backups).find(f=>f.endsWith('.sqlite'))!;
  const protectedDb=keep(new Database(path.join(backups,backup),{readonly:true}));expect(inspectDatabase(protectedDb,true)).toBe(5);expect(snapshot(protectedDb)).toEqual(before);protectedDb.close();
  expect(inspectDatabase(keep(openDatabase(filename)),true)).toBe(6);
 });
 it('M07 a failed pre-migration backup prevents any upgrade',()=>{
  const directory=root(),filename=path.join(directory,'fox.sqlite'),old=legacy(5,filename);seed(old);const before=snapshot(old);old.close();fs.writeFileSync(path.join(directory,'backups'),'blocked');
  expect(()=>openDatabase(filename)).toThrow();const db=keep(new Database(filename,{readonly:true}));expect(snapshot(db)).toEqual(before);expect(schema(db)).toEqual(normalizeSchema(baseline.versions[4]!.schema));
 });
 it('M08 rejects unsupported future schema without downgrade or blank recreation',()=>{
  const filename=path.join(root(),'fox.sqlite'),old=legacy(6,filename);seed(old);old.prepare('INSERT INTO schema_migrations VALUES (7,?)').run('future');old.close();const before=fs.readFileSync(filename);
  expect(()=>openDatabase(filename)).toThrow(/SCHEMA_VERSION/);expect(fs.readFileSync(filename)).toEqual(before);
 });
 it('M09 corrupt existing file remains byte-identical after explicit failure',()=>{
  const filename=path.join(root(),'fox.sqlite'),bytes=Buffer.alloc(1024,0x7f);fs.writeFileSync(filename,bytes);expect(()=>openDatabase(filename)).toThrow();expect(fs.readFileSync(filename)).toEqual(bytes);
 });
 it('M10 repeated startup preserves every row, historical receipt byte/hash, accounting and OPEN work',()=>{
  const filename=path.join(root(),'fox.sqlite');let db=legacy(6,filename);seed(db);installHistorical(db);configure(db,100,50,200);sale(db,'T1',3);accepted(services(db).orders.addProduct({tableId:'M13',productId:'KAFE-1'}));
  const before=snapshot(db),finance=independentFinance(db);assertAll(db);db.close();
  for(let i=0;i<3;i++){db=keep(openDatabase(filename));expect(snapshot(db)).toEqual(before);expect(independentFinance(db)).toEqual(finance);assertAll(db);expect(createReceiptRepository(db).document(historical.order.id).json).toBe(historical.document.payload_json);db.close();}
 });
 it('preserves pilot catalog, all labels and exact geometry including diagonal J11',()=>{
  const db=keep(openDatabase(':memory:'));expect(db.prepare('SELECT id,name,category_id,active,selling_price_cents,purchase_cost_cents,track_inventory,low_stock_threshold FROM products ORDER BY id').all()).toEqual(baseline.catalog);
  expect(db.prepare('SELECT * FROM categories ORDER BY sort_order').all()).toEqual(baseline.categories);expect(db.prepare('SELECT id,code,area,sort_order FROM cafe_tables ORDER BY sort_order').all()).toEqual(baseline.positions);
  expect(Object.fromEntries(baseline.positions.map(p=>[p.code,tableDisplayCode(p.code)]))).toEqual(baseline.labels);expect(FLOOR_PLAN_BY_CODE).toEqual(baseline.floor);expect(FLOOR_VIEWBOX).toEqual(baseline.viewBox);expect(FLOOR_PLAN_BY_CODE.M13).toMatchObject({area:'TERRACE',rotation:45});
 });
 it('receipt v1 snapshot validation remains strict and independent of future live identity definitions',async()=>{
  const p:ReceiptPayload={...JSON.parse(historical.document.payload_json),tableDisplayCode:'B5'};validatePayload(p);
  vi.resetModules();vi.doMock('../src/domain/definitions',async importOriginal=>({...await importOriginal<typeof import('../src/domain/definitions')>(),CANONICAL_SERVICE_POSITION_CODES:['FUTURE-1']}));
  const reader=await import('../electron/receipts/repository');expect(()=>reader.validatePayload(p)).not.toThrow();
  for(const tableCode of ['FUTURE-1','B5','M14'])expect(()=>reader.validatePayload({...p,tableCode})).toThrow();for(const tableDisplayCode of ['B13','J12','B05','<script>'])expect(()=>reader.validatePayload({...p,tableDisplayCode})).toThrow();
  expect(receiptHash(historical.document.payload_json)).toBe(historical.document.payload_hash);expect(()=>reader.validatePayload({...p,totalCents:p.totalCents+1})).toThrow();
 });
 it('captured pilot history survives backup/restore with zero financial, cash, stock and receipt drift',async()=>{
  const directory=root(),filename=path.join(directory,'fox.sqlite');let db=legacy(6,filename);seed(db);installHistorical(db);configure(db,100,50,200);sale(db,'M13',2);assertAll(db);
  const before=snapshot(db),finance=independentFinance(db),cash=services(db).finance.cashPreview({openingCents:0}),backup=path.join(directory,'golden.sqlite');await createBackup(db,backup,'0.7.2-rc.4');expect((await validateBackup(backup)).schemaVersion).toBe(6);
  sale(db,'T1');await replaceDatabase(db,backup,directory,'0.7.2-rc.4',()=>{});db=keep(openDatabase(filename));expect(snapshot(db)).toEqual(before);expect(independentFinance(db)).toEqual(finance);expect(services(db).finance.cashPreview({openingCents:0})).toEqual(cash);assertAll(db);
  expect(createReceiptRepository(db).document(historical.order.id)).toMatchObject({json:historical.document.payload_json,hash:historical.document.payload_hash});
 });
});
