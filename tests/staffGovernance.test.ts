import {afterEach,it,expect} from 'vitest';import Database from 'better-sqlite3';
import {randomUUID} from 'node:crypto';import path from 'node:path';
import {governanceFixture,ownerPin,waiterPin} from './support/governance';
import {accepted} from './support/reliability';
import {IPC,FINANCE_IPC} from '../src/types/api';
import type {GovernanceRequest} from '../src/domain/governance';
import {createBackup,validateBackup} from '../electron/database/backups';
import {replaceDatabase} from '../electron/database/restore';
import {inspectDatabase} from '../electron/database/health';
import {withAuthority} from '../electron/main/authorization';
import {createReceiptService,PrintManager} from '../electron/receipts/manager';

const fixtures:Awaited<ReturnType<typeof governanceFixture>>[]=[];
afterEach(()=>{fixtures.splice(0).forEach(f=>f.cleanup());});
async function setup(){const t=await governanceFixture();fixtures.push(t);return t;}
function request(t:Awaited<ReturnType<typeof setup>>,action:GovernanceRequest['action'],extra:Partial<GovernanceRequest>={}):GovernanceRequest{return {requestId:randomUUID(),targetId:t.waiter,expectedRevision:1,action,currentPin:ownerPin,...extra};}
function raw(t:Awaited<ReturnType<typeof setup>>){const db=new Database(t.file,{fileMustExist:true});db.pragma('foreign_keys=ON');db.pragma('recursive_triggers=ON');return db;}

it('actual owner creates stable staff and exact secret-free audit; replay and stale revision fail',async()=>{
 const t=await setup(),id=randomUUID(),r=request(t,'CREATE',{targetId:id,expectedRevision:0,name:'New QA Waiter',role:'WAITER',permissions:['tables.read'],pin:waiterPin});t.tick();
 expect(await t.staff.governance.change(r)).toEqual({ok:true});const row=t.staff.governance.list().find(p=>p.id===id);expect(row).toMatchObject({revision:1,active:true,name:'New QA Waiter'});
 const audit=t.staff.governance.audit() as Record<string,unknown>[];expect(audit).toHaveLength(1);expect(audit[0]).toMatchObject({actor_id:t.owner,target_id:id,action:'CREATE',outcome:'SUCCEEDED',location_id:t.context.binding!.locationId});
 expect(JSON.stringify(audit)).not.toMatch(/58392617|78423916|verifier|salt|scrypt|"pin"|"credential"/);
 t.tick();await expect(t.staff.governance.change(r)).rejects.toThrow('REPLAY');
 t.tick();await expect(t.staff.governance.change(request(t,'STATUS',{targetId:id,expectedRevision:2,active:false}))).rejects.toThrow('REVISION');
 expect(t.staff.governance.list().find(p=>p.id===id)?.revision).toBe(1);
},15000);

it.each(['actorId','roleClaim','locationId','businessId','databasePath','credential','sessionGeneration'])('forged %s cannot enter governance/audit',async key=>{
 const t=await setup(),r={...request(t,'STATUS',{active:false}),[key]:'forged'};
 await expect(t.staff.governance.change(r)).rejects.toThrow('INPUT');expect(t.staff.governance.audit()).toHaveLength(0);expect(t.staff.governance.list().find(p=>p.id===t.waiter)?.active).toBe(true);
},15000);

it('WAITER and MANAGER cannot create/promote; role strings never grant authority',async()=>{
 const t=await setup(),other=t.openStaff();t.tick();expect(await other.login({staffId:t.waiter,pin:waiterPin})).toEqual({ok:true});
 await expect(other.governance.change(request(t,'CREATE',{targetId:randomUUID(),expectedRevision:0,name:'Forged',role:'OWNER',permissions:['staff.read','staff.create','staff.policy','staff.credentials','security.audit.read'],pin:ownerPin}))).rejects.toThrow('AUTH_DENIED');
 t.tick();await t.staff.governance.change(request(t,'POLICY',{role:'MANAGER',permissions:['tables.read','orders.read']}));
 expect(()=>other.authorization.admit(IPC.tables,[])).toThrow('AUTH_DENIED');
 t.tick();expect(await other.login({staffId:t.waiter,pin:waiterPin})).toEqual({ok:true});
 await expect(other.governance.change(request(t,'POLICY',{targetId:t.waiter,expectedRevision:2,role:'OWNER',permissions:['staff.read','staff.create','staff.policy','staff.credentials','security.audit.read']}))).rejects.toThrow('AUTH_DENIED');
},15000);

it('audit failure rolls back staff, request and revision; ordinary APIs cannot mutate audit history',async()=>{
 const t=await setup(),db=raw(t);try{
  db.exec("CREATE TRIGGER qa_audit_failure BEFORE INSERT ON staff_admin_audit BEGIN SELECT RAISE(ABORT,'QA injected audit failure'); END");
  t.tick();await expect(t.staff.governance.change(request(t,'STATUS',{active:false}))).rejects.toThrow('QA injected');
  expect(db.prepare('SELECT active,revision FROM staff WHERE id=?').get(t.waiter)).toEqual({active:1,revision:1});expect(db.prepare('SELECT count(*) n FROM staff_admin_requests').get()).toEqual({n:0});
  db.exec('DROP TRIGGER qa_audit_failure');t.tick();await t.staff.governance.change(request(t,'STATUS',{active:false}));
  expect(()=>db.exec('DELETE FROM staff_admin_audit')).toThrow();expect(()=>db.exec("UPDATE staff_admin_audit SET actor_name='forged'")).toThrow();expect(()=>db.exec('DELETE FROM staff_admin_requests')).toThrow();expect(()=>db.prepare('DELETE FROM staff WHERE id=?').run(t.owner)).toThrow();
 }finally{db.close();}
},15000);

it('step-up PIN, self-change/last-owner protection, concurrent requests and logout during KDF fail closed',async()=>{
 const t=await setup();t.tick();await expect(t.staff.governance.change(request(t,'STATUS',{currentPin:'99999999',active:false}))).rejects.toThrow('AUTH_DENIED');
 t.tick();await expect(t.staff.governance.change(request(t,'STATUS',{targetId:t.owner,active:false}))).rejects.toThrow('SELF_CHANGE');
 t.tick();const pending=t.staff.governance.change(request(t,'STATUS',{active:false}));
 await expect(t.staff.governance.change(request(t,'STATUS',{active:false}))).rejects.toThrow('BUSY');t.staff.logout();
 await expect(pending).rejects.toThrow('AUTH_DENIED');
 const db=raw(t);try{expect(db.prepare('SELECT active,revision FROM staff WHERE id=?').get(t.waiter)).toEqual({active:1,revision:1});}finally{db.close();}
},15000);

it('credential rotation, deactivate and controlled recovery invalidate every old session and persist',async()=>{
 const t=await setup(),other=t.openStaff();t.tick();await other.login({staffId:t.waiter,pin:waiterPin});const old=other.authorization.admit(IPC.completeOrder,[]);
 t.tick();await t.staff.governance.change(request(t,'CREDENTIAL_ROTATE',{pin:'67524819'}));expect(()=>old.assertCurrent()).toThrow('AUTH_DENIED');
 t.tick();expect(await other.login({staffId:t.waiter,pin:waiterPin})).toMatchObject({ok:false,code:'INVALID'});t.tick();expect(await other.login({staffId:t.waiter,pin:'67524819'})).toEqual({ok:true});
 t.tick();await t.staff.governance.change(request(t,'STATUS',{expectedRevision:2,active:false}));expect(()=>other.authorization.admit(IPC.tables,[])).toThrow('AUTH_DENIED');
 t.tick();expect(await other.login({staffId:t.waiter,pin:'67524819'})).toMatchObject({ok:false,code:'INVALID'});
 t.tick();await t.staff.governance.change(request(t,'RECOVER',{expectedRevision:3,pin:waiterPin}));
 const restarted=t.reopen();t.tick();expect(await restarted.login({staffId:t.waiter,pin:waiterPin})).toEqual({ok:true});
 expect(restarted.status().staff?.id).toBe(t.waiter);expect(()=>restarted.admin.update(t.waiter,{active:true})).toThrow('USE_GOVERNANCE');
},20000);

it('actual-service CASH is exactly once, audited in its transaction, with immutable receipts and isolated report/stock',async()=>{
 const t=await setup(),other=t.openStaff();t.tick();await other.login({staffId:t.waiter,pin:waiterPin});const db=t.context.database,s=t.services;
 function execute<T>(channel:string,args:readonly unknown[],fn:()=>T){other.authorization.admit(channel,args).assertCurrent();return other.authorization.execute!(channel,args,fn);}
 const add={tableId:t.f.tableId,productId:'p'};
 const workspace=accepted(execute(IPC.addProduct,[add],()=>s.orders.addProduct(add)));
 const orderId=workspace.order!.id,payment={orderId};
 const first=execute(IPC.completeOrder,[payment],()=>s.checkout.completeOrder(payment));expect(first.ok).toBe(true);
 const hashes=db.prepare('SELECT payload_hash FROM receipt_documents ORDER BY id').all();expect(hashes).toHaveLength(1);
 execute(IPC.completeOrder,[payment],()=>s.checkout.completeOrder(payment));
 expect(db.prepare('SELECT count(*) n FROM order_payments').get()).toEqual({n:1});expect(db.prepare("SELECT quantity FROM inventory_balances WHERE product_id='p'").get()).toEqual({quantity:999});
 expect(db.prepare('SELECT payload_hash FROM receipt_documents ORDER BY id').all()).toEqual(hashes);
 expect(()=>other.authorization.admit(FINANCE_IPC.report,[{}])).toThrow('AUTH_DENIED');expect(()=>other.authorization.admit(IPC.updateProduct,[{}])).toThrow('AUTH_DENIED');
 expect(db.prepare('SELECT count(*) n FROM security_operation_audit').get()).toEqual({n:2});
 const completedAudit=db.prepare("SELECT a.after_values FROM security_operation_audit a JOIN operation_attributions o ON a.attribution_id=o.id WHERE o.action='fox:orders:complete'").get() as {after_values:string};
 expect(JSON.parse(completedAudit.after_values)).toMatchObject({completedSales:1,stockUnits:999});
 db.exec("CREATE TRIGGER qa_operation_audit_failure BEFORE INSERT ON security_operation_audit BEGIN SELECT RAISE(ABORT,'QA operation audit'); END");
 try{expect(()=>execute(IPC.addProduct,[add],()=>s.orders.addProduct(add))).toThrow('QA operation audit');expect(db.prepare("SELECT count(*) n FROM orders WHERE status='OPEN'").get()).toEqual({n:0});}
 finally{db.exec('DROP TRIGGER qa_operation_audit_failure');}
 expect(inspectDatabase(db,true,'dynamic-v10')).toBe(10);
},15000);

it('old operational backup cannot revive staff; foreign restore rejected and destination remains intact',async()=>{
 const t=await setup(),file=path.join(t.f.directory,'older-schema10.sqlite');await createBackup(t.context.database,file,'0.7.2-rc.4');expect((await validateBackup(file)).schemaVersion).toBe(10);
 t.tick();await t.staff.governance.change(request(t,'STATUS',{active:false}));
 await replaceDatabase(t.context.database,file,t.context.directory,'0.7.2-rc.4',()=>t.context.retire());
 const restored=t.reopen();t.tick();expect(await restored.login({staffId:t.waiter,pin:waiterPin})).toMatchObject({ok:false,code:'INVALID'});
 t.tick();expect(await restored.login({staffId:t.owner,pin:ownerPin})).toEqual({ok:true});expect(restored.governance.list().find(p=>p.id===t.waiter)?.active).toBe(false);
 const b=await setup();const before=b.context.database.prepare('SELECT * FROM inventory_balances').all();
 await expect(replaceDatabase(b.context.database,file,b.context.directory,'0.7.2-rc.4',()=>b.context.retire())).rejects.toThrow();
 b.context.assertActive();expect(b.context.database.prepare('SELECT * FROM inventory_balances').all()).toEqual(before);expect(inspectDatabase(b.context.database,true,'dynamic-v10')).toBe(10);
},20000);

it('a limited legacy QA owner cannot remove the final fully capable administrator',async()=>{
 const t=await setup(),db=raw(t);try{db.prepare("UPDATE staff SET role='OWNER',permissions=?,revision=revision+1 WHERE id=?").run(JSON.stringify(['staff.read','staff.policy']),t.waiter);}finally{db.close();}
 const limited=t.openStaff();t.tick();expect(await limited.login({staffId:t.waiter,pin:waiterPin})).toEqual({ok:true});t.tick();
 await expect(limited.governance.change(request(t,'STATUS',{targetId:t.owner,currentPin:waiterPin,active:false}))).rejects.toThrow('LAST_ADMIN');
 expect(t.staff.governance.list().find(p=>p.id===t.owner)).toMatchObject({active:true,revision:1});
 const privateDb=raw(t);try{privateDb.prepare('UPDATE staff SET permissions=?,revision=revision+1 WHERE id=?').run(JSON.stringify(['staff.read','staff.credentials']),t.waiter);}finally{privateDb.close();}
 t.tick();expect(await limited.login({staffId:t.waiter,pin:waiterPin})).toEqual({ok:true});t.tick();
 await expect(limited.governance.change(request(t,'CREDENTIAL_ROTATE',{targetId:t.owner,currentPin:waiterPin,pin:'67524819'}))).rejects.toThrow('AUTH_DENIED');
 expect(t.staff.governance.list().find(p=>p.id===t.owner)?.revision).toBe(1);
},15000);

it('actual SQL rejects NULL actors, mismatched success, foreign keys and REPLACE attacks',async()=>{
 const t=await setup();t.tick();await t.staff.governance.change(request(t,'STATUS',{active:false}));const db=raw(t);
 try{
  const a=db.prepare('SELECT * FROM staff_admin_audit').get() as Record<string,string|number|null>;
  const insert=db.prepare('INSERT INTO staff_admin_audit VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)');
  for(const key of ['actor_id','actor_name','actor_revision','credential_version','session_generation']){
   const invalid={...a,id:randomUUID(),[key]:null};expect(()=>insert.run(...Object.values(invalid))).toThrow();
  }
  expect(()=>insert.run(...Object.values({...a,id:randomUUID(),correlation_id:randomUUID()}))).toThrow();
  expect(()=>db.prepare('INSERT OR REPLACE INTO staff_admin_audit VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)').run(...Object.values(a))).toThrow('Immutable');
  const r=db.prepare('SELECT * FROM staff_admin_requests').get() as Record<string,string|number>;
  expect(()=>db.prepare('INSERT OR REPLACE INTO staff_admin_requests VALUES (?,?,?,?,?,?,?,?,?,?,?,?)').run(...Object.values(r))).toThrow('Immutable');
  expect(()=>db.prepare('INSERT INTO staff_admin_requests VALUES (?,?,?,?,?,?,?,?,?,?,?,?)').run(...Object.values({...r,request_id:randomUUID(),target_id:randomUUID()}))).toThrow('FOREIGN KEY');
  expect(db.pragma('foreign_key_check')).toEqual([]);
 }finally{db.close();}
},15000);

it('external effects record cancelled/failed/unknown honestly; pending crash requests recover without replay',async()=>{
 const t=await setup();const execute=t.staff.authorization.execute!;
 expect(await execute('fox:data:backup',[],()=>Promise.resolve({ok:false,cancelled:true}))).toEqual({ok:false,cancelled:true});
 expect(execute('fox:receipts:save-settings',[{}],()=>({ok:false}))).toEqual({ok:false});
 await expect(execute('fox:receipts:test',[],()=>Promise.reject(Error('QA lost external response')))).rejects.toThrow();
 const db=raw(t);try{
  expect(db.prepare("SELECT outcome FROM security_external_audit WHERE phase='RESULT' ORDER BY rowid").all()).toEqual([{outcome:'CANCELLED'},{outcome:'FAILED'},{outcome:'UNKNOWN'}]);
  const row=db.prepare("SELECT * FROM security_external_audit WHERE phase='REQUEST' LIMIT 1").get() as Record<string,string|number>;
  const correlation=randomUUID();db.prepare('INSERT INTO security_external_audit VALUES (?,?,?,?,?,?,?,?,?,?,?,?)').run(...Object.values({...row,id:randomUUID(),correlation_id:correlation}));
  const restarted=t.reopen();expect(restarted.status().staff).toBeNull();
  expect(db.prepare("SELECT phase,outcome FROM security_external_audit WHERE correlation_id=? ORDER BY rowid").all(correlation)).toEqual([{phase:'REQUEST',outcome:'REQUESTED'},{phase:'RECOVERY',outcome:'UNKNOWN'}]);
  expect(()=>db.exec('DELETE FROM security_external_audit')).toThrow('Immutable');
 }finally{db.close();}
},15000);

it('printer settings and queued jobs have same-file atomic audit after async preflight',async()=>{
 const t=await setup(),db=t.context.database,repository=t.services.receipts;
 const adapter={list:async()=>[{deviceName:'QA',displayName:'QA',description:'Synthetic adapter',isDefault:true}],submit:async()=>{}};
 const manager=new PrintManager(repository,adapter);manager.stop();const receipts=createReceiptService(repository,adapter,manager);
 function invoke<T>(channel:string,args:readonly unknown[],operation:()=>T){const grant=t.staff.authorization.admit(channel,args);return withAuthority(grant,()=>t.staff.authorization.execute!(channel,args,operation));}
 const config={deviceName:'QA',autoPrint:false,paperWidth:80 as const,copies:1 as const};
 const initial=repository.settings();db.exec("CREATE TEMP TRIGGER qa_printer_audit_failure BEFORE INSERT ON security_operation_audit BEGIN SELECT RAISE(ABORT,'QA printer audit'); END");
 expect(await invoke(IPC.receiptSaveSettings,[config],()=>receipts.saveSettings(config))).toMatchObject({ok:false});expect(repository.settings()).toEqual(initial);
 db.exec('DROP TRIGGER qa_printer_audit_failure');expect(await invoke(IPC.receiptSaveSettings,[config],()=>receipts.saveSettings(config))).toMatchObject({ok:true,data:{saved:true}});
 db.exec("CREATE TEMP TRIGGER qa_queue_audit_failure BEFORE INSERT ON security_operation_audit BEGIN SELECT RAISE(ABORT,'QA queue audit'); END");
 expect(await invoke(IPC.receiptTest,[],()=>receipts.testPrint())).toMatchObject({ok:false});expect(db.prepare('SELECT count(*) n FROM receipt_print_jobs').get()).toEqual({n:0});db.exec('DROP TRIGGER qa_queue_audit_failure');
 expect(await invoke(IPC.receiptTest,[],()=>receipts.testPrint())).toMatchObject({ok:true});expect(db.prepare('SELECT count(*) n FROM receipt_print_jobs').get()).toEqual({n:1});
 expect(db.prepare('SELECT count(*) n FROM security_operation_audit').get()).toEqual({n:2});expect(db.prepare('SELECT count(*) n FROM order_payments').get()).toEqual({n:0});
},15000);
