import fs from 'node:fs';import path from 'node:path';import os from 'node:os';import {randomUUID} from 'node:crypto';
import {initializeSyntheticLocation,openOperationalContext} from '../../electron/main/localOperationalContext';
import {createFloorConfiguration} from '../../electron/database/floorConfiguration';
import {openQaStaff,provisionQaStaffStore} from '../../electron/security/staffSession';import {upgradeQaGovernance} from '../../electron/security/governanceUpgrade';
import {PERMISSIONS,STAFF_PERMISSIONS} from '../../electron/main/permissions';import {services,accepted} from './reliability';
/** Fresh synthetic location only; no pilot/QA database is copied or converted commercially. */
export async function licensingFixture(input?:{businessId:string;locationId:string;deviceId:string},pin='58392617'){
 const directory=fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(),'fox-qa-u5c-'))),binding={businessId:input?.businessId??randomUUID(),locationId:input?.locationId??randomUUID(),deviceId:input?.deviceId??randomUUID(),databaseId:randomUUID(),databaseEpoch:1};
 initializeSyntheticLocation(directory,binding,undefined,'dynamic-v9');let context=openOperationalContext(directory,'0.7.2-rc.4');const owner=randomUUID(),area=randomUUID(),table=randomUUID();
 try{
  const floor=createFloorConfiguration(context);floor.apply('area.create',{requestId:randomUUID(),id:area,name:'Brenda',canvasWidth:800,canvasHeight:600});floor.apply('position.create',{requestId:randomUUID(),id:table,areaId:area,displayLabel:'B1',capacity:4});floor.apply('geometry.update',{requestId:randomUUID(),id:table,expectedRevision:1,x:150,y:150,width:70,height:70,rotation:0,shape:'ROUND'});
  context.database.exec("INSERT INTO settings VALUES ('business_name','Synthetic Device QA');INSERT INTO categories VALUES ('KAFE','Kafe',0);INSERT INTO products(id,name,category_id,selling_price_cents,purchase_cost_cents,track_inventory,active,created_at,updated_at) VALUES ('p','Kafe prove','KAFE',100,50,1,1,'now','now');INSERT INTO inventory_balances VALUES ('p',0,'now');");
  accepted(services(context.database).configuration.addSupply({requestId:randomUUID(),productId:'p',quantity:200}));
  await provisionQaStaffStore(context,[{id:owner,name:'Pronari QA',role:'OWNER',permissions:[...PERMISSIONS,...STAFF_PERMISSIONS],pin}]);const staff=openQaStaff(context);
  try{if(!(await staff.login({staffId:owner,pin})).ok)throw Error('QA owner login');await upgradeQaGovernance(context,staff);}finally{staff.close();}
  context.close();context=openOperationalContext(directory,'0.7.2-rc.4');fs.writeFileSync(path.join(directory,'.fox-qa.json'),JSON.stringify({version:1,directory}));fs.writeFileSync(path.join(directory,'governance-qa-ids.json'),JSON.stringify({owner,table}));
  const cleanup=()=>{context.close();const resolved=fs.realpathSync.native(directory);if(path.dirname(resolved)!==fs.realpathSync.native(os.tmpdir())||!path.basename(resolved).startsWith('fox-qa-u5c-'))throw Error('QA cleanup boundary');fs.rmSync(resolved,{recursive:true,force:true});};
  return{f:{directory},directory,context,owner,table,binding,cleanup};
 }catch(error){context.close();throw error;}
}
