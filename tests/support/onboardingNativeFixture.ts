import './governanceNativeFixture';
import fs from 'node:fs';import path from 'node:path';
import {openOperationalContext} from '../../electron/main/localOperationalContext';
import {openQaStaff} from '../../electron/security/staffSession';
import {upgradeQaCatalog} from '../../electron/database/catalogUpgrade';
import {CATEGORIES} from '../../src/domain/definitions';
const root=process.argv[2]!,ids=JSON.parse(fs.readFileSync(path.join(root,'governance-qa-ids.json'),'utf8')) as {owner:string;table:string};
const context=openOperationalContext(root,'0.7.2-rc.4'),staff=openQaStaff(context);
try{
 for(const c of CATEGORIES)context.database.prepare('INSERT INTO categories(id,name,sort_order) VALUES(?,?,?) ON CONFLICT(id) DO NOTHING').run(c.id,c.name,c.sortOrder);
 let loggedIn=false;for(let i=0;i<4;i++){const result=await staff.login({staffId:ids.owner,pin:process.env.FOX_QA_OWNER_SECRET!});if(result.ok){loggedIn=true;break;}if(result.code!=='DELAY')throw Error('ONB fixture authorization');await new Promise(r=>setTimeout(r,(result.retryAfterMs??1000)+1));}
 if(!loggedIn)throw Error('ONB fixture login');await upgradeQaCatalog(context,staff);
}finally{staff.close();context.close();}
const ready=openOperationalContext(root,'0.7.2-rc.4');try{
 ready.database.prepare("UPDATE settings SET value='' WHERE key='business_name'").run();
 ready.database.prepare("UPDATE products SET active=0,selling_price_cents=NULL,purchase_cost_cents=NULL,track_inventory=NULL WHERE id='p'").run();
 ready.database.prepare("UPDATE inventory_balances SET quantity=NULL WHERE product_id='p'").run();
 fs.writeFileSync(path.join(root,'onboarding-fixture.json'),JSON.stringify({owner:ids.owner,table:ids.table,schema:11,profile:'dynamic-v11'}));
}finally{ready.close();}
