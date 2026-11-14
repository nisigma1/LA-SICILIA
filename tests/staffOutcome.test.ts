import {expect,it,vi} from 'vitest';
import {settleStaffChange} from '../src/presentation/staffOutcome';
import type {GovernanceApi,GovernanceRequest} from '../src/domain/governance';
const request:GovernanceRequest={action:'STATUS',requestId:'request',targetId:'target',expectedRevision:1,currentPin:'synthetic',active:false};
const event={committed_request_id:'request',target_id:'target',action:'STATUS',actor_id:'owner',outcome:'SUCCEEDED'};
function api(events:unknown[],error='IPC response lost'){return {change:vi.fn().mockRejectedValue(Error(error)),audit:vi.fn().mockResolvedValue(events),list:vi.fn()} as unknown as GovernanceApi;}
it('a lost response is confirmed from the exact committed request/actor/target/action; original request is retained',async()=>{
 const a=api([event]);expect(await settleStaffChange(a,request,'owner')).toEqual({state:'confirmed',reconciled:true});expect(a.change).toHaveBeenCalledWith(request);
});
it.each(['committed_request_id','target_id','action','actor_id','outcome'])('does not confuse an unrelated or failed audit %s with success',async key=>{
 expect((await settleStaffChange(api([{...event,[key]:'different'}]),request,'owner')).state).toBe('unknown');
});
it('an inaccessible audit cannot turn an unknown commit outcome into a confirmed failure',async()=>{
 const a=api([]);vi.mocked(a.audit).mockRejectedValue(Error('AUTH_DENIED'));expect((await settleStaffChange(a,request,'owner')).state).toBe('unknown');
});
it('a known precommit revision conflict stays rejected after checking the authorized audit',async()=>{
 expect((await settleStaffChange(api([],'FOX_STAFF_REVISION'),request,'owner')).state).toBe('rejected');
});
it('a replay after an earlier successful commit resolves to success without issuing a new request ID',async()=>{
 const a=api([event],'FOX_STAFF_REPLAY');expect((await settleStaffChange(a,request,'owner')).state).toBe('confirmed');expect(a.change).toHaveBeenCalledTimes(1);
});
it('a confirmed mutation never depends on a separate roster refresh succeeding',async()=>{
 const a=api([]);vi.mocked(a.change).mockResolvedValue({ok:true});expect(await settleStaffChange(a,request,'owner')).toEqual({state:'confirmed',reconciled:false});expect(a.audit).not.toHaveBeenCalled();expect(a.list).not.toHaveBeenCalled();
});
