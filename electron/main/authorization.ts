import {AsyncLocalStorage} from 'node:async_hooks';
import type {LocalOperationalContext} from './localOperationalContext';
import {ipcPolicy,knownPermission,LEGACY_V6_CHANNELS,type Permission} from './permissions';
import {DATA_IPC,IPC} from '../../src/types/api';

export interface ActionAuthority {assertCurrent():void;has(permission:Permission):boolean;readonly operatorId:string|null;readonly generation:number;commitLocal?<T>(operation:()=>T):T}
export interface Authorization {readonly context:LocalOperationalContext;admit(channel:string,args:readonly unknown[]):ActionAuthority;execute?<T>(channel:string,args:readonly unknown[],operation:()=>T):T}
export interface PrincipalInput {readonly operatorId:string;readonly locationId:string;readonly permissions:readonly Permission[];readonly expiresAt:number}
// Main-only admission contract. This is not authentication: B2 must verify a
 // staff credential before supplying a principal. Neither object reaches preload.
export function createAuthorization(context:LocalOperationalContext,now:()=>number=Date.now){
 let generation=0,principal:Readonly<PrincipalInput>|undefined;
 const legacy=context.kind==='legacy'&&context.profile==='legacy-v6'&&context.binding===undefined;
 function reset(){generation++;principal=undefined;}
 function replace(input:PrincipalInput){
  context.assertActive();reset();
  if(legacy||!context.binding||input.locationId!==context.binding.locationId||typeof input.operatorId!=='string'||!input.operatorId.trim()||input.operatorId.length>128||!Number.isFinite(input.expiresAt)||input.expiresAt<=now()||!Array.isArray(input.permissions)||input.permissions.some(p=>!knownPermission(p)))throw Error('FOX_AUTH_DENIED');
  principal=Object.freeze({...input,permissions:Object.freeze([...new Set(input.permissions)])});
 }
 const authorization:Authorization=Object.freeze({context,admit(channel:string,args:readonly unknown[]){
  context.assertActive();const policy=ipcPolicy(channel);if(!policy)throw Error('FOX_AUTH_DENIED');
  if(legacy&&!LEGACY_V6_CHANNELS.includes(channel))throw Error('FOX_AUTH_DENIED');
  const captured=principal,capturedGeneration=generation;
  // Legacy authority is only this already-open, unbound schema6 context. The
  // allowlist is exactly today's registry; no future method inherits access.
  const system=channel===DATA_IPC.error;
  function assertCurrent(){context.assertActive();if(!legacy&&!system&&(!captured||principal!==captured||generation!==capturedGeneration||captured.expiresAt<=now()||captured.locationId!==context.binding?.locationId))throw Error('FOX_AUTH_DENIED');}
  const has=(permission:Permission)=>legacy||Boolean(captured?.permissions.includes(permission));
  assertCurrent();if(policy.permissions.some(p=>!has(p)))throw Error('FOX_AUTH_DENIED');
  if(channel===IPC.addSupply&&args[0]&&typeof args[0]==='object'){
    if(Object.hasOwn(args[0],'drawerPaymentCents')&&!has('cash.supply'))throw Error('FOX_AUTH_DENIED');
    if((Object.hasOwn(args[0],'expectedStock')||Object.hasOwn(args[0],'enableTracking'))&&!has('stock.policy.write'))throw Error('FOX_AUTH_DENIED');
  }
  return Object.freeze({assertCurrent,has,operatorId:captured?.operatorId??null,generation:capturedGeneration});
 }});
 return Object.freeze({authorization,replace,reset});
}
const requests=new AsyncLocalStorage<ActionAuthority>();
export function withAuthority<T>(authority:ActionAuthority,operation:()=>T):T{return requests.run(authority,operation);}
/** Captures this request, never the subsequently current operator. Internal
 * startup/print/recovery service calls have their own main-owned lifecycle. */
export function captureRequestAuthority():()=>void {const captured=requests.getStore();return ()=>captured?.assertCurrent();}
/** Async hardware preflight must finish before a synchronous, audited SQLite
 * commit. The hook is main-owned and absent for unchanged legacy profiles. */
export function captureRequestCommit(){const captured=requests.getStore();return <T>(operation:()=>T):T=>{captured?.assertCurrent();return captured?.commitLocal?captured.commitLocal(operation):operation();};}
export function projectCatalog<T>(value:T):T {
 const authority=requests.getStore();if(!authority||authority.has('catalog.cost.read'))return value;
 function redact(item:unknown):unknown{if(Array.isArray(item))return item.map(redact);if(item&&typeof item==='object')return Object.fromEntries(Object.entries(item).map(([key,v])=>[key,key==='purchaseCostCents'?null:redact(v)]));return item;}
 return redact(value) as T;
}
