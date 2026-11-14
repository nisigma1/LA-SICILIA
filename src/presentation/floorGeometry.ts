import type {LayoutGeometry,LayoutTable,LayoutArea} from '../domain/layout';
export interface FloorView {x:number;y:number;width:number;height:number}
interface Point {x:number;y:number}
const radians=(g:LayoutGeometry)=>g.rotation*Math.PI/180;
const local=(g:LayoutGeometry,p:Point):Point=>{const a=-radians(g),x=p.x-g.x,y=p.y-g.y;return {x:x*Math.cos(a)-y*Math.sin(a),y:x*Math.sin(a)+y*Math.cos(a)};};
export function containsPoint(g:LayoutGeometry,p:Point):boolean {const q=local(g,p);return g.shape==='ROUND'?q.x*q.x+q.y*q.y<=(g.width/2)**2:Math.abs(q.x)<=g.width/2&&Math.abs(q.y)<=g.height/2;}
function corners(g:LayoutGeometry):Point[]{const a=radians(g),c=Math.cos(a),s=Math.sin(a);return [[-1,-1],[1,-1],[1,1],[-1,1]].map(([x,y])=>({x:g.x+x!*g.width/2*c-y!*g.height/2*s,y:g.y+x!*g.width/2*s+y!*g.height/2*c}));}
/** Body-only collision. Chairs may deliberately be close; touching edges are allowed. */
export function bodyOverlaps(a:LayoutGeometry,b:LayoutGeometry):boolean {
 if(a.shape==='ROUND'&&b.shape==='ROUND')return Math.hypot(a.x-b.x,a.y-b.y)<(a.width+b.width)/2;
 if(a.shape==='ROUND'||b.shape==='ROUND'){const circle=a.shape==='ROUND'?a:b,rect=a.shape==='ROUND'?b:a,q=local(rect,circle);return Math.hypot(q.x-Math.max(-rect.width/2,Math.min(rect.width/2,q.x)),q.y-Math.max(-rect.height/2,Math.min(rect.height/2,q.y)))<circle.width/2;}
 const ac=corners(a),bc=corners(b),axes=[a,b].flatMap(g=>{const r=radians(g);return [{x:Math.cos(r),y:Math.sin(r)},{x:-Math.sin(r),y:Math.cos(r)}];});
 return axes.every(axis=>{const av=ac.map(p=>p.x*axis.x+p.y*axis.y),bv=bc.map(p=>p.x*axis.x+p.y*axis.y);return Math.min(Math.max(...av),Math.max(...bv))-Math.max(Math.min(...av),Math.min(...bv))>1e-8;});
}
/** Rendering viewport only: never writes or normalizes stored furniture coordinates. */
export function fitFloorViewport(area:Pick<LayoutArea,'canvasWidth'|'canvasHeight'>,tables:LayoutTable[]):FloorView {
 const width=area.canvasWidth??1200,height=area.canvasHeight??800,geometries=tables.filter(t=>t.lifecycle!=='ARCHIVED').map(t=>t.geometry).filter((g):g is LayoutGeometry=>!!g&&[g.x,g.y,g.width,g.height,g.rotation].every(Number.isFinite)&&g.width>0&&g.height>0);
 if(!geometries.length)return {x:0,y:0,width,height};
 const bounds=geometries.flatMap(g=>{const points=g.shape==='ROUND'?[{x:g.x-g.width/2,y:g.y-g.height/2},{x:g.x+g.width/2,y:g.y+g.height/2}]:corners(g);return points.map(p=>({x:p.x,y:p.y}));});
 // Include derived chairs, selection handles and truncated text without inventing identities.
 const minX=Math.min(...bounds.map(p=>p.x))-95,maxX=Math.max(...bounds.map(p=>p.x))+95,minY=Math.min(...bounds.map(p=>p.y))-45,maxY=Math.max(...bounds.map(p=>p.y))+45;
 const ratio=width/height,w=Math.max(maxX-minX,(maxY-minY)*ratio),h=w/ratio;
 return {x:(minX+maxX-w)/2,y:(minY+maxY-h)/2,width:w,height:h};
}
export function limitPan(v:FloorView,fit:FloorView):FloorView {return {...v,x:Math.max(fit.x-v.width*.75,Math.min(fit.x+fit.width-v.width*.25,v.x)),y:Math.max(fit.y-v.height*.75,Math.min(fit.y+fit.height-v.height*.25,v.y))};}
