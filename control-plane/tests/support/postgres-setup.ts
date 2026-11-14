import fs from 'node:fs';import os from 'node:os';import path from 'node:path';import {randomBytes} from 'node:crypto';import {execFileSync,spawn} from 'node:child_process';import {createServer} from 'node:net';import {setTimeout as delay} from 'node:timers/promises';import {Pool} from 'pg';import type {TestProject} from 'vitest/node';
import {migrateControlPlane} from '../../src/database.js';
export interface QaDatabase {adminUrl:string;ownerUrl:string;apiUrl:string;root:string;database:string}
declare module 'vitest' {export interface ProvidedContext {qaDatabase:QaDatabase}}
export default async function setup(project:TestProject){
 const bin=process.env.FOX_CP_PG_BIN??path.resolve('../work/u5b-postgres/pgsql/bin');for(const name of ['postgres.exe','initdb.exe','pg_ctl.exe'])if(!fs.existsSync(path.join(bin,name)))throw Error('Portable PostgreSQL required; see control-plane/README.md');
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'fox-qa-u5b-pg-')),data=path.join(root,'data'),pwfile=path.join(root,'initial-password');const password=()=>randomBytes(24).toString('hex'),adminPassword=password(),ownerPassword=password(),apiPassword=password();
 if(process.platform==='win32'){const user=process.env.USERDOMAIN+'\\'+process.env.USERNAME;execFileSync('icacls',[root,'/inheritance:r','/grant:r',user+':(OI)(CI)F'],{stdio:'pipe',windowsHide:true});}
 fs.writeFileSync(pwfile,adminPassword,{mode:0o600});execFileSync(path.join(bin,'initdb.exe'),['-D',data,'-U','fox_qa_admin','-A','scram-sha-256','--pwfile='+pwfile,'--encoding=UTF8','--locale=C','--no-instructions'],{stdio:'pipe',windowsHide:true});fs.unlinkSync(pwfile);
 const socket=createServer();await new Promise<void>(r=>socket.listen(0,'127.0.0.1',r));const address=socket.address();if(!address||typeof address==='string')throw Error('QA port');const port=address.port;await new Promise<void>(r=>socket.close(()=>r()));
 fs.writeFileSync(path.join(root,'.fox-control-qa.json'),JSON.stringify({profile:'ISOLATED_QA',port,created:new Date().toISOString()}));
 const fd=fs.openSync(path.join(root,'postgres.log'),'w'),child=spawn(path.join(bin,'postgres.exe'),['-D',data,'-h','127.0.0.1','-p',String(port)],{stdio:['ignore',fd,fd],windowsHide:true});fs.closeSync(fd);
 const url=(user:string,pw:string,db:string)=>`postgresql://${user}:${pw}@127.0.0.1:${port}/${db}`;
 const adminUrl=url('fox_qa_admin',adminPassword,'postgres'),admin=new Pool({connectionString:adminUrl,connectionTimeoutMillis:1000,max:2});
 async function stop(){await admin.end();execFileSync(path.join(bin,'pg_ctl.exe'),['stop','-D',data,'-m','fast','-w'],{stdio:'pipe',windowsHide:true});}
 try{
  let started=false;for(let attempt=0;attempt<100;attempt++){try{await admin.query('SELECT 1');started=true;break;}catch{if(child.exitCode!==null)break;await delay(100);}}if(!started)throw Error('QA PostgreSQL startup failed');
  for(const [role,pw] of [['fox_cp_owner',ownerPassword],['fox_cp_api',apiPassword]]){const sql=(await admin.query("SELECT format('CREATE ROLE %I LOGIN PASSWORD %L NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE', $1::text,$2::text)",[role,pw])).rows[0]!.format;await admin.query(sql);}
  const database='fox_u5b_qa_'+randomBytes(6).toString('hex');const sql=(await admin.query("SELECT format('CREATE DATABASE %I OWNER fox_cp_owner',$1::text)",[database])).rows[0]!.format;await admin.query(sql);
  const ownerUrl=url('fox_cp_owner',ownerPassword,database),apiUrl=url('fox_cp_api',apiPassword,database);const owner=new Pool({connectionString:ownerUrl,max:1});const c=await owner.connect();try{await migrateControlPlane(c);}finally{c.release();await owner.end();}
  project.provide('qaDatabase',{adminUrl:url('fox_qa_admin',adminPassword,database),ownerUrl,apiUrl,root,database});
  return stop;
 }catch(error){await stop().catch(()=>{});throw error;}
}
