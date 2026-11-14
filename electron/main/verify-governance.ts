import {app,dialog,type BrowserWindow} from 'electron';
import assert from 'node:assert/strict';import fs from 'node:fs';import path from 'node:path';import {randomUUID} from 'node:crypto';
import type {LocalOperationalContext} from './localOperationalContext';
import type {openQaStaff} from '../security/staffSession';
import {inspectDatabase} from '../database/health';
export async function verifyGovernance(window:BrowserWindow,root:string,context:LocalOperationalContext,staff:ReturnType<typeof openQaStaff>,errors:readonly string[]){
 const idsFile=path.join(root,'governance-qa-ids.json'),ids=JSON.parse(fs.readFileSync(idsFile,'utf8')) as {owner:string;table:string;waiter?:string};
 const js=(code:string)=>window.webContents.executeJavaScript(code),pause=(ms:number)=>new Promise(r=>setTimeout(r,ms));
 const until=async(code:string)=>{for(let i=0;i<240;i++){if(await js(code))return;await pause(25);}throw Error('Governance QA UI condition');};
 const login=async(id:string,pin:string)=>{for(let i=0;i<8;i++){const r=await js(`fox.staff.login(${JSON.stringify({staffId:id,pin})})`);if(r.ok)return;if(r.code!=='DELAY')throw Error('Governance QA login');await pause(r.retryAfterMs+10);}throw Error('Governance QA throttle');};
 const reject=async(code:string,reason='AUTH_DENIED')=>assert.equal(await js(`(${code}).then(()=>false,e=>String(e).includes(${JSON.stringify(reason)}))`),true);
 const ownerPin=process.env.FOX_QA_OWNER_SECRET!,waiterPin=process.env.FOX_QA_WAITER_SECRET!,rotated=process.env.FOX_QA_ROTATED_SECRET!;
 const timings:Record<string,number>={};const db=context.database;assert.equal(context.profile,'dynamic-v10');assert.equal(staff.status().state,'UNAUTHENTICATED');await until('!!document.querySelector("#staff-pin")');
 assert.equal((await js('fox.staff.status()')).state,'UNAUTHENTICATED');
 if(ids.waiter){
  await pause(1100);assert.equal((await js(`fox.staff.login(${JSON.stringify({staffId:ids.waiter,pin:rotated})})`)).ok,false);
  await login(ids.owner,ownerPin);const roster=await js('fox.governance.list()');assert.equal(roster.find((r:{id:string})=>r.id===ids.waiter).active,false);
  assert.equal((await js('fox.finance.report({period:"ALL"})')).sales.summary.salesCents,100);assert.equal(inspectDatabase(db,true,'dynamic-v10'),10);assert.deepEqual(errors,[]);
  fs.writeFileSync(path.join(root,'governance-restart.json'),JSON.stringify({passed:true,noAutoLogin:true,revocationPreserved:true,salesCents:100,integrity:true}));return;
 }
 await reject('fox.governance.list()');
 // Actual React login + management UI, with masked native keyboard entry.
 await js('document.querySelector("#staff-pin").focus()');await window.webContents.insertText(ownerPin);await js('document.querySelector(".staff-login form").requestSubmit()');await until('!!document.querySelector(".staff-operator")');
 await js('Array.from(document.querySelectorAll("nav button")).find(b=>b.textContent==="Punonjësit").click()');await until('!!document.querySelector(".staff-management input")');
 await js('document.querySelector(".staff-management input:not([type])").focus()');await window.webContents.insertText('Kamarieri i ri QA');
 await js('document.querySelector(".staff-management input[type=checkbox]").click();document.querySelector(".staff-management input[type=password]").focus()');await window.webContents.insertText(waiterPin);
 await js('Array.from(document.querySelectorAll(".staff-management button")).find(b=>b.textContent==="Shto punonjës").click()');
 await js('Array.from(document.querySelectorAll(".staff-management input[type=password]")).at(-1).focus()');await window.webContents.insertText(ownerPin);
 await pause(1100);await js('Array.from(document.querySelectorAll(".staff-management button")).find(b=>b.textContent==="Konfirmo").click()');await until('document.querySelector(".staff-management [role=status]")?.textContent==="Ndryshimi u ruajt."');
 const listingStart=performance.now(),created=(await js('fox.governance.list()')).find((r:{name:string})=>r.name==='Kamarieri i ri QA');timings.staffListingMs=performance.now()-listingStart;assert.ok(created);ids.waiter=created.id;fs.writeFileSync(idsFile,JSON.stringify(ids));
 fs.writeFileSync(path.join(root,'governance-management.png'),(await window.webContents.capturePage()).toPNG());
 await reject(`fox.governance.change(${JSON.stringify({requestId:randomUUID(),targetId:created.id,expectedRevision:1,action:'STATUS',active:false,currentPin:ownerPin,actorId:ids.owner})})`,'INPUT');
 await window.webContents.debugger.attach('1.3');await window.webContents.debugger.sendCommand('Network.enable');await window.webContents.debugger.sendCommand('Network.emulateNetworkConditions',{offline:true,latency:0,downloadThroughput:0,uploadThroughput:0});
 await js('fox.staff.logout()');await login(created.id,waiterPin);await until('!!document.querySelector(".staff-operator")');await reject('fox.governance.list()');await reject('fox.finance.report({period:"ALL"})');await reject('fox.products.update({id:"p",purchaseCostCents:1})');
 const started=performance.now(),order=await js(`fox.orders.addProduct(${JSON.stringify({tableId:ids.table,productId:'p'})})`);assert.equal(order.ok,true);
 const payment={orderId:order.data.order.id};assert.equal((await js(`fox.orders.completeOrder(${JSON.stringify(payment)})`)).ok,true);assert.equal((await js(`fox.orders.completeOrder(${JSON.stringify(payment)})`)).code,'ALREADY_COMPLETED');const checkoutMs=performance.now()-started;
 const receipt=db.prepare('SELECT payload_hash,payload_json FROM receipt_documents').all();assert.equal(receipt.length,1);
 assert.equal((db.prepare("SELECT quantity n FROM inventory_balances WHERE product_id='p'").get() as {n:number}).n,199);
 assert.equal((db.prepare('SELECT count(*) n FROM security_operation_audit').get() as {n:number}).n,2);
 await js('fox.staff.logout()');await login(ids.owner,ownerPin);
 const report=await js('fox.finance.report({period:"ALL"})');assert.equal(report.sales.summary.salesCents,100);assert.equal(report.sales.summary.costCents,50);
 const backup=path.join(root,'older-operational.sqlite');dialog.showSaveDialog=async()=>({canceled:false,filePath:backup});assert.equal((await js('fox.data.backup()')).ok,true);
 const mutate=async(action:string,revision:number,fields:object)=>{await pause(1100);const start=performance.now(),result=await js(`fox.governance.change(${JSON.stringify({requestId:randomUUID(),targetId:created.id,expectedRevision:revision,currentPin:ownerPin,action,...fields})})`);timings[action+'Ms']=performance.now()-start;return result;};
 assert.equal((await mutate('POLICY',1,{role:'MANAGER',permissions:['tables.read','orders.read']})).ok,true);
 assert.equal((await mutate('CREDENTIAL_ROTATE',2,{pin:rotated})).ok,true);
 await js('fox.staff.logout()');await pause(1100);assert.equal((await js(`fox.staff.login(${JSON.stringify({staffId:created.id,pin:waiterPin})})`)).ok,false);await login(created.id,rotated);await reject('fox.governance.list()');await reject('fox.finance.report({period:"ALL"})');
 await js('fox.staff.logout()');await login(ids.owner,ownerPin);assert.equal((await mutate('STATUS',3,{active:false})).ok,true);
 const audit=await js('fox.governance.audit()');assert.equal(audit.filter((r:{outcome:string})=>r.outcome==='SUCCEEDED').length,4);assert.ok(audit.every((r:{actor_id:string})=>r.actor_id===ids.owner));assert.doesNotMatch(JSON.stringify(audit),/verifier|salt|scrypt|"pin"/);assert.ok(!JSON.stringify(audit).includes(ownerPin)&&!JSON.stringify(audit).includes(waiterPin)&&!JSON.stringify(audit).includes(rotated));
 assert.deepEqual(db.prepare('SELECT payload_hash,payload_json FROM receipt_documents').all(),receipt);assert.equal(inspectDatabase(db,true,'dynamic-v10'),10);assert.deepEqual(errors,[]);await window.webContents.debugger.detach();
 dialog.showMessageBox=async()=>({response:1,checkboxChecked:false});app.relaunch=()=>{};
 dialog.showOpenDialog=async()=>({canceled:false,filePaths:[process.env.FOX_QA_FOREIGN_BACKUP!]});assert.equal((await js('fox.data.restore()')).ok,false);context.assertActive();assert.deepEqual(db.prepare('SELECT payload_hash,payload_json FROM receipt_documents').all(),receipt);
 dialog.showOpenDialog=async()=>({canceled:false,filePaths:[backup]});assert.equal((await js('fox.data.restore()')).ok,true);
 fs.writeFileSync(path.join(root,'governance-first.json'),JSON.stringify({passed:true,guiCreate:true,offline:true,ownerActor:true,realCashExactlyOnce:true,stock:199,salesCents:100,costCents:50,receiptUnchanged:true,foreignRestoreDenied:true,ownedRestore:true,checkoutMs,timings,administrationSuccesses:4}));
}
