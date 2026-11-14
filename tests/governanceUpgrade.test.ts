import {it,expect} from 'vitest';
import {randomUUID} from 'node:crypto';
import {dynamicFixture} from './support/dynamic';
import {provisionQaStaffStore,openQaStaff} from '../electron/security/staffSession';
import {upgradeQaGovernance} from '../electron/security/governanceUpgrade';
import {openOperationalContext} from '../electron/main/localOperationalContext';
import {inspectDatabase} from '../electron/database/health';
import {accepted,snapshot,independentFinance,assertCashInvariants,assertInventoryInvariants} from './support/reliability';

it('explicit QA migration stages a verified pair and fences the old context',async()=>{
 const f=dynamicFixture('Upgrade',1,'dynamic-v9'),id=randomUUID();let staff:ReturnType<typeof openQaStaff>|undefined,next:ReturnType<typeof openOperationalContext>|undefined;
 try{
  const order=accepted(f.s.orders.addProduct({tableId:f.tableId,productId:'p'})).order!;accepted(f.s.checkout.completeOrder({orderId:order.id}));
  const before=snapshot(f.db),finance=independentFinance(f.db),objects=f.db.prepare("SELECT type,name,sql FROM sqlite_master WHERE name NOT LIKE 'sqlite_%' ORDER BY type,name").all();
  await provisionQaStaffStore(f.ctx,[{id,name:'QA Owner',role:'OWNER',permissions:['staff.upgrade','tables.read'],pin:'58392617'}]);
  staff=openQaStaff(f.ctx);expect(await staff.login({staffId:id,pin:'58392617'})).toEqual({ok:true});
  const old=staff.authorization.admit('fox:tables:list',[]),points:string[]=[];
  await upgradeQaGovernance(f.ctx,staff,p=>points.push(p));
  expect(points).toEqual(['BACKED_UP','OPERATIONAL_BEFORE_COMMIT','OPERATIONAL_COMMITTED','SECURITY_BEFORE_COMMIT','SECURITY_COMMITTED','PREPARED','POINTER_COMMITTED','FINISHED']);
  expect(()=>old.assertCurrent()).toThrow();staff.close();f.close();
  next=openOperationalContext(f.directory,'0.7.2-rc.4');expect(next.profile).toBe('dynamic-v10');expect(inspectDatabase(next.database,true,'dynamic-v10')).toBe(10);
  const after=snapshot(next.database);for(const [table,rows] of Object.entries(before))expect(after[table]).toEqual(table==='schema_migrations'?[...rows as unknown[],expect.objectContaining({version:10})]:rows);
  for(const object of objects)expect(next.database.prepare('SELECT type,name,sql FROM sqlite_master WHERE name=?').get((object as {name:string}).name)).toEqual(object);
  expect(independentFinance(next.database)).toEqual(finance);assertCashInvariants(next.database);assertInventoryInvariants(next.database);
  staff=openQaStaff(next);expect(staff.list()).toEqual([{id,name:'QA Owner'}]);
 }finally{staff?.close();next?.close();f.cleanup();}
},20000);
