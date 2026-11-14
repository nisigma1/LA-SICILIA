import assert from 'node:assert/strict';import type {BrowserWindow} from 'electron';
/** Native QA driver: use the same renderer epoch/unmount path as the operator. */
export function staffUiDriver(window:BrowserWindow){
 const js=(code:string)=>window.webContents.executeJavaScript(code);
 const pause=(ms:number)=>new Promise<void>(resolve=>setTimeout(resolve,ms));
 const until=async(code:string)=>{for(let i=0;i<240;i++){if(await js(code))return;await pause(25);}throw Error('Staff UI lifecycle condition: '+code);};
 async function login(id:string,pin:string){
  for(let attempt=0;attempt<8;attempt++){
   await until(`!!document.querySelector('#staff-pin:not(:disabled)')&&Array.from(document.querySelector('#staff-name').options).some(o=>o.value===${JSON.stringify(id)})`);
   await js(`(()=>{const select=document.querySelector('#staff-name');select.value=${JSON.stringify(id)};select.dispatchEvent(new Event('change',{bubbles:true}));const input=document.querySelector('#staff-pin');input.focus();input.select();})()`);
   await window.webContents.insertText(pin);
   await js('document.querySelector(".staff-login form").requestSubmit();new Promise(r=>requestAnimationFrame(r))');
   await until('!!document.querySelector(".staff-operator")||!!document.querySelector(".staff-login [role=status]")?.textContent');
   if(await js('!!document.querySelector(".staff-operator")')){
    const status=await js('fox.staff.status()');assert.equal(status.state,'AUTHENTICATED');assert.equal(status.staff.id,id);
    await until(`document.querySelector('.staff-operator>span')?.textContent===${JSON.stringify(status.staff.name)}`);return;
   }
   const message=String(await js('document.querySelector(".staff-login [role=status]").textContent'));
   const retry=/Provo përsëri pas (\d+) sekondash/.exec(message);
   if(!retry)throw Error('Native staff form rejected legitimate login');
   // This is the existing UI's security throttle, not a startup settling delay.
   await pause(Number(retry[1])*1000+10);
  }
  throw Error('Native staff form throttle');
 }
 async function logout(){
  await until('!!document.querySelector(".staff-operator button")');
  await js('document.querySelector(".staff-operator button").click()');
  await until('!!document.querySelector("#staff-pin")&&!document.querySelector(".staff-operator")');
  await until('fox.staff.status().then(s=>s.state!=="AUTHENTICATED")');
 }
 async function management(){
  await until('Array.from(document.querySelectorAll("nav button")).some(b=>b.textContent==="Punonjësit")');
  await js('Array.from(document.querySelectorAll("nav button")).find(b=>b.textContent==="Punonjësit").click()');
  await until('!!document.querySelector("[data-staff-name]:not(:disabled)")');
 }
 return{login,logout,management,until};
}
