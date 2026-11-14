import {randomUUID} from 'node:crypto';import path from 'node:path';
import {dynamicFixture} from './dynamic';
import {openQaStaff,provisionQaStaffStore} from '../../electron/security/staffSession';
import {upgradeQaGovernance} from '../../electron/security/governanceUpgrade';
import {openOperationalContext} from '../../electron/main/localOperationalContext';
import {PERMISSIONS,STAFF_PERMISSIONS} from '../../electron/main/permissions';
import {services} from './reliability';
export const ownerPin='58392617',waiterPin='78423916';
export async function governanceFixture(){
 const f=dynamicFixture('Governance',1,'dynamic-v9'),owner=randomUUID(),waiter=randomUUID();
 let context=f.ctx,clock=Date.now()+60000,mono=0;const options={wall:()=>clock,monotonic:()=>mono};
 const tick=(n=2000)=>{clock+=n;mono+=n;};
 const opened:ReturnType<typeof openQaStaff>[]=[];
 try{
  await provisionQaStaffStore(context,[{id:owner,name:'QA Owner',role:'OWNER',permissions:[...PERMISSIONS,...STAFF_PERMISSIONS],pin:ownerPin},{id:waiter,name:'QA Waiter',role:'WAITER',permissions:['tables.read','orders.read','orders.write','checkout.cash','catalog.read'],pin:waiterPin}]);
  const initial=openQaStaff(context,options);opened.push(initial);await initial.login({staffId:owner,pin:ownerPin});
  await upgradeQaGovernance(context,initial);initial.close();context.close();context=openOperationalContext(f.directory,'0.7.2-rc.4');
  const staff=openQaStaff(context,options);opened.push(staff);tick();const result=await staff.login({staffId:owner,pin:ownerPin});if(!result.ok)throw Error('QA owner login failed');
  return {f,owner,waiter,staff,options,tick,get context(){return context;},get services(){return services(context.database);},
   file:path.join(f.directory,'governance-v2','fox-staff-security.sqlite'),
   openStaff(){const s=openQaStaff(context,options);opened.push(s);return s;},
   reopen(){opened.forEach(s=>s.close());context.close();context=openOperationalContext(f.directory,'0.7.2-rc.4');const s=openQaStaff(context,options);opened.push(s);return s;},
   cleanup(){opened.forEach(s=>s.close());context.close();f.cleanup();}
  };
 }catch(error){opened.forEach(s=>s.close());context.close();f.cleanup();throw error;}
}
