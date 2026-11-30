import type { CompleteOrderRequest, CheckoutResult, ReportPeriod, SalesReport, TableSummary, OrderWorkspace, SubmitOrderDraft, AddOrderProduct, OrderItemCommand, CatalogProduct, ReportSummary, Settings } from '../domain/types';
import type { MutationResult, ProductArchive, ProductCreate, ProductUpdate, SupplyRequest } from '../domain/configuration';
import type { Printer, ReceiptSettings, ReceiptSettingsInput, ReceiptSettingsResult, ReceiptAction, ReceiptResult, PrintJob, ReceiptState } from '../domain/receipts';
import type {DataDiagnostics,DataActionResult} from '../domain/protection';
import type {FinanceQuery,FinanceReport,ExpenseInput,ExpenseRecord,LossInput,LossRecord,CashInput,CashClose,CashPreview,CashMovementInput,CashEvent} from '../domain/finance';
import type { ReserveTableInput, ResolveReservationInput } from '../domain/reservations';
export const RESERVATION_IPC = { reserve: 'fox:reservations:reserve', arrive: 'fox:reservations:arrive', cancel: 'fox:reservations:cancel' } as const;
export const FINANCE_IPC={report:'fox:finance:report',expense:'fox:finance:expense',history:'fox:finance:expense-history',loss:'fox:finance:loss',preview:'fox:finance:cash-preview',close:'fox:finance:cash-close',movement:'fox:finance:cash-movement'} as const;
export const DATA_IPC={diagnostics:'fox:data:diagnostics',copy:'fox:data:copy-diagnostics',backup:'fox:data:backup',backupPortable:'fox:data:backup-portable',restore:'fox:data:restore',error:'fox:data:renderer-error'} as const;
export interface MenuImportRequest {requestId:string;items:{name:string;categoryId:string;sellingPriceCents:number|null}[]}
export const MENU_IMPORT_IPC='fox:products:import-menu' as const;
export const SUBMIT_DRAFT_IPC='fox:orders:submit-draft' as const;
export const POSITION_CONTEXT_IPC='fox:tables:context' as const;
export interface FoxApi {
  readonly laOffline?:true;
  readonly laReceiptPrinting?:true;
  onboarding?:import('../domain/onboarding').OnboardingApi;
  categories?:{list():Promise<import('../domain/categories').ManagedCategory[]>;change(input:import('../domain/categories').CategoryChange):Promise<MutationResult<import('../domain/categories').ManagedCategory>>};
  staff?:import('../domain/staff').StaffApi;
  governance?:import('../domain/governance').GovernanceApi;
  layout?: {read():Promise<import('../domain/layout').LayoutRead>;publish(input:import('../domain/layout').LayoutPublish):Promise<import('../domain/layout').LayoutResult>};
  reservations: { reserve(input: ReserveTableInput): Promise<MutationResult<OrderWorkspace>>; arrive(input: ResolveReservationInput): Promise<MutationResult<OrderWorkspace>>; cancel(input: ResolveReservationInput): Promise<MutationResult<OrderWorkspace>> };
  finance:{ report(input:FinanceQuery):Promise<FinanceReport>; saveExpense(input:ExpenseInput):Promise<MutationResult<ExpenseRecord>>; expenseHistory(id:string):Promise<ExpenseRecord[]>; recordLoss(input:LossInput):Promise<MutationResult<LossRecord>>; recordCashMovement(input:CashMovementInput):Promise<MutationResult<CashEvent>>; cashPreview(input:{openingCents:number;countedCents?:number}):Promise<CashPreview>; closeCash(input:CashInput):Promise<MutationResult<CashClose>> };
  data: { diagnostics():Promise<DataDiagnostics>; copyDiagnostics():Promise<DataActionResult>; backup():Promise<DataActionResult>; backupPortable?():Promise<DataActionResult>; restore():Promise<DataActionResult>; rendererError(input:'RENDERER_FAILURE'):Promise<DataActionResult> };
  tables: { list(): Promise<TableSummary[]>; context?():Promise<{profile:'legacy-v6'|'dynamic-v7'|'dynamic-v8'|'dynamic-v9'|'dynamic-v10'|'dynamic-v11';variant?:'la-sicilia'}> };
  orders: {
    submitDraft?(input: SubmitOrderDraft): Promise<MutationResult<OrderWorkspace>>;
    completeOrder(input: CompleteOrderRequest): Promise<CheckoutResult>;
    getForTable(tableId: string): Promise<OrderWorkspace>;
    addProduct(input: AddOrderProduct): Promise<MutationResult<OrderWorkspace>>;
    incrementItem(input: OrderItemCommand): Promise<MutationResult<OrderWorkspace>>;
    decrementItem(input: OrderItemCommand): Promise<MutationResult<OrderWorkspace>>;
    removeItem(input: OrderItemCommand): Promise<MutationResult<OrderWorkspace>>;
  };
  products: { importMenu?(input:MenuImportRequest):Promise<MutationResult<{count:number}>>; list(): Promise<CatalogProduct[]>; update(input: ProductUpdate | ProductArchive): Promise<MutationResult<CatalogProduct>>; create?(input: ProductCreate): Promise<MutationResult<CatalogProduct>>; creationCategories?():Promise<import('../domain/types').Category[]> };
  inventory: { addSupply(input: SupplyRequest): Promise<MutationResult<CatalogProduct>> };
  settings: { get(): Promise<Settings>; updateBusinessName(input:{businessName:string}):Promise<MutationResult<Settings>> };
  receipts: {
    listPrinters(): Promise<ReceiptResult<Printer[]>>;
    getSettings(): Promise<ReceiptSettings>;
    saveSettings(input: ReceiptSettingsInput): Promise<ReceiptSettingsResult>;
    testPrint(): Promise<ReceiptResult<PrintJob>>;
    printCopy(input: ReceiptAction): Promise<ReceiptResult<PrintJob>>;
    retry(jobId: string): Promise<ReceiptResult<PrintJob>>;
    getState(saleId: string): Promise<ReceiptResult<ReceiptState>>;
    recentJobs(): Promise<PrintJob[]>;
  };
  reports: { restartSales?(): Promise<void>; getSalesReport(period: ReportPeriod): Promise<SalesReport>; getSummary(): Promise<ReportSummary> };
}
export const IPC = { receiptPrinters: 'fox:receipts:printers', receiptSettings: 'fox:receipts:settings', receiptSaveSettings: 'fox:receipts:save-settings', receiptTest: 'fox:receipts:test', receiptCopy: 'fox:receipts:copy', receiptRetry: 'fox:receipts:retry', receiptState: 'fox:receipts:state', receiptJobs: 'fox:receipts:jobs', completeOrder: 'fox:orders:complete', salesReport: 'fox:reports:sales', restartSalesReports: 'fox:reports:restart-sales', tables: 'fox:tables:list', products: 'fox:products:list', settings: 'fox:settings:get', reports: 'fox:reports:summary', updateProduct: 'fox:products:update', addSupply: 'fox:inventory:add-supply', getOrder: 'fox:orders:get-for-table', addProduct: 'fox:orders:add-product', incrementItem: 'fox:orders:increment-item', decrementItem: 'fox:orders:decrement-item', removeItem: 'fox:orders:remove-item' } as const;
