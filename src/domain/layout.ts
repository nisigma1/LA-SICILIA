import type {FloorShape,HospitalityLifecycle} from './hospitality';
export interface LayoutArea {id:string;name:string;lifecycle:HospitalityLifecycle;sortOrder:number;canvasWidth:number|null;canvasHeight:number|null;revision:number}
export interface LayoutGeometry {x:number;y:number;width:number;height:number;rotation:number;shape:FloorShape;sortOrder:number}
export interface LayoutTable {id:string;areaId:string;displayLabel:string;capacity:number|null;sortOrder:number;lifecycle:HospitalityLifecycle;revision:number;geometry:LayoutGeometry|null}
export interface LayoutSnapshot {available:true;canEdit:boolean;profile:'dynamic-v7'|'dynamic-v8'|'dynamic-v9'|'dynamic-v10'|'dynamic-v11';revision:string;areas:LayoutArea[];tables:LayoutTable[]}
export type LayoutRead=LayoutSnapshot|{available:false;canEdit:false};
export type LayoutOperation='area.create'|'area.update'|'position.create'|'position.update'|'position.restore'|'geometry.update';
export interface LayoutCommand {operation:LayoutOperation;input:Record<string,unknown>}
export interface LayoutPublish {requestId:string;expectedRevision:string;commands:LayoutCommand[]}
export type LayoutResult={ok:true;data:LayoutSnapshot}|{ok:false;code:'STALE'|'BUSY'|'INVALID'|'UNAVAILABLE'|'STORAGE';message:string};
export const LAYOUT_IPC={read:'fox:layout:read',publish:'fox:layout:publish'} as const;
