import type { SalesReport } from './types';
export const EXPENSE_CATEGORIES = { RENT:'Qiraja', SALARIES:'Pagat', ELECTRICITY:'Rryma', WATER:'Uji', INTERNET:'Interneti', SUPPLIES:'Materialet', MAINTENANCE:'Mirëmbajtja', TRANSPORT:'Transporti', OTHER:'Tjetër' } as const;
export const LOSS_REASONS = { DAMAGED:'I dëmtuar', EXPIRED:'I skaduar', WASTE:'I derdhur / harxhuar', MISSING:'Mungesë në stok', OTHER:'Tjetër' } as const;
export type ExpenseCategory = keyof typeof EXPENSE_CATEGORIES;
export type LossReason = keyof typeof LOSS_REASONS;
export type FinancePeriod = 'TODAY'|'WEEK'|'MONTH'|'CUSTOM'|'ALL';
export const SALES_SHIFTS = {morning:'Ndërrimi paradite',afternoon:'Ndërrimi masdite'} as const;
export type SalesShift = keyof typeof SALES_SHIFTS;
export interface FinanceQuery { period: FinancePeriod; startDate?: string; endDate?: string; shift?: SalesShift }
export interface ShiftSalesTotal { completedOrders:number; salesCents:number }
export interface ShiftSalesReport {
 totals: Record<SalesShift,ShiftSalesTotal>;
 unassigned: ShiftSalesTotal;
 selected?: { shift:SalesShift; sales:SalesReport };
}
export interface ExpenseInput { requestId: string; amountCents: number; category: ExpenseCategory; occurredAt: string; description: string; note?:string; paidFromTill: boolean; expenseId?: string; expectedRevision?: string }
export interface ExpenseRecord { id: string; revisionId: string; amountCents: number; category: ExpenseCategory; occurredAt: string; description: string; note?:string; paidFromTill: boolean|null; createdAt: string; correction: boolean }
export interface LossInput { requestId: string; productId: string; quantity: number; reason: LossReason; note: string }
export interface LossRecord { id: string; productId: string; name: string; quantity: number; reason: LossReason; note: string; unitCostCents: number|null; totalCostCents: number|null; occurredAt: string }
export interface CashInput { requestId:string; openingCents:number; countedCents:number; expectedFingerprint:string; sessionId:string|null; note:string }
export interface CashComponents {cashSalesCents:number;cashExpensesCents:number;supplyCents:number;manualInCents:number;manualOutCents:number}
export interface CashClose extends CashComponents {id:string;sessionId:string;businessDate:string;openingCents:number;expectedCents:number;countedCents:number;differenceCents:number;status:'MATCHED'|'SHORT'|'OVER';createdAt:string;note:string;fingerprint:string}
export interface CashPreview extends CashComponents {sessionId:string|null;startedAt:string|null;openingCents:number;expectedCents:number;fingerprint:string;lastClose:CashClose|null;differenceCents:number|null;varianceStatus:CashClose['status']|null;openOrderCount:number;events:CashEvent[]}
export interface CashMovementInput {requestId:string;direction:'IN'|'OUT';amountCents:number;reason:string;note:string}
export interface CashEvent {id:string;kind:'CASH_SALE_IN'|'OPERATING_EXPENSE_OUT'|'INVENTORY_SUPPLY_OUT'|'MANUAL_CASH_IN'|'MANUAL_CASH_OUT';amountCents:number;reason:string;note:string;createdAt:string}
export interface FinanceReport {sales:SalesReport;shiftSales?:ShiftSalesReport;stockLossCents:number|null;missingLossCosts:number;operatingResultCents:number|null;completeness:'COMPLETE'|'INCOMPLETE_COST_DATA';expenseCategories:{category:ExpenseCategory;amountCents:number}[];expenses:ExpenseRecord[];losses:LossRecord[];closes:CashClose[];expenseCount:number;lossCount:number;closeCount:number;startDate:string;endDate:string}
export function localDate(date=new Date()):string { return `${date.getFullYear()}-${String(date.getMonth()+1).padStart(2,'0')}-${String(date.getDate()).padStart(2,'0')}`; }
export function localDateTime(date=new Date()):string { return `${localDate(date)}T${String(date.getHours()).padStart(2,'0')}:${String(date.getMinutes()).padStart(2,'0')}`; }
export function validDate(value:unknown):value is string { if(typeof value!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(value))return false; const d=new Date(`${value}T12:00:00`);return Number.isFinite(d.getTime())&&localDate(d)===value&&value>='2000-01-01'&&value<='2100-12-31'; }
export function dateBounds(startDate:string,endDate:string) { if(!validDate(startDate)||!validDate(endDate)||startDate>endDate)throw Error('Zgjidh një periudhë të vlefshme.'); const start=new Date(`${startDate}T00:00:00`),end=new Date(`${endDate}T00:00:00`);end.setDate(end.getDate()+1);return {start:start.toISOString(),end:end.toISOString(),startDate,endDate,endDateExclusive:localDate(end)}; }
export function financeBounds(input:unknown,now=new Date()) { if(!input||typeof input!=='object'||Array.isArray(input))throw Error('Periudha nuk është e vlefshme.');const q=input as Record<string,unknown>;if(Object.keys(q).some(k=>!['period','startDate','endDate'].includes(k)))throw Error('Periudha nuk është e vlefshme.');if(q.period==='ALL')return {start:'',end:'9999',startDate:'',endDate:'',endDateExclusive:'9999'}; if(q.period==='CUSTOM')return dateBounds(q.startDate as string,q.endDate as string);if(!['TODAY','WEEK','MONTH'].includes(q.period as string))throw Error('Periudha nuk është e vlefshme.');const start=new Date(now);if(q.period==='WEEK')start.setDate(start.getDate()-((start.getDay()+6)%7));if(q.period==='MONTH')start.setDate(1);return dateBounds(localDate(start),localDate(now)); }
