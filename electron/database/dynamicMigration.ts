import type Database from 'better-sqlite3';
import {dynamicMigrationSql,registerDynamicFunctions} from './dynamicSchema';
import {inspectDatabase} from './health';
import {restorationMigrationSql} from './schema8';
import {assertTestDatabasePath} from './safety';

/** Not part of the legacy migration registry. Caller must own an isolated new DB
 * or an explicitly authorized synthetic rehearsal and provide its backup gate. */
export function migrateDynamicDatabase(db:Database.Database,beforeMigration:()=>void):void {
 if(db.inTransaction)throw Error('FOX_DYNAMIC_TRANSACTION_ACTIVE');
 const versions=db.prepare('SELECT version FROM schema_migrations ORDER BY version').all() as {version:number}[];
 if(JSON.stringify(versions.map(v=>v.version))!==JSON.stringify([1,2,3,4,5,6]))throw Error('FOX_DYNAMIC_REQUIRES_SCHEMA_6');
 inspectDatabase(db,true);beforeMigration();registerDynamicFunctions(db);
 // REPLACE must fire retained DELETE guards as well as normal DELETE/UPDATE.
 const previousRecursive=db.pragma('recursive_triggers',{simple:true});let committed=false;
 db.pragma('recursive_triggers=ON');
 db.pragma('foreign_keys=OFF');
 try {
  db.transaction(()=>{
   db.exec(dynamicMigrationSql);
   db.prepare('INSERT INTO schema_migrations VALUES (7,?)').run(new Date().toISOString());
   inspectDatabase(db,true,'dynamic-v7');
  }).immediate();
  committed=true;
 }finally{db.pragma('foreign_keys=ON');if(!committed)db.pragma(`recursive_triggers=${previousRecursive?1:0}`);}
}

export function migrateRestorationDatabase(db:Database.Database,beforeMigration:()=>void,mode:'new-empty-profile'|'isolated-rehearsal'):void {
 if(db.inTransaction)throw Error('FOX_DYNAMIC_TRANSACTION_ACTIVE');
 inspectDatabase(db,true,'dynamic-v7');
 if(mode==='isolated-rehearsal'){
  if(process.env.NODE_ENV!=='test')throw Error('FOX_SCHEMA8_UPGRADE_NOT_AUTHORIZED');assertTestDatabasePath(db.name);
 }else if(mode==='new-empty-profile'){
  for(const {name} of db.prepare("SELECT name FROM sqlite_schema WHERE type='table' AND name NOT LIKE 'sqlite_%' AND name NOT IN ('settings','schema_migrations')").all() as {name:string}[]){
   if((db.prepare(`SELECT count(*) n FROM "${name}"`).get() as {n:number}).n)throw Error('FOX_SCHEMA8_REQUIRES_EMPTY_PROFILE');
  }
 }else throw Error('FOX_SCHEMA8_UPGRADE_NOT_AUTHORIZED');
 const columns=(db.pragma('table_xinfo(cafe_tables)') as {name:string}[]).map(c=>c.name);
 if(JSON.stringify(columns)!==JSON.stringify(['id','code','area','status','enabled','sort_order','created_at','updated_at','display_label','label_key','lifecycle','capacity','revision']))throw Error('FOX_SCHEMA8_COLUMN_ALLOWLIST');
 if(db.pragma('foreign_keys',{simple:true})!==1||db.pragma('recursive_triggers',{simple:true})!==1)throw Error('FOX_SCHEMA8_REQUIRED_PRAGMAS');
 beforeMigration();
 db.transaction(()=>{
  db.exec(restorationMigrationSql);
  db.prepare('INSERT INTO schema_migrations VALUES (8,?)').run(new Date().toISOString());
  inspectDatabase(db,true,'dynamic-v8');
 }).immediate();
}
