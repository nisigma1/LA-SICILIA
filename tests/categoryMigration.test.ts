import {it,expect} from 'vitest';
import {randomUUID} from 'node:crypto';
import {governanceFixture} from './support/governance';
import {snapshot,accepted,assertDatabaseIntegrity,assertCashInvariants,assertInventoryInvariants} from './support/reliability';
import {categoryMigrationSql} from '../electron/database/schema11';
import {categoryKeyV1} from '../src/domain/categories';

it('CAT-02 gate: rebuilds only the category parent with FK ON and preserves realistic legacy category IDs, financial rows, OPEN orders and receipts',async()=>{
 const f=await governanceFixture();try{
  const db=f.context.database,s=f.services;
  for(const [id,name,order] of [['KAFE','Kafe',1],['CAJ','Çaj',2],['UJE','Ujë',3],['ALKOOL','Alkool',4]] as const)db.prepare('INSERT INTO categories VALUES(?,?,?)').run(id,name,order);
  const completed=accepted(s.orders.addProduct({tableId:f.f.tableId,productId:'p'})).order!;expect(s.checkout.completeOrder({orderId:completed.id})).toMatchObject({ok:true});
  accepted(s.orders.addProduct({tableId:f.f.tableId,productId:'p'}));
  const before=snapshot(db),objects=db.prepare("SELECT type,name,tbl_name,sql FROM sqlite_master WHERE name NOT LIKE 'sqlite_%' AND tbl_name<>'categories' ORDER BY name").all();
  db.function('fox_category_key_v1',{deterministic:true},categoryKeyV1);
  db.transaction(()=>{
   db.pragma('defer_foreign_keys=ON');expect(db.pragma('foreign_keys',{simple:true})).toBe(1);
   db.exec(categoryMigrationSql);expect(db.pragma('foreign_key_check')).toEqual([]);
  }).immediate();
  const after=snapshot(db);for(const name of Object.keys(before).filter(n=>n!=='categories'))expect(after[name]).toEqual(before[name]);
  expect(db.prepare('SELECT id,name,sort_order FROM categories ORDER BY rowid').all()).toEqual(before.categories);
  expect(db.prepare("SELECT type,name,tbl_name,sql FROM sqlite_master WHERE name NOT LIKE 'sqlite_%' AND tbl_name<>'categories' AND name NOT IN ('product_active_category_insert','product_active_category_update') ORDER BY name").all()).toEqual(objects);
  const id=randomUUID();db.prepare('INSERT INTO categories(id,name,sort_order) VALUES(?,?,?)').run(id,'Ushqim',5);
  expect(()=>db.prepare('INSERT INTO categories(id,name,sort_order) VALUES(?,?,?)').run(randomUUID(),' USHQIM ',6)).toThrow();
  expect(()=>db.prepare('DELETE FROM categories WHERE id=?').run(id)).toThrow();
  assertDatabaseIntegrity(db);assertCashInvariants(db);assertInventoryInvariants(db);
 }finally{f.cleanup();}
},15000);

it('CAT-02 gate: interruption or normalization conflict rolls back the complete table rebuild without disabling FKs',async()=>{
 const f=await governanceFixture();try{
  const db=f.context.database;db.function('fox_category_key_v1',{deterministic:true},categoryKeyV1);
  const before=snapshot(db),ddl=db.prepare('SELECT name,sql FROM sqlite_master ORDER BY name').all();
  expect(()=>db.transaction(()=>{db.pragma('defer_foreign_keys=ON');db.exec(categoryMigrationSql);throw Error('CAT02_BEFORE_COMMIT');}).immediate()).toThrow('CAT02_BEFORE_COMMIT');
  expect(snapshot(db)).toEqual(before);expect(db.prepare('SELECT name,sql FROM sqlite_master ORDER BY name').all()).toEqual(ddl);expect(db.pragma('foreign_keys',{simple:true})).toBe(1);
  db.prepare('INSERT INTO categories VALUES(?,?,?)').run('KAFE',' synthetic GOVERNANCE ',1);
  const conflict=snapshot(db);
  expect(()=>db.transaction(()=>{db.pragma('defer_foreign_keys=ON');db.exec(categoryMigrationSql);}).immediate()).toThrow();
  expect(snapshot(db)).toEqual(conflict);expect(db.pragma('foreign_key_check')).toEqual([]);
 }finally{f.cleanup();}
},15000);
