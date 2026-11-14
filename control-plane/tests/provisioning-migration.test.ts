import {it,expect,inject} from 'vitest';
import {Pool,type PoolClient} from 'pg';import {randomUUID} from 'node:crypto';import fs from 'node:fs';import path from 'node:path';import {execFileSync} from 'node:child_process';
import type {QaDatabase} from './support/postgres-setup.js';import {migrateControlPlane} from '../src/database.js';import {migrateDeviceControlPlane} from '../src/device-migration.js';import {migrateProvisioningControlPlane,verifyProvisioningSchema,provisioningMigrationSql} from '../src/provisioning-migration.js';
async function fixture(run:(owner:Pool,admin:Pool,name:string,source:QaDatabase)=>Promise<void>){
 const source=inject('qaDatabase') as QaDatabase,root=new Pool({connectionString:source.adminUrl}),name='fox_u5d_migration_'+randomUUID().replaceAll('-','');await root.query('CREATE DATABASE '+name+' OWNER fox_cp_owner');
 const url=(raw:string)=>{const u=new URL(raw);u.pathname='/'+name;return u.href;},owner=new Pool({connectionString:url(source.ownerUrl)}),admin=new Pool({connectionString:url(source.adminUrl)});
 try{const c=await owner.connect();try{await migrateControlPlane(c);await migrateDeviceControlPlane(c);}finally{c.release();}await run(owner,admin,name,source);}finally{await owner.end();await admin.end();if(!/^fox_u5d_migration_[a-f0-9]{32}$/.test(name))throw Error('QA DB boundary');await root.query('DROP DATABASE '+name+' WITH(FORCE)');await root.end();}
}
it('interruption after actual v3 DDL but before registration rolls all new objects back',async()=>fixture(async(owner,admin)=>{
 const c=await owner.connect();let injected=false;const guarded=new Proxy(c,{get(target,key){if(key==='query')return async(sql:unknown,...args:unknown[])=>{const result=await (target.query as (...a:unknown[])=>Promise<unknown>).call(target,sql,...args);if(sql===provisioningMigrationSql()){injected=true;throw Error('QA_INTERRUPT_AFTER_DDL');}return result;};const v=Reflect.get(target,key);return typeof v==='function'?v.bind(target):v;}}) as PoolClient;
 try{await expect(migrateProvisioningControlPlane(guarded)).rejects.toThrow('QA_INTERRUPT_AFTER_DDL');expect(injected).toBe(true);expect((await admin.query('SELECT version FROM fox_control.schema_migrations ORDER BY version')).rows).toEqual([{version:1},{version:2}]);expect((await admin.query("SELECT to_regclass('fox_control.provisioning_operations') n")).rows[0].n).toBeNull();await migrateProvisioningControlPlane(c);await verifyProvisioningSchema(c);}finally{c.release();}
}));
it('a real backend disconnect before COMMIT rolls back v3 and explicit retry succeeds',async()=>fixture(async(owner,admin)=>{
 const c=await owner.connect(),pid=(await c.query('SELECT pg_backend_pid() n')).rows[0].n;c.on('error',()=>{});
 const guarded=new Proxy(c,{get(target,key){if(key==='query')return async(sql:unknown,...args:unknown[])=>{if(sql==='COMMIT'){await admin.query('SELECT pg_terminate_backend($1)',[pid]);throw Error('QA_CONNECTION_LOST_BEFORE_COMMIT');}return (target.query as (...a:unknown[])=>Promise<unknown>).call(target,sql,...args);};const v=Reflect.get(target,key);return typeof v==='function'?v.bind(target):v;}}) as PoolClient;
 try{await expect(migrateProvisioningControlPlane(guarded)).rejects.toThrow();}finally{c.release(true);}expect((await admin.query('SELECT version FROM fox_control.schema_migrations ORDER BY version')).rows).toEqual([{version:1},{version:2}]);
 const next=await owner.connect();try{await migrateProvisioningControlPlane(next);await verifyProvisioningSchema(next);}finally{next.release();}
}));
it('unsupported future schema and mismatched history fail closed without changing the recorded contract',async()=>fixture(async(owner,admin)=>{
 // A future-version fixture must model its own future version constraint; v1
 // correctly refuses an arbitrary version3 INSERT before the upgrader runs.
 await admin.query('ALTER TABLE fox_control.schema_migrations DROP CONSTRAINT schema_migrations_version_check;ALTER TABLE fox_control.schema_migrations ADD CHECK(version IN(1,2,4))');
 await admin.query("INSERT INTO fox_control.schema_migrations(version,digest) VALUES(4,$1)",['f'.repeat(64)]);const before=(await admin.query('SELECT version,digest FROM fox_control.schema_migrations ORDER BY version')).rows;const c=await owner.connect();
 try{await expect(migrateProvisioningControlPlane(c)).rejects.toThrow('SCHEMA');expect((await admin.query('SELECT version,digest FROM fox_control.schema_migrations ORDER BY version')).rows).toEqual(before);await admin.query('DELETE FROM fox_control.schema_migrations WHERE version=4');await admin.query('UPDATE fox_control.schema_migrations SET digest=$1 WHERE version=1',['0'.repeat(64)]);await expect(migrateProvisioningControlPlane(c)).rejects.toThrow('SCHEMA');expect((await admin.query("SELECT to_regclass('fox_control.provisioning_operations') n")).rows[0].n).toBeNull();}finally{c.release();}
}));
it('real pre-upgrade PostgreSQL backup restores v2, and only an explicit upgrade reaches verified v3',async()=>fixture(async(owner,admin,name,source)=>{
 const bin=process.env.FOX_CP_PG_BIN??path.resolve('../work/u5b-postgres/pgsql/bin'),dest=path.resolve('../work/u5d-pg-backup-'+randomUUID()+'.dump'),u=new URL(source.adminUrl),env={...process.env,PGHOST:u.hostname,PGPORT:u.port,PGUSER:decodeURIComponent(u.username),PGPASSWORD:decodeURIComponent(u.password)};
 execFileSync(path.join(bin,'pg_dump.exe'),['--format=custom','--file',dest,'--dbname',name],{env,windowsHide:true,stdio:'pipe'});expect(fs.statSync(dest).size).toBeGreaterThan(1000);const c=await owner.connect();try{await migrateProvisioningControlPlane(c);}finally{c.release();}
 // Restore into the same disposable fixture after dropping its schema. There
 // are no other databases/files on this explicit QA-only administrative path.
 await admin.query('DROP SCHEMA fox_control CASCADE');execFileSync(path.join(bin,'pg_restore.exe'),['--exit-on-error','--dbname',name,dest],{env,windowsHide:true,stdio:'pipe'});
 expect((await admin.query('SELECT version FROM fox_control.schema_migrations ORDER BY version')).rows).toEqual([{version:1},{version:2}]);const next=await owner.connect();try{await expect(verifyProvisioningSchema(next)).rejects.toThrow('SCHEMA');await migrateProvisioningControlPlane(next);await verifyProvisioningSchema(next);}finally{next.release();}
}));
