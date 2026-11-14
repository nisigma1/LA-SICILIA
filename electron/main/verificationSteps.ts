// Developer verifier diagnostics only; never imported by the production entry path.
import fs from 'node:fs';
import path from 'node:path';
import {assertQaDirectory} from '../database/safety';

export function verificationSteps(directory:string,scope:'runtime'|'orders'|'order-restart') {
  assertQaDirectory(directory);
  const file=path.join(directory,scope+'-steps.jsonl');
  let sequence=0;
  const write=(entry:Record<string,unknown>)=>fs.appendFileSync(file,JSON.stringify({at:new Date().toISOString(),scope,...entry})+'\n');
  return async function step<T>(label:string,operation:()=>Promise<T>,timeoutMs=10000):Promise<T> {
    const id=++sequence,started=Date.now();
    write({id,label,state:'STARTED'});
    let timer:ReturnType<typeof setTimeout>|undefined;
    let timedOut=false;
    try {
      const result=await Promise.race([
        Promise.resolve().then(operation),
        new Promise<never>((_,reject)=>{timer=setTimeout(()=>{timedOut=true;reject(Error(`FOX_QA_STEP_TIMEOUT: ${scope}/${label} (${timeoutMs}ms)`));},timeoutMs);}),
      ]);
      write({id,label,state:'PASSED',elapsedMs:Date.now()-started});
      return result;
    } catch(error) {
      write({id,label,state:timedOut?'TIMED_OUT':'FAILED',elapsedMs:Date.now()-started,error:String(error).slice(0,1000)});
      throw error;
    } finally {if(timer)clearTimeout(timer);}
  };
}
