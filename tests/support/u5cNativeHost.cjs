const{app,ipcMain,session,dialog}=require('electron'),fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),Database=require('better-sqlite3');
// This reviewed QA artifact lives at <repo>/work/<unique-build>/app. The native
// source bridge is a QA repository resource, never an installed runtime helper.
const qaRepository=path.resolve(__dirname,'../../..');assert.equal(JSON.parse(fs.readFileSync(path.join(qaRepository,'package.json'))).name,'fox-pos');process.chdir(qaRepository);
const root=process.env.FOX_VERIFY_DIR,stage=process.env.FOX_U5C_STAGE,out=process.env.FOX_U5C_OUT,metadata=JSON.parse(fs.readFileSync(path.join(root,'u5c-public.json'))),handlers=new Map(),errors=[];let networkAttempts=0,window;const start=performance.now();
const originalError=console.error.bind(console);console.error=(...args)=>{if(args[0]==='FOX isolated startup verification failed')fs.writeFileSync(path.join(out,stage+'-startup.json'),JSON.stringify({safeFailure:true,error:String(args[1]),networkAttempts}));originalError(...args);};
globalThis.fetch=async()=>{networkAttempts++;throw Error('QA_DEVICE_NETWORK_DISABLED');};
for(const module of ['node:http','node:https']){const m=require(module);m.request=()=>{networkAttempts++;throw Error('QA_DEVICE_NETWORK_DISABLED');};m.get=m.request;}
const originalHandle=ipcMain.handle.bind(ipcMain);ipcMain.handle=(name,handler)=>{handlers.set(name,handler);return originalHandle(name,handler);};
app.on('browser-window-created',(_e,w)=>{window=w;w.webContents.on('console-message',d=>{if(d.level==='error')errors.push(d.message);});w.webContents.once('did-finish-load',()=>void run().catch(error=>{fs.writeFileSync(path.join(out,stage+'-failure.json'),JSON.stringify({error:String(error),errors,networkAttempts}));console.error('U5C native failure',String(error));app.exit(1);}));});
const js=code=>window.webContents.executeJavaScript(code),read=()=>{const db=new Database(path.join(metadata.contextDirectory,'fox.sqlite'),{readonly:true,fileMustExist:true});try{return{sales:db.prepare("SELECT COALESCE(SUM(i.quantity*i.unit_price_cents),0) n FROM order_items i JOIN orders o ON o.id=i.order_id WHERE o.status='CLOSED'").get().n,payments:db.prepare('SELECT count(*) n FROM order_payments').get().n,stock:db.prepare("SELECT quantity n FROM inventory_balances WHERE product_id='p'").get().n,receipts:db.prepare('SELECT payload_json,payload_hash FROM receipt_documents').all(),integrity:db.pragma('integrity_check'),foreignKeys:db.pragma('foreign_key_check')};}finally{db.close();}};
async function run(){
 const ui=require(process.env.FOX_U5C_DRIVER).staffUiDriver(window);await ui.until('!!document.querySelector("#staff-pin")');
 const status=await js('foxLicenseQa.status()');assert.deepEqual(await js('Object.keys(foxLicenseQa)'),['status']);assert.equal(status.environment,'ISOLATED_QA');assert.equal(await js('!!window.require'),false);assert.equal(await js('!!window.process'),false);
 const handler=handlers.get('fox:qa:entitlement:status');assert.throws(()=>handler({sender:{},senderFrame:null}),/AUTH_DENIED/);assert.throws(()=>handler({sender:window.webContents,senderFrame:window.webContents.mainFrame},{licenseValid:true}),/AUTH_DENIED/);assert.equal(status.document,undefined);
 if(stage==='REVOKED'){
  assert.equal(status.state,'REVOKED');assert.equal(status.access.cashCheckout,false);assert.equal(status.access.newOpen,false);assert.equal(read().sales,100);
  assert.equal(await js('fox.orders.getForTable('+JSON.stringify(metadata.table)+').then(()=>false,e=>String(e).includes("AUTH_DENIED"))'),true);
 }else if(stage==='SNAPSHOT'){
  assert.ok(['VALID_OFFLINE','RENEWAL_REQUIRED'].includes(status.state));assert.equal(read().sales,100);
 }else{
  assert.ok(['VALID_OFFLINE','RENEWAL_REQUIRED'].includes(status.state));assert.equal((await js('fox.staff.status()')).state,'UNAUTHENTICATED');
  assert.equal(await js('fox.finance.report({period:"ALL"}).then(()=>false,e=>String(e).includes("AUTH_DENIED"))'),true);
  await ui.login(metadata.owner,process.env.FOX_QA_OWNER_SECRET);
  if(stage==='BEFORE'){
   await ui.until(`!!document.querySelector('[data-position-id="${metadata.table}"]')`);await js(`document.querySelector('[data-position-id="${metadata.table}"]').dispatchEvent(new MouseEvent('click',{bubbles:true}))`);await ui.until('!!document.querySelector("[data-order-product=p]")');
   const orderStart=performance.now();await js('document.querySelector("[data-order-product=p]").click()');await ui.until('!!document.querySelector("[data-open-checkout]:not(:disabled)")');const orderMs=performance.now()-orderStart,open=await js('fox.orders.getForTable('+JSON.stringify(metadata.table)+')');
   const checkoutStart=performance.now();await js('document.querySelector("[data-open-checkout]").click()');await ui.until('!!document.querySelector("[data-confirm-payment]")');await js('document.querySelector("[data-confirm-payment]").click()');await ui.until('!document.querySelector("[data-confirm-payment]")');
   assert.equal((await js('fox.orders.completeOrder('+JSON.stringify({orderId:open.order.id})+')')).code,'ALREADY_COMPLETED');
   const report=await js('fox.finance.report({period:"ALL"})');assert.equal(report.sales.summary.salesCents,100);assert.equal(report.sales.summary.costCents,50);
   const backup=path.join(root,'u5c-backup.sqlite');dialog.showSaveDialog=async()=>({canceled:false,filePath:backup});assert.equal((await js('fox.data.backup()')).ok,true);
   const state=read();assert.equal(state.sales,100);assert.equal(state.payments,1);assert.equal(state.stock,199);assert.equal(state.receipts.length,1);fs.writeFileSync(path.join(root,'u5c-committed.json'),JSON.stringify(state));
   fs.writeFileSync(path.join(out,'operations.json'),JSON.stringify({orderMs,checkoutMs:performance.now()-checkoutStart,reportSales:100,reportCost:50,stock:199,onePayment:true}));
  }else{
   const previous=JSON.parse(fs.readFileSync(path.join(root,'u5c-committed.json')));assert.deepEqual(read(),previous);dialog.showMessageBox=async()=>({response:1,checkboxChecked:false});dialog.showOpenDialog=async()=>({canceled:false,filePaths:[path.join(root,'u5c-backup.sqlite')]});app.relaunch=()=>{};
   assert.equal((await js('fox.data.restore()')).ok,true);assert.deepEqual(read(),previous);
  }
 }
 assert.equal(networkAttempts,0);assert.deepEqual(errors,[]);fs.writeFileSync(path.join(out,stage+'.json'),JSON.stringify({passed:true,stage,state:status.state,revision:status.revision,mainOnlyStatus:true,privateKeyExportApi:false,networkAttempts,rendererErrors:errors,elapsedMs:performance.now()-start,snapshotLimit:stage==='SNAPSHOT'?'A complete old authenticated offline snapshot remains indistinguishable until online revalidation':undefined},null,2));app.quit();
}
app.whenReady().then(()=>{session.defaultSession.webRequest.onErrorOccurred({urls:['http://*/*','https://*/*']},()=>{networkAttempts++;});});
require('./main.cjs');
