import type {Permission} from '../../electron/main/permissions';
import type {QaRole} from './governance';
// Shared presentation defaults only. The existing main capability registry and
// authenticated OWNER admission remain the sole authorization authority.
const routine:readonly Permission[]=Object.freeze(['tables.read','orders.read','orders.write','catalog.read','reservations.manage','receipt.copy','receipt.state']);
const administration:readonly Permission[]=Object.freeze(['staff.read','staff.create','staff.policy','staff.credentials','security.audit.read']);
export function qaStaffPermissions(role:QaRole,cash:boolean):readonly Permission[]{return [...routine,...(role==='OWNER'?administration:[]),...(cash?['checkout.cash' as const]:[])];}
