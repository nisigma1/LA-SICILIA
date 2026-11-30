import { ipcMain, type BrowserWindow } from 'electron';
import type { createCheckoutService } from '../database/checkout';
import { IPC, DATA_IPC, FINANCE_IPC, RESERVATION_IPC,POSITION_CONTEXT_IPC,SUBMIT_DRAFT_IPC,MENU_IMPORT_IPC } from '../../src/types/api';
import type { createReservationService } from '../database/reservations';
import type {createFinanceService} from '../database/finance';
import type {DataProtectionService} from '../main/dataProtection';
import {logError} from '../main/logging';
import type { createRepositories } from '../database/repositories';
import type { createConfigurationService } from '../database/configuration';
import type { createOrderService } from '../database/orders';
import type { ReceiptService, PrintManager } from '../receipts/manager';
import type {OperationalRequestGuard} from '../main/localOperationalContext';
import type {createLayoutService} from '../database/layout';
import {LAYOUT_IPC} from '../../src/domain/layout';
import {ipcPolicy} from '../main/permissions';
import {withAuthority,projectCatalog,type Authorization} from '../main/authorization';
import {createCategoryService} from '../database/categories';
import {createOnboardingService} from '../database/onboarding';
import {ONBOARDING_IPC} from '../../src/domain/onboarding';
import {createMenuImport} from '../database/menuImport';
import {laSiciliaVariant} from '../main/laSicilia';
export function registerIpc(window: BrowserWindow, repositories: ReturnType<typeof createRepositories>, configuration: ReturnType<typeof createConfigurationService>, orders: ReturnType<typeof createOrderService>, checkout: ReturnType<typeof createCheckoutService>, receipts: ReceiptService, printManager: PrintManager, data?:DataProtectionService, finance?:ReturnType<typeof createFinanceService>, reservations?:ReturnType<typeof createReservationService>,context?:OperationalRequestGuard,layout?:ReturnType<typeof createLayoutService>,authorization?:Authorization,offlineEdition=false,printingEnabled=!offlineEdition): void {
  const handle:typeof ipcMain.handle=(channel,listener)=>ipcMain.handle(channel,(event,...args:unknown[])=>{
   if(!printingEnabled&&channel.startsWith('fox:receipts:')&&channel!==IPC.receiptState)throw Error('FOX_AUTH_DENIED');
   if(data?.isMaintenance())throw Error('FOX_DATA_MAINTENANCE');
   const execute=()=>{
    if(data?.isMaintenance())throw Error('FOX_DATA_MAINTENANCE');
    const policy=ipcPolicy(channel);
    if(!policy)throw Error('FOX_AUTH_DENIED');
    if(event.sender!==window.webContents||event.senderFrame!==window.webContents.mainFrame||args.length!==policy.count)throw Error('Unauthorized FOX request');
    if(typeof window.webContents.getURL==='function'&&(!event.senderFrame?.url||event.senderFrame.url!==window.webContents.getURL()))throw Error('Unauthorized FOX request');
    if(args.some(arg=>arg&&typeof arg==='object'&&['businessId','locationId','databaseId','databasePath','filename','userDataPath'].some(key=>Object.hasOwn(arg,key))))throw Error('FOX_CONTEXT_RENDERER_SELECTION');
    if(args.some(arg=>arg&&typeof arg==='object'&&['role','userId','operatorId','tenantId','isOwner','isAdmin','session','permissions'].some(key=>Object.hasOwn(arg,key))))throw Error('FOX_AUTH_DENIED');
    if(!authorization)throw Error('FOX_AUTH_DENIED');
    if(context&&authorization.context!==context)throw Error('FOX_AUTH_DENIED');
    const admitted=authorization.admit(channel,args);
    const invoke=()=>withAuthority(admitted,()=>{
      const result=authorization.execute?authorization.execute(channel,args,()=>listener(event,...args)):listener(event,...args);
      if(result&&typeof result.then==='function')return Promise.resolve(result).then(value=>{if(channel!==DATA_IPC.restore||!value||typeof value!=='object'||value.ok!==true)admitted.assertCurrent();return value;});
      return result;
    });
    // Restore retires this handle and relaunches. Its terminal status-only ack
    // must finish; ordinary late data responses still fail the context guard.
    if(context&&channel===DATA_IPC.restore){context.assertActive();return invoke();}
    return context?context.run(invoke):invoke();
   };
   // Admission is synchronous at receipt of IPC, not deferred until a later
   // microtask that could inherit the next operator's capabilities.
   if(channel.startsWith('fox:receipts:')){try{return Promise.resolve(execute());}catch(error){return Promise.reject(error);}}
   return execute();
  });
  if(offlineEdition)handle(IPC.restartSalesReports,()=>repositories.restartSalesReports());
  if(layout)for(const [channel,count,action] of [[LAYOUT_IPC.read,0,()=>layout.snapshot()],[LAYOUT_IPC.publish,1,(input:unknown)=>layout.publish(input)]] as const)handle(channel,(event,...args:unknown[])=>{
    if(event.sender!==window.webContents||event.senderFrame!==window.webContents.mainFrame||args.length!==count)throw Error('Unauthorized FOX request');
    return action(args[0]);
  });
  if (reservations) for (const [channel,action] of [[RESERVATION_IPC.reserve,reservations.reserve],[RESERVATION_IPC.arrive,reservations.arrive],[RESERVATION_IPC.cancel,reservations.cancel]] as const) handle(channel,(event,...args:unknown[])=>{
    if(event.sender!==window.webContents||event.senderFrame!==window.webContents.mainFrame||args.length!==1)throw Error('Unauthorized FOX request');
    try { return action(args[0]); } catch(error) { logError('RESERVATION_IPC',error); return {ok:false,errors:{form:'Rezervimi nuk u konfirmua. Rifresko tavolinën.'},message:'Rezervimi nuk u konfirmua. Rifresko tavolinën.'}; }
  });
  if(finance)for(const [channel,action] of [[FINANCE_IPC.report,finance.report],[FINANCE_IPC.expense,finance.saveExpense],[FINANCE_IPC.history,finance.expenseHistory],[FINANCE_IPC.loss,finance.recordLoss],[FINANCE_IPC.preview,finance.cashPreview],[FINANCE_IPC.close,finance.closeCash],[FINANCE_IPC.movement,finance.recordCashMovement]] as const)handle(channel,(event,...args:unknown[])=>{
    if(event.sender!==window.webContents||event.senderFrame!==window.webContents.mainFrame||args.length!==1)throw Error('Unauthorized FOX request');
    try{return action(args[0]);}catch(error){logError('FINANCE_IPC',error);throw Error('Të dhënat financiare nuk mund të lexohen. Kontrollo periudhën dhe provo përsëri.');}
  });
  if(data)for(const [channel,count,action] of [
    [DATA_IPC.diagnostics,0,()=>data.diagnostics()],[DATA_IPC.copy,0,()=>data.copyDiagnostics()],
    ...(offlineEdition?[[DATA_IPC.backupPortable,0,()=>data.backupPortable()]] as const:[]),
    [DATA_IPC.backup,0,()=>data.backup()],[DATA_IPC.restore,0,()=>data.restore()],
    [DATA_IPC.error,1,(input:unknown)=>data.rendererError(input)],
  ] as const)handle(channel,(event,...args:unknown[])=>{
    if(event.sender!==window.webContents||event.senderFrame!==window.webContents.mainFrame||args.length!==count)throw Error('Unauthorized FOX request');
    try{return action(args[0]);}catch(error){logError('DATA_IPC',error);throw Error('Diagnostika nuk mund të lexohet.');}
  });
  for (const [channel,count,handler] of [
    [IPC.receiptPrinters,0,()=>receipts.listPrinters()], [IPC.receiptSettings,0,()=>receipts.getSettings()],
    [IPC.receiptJobs,0,()=>receipts.recentJobs()], [IPC.receiptTest,0,()=>receipts.testPrint()],
    [IPC.receiptSaveSettings,1,(input:unknown)=>receipts.saveSettings(input)],
    [IPC.receiptCopy,1,(input:unknown)=>receipts.copy(input)], [IPC.receiptRetry,1,(input:unknown)=>receipts.retry(input)],
    [IPC.receiptState,1,(input:unknown)=>receipts.state(input)],
  ] as const) {
    handle(channel,async(event,...args:unknown[])=>{
      if(event.sender!==window.webContents||event.senderFrame!==window.webContents.mainFrame||args.length!==count)throw Error('Unauthorized FOX request');
      try{return await handler(args[0]);}catch(error){logError('RECEIPT_IPC',error);throw Error('Kuponët nuk mund të lexohen. Provo përsëri.');}
    });
  }
  const variant=repositories.profile==='dynamic-v11'&&authorization&&context===authorization.context?laSiciliaVariant(authorization.context.database):undefined;
  if(variant==='la-sicilia'&&authorization){
    const importMenu=createMenuImport(authorization.context.database,configuration);
    handle(SUBMIT_DRAFT_IPC,(_event,input)=>orders.submitDraft(input));
    handle(MENU_IMPORT_IPC,(_event,input)=>importMenu(input));
  }
  const handlers = [
    [POSITION_CONTEXT_IPC,()=>({profile:repositories.profile,...(variant?{variant}:{})})],
    [IPC.tables, () => repositories.listTables()], [IPC.products, () => projectCatalog(repositories.listProducts(offlineEdition))],
    [IPC.settings, () => repositories.getSettings()], [IPC.reports, () => repositories.getSummary()],
  ] as const;
  // The QA staff authority owns the role check and atomic audit. No legacy route.
  if((repositories.profile==='dynamic-v10'||repositories.profile==='dynamic-v11')&&(offlineEdition||process.env.NODE_ENV==='test')){
    handle('fox:products:create',(_event,input:unknown)=>projectCatalog(configuration.createProduct(input)));
    handle('fox:products:creation-categories',()=>configuration.creationCategories());
    if(repositories.profile==='dynamic-v11'){
      if(!authorization||!context||authorization.context!==context)throw Error('FOX_AUTH_DENIED');
      const categories=createCategoryService(authorization.context.database,offlineEdition);
      handle('fox:categories:list',()=>categories.list());
      handle('fox:categories:change',(_event,input:unknown)=>categories.change(input));
      const onboarding=createOnboardingService(authorization.context.database);
      handle(ONBOARDING_IPC.status,()=>onboarding.status());
      handle(ONBOARDING_IPC.complete,(_event,input:unknown)=>onboarding.complete(input));
    }
  }
  for (const [channel, handler] of handlers) {
    handle(channel, (event, ...args: unknown[]) => {
      if (event.sender !== window.webContents || event.senderFrame !== window.webContents.mainFrame || args.length) {
        throw new Error('Unauthorized FOX request');
      }
      try { return handler(); }
      catch (error) { logError('READ_IPC',error); throw new Error('Të dhënat nuk mund të lexohen.'); }
    });
  }
  handle(IPC.completeOrder, (event, ...args: unknown[]) => {
    if (event.sender !== window.webContents || event.senderFrame !== window.webContents.mainFrame || args.length !== 1) throw new Error('Unauthorized FOX request');
    const result=checkout.completeOrder(args[0]);
    if(result.ok&&printingEnabled)printManager.kick();
    return result;
  });
  handle('fox:settings:business-name',(event,...args:unknown[])=>{
    if(event.sender!==window.webContents||event.senderFrame!==window.webContents.mainFrame||args.length!==1)throw Error('Unauthorized FOX request');
    try{return configuration.updateBusinessName(args[0]);}
    catch(error){logError('BUSINESS_SETTINGS',error);return {ok:false,errors:{form:'Emri nuk u ruajt. Provo përsëri.'},message:'Emri nuk u ruajt. Provo përsëri.'};}
  });
  handle(IPC.salesReport, (event, ...args: unknown[]) => {
    if (event.sender !== window.webContents || event.senderFrame !== window.webContents.mainFrame || args.length !== 1) throw new Error('Unauthorized FOX request');
    try { return repositories.getSalesReport(args[0]); }
    catch (error) { logError('REPORT_IPC',error); throw new Error('Raporti nuk mund të lexohet. Provo përsëri.'); }
  });
  handle(IPC.getOrder, (event, ...args: unknown[]) => {
    if (event.sender !== window.webContents || event.senderFrame !== window.webContents.mainFrame || args.length !== 1) throw new Error('Unauthorized FOX request');
    try { return orders.getForTable(args[0]); }
    catch (error) { logError('ORDER_IPC',error); throw new Error('Porosia nuk mund të lexohet. Provo përsëri.'); }
  });
  for (const [channel, handler] of [[IPC.updateProduct, configuration.updateProduct], [IPC.addSupply, configuration.addSupply], [IPC.addProduct, orders.addProduct], [IPC.incrementItem, orders.incrementItem], [IPC.decrementItem, orders.decrementItem], [IPC.removeItem, orders.removeItem]] as const) {
    handle(channel, (event, ...args: unknown[]) => {
      if (event.sender !== window.webContents || event.senderFrame !== window.webContents.mainFrame || args.length !== 1) throw new Error('Unauthorized FOX request');
      try { return projectCatalog(handler(args[0])); }
      catch (error) {
        logError('MUTATION_IPC',error);
        return { ok: false, errors: { form: 'Ndryshimet nuk u ruajtën. Provo përsëri.' }, message: 'Ndryshimet nuk u ruajtën.' };
      }
    });
  }
}
