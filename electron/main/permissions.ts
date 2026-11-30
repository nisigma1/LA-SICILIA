import {IPC,DATA_IPC,FINANCE_IPC,RESERVATION_IPC,POSITION_CONTEXT_IPC,SUBMIT_DRAFT_IPC,MENU_IMPORT_IPC} from '../../src/types/api';
import {LAYOUT_IPC} from '../../src/domain/layout';

export const PERMISSIONS=['tables.read','orders.read','orders.write','checkout.cash','catalog.read','catalog.metadata.write','catalog.price.write','catalog.cost.write','catalog.cost.read','stock.policy.write','stock.supply','stock.loss','cash.supply','reports.financial.read','expenses.write','expenses.read','cash.manage','cash.owner','reservations.manage','floor.publish','settings.read','settings.manage','diagnostics.read','diagnostics.export','backup.export','backup.restore','printer.manage','receipt.copy','receipt.state','receipt.retry','receipt.queue'] as const;
export const STAFF_PERMISSIONS=['staff.read','staff.create','staff.policy','staff.credentials','security.audit.read','staff.upgrade'] as const;
export type Permission=typeof PERMISSIONS[number]|typeof STAFF_PERMISSIONS[number];
export function knownPermission(value:unknown):value is Permission{return typeof value==='string'&&([...PERMISSIONS,...STAFF_PERMISSIONS] as readonly string[]).includes(value);}
export interface IpcPolicy {readonly count:0|1;readonly classification:'operator-protected'|'privileged'|'system/recovery';readonly permissions:readonly Permission[]}
const operator=(count:0|1,...permissions:Permission[]):IpcPolicy=>Object.freeze({count,classification:'operator-protected',permissions:Object.freeze(permissions)});
const privileged=(count:0|1,...permissions:Permission[]):IpcPolicy=>Object.freeze({count,classification:'privileged',permissions:Object.freeze(permissions)});
// Deliberately no generic handler, wildcard role or unclassified-action fallback.
export const IPC_POLICY:Readonly<Record<string,IpcPolicy>>=Object.freeze({
 [LAYOUT_IPC.read]:operator(0,'tables.read'),[LAYOUT_IPC.publish]:privileged(1,'floor.publish'),
 [POSITION_CONTEXT_IPC]:operator(0,'tables.read'),[IPC.tables]:operator(0,'tables.read'),
 [IPC.getOrder]:operator(1,'orders.read'),[IPC.addProduct]:operator(1,'orders.write'),[IPC.incrementItem]:operator(1,'orders.write'),[IPC.decrementItem]:operator(1,'orders.write'),[IPC.removeItem]:operator(1,'orders.write'),[IPC.completeOrder]:operator(1,'checkout.cash'),
 [IPC.products]:operator(0,'catalog.read'),
 // This is an existing FULL replacement DTO, not a price-only patch. Require
 // every write capability even for supplied values that happen to be unchanged.
 [IPC.updateProduct]:privileged(1,'catalog.metadata.write','catalog.price.write','catalog.cost.write','stock.policy.write'),
 [IPC.addSupply]:privileged(1,'stock.supply'),
 [IPC.settings]:operator(0,'settings.read'),['fox:settings:business-name']:privileged(1,'settings.manage'),
 [IPC.salesReport]:privileged(1,'reports.financial.read'),[IPC.reports]:privileged(0,'reports.financial.read'),
 [FINANCE_IPC.report]:privileged(1,'reports.financial.read'),[FINANCE_IPC.expense]:privileged(1,'expenses.write'),[FINANCE_IPC.history]:privileged(1,'expenses.read'),[FINANCE_IPC.loss]:privileged(1,'stock.loss'),[FINANCE_IPC.preview]:privileged(1,'cash.manage'),[FINANCE_IPC.close]:privileged(1,'cash.manage'),[FINANCE_IPC.movement]:privileged(1,'cash.owner'),
 [RESERVATION_IPC.reserve]:operator(1,'reservations.manage'),[RESERVATION_IPC.arrive]:operator(1,'reservations.manage'),[RESERVATION_IPC.cancel]:operator(1,'reservations.manage'),
 [DATA_IPC.diagnostics]:privileged(0,'diagnostics.read'),[DATA_IPC.copy]:privileged(0,'diagnostics.export'),[DATA_IPC.backup]:privileged(0,'backup.export'),[DATA_IPC.restore]:privileged(0,'backup.restore'),
 [DATA_IPC.error]:Object.freeze({count:1,classification:'system/recovery',permissions:Object.freeze([])}),
 [IPC.receiptPrinters]:privileged(0,'printer.manage'),[IPC.receiptSettings]:privileged(0,'printer.manage'),[IPC.receiptSaveSettings]:privileged(1,'printer.manage'),[IPC.receiptTest]:privileged(0,'printer.manage'),[IPC.receiptCopy]:operator(1,'receipt.copy'),[IPC.receiptState]:operator(1,'receipt.state'),[IPC.receiptRetry]:privileged(1,'receipt.retry'),[IPC.receiptJobs]:privileged(0,'receipt.queue'),
});
export const GOVERNANCE_POLICY:Readonly<Record<string,IpcPolicy>>=Object.freeze({
 'fox:staff:roster':privileged(0,'staff.read'),'fox:staff:change':privileged(1,'staff.read'),
 'fox:staff:audit':privileged(0,'security.audit.read'),'fox:staff:upgrade':privileged(0,'staff.upgrade'),
});
// QA catalog extension: preserve the existing 40-channel operational registry.
export const CATALOG_CREATION_POLICY:Readonly<Record<string,IpcPolicy>>=Object.freeze({
 'fox:onboarding:status':privileged(0,'settings.manage'),
 'fox:onboarding:complete':privileged(1,'settings.manage'),
 'fox:categories:upgrade':privileged(0,'staff.upgrade'),
 'fox:categories:list':operator(0,'catalog.read'),
 'fox:categories:change':privileged(1,'catalog.metadata.write'),
 'fox:products:create':privileged(1,'catalog.metadata.write','catalog.price.write','catalog.cost.write','stock.policy.write'),
 'fox:products:creation-categories':operator(0,'catalog.read'),
});
const PORTABLE_BACKUP_POLICY=privileged(0,'backup.export');
const MENU_IMPORT_POLICY=privileged(1,'catalog.metadata.write','catalog.price.write','catalog.cost.write','stock.policy.write');
const SUBMIT_DRAFT_POLICY=operator(1,'orders.read','orders.write');
const RESTART_SALES_REPORTS_POLICY=privileged(0,'settings.manage','reports.financial.read');
export function ipcPolicy(channel:string):IpcPolicy|undefined{return channel===IPC.restartSalesReports?RESTART_SALES_REPORTS_POLICY:channel===DATA_IPC.backupPortable?PORTABLE_BACKUP_POLICY:channel===MENU_IMPORT_IPC?MENU_IMPORT_POLICY:channel===SUBMIT_DRAFT_IPC?SUBMIT_DRAFT_POLICY:Object.hasOwn(IPC_POLICY,channel)?IPC_POLICY[channel]:Object.hasOwn(GOVERNANCE_POLICY,channel)?GOVERNANCE_POLICY[channel]:Object.hasOwn(CATALOG_CREATION_POLICY,channel)?CATALOG_CREATION_POLICY[channel]:undefined;}

// Frozen pilot surface, intentionally NOT derived from the evolving registry.
// Adding a future classified commercial action must not grant legacy access.
export const LEGACY_V6_CHANNELS:readonly string[]=Object.freeze([
 'fox:layout:read','fox:layout:publish','fox:tables:context','fox:tables:list',
 'fox:orders:get-for-table','fox:orders:add-product','fox:orders:increment-item','fox:orders:decrement-item','fox:orders:remove-item','fox:orders:complete',
 'fox:products:list','fox:products:update','fox:inventory:add-supply','fox:settings:get','fox:settings:business-name','fox:reports:sales','fox:reports:summary',
 'fox:finance:report','fox:finance:expense','fox:finance:expense-history','fox:finance:loss','fox:finance:cash-preview','fox:finance:cash-close','fox:finance:cash-movement',
 'fox:reservations:reserve','fox:reservations:arrive','fox:reservations:cancel',
 'fox:data:diagnostics','fox:data:copy-diagnostics','fox:data:backup','fox:data:restore','fox:data:renderer-error',
 'fox:receipts:printers','fox:receipts:settings','fox:receipts:save-settings','fox:receipts:test','fox:receipts:copy','fox:receipts:state','fox:receipts:retry','fox:receipts:jobs',
]);
