import {it,expect} from 'vitest';import fs from 'node:fs';
import {governanceFixture} from './support/governance';import {accepted,independentFinance,assertInventoryInvariants,assertCashInvariants} from './support/reliability';
import {IPC} from '../src/types/api';
it('measures combined authorization/audit cost against interleaved real-service operations',async()=>{
 const t=await governanceFixture();try{
  const s=t.services,direct:number[]=[],audited:number[]=[],listing:number[]=[];
  function cycle(guarded:boolean){
   const invoke=<T>(channel:string,args:readonly unknown[],op:()=>T)=>{if(!guarded)return op();t.staff.authorization.admit(channel,args).assertCurrent();return t.staff.authorization.execute!(channel,args,op);};
   const add={tableId:t.f.tableId,productId:'p'},view=accepted(invoke(IPC.addProduct,[add],()=>s.orders.addProduct(add)));
   const remove={tableId:t.f.tableId,itemId:view.order!.items[0]!.id};accepted(invoke(IPC.removeItem,[remove],()=>s.orders.removeItem(remove)));
  }
  for(let i=0;i<25;i++){
   let start=performance.now();cycle(false);direct.push(performance.now()-start);start=performance.now();cycle(true);audited.push(performance.now()-start);
   start=performance.now();t.staff.governance.list();listing.push(performance.now()-start);
  }
  const summary=(a:number[])=>{a.sort((x,y)=>x-y);return {p50Ms:a[Math.floor(a.length*.5)],p95Ms:a[Math.floor(a.length*.95)],meanMs:a.reduce((x,y)=>x+y,0)/a.length};};
  fs.mkdirSync('outputs/universal-u4b3/implementation',{recursive:true});fs.writeFileSync('outputs/universal-u4b3/implementation/guard-overhead.json',JSON.stringify({samples:25,operationsPerCycle:2,direct:summary(direct),authenticatedAndAudited:summary(audited),staffListing:summary(listing),includesAuthorizationFilesystemSqliteCommitAndAudit:true,pureAuditCpuCostNotIsolated:true,networkCalls:0},null,2));
  expect(t.context.database.prepare('SELECT count(*) n FROM security_operation_audit').get()).toEqual({n:50});expect(independentFinance(t.context.database)).toMatchObject({revenue:0,cogs:0,operating:0});assertInventoryInvariants(t.context.database);assertCashInvariants(t.context.database);
 }finally{t.cleanup();}
},15000);
