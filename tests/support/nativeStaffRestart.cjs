// Isolated Electron host only. No application/preload imports this module.
const {app,ipcMain}=require('electron'),fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const root=process.env.FOX_VERIFY_DIR,out=process.env.FOX_BR_OUT,cycle=process.env.FOX_BR_CYCLE,stage=process.env.FOX_BR_STAGE;
assert.equal(process.env.NODE_ENV,'test');assert.equal(process.env.FOX_VERIFY_MANUAL,'1');assert.ok(path.basename(root).startsWith('fox-qa-u5br-'));assert.ok(fs.existsSync(path.join(root,'.fox-qa.json')));
const ids=JSON.parse(fs.readFileSync(path.join(root,'governance-qa-ids.json'))),checkpoint=path.join(root,'restart-case.json'),policy=require(process.env.FOX_BR_POLICY),driver=require(process.env.FOX_BR_DRIVER),events=[],errors=[],handlers=new Map();let window,phase='main.start',held,releases=[],sequence=0;const started=performance.now();
const record=(kind,details={})=>events.push({n:events.length+1,ms:+(performance.now()-started).toFixed(3),phase,kind,...details});
function principal(event){try{const s=handlers.get('fox:staff:status')?.(event);return {state:s?.state,actor:s?.staff?.id===ids.owner?'qa-owner':s?.staff?'qa-worker':null,view:s?.viewId,role:s?.staff?.id===ids.owner?'OWNER':null};}catch{return{state:'UNAVAILABLE'};}}
const handle=ipcMain.handle.bind(ipcMain);ipcMain.handle=(channel,action)=>{handlers.set(channel,action);handle(channel,(event,...args)=>{const request=++sequence,captured=principal(event);record('ipc.begin',{request,channel,required:policy.ipcPolicy(channel)?.permissions??[],...captured});let value;try{value=action(event,...args);}catch(error){record('ipc.denied',{request,channel,code:String(error).includes('AUTH_DENIED')?'AUTH_DENIED':'OTHER',...principal(event)});throw error;}
 return Promise.resolve(value).then(async result=>{record('ipc.allowed',{request,channel,...principal(event)});if(held===channel){held=undefined;record('response.held',{request,channel,admittedView:captured.view});await new Promise(resolve=>releases.push(resolve));record('response.released',{request,channel,...principal(event)});}return result;},error=>{record('ipc.denied',{request,channel,code:String(error).includes('AUTH_DENIED')?'AUTH_DENIED':'OTHER',...principal(event)});throw error;});});};
const js=code=>window.webContents.executeJavaScript(code),delay=ms=>new Promise(r=>setTimeout(r,ms));
const deny=async(code,expected='AUTH_DENIED')=>{const result=await js(`(${code}).then(()=>({denied:false}),e=>({denied:String(e).includes(${JSON.stringify(expected)})}))`);assert.equal(result.denied,true);record('expected.denial',{expected});};
async function negativeLogin(person){for(let i=0;i<8;i++){const r=await js('fox.staff.login('+JSON.stringify({staffId:person,pin:process.env.FOX_QA_WAITER_SECRET})+')');if(r.code==='DELAY'){await delay(r.retryAfterMs+10);continue;}assert.equal(r.ok,false);assert.equal(r.code,'INVALID');record('deactivated.login-refused');return;}throw Error('Inactive login throttle');}
async function change(value){for(let i=0;i<8;i++){const r=await js('fox.governance.change('+JSON.stringify({...value,requestId:value.requestId,currentPin:process.env.FOX_QA_OWNER_SECRET})+').then(v=>({ok:true}),e=>({ok:false,delay:String(e).includes("STAFF_DELAY")}))');if(r.ok)return;if(r.delay){await delay(1010);continue;}throw Error('Native synthetic staff mutation failed');}throw Error('Staff step-up throttle');}
app.on('browser-window-created',(_e,w)=>{window=w;record('window.created');w.webContents.on('dom-ready',()=>record('renderer.dom-ready'));w.webContents.on('console-message',d=>{if(d.level==='error'){errors.push(d.message);record('renderer.error',{code:d.message.includes('AUTH_DENIED')?'AUTH_DENIED':'OTHER'});}});w.webContents.once('did-finish-load',()=>{void run().catch(error=>{fs.writeFileSync(path.join(out,cycle+'-'+stage+'-failure.json'),JSON.stringify({error:String(error),events,rendererErrors:errors},null,2));console.error('Restart matrix failed',String(error));app.exit(1);});});});
async function run(){
 const ui=driver.staffUiDriver(window);await ui.until('!!document.querySelector("#staff-pin")');assert.equal((await js('fox.staff.status()')).state,'UNAUTHENTICATED');record('fresh-process.unauthenticated');
 await deny('fox.governance.list()');assert.equal(await js('!!document.querySelector(".staff-management")'),false);record('unauthorized-screen-not-loaded');
 let person=fs.existsSync(checkpoint)?JSON.parse(fs.readFileSync(checkpoint,'utf8')):{};
 if(stage==='before'){
  phase='normal-ui.owner-login';await ui.login(ids.owner,process.env.FOX_QA_OWNER_SECRET);await ui.management();assert.ok((await js('fox.governance.list()')).some(p=>p.id===ids.owner));record('authorized.staff-screen-loaded');
  if(['deactivated','downgraded','pending-switch','admin-audit'].includes(cycle)){
   person.id=crypto.randomUUID();const permissions=['tables.read','catalog.read','orders.read',...(cycle==='downgraded'?['reports.financial.read']:[])];
   await change({action:'CREATE',requestId:crypto.randomUUID(),targetId:person.id,expectedRevision:0,name:'Punonjësi QA',role:cycle==='downgraded'?'MANAGER':'WAITER',permissions,pin:process.env.FOX_QA_WAITER_SECRET});
   if(cycle==='deactivated')await change({action:'STATUS',requestId:crypto.randomUUID(),targetId:person.id,expectedRevision:1,active:false});
   if(cycle==='downgraded'||cycle==='admin-audit')await change({action:'POLICY',requestId:crypto.randomUUID(),targetId:person.id,expectedRevision:1,role:cycle==='downgraded'?'WAITER':'MANAGER',permissions:['tables.read','catalog.read','orders.read']});
   const audit=await js('fox.governance.audit()');assert.ok(audit.filter(e=>e.outcome==='SUCCEEDED').every(e=>e.actor_id===ids.owner));record('trusted.staff-mutation-audit',{count:audit.filter(e=>e.outcome==='SUCCEEDED').length});
  }
  if(cycle==='pending-switch'){
   phase='hold-owner-roster';held='fox:staff:roster';await js('Array.from(document.querySelectorAll(".staff-management button")).find(b=>b.textContent==="Rifresko listën").click()');for(let i=0;i<240&&!releases.length;i++)await delay(25);assert.equal(releases.length,1);
   await ui.logout();await ui.login(person.id,process.env.FOX_QA_WAITER_SECRET);for(const release of releases.splice(0))release();await js('new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))');assert.equal(await js('!!document.querySelector(".staff-management")'),false);assert.equal((await js('fox.staff.status()')).staff.id,person.id);await deny('fox.governance.list()');record('old-owner-response-cannot-grant-worker-authority');
  }
  if(cycle==='reload'){
   phase='renderer.reload';const oldView=(await js('fox.staff.status()')).viewId;await window.webContents.reload();await ui.until('!!document.querySelector(".staff-operator")');await ui.management();assert.equal((await js('fox.staff.status()')).viewId,oldView);record('renderer-reload-keeps-only-current-main-session');
  }
  if(cycle==='location-mismatch'){
   phase='foreign-context-rejected';const before=(await js('fox.governance.list()')).length;await deny('fox.governance.change('+JSON.stringify({action:'STATUS',requestId:crypto.randomUUID(),targetId:crypto.randomUUID(),expectedRevision:1,active:false,currentPin:process.env.FOX_QA_OWNER_SECRET,locationId:crypto.randomUUID()})+')','STAFF_INPUT');
   await deny('fox.products.update({locationId:'+JSON.stringify(crypto.randomUUID())+'})','CONTEXT_RENDERER_SELECTION');assert.equal((await js('fox.governance.list()')).length,before);record('foreign-selection-no-mutation');
  }
  fs.writeFileSync(checkpoint,JSON.stringify(person));
  if(cycle.startsWith('logged-out')){await ui.logout();await deny('fox.governance.list()');record('before-exit.logged-out');}else record('before-exit.main-session-present',{state:(await js('fox.staff.status()')).state});
 }else{
  phase='restart.reauthentication';
  if(cycle==='deactivated')await negativeLogin(person.id);
  if(cycle==='downgraded'){
   await ui.login(person.id,process.env.FOX_QA_WAITER_SECRET);assert.equal((await js('fox.staff.status()')).staff.permissions.includes('reports.financial.read'),false);await deny('fox.finance.report({period:"ALL"})');await deny('fox.governance.list()');assert.equal(await js('!!document.querySelector("[data-nav=reports]")'),false);record('downgrade-survives-restart');await ui.logout();
  }
  await ui.login(ids.owner,process.env.FOX_QA_OWNER_SECRET);await ui.management();const roster=await js('fox.governance.list()');assert.ok(roster.some(p=>p.id===ids.owner));
  if(person.id){const row=roster.find(p=>p.id===person.id);assert.ok(row);if(cycle==='deactivated')assert.equal(row.active,false);if(cycle==='downgraded')assert.equal(row.role,'WAITER');if(cycle==='admin-audit')assert.equal(row.role,'MANAGER');}
  record('restart.authorized-staff-screen-loaded');await ui.logout();await deny('fox.governance.list()');assert.equal(await js('!!document.querySelector(".staff-management")'),false);
 }
 assert.deepEqual(errors,[]);record('cycle-phase.complete');fs.writeFileSync(path.join(out,cycle+'-'+stage+'.json'),JSON.stringify({passed:true,cycle,stage,profile:'dynamic-v10',sessionSurvivesMainRestart:false,rendererErrors:errors,events},null,2));app.quit();
}
require(process.env.FOX_BR_MAIN);
