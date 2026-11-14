import type Database from 'better-sqlite3';
import type {OnboardingStatus} from '../../src/domain/onboarding';
import {hospitalityUuidV1} from '../../src/domain/hospitality';
import {databaseProfile} from './positions';
const completionKey='fox_onboarding_completion_v1';
export function createOnboardingService(db:Database.Database){
 const allowed=()=>{if(process.env.NODE_ENV!=='test'||databaseProfile(db)!=='dynamic-v11')throw Error('FOX_ONBOARDING_QA_ONLY');};
 const status=():OnboardingStatus=>{
  allowed();
  const business=(db.prepare("SELECT value FROM settings WHERE key='business_name'").get() as {value:string}|undefined)?.value.trim()??'';
  const areas=(db.prepare("SELECT count(*) n FROM floor_areas WHERE lifecycle='ACTIVE'").get() as {n:number}).n;
  const tables=(db.prepare("SELECT count(*) n FROM cafe_tables WHERE lifecycle='ACTIVE' AND enabled=1").get() as {n:number}).n;
  const categories=(db.prepare('SELECT count(*) n FROM categories WHERE active=1').get() as {n:number}).n;
  const products=(db.prepare('SELECT count(*) n FROM products p LEFT JOIN inventory_balances b ON b.product_id=p.id JOIN categories c ON c.id=p.category_id WHERE p.active=1 AND p.selling_price_cents IS NOT NULL AND p.track_inventory IS NOT NULL AND (p.track_inventory=0 OR b.quantity IS NOT NULL) AND c.active=1').get() as {n:number}).n;
  const items:OnboardingStatus['items']=[
   {key:'identity',label:'Restoranti',complete:Boolean(business),detail:business||'Shkruaj emrin e biznesit.'},
   {key:'floor',label:'Lokali dhe tavolinat',complete:areas>0&&tables>0,detail:`${areas} zona · ${tables} tavolina aktive`},
   {key:'categories',label:'Kategoritë',complete:categories>0,detail:`${categories} kategori aktive`},
   {key:'products',label:'Produktet dhe çmimet',complete:products>0,detail:`${products} produkte gati për shitje`},
   {key:'staff',label:'Pronari dhe ekipi',complete:true,detail:'Pronari është verifikuar në këtë sesion.'},
  ];
  const ready=items.every(item=>item.complete),completed=Boolean(db.prepare('SELECT 1 FROM settings WHERE key=?').get(completionKey));
  return {completed,ready,qaOnly:true,items};
 };
 return {status,complete(input:unknown){
  allowed();if(!input||typeof input!=='object'||Array.isArray(input)||Object.keys(input).join(',')!=='requestId'||!hospitalityUuidV1((input as {requestId:unknown}).requestId))throw Error('FOX_ONBOARDING_INPUT');
  const current=status();if(current.completed)return {ok:true,data:current} as const;
  if(!current.ready)return {ok:false,message:'Plotëso hapat e papërfunduar para se të fillosh punën.'} as const;
  db.prepare('INSERT INTO settings(key,value) VALUES(?,?)').run(completionKey,JSON.stringify({requestId:(input as {requestId:string}).requestId,completedAt:new Date().toISOString()}));
  return {ok:true,data:status()} as const;
 }};
}
