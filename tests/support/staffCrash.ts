import fs from 'node:fs';import path from 'node:path';import assert from 'node:assert/strict';
import Database from 'better-sqlite3';
import {openOperationalContext} from '../../electron/main/localOperationalContext';
import {openQaStaff} from '../../electron/security/staffSession';
import {createRepositories} from '../../electron/database/repositories';
import {createOrderService} from '../../electron/database/orders';
import {createCheckoutService} from '../../electron/database/checkout';
import {IPC} from '../../src/types/api';
import {inspectDatabase} from '../../electron/database/health';
async function run(){
 const [root,phase,mode]=process.argv.slice(2) as [string,string,string],ids=JSON.parse(fs.readFileSync(path.join(root,'staff-qa-ids.json'),'utf8')) as {waiter:string;table:string};
 const ctx=openOperationalContext(root,'0.7.2-rc.4'),db=ctx.database;
 if(phase==='reservation'&&mode==='crash'){
  const fixture=new Database(path.join(root,'fox-staff-security.sqlite'));fixture.prepare('INSERT INTO attempts VALUES (?,20,0,0)').run(ids.waiter);fixture.close();
 }
 const staff=openQaStaff(ctx),stop=()=>{console.log('STAFF_CRASH_READY');Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0);};
 try{
  if(mode==='recover'){
   assert.equal(staff.status().state,'UNAUTHENTICATED');
   if(phase==='reservation'){const result=await staff.login({staffId:ids.waiter,pin:process.env.FOX_QA_WAITER_SECRET!});assert.equal(result.ok,false);if(!result.ok)assert.equal(result.code,'DELAY');}
   else{const n=(db.prepare('SELECT count(*) n FROM order_payments').get() as {n:number}).n;assert.equal(n,phase==='precommit'?0:1);
    assert.equal((db.prepare("SELECT quantity n FROM inventory_balances WHERE product_id='qa-coffee'").get() as {n:number}).n,phase==='precommit'?200:199);
    const actors=db.prepare("SELECT actor_id FROM operation_attributions WHERE action='fox:orders:complete'").all() as {actor_id:string}[];assert.deepEqual(actors,phase==='precommit'?[]:[{actor_id:ids.waiter}]);
    assert.equal((db.prepare('SELECT count(*) n FROM receipt_documents').get() as {n:number}).n,n);
   }
   assert.equal(inspectDatabase(db,true,'dynamic-v9'),9);assert.deepEqual(db.pragma('foreign_key_check'),[]);console.log(JSON.stringify({phase,passed:true,restartLocked:true,integrity:true,actorAtomicity:true}));return;
  }
  if(phase==='reservation'){void staff.login({staffId:ids.waiter,pin:process.env.FOX_QA_WAITER_SECRET!});stop();return;}
  assert.equal((await staff.login({staffId:ids.waiter,pin:process.env.FOX_QA_WAITER_SECRET!})).ok,true);
  const orders=createOrderService(db,createRepositories(db)),checkout=createCheckoutService(db,orders),input={tableId:ids.table,productId:'qa-coffee'};
  staff.authorization.admit(IPC.addProduct,[input]);const open=staff.authorization.execute!(IPC.addProduct,[input],()=>orders.addProduct(input));if(!open.ok||!open.data.order)throw Error('Crash OPEN fixture');
  const request={orderId:open.data.order.id};staff.authorization.admit(IPC.completeOrder,[request]);
  staff.authorization.execute!(IPC.completeOrder,[request],()=>{const result=checkout.completeOrder(request);assert.equal(result.ok,true);if(phase==='precommit')stop();return result;});stop();
 }finally{staff.close();ctx.close();}
}
void run().catch(()=>{console.error('Synthetic staff crash oracle failed');process.exitCode=1;});
