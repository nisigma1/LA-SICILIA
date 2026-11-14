import fs from 'node:fs';import os from 'node:os';import path from 'node:path';import {randomUUID} from 'node:crypto';
import {initializeSyntheticLocation,openOperationalContext} from '../../electron/main/localOperationalContext';
import {createFloorConfiguration} from '../../electron/database/floorConfiguration';
import {services,accepted} from './reliability';
/** Synthetic only; no production paths or real café inputs. */
export function dynamicFixture(name='A',count=1,profile:'dynamic-v8'|'dynamic-v9'='dynamic-v8'){
 const directory=fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(),'fox-u3b-fixture-')));
 initializeSyntheticLocation(directory,{businessId:randomUUID(),locationId:randomUUID(),databaseId:randomUUID(),deviceId:randomUUID(),databaseEpoch:1},undefined,profile);
 let ctx=openOperationalContext(directory,'0.7.2-rc.4');const db=ctx.database,f=createFloorConfiguration(ctx),s=services(db),areaId=randomUUID(),tables:string[]=[];
 db.prepare("INSERT INTO settings VALUES ('business_name',?)").run('Synthetic Café '+name);
 f.apply('area.create',{requestId:randomUUID(),id:areaId,name:'Area '+name});
 for(let i=1;i<=count;i++){const id=randomUUID();tables.push(id);f.apply('position.create',{requestId:randomUUID(),id,areaId,displayLabel:'T'+i,capacity:4});}
 db.prepare("INSERT INTO categories VALUES ('PIJE',?,0)").run('Synthetic '+name);
 db.prepare("INSERT INTO products(id,name,category_id,selling_price_cents,purchase_cost_cents,track_inventory,active,created_at,updated_at) VALUES ('p',?,'PIJE',100,50,1,1,'now','now')").run('Drink '+name);
 db.exec("INSERT INTO inventory_balances VALUES ('p',0,'now')");accepted(s.configuration.addSupply({requestId:randomUUID(),productId:'p',quantity:1000}));
 return {directory,ctx,db,f,s,areaId,tables,tableId:tables[0]!,reopen(){ctx.close();ctx=openOperationalContext(directory,'0.7.2-rc.4');return ctx;},close(){ctx.close();},cleanup(){ctx.close();if(path.dirname(directory)!==fs.realpathSync.native(os.tmpdir())||!path.basename(directory).startsWith('fox-u3b-fixture-'))throw Error('Unsafe cleanup');fs.rmSync(directory,{recursive:true,force:true});}};
}
