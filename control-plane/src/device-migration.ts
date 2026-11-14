import fs from 'node:fs';import {createHash} from 'node:crypto';import type {PoolClient} from 'pg';
import {migrationDigest} from './database.js';import {requireControl} from './errors.js';
export const deviceMigrationSql=()=>fs.readFileSync(new URL('../migrations/002-device-enrollment-qa.sql',import.meta.url),'utf8');
export const deviceMigrationDigest=()=>createHash('sha256').update(deviceMigrationSql()).digest('hex');
export async function verifyDeviceSchema(c:PoolClient){
 const rows=(await c.query('SELECT version,digest FROM fox_control.schema_migrations ORDER BY version')).rows;
 requireControl(rows.length===2&&rows[0]?.version===1&&rows[0]?.digest===migrationDigest()&&rows[1]?.version===2&&rows[1]?.digest===deviceMigrationDigest(),503,'FOX_CP_SCHEMA');
 requireControl((await c.query('SELECT profile FROM fox_control.deployment WHERE id=1')).rows[0]?.profile==='ISOLATED_QA',503,'FOX_CP_PROFILE');
 const protectedTables=(await c.query("SELECT relrowsecurity,relforcerowsecurity FROM pg_class WHERE oid IN('fox_control.device_enrollments'::regclass,'fox_control.device_challenges'::regclass,'fox_control.entitlement_decisions'::regclass)")).rows;
 requireControl(protectedTables.length===3&&protectedTables.every(t=>t.relrowsecurity&&t.relforcerowsecurity),503,'FOX_CP_RLS_REQUIRED');
}
/** Explicit migration owner operation, never called by API startup. */
export async function migrateDeviceControlPlane(c:PoolClient){
 await c.query('BEGIN');try{
  await c.query('SELECT pg_advisory_xact_lock(735987431)');
  const rows=(await c.query('SELECT version,digest FROM fox_control.schema_migrations ORDER BY version')).rows;
  requireControl(rows[0]?.version===1&&rows[0]?.digest===migrationDigest()&&(rows.length===1||rows.length===2),503,'FOX_CP_SCHEMA');
  requireControl((await c.query('SELECT profile FROM fox_control.deployment WHERE id=1')).rows[0]?.profile==='ISOLATED_QA',503,'FOX_CP_PROFILE');
  if(rows.length===1){await c.query(deviceMigrationSql());await c.query('INSERT INTO fox_control.schema_migrations(version,digest) VALUES(2,$1)',[deviceMigrationDigest()]);}
  await verifyDeviceSchema(c);await c.query('COMMIT');
 }catch(error){await c.query('ROLLBACK');throw error;}
}
