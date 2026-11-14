import type Database from 'better-sqlite3';import {randomUUID} from 'node:crypto';
import {categoryName,type CategoryChange,type ManagedCategory} from '../../src/domain/categories';
import {hospitalityUuidV1} from '../../src/domain/hospitality';
import {databaseProfile} from './positions';
import type {MutationResult} from '../../src/domain/configuration';
export function createCategoryService(db:Database.Database,offlineEdition=false){
 const allowed=()=>{if((!offlineEdition&&process.env.NODE_ENV!=='test')||databaseProfile(db)!=='dynamic-v11')throw Error('FOX_CATEGORIES_QA_ONLY');};
 const list=():ManagedCategory[]=>{allowed();return (db.prepare('SELECT id,name,sort_order AS sortOrder,active,revision FROM categories ORDER BY sort_order,id').all() as (Omit<ManagedCategory,'active'>&{active:number})[]).map(r=>({...r,active:r.active===1}));};
 const failure=(message:string):MutationResult<ManagedCategory>=>({ok:false,errors:{form:message},message});
 return {list,change(input:unknown):MutationResult<ManagedCategory>{
  allowed();if(!input||typeof input!=='object'||Array.isArray(input))return failure('Kërkesa nuk është e vlefshme.');
  const v=input as Record<string,unknown>,fields=v.action==='CREATE'?['action','requestId','name']:v.action==='RENAME'?['action','requestId','id','expectedRevision','name']:v.action==='STATUS'?['action','requestId','id','expectedRevision','active']:[];
  if(!fields.length||Object.keys(v).sort().join(',')!==fields.sort().join(',')||!hospitalityUuidV1(v.requestId))return failure('Kërkesa nuk është e vlefshme.');
  if(v.action!=='CREATE'&&(typeof v.id!=='string'||!v.id||v.id.length>100||!Number.isSafeInteger(v.expectedRevision)||Number(v.expectedRevision)<1))return failure('Kategoria nuk është e vlefshme.');
  const name=v.action==='STATUS'?null:categoryName(v.name);
  if((v.action!=='STATUS'&&!name)||(v.action==='STATUS'&&typeof v.active!=='boolean'))return failure('Shkruaj emrin e kategorisë, deri në 80 karaktere.');
  const value={...v,...(name?{name}:{})} as CategoryChange,request=JSON.stringify(value,Object.keys(value).sort()),key='fox_category_request_v1:'+value.requestId;
  try{return db.transaction(()=>{
   const previous=db.prepare('SELECT value FROM settings WHERE key=?').get(key) as {value:string}|undefined;
   if(previous){const stored=JSON.parse(previous.value) as {request:string;id:string};if(stored.request!==request)return failure('Kjo kërkesë ka të dhëna të tjera.');const existing=list().find(c=>c.id===stored.id);if(!existing)throw Error('FOX_CATEGORY_REQUEST_MISSING');return {ok:true,data:existing} as const;}
   let id:string;
   if(value.action==='CREATE'){
    id=randomUUID();const highest=(db.prepare('SELECT MAX(sort_order) n FROM categories').safeIntegers().get() as {n:bigint|null}).n??-1n;
    if(highest>=BigInt(Number.MAX_SAFE_INTEGER))return failure('Renditja e kategorive është jashtë kufirit.');
    db.prepare('INSERT INTO categories(id,name,sort_order) VALUES(?,?,?)').run(id,value.name,highest+1n);
   }else{
    id=value.id;const old=list().find(c=>c.id===id);if(!old)return failure('Kategoria nuk u gjet.');if(old.revision!==value.expectedRevision)return failure('Kategoria ka ndryshuar. Rifresko dhe provo përsëri.');
    if(value.action==='RENAME'&&old.name===value.name||value.action==='STATUS'&&old.active===value.active)return failure('Nuk ka ndryshim për të ruajtur.');
    const result=value.action==='RENAME'?db.prepare('UPDATE categories SET name=?,revision=revision+1 WHERE id=? AND revision=?').run(value.name,id,value.expectedRevision):db.prepare('UPDATE categories SET active=?,revision=revision+1 WHERE id=? AND revision=?').run(Number(value.active),id,value.expectedRevision);
    if(result.changes!==1)throw Error('FOX_CATEGORY_STALE');
   }
   db.prepare('INSERT INTO settings(key,value) VALUES(?,?)').run(key,JSON.stringify({request,id}));return {ok:true,data:list().find(c=>c.id===id)!} as const;
  }).immediate();}catch(error){if(/Duplicate category|UNIQUE constraint/.test(String(error)))return failure('Ky emër kategorie ekziston, edhe te kategoritë joaktive.');throw error;}
 }};
}
