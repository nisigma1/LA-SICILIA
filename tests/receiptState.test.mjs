import {beforeAll,describe,expect,it} from 'vitest';
import {buildSync} from 'esbuild';
import {spawnSync} from 'node:child_process';
import fs from 'node:fs';import path from 'node:path';import electron from 'electron';
import {createQaDirectory} from '../scripts/qa-directory.mjs';
let results;
beforeAll(()=>{
 const directory=createQaDirectory('receipt-state');
 buildSync({entryPoints:['tests/fixtures/receipt-state-renderer.jsx'],outfile:path.join(directory,'renderer.js'),bundle:true,platform:'browser',format:'iife'});
 buildSync({entryPoints:['tests/fixtures/receipt-state-main.mjs'],outfile:path.join(directory,'main.cjs'),bundle:true,platform:'node',format:'cjs',external:['electron','better-sqlite3'],banner:{js:`module.paths.unshift(${JSON.stringify(path.resolve('node_modules'))});`}});
 fs.copyFileSync('tests/fixtures/receipt-state-preload.cjs',path.join(directory,'preload.cjs'));
 fs.writeFileSync(path.join(directory,'index.html'),'<html><head><meta charset="UTF-8"></head><body><div id="root"></div><script src="renderer.js"></script></body></html>');
 const env={...process.env};delete env.ELECTRON_RUN_AS_NODE;for(const key of Object.keys(env))if(key.startsWith('FOX_'))delete env[key];
 const run=spawnSync(electron,[path.join(directory,'main.cjs'),directory],{env,windowsHide:true,encoding:'utf8',timeout:55000});
 expect(run.status,run.error?.message??run.stderr).toBe(0);
 results=JSON.parse(fs.readFileSync(path.join(directory,'results.json'),'utf8'));
 fs.mkdirSync('outputs/post-audit-remediation',{recursive:true});fs.writeFileSync('outputs/post-audit-remediation/lot4-receipt-state-latest.json',JSON.stringify({directory,results},null,2));
},60000);
describe('BUG-04 receipt authoritative read states',()=>{
 for(const name of ['LOADING','NO_JOB','READ_FAILURE','RESULT_READ_FAILURE','READ_RETRY','POLL_RACE','POLL_FAILURE','UNMOUNT_READ','SALE_CHANGE','STALE_READ_DURING_COPY','POLL_DURING_RECOVERY'])it(name,()=>expect(results.find(r=>r.name===name)).toMatchObject({passed:true}));
 it('shows LA SICILIA internal receipt evidence without print actions or polling',()=>expect(results.find(r=>r.name==='LA_INTERNAL_RECEIPT')).toMatchObject({passed:true}));
});
describe('BUG-05 receipt write certainty and isolation',()=>{
 for(const name of ['CONFIRMED_REJECTION','LOST_AFTER_COMMIT','LOST_BEFORE_COMMIT','RECOVERY_READ_FAILURE','SECOND_COPY','RECOVER_THEN_SECOND_COPY','DOUBLE_CLICK','UNMOUNT_MUTATION','RETRY_LOST_RESPONSE','BACKUP_RESTART'])it(name,()=>expect(results.find(r=>r.name===name)).toMatchObject({passed:true}));
});
describe('Settings targeted lost-response recovery',()=>{
 for(const name of ['SETTINGS_LOST_RESPONSE','SETTINGS_RECOVERY_FAILURE','SETTINGS_UNMOUNT'])it(name,()=>expect(results.find(r=>r.name===name)).toMatchObject({passed:true}));
});
