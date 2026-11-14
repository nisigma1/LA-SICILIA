import type {EntitlementClaims} from './license-format.js';
export type EntitlementState='NOT_ENROLLED'|'PENDING'|'ACTIVE'|'VALID_OFFLINE'|'RENEWAL_REQUIRED'|'GRACE'|'EXPIRED'|'SUSPENDED'|'REVOKED'|'RECOVERY_REQUIRED'|'UNTRUSTED_STATE';
/** UTC and monotonic values are seconds. Inputs are main-owned observations, never IPC claims. */
export interface TimeObservation {wall:number;monotonic:number;anchorWall:number;anchorMonotonic:number;lastWall:number|undefined;keyAvailable:boolean;online:boolean;knownStatus:'ACTIVE'|'SUSPENDED'|'REVOKED';highestRevision:number;pending?:boolean}
export interface EntitlementAccess {localAccess:boolean;staffAuthentication:'NONE'|'HISTORY'|'NORMAL'|'OWNER_RECOVERY';newOpen:boolean;existingOpen:boolean;cashCheckout:boolean;receipts:boolean;reports:boolean;history:boolean;backup:boolean;staffManagement:boolean;ownerDeviceChanges:boolean;cloudRenewal:boolean}
export function evaluateEntitlement(claims:EntitlementClaims|null,time:TimeObservation,order?:{admittedAt:number}):{state:EntitlementState;access:Readonly<EntitlementAccess>;effectiveTime:number|null} {
 let effectiveTime:number|null=null;
 const finish=(state:EntitlementState)=>{
  const normal=['ACTIVE','VALID_OFFLINE','RENEWAL_REQUIRED','GRACE'].includes(state),historical=['EXPIRED','SUSPENDED'].includes(state),history=(normal||historical)&&!!claims?.policy.capabilities.includes('history.read');
  const settlement=historical&&!!claims?.policy.allowPreCutoffSettlement&&!!order&&Number.isSafeInteger(order.admittedAt)&&order.admittedAt<claims.graceUntil&&order.admittedAt>=claims.issuedAt&&effectiveTime!==null&&effectiveTime<claims.settlementUntil;
  const operational=normal&&!!claims?.policy.capabilities.includes('pos.work');
  const access:EntitlementAccess={localAccess:true,staffAuthentication:normal?'NORMAL':historical?'HISTORY':state==='REVOKED'||state==='RECOVERY_REQUIRED'?'OWNER_RECOVERY':'NONE',newOpen:operational,existingOpen:operational||settlement,cashCheckout:operational||settlement,receipts:history,reports:history,history,backup:history,staffManagement:normal&&state!=='GRACE'&&!!claims?.policy.capabilities.includes('staff.manage'),ownerDeviceChanges:normal&&time.online,cloudRenewal:time.online&&state!=='REVOKED'&&state!=='UNTRUSTED_STATE'&&state!=='RECOVERY_REQUIRED'};
  return{state,access:Object.freeze(access),effectiveTime};
 };
 if(!claims)return finish(time.pending?'PENDING':'NOT_ENROLLED');
 if(time.knownStatus==='REVOKED'||claims.status==='REVOKED')return finish('REVOKED');
 if(!time.keyAvailable)return finish('RECOVERY_REQUIRED');
 const values=[time.wall,time.monotonic,time.anchorWall,time.anchorMonotonic,time.lastWall,time.highestRevision];
 if(values.some(v=>typeof v!=='number'||!Number.isFinite(v)||v<0)||time.monotonic<time.anchorMonotonic||claims.revision<time.highestRevision)return finish('UNTRUSTED_STATE');
 const elapsed=time.anchorWall+time.monotonic-time.anchorMonotonic,tolerance=claims.policy.clockToleranceSeconds;
 if(time.wall+tolerance<time.lastWall!||Math.abs(time.wall-elapsed)>tolerance)return finish('UNTRUSTED_STATE');
 effectiveTime=Math.max(time.wall,elapsed,time.lastWall!);
 if(effectiveTime<claims.notBefore)return finish('PENDING');
 if(time.knownStatus==='SUSPENDED'||claims.status==='SUSPENDED')return finish('SUSPENDED');
 if(effectiveTime>=claims.graceUntil)return finish('EXPIRED');
 if(effectiveTime>=claims.expiresAt)return finish('GRACE');
 if(effectiveTime>=claims.renewAfter)return finish('RENEWAL_REQUIRED');
 return finish(time.online?'ACTIVE':'VALID_OFFLINE');
}
