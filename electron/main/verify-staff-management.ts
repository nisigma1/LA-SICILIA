import {app,dialog,type BrowserWindow} from 'electron';
import assert from 'node:assert/strict';import fs from 'node:fs';import path from 'node:path';import {randomUUID} from 'node:crypto';
import type {LocalOperationalContext} from './localOperationalContext';
import type {openQaStaff} from '../security/staffSession';
import type {StaffSummary} from '../../src/domain/governance';
import {inspectDatabase} from '../database/health';
import {staffUiDriver} from './verify-staff-ui';
export async function verifyStaffManagement(window:BrowserWindow,root:string,context:LocalOperationalContext,staff:ReturnType<typeof openQaStaff>,errors:readonly string[]){
 const file=path.join(root,'governance-qa-ids.json'),ids=JSON.parse(fs.readFileSync(file,'utf8')) as {owner:string;table:string;waiter?:string};
 const db=context.database,js=(code:string)=>window.webContents.executeJavaScript(code),pause=(ms:number)=>new Promise(r=>setTimeout(r,ms));
 const until=async(code:string)=>{for(let i=0;i<240;i++){if(await js(code))return;await pause(25);}throw Error('Staff management UI condition: '+code);};
 const click=async(label:string)=>{await js(`(()=>{const b=Array.from(document.querySelectorAll('.staff-management button')).find(b=>b.textContent===${JSON.stringify(label)});if(!b||b.disabled)throw Error('Staff button unavailable');b.click();})()`);};
 const text=async(selector:string,value:string)=>{await js(`(()=>{const e=document.querySelector(${JSON.stringify(selector)});if(!e||e.disabled)throw Error('Staff input unavailable');e.focus();e.select();})()`);await window.webContents.insertText(value);};
 const denied=async(code:string,reason='AUTH_DENIED')=>assert.equal(await js(`(${code}).then(()=>false,e=>String(e).includes(${JSON.stringify(reason)}))`),true);
 const ui=staffUiDriver(window),login=ui.login,logout=ui.logout;
 const ownerPin=process.env.FOX_QA_OWNER_SECRET!,waiterPin=process.env.FOX_QA_WAITER_SECRET!,rotated=process.env.FOX_QA_ROTATED_SECRET!;
 const timings:Record<string,number>={},memoryStart=process.memoryUsage(),resourcesStart=process.resourceUsage();
 const roster=()=>js('fox.governance.list()') as Promise<StaffSummary[]>;
 assert.equal(staff.status().state,'UNAUTHENTICATED');await until('!!document.querySelector("#staff-pin")');
 if(ids.waiter){
  await login(ids.owner,ownerPin);await ui.management();const person=(await roster()).find(p=>p.id===ids.waiter)!;assert.deepEqual({name:person.name,active:person.active,role:person.role,revision:person.revision},{name:'Arben QA',active:false,role:'MANAGER',revision:5});
  await logout();await pause(1100);assert.equal((await js(`fox.staff.login(${JSON.stringify({staffId:ids.waiter,pin:rotated})})`)).ok,false);await login(ids.owner,ownerPin);await ui.management();
  assert.equal((await js('fox.finance.report({period:"ALL"})')).sales.summary.salesCents,100);assert.equal(inspectDatabase(db,true,'dynamic-v10'),10);assert.deepEqual(errors,[]);
  fs.writeFileSync(path.join(root,'staff-management-restart.json'),JSON.stringify({passed:true,noAutoLogin:true,staffRevision:5,revocationRetained:true,salesCents:100,integrity:true,foreignKeys:db.pragma('foreign_key_check')}));return;
 }
 await denied('fox.governance.list()');await text('#staff-pin',ownerPin);await js('document.querySelector(".staff-login form").requestSubmit()');await until('!!document.querySelector(".staff-operator")');
 await window.webContents.debugger.attach('1.3');await window.webContents.debugger.sendCommand('Network.enable');await window.webContents.debugger.sendCommand('Network.emulateNetworkConditions',{offline:true,latency:0,downloadThroughput:0,uploadThroughput:0});
 const management=async()=>{await until('document.querySelector(".staff-operator>span")?.textContent==="Pronari QA"');await js('Array.from(document.querySelectorAll("nav button")).find(b=>b.textContent==="Punonjësit").click()');await until('!!document.querySelector("[data-staff-name]:not(:disabled)")');};
 const confirm=async(label:string,key:string)=>{await click(label);await until('!!document.querySelector("[data-staff-confirm-pin]")');await text('[data-staff-confirm-pin]',ownerPin);await pause(1100);const start=performance.now();await click('Konfirmo');await until('document.querySelector(".staff-management [role=status]")?.textContent==="Ndryshimi u ruajt."');timings[key]=performance.now()-start;await until('!document.querySelector("[data-staff-confirm-pin]")');};
 await management();await text('[data-staff-name]','Kamarieri QA');await text('[data-staff-pin]',waiterPin);await js('document.querySelector("[data-staff-cash]").click()');await confirm('Shto punonjës','createMs');
 const start=performance.now(),created=(await roster()).find(p=>p.name==='Kamarieri QA')!;timings.listMs=performance.now()-start;assert.ok(created);ids.waiter=created.id;fs.writeFileSync(file,JSON.stringify(ids));
 await text('[data-staff-name]','Arben QA');await confirm('Ruaj rolin dhe të drejtat','renameMs');assert.equal((await roster()).find(p=>p.id===created.id)?.id,created.id);
 // Accessible roster/confirmation/history checks at actual emulated viewports.
 for(const [width,height] of [[1366,768],[1024,768],[1920,1080]]){window.setContentSize(width!,height!);await pause(150);assert.equal(await js('document.documentElement.scrollWidth<=innerWidth'),true);assert.equal(await js('Array.from(document.querySelectorAll(".staff-management button")).every(b=>b.getBoundingClientRect().height>=44)'),true);fs.writeFileSync(path.join(root,`staff-management-${width}.png`),(await window.webContents.capturePage()).toPNG());}
 window.setContentSize(1366,768);
 let switchStart=performance.now();await logout();await login(created.id,waiterPin);await until('document.querySelector(".staff-operator>span")?.textContent==="Arben QA"');timings.operatorSwitchMs=performance.now()-switchStart;
 assert.equal(await js('!!document.querySelector("[data-nav=reports]")'),false);await denied('fox.governance.list()');await denied('fox.finance.report({period:"ALL"})');await denied('fox.products.update({id:"p",purchaseCostCents:1})');
 const orderStart=performance.now();await until(`!!document.querySelector('[data-position-id="${ids.table}"]')`);await js(`document.querySelector('[data-position-id="${ids.table}"]').dispatchEvent(new MouseEvent('click',{bubbles:true}))`);await until('!!document.querySelector("[data-order-product=p]")');await js('document.querySelector("[data-order-product=p]").click()');await until('!!document.querySelector("[data-open-checkout]:not(:disabled)")');timings.orderEntryMs=performance.now()-orderStart;
 const open=await js(`fox.orders.getForTable(${JSON.stringify(ids.table)})`),payment={orderId:open.order.id};
 const checkoutStart=performance.now();await js('document.querySelector("[data-open-checkout]").click()');await until('!!document.querySelector("[data-confirm-payment]")');await js('document.querySelector("[data-confirm-payment]").click()');await until('!document.querySelector("[data-confirm-payment]")');timings.checkoutMs=performance.now()-checkoutStart;
 assert.equal((await js(`fox.orders.completeOrder(${JSON.stringify(payment)})`)).code,'ALREADY_COMPLETED');assert.equal((db.prepare('SELECT count(*) n FROM order_payments').get() as {n:number}).n,1);assert.equal((db.prepare("SELECT quantity n FROM inventory_balances WHERE product_id='p'").get() as {n:number}).n,199);
 const receipts=db.prepare('SELECT payload_json,payload_hash FROM receipt_documents').all();assert.equal(receipts.length,1);assert.equal((db.prepare("SELECT actor_id FROM operation_attributions WHERE action='fox:orders:complete'").get() as {actor_id:string}).actor_id,created.id);assert.equal((db.prepare("SELECT purchase_cost_cents n FROM products WHERE id='p'").get() as {n:number}).n,50);
 await logout();await login(ids.owner,ownerPin);const report=await js('fox.finance.report({period:"ALL"})');assert.equal(report.sales.summary.salesCents,100);assert.equal(report.sales.summary.costCents,50);
 const backup=path.join(root,'older-operational.sqlite');dialog.showSaveDialog=async()=>({canceled:false,filePath:backup});assert.equal((await js('fox.data.backup()')).ok,true);
 await management();await js(`document.querySelector('[data-staff-id="${created.id}"]').click()`);await until('document.querySelector("[data-staff-name]")?.value==="Arben QA"');
 await js('(()=>{const e=document.querySelector("[data-staff-role]");e.value="MANAGER";e.dispatchEvent(new Event("change",{bubbles:true}));})()');await confirm('Ruaj rolin dhe të drejtat','roleChangeMs');
 await text('[data-staff-pin]',rotated);
 const original=staff.governance.change;staff.governance.change=async input=>{await original(input);throw Error('QA_RESPONSE_LOST_AFTER_COMMIT');};
 try{await confirm('Ndrysho PIN-in','resetWithLostResponseMs');}finally{staff.governance.change=original;}
 assert.equal((await roster()).find(p=>p.id===created.id)?.revision,4);
 await click('Çaktivizo');await until('!!document.querySelector("[data-staff-confirm-pin]")');await logout();await until('!!document.querySelector("#staff-pin")');assert.equal(await js('!!document.querySelector("[data-staff-confirm-pin]")'),false);
 await login(ids.owner,ownerPin);await management();await js(`document.querySelector('[data-staff-id="${created.id}"]').click()`);await confirm('Çaktivizo','deactivateMs');
 await js(`document.querySelector('[data-staff-id="${ids.owner}"]').click()`);assert.equal(await js('Array.from(document.querySelectorAll(".staff-management button")).find(b=>b.textContent==="Çaktivizo").disabled'),true);
 await pause(1100);await denied(`fox.governance.change(${JSON.stringify({requestId:randomUUID(),targetId:ids.owner,expectedRevision:1,currentPin:ownerPin,action:'STATUS',active:false})})`,'SELF_CHANGE');
 const audit=await js('fox.governance.audit()');assert.equal(audit.filter((e:{outcome:string})=>e.outcome==='SUCCEEDED').length,5);assert.ok(audit.every((e:{actor_id:string})=>e.actor_id===ids.owner));for(const secret of [ownerPin,waiterPin,rotated])assert.ok(!JSON.stringify(audit).includes(secret));assert.doesNotMatch(JSON.stringify(audit),/verifier|salt|scrypt|"pin"/);
 await js('document.querySelector(".staff-history").open=true');await pause(100);fs.writeFileSync(path.join(root,'staff-management-history.png'),(await window.webContents.capturePage()).toPNG());
 await logout();await pause(1100);assert.equal((await js(`fox.staff.login(${JSON.stringify({staffId:created.id,pin:rotated})})`)).ok,false);await login(ids.owner,ownerPin);
 assert.equal(inspectDatabase(db,true,'dynamic-v10'),10);assert.deepEqual(db.pragma('foreign_key_check'),[]);assert.deepEqual(db.prepare('SELECT payload_json,payload_hash FROM receipt_documents').all(),receipts);assert.deepEqual(errors,[]);await window.webContents.debugger.detach();
 dialog.showMessageBox=async()=>({response:1,checkboxChecked:false});app.relaunch=()=>{};dialog.showOpenDialog=async()=>({canceled:false,filePaths:[process.env.FOX_QA_FOREIGN_BACKUP!]});assert.equal((await js('fox.data.restore()')).ok,false);context.assertActive();assert.deepEqual(db.prepare('SELECT payload_json,payload_hash FROM receipt_documents').all(),receipts);
 const result={passed:true,offline:true,guiCreateRenameRoleResetDeactivate:true,guiOpenAndCash:true,maskedPin:true,lostResponseReconciled:true,privilegedDialogRemovedOnLogout:true,lastAdminSelfChangeDenied:true,staffRevision:5,salesCents:100,costCents:50,stock:199,onePayment:true,receiptHashesUnchanged:true,foreignRestoreDenied:true,timings,memoryStart,memoryEnd:process.memoryUsage(),resourcesStart,resourcesEnd:process.resourceUsage()};
 dialog.showOpenDialog=async()=>({canceled:false,filePaths:[backup]});assert.equal((await js('fox.data.restore()')).ok,true);
 fs.writeFileSync(path.join(root,'staff-management-first.json'),JSON.stringify({...result,ownedRestore:true}));
}
