import {it,expect} from 'vitest';
import fs from 'node:fs';import path from 'node:path';
import Database from 'better-sqlite3';
import {governanceFixture,ownerPin} from './support/governance';
import {upgradeQaCatalog,recoverQaCatalog,type CatalogUpgradePoint} from '../electron/database/catalogUpgrade';
import {inspectDatabase} from '../electron/database/health';
import {snapshot,accepted} from './support/reliability';
import {openOperationalContext} from '../electron/main/localOperationalContext';
import {CATEGORIES} from '../src/domain/definitions';
import {registerDynamicFunctions} from '../electron/database/dynamicSchema';
import {randomUUID} from 'node:crypto';
import {withAuthority} from '../electron/main/authorization';

it('explicit QA10→11 staged migration preserves all original records and staff identity, validates backup, restarts, and is idempotent',async()=>{
 const f=await governanceFixture();try{
  const s=f.services,o=accepted(s.orders.addProduct({tableId:f.f.tableId,productId:'p'})).order!;expect(s.checkout.completeOrder({orderId:o.id})).toMatchObject({ok:true});
  accepted(s.orders.addProduct({tableId:f.f.tableId,productId:'p'}));
  for(const c of CATEGORIES)f.context.database.prepare('INSERT INTO categories(id,name,sort_order) VALUES(?,?,?) ON CONFLICT(id) DO NOTHING').run(c.id,c.name,c.sortOrder);
  const draft={requestId:randomUUID(),name:'Historic CAT01 draft',categoryId:'PIJE'},grant=f.staff.authorization.admit('fox:products:create',[draft]);
  withAuthority(grant,()=>f.staff.authorization.execute!('fox:products:create',[draft],()=>s.configuration.createProduct(draft)));
  const before=snapshot(f.context.database),sourceFile=f.context.database.name;
  await upgradeQaCatalog(f.context,f.staff);
  expect(fs.existsSync(sourceFile)).toBe(true);const staff=f.reopen();f.tick();expect((await staff.login({staffId:f.owner,pin:ownerPin})).ok).toBe(true);
  expect(f.context.profile).toBe('dynamic-v11');expect(inspectDatabase(f.context.database,true,'dynamic-v11')).toBe(11);
  const after=snapshot(f.context.database);for(const t of Object.keys(before).filter(t=>!['categories','schema_migrations'].includes(t)))expect(after[t]).toEqual(before[t]);
  expect((after.schema_migrations as unknown[]).slice(0,-1)).toEqual(before.schema_migrations);
  expect(f.context.database.prepare('SELECT id,name,sort_order FROM categories ORDER BY rowid').all()).toEqual(before.categories);
  expect(await recoverQaCatalog(f.f.directory)).toBe(false);await upgradeQaCatalog(f.context,staff);
  expect(snapshot(f.context.database)).toEqual(after);
 }finally{f.cleanup();}
},15000);

it('changed backup is rejected before cloning; a fresh retry preserves the source and can complete',async()=>{
 const f=await governanceFixture();try{
  const before=snapshot(f.context.database);
  await expect(upgradeQaCatalog(f.context,f.staff,p=>{if(p==='BACKED_UP'){const stage=fs.readdirSync(f.f.directory).find(n=>n.startsWith('catalog-stage-'))!;fs.writeFileSync(path.join(f.f.directory,stage,'upgrade-backups','operational-schema10.sqlite'),'CAT02_CORRUPTED_BACKUP');}})).rejects.toThrow('BACKUP_CHANGED');
  expect(snapshot(f.context.database)).toEqual(before);expect(fs.existsSync(path.join(f.f.directory,'catalog-v1'))).toBe(false);f.context.assertActive();
  await upgradeQaCatalog(f.context,f.staff);f.reopen();expect(inspectDatabase(f.context.database,true,'dynamic-v11')).toBe(11);
 }finally{f.cleanup();}
},15000);

it('structurally valid tampering with a prepared target fails hash verification without publishing its pointer',async()=>{
 const f=await governanceFixture();try{
  const id=f.context.binding!.databaseId;
  await expect(upgradeQaCatalog(f.context,f.staff,p=>{if(p==='GENERATION_PUBLISHED')throw Error('CAT02_INTERRUPTED');})).rejects.toThrow('CAT02_INTERRUPTED');f.staff.close();f.context.close();
  const target=new Database(path.join(f.f.directory,'catalog-v1','locations',id,'fox.sqlite'));try{registerDynamicFunctions(target);target.prepare("UPDATE products SET selling_price_cents=999 WHERE id='p'").run();}finally{target.close();}
  await expect(recoverQaCatalog(f.f.directory)).rejects.toThrow('RECOVERY_HASH');expect(JSON.parse(fs.readFileSync(path.join(f.f.directory,'fox-location-binding.json'),'utf8')).format).toBe(5);
 }finally{f.cleanup();}
},15000);

it('published prepared generation blocks stale source requests; changed source staff fails recovery closed instead of resurrecting authority',async()=>{
 const f=await governanceFixture();try{
  await expect(upgradeQaCatalog(f.context,f.staff,p=>{if(p==='GENERATION_PUBLISHED')throw Error('CAT02_INTERRUPTED');})).rejects.toThrow('CAT02_INTERRUPTED');
  expect(()=>f.context.assertActive()).toThrow('BINDING_CHANGED');expect(()=>f.staff.authorization.admit('fox:orders:add-product',[])).toThrow('AUTH_DENIED');
  f.staff.close();f.context.close();expect(()=>openOperationalContext(f.f.directory,'0.7.2-rc.4')).toThrow('CATALOG_RECOVERY_REQUIRED');
  const store=new Database(f.file);try{store.prepare('UPDATE staff SET active=0,revision=revision+1 WHERE id=?').run(f.owner);}finally{store.close();}
  await expect(recoverQaCatalog(f.f.directory)).rejects.toThrow('SOURCE_CHANGED');expect(JSON.parse(fs.readFileSync(path.join(f.f.directory,'fox-location-binding.json'),'utf8')).format).toBe(5);
 }finally{f.cleanup();}
},15000);

it.each<CatalogUpgradePoint>(['BEFORE_COMMIT','OPERATIONAL_COMMITTED','STAGE_PREPARED','GENERATION_PUBLISHED','JOURNAL_PREPARED','POINTER_COMMITTED'])('interrupted catalog migration at %s keeps old generation or recovers a verified prepared pair',async point=>{
 const f=await governanceFixture();try{
  const before=snapshot(f.context.database);
  await expect(upgradeQaCatalog(f.context,f.staff,p=>{if(p===point)throw Error('CAT02_INTERRUPTED');})).rejects.toThrow('CAT02_INTERRUPTED');
  f.staff.close();f.context.close();
  const published=['GENERATION_PUBLISHED','JOURNAL_PREPARED','POINTER_COMMITTED'].includes(point);
  expect(await recoverQaCatalog(f.f.directory)).toBe(published);
  const staff=f.reopen();f.tick();expect((await staff.login({staffId:f.owner,pin:ownerPin})).ok).toBe(true);
  expect(f.context.profile).toBe(published?'dynamic-v11':'dynamic-v10');
  const after=snapshot(f.context.database);for(const t of Object.keys(before).filter(t=>!['categories','schema_migrations'].includes(t)))expect(after[t]).toEqual(before[t]);
  if(!published){await upgradeQaCatalog(f.context,staff);f.reopen();expect(inspectDatabase(f.context.database,true,'dynamic-v11')).toBe(11);}
  expect(fs.existsSync(path.join(f.f.directory,'fox-catalog-upgrade.json'))).toBe(false);
 }finally{f.cleanup();}
},15000);
