/** U3-A persistence contracts. No renderer authorization or configuration API. */
export type HospitalityLifecycle = 'ACTIVE'|'INACTIVE'|'ARCHIVED';
export type FloorShape = 'ROUND'|'SQUARE'|'RECT';
export interface FloorArea {
 readonly id:string; name:string; lifecycle:HospitalityLifecycle; displayOrder:number;
 canvasWidth:number|null; canvasHeight:number|null; revision:number;
}
export interface ServicePosition {
 readonly id:string; areaId:string; displayLabel:string; lifecycle:HospitalityLifecycle;
 capacity:number|null; revision:number;
}
export interface FloorGeometry {
 readonly positionId:string; x:number; y:number; width:number; height:number;
 rotation:number; shape:FloorShape; displayOrder:number; revision:number;
}
export interface HistoricalPositionSnapshot { readonly positionId:string; readonly displayLabel:string; }
// Versioned with the schema; upgrades to JS Unicode tables need compatibility review.
export function hospitalityLabelKeyV1(value:unknown):string|null {
 if(typeof value!=='string'||value.length>160||!value||value!==value.trim()||value!==value.normalize('NFC'))return null;
 const points=Array.from(value);
 if(points.length>80||/[\p{Cc}\p{Cf}\p{Cs}\uFFFD]/u.test(value))return null;
 const key=value.normalize('NFKC').toLowerCase().normalize('NFC');
 return key.trim()?key:null;
}
export function hospitalityUuidV1(value:unknown):number {
 return typeof value==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(value)?1:0;
}
/** Center-based logical geometry, including rotated rectangular extents. */
export function hospitalityGeometryFitsV1(...values:unknown[]):number {
 const [x,y,width,height,rotation,shape,cw,ch]=values;
 if(![x,y,width,height,rotation].every(v=>typeof v==='number'&&Number.isFinite(v)))return 0;
 if(cw===null&&ch===null)return 1;
 if(typeof cw!=='number'||typeof ch!=='number'||!Number.isFinite(cw)||!Number.isFinite(ch))return 0;
 const angle=Number(rotation)*Math.PI/180,c=Math.abs(Math.cos(angle)),s=Math.abs(Math.sin(angle));
 const halfW=shape==='ROUND'?Number(width)/2:(c*Number(width)+s*Number(height))/2;
 const halfH=shape==='ROUND'?Number(height)/2:(s*Number(width)+c*Number(height))/2;
 return Number(x)-halfW>=-1e-9&&Number(y)-halfH>=-1e-9&&Number(x)+halfW<=cw+1e-9&&Number(y)+halfH<=ch+1e-9?1:0;
}
