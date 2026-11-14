export const GOVERNANCE_IPC=Object.freeze({list:'fox:staff:roster',change:'fox:staff:change',audit:'fox:staff:audit'});
export type QaRole='OWNER'|'MANAGER'|'WAITER';
export interface StaffSummary {id:string;name:string;role:QaRole;active:boolean;revision:number;cashCheckout:boolean;permissions:readonly string[]}
export interface GovernanceRequest {requestId:string;targetId:string;expectedRevision:number;action:'CREATE'|'STATUS'|'POLICY'|'CREDENTIAL_ROTATE'|'RECOVER';currentPin:string;name?:string;role?:QaRole;permissions?:readonly string[];active?:boolean;pin?:string}
export interface StaffAuditSummary {id:string;committed_request_id:string|null;actor_id:string|null;actor_name:string|null;target_id:string|null;action:GovernanceRequest['action'];outcome:'SUCCEEDED'|'DENIED'|'FAILED';at:number;before_values:string;after_values:string}
export interface GovernanceApi {list():Promise<StaffSummary[]>;change(request:GovernanceRequest):Promise<{ok:true}>;audit():Promise<StaffAuditSummary[]>}
