import {useEffect,useRef,useState} from 'react';
import type {TableSummary} from '../domain/types';
import {useData} from '../app/useData';
import {DataState} from './DataState';
import {FloorCanvas} from './FloorCanvas';
import {FloorEditor} from './FloorEditor';
import {Button} from './ui';
import './floorBuilder.css';
const load=()=>{if(!window.fox.layout)throw Error('Layout service unavailable');return window.fox.layout.read();};
export function DynamicFloor({tables,selected,onSelect,onEditing,onRefresh,onAreaChange,disabled}:{tables:TableSummary[];selected?:string;onSelect(id:string):void;onEditing():void;onRefresh():void;onAreaChange():void;disabled:boolean}){
 const state=useData(load),[areaId,setAreaId]=useState<string>(),[editing,setEditing]=useState(false);
 const layoutData=state.data?.available?state.data:undefined;
 const activeAreas=layoutData?.areas.filter(a=>a.lifecycle==='ACTIVE').sort((a,b)=>a.sortOrder-b.sortOrder||a.id.localeCompare(b.id))??[];
 const currentArea=activeAreas.find(a=>a.id===areaId)??activeAreas[0];
 const visibleArea=useRef<string|undefined>(undefined);visibleArea.current=currentArea?.id;
 useEffect(()=>{if(selected&&!layoutData?.tables.some(t=>t.id===selected&&t.areaId===currentArea?.id&&t.lifecycle==='ACTIVE'))onAreaChange();},[selected,currentArea?.id,layoutData,onAreaChange]);
 function changeArea(id:string){if(disabled||id===visibleArea.current)return;visibleArea.current=id;onAreaChange();setAreaId(id);}
 function selectVisible(id:string){if(disabled||!layoutData?.tables.some(t=>t.id===id&&t.areaId===visibleArea.current&&t.lifecycle==='ACTIVE'))return;onSelect(id);}
 if(!state.data)return <DataState error={state.error} retry={state.retry}/>;
 const layout=state.data;if(!layout.available)return <p>Planimetria nuk është e disponueshme.</p>;
 const areas=activeAreas,area=currentArea;
 if(editing&&layout.canEdit)return <FloorEditor baseline={layout} onClose={()=>{setEditing(false);state.refresh();onRefresh();}} onPublished={snapshot=>{state.setData(snapshot);onRefresh();}}/>;
 return <div className="dynamic-floor" data-dynamic-positions><div className="floor-area-tabs" aria-label="Zonat">{areas.map(a=><button type="button" aria-pressed={area?.id===a.id} disabled={disabled} key={a.id} onClick={()=>changeArea(a.id)}>{a.name}</button>)}{layout.canEdit&&<Button data-open-floor-editor disabled={disabled} onClick={()=>{onEditing();setEditing(true);}}>Rregullo lokalin</Button>}</div>{area?<FloorCanvas area={area} tables={layout.tables} statuses={tables} selected={selected} disabled={disabled} onSelect={selectVisible}/>:<p>Nuk ka zona të konfiguruara.</p>}</div>;
}
