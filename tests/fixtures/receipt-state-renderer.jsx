import React from 'react';
import {createRoot} from 'react-dom/client';
import {ReceiptActions} from '../../src/components/ReceiptActions';
import {Settings} from '../../src/pages/Settings';

const root=createRoot(document.getElementById('root'));
const reads=[],copies=[],retries=[],settingReads=[],nameWrites=[],intervals=new Map(),errors=[];
const nativeInterval=window.setInterval.bind(window),nativeClear=window.clearInterval.bind(window);
let next=100000,mode='OK',settingsMode='OK',controlSettings=false,deferredCopy;
window.setInterval=(callback,ms,...args)=>{if(ms!==1500)return nativeInterval(callback,ms,...args);const id=next++;intervals.set(id,callback);return id;};
window.clearInterval=id=>{if(!intervals.delete(id))nativeClear(id);};
const originalError=console.error.bind(console);
console.error=(...args)=>{errors.push(args.map(String).join(' '));originalError(...args);};
window.fox={
 receipts:{
  getState:saleId=>new Promise((resolve,reject)=>reads.push({saleId,resolve,reject})),
  printCopy:input=>{copies.push(input);if(mode==='DEFER')return new Promise((resolve,reject)=>{deferredCopy=()=>window.auditBackend.copy(input,'OK').then(resolve,reject);});return window.auditBackend.copy(input,mode);},
  retry:id=>{retries.push(id);return window.auditBackend.retry(id,mode);},
  getSettings:async()=>({deviceName:null,displayName:null,autoPrint:false,paperWidth:80,copies:1}),
  listPrinters:async()=>({ok:true,data:[]}),recentJobs:async()=>[],
 },
 settings:{get:()=>controlSettings?new Promise((resolve,reject)=>settingReads.push({resolve,reject})):window.auditBackend.settings(),
  updateBusinessName:input=>{nameWrites.push(input);return window.auditBackend.saveName(input,settingsMode);}},
 products:{list:async()=>[]},data:{diagnostics:async()=>{throw Error('Unneeded diagnostic read in isolated component test');}},
};
window.receiptAudit={reads,copies,retries,settingReads,nameWrites,errors,
 async resolve(index,value){const request=reads[index];request.resolve(value??await window.auditBackend.state(request.saleId));},
 reject(index){reads[index].reject(Error('Controlled read loss'));},
 tick(){for(const callback of [...intervals.values()])callback();},
 mode(value){mode=value;},releaseCopy(){deferredCopy();},
 mount(id,internalOnly){root.render(<ReceiptActions saleId={id} internalOnly={internalOnly}/>);},
 unmount(){root.render(<p data-outside>Outside receipt view</p>);},
 settings(){root.render(<Settings/>);},
 settingsMode(value){settingsMode=value;controlSettings=true;},
 async resolveSetting(index){settingReads[index].resolve(await window.auditBackend.settings());},
 rejectSetting(index){settingReads[index].reject(Error('Controlled settings read loss'));},
};
root.render(<ReceiptActions saleId={new URLSearchParams(location.search).get('saleId')}/>);
