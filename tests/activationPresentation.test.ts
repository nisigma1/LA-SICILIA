import {describe,expect,it} from 'vitest';import {activationPresentation,type ActivationState} from '../src/domain/activationQa';
describe('ACT-01 signed entitlement presentation',()=>{
 it.each(['ACTIVE','VALID_OFFLINE','RENEWAL_REQUIRED','GRACE'] as ActivationState[])('keeps already-approved local operation for %s',state=>{expect(activationPresentation(state).access).toBe('NORMAL');});
 it.each(['EXPIRED','SUSPENDED'] as ActivationState[])('preserves history-only access for %s',state=>{const result=activationPresentation(state);expect(result.access).toBe('HISTORY');expect(result.message).toMatch(/Shitje të reja nuk lejohen/);});
 it.each(['NOT_ENROLLED','PENDING','REVOKED','RECOVERY_REQUIRED','UNTRUSTED_STATE'] as ActivationState[])('fails closed for %s',state=>{expect(activationPresentation(state).access).toBe('BLOCKED');});
});
