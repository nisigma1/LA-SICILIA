import {bodyOverlaps} from './floorGeometry';
import type {LayoutSnapshot,LayoutTable,LayoutGeometry,LayoutCommand} from '../domain/layout';
import {hospitalityGeometryFitsV1,hospitalityLabelKeyV1} from '../domain/hospitality';
export type FloorDraft=Pick<LayoutSnapshot,'areas'|'tables'>;
export const equal=(a:unknown,b:unknown)=>JSON.stringify(a)===JSON.stringify(b);
export const normalizeRotation=(value:number)=>((value%360)+360)%360;
export function defaultGeometry(index:number):LayoutGeometry {return {x:100+(index%8)*130,y:100+Math.floor(index/8)*130,width:76,height:76,rotation:0,shape:'ROUND',sortOrder:index};}
export function draftFrom(snapshot:LayoutSnapshot):FloorDraft{return {areas:structuredClone(snapshot.areas),tables:snapshot.tables.map((t,i)=>({...structuredClone(t),geometry:t.geometry??defaultGeometry(i)}))};}
export interface History {past:FloorDraft[];present:FloorDraft;future:FloorDraft[]}
export function changeHistory(h:History,next:FloorDraft):History {return equal(h.present,next)?h:{past:[...h.past.slice(-79),h.present],present:next,future:[]};}
export function undoHistory(h:History):History {const last=h.past.at(-1);return last?{past:h.past.slice(0,-1),present:last,future:[h.present,...h.future]}:h;}
export function redoHistory(h:History):History {const first=h.future[0];return first?{past:[...h.past.slice(-79),h.present],present:first,future:h.future.slice(1)}:h;}
export function patchTable(draft:FloorDraft,id:string,patch:Partial<LayoutTable>):FloorDraft{return {...draft,tables:draft.tables.map(t=>t.id===id?{...t,...patch,id:t.id}:t)};}
export function validateDraft(d:FloorDraft):string[] {
 const errors:string[]=[],labels=new Set<string>(),names=new Set<string>();
 for(const a of d.areas.filter(a=>a.lifecycle!=='ARCHIVED')){const key=hospitalityLabelKeyV1(a.name);if(!key||names.has(key))errors.push('Shkruaj emra të vlefshëm dhe të veçantë për zonat.');if(key)names.add(key);if((a.canvasWidth===null)!==(a.canvasHeight===null)||[a.canvasWidth,a.canvasHeight].some(n=>n!==null&&(!Number.isFinite(n)||n<1||n>100000)))errors.push('Vendos të dy përmasat e zonës, nga 1 deri në 100000.');}
 for(const t of d.tables.filter(t=>t.lifecycle!=='ARCHIVED')){
  const key=hospitalityLabelKeyV1(t.displayLabel);if(!key||labels.has(key))errors.push('Emrat e tavolinave duhet të jenë të vlefshëm dhe të veçantë.');if(key)labels.add(key);
  const a=d.areas.find(a=>a.id===t.areaId),g=t.geometry;
  if(!a||t.lifecycle==='ACTIVE'&&a.lifecycle!=='ACTIVE')errors.push('Zgjidh një zonë aktive.');
  if(t.capacity!==null&&(!Number.isSafeInteger(t.capacity)||t.capacity<0||t.capacity>1000))errors.push('Vendos numër të vlefshëm ulësesh.');
  if(!g||![g.x,g.y,g.width,g.height,g.rotation].every(Number.isFinite)||g.x<0||g.y<0||g.width<24||g.height<24||g.width>10000||g.height>10000||g.rotation<0||g.rotation>=360||(g.shape!=='RECT'&&g.width!==g.height)||a&&!hospitalityGeometryFitsV1(g.x,g.y,g.width,g.height,g.rotation,g.shape,a.canvasWidth,a.canvasHeight))errors.push('Tavolina duhet të ketë përmasa të vlefshme brenda zonës.');
 }
 return [...new Set(errors)];
}
export function overlapping(d:FloorDraft):boolean {const active=d.tables.filter(t=>t.lifecycle==='ACTIVE');return active.some((t,i)=>active.slice(i+1).some(other=>t.areaId===other.areaId&&t.geometry&&other.geometry&&bodyOverlaps(t.geometry,other.geometry)));}
// Generate existing backend commands; row revisions advance once per actual command.
export function layoutCommands(base:LayoutSnapshot,d:FloorDraft):LayoutCommand[]{
 const commands:LayoutCommand[]=[],late:LayoutCommand[]=[];
 for(const a of d.areas){const old=base.areas.find(x=>x.id===a.id);if(!old){commands.push({operation:'area.create',input:{id:a.id,name:a.name,sortOrder:a.sortOrder,canvasWidth:a.canvasWidth,canvasHeight:a.canvasHeight}});if(a.lifecycle!=='ACTIVE')late.push({operation:'area.update',input:{id:a.id,expectedRevision:1,lifecycle:a.lifecycle}});}
  else {const patch:Record<string,unknown>={};for(const k of ['name','sortOrder'] as const)if(!equal(a[k],old[k]))patch[k]=a[k];let rev=old.revision;
   const sizeChanged=a.canvasWidth!==old.canvasWidth||a.canvasHeight!==old.canvasHeight;
   // Expand first, shrink after geometry moves, within one atomic publication.
   const interimWidth=a.canvasWidth===null?null:old.canvasWidth===null?null:Math.max(a.canvasWidth,old.canvasWidth),interimHeight=a.canvasHeight===null?null:old.canvasHeight===null?null:Math.max(a.canvasHeight,old.canvasHeight);
   if(sizeChanged&&(interimWidth!==old.canvasWidth||interimHeight!==old.canvasHeight)){patch.canvasWidth=interimWidth;patch.canvasHeight=interimHeight;}
   if(a.lifecycle==='ACTIVE'&&old.lifecycle!=='ACTIVE')patch.lifecycle='ACTIVE';
   if(Object.keys(patch).length){commands.push({operation:'area.update',input:{id:a.id,expectedRevision:rev,...patch}});rev++;}
   if(sizeChanged&&(a.canvasWidth!==interimWidth||a.canvasHeight!==interimHeight))late.push({operation:'area.update',input:{id:a.id,expectedRevision:rev++,canvasWidth:a.canvasWidth,canvasHeight:a.canvasHeight}});
   if(a.lifecycle!==old.lifecycle&&a.lifecycle!=='ACTIVE')late.push({operation:'area.update',input:{id:a.id,expectedRevision:rev,lifecycle:a.lifecycle}});}}
 for(const t of d.tables){const old=base.tables.find(x=>x.id===t.id);if(!old){if(t.lifecycle==='ARCHIVED')continue;commands.push({operation:'position.create',input:{id:t.id,areaId:t.areaId,displayLabel:t.displayLabel,capacity:t.capacity,sortOrder:t.sortOrder}});}
  let rev=old?.revision??1;
  if(old?.lifecycle==='ARCHIVED'){if(t.lifecycle==='ARCHIVED')continue;commands.push({operation:'position.restore',input:{id:t.id,expectedRevision:rev++}});}
  // Existing SQL checks each intermediate move. A valid 1x1 bridge fits both
  // areas (minimum canvas=1), and is never visible outside the outer transaction.
  const bridge=!!old?.geometry&&old.areaId!==t.areaId&&t.lifecycle!=='ARCHIVED';
  if(bridge)commands.push({operation:'geometry.update',input:{id:t.id,expectedRevision:rev++,x:.5,y:.5,width:1,height:1,rotation:0,shape:'ROUND'}});
  const patch:Record<string,unknown>={};if(old)for(const k of ['areaId','displayLabel','capacity','sortOrder'] as const)if(!equal(t[k],old[k]))patch[k]=t[k];
  if(old&&t.lifecycle!==old.lifecycle&&old.lifecycle!=='ARCHIVED'||!old&&t.lifecycle!=='ACTIVE')patch.lifecycle=t.lifecycle;
  if(Object.keys(patch).length)commands.push({operation:'position.update',input:{id:t.id,expectedRevision:rev++,...patch}});
  if(t.lifecycle!=='ARCHIVED'&&t.geometry&&(bridge||!equal(t.geometry,old?.geometry)))commands.push({operation:'geometry.update',input:{id:t.id,expectedRevision:rev++,...t.geometry}});
 }
 return [...commands,...late];
}
export function chairs(g:LayoutGeometry,capacity:number|null):{x:number;y:number;rotation:number}[]{
 const count=Math.min(30,Math.max(0,capacity??0));return Array.from({length:count},(_,i)=>{const a=i*2*Math.PI/count;return {x:Math.sin(a)*(g.width/2+13),y:-Math.cos(a)*(g.height/2+13),rotation:i*360/count};});
}
export interface Viewport {x:number;y:number;width:number;height:number}
export function zoomView(v:Viewport,factor:number,fullWidth:number,fullHeight:number):Viewport {const width=Math.min(fullWidth*2,Math.max(fullWidth/2,v.width/factor)),height=width*fullHeight/fullWidth;return {x:v.x+(v.width-width)/2,y:v.y+(v.height-height)/2,width,height};}
