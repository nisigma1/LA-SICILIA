import { contextBridge, ipcRenderer } from 'electron';
import { IPC, DATA_IPC, FINANCE_IPC, RESERVATION_IPC,POSITION_CONTEXT_IPC, SUBMIT_DRAFT_IPC, MENU_IMPORT_IPC, type FoxApi } from '../../src/types/api';
import {LAYOUT_IPC} from '../../src/domain/layout';
import {LA_SHIFT_ENROLL_IPC,STAFF_IPC} from '../../src/domain/staff';
import {GOVERNANCE_IPC} from '../../src/domain/governance';
import {ONBOARDING_IPC} from '../../src/domain/onboarding';
import {ACTIVATION_QA_IPC} from '../../src/domain/activationQa';
declare const FOX_RELEASE:boolean;
declare const LA_OFFLINE_EDITION:boolean;
declare const LA_RECEIPT_PRINTING:boolean;
const offline=typeof LA_OFFLINE_EDITION!=='undefined'&&LA_OFFLINE_EDITION&&process.argv.includes('--la-offline');
const api: FoxApi = {
  ...(offline?{laOffline:true as const}:{}),
  ...(offline&&typeof LA_RECEIPT_PRINTING!=='undefined'&&LA_RECEIPT_PRINTING?{laReceiptPrinting:true as const}:{}),
  layout:{read:()=>ipcRenderer.invoke(LAYOUT_IPC.read),publish:input=>ipcRenderer.invoke(LAYOUT_IPC.publish,input)},
  reservations: { reserve: input => ipcRenderer.invoke(RESERVATION_IPC.reserve,input), arrive: input => ipcRenderer.invoke(RESERVATION_IPC.arrive,input), cancel: input => ipcRenderer.invoke(RESERVATION_IPC.cancel,input) },
  finance:{recordCashMovement:input=>ipcRenderer.invoke(FINANCE_IPC.movement,input),report:input=>ipcRenderer.invoke(FINANCE_IPC.report,input),saveExpense:input=>ipcRenderer.invoke(FINANCE_IPC.expense,input),expenseHistory:id=>ipcRenderer.invoke(FINANCE_IPC.history,id),recordLoss:input=>ipcRenderer.invoke(FINANCE_IPC.loss,input),cashPreview:input=>ipcRenderer.invoke(FINANCE_IPC.preview,input),closeCash:input=>ipcRenderer.invoke(FINANCE_IPC.close,input)},
  data: { diagnostics:()=>ipcRenderer.invoke(DATA_IPC.diagnostics),copyDiagnostics:()=>ipcRenderer.invoke(DATA_IPC.copy),backup:()=>ipcRenderer.invoke(DATA_IPC.backup),restore:()=>ipcRenderer.invoke(DATA_IPC.restore),rendererError:input=>ipcRenderer.invoke(DATA_IPC.error,input) },
  tables: { list: () => ipcRenderer.invoke(IPC.tables),context:()=>ipcRenderer.invoke(POSITION_CONTEXT_IPC) },
  orders: {
    completeOrder: input => ipcRenderer.invoke(IPC.completeOrder, input),
    getForTable: tableId => ipcRenderer.invoke(IPC.getOrder, tableId),
    addProduct: input => ipcRenderer.invoke(IPC.addProduct, input),
    incrementItem: input => ipcRenderer.invoke(IPC.incrementItem, input),
    decrementItem: input => ipcRenderer.invoke(IPC.decrementItem, input),
    removeItem: input => ipcRenderer.invoke(IPC.removeItem, input),
  },
  products: { list: () => ipcRenderer.invoke(IPC.products), update: input => ipcRenderer.invoke(IPC.updateProduct, input) },
  inventory: { addSupply: input => ipcRenderer.invoke(IPC.addSupply, input) },
  settings: { get: () => ipcRenderer.invoke(IPC.settings), updateBusinessName: input => ipcRenderer.invoke('fox:settings:business-name',input) },
  receipts: {
    listPrinters: () => ipcRenderer.invoke(IPC.receiptPrinters),
    getSettings: () => ipcRenderer.invoke(IPC.receiptSettings),
    saveSettings: input => ipcRenderer.invoke(IPC.receiptSaveSettings,input),
    testPrint: () => ipcRenderer.invoke(IPC.receiptTest),
    printCopy: input => ipcRenderer.invoke(IPC.receiptCopy,input),
    retry: jobId => ipcRenderer.invoke(IPC.receiptRetry,jobId),
    getState: saleId => ipcRenderer.invoke(IPC.receiptState,saleId),
    recentJobs: () => ipcRenderer.invoke(IPC.receiptJobs),
  },
  reports: { getSalesReport: period => ipcRenderer.invoke(IPC.salesReport, period), getSummary: () => ipcRenderer.invoke(IPC.reports) },
};
if(offline){
  api.data.backupPortable=()=>ipcRenderer.invoke(DATA_IPC.backupPortable);
  api.reports.restartSales=()=>ipcRenderer.invoke(IPC.restartSalesReports);
}
if(offline||!FOX_RELEASE&&process.argv.includes('--fox-staff-qa'))api.staff={...(offline?{enrollShifts:input=>ipcRenderer.invoke(LA_SHIFT_ENROLL_IPC,input)}:{}),status:()=>ipcRenderer.invoke(STAFF_IPC.status),list:()=>ipcRenderer.invoke(STAFF_IPC.list),login:input=>ipcRenderer.invoke(STAFF_IPC.login,input),logout:()=>ipcRenderer.invoke(STAFF_IPC.logout)};
if(!offline&&!FOX_RELEASE&&process.argv.includes('--fox-governance-qa'))api.governance={list:()=>ipcRenderer.invoke(GOVERNANCE_IPC.list),change:input=>ipcRenderer.invoke(GOVERNANCE_IPC.change,input),audit:()=>ipcRenderer.invoke(GOVERNANCE_IPC.audit)};
if(offline||!FOX_RELEASE&&process.argv.includes('--fox-governance-qa'))api.products.create=input=>ipcRenderer.invoke('fox:products:create',input);
if(offline||!FOX_RELEASE&&process.argv.includes('--fox-governance-qa'))api.products.creationCategories=()=>ipcRenderer.invoke('fox:products:creation-categories');
if(offline||!FOX_RELEASE&&process.argv.includes('--fox-categories-qa'))api.categories={list:()=>ipcRenderer.invoke('fox:categories:list'),change:input=>ipcRenderer.invoke('fox:categories:change',input)};
if(!FOX_RELEASE&&process.argv.includes('--fox-onboarding-qa'))api.onboarding={status:()=>ipcRenderer.invoke(ONBOARDING_IPC.status),complete:input=>ipcRenderer.invoke(ONBOARDING_IPC.complete,input)};
if(offline||!FOX_RELEASE&&process.argv.includes('--la-sicilia')){
  api.orders.submitDraft=input=>ipcRenderer.invoke(SUBMIT_DRAFT_IPC,input);
  api.products.importMenu=input=>ipcRenderer.invoke(MENU_IMPORT_IPC,input);
}
contextBridge.exposeInMainWorld('fox', api);
if(!FOX_RELEASE&&process.argv.includes('--fox-license-qa'))contextBridge.exposeInMainWorld('foxLicenseQa',Object.freeze({status:()=>ipcRenderer.invoke('fox:qa:entitlement:status')}));
if(!FOX_RELEASE&&process.argv.includes('--fox-activation-qa'))contextBridge.exposeInMainWorld('foxActivationQa',Object.freeze({status:()=>ipcRenderer.invoke(ACTIVATION_QA_IPC)}));
if(!FOX_RELEASE&&process.argv.includes('--fox-provisioning-qa'))contextBridge.exposeInMainWorld('foxProvisioningQa',Object.freeze({status:()=>ipcRenderer.invoke('fox:qa:provisioning:status'),setup:(input:unknown)=>ipcRenderer.invoke('fox:qa:provisioning:setup',input),resume:()=>ipcRenderer.invoke('fox:qa:provisioning:resume'),openLogin:()=>ipcRenderer.invoke('fox:qa:provisioning:open-login')}));
