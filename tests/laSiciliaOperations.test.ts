import {expect,it} from 'vitest';
import Database from 'better-sqlite3';
import {randomUUID} from 'node:crypto';
import {migrations} from '../electron/database/migrations';
import {dynamicMigrationSql,registerDynamicFunctions} from '../electron/database/dynamicSchema';
import {restorationMigrationSql} from '../electron/database/schema8';
import {staffAttributionSql} from '../electron/database/schema9';
import {governanceMigrationSql} from '../electron/database/schema10';
import {categoryMigrationSql} from '../electron/database/schema11';
import {seedLaSiciliaDatabase,LA_SICILIA_CATEGORY_IDS} from '../electron/main/laSicilia';
import {createMenuImport} from '../electron/database/menuImport';
import {accepted,services,snapshot} from './support/reliability';

it('imports a confirmed catalog atomically and submits each draft once, with stale price/stock rollback',()=>{
  const db=new Database(':memory:');
  try{
    registerDynamicFunctions(db);
    db.pragma('recursive_triggers=ON');
    db.exec('CREATE TABLE schema_migrations (version INTEGER PRIMARY KEY, applied_at TEXT NOT NULL) STRICT');
    const chain=[...migrations,...[dynamicMigrationSql,restorationMigrationSql,staffAttributionSql,governanceMigrationSql,categoryMigrationSql].map((sql,i)=>({version:7+i,sql}))];
    for(const {version,sql} of chain){
      db.exec(sql);
      db.prepare('INSERT INTO schema_migrations VALUES (?,?)').run(version,new Date().toISOString());
    }
    db.pragma('foreign_keys=ON');
    seedLaSiciliaDatabase(db);
    const {repo,configuration,orders,checkout}=services(db);
    const importMenu=createMenuImport(db,configuration);
    const categoryId=LA_SICILIA_CATEGORY_IDS.pizza;
    const menu={requestId:randomUUID(),items:[
      {name:'Synthetic A',categoryId,sellingPriceCents:500},
      {name:'Synthetic B',categoryId,sellingPriceCents:700},
      {name:'Synthetic unconfirmed',categoryId,sellingPriceCents:null},
    ]};
    const initial=snapshot(db);
    expect(importMenu({...menu,items:[menu.items[0],{...menu.items[1],categoryId:randomUUID()}]})).toMatchObject({ok:false});
    expect(snapshot(db)).toEqual(initial);
    expect(accepted(importMenu(menu))).toEqual({count:3});
    const afterImport=snapshot(db);
    expect(accepted(importMenu(menu))).toEqual({count:3});
    expect(importMenu({...menu,items:[menu.items[0]]})).toMatchObject({ok:false});
    expect(snapshot(db)).toEqual(afterImport);
    expect(repo.listTables().map(t=>t.displayLabel)).not.toContain('B5');
    const [first,second,pending]=menu.items.map(i=>repo.listProducts().find(p=>p.name===i.name)!);
    expect(pending).toMatchObject({active:false,sellingPriceCents:null});
    for(const p of [first!,second!]){
      accepted(configuration.updateProduct({...p,active:true,trackInventory:true,purchaseCostCents:100}));
      accepted(configuration.addSupply({requestId:randomUUID(),productId:p.id,quantity:10.5}));
    }
    const tableId=repo.listTables().find(t=>t.displayLabel==='B1')!.id;
    const request={requestId:randomUUID(),tableId,expectedRevision:null,items:[
      {productId:first!.id,quantity:2,expectedUnitPriceCents:500},
      {productId:second!.id,quantity:1,expectedUnitPriceCents:700},
    ]};
    const before=snapshot(db);
    expect(orders.submitDraft({...request,items:[request.items[0],{...request.items[1],expectedUnitPriceCents:1}]})).toMatchObject({ok:false});
    expect(orders.submitDraft({...request,items:[request.items[0],{...request.items[1],quantity:11}]})).toMatchObject({ok:false});
    expect(snapshot(db)).toEqual(before);
    const order=accepted(orders.submitDraft(request)).order!;
    expect(order.totalCents).toBe(1700);
    const after=snapshot(db);
    expect(accepted(orders.submitDraft(request)).order).toEqual(order);
    expect(orders.submitDraft({...request,items:[request.items[0]]})).toMatchObject({ok:false});
    expect(orders.submitDraft({...request,requestId:randomUUID()})).toMatchObject({ok:false});
    expect(snapshot(db)).toEqual(after);
    const payment={orderId:order.id,expectedRevision:order.revision};
    expect(accepted(checkout.completeOrder(payment))).toMatchObject({paymentMethod:'CASH',totalCents:1700});
    expect(checkout.completeOrder(payment)).toMatchObject({ok:false,code:'ALREADY_COMPLETED'});
    expect(accepted(orders.submitDraft(request)).order).toBeNull();
    expect(repo.getSummary().salesCents).toBe(1700);
    expect(repo.listProducts().find(p=>p.id===first!.id)?.stockQuantity).toBe(8.5);
    repo.restartSalesReports();
    expect(repo.getSummary()).toMatchObject({salesCents:0,completedOrders:0,productsSold:0});
    expect(repo.getSalesReport('ALL')).toMatchObject({cashCents:0,recentSales:[]});
    expect(db.prepare("SELECT COUNT(*) AS count FROM orders WHERE status='CLOSED'").get()).toEqual({count:1});

    const nextOrder=accepted(orders.submitDraft({...request,requestId:randomUUID()})).order!;
    expect(accepted(checkout.completeOrder({orderId:nextOrder.id,expectedRevision:nextOrder.revision})))
      .toMatchObject({paymentMethod:'CASH',totalCents:1700});
    expect(repo.getSummary()).toMatchObject({salesCents:1700,completedOrders:1});
    expect(repo.getSalesReport('ALL').recentSales.map(sale=>sale.id)).toEqual([nextOrder.id]);
    expect(db.pragma('foreign_key_check')).toEqual([]);
  }finally{db.close();}
});
