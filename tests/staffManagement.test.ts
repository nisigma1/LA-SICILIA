import {afterEach,expect,it} from 'vitest';
import Database from 'better-sqlite3';
import {randomUUID} from 'node:crypto';
import path from 'node:path';
import {createBackup} from '../electron/database/backups';
import {replaceDatabase} from '../electron/database/restore';
import {qaStaffPermissions} from '../src/domain/qaStaffPolicy';
import {knownPermission} from '../electron/main/permissions';
import {governanceFixture,ownerPin,waiterPin} from './support/governance';
import type {GovernanceRequest} from '../src/domain/governance';
const fixtures:Awaited<ReturnType<typeof governanceFixture>>[]=[];
afterEach(()=>fixtures.splice(0).forEach(t=>t.cleanup()));
async function setup(){const t=await governanceFixture();fixtures.push(t);return t;}
const caps=['tables.read','orders.read','orders.write','checkout.cash','catalog.read'];
function command(t:Awaited<ReturnType<typeof setup>>,extra:Partial<GovernanceRequest>):GovernanceRequest{return {requestId:randomUUID(),targetId:t.waiter,expectedRevision:1,currentPin:ownerPin,action:'POLICY',role:'WAITER',permissions:caps,...extra};}
it('renames presentation through existing POLICY without changing identity, credential or historical attribution',async()=>{
 const t=await setup(),d=new Database(t.file,{fileMustExist:true});try{
  const before=d.prepare('SELECT * FROM staff WHERE id=?').get(t.waiter) as Record<string,unknown>;t.tick();
  await t.staff.governance.change(command(t,{name:'Kamarieri Arben'}));
  const after=d.prepare('SELECT * FROM staff WHERE id=?').get(t.waiter) as Record<string,unknown>;
  expect(after).toEqual({...before,name:'Kamarieri Arben',revision:2,updated_at:after.updated_at});
  const audit=t.staff.governance.audit() as Record<string,unknown>[];
  expect(audit[0]).toMatchObject({actor_id:t.owner,target_id:t.waiter,action:'POLICY',outcome:'SUCCEEDED'});
  expect(JSON.parse(audit[0]!.before_values as string).name).toBe('QA Waiter');
  expect(JSON.parse(audit[0]!.after_values as string).name).toBe('Kamarieri Arben');
  expect(d.pragma('foreign_key_check')).toEqual([]);expect(d.pragma('integrity_check')).toEqual([{integrity_check:'ok'}]);
 }finally{d.close();}
},15000);
it('shared provisional templates use real capabilities, default CASH off and never give staff governance to MANAGER/WAITER',()=>{
 for(const role of ['OWNER','MANAGER','WAITER'] as const){const p=qaStaffPermissions(role,false);expect(p.every(knownPermission)).toBe(true);expect(p).not.toContain('checkout.cash');expect(qaStaffPermissions(role,true)).toContain('checkout.cash');
  if(role!=='OWNER'){expect(p.some(v=>v.startsWith('staff.')||v==='security.audit.read'||v==='reports.financial.read'||v==='catalog.cost.write')).toBe(false);}
 }
});
it('a bound owner cannot administer the other café even with its genuine target identity',async()=>{
 const a=await setup(),b=await setup();a.tick();await expect(a.staff.governance.change(command(a,{targetId:b.waiter,name:'Foreign edit'}))).rejects.toThrow('REVISION');
 expect(b.staff.governance.list().find(p=>p.id===b.waiter)).toMatchObject({name:'QA Waiter',revision:1,active:true});
 expect(a.staff.governance.list().some(p=>p.id===b.waiter)).toBe(false);
},20000);
it('competing administrators cannot concurrently deactivate all administrative authority',async()=>{
 const t=await setup(),secondId=randomUUID();t.tick();await t.staff.governance.change(command(t,{action:'CREATE',targetId:secondId,expectedRevision:0,name:'Second owner',role:'OWNER',permissions:qaStaffPermissions('OWNER',false),pin:waiterPin}));
 const second=t.openStaff();t.tick();expect(await second.login({staffId:secondId,pin:waiterPin})).toEqual({ok:true});
 const deactivate=(targetId:string,pin:string)=>({requestId:randomUUID(),targetId,expectedRevision:1,currentPin:pin,action:'STATUS' as const,active:false});
 t.tick();const a=t.staff.governance.change(deactivate(secondId,ownerPin));t.tick();const b=second.governance.change(deactivate(t.owner,waiterPin));
 const results=await Promise.allSettled([a,b]);expect(results.filter(r=>r.status==='fulfilled')).toHaveLength(1);
 const d=new Database(t.file,{fileMustExist:true});try{expect(d.prepare("SELECT count(*) n FROM staff WHERE role='OWNER' AND active=1").get()).toEqual({n:1});expect(d.pragma('foreign_key_check')).toEqual([]);}finally{d.close();}
},20000);
it('older operational restore cannot revive an old credential while the worker remains active',async()=>{
 const t=await setup(),file=path.join(t.f.directory,'before-credential-reset.sqlite');await createBackup(t.context.database,file,'0.7.2-rc.4');
 t.tick();const reset=command(t,{action:'CREDENTIAL_ROTATE',pin:'67524819'});delete reset.role;delete reset.permissions;await t.staff.governance.change(reset);
 await replaceDatabase(t.context.database,file,t.context.directory,'0.7.2-rc.4',()=>t.context.retire());const s=t.reopen();t.tick();
 expect(await s.login({staffId:t.waiter,pin:waiterPin})).toMatchObject({ok:false,code:'INVALID'});t.tick();expect(await s.login({staffId:t.waiter,pin:'67524819'})).toEqual({ok:true});
},20000);
it('failed audit rolls back a combined name/role update and its request',async()=>{
 const t=await setup(),d=new Database(t.file,{fileMustExist:true});try{
  d.exec("CREATE TRIGGER qa_b4_audit_failure BEFORE INSERT ON staff_admin_audit BEGIN SELECT RAISE(ABORT,'B4 injected audit failure'); END");t.tick();
  await expect(t.staff.governance.change(command(t,{name:'Changed',role:'MANAGER'}))).rejects.toThrow('B4 injected');
  expect(d.prepare('SELECT name,role,revision FROM staff WHERE id=?').get(t.waiter)).toEqual({name:'QA Waiter',role:'WAITER',revision:1});
  expect(d.prepare('SELECT count(*) n FROM staff_admin_requests').get()).toEqual({n:0});
 }finally{d.close();}
},15000);
it.each(['A\nB','A\u0000B','   ','x'.repeat(81)])('rejects invalid display names without persisting them (%j)',async name=>{
 const t=await setup();t.tick();await expect(t.staff.governance.change(command(t,{name}))).rejects.toThrow('INPUT');
 expect(t.staff.governance.list().find(p=>p.id===t.waiter)).toMatchObject({name:'QA Waiter',revision:1});
},15000);
it('repeated deactivation with a new request does not churn revision; original retry has one committed audit',async()=>{
 const t=await setup(),r=command(t,{action:'STATUS',active:false});delete r.role;delete r.permissions;t.tick();await t.staff.governance.change(r);
 t.tick();await expect(t.staff.governance.change(r)).rejects.toThrow('REPLAY');
 t.tick();await expect(t.staff.governance.change({...r,requestId:randomUUID(),expectedRevision:2})).rejects.toThrow('NO_CHANGE');
 expect(t.staff.governance.list().find(p=>p.id===t.waiter)).toMatchObject({active:false,revision:2});
 const successes=(t.staff.governance.audit() as Record<string,unknown>[]).filter(a=>a.outcome==='SUCCEEDED');expect(successes).toHaveLength(1);
},15000);
it('a pending rename loses authority on logout and cannot adopt a later operator',async()=>{
 const t=await setup();t.tick();const pending=t.staff.governance.change(command(t,{name:'Late rename'}));t.staff.logout();
 await expect(pending).rejects.toThrow('AUTH_DENIED');t.tick();await t.staff.login({staffId:t.owner,pin:ownerPin});
 expect(t.staff.governance.list().find(p=>p.id===t.waiter)).toMatchObject({name:'QA Waiter',revision:1});
},15000);
it('stable staff identities survive restart and a renamed waiter authenticates only with its existing verifier',async()=>{
 const t=await setup();t.tick();await t.staff.governance.change(command(t,{name:'Arben'}));const s=t.reopen();t.tick();
 expect(await s.login({staffId:t.waiter,pin:waiterPin})).toEqual({ok:true});expect(s.status().staff).toMatchObject({id:t.waiter,name:'Arben'});
},15000);
