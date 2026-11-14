import {afterEach,expect,it} from 'vitest';
import Database from 'better-sqlite3';
import {randomUUID} from 'node:crypto';
import {catalogFixture} from './support/catalog';
import {createOnboardingService} from '../electron/database/onboarding';
import {withAuthority} from '../electron/main/authorization';
import {ownerPin,waiterPin} from './support/governance';
import {openDatabase} from '../electron/database/connection';
import {migrateDynamicDatabase,migrateRestorationDatabase} from '../electron/database/dynamicMigration';
import {staffAttributionSql} from '../electron/database/schema9';
import {governanceMigrationSql} from '../electron/database/schema10';
import {categoryMigrationSql} from '../electron/database/schema11';
import {categoryKeyV1} from '../src/domain/categories';
import {configure,sale,independentFinance,assertDatabaseIntegrity} from './support/reliability';
import {inspectDatabase} from '../electron/database/health';

const fixtures:Awaited<ReturnType<typeof catalogFixture>>[]=[];
afterEach(()=>fixtures.splice(0).forEach(f=>f.cleanup()));
async function setup(){const f=await catalogFixture();fixtures.push(f);return f;}
function execute<T>(f:Awaited<ReturnType<typeof setup>>,channel:string,args:readonly unknown[],operation:()=>T){const grant=f.staff.authorization.admit(channel,args);return withAuthority(grant,()=>f.staff.authorization.execute!(channel,args,operation));}

it('derives the checklist from persisted configuration and completes exactly once across restart',async()=>{
 const f=await setup(),db=f.context.database,service=createOnboardingService(db);
 db.prepare("UPDATE settings SET value='' WHERE key='business_name'").run();db.prepare("UPDATE products SET active=0 WHERE id='p'").run();
 expect(service.status()).toMatchObject({completed:false,ready:false,qaOnly:true});
 const early={requestId:randomUUID()};expect(execute(f,'fox:onboarding:complete',[early],()=>service.complete(early))).toMatchObject({ok:false});
 expect(db.prepare("SELECT 1 FROM settings WHERE key='fox_onboarding_completion_v1'").get()).toBeUndefined();
 expect(f.services.configuration.updateBusinessName({businessName:'Restoranti QA'}).ok).toBe(true);db.prepare("UPDATE products SET active=1 WHERE id='p'").run();
 expect(service.status().items.map(i=>[i.key,i.complete])).toEqual([['identity',true],['floor',true],['categories',true],['products',true],['staff',true]]);
 const input={requestId:randomUUID()},first=execute(f,'fox:onboarding:complete',[input],()=>service.complete(input));expect(first).toMatchObject({ok:true,data:{completed:true,ready:true}});
 expect(execute(f,'fox:onboarding:complete',[input],()=>service.complete(input))).toEqual(first);
 expect(db.prepare("SELECT count(*) n FROM settings WHERE key='fox_onboarding_completion_v1'").get()).toEqual({n:1});
 const restarted=f.reopen();f.tick();expect((await restarted.login({staffId:f.owner,pin:ownerPin})).ok).toBe(true);f.staff=restarted;
 expect(createOnboardingService(f.context.database).status()).toMatchObject({completed:true,ready:true});
},20000);

it('requires the trusted OWNER and rejects forged, stale and revoked requests',async()=>{
 const f=await setup(),service=createOnboardingService(f.context.database),other=f.openStaff();f.tick();expect(await other.login({staffId:f.waiter,pin:waiterPin})).toEqual({ok:true});
 const privateDb=new Database(f.file);try{privateDb.prepare('UPDATE staff SET permissions=?,revision=revision+1 WHERE id=?').run(JSON.stringify(['settings.manage']),f.waiter);}finally{privateDb.close();}
 f.tick();expect(await other.login({staffId:f.waiter,pin:waiterPin})).toEqual({ok:true});
 expect(()=>other.authorization.admit('fox:onboarding:status',[])).toThrow('AUTH_DENIED');
 expect(()=>service.complete({requestId:randomUUID(),actorId:f.owner})).toThrow('INPUT');
 const grant=f.staff.authorization.admit('fox:onboarding:complete',[{requestId:randomUUID()}]);f.staff.logout();expect(()=>grant.assertCurrent()).toThrow('AUTH_DENIED');
 expect(service.status().completed).toBe(false);
},20000);

it('rolls completion and its request back when the immutable audit write fails',async()=>{
 const f=await setup(),db=f.context.database,service=createOnboardingService(db),input={requestId:randomUUID()};
 db.exec("CREATE TRIGGER qa_onboarding_audit_failure BEFORE INSERT ON security_operation_audit BEGIN SELECT RAISE(ABORT,'QA onboarding audit'); END");
 expect(()=>execute(f,'fox:onboarding:complete',[input],()=>service.complete(input))).toThrow('QA onboarding audit');
 expect(db.prepare("SELECT 1 FROM settings WHERE key='fox_onboarding_completion_v1'").get()).toBeUndefined();
 expect(db.prepare("SELECT 1 FROM operation_attributions WHERE action='fox:onboarding:complete'").get()).toBeUndefined();
 db.exec('DROP TRIGGER qa_onboarding_audit_failure');expect(execute(f,'fox:onboarding:complete',[input],()=>service.complete(input))).toMatchObject({ok:true});
 expect(db.prepare("SELECT count(*) n FROM security_operation_audit a JOIN operation_attributions o ON o.id=a.attribution_id WHERE o.action='fox:onboarding:complete'").get()).toEqual({n:1});
},20000);

it('resumes persisted partial setup after restart without inventing completion',async()=>{
 const f=await setup(),db=f.context.database;db.prepare("UPDATE products SET active=0 WHERE id='p'").run();expect(f.services.configuration.updateBusinessName({businessName:'Puna e ruajtur'}).ok).toBe(true);
 expect(createOnboardingService(db).status()).toMatchObject({completed:false,ready:false,items:[{key:'identity',complete:true},{key:'floor',complete:true},{key:'categories',complete:true},{key:'products',complete:false},{key:'staff',complete:true}]});
 const restarted=f.reopen();f.tick();expect((await restarted.login({staffId:f.owner,pin:ownerPin})).ok).toBe(true);f.staff=restarted;
 expect(createOnboardingService(f.context.database).status()).toMatchObject({completed:false,ready:false,items:[{key:'identity',complete:true},{key:'floor',complete:true},{key:'categories',complete:true},{key:'products',complete:false},{key:'staff',complete:true}]});
 expect(f.context.database.prepare("SELECT 1 FROM settings WHERE key='fox_onboarding_completion_v1'").get()).toBeUndefined();
},20000);

it('serializes duplicate and conflicting completion attempts into one transition and one audit',async()=>{
 const f=await setup(),service=createOnboardingService(f.context.database),a={requestId:randomUUID()},b={requestId:randomUUID()};
 expect(execute(f,'fox:onboarding:complete',[a],()=>service.complete(a))).toMatchObject({ok:true,data:{completed:true}});
 expect(execute(f,'fox:onboarding:complete',[a],()=>service.complete(a))).toMatchObject({ok:true,data:{completed:true}});
 expect(execute(f,'fox:onboarding:complete',[b],()=>service.complete(b))).toMatchObject({ok:true,data:{completed:true}});
 expect(f.context.database.prepare("SELECT count(*) n FROM operation_attributions WHERE action='fox:onboarding:complete'").get()).toEqual({n:1});
 expect(f.context.database.prepare("SELECT count(*) n FROM security_operation_audit a JOIN operation_attributions o ON o.id=a.attribution_id WHERE o.action='fox:onboarding:complete'").get()).toEqual({n:1});
},20000);

it('keeps onboarding unavailable to the schema-6 pilot instead of migrating or mutating it',()=>{
 const db=openDatabase(':memory:');try{const before=db.prepare('SELECT MAX(version) version FROM schema_migrations').get();expect(()=>createOnboardingService(db).status()).toThrow('FOX_ONBOARDING_QA_ONLY');expect(db.prepare('SELECT MAX(version) version FROM schema_migrations').get()).toEqual(before);expect(db.prepare("SELECT 1 FROM settings WHERE key='fox_onboarding_completion_v1'").get()).toBeUndefined();}finally{db.close();}
});

it('rehearses an isolated populated schema-6 copy through 7, 8, 9, 10 and 11 without changing financial or receipt history',()=>{
 const db=openDatabase(':memory:');try{
  configure(db);sale(db,'M5',2);const finance=independentFinance(db),receipts=db.prepare('SELECT payload_json,payload_hash FROM receipt_documents ORDER BY rowid').all(),positions=db.prepare('SELECT id,code FROM cafe_tables ORDER BY sort_order').all();
  migrateDynamicDatabase(db,()=>{});expect(inspectDatabase(db,true,'dynamic-v7')).toBe(7);
  migrateRestorationDatabase(db,()=>{},'isolated-rehearsal');expect(inspectDatabase(db,true,'dynamic-v8')).toBe(8);
  db.transaction(()=>{db.exec(staffAttributionSql);db.prepare('INSERT INTO schema_migrations VALUES(9,?)').run(new Date().toISOString());}).immediate();expect(inspectDatabase(db,true,'dynamic-v9')).toBe(9);
  db.transaction(()=>{db.exec(governanceMigrationSql);db.prepare('INSERT INTO schema_migrations VALUES(10,?)').run(new Date().toISOString());}).immediate();expect(inspectDatabase(db,true,'dynamic-v10')).toBe(10);
  db.function('fox_category_key_v1',{deterministic:true},categoryKeyV1);db.transaction(()=>{db.pragma('defer_foreign_keys=ON');db.exec(categoryMigrationSql);db.prepare('INSERT INTO schema_migrations VALUES(11,?)').run(new Date().toISOString());}).immediate();
  expect(inspectDatabase(db,true,'dynamic-v11')).toBe(11);expect(independentFinance(db)).toEqual(finance);expect(db.prepare('SELECT payload_json,payload_hash FROM receipt_documents ORDER BY rowid').all()).toEqual(receipts);expect(db.prepare('SELECT id,code FROM cafe_tables ORDER BY sort_order').all()).toEqual(positions);assertDatabaseIntegrity(db);
 }finally{db.close();}
},20000);
