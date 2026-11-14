import type {BrowserWindow} from 'electron';import type Database from 'better-sqlite3';
import fs from 'node:fs';import path from 'node:path';import {createHash} from 'node:crypto';
import {assertQaDirectory} from '../database/safety';import {inspectDatabase} from '../database/health';
export async function verifyDynamic(window:BrowserWindow,directory:string,db:Database.Database,errors:string[],restart:boolean){
 assertQaDirectory(directory);if(inspectDatabase(db,true,'dynamic-v8')!==8)throw Error('Dynamic QA wrong profile');
 const {first,second}=JSON.parse(fs.readFileSync(path.join(directory,'dynamic-fixture.json'),'utf8')) as {first:string;second:string};
 const evaluate=(code:string)=>window.webContents.executeJavaScript(code),pause=()=>new Promise(r=>setTimeout(r,25));
 const wait=async(code:string)=>{for(let i=0;i<240;i++){if(await evaluate(code))return;await pause();}throw Error('Dynamic UI wait failed: '+code);};
 const click=async(selector:string)=>{await wait(`!!document.querySelector(${JSON.stringify(selector)})`);const b=await evaluate(`(()=>{const e=document.querySelector(${JSON.stringify(selector)});e.scrollIntoView({block:'nearest'});const r=e.getBoundingClientRect();return {x:Math.round(r.left+r.width/2),y:Math.round(r.top+r.height/2)};})()`);window.webContents.focus();window.webContents.sendInputEvent({type:'mouseDown',button:'left',clickCount:1,...b});window.webContents.sendInputEvent({type:'mouseUp',button:'left',clickCount:1,...b});};
 const snap=()=>Object.fromEntries((db.prepare("SELECT name FROM sqlite_schema WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all() as {name:string}[]).map(({name})=>[name,db.prepare(`SELECT * FROM "${name}" ORDER BY rowid`).all()]));
 await wait('!!document.querySelector("[data-dynamic-positions]")');
 if((await evaluate('window.fox.tables.context()')).profile!=='dynamic-v8')throw Error('Wrong IPC context');
 if(await evaluate('"floor" in window.fox || "configuration" in window.fox'))throw Error('Privileged configuration exposed');
 if(restart){
  const before=JSON.parse(fs.readFileSync(path.join(directory,'dynamic-expected.json'),'utf8'));if(JSON.stringify(snap())!==JSON.stringify(before))throw Error('Dynamic restart changed records');
  await click(`[data-position-id="${second}"]`);await wait('document.querySelector("[data-order-quantity]")?.textContent==="1"');
  const firstView=await evaluate(`window.fox.orders.getForTable(${JSON.stringify(first)})`);if(firstView.order!==null)throw Error('Closed dynamic order reopened');
  await click('[data-nav="reports"]');await wait('document.querySelectorAll("[data-sale-id]").length===1');
  fs.writeFileSync(path.join(directory,'dynamic-restart.png'),(await window.webContents.capturePage()).toPNG());
 }else{
  await click(`[data-position-id="${first}"]`);await wait('document.querySelector(".order-footer")?.dataset.orderState==="empty"');
  await click('[data-order-product="qa-coffee"]');await wait('document.querySelector("[data-order-quantity]")?.textContent==="1"');
  await click('[aria-label="Rrit sasinë e Kafe prove"]');await wait('document.querySelector("[data-order-quantity]")?.textContent==="2"');
  await click(`[data-position-id="${second}"]`);await wait('document.querySelector(".order-footer")?.dataset.orderState==="empty"');
  await click('[data-order-product="qa-coffee"]');await wait('document.querySelector("[data-order-quantity]")?.textContent==="1"');
  await click(`[data-position-id="${first}"]`);await wait('document.querySelector("[data-order-quantity]")?.textContent==="2"');
  await click('[data-open-checkout]');await click('[data-confirm-payment]');await wait(`document.querySelector('[data-position-id="${first}"]')?.dataset.status==='FREE' && document.querySelector('.order-footer')?.dataset.orderState==='empty'`);
  const report=await evaluate('window.fox.reports.getSalesReport("ALL")');if(report.summary.salesCents!==200||report.summary.costCents!==100||report.summary.grossProfitCents!==100||report.summary.completedOrders!==1)throw Error('Dynamic IPC report mismatch');
  const doc=db.prepare('SELECT payload_json json,payload_hash hash,schema_version version FROM receipt_documents').get() as {json:string;hash:string;version:number};if(doc.version!==2||JSON.parse(doc.json).tableDisplayCode!=='T1'||createHash('sha256').update(doc.json).digest('hex')!==doc.hash)throw Error('Dynamic receipt mismatch');
  if((db.prepare('SELECT quantity FROM inventory_balances').get() as {quantity:number}).quantity!==8)throw Error('Dynamic stock mismatch');
  const paid=db.prepare("SELECT id FROM orders WHERE status='CLOSED'").get() as {id:string};const retry=await evaluate(`window.fox.orders.completeOrder({orderId:${JSON.stringify(paid.id)}})`);if(retry.ok||retry.code!=='ALREADY_COMPLETED')throw Error('Duplicate dynamic checkout');
  await wait('!document.querySelector("dialog[open]")');
  fs.writeFileSync(path.join(directory,'dynamic-ui.png'),(await window.webContents.capturePage()).toPNG());fs.writeFileSync(path.join(directory,'dynamic-expected.json'),JSON.stringify(snap()));
 }
 if(errors.length)throw Error('Dynamic renderer errors '+errors.join(';'));
 fs.writeFileSync(path.join(directory,restart?'dynamic-restart-result.json':'dynamic-result.json'),JSON.stringify({passed:true,profile:8,nativeInput:true,preloadIpc:true,restart,sales:1,receiptVersion:2,stock:8},null,2));console.log('FOX dynamic native operational '+(restart?'restart':'checkout')+' PASS');
}
