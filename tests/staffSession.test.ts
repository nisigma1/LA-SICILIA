import {afterEach,expect,it} from 'vitest';
import {randomUUID} from 'node:crypto';
import fs from 'node:fs';import path from 'node:path';
import {dynamicFixture} from './support/dynamic';
import {openQaStaff,provisionQaStaffStore} from '../electron/security/staffSession';
import {IPC,FINANCE_IPC} from '../src/types/api';
import {createBackup} from '../electron/database/backups';
import {replaceDatabase} from '../electron/database/restore';
const fixtures:ReturnType<typeof dynamicFixture>[]=[];
const opened:ReturnType<typeof openQaStaff>[]=[];
afterEach(()=>{opened.splice(0).forEach(s=>s.close());fixtures.splice(0).forEach(f=>f.cleanup());});
async function setup(cash=true,idleMs=900000){
 const f=dynamicFixture();fixtures.push(f);const id=randomUUID();
 await provisionQaStaffStore(f.ctx,[{id,name:'QA Staff',role:'WAITER',permissions:['tables.read','orders.read','orders.write',...(cash?['checkout.cash' as const]:[])],pin:'58392617'}]);
 let wall=1000000,mono=0;
 const options={idleMs,wall:()=>wall,monotonic:()=>mono};const s=openQaStaff(f.ctx,options);opened.push(s);
 return {f,id,s,options,tick:(ms:number)=>{wall+=ms;mono+=ms;},rollback:()=>{wall-=600000;}};
}
it('real local credential creates a limited principal; logout revokes its captured grant',async()=>{
 const t=await setup();expect(()=>t.s.authorization.admit(IPC.tables,[])).toThrow('AUTH_DENIED');
 expect(await t.s.login({staffId:t.id,pin:'58392617'})).toMatchObject({ok:true});
 const grant=t.s.authorization.admit(IPC.completeOrder,[]);expect(grant.operatorId).toBe(t.id);
 expect(()=>t.s.authorization.admit(FINANCE_IPC.report,[])).toThrow('AUTH_DENIED');
 expect(JSON.stringify(t.s.status())).not.toMatch(/verifier|salt|58392617/);
 t.s.logout();expect(()=>grant.assertCurrent()).toThrow('AUTH_DENIED');
},10000);
it('WAITER does not imply checkout.cash and forged role/session input is rejected',async()=>{
 const t=await setup(false);await expect(t.s.login({staffId:t.id,pin:'58392617',role:'OWNER'})).rejects.toThrow('AUTH_INPUT');
 await t.s.login({staffId:t.id,pin:'58392617'});expect(()=>t.s.authorization.admit(IPC.completeOrder,[])).toThrow('AUTH_DENIED');
},10000);
it.each([300000,900000])('monotonic inactivity expires at %i even when wall clock rolls back',async idle=>{
 const t=await setup(true,idle);await t.s.login({staffId:t.id,pin:'58392617'});const grant=t.s.authorization.admit(IPC.tables,[]);
 t.rollback();t.tick(idle);expect(()=>grant.assertCurrent()).toThrow('AUTH_DENIED');expect(t.s.status().state).toBe('EXPIRED');
},10000);
it('attempt reservation survives restart and rollback; a concurrent attempt cannot run another KDF',async()=>{
 const t=await setup();const pending=t.s.login({staffId:t.id,pin:'58392618'});
 expect(await t.s.login({staffId:t.id,pin:'58392617'})).toMatchObject({ok:false,code:'BUSY'});
 expect(await pending).toMatchObject({ok:false,code:'INVALID'});t.s.close();t.rollback();
 const s=openQaStaff(t.f.ctx,t.options);opened.push(s);
 expect(await s.login({staffId:t.id,pin:'58392617'})).toMatchObject({ok:false,code:'DELAY'});
},10000);
it('logout during KDF cannot install a late authenticated principal',async()=>{
 const t=await setup(),pending=t.s.login({staffId:t.id,pin:'58392617'});t.s.logout();
 expect(await pending).toMatchObject({ok:false,code:'CANCELLED'});expect(()=>t.s.authorization.admit(IPC.tables,[])).toThrow('AUTH_DENIED');
},10000);
it('revocation and downgrade invalidate captured authority and survive a reopen',async()=>{
 const t=await setup();await t.s.login({staffId:t.id,pin:'58392617'});const old=t.s.authorization.admit(IPC.completeOrder,[]);
 t.s.admin.update(t.id,{role:'MANAGER',permissions:['tables.read']});expect(()=>old.assertCurrent()).toThrow('AUTH_DENIED');
 t.tick(1000);await t.s.login({staffId:t.id,pin:'58392617'});expect(()=>t.s.authorization.admit(IPC.completeOrder,[])).toThrow('AUTH_DENIED');
 t.s.admin.update(t.id,{active:false});t.s.close();const s=openQaStaff(t.f.ctx,t.options);opened.push(s);t.tick(1000);
 expect(await s.login({staffId:t.id,pin:'58392617'})).toMatchObject({ok:false,code:'INVALID'});
},10000);
it('missing credential store never creates a blank store or owner',async()=>{
 const t=await setup();t.s.close();const file=path.join(t.f.directory,'fox-staff-security.sqlite');fs.renameSync(file,file+'.held');
 expect(()=>openQaStaff(t.f.ctx,t.options)).toThrow('STAFF_STORE_MISSING');expect(fs.existsSync(file)).toBe(false);
},10000);
it('an older operational backup does not restore revoked access or attempts',async()=>{
 const t=await setup(),file=path.join(t.f.directory,'older.sqlite');await createBackup(t.f.db,file,'0.7.2-rc.4');
 await t.s.login({staffId:t.id,pin:'58392617'});const grant=t.s.authorization.admit(IPC.tables,[]);
 t.s.admin.update(t.id,{active:false});t.s.close();
 await replaceDatabase(t.f.db,file,t.f.ctx.directory,'0.7.2-rc.4',()=>t.f.ctx.retire());
 expect(()=>grant.assertCurrent()).toThrow('AUTH_DENIED');
 const ctx=t.f.reopen(),s=openQaStaff(ctx,t.options);opened.push(s);t.tick(2000);
 expect(s.status().state).toBe('UNAUTHENTICATED');expect(await s.login({staffId:t.id,pin:'58392617'})).toMatchObject({ok:false,code:'INVALID'});
},15000);
it('a copied credential store cannot authorize a different signed location',async()=>{
 const a=await setup();a.s.close();const b=dynamicFixture();fixtures.push(b);
 fs.copyFileSync(path.join(a.f.directory,'fox-staff-security.sqlite'),path.join(b.directory,'fox-staff-security.sqlite'));
 expect(()=>openQaStaff(b.ctx)).toThrow('STAFF_BINDING');
},10000);
it('retired location cannot install the result of an in-flight credential check',async()=>{
 const t=await setup(),pending=t.s.login({staffId:t.id,pin:'58392617'});t.f.ctx.retire();
 expect(await pending).toMatchObject({ok:false,code:'UNAVAILABLE'});expect(()=>t.s.authorization.admit(IPC.tables,[])).toThrow('AUTH_DENIED');
},10000);
it('fifth failed attempt escalates and success cannot erase a device reservation',async()=>{
 const t=await setup();for(let n=0;n<6;n++){t.tick(2000);expect(await t.s.login({staffId:t.id,pin:'58392618'})).toMatchObject({ok:false,code:'INVALID'});}
 expect(await t.s.login({staffId:t.id,pin:'58392617'})).toMatchObject({ok:false,code:'DELAY'});
 t.tick(61000);expect(await t.s.login({staffId:t.id,pin:'58392617'})).toMatchObject({ok:true});t.s.logout();
 expect(await t.s.login({staffId:t.id,pin:'58392617'})).toMatchObject({ok:false,code:'DELAY'});
},15000);
it('credential rotation invalidates the old session and never restores the old PIN',async()=>{
 const t=await setup();await t.s.login({staffId:t.id,pin:'58392617'});const grant=t.s.authorization.admit(IPC.tables,[]);
 await t.s.admin.rotatePin(t.id,'73915824');expect(()=>grant.assertCurrent()).toThrow('AUTH_DENIED');t.tick(2000);
 expect(await t.s.login({staffId:t.id,pin:'58392617'})).toMatchObject({ok:false,code:'INVALID'});t.tick(2000);
 expect(await t.s.login({staffId:t.id,pin:'73915824'})).toMatchObject({ok:true});
},15000);

it('records local authentication, reauthentication and permission-check latency without weakening policy',async()=>{
 const t=await setup(),loginStart=performance.now();await t.s.login({staffId:t.id,pin:'58392617'});const loginMs=performance.now()-loginStart;
 const samples:number[]=[];for(let n=0;n<500;n++){const start=performance.now();t.s.authorization.admit(IPC.tables,[]).assertCurrent();samples.push(performance.now()-start);}
 t.s.logout();t.tick(2000);const switchStart=performance.now();await t.s.login({staffId:t.id,pin:'58392617'});const reauthenticationMs=performance.now()-switchStart;
 samples.sort((a,b)=>a-b);fs.mkdirSync('outputs/universal-u4b2',{recursive:true});fs.writeFileSync('outputs/universal-u4b2/staff-service-performance.json',JSON.stringify({loginMs,reauthenticationMs,permissionP50Ms:samples[250],permissionP95Ms:samples[475],samples:500,includesSQLiteCredentialAndPolicyReads:true,includesRealKdf:true,reauthenticationSameIdentity:true,excludesRetryWait:true}));
 expect(t.s.status().state).toBe('AUTHENTICATED');
},15000);
