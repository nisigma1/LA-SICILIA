import type Database from 'better-sqlite3';
import type {LocalOperationalContext} from './localOperationalContext';

const marker='malera_application_variant_v1';
export const LA_SICILIA_CATEGORY_IDS={
  pizza:'bc7781b8-6ee9-4e51-a75c-1de9cfe60801',
  pasta:'bc7781b8-6ee9-4e51-a75c-1de9cfe60802',
  sandwiches:'bc7781b8-6ee9-4e51-a75c-1de9cfe60803',
  antipasta:'bc7781b8-6ee9-4e51-a75c-1de9cfe60804',
  beverages:'bc7781b8-6ee9-4e51-a75c-1de9cfe60805',
  alcohol:'bc7781b8-6ee9-4e51-a75c-1de9cfe60806',
} as const;
const categories=[
  [LA_SICILIA_CATEGORY_IDS.pizza,'Pizza'],
  [LA_SICILIA_CATEGORY_IDS.pasta,'Pasta'],
  [LA_SICILIA_CATEGORY_IDS.sandwiches,'Sanduiça'],
  [LA_SICILIA_CATEGORY_IDS.antipasta,'Antipasta'],
  [LA_SICILIA_CATEGORY_IDS.beverages,'Pije'],
  [LA_SICILIA_CATEGORY_IDS.alcohol,'Alkool'],
] as const;
const areaId='bc7781b8-6ee9-4e51-a75c-1de9cfe60901';
// Persisted UUIDs follow the fixed service position identity, never the sort index.
const tables=[
  ['T1',153,37,72,42,'RECT',11],['T2',350,37,72,42,'RECT',12],
  ['B1',366,127,92,45,'RECT',1],['B2',366,187,92,45,'RECT',2],
  ['B3',366,247,92,45,'RECT',3],['B4',366,308,92,45,'RECT',4],
  ['B6',365,400,92,45,'RECT',6],['B7',365,467,92,45,'RECT',7],['B8',365,535,92,45,'RECT',8],
  ['T3',73,657,72,42,'RECT',13],['T4',192,657,72,42,'RECT',14],
  ['T5',312,657,72,42,'RECT',15],['T6',434,657,72,42,'RECT',16],
] as const;
export function laSiciliaVariant(db:Database.Database):'la-sicilia'|undefined{
  const row=db.prepare('SELECT value FROM settings WHERE key=?').get(marker) as {value:string}|undefined;
  return row?.value==='la-sicilia'?'la-sicilia':undefined;
}
/** Main-owned setup. Call from verified v11 provisioning or the isolated QA fixture. */
export function seedLaSiciliaDatabase(db:Database.Database):void{
  db.transaction(()=>{
    if(laSiciliaVariant(db))return;
    const schema=db.prepare('SELECT max(version) n FROM schema_migrations').get() as {n:number};
    if(schema.n!==11||['floor_areas','cafe_tables','categories','products','orders','inventory_movements','expenses','cash_events'].some(t=>db.prepare('SELECT 1 FROM '+t+' LIMIT 1').get()))throw Error('LA_SICILIA_FRESH_SCHEMA_REQUIRED');
    const now=new Date().toISOString();
    db.prepare("INSERT INTO settings VALUES ('business_name','LA SICILIA') ON CONFLICT(key) DO UPDATE SET value=excluded.value").run();
    db.prepare('INSERT INTO floor_areas(id,name,sort_order,canvas_width,canvas_height) VALUES (?,?,0,500,750)').run(areaId,'LA SICILIA');
    const position=db.prepare('INSERT INTO cafe_tables(id,code,area,sort_order,created_at,updated_at,display_label,capacity) VALUES (?,?,?,?,?,?,?,NULL)');
    const geometry=db.prepare('INSERT INTO floor_positions(position_id,x,y,width,height,rotation,shape,sort_order,revision) VALUES (?,?,?,?,?,0,?,?,1)');
    for(const [label,x,y,width,height,shape,identity] of tables){
      const id='bc7781b8-6ee9-4e51-a75c-1de9cfe61'+String(identity).padStart(3,'0');
      position.run(id,id,areaId,identity,now,now,label);
      geometry.run(id,x,y,width,height,shape,identity);
    }
    const category=db.prepare('INSERT INTO categories(id,name,sort_order) VALUES (?,?,?)');
    categories.forEach(([id,name],order)=>category.run(id,name,order));
    db.prepare('INSERT INTO settings VALUES (?,?)').run(marker,'la-sicilia');
  }).immediate();
}
export function initializeLaSiciliaLocation(context:LocalOperationalContext):void{
  if(process.env.NODE_ENV!=='test'||context.kind!=='location'||context.profile!=='dynamic-v11')throw Error('LA_SICILIA_QA_ONLY');
  context.run(()=>seedLaSiciliaDatabase(context.database));
}
