import fs from 'node:fs';import path from 'node:path';import {randomUUID} from 'node:crypto';
import {initializeSyntheticLocation,openOperationalContext} from '../../electron/main/localOperationalContext';
import {createFloorConfiguration} from '../../electron/database/floorConfiguration';
import {createConfigurationService} from '../../electron/database/configuration';
import {createRepositories} from '../../electron/database/repositories';
import {provisionQaStaffStore} from '../../electron/security/staffSession';
import {PERMISSIONS} from '../../electron/main/permissions';
async function run(){const root=process.argv[2]!;
 initializeSyntheticLocation(root,{businessId:randomUUID(),locationId:randomUUID(),databaseId:randomUUID(),deviceId:randomUUID(),databaseEpoch:1},undefined,'dynamic-v9');
 const ctx=openOperationalContext(root,'0.7.2-rc.4');try{
  const area=randomUUID(),table=randomUUID(),owner=randomUUID(),waiter=randomUUID(),f=createFloorConfiguration(ctx);
  f.apply('area.create',{requestId:randomUUID(),id:area,name:'Brenda',canvasWidth:800,canvasHeight:600});
  f.apply('position.create',{requestId:randomUUID(),id:table,areaId:area,displayLabel:'B1',capacity:4});
  f.apply('geometry.update',{requestId:randomUUID(),id:table,expectedRevision:1,x:150,y:150,width:70,height:70,rotation:0,shape:'ROUND'});
  ctx.database.exec("INSERT INTO settings VALUES ('business_name','Synthetic Staff QA'); INSERT INTO categories VALUES ('KAFE','Kafe',0); INSERT INTO products(id,name,category_id,selling_price_cents,purchase_cost_cents,track_inventory,active,created_at,updated_at) VALUES ('qa-coffee','Kafe prove','KAFE',100,50,1,1,'now','now');INSERT INTO inventory_balances VALUES ('qa-coffee',0,'now');");
  const supply=createConfigurationService(ctx.database,createRepositories(ctx.database)).addSupply({requestId:randomUUID(),productId:'qa-coffee',quantity:200});if(!supply.ok)throw Error('Fixture supply');
  await provisionQaStaffStore(ctx,[{id:owner,name:'Pronari QA',role:'OWNER',permissions:PERMISSIONS,pin:process.env.FOX_QA_OWNER_SECRET!},{id:waiter,name:'Kamarieri QA',role:'WAITER',permissions:['tables.read','orders.read','orders.write','checkout.cash','catalog.read','settings.read','reservations.manage','receipt.copy','receipt.state'],pin:process.env.FOX_QA_WAITER_SECRET!}]);
  fs.writeFileSync(path.join(root,'staff-qa-ids.json'),JSON.stringify({owner,waiter,table}));fs.writeFileSync(path.join(root,'.fox-qa.json'),JSON.stringify({version:1,directory:fs.realpathSync.native(root)}));
 }finally{ctx.close();}}
void run().catch(()=>{console.error('Synthetic staff fixture failed');process.exitCode=1;});
