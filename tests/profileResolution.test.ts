import {afterEach,expect,it,vi} from 'vitest';
import type Database from 'better-sqlite3';
import {openDatabase} from '../electron/database/connection';
import {databaseProfile} from '../electron/database/positions';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {build} from 'esbuild';
import {initializeSyntheticLocation,openOperationalContext,type LocalOperationalContext} from '../electron/main/localOperationalContext';
import {createBackup} from '../electron/database/backups';
import {replaceDatabase} from '../electron/database/restore';

const opened:Database.Database[]=[];
const fresh=(profile:'legacy-v6'|'dynamic-v7'|'dynamic-v8'='legacy-v6')=>{
 const db=openDatabase(':memory:',undefined,profile==='legacy-v6'?{}:{profile,initialization:'empty'});opened.push(db);return db;
};
afterEach(()=>{vi.restoreAllMocks();for(const db of opened.splice(0))if(db.open)db.close();});

it('prepares one profile lookup per handle while reading the version on every call',()=>{
 const db=fresh(),prepare=vi.spyOn(db,'prepare');
 for(let n=0;n<10;n++)expect(databaseProfile(db)).toBe('legacy-v6');
 expect(prepare.mock.calls.filter(([sql])=>sql==='SELECT MAX(version) version FROM schema_migrations')).toHaveLength(1);
 // A cached statement must never become a cached schema verdict.
 db.prepare('INSERT INTO schema_migrations VALUES (99,?)').run('synthetic');
 expect(()=>databaseProfile(db)).toThrow('FOX_DB_SCHEMA_VERSION');
});

it('never shares a profile statement across legacy, schema7 and schema8 handles',()=>{
 const a=fresh(),b=fresh('dynamic-v7'),c=fresh('dynamic-v8');
 for(let n=0;n<3;n++)expect([databaseProfile(a),databaseProfile(b),databaseProfile(c)]).toEqual(['legacy-v6','dynamic-v7','dynamic-v8']);
 b.prepare('INSERT INTO schema_migrations VALUES (99,?)').run('synthetic');
 expect(()=>databaseProfile(b)).toThrow('FOX_DB_SCHEMA_VERSION');
 expect(databaseProfile(a)).toBe('legacy-v6');expect(databaseProfile(c)).toBe('dynamic-v8');
});

it('a closed handle cannot reuse its lookup and a replacement handle is independent',()=>{
 const old=fresh('dynamic-v8');expect(databaseProfile(old)).toBe('dynamic-v8');old.close();
 expect(()=>databaseProfile(old)).toThrow();
 const replacement=fresh();expect(databaseProfile(replacement)).toBe('legacy-v6');
});

function isolatedRoot(){return fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(),'fox-u3b-final-statements-')));}
function cleanup(directory:string){
 if(path.dirname(directory)!==fs.realpathSync.native(os.tmpdir())||!path.basename(directory).startsWith('fox-u3b-final-statements-'))throw Error('Unsafe statement test cleanup');
 fs.rmSync(directory,{recursive:true,force:true});
}

it.each(['dynamic-v7','dynamic-v8'] as const)('lookup lifecycle survives real %s owned restore and restart without using the old handle',async profile=>{
 const directory=isolatedRoot();let context:LocalOperationalContext|undefined;
 try{
  initializeSyntheticLocation(directory,{businessId:randomUUID(),locationId:randomUUID(),databaseId:randomUUID(),deviceId:randomUUID(),databaseEpoch:1},undefined,profile);
  context=openOperationalContext(directory,'0.7.2-rc.4');const old=context.database;
  expect(databaseProfile(old)).toBe(profile);
  old.prepare("INSERT INTO settings VALUES ('synthetic_statement_marker','before')").run();
  const backup=path.join(directory,'statement-test.sqlite');await createBackup(old,backup,'0.7.2-rc.4');
  old.prepare("UPDATE settings SET value='after' WHERE key='synthetic_statement_marker'").run();
  await replaceDatabase(old,backup,context.directory,'0.7.2-rc.4',()=>{});
  expect(old.open).toBe(false);expect(()=>databaseProfile(old)).toThrow();context.close();
  context=openOperationalContext(directory,'0.7.2-rc.4');const restored=context.database;
  expect(restored).not.toBe(old);expect(databaseProfile(restored)).toBe(profile);
  expect(restored.prepare("SELECT value FROM settings WHERE key='synthetic_statement_marker'").get()).toEqual({value:'before'});
  context.close();expect(()=>databaseProfile(restored)).toThrow();
  context=openOperationalContext(directory,'0.7.2-rc.4');expect(context.database).not.toBe(restored);expect(databaseProfile(context.database)).toBe(profile);
 }finally{context?.close();cleanup(directory);}
},15000);

it('profile statements do not retain otherwise unreachable closed SQLite handles',async()=>{
 const directory=isolatedRoot();
 try{
  const outfile=path.join(directory,'statement-gc.cjs');
  await build({stdin:{contents:`import {openDatabase} from './electron/database/connection';import {databaseProfile} from './electron/database/positions';
   async function main(){const refs:WeakRef<object>[]=[];let closed=0;
    function exercise(){const db=openDatabase(':memory:');try{if(databaseProfile(db)!=='legacy-v6')throw Error('Wrong profile');refs.push(new WeakRef(db));}finally{db.close();if(!db.open)closed++;}}
    for(let i=0;i<64;i++)exercise();let collected=0;
    for(let attempt=0;attempt<10;attempt++){await new Promise(setImmediate);global.gc!();await new Promise(setImmediate);collected=refs.filter(ref=>ref.deref()===undefined).length;if(collected===64)break;}
    console.log(JSON.stringify({created:64,closed,collected,peakRssKiB:process.resourceUsage().maxRSS}));if(closed!==64||collected!==64)process.exitCode=1;
   }void main();`,resolveDir:process.cwd(),loader:'ts'},outfile,bundle:true,platform:'node',format:'cjs',external:['better-sqlite3']});
  const child=spawnSync(process.execPath,['--expose-gc',outfile],{encoding:'utf8',windowsHide:true,timeout:10000,env:{...process.env,ELECTRON_RUN_AS_NODE:'1',NODE_ENV:'test',NODE_PATH:path.join(process.cwd(),'node_modules')}});
  expect(child.error,child.stderr).toBeUndefined();expect(child.status,child.stderr+' '+child.stdout).toBe(0);
  expect(JSON.parse(child.stdout.trim())).toMatchObject({created:64,closed:64,collected:64});
 }finally{cleanup(directory);}
},15000);
