import type {LocalOperationalContext} from '../main/localOperationalContext';
import {hospitalityLabelKeyV1,hospitalityUuidV1} from '../../src/domain/hospitality';
import {databaseProfile} from './positions';

const allowedOps=['area.create','area.update','position.create','position.update','position.restore','geometry.update'] as const;
type Operation=typeof allowedOps[number];
class ConfigurationConflict extends Error {}
function object(input:unknown,keys:readonly string[]):Record<string,unknown>{if(!input||typeof input!=='object'||Array.isArray(input)||Object.keys(input).some(k=>!keys.includes(k)))throw Error('Unexpected configuration fields');return input as Record<string,unknown>;}
const uuid=(v:unknown):string=>{if(!hospitalityUuidV1(v))throw Error('Invalid UUID');return v as string;};
const revision=(v:unknown):number=>{if(typeof v!=='number'||!Number.isSafeInteger(v)||v<1||v>=Number.MAX_SAFE_INTEGER)throw Error('Invalid revision');return v;};
const label=(v:unknown):string=>{if(!hospitalityLabelKeyV1(v))throw Error('Invalid label');return v as string;};
function integer(v:unknown,min:number,max:number):number{if(typeof v!=='number'||!Number.isSafeInteger(v)||v<min||v>max)throw Error('Invalid integer');return v;}
function dimension(v:unknown,min:number,max:number):number{if(typeof v!=='number'||!Number.isFinite(v)||v<min||v>max)throw Error('Invalid geometry');return v;}
const canonical=(v:unknown):string=>JSON.stringify(v,(_key,value:unknown)=>value&&typeof value==='object'&&!Array.isArray(value)?Object.fromEntries(Object.entries(value as Record<string,unknown>).sort(([a],[b])=>a.localeCompare(b))):value);

/** Internal main service only. No preload/IPC configuration-write capability.
 * Location possession is NOT an authenticated owner role; U4 must authorize UI. */
export function createFloorConfiguration(context:LocalOperationalContext){
 context.assertActive();const db=context.database,profile=databaseProfile(db);
 if(context.kind!=='location'||context.profile!==profile||profile==='legacy-v6')throw Error('Bound dynamic context required');
 const area=(id:string)=>db.prepare('SELECT * FROM floor_areas WHERE id=?').get(id) as Record<string,unknown>|undefined;
 const position=(id:string)=>db.prepare('SELECT * FROM cafe_tables WHERE id=?').get(id) as Record<string,unknown>|undefined;
 const result=(op:Operation,id:string)=>op.startsWith('area.')?area(id):op==='geometry.update'?db.prepare('SELECT * FROM floor_positions WHERE position_id=?').get(id):position(id);
 function apply(operation:Operation,input:unknown):Record<string,unknown>{
  if(!allowedOps.includes(operation))throw Error('Unknown configuration operation');
  const common=['requestId','id','expectedRevision'],fields=operation==='area.create'?['name','sortOrder','canvasWidth','canvasHeight']:operation==='area.update'?['name','sortOrder','lifecycle','canvasWidth','canvasHeight']:operation==='position.create'?['areaId','displayLabel','capacity','sortOrder']:operation==='position.update'?['areaId','displayLabel','capacity','sortOrder','lifecycle']:operation==='geometry.update'?['x','y','width','height','rotation','shape','sortOrder']:[];
  const v=object(input,[...common,...fields]);const requestId=uuid(v.requestId),id=uuid(v.id);const create=operation.endsWith('.create');
  if(Object.values(v).some(value=>typeof value==='number'&&!Number.isFinite(value)))throw Error('Non-finite configuration input');
  if(create&&v.expectedRevision!==undefined)throw Error('Create has no revision');if(!create)revision(v.expectedRevision);
  const request=canonical({operation,input:v}),key='fox_floor_request_v1:'+requestId;
  return context.run(()=>db.transaction(()=>{
   context.assertActive();const previous=db.prepare('SELECT value FROM settings WHERE key=?').get(key) as {value:string}|undefined;
   if(previous){const stored=JSON.parse(previous.value) as {request:string;result:Record<string,unknown>};if(stored.request!==request)throw new ConfigurationConflict('Request identity conflict');return stored.result;}
   if(create){
    if(operation==='area.create'){
     const name=label(v.name),order=v.sortOrder===undefined?0:integer(v.sortOrder,0,1000000),w=v.canvasWidth===undefined||v.canvasWidth===null?null:dimension(v.canvasWidth,1,100000),h=v.canvasHeight===undefined||v.canvasHeight===null?null:dimension(v.canvasHeight,1,100000);
     if((w===null)!==(h===null))throw Error('Canvas needs both dimensions');
     db.prepare('INSERT INTO floor_areas(id,name,sort_order,canvas_width,canvas_height) VALUES (?,?,?,?,?)').run(id,name,order,w,h);
    }else{
     const a=area(uuid(v.areaId));if(!a||a.lifecycle!=='ACTIVE')throw Error('Active area required');
     const capacity=v.capacity===null?null:integer(v.capacity,0,1000),order=v.sortOrder===undefined?0:integer(v.sortOrder,0,1000000),now=new Date().toISOString();
     db.prepare('INSERT INTO cafe_tables(id,code,area,sort_order,created_at,updated_at,display_label,capacity) VALUES (?,?,?,?,?,?,?,?)').run(id,id,a.id,order,now,now,label(v.displayLabel),capacity);
    }
   }else{
    const old=operation.startsWith('area.')?area(id):position(id);if(!old)throw Error('Configuration identity not found');
    if(old.revision!==v.expectedRevision)throw new ConfigurationConflict('Stale configuration revision');
    if(operation==='position.restore'){
     if((profile!=='dynamic-v8'&&profile!=='dynamic-v9'&&profile!=='dynamic-v10'&&profile!=='dynamic-v11'))throw Error('Restoration requires schema8');if(old.lifecycle!=='ARCHIVED')throw new ConfigurationConflict('Position is not archived');
     // Strict SQL allowlist: no label, area, capacity, geometry or timestamp change.
     const change=db.prepare("UPDATE cafe_tables SET lifecycle='ACTIVE',enabled=1,status='FREE',revision=revision+1 WHERE id=? AND revision=? AND lifecycle='ARCHIVED'").run(id,v.expectedRevision);if(change.changes!==1)throw new ConfigurationConflict('Restoration conflict');
    }else if(operation==='geometry.update'){
     if(old.lifecycle==='ARCHIVED')throw Error('Archived geometry');
     const x=dimension(v.x,0,100000),y=dimension(v.y,0,100000),width=dimension(v.width,1,10000),height=dimension(v.height,1,10000),rotation=dimension(v.rotation,0,359.999999999),shape=v.shape;
     if(!['ROUND','SQUARE','RECT'].includes(String(shape)))throw Error('Invalid shape');const sort=v.sortOrder===undefined?0:integer(v.sortOrder,0,1000000);
     db.prepare('INSERT INTO floor_positions(position_id,x,y,width,height,rotation,shape,sort_order,revision) VALUES (?,?,?,?,?,?,?,?,?) ON CONFLICT(position_id) DO UPDATE SET x=excluded.x,y=excluded.y,width=excluded.width,height=excluded.height,rotation=excluded.rotation,shape=excluded.shape,sort_order=excluded.sort_order,revision=excluded.revision').run(id,x,y,width,height,rotation,shape,sort,Number(old.revision)+1);
     const change=db.prepare('UPDATE cafe_tables SET revision=revision+1 WHERE id=? AND revision=?').run(id,v.expectedRevision);if(change.changes!==1)throw new ConfigurationConflict('Geometry revision conflict');
    }else{
     if(old.lifecycle==='ARCHIVED')throw Error('Archived configuration immutable');
     const patch:Record<string,unknown>={};if(v.name!==undefined)patch.name=label(v.name);if(v.displayLabel!==undefined)patch.display_label=label(v.displayLabel);
     if(v.areaId!==undefined){const a=area(uuid(v.areaId));if(!a||a.lifecycle!=='ACTIVE')throw Error('Active area required');patch.area=v.areaId;}
     if(v.capacity!==undefined)patch.capacity=v.capacity===null?null:integer(v.capacity,0,1000);
     if(v.sortOrder!==undefined)patch.sort_order=integer(v.sortOrder,0,1000000);
     if(v.lifecycle!==undefined){if(!['ACTIVE','INACTIVE','ARCHIVED'].includes(String(v.lifecycle)))throw Error('Invalid lifecycle');patch.lifecycle=v.lifecycle;if(operation==='position.update'){patch.enabled=v.lifecycle==='ACTIVE'?1:0;if(v.lifecycle!==old.lifecycle)patch.status='FREE';}}
     for(const [inputKey,column] of [['canvasWidth','canvas_width'],['canvasHeight','canvas_height']] as const)if(v[inputKey]!==undefined)patch[column]=v[inputKey]===null?null:dimension(v[inputKey],1,100000);
     if(!Object.keys(patch).length)throw Error('Empty configuration mutation');
     // Identifiers are exclusively the fixed field mapping above; values are bound.
     const table=operation==='area.update'?'floor_areas':'cafe_tables',keys=Object.keys(patch);
     const change=db.prepare(`UPDATE ${table} SET ${keys.map(k=>k+'=?').join(',')},revision=revision+1 WHERE id=? AND revision=?`).run(...Object.values(patch),id,v.expectedRevision);if(change.changes!==1)throw new ConfigurationConflict('Configuration conflict');
    }
   }
   const value=result(operation,id) as Record<string,unknown>;db.prepare('INSERT INTO settings(key,value) VALUES (?,?)').run(key,JSON.stringify({request,result:value}));context.assertActive();return value;
  }).immediate());
 }
 return {
  apply,
  listAreas:()=>context.run(()=>db.prepare('SELECT * FROM floor_areas ORDER BY sort_order,id').all()),
  listPositions:(areaId?:string)=>context.run(()=>areaId===undefined?db.prepare('SELECT * FROM cafe_tables ORDER BY sort_order,id').all():db.prepare('SELECT * FROM cafe_tables WHERE area=? ORDER BY sort_order,id').all(uuid(areaId))),
 };
}
