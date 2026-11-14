import type {GovernanceApi,GovernanceRequest} from '../domain/governance';
export async function settleStaffChange(api:GovernanceApi,request:GovernanceRequest,actorId:string):Promise<{state:'confirmed'|'rejected'|'unknown';reconciled:boolean}>{
 try{await api.change(request);return {state:'confirmed',reconciled:false};}
 catch(error){
  // Transport failure can follow COMMIT. Only the exact authorized successful
  // event establishes the old command's result; never allocate a fresh retry ID.
  try{const events=await api.audit();if(events.some(e=>e.committed_request_id===request.requestId&&e.target_id===request.targetId&&e.action===request.action&&e.actor_id===actorId&&e.outcome==='SUCCEEDED'))return {state:'confirmed',reconciled:true};}catch{/* Unknown remains unknown. */}
  const known=/FOX_STAFF_(INPUT|POLICY|REVISION|NO_CHANGE|SELF_CHANGE|LAST_ADMIN|RECOVERY_STATE|DELAY|BUSY)\b|FOX_AUTH_DENIED\b/.test(String(error));
  return {state:known?'rejected':'unknown',reconciled:false};
 }
}
