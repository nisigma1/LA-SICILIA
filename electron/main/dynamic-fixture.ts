// Isolated CLI fixture only, never imported by production main/preload.
import fs from 'node:fs';import path from 'node:path';import {randomUUID} from 'node:crypto';
import {assertTestDatabasePath} from '../database/safety';
import {initializeSyntheticLocation,openOperationalContext} from './localOperationalContext';
import {createFloorConfiguration} from '../database/floorConfiguration';
import {createRepositories} from '../database/repositories';import {createConfigurationService} from '../database/configuration';
const directory=process.argv[2]!;if(process.env.NODE_ENV!=='test')throw Error('QA fixture unavailable');assertTestDatabasePath(path.join(directory,'fox.sqlite'));
if(fs.readdirSync(directory).length)throw Error('QA directory not empty');
initializeSyntheticLocation(directory,{businessId:randomUUID(),locationId:randomUUID(),databaseId:randomUUID(),deviceId:randomUUID(),databaseEpoch:1},undefined,'dynamic-v8');
const c=openOperationalContext(directory,'0.7.2-rc.4');
try{
 const db=c.database,f=createFloorConfiguration(c),area=randomUUID(),first=randomUUID(),second=randomUUID();
 f.apply('area.create',{requestId:randomUUID(),id:area,name:'Brenda'});
 for(const [id,displayLabel] of [[first,'T1'],[second,'VIP 1']])f.apply('position.create',{requestId:randomUUID(),id,areaId:area,displayLabel,capacity:4});
 db.prepare("INSERT INTO settings VALUES ('business_name','Synthetic FOX U3-B QA')").run();
 db.exec("INSERT INTO categories VALUES ('KAFE','Kafe',0); INSERT INTO products(id,name,category_id,selling_price_cents,purchase_cost_cents,track_inventory,active,created_at,updated_at) VALUES ('qa-coffee','Kafe prove','KAFE',100,50,1,1,'now','now'); INSERT INTO inventory_balances VALUES ('qa-coffee',0,'now');");
 const configured=createConfigurationService(db,createRepositories(db)).addSupply({requestId:randomUUID(),productId:'qa-coffee',quantity:10});if(!configured.ok)throw Error(configured.message);
 fs.writeFileSync(path.join(directory,'dynamic-fixture.json'),JSON.stringify({first,second}));
 fs.writeFileSync(path.join(directory,'.fox-qa.json'),JSON.stringify({version:1,directory:fs.realpathSync.native(directory)}));
}finally{c.close();}
