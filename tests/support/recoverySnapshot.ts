import {randomUUID} from 'node:crypto';
import {databaseProfile} from '../../electron/database/positions';
import {openDatabase} from '../../electron/database/connection';
import {categoryMigrationSql} from '../../electron/database/schema11';
import {governanceMigrationSql} from '../../electron/database/schema10';
import {createFloorConfiguration} from '../../electron/database/floorConfiguration';
import {services,accepted} from './reliability';
/** Exact synthetic operational DDL, no manifest, staff authority or production enrollment. */
export function recoverySnapshotFixture(file:string,schema:10|11=10){
 const db=openDatabase(file,'0.7.2-rc.4',{initialization:'empty',profile:'dynamic-v9'});
 try{
 db.transaction(()=>{db.exec(governanceMigrationSql);db.prepare('INSERT INTO schema_migrations VALUES(10,?)').run(new Date().toISOString());}).immediate();
 if(schema===11)db.transaction(()=>{db.exec(categoryMigrationSql);db.prepare('INSERT INTO schema_migrations VALUES(11,?)').run(new Date().toISOString());}).immediate();
 return seedRecoveryBusiness(db);
 }catch(error){db.close();throw error;}
}
/** Shared synthetic business scenario; uses the real operational services. */
export function seedRecoveryBusiness(db:ReturnType<typeof openDatabase>,execute:<T>(channel:string,args:readonly unknown[],operation:()=>T)=>T=(_channel,_args,operation)=>operation()){
 const tableId=randomUUID(),areaId=randomUUID(),floor=createFloorConfiguration({kind:'location',database:db,profile:databaseProfile(db),assertActive(){},run<T>(work:()=>T){return work();}} as Parameters<typeof createFloorConfiguration>[0]);
 floor.apply('area.create',{requestId:randomUUID(),id:areaId,name:'QA'});floor.apply('position.create',{requestId:randomUUID(),id:tableId,areaId,displayLabel:'B1',capacity:4});
 db.exec("INSERT INTO settings VALUES('business_name','Synthetic Recovery') ON CONFLICT(key) DO UPDATE SET value=excluded.value;INSERT INTO categories(id,name,sort_order) VALUES('KAFE','Kafe',0);INSERT INTO products(id,name,category_id,selling_price_cents,purchase_cost_cents,track_inventory,active,created_at,updated_at) VALUES('p','Kafe QA','KAFE',100,50,1,1,'now','now');INSERT INTO inventory_balances VALUES('p',0,'now')");
 const s=services(db),supply={requestId:randomUUID(),productId:'p',quantity:200};accepted(execute('fox:inventory:add-supply',[supply],()=>s.configuration.addSupply(supply)));
 const line={tableId,productId:'p'},order=accepted(execute('fox:orders:add-product',[line],()=>s.orders.addProduct(line))).order!,payment={orderId:order.id,expectedRevision:order.revision};accepted(execute('fox:orders:complete',[payment],()=>s.checkout.completeOrder(payment)));
 return{db,s,tableId,orderId:order.id};
}
