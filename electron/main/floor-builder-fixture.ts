// Synthetic-only setup, compiled separately by the verifier, never production onboarding.
import fs from 'node:fs';import path from 'node:path';import {randomUUID} from 'node:crypto';
import {initializeSyntheticLocation,openOperationalContext} from './localOperationalContext';
import {assertTestDatabasePath} from '../database/safety';
import {createConfigurationService} from '../database/configuration';import {createRepositories} from '../database/repositories';
const root=process.argv[2]!;assertTestDatabasePath(path.join(root,'fox.sqlite'));if(process.env.NODE_ENV!=='test')throw Error('QA only');
initializeSyntheticLocation(root,{businessId:randomUUID(),locationId:randomUUID(),databaseId:randomUUID(),deviceId:randomUUID(),databaseEpoch:1},undefined,'dynamic-v8');
const c=openOperationalContext(root,'0.7.2-rc.4');try{
 c.database.exec("INSERT INTO settings VALUES ('business_name','Synthetic Floor Builder QA'); INSERT INTO categories VALUES ('KAFE','Kafe',0); INSERT INTO products(id,name,category_id,selling_price_cents,purchase_cost_cents,track_inventory,active,created_at,updated_at) VALUES ('qa-coffee','Kafe prove','KAFE',100,50,1,1,'now','now');INSERT INTO inventory_balances VALUES ('qa-coffee',0,'now');");
 const supply=createConfigurationService(c.database,createRepositories(c.database)).addSupply({requestId:randomUUID(),productId:'qa-coffee',quantity:200});if(!supply.ok)throw Error(supply.message);
 fs.writeFileSync(path.join(root,'.fox-qa.json'),JSON.stringify({version:1,directory:fs.realpathSync.native(root)}));
}finally{c.close();}
