import {afterEach,expect,it} from 'vitest';
import fs from 'node:fs';import os from 'node:os';import path from 'node:path';
import {verificationSteps} from '../electron/main/verificationSteps';
import {build} from 'esbuild';
const directories:string[]=[];
function fixture(){const directory=fs.mkdtempSync(path.join(os.tmpdir(),'fox-qa-step-test-'));directories.push(directory);fs.writeFileSync(path.join(directory,'.fox-qa.json'),JSON.stringify({version:1,directory}));return {directory,step:verificationSteps(directory,'orders')};}
afterEach(()=>{for(const directory of directories.splice(0)){const resolved=fs.realpathSync.native(directory);if(path.dirname(resolved)!==fs.realpathSync.native(os.tmpdir())||!path.basename(resolved).startsWith('fox-qa-step-test-'))throw Error('Unsafe verifier cleanup');fs.rmSync(resolved,{recursive:true,force:true});}});
it('a never-settling paint operation fails with the exact stage and retains failure evidence',async()=>{
 const {directory,step}=fixture();await expect(step('paint order-empty-1920.png',()=>new Promise(()=>{}),25)).rejects.toThrow('FOX_QA_STEP_TIMEOUT: orders/paint order-empty-1920.png');
 const events=fs.readFileSync(path.join(directory,'orders-steps.jsonl'),'utf8').trim().split('\n').map(line=>JSON.parse(line));expect(events.map(e=>e.state)).toEqual(['STARTED','TIMED_OUT']);expect(events[1].label).toBe('paint order-empty-1920.png');
});
it('a late native completion cannot turn a timed-out step into a pass',async()=>{
 const {directory,step}=fixture();let complete!:(value:string)=>void;const pending=new Promise<string>(resolve=>{complete=resolve;});await expect(step('capture stalled',()=>pending,25)).rejects.toThrow('FOX_QA_STEP_TIMEOUT');complete('late');await pending;await Promise.resolve();expect(fs.readFileSync(path.join(directory,'orders-steps.jsonl'),'utf8')).not.toContain('PASSED');
});
it('propagates real native failures and successful values without hiding either outcome',async()=>{
 const {directory,step}=fixture();const failure=Error('renderer disconnected');await expect(step('evaluate',()=>Promise.reject(failure))).rejects.toBe(failure);expect(await step('capture',()=>Promise.resolve('pixels'))).toBe('pixels');const states=fs.readFileSync(path.join(directory,'orders-steps.jsonl'),'utf8').trim().split('\n').map(line=>JSON.parse(line).state);expect(states).toEqual(['STARTED','FAILED','STARTED','PASSED']);
});
it('rejects an unmarked directory before writing verifier diagnostics',()=>{
 const directory=fs.mkdtempSync(path.join(os.tmpdir(),'fox-qa-step-test-'));directories.push(directory);expect(()=>verificationSteps(directory,'orders')).toThrow();expect(fs.readdirSync(directory)).toEqual([]);
});
it('production bundling excludes verifier diagnostics and their timeout code',async()=>{
 const result=await build({entryPoints:['electron/main/index.ts'],bundle:true,platform:'node',format:'cjs',external:['electron','better-sqlite3'],define:{FOX_RELEASE:'true'},minifySyntax:true,metafile:true,write:false});
 const included=Object.values(result.metafile!.outputs).flatMap(output=>Object.entries(output.inputs).filter(([,input])=>input.bytesInOutput>0).map(([name])=>name));
 expect(included.some(name=>/electron[\\/]main[\\/]verificationSteps\.ts$/.test(name))).toBe(false);
 expect(result.outputFiles!.some(file=>file.text.includes('FOX_QA_STEP_TIMEOUT')||file.text.includes('-steps.jsonl'))).toBe(false);
});
