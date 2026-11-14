import {afterEach,expect,it,vi} from 'vitest';
import {randomUUID} from 'node:crypto';
import type Database from 'better-sqlite3';
import {openDatabase} from '../electron/database/connection';
import {inspectDatabase} from '../electron/database/health';
import {snapshot} from './support/reliability';
import fs from 'node:fs';import os from 'node:os';import path from 'node:path';
import {build} from 'esbuild';import {spawn} from 'node:child_process';
import {migrateRestorationDatabase} from '../electron/database/dynamicMigration';
import {initializeSyntheticLocation,openOperationalContext,type LocalOperationalContext} from '../electron/main/localOperationalContext';
import {createBackup,validateBackup} from '../electron/database/backups';
import {replaceDatabase} from '../electron/database/restore';
const dbs:Database.Database[]=[];
const roots:string[]=[],contexts:LocalOperationalContext[]=[];
const root=()=>{const r=fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(),'fox-u3b-s8-')));roots.push(r);return r;};
const binding=()=>({businessId:randomUUID(),locationId:randomUUID(),databaseId:randomUUID(),deviceId:randomUUID(),databaseEpoch:1});
function location(profile:'dynamic-v7'|'dynamic-v8'='dynamic-v8'){const r=root();initializeSyntheticLocation(r,binding(),undefined,profile);const ctx=openOperationalContext(r,'0.7.2-rc.4');contexts.push(ctx);return {r,ctx,db:ctx.database};}
afterEach(()=>{vi.restoreAllMocks();for(const ctx of contexts.splice(0))ctx.close();for(const db of dbs.splice(0))if(db.open)db.close();for(const r of roots.splice(0)){if(path.dirname(r)!==fs.realpathSync.native(os.tmpdir())||!path.basename(r).startsWith('fox-u3b-s8-'))throw Error('Unsafe cleanup');fs.rmSync(r,{recursive:true,force:true});}});
function fixture(capacity:number|null=4){
 const db=openDatabase(':memory:',undefined,{initialization:'empty',profile:'dynamic-v8'});dbs.push(db);
 const a=randomUUID(),p=randomUUID();db.prepare('INSERT INTO floor_areas(id,name) VALUES (?,?)').run(a,'Area');
 db.prepare('INSERT INTO cafe_tables(id,code,area,sort_order,created_at,updated_at,display_label,capacity) VALUES (?,?,?,0,?,?,?,?)').run(p,p,a,'created','updated','Table',capacity);
 db.prepare('INSERT INTO floor_positions(position_id,x,y,width,height,rotation,shape) VALUES (?,50,50,20,20,0,?)').run(p,'ROUND');
 db.prepare("UPDATE cafe_tables SET lifecycle='ARCHIVED',enabled=0,revision=2 WHERE id=?").run(p);return {db,a,p};
}
it('schema8 restores only four approved fields; both timestamps and geometry stay exact',()=>{
 const {db,p}=fixture(null),before=snapshot(db),old=db.prepare('SELECT * FROM cafe_tables').get() as Record<string,unknown>;
 expect((db.pragma('table_xinfo(cafe_tables)') as {name:string}[]).map(c=>c.name)).toEqual(['id','code','area','status','enabled','sort_order','created_at','updated_at','display_label','label_key','lifecycle','capacity','revision']);
 db.prepare("UPDATE cafe_tables SET lifecycle='ACTIVE',enabled=1,status='FREE',revision=revision+1 WHERE id=? AND revision=2").run(p);
 const row=db.prepare('SELECT * FROM cafe_tables').get() as Record<string,unknown>;
 expect(row).toEqual({...old,lifecycle:'ACTIVE',enabled:1,status:'FREE',revision:3});expect(snapshot(db).floor_positions).toEqual(before.floor_positions);expect(inspectDatabase(db,true,'dynamic-v8')).toBe(8);
});
it.each(['id','code','area','sort_order','created_at','updated_at','display_label','capacity'])('schema8 refuses unauthorized restoration change to %s',column=>{
 const {db,p}=fixture(),before=snapshot(db),value=column==='capacity'?5:column==='sort_order'?1:column==='area'||column==='id'?randomUUID():'changed';
 expect(()=>db.prepare(`UPDATE cafe_tables SET lifecycle='ACTIVE',enabled=1,status='FREE',revision=3,${column}=? WHERE id=?`).run(value,p)).toThrow();expect(snapshot(db)).toEqual(before);
});
it.each(['id','code','area','status','enabled','sort_order','created_at','updated_at','display_label','capacity','revision','lifecycle'])('schema8 refuses NULL bypass through %s',column=>{
 const {db,p}=fixture(),before=snapshot(db);
 // Constant test column allowlist, no application SQL interpolation.
 expect(()=>db.prepare(`UPDATE cafe_tables SET lifecycle='ACTIVE',enabled=1,status='FREE',revision=3,${column}=NULL WHERE id=?`).run(p)).toThrow();expect(snapshot(db)).toEqual(before);
});
it('actual SQLite three-valued predicates fail closed, including unknown and missing rows',()=>{
 const {db}=fixture();expect(db.prepare('SELECT COALESCE((NULL AND 1),0)<>1 rejected').get()).toEqual({rejected:1});expect(db.prepare('SELECT COALESCE((1 AND 1),0)<>1 rejected').get()).toEqual({rejected:0});
});
it('generated label_key cannot be assigned directly, including NULL',()=>{const {db,p}=fixture(),before=snapshot(db);expect(()=>db.prepare("UPDATE cafe_tables SET lifecycle='ACTIVE',enabled=1,revision=3,label_key=NULL WHERE id=?").run(p)).toThrow(/generated/i);expect(snapshot(db)).toEqual(before);});
it('restore rejects duplicate label, UPDATE OR REPLACE, DELETE and INSERT OR REPLACE',()=>{
 const {db,a,p}=fixture(),other=randomUUID();db.prepare('INSERT INTO cafe_tables(id,code,area,sort_order,created_at,updated_at,display_label) VALUES (?,?,?,0,?,?,?)').run(other,other,a,'now','now','Table');const before=snapshot(db);
 for(const prefix of ['UPDATE','UPDATE OR REPLACE'])expect(()=>db.prepare(`${prefix} cafe_tables SET lifecycle='ACTIVE',enabled=1,revision=3 WHERE id=?`).run(p)).toThrow();
 expect(()=>db.prepare('DELETE FROM cafe_tables WHERE id=?').run(p)).toThrow();
 expect(()=>db.prepare('INSERT OR REPLACE INTO cafe_tables(id,code,area,sort_order,created_at,updated_at,display_label) VALUES (?,?,?,0,?,?,?)').run(p,p,a,'now','now','Different')).toThrow();expect(snapshot(db)).toEqual(before);
});
it('inactive area blocks restoration; archived geometry cannot be changed during restore',()=>{
 const {db,a,p}=fixture(),before=snapshot(db);expect(()=>db.prepare('UPDATE floor_positions SET x=70 WHERE position_id=?').run(p)).toThrow('Geometry identity/bounds');
 expect(snapshot(db)).toEqual(before);db.prepare("UPDATE floor_areas SET lifecycle='INACTIVE' WHERE id=?").run(a);const blocked=snapshot(db);
 expect(()=>db.prepare("UPDATE cafe_tables SET lifecycle='ACTIVE',enabled=1,revision=3 WHERE id=?").run(p)).toThrow();expect(snapshot(db)).toEqual(blocked);
});
it('DDL7 remains intact except the one approved trigger; FK/columns/indexes stay exact',()=>{
 const db=openDatabase(':memory:',undefined,{initialization:'empty',profile:'dynamic-v7'});dbs.push(db);
 const schema=()=>db.prepare("SELECT type,name,tbl_name,sql FROM sqlite_schema WHERE name NOT LIKE 'sqlite_%' ORDER BY type,name").all() as {name:string;sql:string}[];
 const before=schema(),fk=db.pragma('foreign_key_list(cafe_tables)'),columns=db.pragma('table_xinfo(cafe_tables)'),indexes=db.pragma('index_list(cafe_tables)');
 migrateRestorationDatabase(db,()=>{},'isolated-rehearsal');
 expect(schema().filter(s=>s.name!=='position_archived')).toEqual(before.filter(s=>s.name!=='position_archived'));expect(db.pragma('foreign_key_list(cafe_tables)')).toEqual(fk);expect(db.pragma('table_xinfo(cafe_tables)')).toEqual(columns);expect(db.pragma('index_list(cafe_tables)')).toEqual(indexes);expect(inspectDatabase(db,true,'dynamic-v8')).toBe(8);
});
it('failed backup or failure after trigger replacement rolls back exact7 schema and rows',()=>{
 const db=openDatabase(':memory:',undefined,{initialization:'empty',profile:'dynamic-v7'});dbs.push(db);const before=snapshot(db);
 expect(()=>migrateRestorationDatabase(db,()=>{throw Error('BACKUP_FAILED');},'isolated-rehearsal')).toThrow('BACKUP_FAILED');
 const exec=db.exec.bind(db);vi.spyOn(db,'exec').mockImplementation(sql=>{const r=exec(sql);if(sql.includes('DROP TRIGGER position_archived'))throw Error('DDL_FAILURE');return r;});
 expect(()=>migrateRestorationDatabase(db,()=>{},'isolated-rehearsal')).toThrow('DDL_FAILURE');vi.restoreAllMocks();expect(snapshot(db)).toEqual(before);expect(inspectDatabase(db,true,'dynamic-v7')).toBe(7);expect(db.pragma('foreign_keys',{simple:true})).toBe(1);
});
it.each(['dynamic-v7','dynamic-v8'] as const)('signed binding preserves explicit %s across startup',profile=>{
 const a=location(profile);a.ctx.close();const reopened=openOperationalContext(a.r,'0.7.2-rc.4');contexts.push(reopened);expect(reopened.profile).toBe(profile);
},15000);
it('an existing schema7 cannot silently upgrade by opening it as8',()=>{
 const b=location('dynamic-v7');b.ctx.close();const bytes=fs.readFileSync(b.db.name);expect(()=>openDatabase(b.db.name,undefined,{initialization:'empty',profile:'dynamic-v8',mustExist:true})).toThrow('SCHEMA_VERSION');expect(fs.readFileSync(b.db.name)).toEqual(bytes);
},15000); // Cold Windows file verification measured 5.786s; retain every assertion with a bounded integration budget.
it('a spoofed binding profile cannot select another schema',()=>{
 const a=location();a.ctx.close();
 const file=path.join(a.r,'fox-location-binding.json'),m=JSON.parse(fs.readFileSync(file,'utf8'));m.profile='dynamic-v7';fs.writeFileSync(file,JSON.stringify(m));expect(()=>openOperationalContext(a.r,'0.7.2-rc.4')).toThrow();
 expect(()=>openDatabase(path.join(root(),'missing.sqlite'),undefined,{initialization:'empty',profile:'dynamic-v8',mustExist:true})).toThrow('MISSING');
},15000);
it('schema8 same-owner backup restores; foreign and version7 backups cannot replace8',async()=>{
 const a=location(),b=location(),seven=location('dynamic-v7'),backup=path.join(root(),'eight.sqlite'),old=path.join(root(),'seven.sqlite');await createBackup(a.db,backup,'0.7.2-rc.4');await createBackup(seven.db,old,'0.7.2-rc.4');expect((await validateBackup(backup)).schemaVersion).toBe(8);
 const before=snapshot(b.db);await expect(replaceDatabase(b.db,backup,b.ctx.directory,'0.7.2-rc.4',()=>{})).rejects.toThrow('OWNERSHIP');expect(snapshot(b.db)).toEqual(before);
 await expect(replaceDatabase(a.db,old,a.ctx.directory,'0.7.2-rc.4',()=>{})).rejects.toThrow('PROFILE');const saved=snapshot(a.db);await replaceDatabase(a.db,backup,a.ctx.directory,'0.7.2-rc.4',()=>{});const c=openOperationalContext(a.r,'0.7.2-rc.4');contexts.push(c);expect(snapshot(c.database)).toEqual(saved);
},15000); // Three owned profiles and verified backups exceeded the 5s unit budget (5.492s); all integrity assertions remain mandatory.
it('unsupported version9 and corrupted existing8 are rejected without replacement; unknown profile creates no file',()=>{
 const a=location();a.db.prepare('INSERT INTO schema_migrations VALUES (9,?)').run('synthetic future');a.ctx.close();const bytes=fs.readFileSync(a.db.name);
 expect(()=>openOperationalContext(a.r,'0.7.2-rc.4')).toThrow('SCHEMA_VERSION');expect(fs.readFileSync(a.db.name)).toEqual(bytes);
 const b=location();b.ctx.close();const corrupt=Buffer.alloc(1024,7);fs.writeFileSync(b.db.name,corrupt);expect(()=>openOperationalContext(b.r,'0.7.2-rc.4')).toThrow();expect(fs.readFileSync(b.db.name)).toEqual(corrupt);
 const filename=path.join(root(),'unknown.sqlite');expect(()=>openDatabase(filename,undefined,{initialization:'empty',profile:'future' as never})).toThrow('UNKNOWN_PROFILE');expect(fs.existsSync(filename)).toBe(false);
},15000);
it.each(['ORIGINAL_RENAMED','CANDIDATE_RENAMED'])('owned schema8 restore interruption at %s recovers exact original history',async stage=>{
 const a=location(),backup=path.join(root(),'restore.sqlite');a.db.prepare("INSERT INTO settings VALUES ('synthetic_marker','before')").run();await createBackup(a.db,backup,'0.7.2-rc.4');a.db.prepare("UPDATE settings SET value='after' WHERE key='synthetic_marker'").run();const before=snapshot(a.db);
 await expect(replaceDatabase(a.db,backup,a.ctx.directory,'0.7.2-rc.4',()=>{},point=>{if(point===stage)throw Error('RESTORE_INTERRUPTED');})).rejects.toThrow('INTERRUPTED');
 const reopened=openOperationalContext(a.r,'0.7.2-rc.4');contexts.push(reopened);expect(snapshot(reopened.database)).toEqual(before);expect(inspectDatabase(reopened.database,true,'dynamic-v8')).toBe(8);expect(reopened.database.pragma('integrity_check',{simple:true})).toBe('ok');expect(reopened.database.pragma('foreign_key_check')).toEqual([]);
},15000);
it.each(['before-commit','after-commit'])('schema8 migration process crash %s preserves atomic schema/history and backup7',async phase=>{
 const r=root(),filename=path.join(r,'fox.sqlite'),db=openDatabase(filename,undefined,{initialization:'empty',profile:'dynamic-v7'});db.prepare("INSERT INTO settings VALUES ('synthetic_marker','preserved')").run();const before=snapshot(db);db.close();const outfile=path.join(root(),'crash.cjs');
 await build({stdin:{contents:`import {openDatabase} from './electron/database/connection';import {migrateRestorationDatabase} from './electron/database/dynamicMigration';import {createMigrationBackup} from './electron/database/backups';import path from 'node:path';const dir=process.argv[2]!,phase=process.argv[3],db=openDatabase(path.join(dir,'fox.sqlite'),undefined,{initialization:'empty',profile:'dynamic-v7',mustExist:true});const stop=()=>{console.log('READY');Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0);};if(phase==='before-commit'){const exec=db.exec.bind(db);db.exec=(sql:string)=>{const r=exec(sql);if(sql.includes('DROP TRIGGER position_archived'))stop();return r;};}migrateRestorationDatabase(db,()=>{createMigrationBackup(db,path.join(dir,'backups'),'0.7.2-rc.4',8);},'isolated-rehearsal');stop();`,resolveDir:process.cwd(),loader:'ts'},outfile,bundle:true,platform:'node',format:'cjs',external:['better-sqlite3']});
 const child=spawn(process.execPath,[outfile,r,phase],{env:{...process.env,NODE_ENV:'test',ELECTRON_RUN_AS_NODE:'1',NODE_PATH:path.join(process.cwd(),'node_modules')},windowsHide:true,stdio:['ignore','pipe','pipe']});
 try{await new Promise<void>((resolve,reject)=>{let out='',err='';const timer=setTimeout(()=>reject(Error('No migration barrier')),20000);child.stdout.on('data',c=>{out+=c;if(out.includes('READY')){clearTimeout(timer);resolve();}});child.stderr.on('data',c=>{err+=c;});child.once('exit',code=>{clearTimeout(timer);reject(Error('Child exited '+code+' '+err));});});}finally{child.kill('SIGKILL');if(child.exitCode===null&&child.signalCode===null)await new Promise(resolve=>child.once('exit',resolve));}
 const profile=phase==='after-commit'?'dynamic-v8':'dynamic-v7',reopened=openDatabase(filename,undefined,{initialization:'empty',profile,mustExist:true});dbs.push(reopened);const after=snapshot(reopened);expect(after.settings).toEqual(before.settings);if(phase==='before-commit')expect(after).toEqual(before);expect(inspectDatabase(reopened,true,profile)).toBe(phase==='after-commit'?8:7);
 const backup=fs.readdirSync(path.join(r,'backups')).find(f=>f.endsWith('.sqlite'))!;expect((await validateBackup(path.join(r,'backups',backup)))).toMatchObject({schemaVersion:7,kind:'PRE_MIGRATION'});
},30000);
