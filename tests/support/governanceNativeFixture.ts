import fs from 'node:fs';import path from 'node:path';import {randomUUID} from 'node:crypto';
import {initializeSyntheticLocation,openOperationalContext} from '../../electron/main/localOperationalContext';
import {createFloorConfiguration} from '../../electron/database/floorConfiguration';
import {services,accepted} from './reliability';
import {openQaStaff,provisionQaStaffStore} from '../../electron/security/staffSession';
import {upgradeQaGovernance} from '../../electron/security/governanceUpgrade';
import {PERMISSIONS,STAFF_PERMISSIONS} from '../../electron/main/permissions';
import {createBackup} from '../../electron/database/backups';
const root=process.argv[2]!;
initializeSyntheticLocation(root,{businessId:randomUUID(),locationId:randomUUID(),databaseId:randomUUID(),deviceId:randomUUID(),databaseEpoch:1},undefined,'dynamic-v9');
let context=openOperationalContext(root,'0.7.2-rc.4');
const owner=randomUUID(),area=randomUUID(),table=randomUUID(),f=createFloorConfiguration(context);
try{
 f.apply('area.create',{requestId:randomUUID(),id:area,name:'Brenda',canvasWidth:800,canvasHeight:600});
 f.apply('position.create',{requestId:randomUUID(),id:table,areaId:area,displayLabel:'B1',capacity:4});
 f.apply('geometry.update',{requestId:randomUUID(),id:table,expectedRevision:1,x:150,y:150,width:70,height:70,rotation:0,shape:'ROUND'});
 context.database.exec("INSERT INTO settings VALUES ('business_name','Synthetic Governance QA');INSERT INTO categories VALUES ('KAFE','Kafe',0);INSERT INTO products(id,name,category_id,selling_price_cents,purchase_cost_cents,track_inventory,active,created_at,updated_at) VALUES ('p','Kafe prove','KAFE',100,50,1,1,'now','now');INSERT INTO inventory_balances VALUES ('p',0,'now');");
 accepted(services(context.database).configuration.addSupply({requestId:randomUUID(),productId:'p',quantity:200}));
 await provisionQaStaffStore(context,[{id:owner,name:'Pronari QA',role:'OWNER',permissions:[...PERMISSIONS,...STAFF_PERMISSIONS],pin:process.env.FOX_QA_OWNER_SECRET!}]);
 const staff=openQaStaff(context);try{if(!(await staff.login({staffId:owner,pin:process.env.FOX_QA_OWNER_SECRET!})).ok)throw Error('QA login');await upgradeQaGovernance(context,staff);}finally{staff.close();}
 context.close();context=openOperationalContext(root,'0.7.2-rc.4');await createBackup(context.database,path.join(root,'initial-schema10.sqlite'),'0.7.2-rc.4');
 fs.writeFileSync(path.join(root,'governance-qa-ids.json'),JSON.stringify({owner,table}));
 fs.writeFileSync(path.join(root,'.fox-qa.json'),JSON.stringify({version:1,directory:fs.realpathSync.native(root)}));
}finally{context.close();}
