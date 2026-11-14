import {it,expect} from 'vitest';
import {randomUUID} from 'node:crypto';
import {governanceFixture} from './support/governance';
import {inspectDatabase} from '../electron/database/health';
import {buildSync} from 'esbuild';
import {runInNewContext} from 'node:vm';
import {LEGACY_V6_CHANNELS} from '../electron/main/permissions';

it('CAT-01 schema10 supports an inactive product with unknown fields and NULL stock without DDL changes',async()=>{
 const f=await governanceFixture();try{
  const db=f.context.database,id=randomUUID(),ddl=JSON.stringify(db.prepare("SELECT type,name,sql FROM sqlite_master ORDER BY type,name").all());
  expect(f.context.profile).toBe('dynamic-v10');
  db.transaction(()=>{
   db.prepare('INSERT INTO products(id,name,category_id,purchase_cost_cents,selling_price_cents,track_inventory,active,created_at,updated_at) VALUES(?,?,?,NULL,NULL,NULL,0,?,?)').run(id,'CAT-01 schema proof','PIJE','qa','qa');
   db.prepare('INSERT INTO inventory_balances VALUES(?,NULL,?)').run(id,'qa');
  }).immediate();
  expect(db.prepare('SELECT p.active,p.purchase_cost_cents,p.selling_price_cents,p.track_inventory,b.quantity FROM products p JOIN inventory_balances b ON b.product_id=p.id WHERE p.id=?').get(id)).toEqual({active:0,purchase_cost_cents:null,selling_price_cents:null,track_inventory:null,quantity:null});
  expect(inspectDatabase(db,true,'dynamic-v10')).toBe(10);expect(JSON.stringify(db.prepare('SELECT type,name,sql FROM sqlite_master ORDER BY type,name').all())).toBe(ddl);
  const before=db.prepare('SELECT * FROM inventory_balances WHERE product_id=?').get(id);expect(f.services.orders.addProduct({tableId:f.f.tableId,productId:id}).ok).toBe(false);expect(db.prepare('SELECT * FROM inventory_balances WHERE product_id=?').get(id)).toEqual(before);
 }finally{f.cleanup();}
});

it('CAT-01 creation bridge is absent from normal/pilot and release renderers even with forged QA flags',()=>{
 const preload=(release:boolean,argv:string[])=>{
  let api:Record<string,unknown>|undefined;
  const code=buildSync({entryPoints:['electron/preload/index.ts'],write:false,bundle:true,platform:'node',format:'cjs',external:['electron'],define:{FOX_RELEASE:String(release)},minifySyntax:true}).outputFiles[0]!.text;
  runInNewContext(code,{require:()=>({ipcRenderer:{invoke:()=>{}},contextBridge:{exposeInMainWorld:(name:string,value:Record<string,unknown>)=>{if(name==='fox')api=value;}}}),process:{argv}});
  return api!.products as {create?:unknown;creationCategories?:unknown};
 };
 for(const p of [preload(false,[]),preload(true,['--fox-governance-qa'])]){expect(p.create).toBeUndefined();expect(p.creationCategories).toBeUndefined();}
 expect(typeof preload(false,['--fox-governance-qa']).create).toBe('function');
 expect(LEGACY_V6_CHANNELS).not.toContain('fox:products:create');expect(LEGACY_V6_CHANNELS).not.toContain('fox:products:creation-categories');
});

it('CAT-01 enrolls creation in the existing owner admission and atomic audit boundary',async()=>{
 const f=await governanceFixture();try{
  const channel='fox:products:create',db=f.context.database,input={requestId:randomUUID(),name:'Audited draft',categoryId:'PIJE'};
  expect(()=>f.staff.authorization.admit(channel,[input])).not.toThrow();
  const count=()=>db.prepare('SELECT count(*) AS n FROM security_operation_audit').get();
  const before=count();let invoked=false;
  expect(f.staff.authorization.execute!(channel,[input],()=>{invoked=true;return f.services.configuration.createProduct(input);})).toMatchObject({ok:true});
  expect(invoked).toBe(true);expect(count()).not.toEqual(before);
 }finally{f.cleanup();}
});
