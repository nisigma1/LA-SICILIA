import fs from 'node:fs';import path from 'node:path';import {createHash} from 'node:crypto';
import type {LocalOperationalContext} from './localOperationalContext';import type {RecoveryRegistryAuthority} from '../security/registry4';
import {recoveryOperationalSchema,type RecoveryGrant} from '../../control-plane/src/recovery-format';

export function recoveredProfile(grant:RecoveryGrant){
 return recoveryOperationalSchema(grant)===11
  ? {profile:'dynamic-v11',generation:'catalog-v1',format:6} as const
  : {profile:'dynamic-v10',generation:'governance-v2',format:5} as const;
}
export interface QaRecoveryData extends RecoveryRegistryAuthority {root:string}
export interface QaRecoveryOpen {readonly root:string;readonly reference:string;readonly pointerHash:string;readonly data:QaRecoveryData}
const approved=new WeakSet<QaRecoveryOpen>(),contexts=new WeakMap<LocalOperationalContext,QaRecoveryData>();
/** Main-only capability, after server receipt, Registry4 and B-key verification. */
export function mintVerifiedRecoveryOpen(data:QaRecoveryData,staged=false):QaRecoveryOpen{const reference=staged?'fox-recovery-journal.json':'fox-recovered-qa.json',value=Object.freeze({root:fs.realpathSync.native(data.root),reference,pointerHash:createHash('sha256').update(fs.readFileSync(path.join(data.root,reference))).digest('hex'),data});approved.add(value);return value;}
export function assertVerifiedRecoveryOpen(root:string,value:QaRecoveryOpen){if(!approved.has(value)||fs.realpathSync.native(root)!==value.root||createHash('sha256').update(fs.readFileSync(path.join(root,value.reference))).digest('hex')!==value.pointerHash)throw Error('FOX_RECOVERY_AUTHORITY');}
export function bindVerifiedRecoveryContext(context:LocalOperationalContext,value:QaRecoveryOpen){assertVerifiedRecoveryOpen(value.root,value);const g=value.data.grant,b=context.binding;if(context.profile!==recoveredProfile(g).profile||!b||b.businessId!==g.tenantId||b.locationId!==g.locationId||b.deviceId!==g.deviceId||b.databaseId!==g.profileId||b.databaseEpoch!==g.securityEpoch)throw Error('FOX_RECOVERY_BINDING');contexts.set(context,value.data);}
export const qaRecoveryForContext=(context:LocalOperationalContext)=>contexts.get(context);
