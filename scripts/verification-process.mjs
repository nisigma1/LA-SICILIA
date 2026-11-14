import {spawn,spawnSync} from 'node:child_process';

// Own only the process launched here. A synchronous Electron child can otherwise
// keep a verifier waiting after its timeout or leave GPU/renderer descendants.
export async function runVerificationProcess(executable,args,{env,timeoutMs=120000}) {
  const started=Date.now();
  return new Promise(resolve=>{
    const child=spawn(executable,args,{env,stdio:'inherit',windowsHide:true});
    let settled=false;
    let timer;
    const finish=result=>{
      if(settled)return;
      settled=true;clearTimeout(timer);
      resolve({...result,pid:child.pid,durationMs:Date.now()-started});
    };
    child.once('error',error=>finish({status:null,signal:null,timedOut:false,error:String(error)}));
    child.once('exit',(status,signal)=>finish({status,signal,timedOut:false}));
    timer=setTimeout(()=>{
      let cleanupError;
      if(process.platform==='win32'){
        const killed=spawnSync('taskkill',['/PID',String(child.pid),'/T','/F'],{windowsHide:true,encoding:'utf8',timeout:5000});
        if(killed.status!==0){cleanupError='Owned process tree cleanup failed: '+(killed.error?.message??killed.stderr);child.kill('SIGKILL');}
      }else child.kill('SIGKILL');
      child.unref();
      finish({status:null,signal:null,timedOut:true,error:`Verification process exceeded ${timeoutMs}ms`,...(cleanupError?{cleanupError}:{})});
    },timeoutMs);
  });
}
