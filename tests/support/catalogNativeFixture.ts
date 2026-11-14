import './governanceNativeFixture';
import fs from 'node:fs';import path from 'node:path';
import {openOperationalContext} from '../../electron/main/localOperationalContext';
import {openQaStaff} from '../../electron/security/staffSession';
import {upgradeQaCatalog} from '../../electron/database/catalogUpgrade';
import {services,accepted} from './reliability';
import {CATEGORIES} from '../../src/domain/definitions';
const root=process.argv[2]!,ids=JSON.parse(fs.readFileSync(path.join(root,'governance-qa-ids.json'),'utf8')) as {owner:string;table:string};
const context=openOperationalContext(root,'0.7.2-rc.4'),staff=openQaStaff(context);
try{
 for(const c of CATEGORIES)context.database.prepare('INSERT INTO categories(id,name,sort_order) VALUES(?,?,?) ON CONFLICT(id) DO NOTHING').run(c.id,c.name,c.sortOrder);
 const s=services(context.database),order=accepted(s.orders.addProduct({tableId:ids.table,productId:'p'})).order!;if(!s.checkout.completeOrder({orderId:order.id}).ok)throw Error('CAT02 legacy fixture sale');
 const history=context.database.prepare('SELECT payload_json,payload_hash FROM receipt_documents').all();fs.writeFileSync(path.join(root,'cat02-source-history.json'),JSON.stringify(history));
 let loggedIn=false;for(let i=0;i<4;i++){const result=await staff.login({staffId:ids.owner,pin:process.env.FOX_QA_OWNER_SECRET!});if(result.ok){loggedIn=true;break;}if(result.code!=='DELAY')throw Error('CAT02 fixture authorization');await new Promise(r=>setTimeout(r,(result.retryAfterMs??1000)+1));}
 if(!loggedIn)throw Error('CAT02 fixture login');await upgradeQaCatalog(context,staff);
}finally{staff.close();context.close();}
