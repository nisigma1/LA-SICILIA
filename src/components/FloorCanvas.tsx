import {memo,useEffect,useRef,useState} from 'react';
import type {LayoutArea,LayoutTable,LayoutGeometry} from '../domain/layout';
import type {TableSummary} from '../domain/types';
import {TABLE_STATUS_LABELS} from '../domain/definitions';
import {chairs,defaultGeometry,normalizeRotation,zoomView,type Viewport} from '../presentation/layoutDraft';
import {containsPoint,fitFloorViewport,limitPan} from '../presentation/floorGeometry';
import {FloorDialog} from './FloorDialog';
import {Button} from './ui';
interface Props {area:LayoutArea;tables:LayoutTable[];statuses?:TableSummary[];selected?:string;editing?:boolean;snap?:boolean;disabled?:boolean;onSelect(id:string):void;onGeometry?(id:string,g:LayoutGeometry):void}
const Furniture=memo(function Furniture({table,geometry,selected,editing,status,onPointerDown,onSelect,disabled}:{table:LayoutTable;geometry:LayoutGeometry;selected:boolean;editing:boolean;status?:TableSummary;disabled?:boolean;onPointerDown(event:React.PointerEvent<SVGGElement>,kind:'move'|'resize'|'rotate'):void;onSelect():void}){
 const g=geometry,radius=g.shape==='ROUND'?g.width/2:g.shape==='SQUARE'?6:5;
 return <g transform={`translate(${g.x} ${g.y}) rotate(${g.rotation})`} className={`floor-furniture${selected?' is-selected':''}`}>
  <g className="floor-chairs" aria-hidden="true" pointerEvents="none">{chairs(g,table.capacity).map((c,i)=><rect key={i} x={c.x-7} y={c.y-4} width="14" height="8" rx="2" transform={`rotate(${c.rotation} ${c.x} ${c.y})`}/>)}</g>
  <g role="button" tabIndex={disabled?-1:0} aria-label={`${table.displayLabel}, ${status?TABLE_STATUS_LABELS[status.status]:`${table.capacity??'—'} ulëse`}`} aria-pressed={selected} aria-disabled={disabled} data-position-id={table.id} data-table-code={status?.code??table.id} data-status={status?.status??'FREE'} onClick={()=>{if(!disabled)onSelect();}} onKeyDown={e=>{if(['Enter',' '].includes(e.key)){e.preventDefault();if(!disabled)onSelect();}}} onPointerDown={e=>{if(!disabled&&editing)onPointerDown(e,'move');}}>
   <rect className="floor-table" x={-g.width/2} y={-g.height/2} width={g.width} height={g.height} rx={radius}/>
   <g transform={`rotate(${-g.rotation})`} pointerEvents="none"><text className="floor-label" textAnchor="middle" dy={status&&status.status!=='FREE'?'-3':'5'}>{table.displayLabel.length>18?table.displayLabel.slice(0,16)+'…':table.displayLabel}</text>{status&&status.status!=='FREE'&&<text className="floor-state" textAnchor="middle" y="15">{TABLE_STATUS_LABELS[status.status]}</text>}</g>
  </g>
  {editing&&selected&&!disabled&&<g className="floor-handles"><line x1="0" y1={-g.height/2} x2="0" y2={-g.height/2-27}/><circle data-floor-rotate aria-label="Rrotullo tavolinën" cx="0" cy={-g.height/2-27} r="7" onPointerDown={e=>onPointerDown(e,'rotate')}/><rect data-floor-resize aria-label="Ndrysho përmasat" x={g.width/2-6} y={g.height/2-6} width="12" height="12" onPointerDown={e=>onPointerDown(e,'resize')}/></g>}
 </g>;
});
export function FloorCanvas({area,tables,statuses,selected,editing=false,snap=false,disabled=false,onSelect,onGeometry}:Props){
 const svg=useRef<SVGSVGElement>(null),fullWidth=area.canvasWidth??1200,fullHeight=area.canvasHeight??800;
 const visible=tables.filter(t=>t.areaId===area.id&&t.lifecycle!=='ARCHIVED').sort((a,b)=>a.sortOrder-b.sortOrder||a.id.localeCompare(b.id));
 const fit=fitFloorViewport(area,visible.map((t,i)=>t.geometry?t:{...t,geometry:defaultGeometry(i)})),viewKey=`${area.id}:${fullWidth}:${fullHeight}`;
 const viewReference=useRef<Record<string,Viewport>>({}),zoomReference=viewReference.current[viewKey]??fit;
 const [views,setViews]=useState<Record<string,Viewport>>({}),[preview,setPreview]=useState<{id:string;geometry:LayoutGeometry}>(),[choices,setChoices]=useState<string[]>();
 const viewport=views[viewKey]??fit;
 const setViewport=(update:Viewport|((previous:Viewport)=>Viewport))=>setViews(previous=>({...previous,[viewKey]:typeof update==='function'?update(previous[viewKey]??fit):update}));
 const drag=useRef<{id:string;kind:'move'|'resize'|'rotate';start:{x:number;y:number};base:LayoutGeometry;angle:number;pointer:number;latest:LayoutGeometry}|undefined>(undefined);
 const pan=useRef<{pointer:number;clientX:number;clientY:number;view:Viewport}|undefined>(undefined);
 useEffect(()=>{viewReference.current[viewKey]??=fit;setViews(previous=>previous[viewKey]?previous:{...previous,[viewKey]:fit});},[viewKey]);
 useEffect(()=>{setPreview(undefined);setChoices(undefined);drag.current=undefined;pan.current=undefined;},[area.id,fullWidth,fullHeight]);
 const logical=(e:{clientX:number;clientY:number})=>{const matrix=svg.current?.getScreenCTM();if(!matrix)throw Error('Canvas unavailable');return new DOMPoint(e.clientX,e.clientY).matrixTransform(matrix.inverse());};
 function start(e:React.PointerEvent,table:LayoutTable,geometry:LayoutGeometry,kind:'move'|'resize'|'rotate'){
  if(disabled||e.button!==0||!editing||!onGeometry)return;e.stopPropagation();e.preventDefault();onSelect(table.id);const point=logical(e);svg.current?.setPointerCapture(e.pointerId);drag.current={id:table.id,kind,base:geometry,start:point,angle:Math.atan2(point.y-geometry.y,point.x-geometry.x)*180/Math.PI,pointer:e.pointerId,latest:geometry};
 }
 function cancel(){drag.current=undefined;pan.current=undefined;setPreview(undefined);}
 return <section className="floor-canvas-shell" aria-label={editing?'Planimetria në rregullim':'Planimetria e publikuar'}>
  <div className="floor-view-tools"><button type="button" aria-label="Zvogëlo pamjen" onClick={()=>setViewport(v=>limitPan(zoomView(v,1/1.2,zoomReference.width,zoomReference.height),fit))}>−</button><output>{Math.round(zoomReference.width/viewport.width*100)}%</output><button type="button" aria-label="Zmadho pamjen" onClick={()=>setViewport(v=>limitPan(zoomView(v,1.2,zoomReference.width,zoomReference.height),fit))}>+</button><button type="button" onClick={()=>{viewReference.current[viewKey]=fit;setViewport(fit);}}>Përshtat</button></div>
  <svg ref={svg} data-floor-canvas viewBox={`${viewport.x} ${viewport.y} ${viewport.width} ${viewport.height}`} aria-label={area.name} onClickCapture={e=>{if(editing||disabled||e.detail===0)return;const point=logical(e),hits=visible.filter(t=>t.geometry&&containsPoint(t.geometry,point)&&statuses?.some(s=>s.id===t.id&&s.enabled));if(hits.length>1){e.preventDefault();e.stopPropagation();setChoices(hits.map(t=>t.id));}}} onPointerDown={e=>{if(e.button!==0||drag.current)return;const target=e.target as Element;if(target.closest('[data-position-id],.floor-handles'))return;svg.current?.setPointerCapture(e.pointerId);pan.current={pointer:e.pointerId,clientX:e.clientX,clientY:e.clientY,view:viewport};}} onPointerMove={e=>{
   const d=drag.current;if(d&&d.pointer===e.pointerId){const p=logical(e),g={...d.base},dx=p.x-d.start.x,dy=p.y-d.start.y;
    if(d.kind==='move'){g.x=Math.max(g.width/2,Math.min(fullWidth-g.width/2,d.base.x+dx));g.y=Math.max(g.height/2,Math.min(fullHeight-g.height/2,d.base.y+dy));if(snap){g.x=Math.round(g.x/10)*10;g.y=Math.round(g.y/10)*10;}}
    else if(d.kind==='rotate'){g.rotation=normalizeRotation(d.base.rotation+Math.atan2(p.y-g.y,p.x-g.x)*180/Math.PI-d.angle);if(snap)g.rotation=normalizeRotation(Math.round(g.rotation/15)*15);}
    else {const a=-g.rotation*Math.PI/180,localX=(p.x-g.x)*Math.cos(a)-(p.y-g.y)*Math.sin(a),localY=(p.x-g.x)*Math.sin(a)+(p.y-g.y)*Math.cos(a);g.width=Math.max(24,Math.min(10000,localX*2));g.height=g.shape==='RECT'?Math.max(24,Math.min(10000,localY*2)):g.width;if(snap){g.width=Math.max(24,Math.round(g.width/10)*10);g.height=g.shape==='RECT'?Math.max(24,Math.round(g.height/10)*10):g.width;}}
    d.latest=g;setPreview({id:d.id,geometry:g});return;
   }
   const p=pan.current;if(p?.pointer===e.pointerId&&svg.current){const matrix=svg.current.getScreenCTM();if(matrix){const delta=new DOMPoint(e.clientX-p.clientX,e.clientY-p.clientY).matrixTransform(matrix.inverse()),origin=new DOMPoint(0,0).matrixTransform(matrix.inverse());setViewport(limitPan({...p.view,x:p.view.x-delta.x+origin.x,y:p.view.y-delta.y+origin.y},fit));}}
  }} onPointerUp={e=>{const d=drag.current;if(d?.pointer===e.pointerId){drag.current=undefined;onGeometry?.(d.id,d.latest);}pan.current=undefined;setPreview(undefined);if(svg.current?.hasPointerCapture(e.pointerId))svg.current.releasePointerCapture(e.pointerId);}} onPointerCancel={cancel} onLostPointerCapture={cancel} onKeyDown={e=>{
   if(e.key==='Escape'){cancel();return;}if(!editing||disabled||!selected||!onGeometry||!['ArrowUp','ArrowDown','ArrowLeft','ArrowRight'].includes(e.key))return;const t=tables.find(t=>t.id===selected);if(!t?.geometry)return;e.preventDefault();const step=e.shiftKey?10:1,g={...t.geometry};if(e.key==='ArrowUp')g.y-=step;if(e.key==='ArrowDown')g.y+=step;if(e.key==='ArrowLeft')g.x-=step;if(e.key==='ArrowRight')g.x+=step;onGeometry(t.id,g);
  }}>
   <defs><pattern id="floor-grid" width="20" height="20" patternUnits="userSpaceOnUse"><path d="M 20 0 L 0 0 0 20" fill="none" stroke="#e9e8e2" strokeWidth=".8"/></pattern></defs><rect x="0" y="0" width={fullWidth} height={fullHeight} fill={editing?'url(#floor-grid)':'#faf9f5'} stroke="#c9cec7" strokeWidth="2"/>
   {visible.map((table,i)=>{const candidate=preview?.id===table.id?preview.geometry:table.geometry;const geometry=candidate&&[candidate.x,candidate.y,candidate.width,candidate.height,candidate.rotation].every(Number.isFinite)&&candidate.width>0&&candidate.height>0?candidate:defaultGeometry(i);const status=statuses?.find(t=>t.id===table.id);return <Furniture key={table.id} table={table} geometry={geometry} selected={selected===table.id} editing={editing} status={status} disabled={disabled||(!editing&&(!status||!status.enabled))} onSelect={()=>onSelect(table.id)} onPointerDown={(e,kind)=>start(e,table,geometry,kind)}/>;})}
  </svg>
  {!tables.some(t=>t.areaId===area.id&&t.lifecycle!=='ARCHIVED')&&<p className="floor-empty">Kjo zonë nuk ka tavolina.{editing?' Shto tavolinën e parë.':''}</p>}
  {choices&&<FloorDialog title="Zgjidh tavolinën" onCancel={()=>setChoices(undefined)}><p>Tavolinat mbivendosen në këtë pikë. Cila është tavolina e porosisë?</p><div className="floor-choice-list">{visible.filter(t=>choices.includes(t.id)).map(t=><Button key={t.id} data-floor-choice={t.id} disabled={disabled} onClick={()=>{setChoices(undefined);onSelect(t.id);}}>{t.displayLabel} · {area.name}</Button>)}</div></FloorDialog>}
 </section>;
}
