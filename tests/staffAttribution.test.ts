import {afterEach,expect,it,vi} from 'vitest';
import Database from 'better-sqlite3';
import {randomUUID} from 'node:crypto';
import {dynamicFixture} from './support/dynamic';
import {openQaStaff,provisionQaStaffStore} from '../electron/security/staffSession';
import {IPC} from '../src/types/api';
import {inspectDatabase} from '../electron/database/health';
import {openDatabase} from '../electron/database/connection';
import {createBackup} from '../electron/database/backups';
import {replaceDatabase} from '../electron/database/restore';
import {accepted,assertDatabaseIntegrity,assertCashInvariants,assertInventoryInvariants,snapshot} from './support/reliability';
import fs from 'node:fs';import os from 'node:os';import path from 'node:path';
const fixtures:ReturnType<typeof dynamicFixture>[]=[],sessions:ReturnType<typeof openQaStaff>[]=[];
afterEach(()=>{sessions.splice(0).forEach(s=>s.close());fixtures.splice(0).forEach(f=>f.cleanup());});
async function fixture(){const f=dynamicFixture('Staff',1,'dynamic-v9');fixtures.push(f);const id=randomUUID();await provisionQaStaffStore(f.ctx,[{id,name:'Waiter QA',role:'WAITER',pin:'58392617',permissions:['orders.write','checkout.cash']}]);const s=openQaStaff(f.ctx);sessions.push(s);expect(await s.login({staffId:id,pin:'58392617'})).toMatchObject({ok:true});return {f,s,id};}
it('CASH and immutable actor attribution commit together; retry cannot reassign the actor',async()=>{
 const {f,s,id}=await fixture(),order=accepted(f.s.orders.addProduct({tableId:f.tableId,productId:'p'})).order!;
 const grant=s.authorization.admit(IPC.completeOrder,[]);const invoke=()=>s.authorization.execute!(IPC.completeOrder,[{orderId:order.id}],()=>f.s.checkout.completeOrder({orderId:order.id}));
 expect(invoke()).toMatchObject({ok:true});const doc=f.s.receipts.document(order.id);
 expect(f.db.prepare('SELECT actor_id,resource_id FROM operation_attributions').all()).toEqual([{actor_id:id,resource_id:order.id}]);
 expect(invoke()).toMatchObject({ok:false,code:'ALREADY_COMPLETED'});expect(f.db.prepare('SELECT count(*) n FROM operation_attributions').get()).toEqual({n:1});
 expect(()=>f.db.exec('DELETE FROM operation_attributions')).toThrow('Immutable');expect(()=>f.db.exec("UPDATE operation_attributions SET actor_name='Another'")).toThrow('Immutable');
 const stored=f.db.prepare('SELECT * FROM operation_attributions').get() as Record<string,string|number>;
 expect(()=>f.db.prepare('INSERT OR REPLACE INTO operation_attributions VALUES (?,?,?,?,?,?,?,?,?)').run(...Object.values(stored))).toThrow('Immutable');
 s.logout();expect(()=>grant.assertCurrent()).toThrow('AUTH_DENIED');expect(f.s.receipts.document(order.id)).toEqual(doc);assertDatabaseIntegrity(f.db);assertCashInvariants(f.db);assertInventoryInvariants(f.db);
},15000);
it('attribution failure rolls back payment, receipt and stock and permits safe retry',async()=>{
 const {f,s}=await fixture(),order=accepted(f.s.orders.addProduct({tableId:f.tableId,productId:'p'})).order!,before=snapshot(f.db);
 f.db.exec("CREATE TEMP TRIGGER fail_actor BEFORE INSERT ON operation_attributions BEGIN SELECT RAISE(ABORT,'QA_AUDIT_FAILED'); END");
 const invoke=()=>s.authorization.execute!(IPC.completeOrder,[{orderId:order.id}],()=>f.s.checkout.completeOrder({orderId:order.id}));
 expect(invoke).toThrow('QA_AUDIT_FAILED');expect(snapshot(f.db)).toEqual(before);
 f.db.exec('DROP TRIGGER fail_actor');expect(invoke()).toMatchObject({ok:true});assertDatabaseIntegrity(f.db);assertCashInvariants(f.db);assertInventoryInvariants(f.db);
},15000);
it('logout before the outer commit rolls back and cannot attribute to a replacement',async()=>{
 const {f,s}=await fixture(),order=accepted(f.s.orders.addProduct({tableId:f.tableId,productId:'p'})).order!,before=snapshot(f.db);
 expect(()=>s.authorization.execute!(IPC.completeOrder,[],()=>{const r=f.s.checkout.completeOrder({orderId:order.id});s.logout();return r;})).toThrow('AUTH_DENIED');
 expect(snapshot(f.db)).toEqual(before);assertDatabaseIntegrity(f.db);assertCashInvariants(f.db);assertInventoryInvariants(f.db);
},15000);
it('schema 9 is additive; historical schema 8 cannot be silently opened as 9',()=>{
 const a=openDatabase(':memory:',undefined,{initialization:'empty',profile:'dynamic-v8'}),b=openDatabase(':memory:',undefined,{initialization:'empty',profile:'dynamic-v9'});
 try{const objects=(db:typeof a)=>db.prepare("SELECT name,sql FROM sqlite_schema WHERE name NOT LIKE 'sqlite_%' AND name NOT LIKE 'operation_%' ORDER BY name").all();expect(objects(b)).toEqual(objects(a));expect(inspectDatabase(a,true,'dynamic-v8')).toBe(8);expect(inspectDatabase(b,true,'dynamic-v9')).toBe(9);}finally{a.close();b.close();}
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'fox-staff-schema-')),file=path.join(root,'fox.sqlite'),old=openDatabase(file,undefined,{initialization:'empty',profile:'dynamic-v8'});old.close();
 try{expect(()=>openDatabase(file,undefined,{initialization:'empty',profile:'dynamic-v9'})).toThrow('SCHEMA_VERSION');const db=openDatabase(file,undefined,{initialization:'empty',profile:'dynamic-v8'});expect(inspectDatabase(db,true,'dynamic-v8')).toBe(8);db.close();}finally{fs.rmSync(root,{recursive:true,force:true});}
});
it('schema 9 rejects another cafe backup without changing cash, stock, receipts or actor history',async()=>{
 const a=await fixture(),b=await fixture(),file=path.join(a.f.directory,'foreign.sqlite');await createBackup(a.f.db,file,'0.7.2-rc.4');
 const before=snapshot(b.f.db);await expect(replaceDatabase(b.f.db,file,b.f.ctx.directory,'0.7.2-rc.4',()=>b.f.ctx.retire())).rejects.toThrow('OWNERSHIP');
 expect(snapshot(b.f.db)).toEqual(before);expect(b.f.db.open).toBe(true);expect(inspectDatabase(b.f.db,true,'dynamic-v9')).toBe(9);
},15000);
it('failure during new-profile schema 9 DDL rolls back the entire additive contract',()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'fox-staff-failed-schema-')),file=path.join(root,'fox.sqlite'),exec=Database.prototype.exec;
 const spy=vi.spyOn(Database.prototype,'exec').mockImplementation(function(this:Database.Database,sql:string){const result=exec.call(this,sql);if(sql.includes('CREATE TABLE operation_attributions'))throw Error('QA_SCHEMA9_INTERRUPTED');return result;});
 try{expect(()=>openDatabase(file,undefined,{initialization:'empty',profile:'dynamic-v9'})).toThrow('QA_SCHEMA9_INTERRUPTED');spy.mockRestore();
  const db=openDatabase(file,undefined,{initialization:'empty',profile:'dynamic-v8'});try{expect(inspectDatabase(db,true,'dynamic-v8')).toBe(8);expect(db.prepare("SELECT name FROM sqlite_master WHERE name='operation_attributions'").get()).toBeUndefined();}finally{db.close();}
  expect(()=>openDatabase(file,undefined,{initialization:'empty',profile:'dynamic-v9'})).toThrow('SCHEMA_VERSION');
 }finally{spy.mockRestore();fs.rmSync(root,{recursive:true,force:true});}
});
