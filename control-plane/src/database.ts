import {Pool,type PoolClient} from 'pg';import fs from 'node:fs';import {createHash} from 'node:crypto';
import {ControlError,requireControl} from './errors.js';
export const migrationUrl=new URL('../migrations/001-control-plane.sql',import.meta.url);
export function migrationSql(){return fs.readFileSync(migrationUrl,'utf8');}
export function migrationDigest(){return createHash('sha256').update(migrationSql()).digest('hex');}
/** Explicit deployment/test migrator. Never called by API startup. */
export async function migrateControlPlane(client:PoolClient){
 await client.query('BEGIN');try{await client.query('SELECT pg_advisory_xact_lock(735987431)');
  const exists=(await client.query("SELECT to_regclass('fox_control.schema_migrations') AS name")).rows[0]!.name;
  if(exists){const rows=(await client.query('SELECT version,digest FROM fox_control.schema_migrations ORDER BY version')).rows;requireControl(rows.length===1&&rows[0]!.version===1&&rows[0]!.digest===migrationDigest(),503,'FOX_CP_SCHEMA');}
  else{await client.query(migrationSql());await client.query('INSERT INTO fox_control.schema_migrations(version,digest) VALUES(1,$1)',[migrationDigest()]);}
  await client.query('COMMIT');
 }catch(error){await client.query('ROLLBACK');throw error;}
}
export async function verifyApiDatabase(pool:Pool,devices:boolean|'provisioning'|'recovery'=false){
 const c=await pool.connect();try{
  const role=(await c.query('SELECT rolsuper,rolbypassrls,rolcreaterole,rolcreatedb FROM pg_roles WHERE rolname=current_user')).rows[0]!;
  requireControl(!role.rolsuper&&!role.rolbypassrls&&!role.rolcreaterole&&!role.rolcreatedb,503,'FOX_CP_DATABASE_ROLE');
  const owner=(await c.query("SELECT count(*)::int AS n FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='fox_control' AND pg_has_role(current_user,c.relowner,'MEMBER')")).rows[0]!;requireControl(owner.n===0,503,'FOX_CP_DATABASE_OWNER');
  const rls=(await c.query("SELECT relrowsecurity,relforcerowsecurity FROM pg_class WHERE oid='fox_control.locations'::regclass")).rows[0];requireControl(rls?.relrowsecurity&&rls.relforcerowsecurity,503,'FOX_CP_RLS_REQUIRED');
  if(devices==='recovery')await(await import('./recovery-migration.js')).verifyRecoverySchema(c);
  else if(devices==='provisioning')await(await import('./provisioning-migration.js')).verifyProvisioningSchema(c);
  else if(devices)await(await import('./device-migration.js')).verifyDeviceSchema(c);
  else{const rows=(await c.query('SELECT version,digest FROM fox_control.schema_migrations ORDER BY version')).rows;requireControl(rows.length===1&&rows[0]!.version===1&&rows[0]!.digest===migrationDigest(),503,'FOX_CP_SCHEMA');}
  requireControl((await c.query('SELECT profile FROM fox_control.deployment WHERE id=1')).rows[0]?.profile==='ISOLATED_QA',503,'FOX_CP_PROFILE');
 }finally{c.release();}
}
export async function transaction<T>(pool:Pool,work:(client:PoolClient)=>Promise<T>):Promise<T>{
 const c=await pool.connect();try{await c.query('BEGIN');await c.query("SET LOCAL statement_timeout='5s'");await c.query("SET LOCAL lock_timeout='3s'");const result=await work(c);await c.query('COMMIT');return result;}
 catch(error){await c.query('ROLLBACK').catch(()=>{});if(error instanceof ControlError)throw error;const code=(error as {code?:string}).code;if(['23505','40001','40P01','55P03'].includes(code??''))throw new ControlError(409,'FOX_CP_CONFLICT');throw new ControlError(503,'FOX_CP_UNAVAILABLE');}finally{c.release();}
}
