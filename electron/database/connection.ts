import Database from 'better-sqlite3';
import { migrate } from './migrations';
import { seed } from './seed';
import { assertTestDatabasePath } from './safety';
import fs from 'node:fs';
import path from 'node:path';
import { inspectDatabase, currentSchemaVersion } from './health';
import { createMigrationBackup } from './backups';
import {LOCAL_BINDING_SETTING} from './isolationPolicy';
import {profileSchema,type DatabaseProfile} from './dynamicSchema';
import {migrateDynamicDatabase,migrateRestorationDatabase} from './dynamicMigration';
import {staffAttributionSql} from './schema9';
export function openDatabase(filename: string, applicationVersion=process.env.npm_package_version??'0.5.0-qa.1', options:{initialization?:'legacy'|'empty';mustExist?:boolean;profile?:DatabaseProfile}={}): Database.Database {
  const profile=options.profile??'legacy-v6',dynamic=profileSchema(profile)>=7;
  if(profile==='dynamic-v9'||profile==='dynamic-v10'||profile==='dynamic-v11'){
    if(process.env.NODE_ENV!=='test')throw Error('FOX_SCHEMA9_QA_ONLY');
    assertTestDatabasePath(filename);
  }
  if(dynamic&&options.initialization!=='empty')throw Error('FOX_DYNAMIC_NO_LEGACY_BOOTSTRAP');
  if (process.env.NODE_ENV === 'test' || process.env.VITEST) assertTestDatabasePath(filename);
  const existing = filename !== ':memory:' && fs.existsSync(filename);
  if(profile==='dynamic-v10'&&!existing)throw Error('FOX_SCHEMA10_EXPLICIT_UPGRADE_REQUIRED');
  if(profile==='dynamic-v11'&&!existing)throw Error('FOX_SCHEMA11_EXPLICIT_UPGRADE_REQUIRED');
  if(options.mustExist&&!existing)throw Error('FOX_DB_MISSING_EXISTING');
  if (existing && (!fs.lstatSync(filename).isFile() || fs.lstatSync(filename).isSymbolicLink() || fs.statSync(filename).size < 512)) throw Error('FOX_DB_EXISTING_INVALID');
  const db = new Database(filename, { fileMustExist: existing });
  try {
    const oldVersion = existing ? inspectDatabase(db,false,profile) : 0;
    if(existing&&options.initialization!=='empty'&&db.prepare('SELECT 1 FROM settings WHERE key=?').get(LOCAL_BINDING_SETTING))throw Error('FOX_DB_OWNERSHIP_CONTEXT_REQUIRED');
    db.pragma('foreign_keys = ON');
    if(dynamic)db.pragma('recursive_triggers = ON');
    db.pragma('busy_timeout = 5000');
    if (filename !== ':memory:') db.pragma('journal_mode = WAL');
    db.pragma('synchronous = FULL');
    if(profile==='legacy-v6'||!existing)migrate(db,oldVersion&&oldVersion<currentSchemaVersion()?()=>{createMigrationBackup(db,path.join(path.dirname(filename),'backups'),applicationVersion,currentSchemaVersion());}:undefined);
    // Only a newly created empty DB can enter schema 7 here. Existing schema 6
    // was rejected by inspection above; startup is never a profile migration.
    if(dynamic&&!existing)migrateDynamicDatabase(db,()=>{});
    if((profile==='dynamic-v8'||profile==='dynamic-v9')&&!existing)migrateRestorationDatabase(db,()=>{},'new-empty-profile');
    if(profile==='dynamic-v9'&&!existing)db.transaction(()=>{
      db.exec(staffAttributionSql);
      db.prepare('INSERT INTO schema_migrations VALUES (9,?)').run(new Date().toISOString());
      inspectDatabase(db,true,profile);
    }).immediate();
    if(options.initialization!=='empty')seed(db);
    inspectDatabase(db,false,profile);
    return db;
  } catch (error) { db.close(); throw error; }
}
