import type Database from 'better-sqlite3';
import {SALES_SHIFTS,type FinanceQuery,type SalesShift,type ShiftSalesReport} from '../../src/domain/finance';
import type {SalesReport} from '../../src/domain/types';
import {shiftIds,shifts} from '../security/laShifts';
import {afterSalesReportStart,laCheckoutActors,readSalesReportInBounds} from './salesReports';

export function splitSalesShift(input:unknown,locationId?:string) {
 if(!locationId||!input||typeof input!=='object'||!Object.hasOwn(input,'shift'))return {period:input,shift:undefined};
 if(Array.isArray(input))throw Error('Periudha nuk është e vlefshme.');
 const {shift,...period}=input as Record<string,unknown>;
 if(typeof shift!=='string'||!Object.hasOwn(SALES_SHIFTS,shift))throw Error('Ndërrimi nuk është i vlefshëm.');
 return {period,shift:shift as SalesShift};
}

export function readLaShiftSales(db:Database.Database,period:FinanceQuery,bounds:{start:string;end:string},
 locationId:string,overall:SalesReport,shift?:SalesShift):ShiftSalesReport {
 const actorArgs=[locationId,...shiftIds];
 const rows=db.prepare(`WITH checkout_actors AS (${laCheckoutActors})
 SELECT a.actorId,COUNT(DISTINCT o.id) AS completedOrders,SUM(i.quantity*i.unit_price_cents) AS salesCents
 FROM checkout_actors a JOIN orders o ON o.id=a.saleId JOIN order_items i ON i.order_id=o.id
 WHERE o.status='CLOSED' AND o.closed_at>=? AND o.closed_at<? AND ${afterSalesReportStart} GROUP BY a.actorId`).all(...actorArgs,bounds.start,bounds.end) as {actorId:string;completedOrders:number;salesCents:number}[];
 const empty={completedOrders:0,salesCents:0};
 const totals:ShiftSalesReport['totals']={morning:empty,afternoon:empty};
 for(const {code,id} of shifts){
  const row=rows.find(item=>item.actorId===id);
  if(row){
   if(!Number.isSafeInteger(row.completedOrders)||!Number.isSafeInteger(row.salesCents))throw Error('Unsafe shift aggregate');
   totals[code]={completedOrders:row.completedOrders,salesCents:row.salesCents};
  }
 }
 const unassigned={completedOrders:overall.summary.completedOrders-totals.morning.completedOrders-totals.afternoon.completedOrders,
  salesCents:overall.summary.salesCents-totals.morning.salesCents-totals.afternoon.salesCents};
 if(!shift)return {totals,unassigned};
 const actorId=shifts.find(item=>item.code===shift)!.id;
 const sales=readSalesReportInBounds(db,period,bounds,{locationId,actorId});
 return {totals,unassigned,selected:{shift,sales}};
}
