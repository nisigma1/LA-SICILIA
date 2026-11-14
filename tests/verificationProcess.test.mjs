import {expect,it} from 'vitest';
import {runVerificationProcess} from '../scripts/verification-process.mjs';
import fs from 'node:fs';import os from 'node:os';import path from 'node:path';

const env={...process.env,ELECTRON_RUN_AS_NODE:'1'};
it('preserves successful and failed child exit codes instead of reporting unconditional PASS',async()=>{
 expect(await runVerificationProcess(process.execPath,['-e','process.exit(0)'],{env,timeoutMs:5000})).toMatchObject({status:0,timedOut:false});
 expect(await runVerificationProcess(process.execPath,['-e','process.exit(7)'],{env,timeoutMs:5000})).toMatchObject({status:7,timedOut:false});
});
it('returns a failed process result when a verification executable cannot be spawned',async()=>{
 expect(await runVerificationProcess(path.join(os.tmpdir(),'fox-missing-verifier-executable.exe'),[],{env,timeoutMs:100})).toMatchObject({status:null,timedOut:false});
});
it('a timed-out Windows verifier removes its own child tree and does not leave an orphan',async()=>{
 const directory=fs.mkdtempSync(path.join(os.tmpdir(),'fox-verifier-process-')),pidFile=path.join(directory,'child.json');
 try{
  const script=process.platform==='win32'?`const {spawn}=require('node:child_process'),fs=require('node:fs');const child=spawn(process.execPath,['-e','setInterval(()=>{},1000)'],{env:process.env,windowsHide:true,stdio:'ignore'});fs.writeFileSync(${JSON.stringify(pidFile)},JSON.stringify({pid:child.pid}));setInterval(()=>{},1000);`:'setInterval(()=>{},1000)';
  const result=await runVerificationProcess(process.execPath,['-e',script],{env,timeoutMs:1500});expect(result).toMatchObject({status:null,timedOut:true});expect(result).not.toHaveProperty('cleanupError');expect(()=>process.kill(result.pid,0)).toThrow();
  if(process.platform==='win32'){const {pid}=JSON.parse(fs.readFileSync(pidFile,'utf8'));expect(()=>process.kill(pid,0)).toThrow();}
 }finally{const resolved=fs.realpathSync.native(directory);if(path.dirname(resolved)!==fs.realpathSync.native(os.tmpdir())||!path.basename(resolved).startsWith('fox-verifier-process-'))throw Error('Unsafe verifier cleanup');fs.rmSync(resolved,{recursive:true,force:true});}
});
