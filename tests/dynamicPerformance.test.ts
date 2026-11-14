import {expect,it} from 'vitest';import fs from 'node:fs';import os from 'node:os';import path from 'node:path';import {randomUUID} from 'node:crypto';import {performance} from 'node:perf_hooks';
import {dynamicFixture} from './support/dynamic';import {services,accepted,snapshot,assertDatabaseIntegrity,assertFinancialInvariants,assertInventoryInvariants,assertCashInvariants} from './support/reliability';
import {createBackup} from '../electron/database/backups';import {replaceDatabase} from '../electron/database/restore';
const timed=<T>(fn:()=>T)=>{const start=performance.now(),value=fn();return {value,ms:performance.now()-start};};
const stats=(values:number[])=>{const a=[...values].sort((x,y)=>x-y);return {samples:a.length,p50Ms:a[Math.ceil(a.length*.5)-1],p95Ms:a[Math.ceil(a.length*.95)-1],maxMs:a.at(-1)};};
it('measures real bound services at 10/30/60/100 positions with exact reconciliation',async()=>{
 const rows:unknown[]=[];
 for(const count of [10,30,60,100]){
  const c=dynamicFixture('Benchmark '+count,count);
  try{
   const list:number[]=[],load:number[]=[],save:number[]=[],checkout:number[]=[],receipt:number[]=[];
   for(let n=0;n<100;n++){list.push(timed(()=>c.s.repo.listTables()).ms);load.push(timed(()=>c.s.orders.getForTable(c.tables[n%count]!)).ms);}
   for(let n=0;n<20;n++){const id=c.tables[n%count]!,row=c.db.prepare('SELECT revision FROM cafe_tables WHERE id=?').get(id) as {revision:number};save.push(timed(()=>c.f.apply('position.update',{requestId:randomUUID(),id,expectedRevision:row.revision,capacity:n%5})).ms);
    const order=accepted(c.s.orders.addProduct({tableId:id,productId:'p'})).order!;checkout.push(timed(()=>accepted(c.s.checkout.completeOrder({orderId:order.id}))).ms);receipt.push(timed(()=>c.s.receipts.document(order.id)).ms);
   }
   const before=snapshot(c.db),start=performance.now(),reopened=c.reopen(),restartMs=performance.now()-start,s=services(reopened.database);expect(snapshot(reopened.database)).toEqual(before);
   const recovery=timed(()=>s.receipts.recover()).ms,backup=path.join(c.directory,'benchmark.sqlite'),backupStart=performance.now();await createBackup(reopened.database,backup,'0.7.2-rc.4');const backupMs=performance.now()-backupStart,saved=snapshot(reopened.database),restoreStart=performance.now();await replaceDatabase(reopened.database,backup,reopened.directory,'0.7.2-rc.4',()=>{});const restored=c.reopen(),restoreMs=performance.now()-restoreStart;
   expect(snapshot(restored.database)).toEqual(saved);expect(assertFinancialInvariants(restored.database)).toMatchObject({revenue:2000,cogs:1000,gross:1000});assertDatabaseIntegrity(restored.database);expect(restored.database.pragma('integrity_check',{simple:true})).toBe('ok');assertInventoryInvariants(restored.database);assertCashInvariants(restored.database);
   rows.push({positions:count,products:1,completedSales:20,itemsSold:20,initialStock:1000,finalStock:980,list:stats(list),openWorkspaceLoad:stats(load),configurationSave:stats(save),checkoutIncludingReceiptCommit:stats(checkout),immutableReceiptRead:stats(receipt),restartMs,receiptRecoveryMs:recovery,backupMs,restoreIncludingReopenMs:restoreMs,databaseBytes:fs.statSync(restored.database.name).size,lookupPlan:restored.database.prepare('EXPLAIN QUERY PLAN SELECT * FROM cafe_tables WHERE id=?').all(c.tableId),revenueCents:2000,costCents:1000,profitCents:1000});
  }finally{c.cleanup();}
 }
 fs.mkdirSync('outputs/universal-u3b',{recursive:true});fs.writeFileSync('outputs/universal-u3b/operational-benchmark.json',JSON.stringify({generatedAt:new Date().toISOString(),platform:process.platform,cpu:os.cpus()[0]?.model,logicalCpus:os.cpus().length,memoryBytes:os.totalmem(),node:process.version,measurement:'Local synthetic real services; receipt persistence included in checkout; single restart/backup observations are not percentiles. No editor benchmark or universal hardware SLA.',rows},null,2));
},30000);
