import type {LocalOperationalContext} from './localOperationalContext';
// Main-owned lifecycle denial only. No actor, permission, path or tenant selector.
const active=new WeakSet<LocalOperationalContext>();
export const isCatalogMaintenance=(context:LocalOperationalContext)=>active.has(context);
export function beginCatalogMaintenance(context:LocalOperationalContext):()=>void{
 if(active.has(context))throw Error('FOX_DATA_MAINTENANCE');active.add(context);
 return ()=>{active.delete(context);};
}
