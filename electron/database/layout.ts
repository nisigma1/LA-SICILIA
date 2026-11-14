import {createHash,randomUUID} from 'node:crypto';
import type {LocalOperationalContext} from '../main/localOperationalContext';
import {createFloorConfiguration} from './floorConfiguration';
import {hospitalityUuidV1} from '../../src/domain/hospitality';
import type {LayoutArea,LayoutTable,LayoutRead,LayoutSnapshot,LayoutPublish,LayoutResult} from '../../src/domain/layout';

const canonical=(v:unknown):string=>JSON.stringify(v,(_k,x:unknown)=>x&&typeof x==='object'&&!Array.isArray(x)?Object.fromEntries(Object.entries(x as Record<string,unknown>).sort(([a],[b])=>a.localeCompare(b))):x);
const exact=(v:unknown,keys:string[]):v is Record<string,unknown>=>!!v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===keys.length&&keys.every(k=>Object.hasOwn(v,k));
// Permission comes from main composition, never a renderer request or DB field.
export function createLayoutService(context:LocalOperationalContext,authorizeEdit:()=>boolean=()=>false){
 const db=context.database;
 function snapshot():LayoutRead {
  return context.run(()=>db.transaction(()=>{
   if(context.kind!=='location'||context.profile==='legacy-v6')return {available:false,canEdit:false} as const;
   const areas=db.prepare('SELECT id,name,lifecycle,sort_order sortOrder,canvas_width canvasWidth,canvas_height canvasHeight,revision FROM floor_areas ORDER BY id').all() as LayoutArea[];
   const tables=(db.prepare('SELECT id,area areaId,display_label displayLabel,capacity,sort_order sortOrder,lifecycle,revision FROM cafe_tables ORDER BY id').all() as Omit<LayoutTable,'geometry'>[]).map(t=>({...t,geometry:(db.prepare('SELECT x,y,width,height,rotation,shape,sort_order sortOrder FROM floor_positions WHERE position_id=?').get(t.id)??null) as LayoutTable['geometry']}));
   const seq=db.prepare("SELECT value FROM settings WHERE key='fox_layout_revision_v1'").get() as {value:string}|undefined;
   const revision=(seq?.value??'0')+':'+createHash('sha256').update(canonical({areas,tables})).digest('hex');
   return {available:true,canEdit:authorizeEdit(),profile:context.profile,revision,areas,tables} as LayoutSnapshot;
  })());
 }
 function publish(input:unknown):LayoutResult {
  context.assertActive();
  if(context.kind!=='location'||context.profile==='legacy-v6'||!authorizeEdit())return {ok:false,code:'UNAVAILABLE',message:'Rregullimi i lokalit nuk është i disponueshëm.'};
  try{
   if(!exact(input,['requestId','expectedRevision','commands'])||!hospitalityUuidV1(input.requestId)||typeof input.expectedRevision!=='string'||!/^\d+:[a-f0-9]{64}$/.test(input.expectedRevision)||!Array.isArray(input.commands)||input.commands.length<1||input.commands.length>1000)throw Error('Invalid layout');
   const finite=(v:unknown):boolean=>typeof v==='number'?Number.isFinite(v):Array.isArray(v)?v.every(finite):v&&typeof v==='object'?Object.values(v).every(finite):true;
   if(!finite(input)||canonical(input).length>1000000)throw Error('Invalid layout');
   const request=input as unknown as LayoutPublish,serialized=canonical(request),key='fox_layout_request_v1:'+request.requestId;
   return context.run(()=>db.transaction(()=>{
    if(!authorizeEdit())throw Error('Unavailable editor');
    const old=db.prepare('SELECT value FROM settings WHERE key=?').get(key) as {value:string}|undefined;
    if(old){const saved=JSON.parse(old.value) as {request:string;data:LayoutSnapshot};if(saved.request!==serialized)throw Error('Request identity conflict');return {ok:true,data:{...saved.data,canEdit:authorizeEdit()}} as const;}
    const before=snapshot();if(!before.available||before.revision!==request.expectedRevision)return {ok:false,code:'STALE',message:'Planimetria është ndryshuar. Rifreskoje para ruajtjes.'} as const;
    const f=createFloorConfiguration(context);
    for(const command of request.commands){
     if(!exact(command,['operation','input'])||!command.input||typeof command.input!=='object'||Array.isArray(command.input)||Object.hasOwn(command.input,'requestId'))throw Error('Invalid command');
     f.apply(command.operation,{...command.input,requestId:randomUUID()});
    }
    // Published active targets require actual stored geometry, never a fake UI-only table.
    if(db.prepare("SELECT 1 FROM cafe_tables t LEFT JOIN floor_positions g ON t.id=g.position_id WHERE t.lifecycle='ACTIVE' AND g.position_id IS NULL").get())throw Error('Missing geometry');
    const sequence=Number(before.revision.split(':')[0])+1;if(!Number.isSafeInteger(sequence))throw Error('Revision overflow');
    db.prepare("INSERT INTO settings(key,value) VALUES ('fox_layout_revision_v1',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").run(String(sequence));
    const data=snapshot() as LayoutSnapshot;db.prepare('INSERT INTO settings VALUES (?,?)').run(key,JSON.stringify({request:serialized,data}));
    context.assertActive();return {ok:true,data} as const;
   }).immediate());
  }catch(error){
   const text=error instanceof Error?error.message:'';
   if(/open order|reservation|retained positions/i.test(text))return {ok:false,code:'BUSY',message:'Tavolina ka porosi ose rezervim aktiv. Ndryshimet nuk u ruajtën.'};
   if(/SQLITE_IOERR|SQLITE_FULL|SQLITE_READONLY|SQLITE_BUSY/i.test((error as {code?:string})?.code??''))return {ok:false,code:'STORAGE',message:'Ndryshimet nuk u ruajtën. Provo përsëri.'};
   return {ok:false,code:'INVALID',message:'Kontrollo emrat, zonat, përmasat dhe gjendjen e tavolinave. Ndryshimet nuk u ruajtën.'};
  }
 }
 return {snapshot,publish};
}
