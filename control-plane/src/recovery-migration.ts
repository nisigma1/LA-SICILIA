import fs from 'node:fs';import os from 'node:os';import path from 'node:path';import {createHash,randomUUID} from 'node:crypto';import {execFileSync} from 'node:child_process';import {Pool,type PoolClient} from 'pg';
import {migrationDigest} from './database.js';import {deviceMigrationDigest} from './device-migration.js';import {provisioningMigrationDigest,verifyProvisioningSchema} from './provisioning-migration.js';import {requireControl} from './errors.js';import {canonicalJson} from './license-format.js';

export const recoveryMigrationSql=()=>fs.readFileSync(new URL('../migrations/004-recovery-qa.sql',import.meta.url),'utf8');
export const recoveryMigrationDigest=()=>createHash('sha256').update(recoveryMigrationSql()).digest('hex');
export interface VerifiedRecoveryMigrationBackup {readonly file:string;readonly digest:string;readonly verifiedRestore:true}
const proofs=new WeakMap<VerifiedRecoveryMigrationBackup,{binding:string;root:string}>();
const hash=(file:string)=>createHash('sha256').update(fs.readFileSync(file)).digest('hex');
async function owner(c:PoolClient){requireControl(process.env.NODE_ENV==='test',503,'FOX_CP_QA_ONLY');requireControl((await c.query('SELECT current_user n')).rows[0]?.n==='fox_cp_owner',403,'FOX_CP_MIGRATION_OWNER');}
async function binding(c:PoolClient){return canonicalJson((await c.query("SELECT current_database() name,oid::text,inet_server_port() port,extract(epoch FROM pg_postmaster_start_time())::text started FROM pg_database WHERE datname=current_database()")).rows[0]);}
function regular(file:string,root:string){const s=fs.lstatSync(file),real=fs.realpathSync.native(file),relative=path.relative(root,real);requireControl(s.isFile()&&!s.isSymbolicLink()&&s.nlink===1&&!relative.startsWith('..')&&!path.isAbsolute(relative)&&s.size>0&&s.size<=64*1024**2,503,'FOX_CP_BACKUP_INTEGRITY');}
async function fingerprint(c:PoolClient){const tables=(await c.query("SELECT tablename FROM pg_tables WHERE schemaname='fox_control' ORDER BY tablename")).rows as {tablename:string}[],values:unknown[]=[];for(const t of tables){const quoted='"'+t.tablename.replaceAll('"','""')+'"';const rows=(await c.query("SELECT COALESCE(jsonb_agg(to_jsonb(t) ORDER BY to_jsonb(t)::text),'[]'::jsonb) value FROM fox_control."+quoted+' t')).rows[0]?.value;values.push([t.tablename,rows]);}return createHash('sha256').update(canonicalJson(values)).digest('hex');}

/** Explicit disposable QA maintenance tool. No renderer/API capability or URL log. */
export async function createVerifiedRecoveryMigrationBackup(c:PoolClient,options:{qaRoot:string;adminUrl:string;binDirectory:string}):Promise<VerifiedRecoveryMigrationBackup>{
 await owner(c);await verifyProvisioningSchema(c);const root=fs.realpathSync.native(options.qaRoot),temp=fs.realpathSync.native(os.tmpdir()),relative=path.relative(temp,root),s=fs.lstatSync(options.qaRoot);
 requireControl(s.isDirectory()&&!s.isSymbolicLink()&&path.basename(root).startsWith('fox-qa-')&&!relative.startsWith('..')&&!path.isAbsolute(relative),503,'FOX_CP_QA_ROOT');
 const marker=JSON.parse(fs.readFileSync(path.join(root,'.fox-control-qa.json'),'utf8')) as {profile?:unknown;port?:unknown},url=new URL(options.adminUrl),identity=JSON.parse(await binding(c)) as {name:string;port:number};
 requireControl(marker.profile==='ISOLATED_QA'&&['postgresql:','postgres:'].includes(url.protocol)&&!url.search&&!url.hash&&url.hostname==='127.0.0.1'&&Number(url.port)===marker.port&&Number(url.port)===identity.port&&decodeURIComponent(url.pathname.slice(1))===identity.name&&/^fox_[a-z0-9_]+$/.test(identity.name),503,'FOX_CP_BACKUP_BINDING');
 const bin=fs.realpathSync.native(options.binDirectory);for(const name of ['pg_dump.exe','pg_restore.exe'])requireControl(fs.lstatSync(path.join(bin,name)).isFile(),503,'FOX_CP_QA_BIN');
 const file=path.join(root,'recovery-pre-pg4-'+randomUUID()+'.dump'),scratch='fox_u5e_verify_'+randomUUID().replaceAll('-',''),env={...process.env,PGHOST:url.hostname,PGPORT:url.port,PGUSER:decodeURIComponent(url.username),PGPASSWORD:decodeURIComponent(url.password)},pool=new Pool({connectionString:options.adminUrl,max:1});let scratchCreated=false;
 try{
  const admin=await pool.connect();let before:string;try{before=await fingerprint(admin);}finally{admin.release();}
  execFileSync(path.join(bin,'pg_dump.exe'),['--format=custom','--file',file,'--dbname',identity.name],{env,windowsHide:true,stdio:'pipe'});regular(file,root);
  execFileSync(path.join(bin,'pg_restore.exe'),['--list',file],{env,windowsHide:true,stdio:'pipe'});
  const fresh=await pool.connect();try{requireControl(await fingerprint(fresh)===before,409,'FOX_CP_BACKUP_SOURCE_CHANGED');await fresh.query('CREATE DATABASE '+scratch+' OWNER fox_cp_owner');scratchCreated=true;}finally{fresh.release();}
  execFileSync(path.join(bin,'pg_restore.exe'),['--exit-on-error','--dbname',scratch,file],{env,windowsHide:true,stdio:'pipe'});
  const target=new URL(options.adminUrl);target.pathname='/'+scratch;const restored=new Pool({connectionString:target.href,max:1});try{const check=await restored.connect();try{await verifyProvisioningSchema(check);requireControl(await fingerprint(check)===before,503,'FOX_CP_BACKUP_RESTORE_MISMATCH');}finally{check.release();}}finally{await restored.end();}
  const proof=Object.freeze({file,digest:hash(file),verifiedRestore:true as const});proofs.set(proof,{binding:await binding(c),root});return proof;
 }finally{if(scratchCreated){requireControl(/^fox_u5e_verify_[a-f0-9]{32}$/.test(scratch),503,'FOX_CP_QA_BOUNDARY');await pool.query('DROP DATABASE '+scratch+' WITH(FORCE)');}await pool.end();}
}
export async function verifyRecoverySchema(c:PoolClient){
 const rows=(await c.query('SELECT version,digest FROM fox_control.schema_migrations ORDER BY version')).rows,digests=[migrationDigest(),deviceMigrationDigest(),provisioningMigrationDigest(),recoveryMigrationDigest()];requireControl(rows.length===4&&rows.every((v,i)=>v.version===i+1&&v.digest===digests[i]),503,'FOX_CP_SCHEMA');
 requireControl((await c.query('SELECT profile FROM fox_control.deployment WHERE id=1')).rows[0]?.profile==='ISOLATED_QA',503,'FOX_CP_PROFILE');
 const tables=(await c.query("SELECT relrowsecurity,relforcerowsecurity FROM pg_class WHERE oid IN('fox_control.recovery_operations'::regclass,'fox_control.recovery_reviews'::regclass,'fox_control.recovery_decisions'::regclass)")).rows;requireControl(tables.length===3&&tables.every(t=>t.relrowsecurity&&t.relforcerowsecurity),503,'FOX_CP_RLS_REQUIRED');
}
/** Explicit QA3→4 only. API startup never calls this function. */
export async function migrateRecoveryControlPlane(c:PoolClient,backup?:VerifiedRecoveryMigrationBackup){
 await owner(c);await c.query('BEGIN');try{
  await c.query('SELECT pg_advisory_xact_lock(735987431)');const rows=(await c.query('SELECT version,digest FROM fox_control.schema_migrations ORDER BY version')).rows;
  if(rows.length===4){await verifyRecoverySchema(c);await c.query('COMMIT');return;}
  await verifyProvisioningSchema(c);const proof=backup&&proofs.get(backup);requireControl(backup&&proof,503,'FOX_CP_BACKUP_REQUIRED');requireControl(proof.binding===await binding(c),503,'FOX_CP_BACKUP_BINDING');regular(backup.file,proof.root);requireControl(hash(backup.file)===backup.digest,503,'FOX_CP_BACKUP_INTEGRITY');
  await c.query(recoveryMigrationSql());await c.query('INSERT INTO fox_control.schema_migrations(version,digest) VALUES(4,$1)',[recoveryMigrationDigest()]);await verifyRecoverySchema(c);await c.query('COMMIT');
 }catch(error){await c.query('ROLLBACK').catch(()=>{});throw error;}
}
