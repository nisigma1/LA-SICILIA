import {afterEach,expect,it,vi} from 'vitest';
import {openDatabase} from '../electron/database/connection';
import Database from 'better-sqlite3';
import {inspectDatabase} from '../electron/database/health';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {randomUUID,createHash} from 'node:crypto';
import {build} from 'esbuild';
import {spawn} from 'node:child_process';
import {migrateDynamicDatabase} from '../electron/database/dynamicMigration';
import {migrations} from '../electron/database/migrations';
import {createBackup,createMigrationBackup,validateBackup} from '../electron/database/backups';
import {replaceDatabase} from '../electron/database/restore';
import {initializeSyntheticLocation,openOperationalContext,requireLegacyOperationalProfile,type LocalOperationalContext} from '../electron/main/localOperationalContext';
import {hospitalityLabelKeyV1} from '../src/domain/hospitality';
import {configure,sale,services,accepted,snapshot,independentFinance,assertAll,assertDatabaseIntegrity} from './support/reliability';
import frozen from './fixtures/u1-legacy-contract.json';
import {tableDisplayCode} from '../src/presentation/tableIdentity';
import {FLOOR_PLAN_BY_CODE} from '../src/presentation/floorPlan';
const opened:Database.Database[]=[];
const directories:string[]=[],contexts:LocalOperationalContext[]=[];
function root(){const r=fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(),'fox-u3a-')));directories.push(r);return r;}
const keep=(db:Database.Database)=>{opened.push(db);return db;};
const dynamic=()=>keep(openDatabase(':memory:',undefined,{initialization:'empty',profile:'dynamic-v7'}));
const identity=()=>({businessId:randomUUID(),locationId:randomUUID(),databaseId:randomUUID(),deviceId:randomUUID(),databaseEpoch:1});
function location(profile:'legacy-v6'|'dynamic-v7'='dynamic-v7'){
 const directory=root(),binding=identity();initializeSyntheticLocation(directory,binding,undefined,profile);
 const ctx=open(directory);return {directory,binding,ctx,db:ctx.database};
}
function open(directory:string){const ctx=openOperationalContext(directory,'0.7.2-rc.4');contexts.push(ctx);return ctx;}
function area(db:Database.Database,name='Brenda',width:number|null=null){const id=randomUUID();db.prepare('INSERT INTO floor_areas(id,name,canvas_width,canvas_height) VALUES (?,?,?,?)').run(id,name,width,width);return id;}
function position(db:Database.Database,areaId:string,label='VIP 1',capacity:number|null=4){
 const id=randomUUID();db.prepare('INSERT INTO cafe_tables(id,code,area,sort_order,created_at,updated_at,display_label,capacity) VALUES (?,?,?,0,?,?,?,?)').run(id,id,areaId,'now','now',label,capacity);return id;
}
function geometry(db:Database.Database,id:string,values:unknown[]=[50,50,20,20,0,'ROUND']){db.prepare('INSERT INTO floor_positions(position_id,x,y,width,height,rotation,shape) VALUES (?,?,?,?,?,?,?)').run(id,...values);}
function reservation(db:Database.Database,id:string,guests=2){db.prepare("INSERT INTO table_reservations VALUES (?,?, 'Synthetic','', '2026-10-18T12:00:00Z',?,'','BOOKED','now',NULL)").run(randomUUID(),id,guests);}
afterEach(()=>{
 vi.restoreAllMocks();for(const c of contexts.splice(0))c.close();for(const db of opened.splice(0))if(db.open)db.close();
 for(const r of directories.splice(0)){if(path.dirname(r)!==fs.realpathSync.native(os.tmpdir())||!path.basename(r).startsWith('fox-u3a-'))throw Error('Unsafe U3 cleanup');fs.rmSync(r,{recursive:true,force:true});}
});
it('characterizes schema-6 fixed positions without claiming a regression',()=>{
 const db=openDatabase(':memory:');opened.push(db);
 expect(()=>db.prepare("INSERT INTO cafe_tables VALUES ('id','VIP 1','VIP','FREE',1,0,'now','now')").run()).toThrow(/CHECK/);
 expect(db.prepare('SELECT MAX(version) v FROM schema_migrations').get()).toEqual({v:6});
});
it('preserves all frozen migration SQL and pilot DDL on default startup',()=>{
 const db=keep(openDatabase(':memory:'));
 expect(migrations.map(m=>m.sql)).toEqual(frozen.versions.map(m=>m.sql));
 const schema=db.prepare("SELECT type,name,tbl_name,sql FROM sqlite_schema WHERE name NOT LIKE 'sqlite_%' ORDER BY type,name").all() as {sql:string}[];
 expect(schema.map(r=>({...r,sql:r.sql.replace(/\s+/g,'')}))).toEqual(frozen.versions.at(-1)!.schema.map(r=>({...r,sql:r.sql.replace(/\s+/g,'')})));
 expect(inspectDatabase(db,true)).toBe(6);
});
it('new bound profile has no inherited floor/menu/history or device preferences',()=>{
 const {ctx,db}=location();expect(ctx.profile).toBe('dynamic-v7');
 for(const table of ['floor_areas','cafe_tables','floor_positions','categories','products','orders','expenses','inventory_movements','table_reservations','cash_sessions','receipt_documents','receipt_print_jobs'])expect(db.prepare(`SELECT count(*) n FROM ${table}`).get()).toEqual({n:0});
 expect(db.prepare("SELECT value FROM settings WHERE key='receipt_printer'").get()).toEqual({value:'null'});assertDatabaseIntegrity(db);
});
it('main cannot compose legacy POS services on an unimplemented dynamic operational adapter',()=>{
 const a=location(),before=snapshot(a.db);expect(()=>requireLegacyOperationalProfile(a.ctx)).toThrow('ADAPTER_PENDING');expect(a.db.open).toBe(false);expect(snapshot(open(a.directory).database)).toEqual(before);
 const legacy=location('legacy-v6');expect(()=>requireLegacyOperationalProfile(legacy.ctx)).not.toThrow();legacy.ctx.assertActive();
});
it('default connection refuses schema 7; dynamic startup refuses existing schema 6 without migration',()=>{
 const r=root(),filename=path.join(r,'fox.sqlite'),legacy=keep(openDatabase(filename));legacy.close();
 const hash=()=>createHash('sha256').update(fs.readFileSync(filename)).digest('hex'),before=hash();
 expect(()=>openDatabase(filename,undefined,{initialization:'empty',profile:'dynamic-v7',mustExist:true})).toThrow('SCHEMA_VERSION');expect(hash()).toBe(before);
 const d=location();d.ctx.close();expect(()=>openDatabase(d.db.name,undefined,{initialization:'empty',mustExist:true})).toThrow('SCHEMA_VERSION');
});
it('signed format-1 binding remains schema 6 and signed profile cannot be edited',()=>{
 const legacy=location('legacy-v6');expect(legacy.ctx.profile).toBe('legacy-v6');expect(inspectDatabase(legacy.db)).toBe(6);legacy.ctx.close();
 const filename=path.join(legacy.directory,'fox-location-binding.json'),m=JSON.parse(fs.readFileSync(filename,'utf8'));m.format=2;m.profile='dynamic-v7';fs.writeFileSync(filename,JSON.stringify(m));
 expect(()=>open(legacy.directory)).toThrow('OWNERSHIP_MAC');
});
it('identity, Unicode normalized labels and lifecycle are protected by SQLite',()=>{
 const db=dynamic(),a=area(db),id=position(db,a,'Café');
 expect(()=>position(db,a,'ＣＡＦÉ')).toThrow(/UNIQUE/);
 expect(()=>db.prepare('UPDATE cafe_tables SET id=? WHERE id=?').run(randomUUID(),id)).toThrow('identity');
 expect(()=>db.prepare('UPDATE cafe_tables SET code=? WHERE id=?').run('label',id)).toThrow('identity');
 expect(()=>db.prepare('UPDATE cafe_tables SET lifecycle=? WHERE id=?').run('WRONG',id)).toThrow();
 expect(()=>db.prepare('DELETE FROM cafe_tables WHERE id=?').run(id)).toThrow('Archive');
 db.prepare("UPDATE cafe_tables SET lifecycle='ARCHIVED',enabled=0 WHERE id=?").run(id);
 expect(()=>position(db,a,'Café')).not.toThrow();expect(()=>db.prepare("UPDATE cafe_tables SET lifecycle='ACTIVE',enabled=1 WHERE id=?").run(id)).toThrow('immutable');
});
it('REPLACE cannot bypass retained position, area or historical sale deletion guards',()=>{
 const db=dynamic(),a=area(db),id=position(db,a,'Protected'),before=snapshot(db);
 expect(db.pragma('recursive_triggers',{simple:true})).toBe(1);
 expect(()=>db.prepare('INSERT OR REPLACE INTO cafe_tables(id,code,area,sort_order,created_at,updated_at,display_label) VALUES (?,?,?,0,?,?,?)').run(id,id,a,'now','now','Replacement')).toThrow('Archive');
 expect(()=>db.prepare('INSERT OR REPLACE INTO floor_areas(id,name) VALUES (?,?)').run(a,'Replacement')).toThrow('Archive');
 const other=position(db,a,'Other');expect(()=>db.prepare('UPDATE OR REPLACE cafe_tables SET display_label=? WHERE id=?').run('Protected',other)).toThrow('Archive');
 db.prepare('DELETE FROM floor_positions WHERE position_id=?').run(other);
 // Compare original rows individually: the deliberately added Other position remains.
 expect(db.prepare('SELECT * FROM floor_areas').all()).toEqual(before.floor_areas);expect(db.prepare('SELECT * FROM cafe_tables WHERE id=?').get(id)).toEqual((before.cafe_tables as unknown[])[0]);
 db.prepare("INSERT INTO orders(id,table_id,status,created_at,updated_at) VALUES ('sale-guard',?,'OPEN','now','now')").run(id);
 db.exec("UPDATE orders SET status='CLOSED',closed_at='now',sale_number=1,position_label_snapshot='Protected' WHERE id='sale-guard'");
 expect(()=>db.prepare("INSERT OR REPLACE INTO orders(id,table_id,status,created_at,updated_at) VALUES ('sale-guard',?,'OPEN','now','now')").run(id)).toThrow('immutable');
 const row={id:'receipt-guard',sale_id:'sale-guard',schema_version:1,receipt_kind:'NON_FISCAL',payload_json:'synthetic-byte-contract',payload_hash:'synthetic-hash',generated_from_legacy:0,created_at:'now'};
 const insert=db.prepare('INSERT OR REPLACE INTO receipt_documents VALUES (?,?,?,?,?,?,?,?)');insert.run(...Object.values(row));expect(()=>insert.run(...Object.values({...row,payload_json:'changed'}))).toThrow('immutable');
 expect(db.prepare('SELECT * FROM receipt_documents').all()).toEqual([row]);
});
it.each(['',' ','bad\0label','e\u0301','\ud800','\ufffd','x'.repeat(81),'\u202eVIP','\u0085bad'])('rejects invalid label %j in the database',label=>{
 const db=dynamic(),a=area(db);expect(()=>position(db,a,label)).toThrow();expect(hospitalityLabelKeyV1(label)).toBeNull();
});
it('rejects invalid and duplicate UUIDs, unknown/cross-location areas and bad FK',()=>{
 const a=dynamic(),b=dynamic(),areaA=area(a),areaB=area(b);
 expect(()=>a.prepare("INSERT INTO floor_areas(id,name) VALUES ('bad','VIP')").run()).toThrow();
 expect(()=>a.prepare("INSERT INTO floor_areas(id,name) VALUES (?,'VIP')").run(areaA)).toThrow(/UNIQUE/);
 expect(()=>position(a,areaB)).toThrow();expect(()=>position(a,randomUUID())).toThrow();
 expect(()=>geometry(a,randomUUID())).toThrow(/FOREIGN KEY/);
 const id=position(a,areaA);expect(()=>a.prepare('UPDATE floor_areas SET id=? WHERE id=?').run(randomUUID(),areaA)).toThrow();
 expect(()=>a.prepare('DELETE FROM floor_areas WHERE id=?').run(areaA)).toThrow();
 expect(()=>a.prepare("UPDATE floor_areas SET lifecycle='INACTIVE' WHERE id=?").run(areaA)).toThrow();
 expect(()=>a.prepare('INSERT INTO cafe_tables SELECT * FROM cafe_tables WHERE id=?').run(id)).toThrow();
});
it.each([-1,1.5,1001,Infinity,NaN])('characterizes capacity boundary %s, including SQLite NaN-to-NULL binding',capacity=>{
 const db=dynamic(),a=area(db);
 // SQLite binds NaN as NULL. Unknown capacity is explicitly permitted; typed
 // service validation must reject caller NaN in U3-B, rather than claim SQL can distinguish it.
 if(Number.isNaN(capacity)){const id=position(db,a,'Unknown',capacity);expect(db.prepare('SELECT capacity FROM cafe_tables WHERE id=?').get(id)).toEqual({capacity:null});}
 else expect(()=>position(db,a,'Bad',capacity)).toThrow();
});
it('zero capacity is known, unknown is nullable; reservations and busy positions are guarded',()=>{
 const db=dynamic(),a=area(db),zero=position(db,a,'No seats',0),id=position(db,a,'Reserved',2);
 expect(()=>reservation(db,zero,1)).toThrow('capacity');expect(()=>reservation(db,id,3)).toThrow('capacity');reservation(db,id,2);
 expect(()=>db.prepare("UPDATE cafe_tables SET lifecycle='INACTIVE',enabled=0 WHERE id=?").run(id)).toThrow('reservation');
 expect(()=>db.prepare('UPDATE cafe_tables SET display_label=? WHERE id=?').run('Renamed',id)).toThrow('reservation');
 const busy=position(db,a,'Busy');db.prepare("INSERT INTO orders(id,table_id,status,created_at,updated_at) VALUES ('open',?,'OPEN','now','now')").run(busy);
 expect(()=>db.prepare("UPDATE cafe_tables SET lifecycle='ARCHIVED',enabled=0 WHERE id=?").run(busy)).toThrow('open order');
 const inactive=position(db,a,'Inactive');db.prepare("UPDATE cafe_tables SET lifecycle='INACTIVE',enabled=0 WHERE id=?").run(inactive);
 expect(()=>db.prepare("INSERT INTO orders(id,table_id,status,created_at,updated_at) VALUES ('denied',?,'OPEN','now','now')").run(inactive)).toThrow('active position');
});
it.each([[NaN,50,20,20,0,'ROUND'],[Infinity,50,20,20,0,'ROUND'],[-1,50,20,20,0,'ROUND'],[50,50,0,20,0,'RECT'],[50,50,10001,20,0,'RECT'],[50,50,20,20,360,'ROUND'],[50,50,20,30,0,'ROUND'],[50,50,20,20,0,'STAR']].map(v=>[v]))('geometry rejects invalid coordinates/dimensions/shape %#',values=>{
 const db=dynamic(),a=area(db),id=position(db,a);expect(()=>geometry(db,id,values)).toThrow();
});
it('geometry cannot escape a bounded canvas, change owner, or shrink canvas around a position',()=>{
 const db=dynamic(),a=area(db,'Bounded',100),id=position(db,a);geometry(db,id);
 expect(()=>db.prepare('UPDATE floor_positions SET x=1 WHERE position_id=?').run(id)).toThrow('bounds');
 expect(()=>db.prepare('UPDATE floor_positions SET position_id=? WHERE position_id=?').run(randomUUID(),id)).toThrow('identity');
 expect(()=>db.prepare('UPDATE floor_areas SET canvas_width=20 WHERE id=?').run(a)).toThrow('exclude');
 const square=position(db,a,'Square');expect(()=>geometry(db,square,[12,12,20,20,45,'SQUARE'])).toThrow('outside');
});
it('closed sale keeps label snapshot after rename and historical receipt rows are immutable',()=>{
 const db=dynamic(),a=area(db),id=position(db,a,'Table old');
 db.prepare("INSERT INTO orders(id,table_id,status,created_at,updated_at) VALUES ('sale',?,'OPEN','now','now')").run(id);
 expect(()=>db.exec("UPDATE orders SET status='CLOSED',closed_at='now',sale_number=1 WHERE id='sale'")).toThrow('snapshot');
 db.exec("UPDATE orders SET status='CLOSED',closed_at='now',sale_number=1,position_label_snapshot='Table old' WHERE id='sale'");
 db.prepare('UPDATE cafe_tables SET display_label=? WHERE id=?').run('VIP 2',id);
 expect(db.prepare("SELECT table_id,position_label_snapshot FROM orders WHERE id='sale'").get()).toEqual({table_id:id,position_label_snapshot:'Table old'});
 expect(()=>db.exec("UPDATE orders SET position_label_snapshot='VIP 2' WHERE id='sale'")).toThrow('immutable');
});
it('synthetic populated upgrade preserves every old column, trigger, index, receipt byte and financial value',()=>{
 const db=keep(openDatabase(':memory:'));configure(db);sale(db,'M5',3);sale(db,'T2',2);const s=services(db);accepted(s.orders.addProduct({tableId:'M4',productId:'KAFE-1'}));
 const before=snapshot(db),finance=independentFinance(db);assertAll(db);
 const triggers=db.prepare("SELECT name,sql FROM sqlite_schema WHERE type='trigger' ORDER BY name").all();
 const indices=db.prepare("SELECT name,sql FROM sqlite_schema WHERE type='index' AND name NOT LIKE 'sqlite_%' ORDER BY name").all();
 migrateDynamicDatabase(db,()=>{});expect(inspectDatabase(db,true,'dynamic-v7')).toBe(7);
 for(const [table,rows] of Object.entries(before)){
  if(table==='schema_migrations')continue;
  for(const row of rows as Record<string,unknown>[]){const keys=Object.keys(row);expect(db.prepare(`SELECT ${keys.join(',')} FROM ${table} WHERE rowid=?`).get((rows as unknown[]).indexOf(row)+1)).toEqual(row);}
 }
 const afterTriggers=db.prepare("SELECT name,sql FROM sqlite_schema WHERE type='trigger' ORDER BY name").all();
 for(const t of triggers)expect(afterTriggers).toContainEqual(t);
 const afterIndices=db.prepare("SELECT name,sql FROM sqlite_schema WHERE type='index' AND name NOT LIKE 'sqlite_%' ORDER BY name").all();for(const i of indices)expect(afterIndices).toContainEqual(i);
 expect(independentFinance(db)).toEqual(finance);
 expect(db.prepare('SELECT code,display_label FROM cafe_tables ORDER BY sort_order').all()).toEqual(frozen.positions.map(t=>({code:t.code,display_label:tableDisplayCode(t.code)})));
 expect(FLOOR_PLAN_BY_CODE.M13).toEqual(frozen.floor.M13);assertDatabaseIntegrity(db);
});
it('backup gate failure and mid-SQL failure roll back without changing data or disabling FKs',()=>{
 const db=keep(openDatabase(':memory:')),before=snapshot(db);
 expect(()=>migrateDynamicDatabase(db,()=>{throw Error('BACKUP_FAILED');})).toThrow('BACKUP_FAILED');expect(snapshot(db)).toEqual(before);
 const exec=db.exec.bind(db);vi.spyOn(db,'exec').mockImplementation(sql=>{exec(sql);throw Error('INJECT_AFTER_DDL');});
 expect(()=>migrateDynamicDatabase(db,()=>{})).toThrow('INJECT_AFTER_DDL');vi.restoreAllMocks();expect(snapshot(db)).toEqual(before);expect(inspectDatabase(db,true)).toBe(6);assertDatabaseIntegrity(db);
});
it('schema-7 signed backup restores to same location, rejects other location/profile and preserves rejected target',async()=>{
 const a=location(),b=location(),areaA=area(a.db,'Café A');position(a.db,areaA,'A');area(b.db,'Café B');const before=snapshot(b.db);
 const backup=path.join(root(),'a.sqlite');expect((await createBackup(a.db,backup,'0.7.2-rc.4')).schemaVersion).toBe(7);expect((await validateBackup(backup)).formatVersion).toBe(2);
 await expect(replaceDatabase(b.db,backup,b.ctx.directory,'0.7.2-rc.4',()=>{})).rejects.toThrow('OWNERSHIP_MISMATCH');expect(snapshot(b.db)).toEqual(before);b.ctx.assertActive();
 const legacy=location('legacy-v6');await expect(replaceDatabase(legacy.db,backup,legacy.ctx.directory,'0.7.2-rc.4',()=>{})).rejects.toThrow('PROFILE');
 const filename=a.db.name;area(a.db,'Later');await replaceDatabase(a.db,backup,a.ctx.directory,'0.7.2-rc.4',()=>{});expect(()=>a.ctx.assertActive()).toThrow('RETIRED');
 const reopened=open(a.directory);expect(reopened.database.name).toBe(filename);expect(reopened.database.prepare('SELECT name FROM floor_areas').all()).toEqual([{name:'Café A'}]);assertDatabaseIntegrity(reopened.database);
});
it('isolation, lifecycle retirement and repeated startup preserve dynamic data',async()=>{
 const a=location(),b=location(),areaA=area(a.db,'A'),areaB=area(b.db,'B');position(a.db,areaA);const before=snapshot(b.db);
 expect(a.db.prepare('SELECT * FROM floor_areas WHERE id=?').get(areaB)).toBeUndefined();expect(()=>position(a.db,areaB,'Cross')).toThrow();expect(snapshot(b.db)).toEqual(before);
 const late=a.ctx.run(()=>Promise.resolve('late'));a.ctx.retire();await expect(late).rejects.toThrow('RETIRED');a.ctx.close();
 const reopened=open(a.directory),saved=snapshot(reopened.database);reopened.close();expect(snapshot(open(a.directory).database)).toEqual(saved);
});
it.each(['missing','corrupt','future','metadata'])('dynamic %s DB never creates a blank fallback',mode=>{
 const a=location(),filename=a.db.name;a.ctx.close();
 if(mode==='missing')fs.unlinkSync(filename);
 else if(mode==='corrupt')fs.writeFileSync(filename,'corrupt');
 else {const db=keep(new Database(filename));if(mode==='future')db.exec("INSERT INTO schema_migrations VALUES (8,'future')");else db.exec('DELETE FROM schema_migrations WHERE version=6');db.close();}
 const bytes=fs.existsSync(filename)?fs.readFileSync(filename):null;
 expect(()=>open(a.directory)).toThrow();expect(fs.existsSync(filename)?fs.readFileSync(filename):null).toEqual(bytes);
});
it.each([1,2,3,4,5,6])('captured historical schema %i reaches dynamic profile only through explicit synthetic rehearsal',version=>{
 const filename=path.join(root(),'fox.sqlite'),raw=keep(new Database(filename));
 raw.exec('CREATE TABLE schema_migrations(version INTEGER PRIMARY KEY,applied_at TEXT NOT NULL) STRICT');
 for(const m of frozen.versions.filter(m=>m.version<=version)){raw.exec(m.sql);raw.prepare('INSERT INTO schema_migrations VALUES (?,?)').run(m.version,'now');}raw.close();
 const db=keep(openDatabase(filename));configure(db);sale(db);const before=snapshot(db),finance=independentFinance(db);let backup='';
 migrateDynamicDatabase(db,()=>{backup=createMigrationBackup(db,path.join(path.dirname(filename),'backups'),'0.7.2-rc.4',7);});
 expect(fs.existsSync(backup)).toBe(true);expect(inspectDatabase(db,true,'dynamic-v7')).toBe(7);expect(independentFinance(db)).toEqual(finance);
 for(const table of ['receipt_documents','orders','order_items','order_payments','inventory_balances','inventory_movements','cash_events']){
  const rows=before[table] as Record<string,unknown>[];const columns=Object.keys(rows[0]??{});if(columns.length)expect(db.prepare(`SELECT ${columns.join(',')} FROM ${table} ORDER BY rowid`).all()).toEqual(rows);
 }
});
it('FK-invalid source is rejected by migration preflight without changing the source',()=>{
 const db=keep(openDatabase(':memory:'));db.pragma('foreign_keys=OFF');
 db.exec("INSERT INTO orders(id,table_id,status,created_at,updated_at) VALUES ('orphan','unknown','OPEN','now','now')");db.pragma('foreign_keys=ON');const before=snapshot(db);
 expect(()=>migrateDynamicDatabase(db,()=>{})).toThrow('FOREIGN_KEYS');expect(snapshot(db)).toEqual(before);expect(db.pragma('foreign_keys',{simple:true})).toBe(1);
});
it('a foreign-key failure introduced during DDL rolls the entire migration back',()=>{
 const db=keep(openDatabase(':memory:')),before=snapshot(db),exec=db.exec.bind(db);
 vi.spyOn(db,'exec').mockImplementation(sql=>{const result=exec(sql);if(sql.includes('CREATE TABLE floor_areas'))db.prepare("INSERT INTO inventory_balances VALUES ('orphan',1,'now')").run();return result;});
 expect(()=>migrateDynamicDatabase(db,()=>{})).toThrow('FOREIGN_KEYS');vi.restoreAllMocks();expect(snapshot(db)).toEqual(before);expect(inspectDatabase(db,true)).toBe(6);assertDatabaseIntegrity(db);
});
it('tampered schema-7 provenance and wrong target fail before replacing either location',async()=>{
 const a=location(),b=location(),filename=path.join(root(),'backup.sqlite');await createBackup(a.db,filename,'0.7.2-rc.4');const before=snapshot(a.db),other=snapshot(b.db);
 await expect(replaceDatabase(a.db,filename,b.ctx.directory,'0.7.2-rc.4',()=>{})).rejects.toThrow('TARGET_CONTEXT');
 const m=JSON.parse(fs.readFileSync(filename+'.json','utf8'));m.localProvenance.mac='0'.repeat(64);fs.writeFileSync(filename+'.json',JSON.stringify(m));
 await expect(replaceDatabase(a.db,filename,a.ctx.directory,'0.7.2-rc.4',()=>{})).rejects.toThrow('OWNERSHIP_MAC');expect(snapshot(a.db)).toEqual(before);expect(snapshot(b.db)).toEqual(other);
});
it.each(['ORIGINAL_RENAMED','CANDIDATE_RENAMED'])('dynamic restore interrupted at %s recovers the original profile and floor',async stage=>{
 const a=location(),filename=path.join(root(),'backup.sqlite');area(a.db,'Original');await createBackup(a.db,filename,'0.7.2-rc.4');area(a.db,'After backup');const before=snapshot(a.db);
 await expect(replaceDatabase(a.db,filename,a.ctx.directory,'0.7.2-rc.4',()=>{},point=>{if(point===stage)throw Error('RESTORE_INTERRUPTED');})).rejects.toThrow('INTERRUPTED');
 const reopened=open(a.directory);expect(snapshot(reopened.database)).toEqual(before);expect(inspectDatabase(reopened.database,true,'dynamic-v7')).toBe(7);assertDatabaseIntegrity(reopened.database);
});
it.each(['before-commit','after-commit'])('process termination %s preserves an atomic migration and verified safety backup',async phase=>{
 const directory=root(),file=path.join(directory,'fox.sqlite'),db=keep(openDatabase(file));configure(db);sale(db,'M5',2);const before=snapshot(db),finance=independentFinance(db);db.close();
 const outfile=path.join(root(),'migration.cjs');
 await build({stdin:{contents:`import {openDatabase} from './electron/database/connection';import {migrateDynamicDatabase} from './electron/database/dynamicMigration';import {createMigrationBackup} from './electron/database/backups';import path from 'node:path';const dir=process.argv[2]!,phase=process.argv[3],db=openDatabase(path.join(dir,'fox.sqlite'));const stop=()=>{console.log('READY');Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0);};if(phase==='before-commit'){const exec=db.exec.bind(db);db.exec=(sql:string)=>{const result=exec(sql);if(sql.includes('CREATE TABLE floor_areas'))stop();return result;};}migrateDynamicDatabase(db,()=>{createMigrationBackup(db,path.join(dir,'backups'),'0.7.2-rc.4',7);});stop();`,resolveDir:process.cwd(),loader:'ts'},outfile,bundle:true,platform:'node',format:'cjs',external:['better-sqlite3']});
 const child=spawn(process.execPath,[outfile,directory,phase],{env:{...process.env,NODE_ENV:'test',ELECTRON_RUN_AS_NODE:'1',NODE_PATH:path.join(process.cwd(),'node_modules')},windowsHide:true,stdio:['ignore','pipe','pipe']});
 try{await new Promise<void>((resolve,reject)=>{let out='',err='';const timer=setTimeout(()=>reject(Error('Migration barrier not reached')),20000);child.stdout.on('data',chunk=>{out+=chunk;if(out.includes('READY')){clearTimeout(timer);resolve();}});child.stderr.on('data',chunk=>{err+=chunk;});child.once('exit',code=>{clearTimeout(timer);reject(Error('Migration child exited '+code+' '+err));});});}
 finally{child.kill('SIGKILL');if(child.exitCode===null&&child.signalCode===null)await new Promise(resolve=>child.once('exit',resolve));}
 const reopened=keep(openDatabase(file,undefined,phase==='after-commit'?{initialization:'empty',profile:'dynamic-v7',mustExist:true}:{mustExist:true}));
 expect(inspectDatabase(reopened,true,phase==='after-commit'?'dynamic-v7':'legacy-v6')).toBe(phase==='after-commit'?7:6);assertDatabaseIntegrity(reopened);expect(independentFinance(reopened)).toEqual(finance);
 for(const table of ['receipt_documents','order_items','order_payments','inventory_balances','inventory_movements','cash_events'])expect(snapshot(reopened)[table]).toEqual(before[table]);
 if(phase==='before-commit')expect(snapshot(reopened)).toEqual(before);
 const safety=fs.readdirSync(path.join(directory,'backups')).filter(n=>n.endsWith('.sqlite')).at(-1)!;expect((await validateBackup(path.join(directory,'backups',safety))).schemaVersion).toBe(6);
},30000);
it('measures persistence loads at 10/30/60/100 positions and verifies indexed plans',()=>{
 const measurements=[];
 for(const count of [10,30,60,100]){
  const start=performance.now(),db=dynamic(),startupMs=performance.now()-start,a=area(db);const insertStart=performance.now();
  db.transaction(()=>{for(let i=0;i<count;i++){const id=position(db,a,'Table '+i);geometry(db,id);}})();const insertMs=performance.now()-insertStart;
  const query=db.prepare("SELECT p.id,p.display_label,g.* FROM cafe_tables p LEFT JOIN floor_positions g ON g.position_id=p.id WHERE p.area=? AND p.lifecycle='ACTIVE' ORDER BY p.sort_order");
  const times=[];for(let i=0;i<100;i++){const t=performance.now();expect(query.all(a)).toHaveLength(count);times.push(performance.now()-t);}times.sort((a,b)=>a-b);
  const plan=db.prepare("EXPLAIN QUERY PLAN SELECT id FROM cafe_tables WHERE area=? AND lifecycle='ACTIVE' ORDER BY sort_order").all(a);
  expect(JSON.stringify(plan)).toContain('floor_positions_by_area');measurements.push({count,startupMs,insertMs,loadP50Ms:times[50],loadP95Ms:times[95],plan});
 }
 fs.writeFileSync('outputs/universal-u3a/persistence-benchmark.json',JSON.stringify({platform:process.platform,arch:process.arch,node:process.versions.node,electron:process.versions.electron,cpu:os.cpus()[0]?.model,memoryGiB:os.totalmem()/1024**3,measurements},null,2));
});
it('creates a new empty schema-7 foundation without legacy seeds',()=>{
 const db=openDatabase(':memory:',undefined,{initialization:'empty',profile:'dynamic-v7'});opened.push(db);
 expect(inspectDatabase(db,true,'dynamic-v7')).toBe(7);
 expect(db.prepare('SELECT count(*) n FROM cafe_tables').get()).toEqual({n:0});
});
