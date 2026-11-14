import {app,dialog,type BrowserWindow} from 'electron';
import assert from 'node:assert/strict';import fs from 'node:fs';import path from 'node:path';
import type {LocalOperationalContext} from './localOperationalContext';
import type {openQaStaff} from '../security/staffSession';
import {inspectDatabase} from '../database/health';
export async function verifyStaff(window:BrowserWindow,root:string,ctx:LocalOperationalContext,staff:ReturnType<typeof openQaStaff>,errors:readonly string[]){
 const {owner,waiter,table}=JSON.parse(fs.readFileSync(path.join(root,'staff-qa-ids.json'),'utf8')) as {owner:string;waiter:string;table:string};
 const db=ctx.database,evalJs=(code:string)=>window.webContents.executeJavaScript(code),pause=(ms:number)=>new Promise(r=>setTimeout(r,ms));
 const wait=async(code:string)=>{for(let n=0;n<240;n++){if(await evalJs(code))return;await pause(25);}throw Error('Staff QA UI condition failed');};
 const denied=async(code:string)=>assert.equal(await evalJs(`(${code}).then(()=>false,e=>String(e).includes('FOX_AUTH_DENIED'))`),true);
 const login=async(id:string,secret:string)=>{
  for(let n=0;n<5;n++){const result=await evalJs(`window.fox.staff.login({staffId:${JSON.stringify(id)},pin:${JSON.stringify(secret)}})`);if(result.ok)return;if(result.code!=='DELAY')throw Error('Staff QA login denied');await pause(result.retryAfterMs+10);}throw Error('Staff QA login delay');
 };
 await wait('!!document.querySelector("#staff-pin")');assert.equal((await evalJs('window.fox.staff.status()')).state,'UNAUTHENTICATED');
 await denied('window.fox.finance.report({period:"ALL"})');
 const restart=fs.existsSync(path.join(root,'staff-first.json'));
 if(restart){
  const result=await evalJs(`window.fox.staff.login({staffId:${JSON.stringify(waiter)},pin:${JSON.stringify(process.env.FOX_QA_WAITER_SECRET)}})`);assert.equal(result.ok,false);
  await login(owner,process.env.FOX_QA_OWNER_SECRET!);const report=await evalJs('window.fox.finance.report({period:"ALL"})');assert.equal(report.sales.summary.salesCents,100);
  assert.equal(inspectDatabase(db,true,'dynamic-v9'),9);assert.deepEqual(db.pragma('foreign_key_check'),[]);
  assert.deepEqual(errors,[]);fs.writeFileSync(path.join(root,'staff-restart.json'),JSON.stringify({passed:true,noAutoLogin:true,revocationSurvivedOlderBackup:true,salesCents:100,integrity:true}));return;
 }
 // First authentication through the actual rendered form/native keyboard input.
 fs.writeFileSync(path.join(root,'staff-login.png'),(await window.webContents.capturePage()).toPNG());
 await evalJs(`(()=>{const e=document.querySelector('#staff-name');e.value=${JSON.stringify(waiter)};e.dispatchEvent(new Event('change',{bubbles:true}));document.querySelector('#staff-pin').focus()})()`);
 await window.webContents.insertText(process.env.FOX_QA_WAITER_SECRET!);
 await evalJs('document.querySelector(".staff-login form").requestSubmit()');await wait('!!document.querySelector(".staff-operator")');
 assert.equal((await evalJs('window.fox.staff.status()')).staff.id,waiter);
 assert.equal(await evalJs('!!document.querySelector("[data-nav=reports]")'),false);
 const start=performance.now(),workspace=await evalJs(`window.fox.orders.addProduct({tableId:${JSON.stringify(table)},productId:'qa-coffee'})`);assert.equal(workspace.ok,true);const orderEntryMs=performance.now()-start;
 const order=workspace.data.order.id,checkoutStart=performance.now();assert.equal((await evalJs(`window.fox.orders.completeOrder({orderId:${JSON.stringify(order)}})`)).ok,true);const checkoutMs=performance.now()-checkoutStart;
 await denied('window.fox.finance.report({period:"ALL"})');await denied('window.fox.products.update({id:"qa-coffee",purchaseCostCents:1})');
 assert.equal((db.prepare("SELECT purchase_cost_cents n FROM products WHERE id='qa-coffee'").get() as {n:number}).n,50);
 const document=db.prepare('SELECT payload_json,payload_hash FROM receipt_documents WHERE sale_id=?').get(order);
 assert.equal((db.prepare('SELECT actor_id FROM operation_attributions WHERE action=?').get('fox:orders:complete') as {actor_id:string}).actor_id,waiter);
 await evalJs('window.fox.staff.logout()');await denied(`window.fox.orders.getForTable(${JSON.stringify(table)})`);
 await login(owner,process.env.FOX_QA_OWNER_SECRET!);
 await wait('!!document.querySelector("[data-nav=reports]")');
 const report=await evalJs('window.fox.finance.report({period:"ALL"})');assert.equal(report.sales.summary.salesCents,100);assert.equal(report.sales.summary.costCents,50);
 const backup=path.join(root,'older-operational.sqlite');dialog.showSaveDialog=async()=>({canceled:false,filePath:backup});assert.equal((await evalJs('window.fox.data.backup()')).ok,true);
 await evalJs('window.fox.staff.logout()');await login(waiter,process.env.FOX_QA_WAITER_SECRET!);await denied('window.fox.finance.report({period:"ALL"})');
 await wait('!!document.querySelector(".staff-operator")&&!document.querySelector("[data-nav=reports]")');
 await window.webContents.debugger.attach('1.3');await window.webContents.debugger.sendCommand('Network.enable');await window.webContents.debugger.sendCommand('Network.emulateNetworkConditions',{offline:true,latency:0,downloadThroughput:0,uploadThroughput:0});
 await evalJs('window.fox.staff.logout()');await login(waiter,process.env.FOX_QA_WAITER_SECRET!);
 const next=await evalJs(`window.fox.orders.addProduct({tableId:${JSON.stringify(table)},productId:'qa-coffee'})`);assert.equal((await evalJs(`window.fox.orders.completeOrder({orderId:${JSON.stringify(next.data.order.id)}})`)).ok,true);
 staff.admin.update(waiter,{active:false});await denied(`window.fox.orders.getForTable(${JSON.stringify(table)})`);
 await login(owner,process.env.FOX_QA_OWNER_SECRET!);assert.deepEqual(db.prepare('SELECT payload_json,payload_hash FROM receipt_documents WHERE sale_id=?').get(order),document);
 await wait('!!document.querySelector("[data-nav=reports]")');
 await window.webContents.debugger.detach();
 fs.writeFileSync(path.join(root,'staff-operator.png'),(await window.webContents.capturePage()).toPNG());assert.deepEqual(errors,[]);
 dialog.showOpenDialog=async()=>({canceled:false,filePaths:[backup]});dialog.showMessageBox=async()=>({response:1,checkboxChecked:false});app.relaunch=()=>{};
 // Restore uses the actual production registerIpc/dataProtection/ownership path.
 const result=await evalJs('window.fox.data.restore()');assert.equal(result.ok,true);
 fs.writeFileSync(path.join(root,'staff-first.json'),JSON.stringify({passed:true,guiPinLogin:true,realServiceCash:true,restrictedFinanceDenied:true,costWriteDenied:true,offlineBrowserNetwork:true,revocationImmediate:true,ownedRestore:true,receiptUnchanged:true,actor:waiter,completeWorkflowMs:performance.now()-start,orderEntryMs,checkoutMs}));
}
