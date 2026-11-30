import type Database from 'better-sqlite3';
import {IPC} from '../../src/types/api';
import {salesReportStartKey} from '../database/salesReports';
import {productArchivePrefix} from '../database/repositories';
/** Main-created numeric projections only; never serialize an IPC payload. */
export function operationProjection(db:Database.Database,channel:string,args:readonly unknown[]):object {
 const row=args[0]&&typeof args[0]==='object'?args[0] as Record<string,unknown>:undefined;
 const productId=typeof row?.productId==='string'?row.productId:channel==='fox:products:update'&&typeof row?.id==='string'?row.id:undefined;
 const draftTable=channel==='fox:orders:submit-draft'&&typeof row?.tableId==='string'?row.tableId:undefined;
 const openOrder=draftTable?db.prepare("SELECT o.id, COUNT(i.id) AS lines FROM orders o LEFT JOIN order_items i ON i.order_id=o.id WHERE o.table_id=? AND o.status='OPEN' GROUP BY o.id").get(draftTable):undefined;
 const product=productId?db.prepare('SELECT id,selling_price_cents,purchase_cost_cents,track_inventory,active FROM products WHERE id=?').get(productId):undefined;
 const archiveChange=channel==='fox:products:update'&&typeof row?.archive==='boolean'&&productId;
 return {
  completedSales:(db.prepare("SELECT count(*) n FROM orders WHERE status='CLOSED'").get() as {n:number}).n,
  stockUnits:(db.prepare('SELECT COALESCE(sum(quantity),0) n FROM inventory_balances').get() as {n:number}).n,
  expenseCents:(db.prepare('SELECT COALESCE(sum(COALESCE(r.amount_cents,e.amount_cents)),0) n FROM expenses e LEFT JOIN expense_revisions r ON r.expense_id=e.id AND NOT EXISTS(SELECT 1 FROM expense_revisions next WHERE next.previous_revision_id=r.id)').get() as {n:number}).n,
  layoutRevision:(db.prepare("SELECT value FROM settings WHERE key='fox_layout_revision_v1'").get() as {value:string}|undefined)?.value??'0',
  queuedReceiptJobs:(db.prepare("SELECT count(*) n FROM receipt_print_jobs WHERE status IN ('PENDING','SUBMITTING')").get() as {n:number}).n,
  receiptAutoPrint:(db.prepare("SELECT value FROM settings WHERE key='receipt_auto_print'").get() as {value:string}|undefined)?.value==='true',
  ...(channel===IPC.restartSalesReports?{
    salesReportStart:(db.prepare('SELECT value FROM settings WHERE key=?').get(salesReportStartKey) as {value:string}|undefined)?.value??null,
  }:{}),
  ...(draftTable?{order:openOrder??null}:{}),
  ...(channel==='fox:products:import-menu'?{products:(db.prepare('SELECT count(*) n FROM products').get() as {n:number}).n}:{}),
  ...(product?{product}:{}),
  ...(archiveChange?{archived:Boolean(db.prepare('SELECT 1 FROM settings WHERE key=?').get(productArchivePrefix+productId))}:{})
 };
}
export function resourceKind(channel:string):'ORDER'|'PRODUCT'|'STOCK'|'EXPENSE'|'CASH'|'RESERVATION'|'FLOOR'|'BUSINESS'{
 if(channel.includes(':orders:'))return 'ORDER';if(channel.includes(':products:'))return 'PRODUCT';
 if(channel.includes(':inventory:')||channel.endsWith(':loss'))return 'STOCK';if(channel.endsWith(':expense'))return 'EXPENSE';
 if(channel.includes(':finance:'))return 'CASH';if(channel.includes(':reservations:'))return 'RESERVATION';if(channel.includes(':layout:'))return 'FLOOR';return 'BUSINESS';
}
