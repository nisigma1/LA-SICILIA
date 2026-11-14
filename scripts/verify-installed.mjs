// Test the actual installed executable using Electron's opt-in local debugging switch.
// No server, test fixture or debugging switch is shipped in normal startup.
import fs from 'node:fs';
import path from 'node:path';
import net from 'node:net';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {spawn,spawnSync} from 'node:child_process';
import {captureHistoricalQaCleanup,createQaDirectory} from './qa-directory.mjs';
const [installerA,installerB,receiptTargetFile]=process.argv.slice(2);
if(!installerA||!installerB) throw Error('Usage: verify-installed.mjs <installer A> <installer B>');
if ([installerA,installerB].some(file=>/^LA-SICILIA-MALERA-POS-(?:QA-)?Setup-/i.test(path.basename(file)))) {
  throw Error('LA SICILIA requires its own schema 11 installer verification; this harness targets historical FOX profiles.');
}
const historical=process.env.FOX_HISTORICAL_SCENARIO;
if(historical) {
  assert.ok(['A','B'].includes(historical)&&process.platform==='win32'&&
    process.env.GITHUB_ACTIONS==='true'&&process.env.RUNNER_ENVIRONMENT==='github-hosted'&&
    process.env.GITHUB_REPOSITORY==='nisigma1/fox-pos'&&process.env.GITHUB_EVENT_NAME==='workflow_dispatch',
    'Historical installs require a GitHub-hosted Windows QA job');
}
const directory=createQaDirectory('installed');
const dataDirectory=historical?path.join(process.env.APPDATA,'FOX Kafeteri'):directory;
const databaseFile=path.join(dataDirectory,'fox.sqlite');
const install=path.join(directory,'application');
const exe=path.join(install,'FOX Kafeteri.exe');
const evidence={directory,install,checks:[],installers:[path.resolve(installerA),path.resolve(installerB)]};
const evidenceOutput=process.env.FOX_INSTALL_EVIDENCE_OUTPUT?path.resolve(process.env.FOX_INSTALL_EVIDENCE_OUTPUT):null;
if(evidenceOutput){
  const allowed=path.resolve(process.env.GITHUB_WORKSPACE??process.cwd());
  assert.ok(evidenceOutput===allowed||evidenceOutput.startsWith(allowed+path.sep),'Evidence output must remain inside the QA workspace');
}
const digest=value=>createHash('sha256').update(value).digest('hex');
function historicalEvidence(data,report){
  return {
    integrity:data.integrity,foreignKeyViolations:data.foreignKeys.length,
    migrations:data.tables.schema_migrations.map(row=>row.version),
    financial:{summary:report.summary,cashCents:report.cashCents,cardCents:report.cardCents,unknownPaymentCents:report.unknownPaymentCents},
    stock:data.tables.inventory_balances.find(row=>row.product_id==='KAFE-1').quantity,
    receipts:(data.tables.receipt_documents??[]).map(({sale_id,payload_hash})=>({saleId:sale_id,hash:payload_hash})),
    tables:Object.fromEntries(Object.entries(data.tables).map(([name,rows])=>[name,{rows:rows.length,sha256:digest(JSON.stringify(rows))}]))
  };
}
const pause=ms=>new Promise(r=>setTimeout(r,ms));
const sessionSales=Number(process.env.FOX_QA_SESSION_SALES??150);
assert.ok([25,150].includes(sessionSales),'Only the established soak or cutover session size is allowed');
function installVersion(file) {
  const result=spawnSync(path.resolve(file),['/S',`/D=${install}`],{windowsHide:true,timeout:120000});
  assert.equal(result.status,0,`Installer exit ${result.status}: ${result.error?.message||result.stderr}`);
  assert.ok(fs.existsSync(exe),'Installed executable missing');
  if(process.env.FOX_REQUIRE_SIGNED==='1'&&path.resolve(file)===path.resolve(installerB)) {
    const verified=spawnSync('powershell.exe',['-NoProfile','-File','scripts/verify-signatures.ps1','-Root',install,'-RequireSigned'],{windowsHide:true,encoding:'utf8',timeout:120000});
    assert.equal(verified.status,0,'Installed executable/helper/uninstaller signatures failed: '+verified.stderr);
  }
}
let running,ws,canonicalExecutable;
async function launch() {
  const launchStarted=Date.now();
  const port=await new Promise(resolve=>{const s=net.createServer();s.listen(0,'127.0.0.1',()=>{const p=s.address().port;s.close(()=>resolve(p));});});
  const env={...process.env};for(const key of Object.keys(env))if(key.startsWith('FOX_VERIFY_')||['ELECTRON_RUN_AS_NODE','FOX_DEV_URL'].includes(key))delete env[key];
  const pathKey=Object.keys(env).find(key=>key.toLowerCase()==='path')??'Path';
  const windows=process.env.SystemRoot??'C:\\Windows';
  env[pathKey]=[windows,path.join(windows,'System32'),path.join(windows,'System32','WindowsPowerShell','v1.0')].join(';');
  evidence.noDeveloperToolsOnApplicationPath=true;
  if(!historical)Object.assign(env,{FOX_VERIFY_DIR:directory,FOX_VERIFY_MANUAL:'1'});
  running=spawn(exe,[`--remote-debugging-port=${port}`,'--force-device-scale-factor=1'],{env,windowsHide:true,stdio:['ignore','pipe','pipe']});
  let log='';running.stderr.on('data',b=>{log+=b;});
  let page;
  for(let i=0;i<200;i++) {try {page=(await(await fetch(`http://127.0.0.1:${port}/json/list`)).json()).find(p=>p.type==='page');if(page)break;}catch{} if(running.exitCode!==null)throw Error(`Installed launch exited: ${log}`);await pause(100);}
  assert.ok(page,'Installed renderer not found');
  assert.ok(page.url.startsWith('file:'),'Production file assets required');
  ws=new WebSocket(page.webSocketDebuggerUrl);await new Promise((resolve,reject)=>{ws.onopen=resolve;ws.onerror=reject;});
  let sequence=0;const pending=new Map();ws.onmessage=event=>{const msg=JSON.parse(event.data);if(msg.id){const cb=pending.get(msg.id);pending.delete(msg.id);if(!cb)return;if(msg.error)cb.reject(Error(JSON.stringify(msg.error)));else cb.resolve(msg.result);}};
  const command=(method,params={})=>new Promise((resolve,reject)=>{const id=++sequence;pending.set(id,{resolve,reject});ws.send(JSON.stringify({id,method,params}));});
  const evaluate=async expression=>{const value=await command('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true});if(value.exceptionDetails)throw Error(JSON.stringify(value.exceptionDetails));return value.result.value;};
  for(let i=0;i<100;i++){if(await evaluate('Boolean(window.fox && document.querySelectorAll("[data-table-code]").length===27)'))break;await pause(100);}
  assert.equal(await evaluate('document.querySelectorAll("[data-table-code]").length'),27);
  await command('Network.enable');await command('Network.emulateNetworkConditions',{offline:true,latency:0,downloadThroughput:0,uploadThroughput:0});
  (evidence.startupMs??=[]).push(Date.now()-launchStarted);
  return {evaluate,command,env,pid:running.pid};
}
async function close(force=false) {
  if(!force && ws?.readyState===WebSocket.OPEN) ws.send(JSON.stringify({id:999999,method:'Page.close'}));
  // Only the exact isolated QA process tree is terminated; never the operational app.
  if(force&&running&&running.exitCode===null&&running.signalCode===null) {
    const args=['/PID',String(running.pid),'/T'];if(force)args.push('/F');
    spawnSync('taskkill',args,{windowsHide:true});
  }
  for(let i=0;i<200&&running&&running.exitCode===null&&running.signalCode===null;i++)await pause(50);
  ws?.close();
  if(running&&running.exitCode===null&&running.signalCode===null)throw Error('QA process did not close');
}
function snapshot(file=databaseFile) {
  const script=path.join(directory,'read-snapshot.cjs');
  fs.writeFileSync(script,`const DB=require(${JSON.stringify(path.join(install,'resources/app.asar/node_modules/better-sqlite3'))});const db=new DB(${JSON.stringify(file)},{readonly:true,fileMustExist:true});const names=db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all();const result={integrity:db.pragma('integrity_check',{simple:true}),${historical?"foreignKeys:db.pragma('foreign_key_check'),":''}tables:Object.fromEntries(names.map(({name})=>[name,db.prepare('SELECT * FROM "'+name+'" ORDER BY rowid').all()]))};db.close();console.log(JSON.stringify(result));`);
  const result=spawnSync(exe,[script],{env:{...process.env,ELECTRON_RUN_AS_NODE:'1'},windowsHide:true,encoding:'utf8',timeout:30000});
  assert.equal(result.status,0,result.stderr);const data=JSON.parse(result.stdout);assert.equal(data.integrity,'ok','SQLite integrity_check');if(historical)assert.deepEqual(data.foreignKeys,[],'SQLite foreign_key_check');return data;
}
const okay=(value,message)=>{assert.ok(value,message);evidence.checks.push(message);};
function resourceSample(){
  // Observe only this isolated application tree; never collect command lines or owner data.
  const script=`$qaRootPid=${running.pid};$qaProcesses=Get-CimInstance Win32_Process;$qaIds=@($qaRootPid);do{$qaNew=@($qaProcesses|Where-Object {$_.ParentProcessId -in $qaIds -and $_.ProcessId -notin $qaIds}|Select-Object -ExpandProperty ProcessId);$qaIds+= $qaNew}while($qaNew.Count -gt 0);$qaStats=@(Get-Process -Id $qaIds -ErrorAction Stop);@{processes=$qaStats.Count;workingSetBytes=($qaStats|Measure-Object WorkingSet64 -Sum).Sum;cpuSeconds=($qaStats|Measure-Object CPU -Sum).Sum;handles=($qaStats|Measure-Object HandleCount -Sum).Sum;visibleWindows=@($qaStats|Where-Object {$_.MainWindowHandle -ne 0}).Count}|ConvertTo-Json -Compress`;
  const r=spawnSync('powershell.exe',['-NoProfile','-Command',script],{windowsHide:true,encoding:'utf8',timeout:30000});assert.equal(r.status,0,r.stderr);return {rootPid:running.pid,elapsedMs:Date.now(),...JSON.parse(r.stdout)};
}
function readShortcutInventory() {
  const script=path.join(directory,'inspect-shortcuts.ps1');
  fs.writeFileSync(script,`$ErrorActionPreference='Stop';$roots=@(@{scope='desktop';path=[Environment]::GetFolderPath('DesktopDirectory')},@{scope='startMenu';path=(Join-Path $env:APPDATA 'Microsoft/Windows/Start Menu/Programs')});$shell=New-Object -ComObject WScript.Shell;$links=@($roots|ForEach-Object {$root=$_;Get-ChildItem -LiteralPath $root.path -Recurse -Filter '*.lnk' -ErrorAction SilentlyContinue|Where-Object {$_.BaseName -like '*MALERA*'${historical?" -or $_.BaseName -eq 'FOX Kafeteri'":''}}|ForEach-Object {$link=$shell.CreateShortcut($_.FullName);@{scope=$root.scope;path=$_.FullName;target=$link.TargetPath}}});ConvertTo-Json -InputObject $links -Compress`);
  const result=spawnSync('powershell.exe',['-NoProfile','-File',script],{windowsHide:true,encoding:'utf8',timeout:30000});
  assert.equal(result.status,0,result.stderr);return JSON.parse(result.stdout.trim());
}
const normalizeShortcutPath=value=>path.win32.normalize(value).toLowerCase();
const resolveShortcutTarget=value=>normalizeShortcutPath(fs.existsSync(value)?fs.realpathSync.native(value):value);
const shortcutFixtureId=`MALERA-QA-unrelated-${path.basename(directory).replaceAll(/[^a-z0-9-]/gi,'')}`;
let unrelatedShortcuts=[],ownedShortcutPaths=[];
function createUnrelatedShortcutFixtures(){
  const script=path.join(directory,'create-unrelated-shortcuts.ps1');
  fs.writeFileSync(script,`$ErrorActionPreference='Stop';$roots=@(@{scope='desktop';path=[Environment]::GetFolderPath('DesktopDirectory')},@{scope='startMenu';path=(Join-Path $env:APPDATA 'Microsoft/Windows/Start Menu/Programs')});$shell=New-Object -ComObject WScript.Shell;$target=Join-Path $env:SystemRoot 'System32/notepad.exe';$links=@($roots|ForEach-Object {$path=Join-Path $_.path '${shortcutFixtureId}.lnk';$link=$shell.CreateShortcut($path);$link.TargetPath=$target;$link.Save();@{scope=$_.scope;path=$path;target=$target}});ConvertTo-Json -InputObject $links -Compress`);
  const result=spawnSync('powershell.exe',['-NoProfile','-File',script],{windowsHide:true,encoding:'utf8',timeout:30000});
  assert.equal(result.status,0,result.stderr);unrelatedShortcuts=JSON.parse(result.stdout.trim());return unrelatedShortcuts;
}
function assertUnrelatedShortcuts(stage){
  const current=new Map(readShortcutInventory().map(link=>[normalizeShortcutPath(link.path),link]));
  const missing=unrelatedShortcuts.filter(link=>!current.has(normalizeShortcutPath(link.path))||resolveShortcutTarget(current.get(normalizeShortcutPath(link.path)).target)!==resolveShortcutTarget(link.target));
  (evidence.shortcutLifecycle.unrelatedPreservation??=[]).push({stage,passed:missing.length===0,missing});
  okay(missing.length===0,`${stage} preserves unrelated MALERA shortcuts`);
}
function captureOwnedShortcuts(stage) {
  const links=readShortcutInventory();
  if(fs.existsSync(exe))canonicalExecutable=fs.realpathSync.native(exe).toLowerCase();
  const own=links.filter(link=>resolveShortcutTarget(link.target)===normalizeShortcutPath(canonicalExecutable));
  const desktop=own.filter(link=>link.scope==='desktop'),startMenu=own.filter(link=>link.scope==='startMenu');
  ownedShortcutPaths=own.map(link=>link.path);
  evidence.shortcutLifecycle[stage]={inventory:links,owned:own};
  okay(desktop.length===1,`${stage} creates one owned Desktop shortcut`);
  okay(startMenu.length===1,`${stage} creates one owned Start Menu shortcut`);
  assertUnrelatedShortcuts(stage);
  return own;
}
async function waitForOwnedShortcutsRemoved(stage,timeoutMs=10000){
  const started=Date.now();let remaining=[];
  do{
    const current=new Map(readShortcutInventory().map(link=>[normalizeShortcutPath(link.path),link]));
    remaining=ownedShortcutPaths.filter(shortcut=>current.has(normalizeShortcutPath(shortcut)));
    if(remaining.length===0)break;
    await pause(100);
  }while(Date.now()-started<timeoutMs);
  evidence.shortcutLifecycle[stage]={timeoutMs,elapsedMs:Date.now()-started,ownedPaths:[...ownedShortcutPaths],remaining,inventory:readShortcutInventory()};
  okay(remaining.length===0,`${stage} removes all installer-owned shortcuts`);
  assertUnrelatedShortcuts(stage);
}
async function waitForExecutableRemoved(stage,timeoutMs=10000){
  const started=Date.now();while(fs.existsSync(exe)&&Date.now()-started<timeoutMs)await pause(100);
  const removed=!fs.existsSync(exe);(evidence.uninstall??={})[stage]={...(evidence.uninstall?.[stage]??{}),executableRemovalMs:Date.now()-started,executableRemoved:removed};
  okay(removed,`${stage} removes application executable`);
}
function writeEvidence(){
  if(!historical)fs.writeFileSync(path.join(directory,'installed-result.json'),JSON.stringify(evidence,null,2));
  if(evidenceOutput){
    fs.mkdirSync(path.dirname(evidenceOutput),{recursive:true});
    const replacements=[[dataDirectory,'[QA_DATA]'],[process.env.GITHUB_WORKSPACE,'[WORKSPACE]'],[directory,'[QA_DIRECTORY]'],[process.env.USERPROFILE,'[USER_PROFILE]']].filter(([value])=>value);
    const sanitized=JSON.stringify(evidence,(_key,value)=>{
      if(typeof value!=='string')return value;
      for(const [source,replacement] of replacements)value=value.replaceAll(source,replacement);
      return value;
    },2);
    fs.writeFileSync(evidenceOutput,sanitized);
  }
}
try {
  let validateCleanup;
  if(historical) {
    evidence.scenario=historical;
    evidence.stage='install and seed source';
    validateCleanup=captureHistoricalQaCleanup(directory,dataDirectory,process.env.USERPROFILE);
    evidence.installerHashes=[installerA,installerB].map(file=>digest(fs.readFileSync(file)));
  }
  evidence.shortcutLifecycle={baseline:readShortcutInventory()};createUnrelatedShortcutFixtures();assertUnrelatedShortcuts('baseline');
  installVersion(installerA);const links=captureOwnedShortcuts('firstInstall');let session=await launch();let {evaluate,command}=session;
  const fresh=snapshot();fs.writeFileSync(path.join(directory,'fresh.json'),JSON.stringify(fresh,null,2));
  okay(fresh.tables.cafe_tables.length===27&&fresh.tables.products.length===21,'fresh canonical references');
  okay(fresh.tables.orders.length===0&&fresh.tables.inventory_movements.length===0,'fresh zero transactions');
  if(fresh.tables.receipt_documents){okay(fresh.tables.receipt_documents.length===0&&fresh.tables.receipt_print_jobs.length===0,'fresh zero receipts/print jobs');okay(fresh.tables.settings.find(s=>s.key==='receipt_auto_print').value==='false'&&fresh.tables.settings.find(s=>s.key==='receipt_printer').value==='null','fresh no printer and auto-print OFF');}
  okay(fresh.tables.products.every(p=>p.selling_price_cents===null&&p.purchase_cost_cents===null&&p.track_inventory===null)&&fresh.tables.inventory_balances.every(p=>p.quantity===null),'fresh no invented configuration');
  for(const code of fresh.tables.cafe_tables.map(t=>t.code)) {
    const label=await evaluate(`document.querySelector('[data-table-code="${code}"] strong').textContent`);
    await evaluate(`document.querySelector('[data-table-code="${code}"]').click()`);
    for(let i=0;i<100;i++){if(await evaluate(`document.querySelector('#order-heading')?.textContent==='Tavolina ${label}'`))break;await pause(20);}
    okay(await evaluate(`document.querySelector('#order-heading')?.textContent==='Tavolina ${label}'`),`clickable installed ${code}`);
  }
  okay(snapshot().tables.orders.length===0,'free table selection creates no order');
  const floor=await command('Page.captureScreenshot',{format:'png'});fs.writeFileSync(path.join(directory,'installed-floor.png'),Buffer.from(floor.data,'base64'));
  const api=code=>evaluate(`(async()=>{${code}})()`);
  const mutation=await api(`const p=(await fox.products.list()).find(p=>p.id==='KAFE-1');return fox.products.update({...p,sellingPriceCents:100,purchaseCostCents:50,trackInventory:true,lowStockThreshold:2,active:true});`);
  okay(mutation.ok,'installed product configuration');
  okay((await api(`return fox.inventory.addSupply({requestId:crypto.randomUUID(),productId:'KAFE-1',quantity:20});`)).ok,'installed supply');
  const tableCodes=await api(`return (await fox.tables.list()).map(t=>t.code);`);okay(new Set(tableCodes).size===27,'installed 27 unique tables');
  let workspace=await api(`const t=(await fox.tables.list()).find(t=>t.code==='M5');return fox.orders.addProduct({tableId:t.id,productId:'KAFE-1'});`);okay(workspace.ok,'installed add product');
  workspace=await api(`const t=(await fox.tables.list()).find(t=>t.code==='M5');const w=await fox.orders.getForTable(t.id);return fox.orders.incrementItem({tableId:t.id,itemId:w.order.items[0].id});`);okay(workspace.ok&&workspace.data.order.totalCents===200,'installed increment total');
  const beforeCrash=snapshot();await close(true);session=await launch();evaluate=session.evaluate;command=session.command;
  assert.deepEqual(snapshot(),beforeCrash);evidence.checks.push('forced-close active order persistence');
  const sale=await api(`const t=(await fox.tables.list()).find(t=>t.code==='M5');const w=await fox.orders.getForTable(t.id);return fox.orders.completeOrder({orderId:w.order.id,expectedRevision:w.order.revision});`);
  okay(sale.ok,'installed atomic CASH checkout');
  let report=await api(`return fox.reports.getSalesReport('ALL');`);
  okay(report.summary.salesCents===200&&report.summary.costCents===100&&report.cashCents===200&&report.summary.completedOrders===1,'installed CASH report and cost');
  okay((await api(`return (await fox.products.list()).find(p=>p.id==='KAFE-1').stockQuantity;`))===18,'installed inventory deduction');
  okay((await api(`return (await fox.tables.list()).find(t=>t.code==='M5').status;`))==='FREE','installed paid table free');
  okay((await api(`const t=(await fox.tables.list()).find(t=>t.code==='M6');return fox.orders.addProduct({tableId:t.id,productId:'KAFE-1'});`)).ok,'active order prepared for upgrade');
  await evaluate(`document.querySelector('[data-nav="reports"]').click()`);await pause(300);
  okay(await evaluate('document.querySelectorAll("[data-sale-id]").length===1'),'installed reports screen');
  const image=await command('Page.captureScreenshot',{format:'png'});fs.writeFileSync(path.join(directory,'installed-reports.png'),Buffer.from(image.data,'base64'));
  const second=spawn(exe,[],{env:session.env,windowsHide:true,stdio:'ignore'});
  const secondExit=await Promise.race([new Promise(r=>second.on('exit',r)),pause(10000).then(()=>undefined)]);
  okay(secondExit===0&&running.exitCode===null,'installed second launch exits; original stays');
  const linked=spawnSync('powershell.exe',['-NoProfile','-Command',`$p=Start-Process -FilePath '${links[0].path.replaceAll("'","''")}' -PassThru -Wait -WindowStyle Hidden;exit $p.ExitCode`],{env:session.env,windowsHide:true,encoding:'utf8',timeout:15000});
  okay(linked.status===0&&running.exitCode===null,'actual shortcut second launch leaves one operational instance');
  let financeBefore;
  if(path.basename(installerA)==='FOX-Setup-0.7.0-rc.1-x64.exe') {
    const fixture=await api(`
      const must=r=>{if(!r.ok)throw Error(JSON.stringify(r));return r.data;};
      const w=await fox.orders.getForTable('M6');must(await fox.orders.removeItem({tableId:'M6',itemId:w.order.items[0].id}));
      // Main/renderer clocks can differ by a timer tick; this fixture is an actual past expense.
      const base={category:'OTHER',occurredAt:new Date(Date.now()-60000).toISOString(),description:'Isolated canonical upgrade QA',paidFromTill:true};
      const expense=must(await fox.finance.saveExpense({...base,requestId:crypto.randomUUID(),amountCents:200}));
      must(await fox.finance.saveExpense({...base,requestId:crypto.randomUUID(),amountCents:20,expenseId:expense.id,expectedRevision:expense.revisionId}));
      must(await fox.finance.saveExpense({...base,requestId:crypto.randomUUID(),amountCents:50,paidFromTill:false}));
      must(await fox.inventory.addSupply({requestId:crypto.randomUUID(),productId:'KAFE-1',quantity:1,drawerPaymentCents:100}));
      must(await fox.finance.recordLoss({requestId:crypto.randomUUID(),productId:'KAFE-1',quantity:1,reason:'DAMAGED',note:'QA'}));
      must(await fox.finance.recordCashMovement({requestId:crypto.randomUUID(),direction:'IN',amountCents:100,reason:'QA',note:''}));
      must(await fox.finance.recordCashMovement({requestId:crypto.randomUUID(),direction:'OUT',amountCents:10,reason:'QA',note:''}));
      const preview=await fox.finance.cashPreview({openingCents:5000});
      const closed=must(await fox.finance.closeCash({requestId:crypto.randomUUID(),sessionId:preview.sessionId,openingCents:5000,countedCents:5168,expectedFingerprint:preview.fingerprint,note:'QA'}));
      must(await fox.finance.recordCashMovement({requestId:crypto.randomUUID(),direction:'IN',amountCents:1,reason:'QA new session',note:''}));
      must(await fox.orders.addProduct({tableId:'M6',productId:'KAFE-1'}));
      must(await fox.orders.addProduct({tableId:'M13',productId:'KAFE-1'}));
      return {closed,report:await fox.finance.report({period:'ALL'}),preview:await fox.finance.cashPreview({openingCents:5000})};
    `);
    assert.equal(fixture.closed.expectedCents,5170);assert.equal(fixture.closed.differenceCents,-2);
    assert.equal(fixture.report.operatingResultCents,-20);
    financeBefore={report:fixture.report,preview:fixture.preview};
    report=await api(`return fox.reports.getSalesReport('ALL');`);
    okay(true,'rc.1 fixture includes expense correction, external expense, stock loss, paid supply, movements, closed/open sessions and OPEN M13');
  }
  const beforeUpgrade=snapshot();
  if(historical) {
    evidence.before=historicalEvidence(beforeUpgrade,report);
    assert.deepEqual(evidence.before.migrations,historical==='A'?[1,2,3]:[1,2,3,4],'Source migration history');
    assert.equal(evidence.before.receipts.length,historical==='A'?0:1,'Source receipt capability and count');
    for(const row of beforeUpgrade.tables.receipt_documents??[]) {
      assert.equal(digest(row.payload_json),row.payload_hash,'Historical receipt payload SHA-256');
    }
    evidence.stage='install and launch target';
  }
  fs.writeFileSync(path.join(directory,'before-upgrade.json'),JSON.stringify(beforeUpgrade,null,2));await close();
  installVersion(installerB);session=await launch();evaluate=session.evaluate;command=session.command;
  const upgraded=snapshot();
  if(historical) {
    evidence.stage='post-upgrade comparisons';
    const targetLinks=captureOwnedShortcuts('upgrade');
    assert.ok(targetLinks.every(link=>path.basename(link.path)==='MALERA POS.lnk'),'Upgrade replaces FOX shortcuts with MALERA shortcuts');
    evidence.after=historicalEvidence(upgraded,await api("return fox.reports.getSalesReport('ALL');"));
    assert.deepEqual(evidence.after.migrations,[1,2,3,4,5,6],'Target legacy migrations');
    assert.deepEqual(evidence.after.receipts,evidence.before.receipts,'Receipt history unchanged');
    assert.equal(evidence.after.stock,18,'Stock quantity preserved');
  }
  const canonical=['M1','M2','M3','M4','M5','M6','M7','M8','M9','M10','M11','M12','M13','SH1','SH2','SH3','SH4','T1','T2','T3','T4','T5','T6','T7','T8','T9','T10'];
  assert.deepEqual(upgraded.tables.cafe_tables.map(t=>t.code).sort(),[...canonical].sort());
  assert.deepEqual(await evaluate('[...document.querySelectorAll("[data-table-code]")].map(e=>e.dataset.tableCode).sort()'),[...canonical].sort());
  const ownerLabels=['B1','B2','B3','B4','B5','B6','B7','B8','B9','B10','B11','B12','J11','SH1','SH2','SH3','SH4','J1','J2','J3','J4','J5','J6','J7','J8','J9','J10'];
  assert.deepEqual(await evaluate('[...document.querySelectorAll("[data-table-code]")].map(e=>e.querySelector("strong").textContent).sort()'),[...ownerLabels].sort());
  okay(true,'actual upgraded executable preserves canonical 27 storage IDs and exact owner-approved B/J labels');
  fs.writeFileSync(path.join(directory,'after-upgrade.json'),JSON.stringify(upgraded,null,2));
  evidence.identityPreservation={before:Object.fromEntries(Object.entries(beforeUpgrade.tables).map(([name,rows])=>[name,rows.length])),after:Object.fromEntries(Object.entries(upgraded.tables).map(([name,rows])=>[name,rows.length])),canonical};
  if(financeBefore){
    const after={report:await api(`return fox.finance.report({period:'ALL'});`),preview:await api(`return fox.finance.cashPreview({openingCents:5000});`)};
    assert.deepEqual(after,financeBefore);
    const hash=rows=>createHash('sha256').update(JSON.stringify(rows)).digest('hex');
    evidence.financialPreservation={before:financeBefore,after,tableHashes:Object.fromEntries(Object.keys(beforeUpgrade.tables).filter(name=>name!=='schema_migrations').map(name=>[name,{before:hash(beforeUpgrade.tables[name]),after:hash(upgraded.tables[name])}]))};
    const open=await api(`return fox.orders.getForTable('M13');`);okay(open.order?.totalCents===100&&open.table.code==='M13','OPEN M13 retained through actual rc.1 to rc.2 installer upgrade');
    const receipts=upgraded.tables.receipt_documents.map(row=>JSON.parse(row.payload_json));okay(receipts.some(doc=>doc.tableCode==='B5'),'immutable rc.1 receipt preserved while operational Reports uses M5');
  }
  for(const [table,rows] of Object.entries(beforeUpgrade.tables)) {
    if(table==='schema_migrations') {for(const row of rows)assert.ok(upgraded.tables[table].some(r=>JSON.stringify(r)===JSON.stringify(row)));}
    else if(table==='settings') {for(const row of rows)assert.deepEqual(upgraded.tables[table].find(r=>r.key===row.key),row);}
    else assert.deepEqual(upgraded.tables[table],rows,`Upgrade preserves ${table}`);
  }
  const upgradedReport=await api(`return fox.reports.getSalesReport('ALL');`);
  for(const key of ['summary','cashCents','cardCents','unknownPaymentCents','period'])assert.deepEqual(upgradedReport[key],report[key],`Upgrade preserves sales report ${key}`);
  for(const oldSale of report.recentSales){const newSale=upgradedReport.recentSales.find(s=>s.id===oldSale.id);for(const [key,value] of Object.entries(oldSale))assert.deepEqual(newSale[key],value);}
  evidence.checks.push('real installer A to B preserves every old business row and report value; additive receipt migration permitted');
  if(Math.max(...upgraded.tables.schema_migrations.map(row=>row.version))>Math.max(...beforeUpgrade.tables.schema_migrations.map(row=>row.version))){
    const backups=path.join(dataDirectory,'backups');assert.ok(fs.existsSync(backups),'Required pre-migration backup directory');
    const automatic=fs.readdirSync(backups).filter(name=>/^FOX-before-v\d+-.*\.sqlite$/.test(name));assert.ok(automatic.length);
    assert.deepEqual(snapshot(path.join(backups,automatic.at(-1))).tables,beforeUpgrade.tables);
    okay(true,'installed pre-migration backup exactly preserves old state');
  }
  if(receiptTargetFile){
    const target=JSON.parse(fs.readFileSync(receiptTargetFile,'utf8'));assert.ok(target.Printer.startsWith('FOX QA Receipt '));
    okay((await api('return fox.receipts.getSettings();')).autoPrint===false,'upgraded receipt auto-print safely OFF');
    okay(upgraded.tables.receipt_documents.length===0&&upgraded.tables.receipt_print_jobs.length===0,'upgrade has no invented historical receipts/jobs');
    const printers=await api('return fox.receipts.listPrinters();');okay(printers.ok&&printers.data.some(p=>p.deviceName===target.Printer),'installed Windows printer discovery');
    okay((await api(`return fox.receipts.saveSettings({deviceName:${JSON.stringify(target.Printer)},autoPrint:false,paperWidth:80,copies:1});`)).data.saved,'installed printer setting saved');
    const test=await api('return fox.receipts.testPrint();');okay(test.ok,'installed test print request');
    async function submitted(jobId){for(let i=0;i<600;i++){const jobs=await api('return fox.receipts.recentJobs();');const job=jobs.find(j=>j.id===jobId);if(job?.status==='SUBMITTED')return;assert.ok(!['FAILED','UNKNOWN'].includes(job?.status),JSON.stringify(job));await pause(50);}throw Error('Installed receipt submit timed out');}
    async function keepOutput(name){for(let i=0;i<400;i++){if(fs.existsSync(target.Port)&&fs.statSync(target.Port).size>0){try{fs.renameSync(target.Port,path.join(directory,name+'.pdf'));return;}catch(error){if(!['EBUSY','EPERM'].includes(error.code))throw error;}}await pause(50);}throw Error('Installed Windows PDF output missing');}
    await submitted(test.data.id);await keepOutput('installed-test-receipt');okay(true,'installed real webContents.print accepted and Windows spooler produced test PDF');
    assert.deepEqual(snapshot().tables.orders,beforeUpgrade.tables.orders);assert.deepEqual(snapshot().tables.inventory_balances,beforeUpgrade.tables.inventory_balances);
    okay((await api(`return fox.receipts.saveSettings({deviceName:${JSON.stringify(target.Printer)},autoPrint:true,paperWidth:80,copies:1});`)).data.saved,'installed auto-print enabled after test');
    const openOrder=await api(`return fox.orders.getForTable('M6');`);okay(openOrder.order&&openOrder.order.totalCents===100,'pre-upgrade OPEN order survives receipt migration');
    const completed=await api(`return fox.orders.completeOrder({orderId:${JSON.stringify(openOrder.order.id)},expectedRevision:${JSON.stringify(openOrder.order.revision)}});`);okay(completed.ok,'post-upgrade existing order CASH checkout');
    const receiptState=await api(`return fox.receipts.getState(${JSON.stringify(openOrder.order.id)});`);assert.ok(receiptState.ok&&receiptState.data.jobs.length===1);await submitted(receiptState.data.jobs[0].id);await keepOutput('installed-auto-receipt');
    okay((await api(`return (await fox.products.list()).find(p=>p.id==='KAFE-1').stockQuantity;`))===17,'installed auto-print inventory deducted exactly once');
    const beforeCopy=snapshot(),reportCopy=await api("return fox.reports.getSalesReport('ALL');");
    const copy=await api(`const input={saleId:${JSON.stringify(sale.data.orderId)},requestId:crypto.randomUUID()};return Promise.all([fox.receipts.printCopy(input),fox.receipts.printCopy(input)]);`);
    okay(copy.every(r=>r.ok)&&copy[0].data.id===copy[1].data.id,'installed duplicate copy request idempotent');await submitted(copy[0].data.id);await keepOutput('installed-legacy-copy');
    const afterCopy=snapshot();for(const table of ['orders','order_items','order_payments','inventory_balances','inventory_movements','cafe_tables','products','expenses'])assert.deepEqual(afterCopy.tables[table],beforeCopy.tables[table]);assert.deepEqual(await api("return fox.reports.getSalesReport('ALL');"),reportCopy);okay(true,'installed legacy copy preserves finances and stock');
    const printerControl=path.join(directory,'qa-printer-control.ps1');
    fs.writeFileSync(printerControl,`param([string]$Name,[string]$Port,[string]$Action)\n$ErrorActionPreference='Stop'\nif ($Name -notmatch '^FOX QA Receipt [a-f0-9]{32}$' -or $Port -notlike '*fox-qa-print-spool-*') { throw 'Not an owned QA printer' }\nif ($Action -eq 'Remove') { $p=Get-Printer -Name $Name;if ($p.PortName -ne $Port -or $p.DriverName -ne 'Microsoft Print To PDF') { throw 'QA printer mismatch' };Remove-Printer -Name $Name } elseif ($Action -eq 'Add') { Add-Printer -Name $Name -DriverName 'Microsoft Print To PDF' -PortName $Port } else { throw 'Invalid action' }`);
    function controlPrinter(action){const r=spawnSync('powershell.exe',['-NoProfile','-File',printerControl,'-Name',target.Printer,'-Port',target.Port,'-Action',action],{windowsHide:true,encoding:'utf8',timeout:30000});assert.equal(r.status,0,r.stderr);}
    controlPrinter('Remove');let printerRemoved=true;
    try{
      for(let i=0;i<100;i++){const discovered=await api('return fox.receipts.listPrinters();');assert.ok(discovered.ok);if(!discovered.data.some(p=>p.deviceName===target.Printer))break;await pause(50);}
      const disconnectedOrder=await api(`return fox.orders.addProduct({tableId:'M7',productId:'KAFE-1'});`);assert.ok(disconnectedOrder.ok);
      const disconnectedSale=await api(`return fox.orders.completeOrder({orderId:${JSON.stringify(disconnectedOrder.data.order.id)}});`);okay(disconnectedSale.ok,'installed sale succeeds with removed selected printer');
      let failedJob;for(let i=0;i<400;i++){failedJob=(await api(`return fox.receipts.getState(${JSON.stringify(disconnectedSale.data.orderId)});`)).data.jobs[0];if(['FAILED','UNKNOWN'].includes(failedJob?.status))break;await pause(50);}
      okay(failedJob.status==='FAILED'&&failedJob.errorCode==='PRINTER_NOT_FOUND','installed removed printer detected without default fallback');
      const failedSnapshot=snapshot(),failedReport=await api("return fox.reports.getSalesReport('ALL');");
      okay(failedSnapshot.tables.cafe_tables.find(t=>t.code==='M7').status==='FREE'&&failedSnapshot.tables.inventory_balances.find(b=>b.product_id==='KAFE-1').quantity===16,'installed failed receipt still frees table and deducts sale stock once');
      for(let i=0;i<100;i++){if(await evaluate('Boolean(document.querySelector(".print-notice"))'))break;await pause(50);}okay(await evaluate('document.querySelector(".print-notice")?.textContent.includes("Shitja #000003 u përfundua")'),'installed failure UI distinguishes completed sale');
      controlPrinter('Add');printerRemoved=false;
      const retry=await api(`return fox.receipts.retry(${JSON.stringify(failedJob.id)});`);assert.ok(retry.ok);await submitted(retry.data.id);await keepOutput('installed-retried-receipt');
      const retried=snapshot();for(const table of ['orders','order_items','order_payments','inventory_balances','inventory_movements','cafe_tables','products','expenses'])assert.deepEqual(retried.tables[table],failedSnapshot.tables[table]);assert.deepEqual(await api("return fox.reports.getSalesReport('ALL');"),failedReport);okay(true,'installed intentional retry after reconnection preserves financial state');
    }finally{
      if(printerRemoved)controlPrinter('Add');
    }
    await evaluate("document.querySelector('[data-nav=settings]').click()");await pause(300);okay(await evaluate(`Boolean(document.querySelector('[aria-label="Printeri i kuponit"]'))`),'installed receipt settings screen');
    for(let i=0;i<100;i++){if(await evaluate(`document.querySelector('[aria-label="Printeri i kuponit"]').value===${JSON.stringify(target.Printer)}`))break;await pause(50);}
    okay(await evaluate(`document.querySelector('[aria-label="Printeri i kuponit"]').value===${JSON.stringify(target.Printer)}`),'installed Settings shows exact persisted device');
    await evaluate(`document.querySelector('.receipt-auto input').click()`);
    for(let i=0;i<100&&(await api('return fox.receipts.getSettings();')).autoPrint;i++)await pause(50);
    okay((await api('return fox.receipts.getSettings();')).autoPrint===false,'installed UI turns auto-print OFF');
    await pause(150);await evaluate(`document.querySelector('.receipt-auto input').click()`);
    for(let i=0;i<100&&!(await api('return fox.receipts.getSettings();')).autoPrint;i++)await pause(50);
    okay((await api('return fox.receipts.getSettings();')).autoPrint===true,'installed UI turns tested auto-print ON');
    await pause(150);const existingJobs=await api('return fox.receipts.recentJobs();');
    await evaluate(`Array.from(document.querySelectorAll('.receipt-settings button')).find(b=>b.textContent==='Testo printerin').click()`);
    let uiTest;for(let i=0;i<100;i++){uiTest=(await api('return fox.receipts.recentJobs();')).find(j=>j.kind==='TEST'&&!existingJobs.some(old=>old.id===j.id));if(uiTest)break;await pause(50);}
    assert.ok(uiTest);await submitted(uiTest.id);await keepOutput('installed-ui-test-receipt');okay(true,'installed Testo printerin button executes real Windows pipeline');
    fs.writeFileSync(path.join(directory,'installed-receipt-settings.png'),Buffer.from((await command('Page.captureScreenshot',{format:'png'})).data,'base64'));
    const beforeRestart=snapshot();await close();session=await launch();evaluate=session.evaluate;command=session.command;assert.deepEqual(snapshot(),beforeRestart);okay((await api('return fox.receipts.getSettings();')).autoPrint===true,'installed printer config and receipt history persist through restart');
    evidence.receiptPipeline={windowsSpooler:true,physicalThermalPrinter:false,offlineRenderer:true};
  }
  if(historical) {
    evidence.stage='restart';
    const identityPath=path.join(dataDirectory,'fox-data-identity.json');
    const identity=fs.readFileSync(identityPath);
    await close();session=await launch();evaluate=session.evaluate;command=session.command;
    assert.deepEqual(snapshot(),upgraded,'Restart leaves business data and migrations unchanged');
    assert.deepEqual(fs.readFileSync(identityPath),identity,'Restart retains legacy recovery identity');
    okay(true,'Clean restart preserves SQLite and legacy identity');
  }
  const beforeReload=snapshot(),trustedUrl=await evaluate('location.href');
  await evaluate('location.reload()');await pause(300);
  for(let i=0;i<100;i++){if(await evaluate('Boolean(window.fox && document.querySelectorAll("[data-table-code]").length===27)'))break;await pause(50);}
  okay(await evaluate('performance.getEntriesByType("navigation")[0].type')==='reload','installed own-page retry reload works');
  await evaluate(`location.href='https://example.invalid/'`);await pause(200);
  assert.equal(await evaluate('location.href'),trustedUrl);assert.deepEqual(snapshot(),beforeReload);
  okay(true,'installed external navigation blocked and reload preserves all data');
  // Exercise the final installed executable repeatedly, offline and without dev tools on PATH.
  okay((await api(`return fox.inventory.addSupply({requestId:crypto.randomUUID(),productId:'KAFE-1',quantity:200});`)).ok,'installed soak supply');
  const soakInitial=await api(`return fox.reports.getSalesReport('ALL');`);
  const soakStock=await api(`return (await fox.products.list()).find(p=>p.id==='KAFE-1').stockQuantity;`);
  await command('HeapProfiler.collectGarbage');const soakBefore=await command('Memory.getDOMCounters'),soakStart=Date.now();
  const resources=[resourceSample()];let soakRestarts=0;
  for(let cycle=0;cycle<sessionSales;cycle++){
    await evaluate(`document.querySelector('[data-nav=tables]').click()`);await pause(20);
    await evaluate(`document.querySelector('[data-table-code=M5]').click()`);
    const added=await api(`return fox.orders.addProduct({tableId:'M5',productId:'KAFE-1'});`);assert.ok(added.ok);
    const itemId=added.data.order.items[0].id;
    assert.ok((await api(`return fox.orders.incrementItem({tableId:'M5',itemId:${JSON.stringify(itemId)}});`)).ok);
    assert.ok((await api(`return fox.orders.decrementItem({tableId:'M5',itemId:${JSON.stringify(itemId)}});`)).ok);
    assert.ok((await api(`return fox.orders.completeOrder({orderId:${JSON.stringify(added.data.order.id)}});`)).ok);
    await evaluate(`document.querySelector('[data-nav=${cycle%3===0?'settings':cycle%3===1?'reports':'tables'}]').click()`);
    const current=await api(`return fox.reports.getSalesReport('ALL');`);
    assert.equal(current.summary.salesCents,soakInitial.summary.salesCents+(cycle+1)*100);
    assert.equal(current.summary.completedOrders,soakInitial.summary.completedOrders+cycle+1);
    assert.equal((await api(`return fox.data.diagnostics();`)).databaseStatus,'OK');
    await pause(500);
    if(cycle===Math.floor(sessionSales/3)-1||cycle===Math.floor(sessionSales*2/3)-1){const before= snapshot();await close();session=await launch();evaluate=session.evaluate;command=session.command;assert.deepEqual(snapshot(),before);soakRestarts++;}
    if(cycle===Math.floor(sessionSales/2)-1||cycle===sessionSales-1)resources.push(resourceSample());
  }
  assert.equal((await api(`return (await fox.products.list()).find(p=>p.id==='KAFE-1').stockQuantity;`)),soakStock-sessionSales);
  await command('HeapProfiler.collectGarbage');const soakAfter=await command('Memory.getDOMCounters');
  assert.equal(soakAfter.documents,soakBefore.documents);assert.ok(soakAfter.nodes<soakBefore.nodes+3000);assert.ok(soakAfter.jsEventListeners<soakBefore.jsEventListeners+500);
  evidence.soak={passed:true,cycles:sessionSales,durationMs:Date.now()-soakStart,before:soakBefore,after:soakAfter,offline:true,financialTotalsCorrect:true,stockCorrect:true};
  evidence.soak.resources=resources;evidence.soak.actualElectronRestarts=soakRestarts;
  if(historical)evidence.stage='post-upgrade soak checks';
  const beforeReinstall=snapshot();
  if(historical) {
    const receipts=beforeReinstall.tables.receipt_documents;
    assert.equal(receipts.length,evidence.after.receipts.length+sessionSales,'One stored receipt per new CASH sale');
    assert.equal(new Set(receipts.map(row=>row.sale_id)).size,receipts.length,'No duplicate receipts');
    for(const row of receipts)assert.equal(digest(row.payload_json),row.payload_hash,'Stored receipt payload SHA-256');
    evidence.soak.verifiedReceiptCount=receipts.length;
  }
  if(historical)evidence.stage='uninstall and cleanup';
  await close();const uninstaller=fs.readdirSync(install).find(n=>/^Uninstall.*\.exe$/i.test(n));assert.ok(uninstaller);
  const firstUninstallStarted=Date.now(),uninstalled=spawnSync(path.join(install,uninstaller),['/S'],{windowsHide:true,timeout:120000});evidence.uninstall={first:{status:uninstalled.status,durationMs:Date.now()-firstUninstallStarted}};assert.equal(uninstalled.status,0);
  okay(fs.existsSync(databaseFile),'uninstall preserves userData');
  await waitForExecutableRemoved('first');await waitForOwnedShortcutsRemoved('firstUninstall');
  installVersion(installerB);captureOwnedShortcuts('reinstall');session=await launch();assert.deepEqual(snapshot(),beforeReinstall);evidence.checks.push('actual reinstall preserves all business rows and receipt history');await close();
  // Remove QA installation and its shortcuts/registration, retaining test evidence.
  const finalUninstaller=fs.readdirSync(install).find(n=>/^Uninstall.*\.exe$/i.test(n));assert.ok(finalUninstaller);
  const finalUninstallStarted=Date.now(),cleanup=spawnSync(path.join(install,finalUninstaller),['/S'],{windowsHide:true,timeout:120000});evidence.uninstall.final={status:cleanup.status,durationMs:Date.now()-finalUninstallStarted};assert.equal(cleanup.status,0);
  okay(fs.existsSync(databaseFile),'final uninstall preserves userData');
  await waitForExecutableRemoved('final');await waitForOwnedShortcutsRemoved('finalUninstall');
  if(historical) {
    for(const link of unrelatedShortcuts)fs.rmSync(link.path,{force:true});
    unrelatedShortcuts=[];
    const targets=validateCleanup();
    fs.rmSync(targets.dataDirectory,{recursive:true});
    fs.rmSync(targets.directory,{recursive:true});
  }
  evidence.passed=true;
} catch(error) {evidence.passed=false;evidence.error=historical?{name:error.name,message:error.message.split('\n')[0],assertion:(error.stack??'').split('\n').find(line=>line.includes('verify-installed.mjs'))}:{name:error.name,message:error.message,stack:error.stack};await close(true).catch(()=>{});throw error;}
finally {for(const link of unrelatedShortcuts)fs.rmSync(link.path,{force:true});writeEvidence();console.log(`Installed verification evidence: ${directory}`);if(evidenceOutput)console.log(`Sanitized installed evidence: ${evidenceOutput}`);}
