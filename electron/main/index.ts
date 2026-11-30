import { app, BrowserWindow, dialog, ipcMain, Menu } from 'electron';
import path from 'node:path';
import fs from 'node:fs';
import type Database from 'better-sqlite3';
import {openOperationalContext,type LocalOperationalContext} from './localOperationalContext';
import { createRepositories } from '../database/repositories';
import { createConfigurationService } from '../database/configuration';
import { createCheckoutService } from '../database/checkout';
import { createOrderService } from '../database/orders';
import { createReservationService } from '../database/reservations';
import {createFinanceService} from '../database/finance';
import { registerIpc } from '../ipc/register';
import { verificationDirectory } from '../database/safety';
import { createReceiptRepository } from '../receipts/repository';
import { PrintManager, createReceiptService } from '../receipts/manager';
import { renderLaReceipt } from '../receipts/render';
import { WindowsPrinterAdapter } from '../receipts/windowsAdapter';
import {initializeLogging,logError} from './logging';
import {createDataProtection,type DataProtectionService} from './dataProtection';
import {durableWrite} from '../database/backups';
import {allowedResource} from './security';
import {createLayoutService} from '../database/layout';
import {allowQaLayoutEdit} from './layoutPermission';
import {createAuthorization} from './authorization';
import {laSiciliaVariant} from './laSicilia';
import {admitOfflineFiles,applyOwnerMenuUpdate,clearInterruptedOfflineRecovery,offlineProfileExists,openOfflineContext,setupOpenOfflineProfile} from './laOfflineProfile';
import {ensureOfflineDirectory,resolveOfflineDirectory,restoreOpenOfflineProfile,windowsOfflineProtector} from './laOfflineSetup';
import {ACTIVATION_QA_IPC} from '../../src/domain/activationQa';
import {createLaDesktopUpdate} from './laDesktopUpdate';
import type {LaUpdateConfig} from './laUpdateProtocol';
declare const FOX_RELEASE: boolean;
declare const LA_OFFLINE_EDITION:boolean;
declare const LA_INSTALLER_QA:boolean;
declare const LA_RECEIPT_PRINTING:boolean;
declare const LA_DESKTOP_UPDATE:LaUpdateConfig|null;
const offlineEdition=typeof LA_OFFLINE_EDITION!=='undefined'&&LA_OFFLINE_EDITION;
const laReceiptPrinting=offlineEdition&&typeof LA_RECEIPT_PRINTING!=='undefined'&&LA_RECEIPT_PRINTING;
const printingEnabled=!offlineEdition||laReceiptPrinting;
const installerQa=offlineEdition&&typeof LA_INSTALLER_QA!=='undefined'&&LA_INSTALLER_QA;

app.setName('LA SICILIA MALERA POS');
if(process.platform==='win32')app.setAppUserModelId('com.malerastudio.lasicilia.pos');
const qaDirectory=offlineEdition||FOX_RELEASE||app.isPackaged?undefined:verificationDirectory(app.getPath('userData'),process.env);
const offlineDirectory=offlineEdition?resolveOfflineDirectory(app.getPath('appData'),installerQa,process.env.LA_INSTALLER_QA_ROOT):undefined;
if(offlineDirectory){ensureOfflineDirectory(offlineDirectory);app.setPath('userData',path.join(path.dirname(offlineDirectory),'LA-runtime'));}
else if(qaDirectory)app.setPath('userData',qaDirectory);
let database: Database.Database | undefined;
let operational:LocalOperationalContext|undefined;
let printManager: PrintManager | undefined;
let mainWindow: BrowserWindow | undefined;
let protection:DataProtectionService|undefined;
let staff:ReturnType<typeof import('../security/staffSession').openQaStaff>|undefined;
let waitingToQuit=false;
let provisionedLicense:Awaited<ReturnType<typeof import('../security/offlineEntitlement').createQaEntitlementAuthority>>|undefined;
async function start() {
  if(offlineDirectory){
    const protector=windowsOfflineProtector();
    if(!offlineProfileExists(offlineDirectory)){
      if(process.argv.includes('--restore-la-sicilia')){
        if(!await restoreOpenOfflineProfile(offlineDirectory,protector)){app.quit();return;}
      }else setupOpenOfflineProfile(offlineDirectory,protector);
    }
    operational=openOfflineContext(admitOfflineFiles(offlineDirectory,protector));
    applyOwnerMenuUpdate(operational);
  }
  const userData = app.getPath('userData');
  // v11 custody and device authority remain gated. Never open or initialize an interactive legacy DB.
  if(!offlineEdition&&(FOX_RELEASE||app.isPackaged||!qaDirectory))throw Error('LA_SICILIA_PRODUCTION_PROVISIONING_REQUIRED');
  fs.mkdirSync(userData, { recursive: true });
  if(!FOX_RELEASE&&!app.isPackaged&&qaDirectory&&fs.existsSync(path.join(userData,'fox-recovered-qa.json'))){const module=await import('./qaProvisioning'),opened=await module.openVerifiedRecoveryQa(userData);operational=opened.context;provisionedLicense=opened.license;}
  if(!FOX_RELEASE&&!app.isPackaged&&qaDirectory&&(process.env.FOX_VERIFY_PROVISIONING_QA==='1'||fs.existsSync(path.join(userData,'fox-provisioned-qa.json')))){
    const module=await import('./qaProvisioning');if(fs.existsSync(path.join(userData,'fox-provisioned-qa.json'))){const opened=await module.openVerifiedProvisioningQa(userData);operational=opened.context;provisionedLicense=opened.license;}else{await module.showQaProvisioning(userData);return;}
  }
  if(printingEnabled)initializeLogging(userData);
  const identityFile=path.join(userData,'fox-data-identity.json');
  if(!FOX_RELEASE&&!app.isPackaged&&qaDirectory&&fs.existsSync(path.join(userData,'fox-governance-upgrade.json')))await(await import('../security/governanceUpgrade')).recoverQaGovernance(userData);
  if(!FOX_RELEASE&&!app.isPackaged&&qaDirectory&&(fs.existsSync(path.join(userData,'fox-catalog-upgrade.json'))||fs.existsSync(path.join(userData,'catalog-v1','upgrade-acceptance.json'))))await(await import('../database/catalogUpgrade')).recoverQaCatalog(userData);
  operational??=openOperationalContext(userData,app.getVersion(),Boolean(qaDirectory));
  // openOperationalContext verified the exact signed schema/profile. Shared
  // factories now resolve that contract without changing the bound handle.
  operational.assertActive();
  if(!offlineEdition&&(operational.profile==='dynamic-v9'||operational.profile==='dynamic-v10'||operational.profile==='dynamic-v11')&&(FOX_RELEASE||app.isPackaged||!allowQaLayoutEdit(operational,{release:FOX_RELEASE,packaged:app.isPackaged,qaDirectory,explicitQA:true})))throw Error('FOX_STAFF_QA_ONLY');
  database=operational.database;
  const isLaSicilia=operational.profile==='dynamic-v11'&&laSiciliaVariant(database)==='la-sicilia';
  const presentation=!FOX_RELEASE&&!app.isPackaged&&isLaSicilia&&Boolean(qaDirectory)&&process.env.FOX_VERIFY_LA_PRESENTATION==='1';
  if(process.env.FOX_VERIFY_LA_FLOW==='1'&&!isLaSicilia)throw Error('LA_SICILIA_QA_PROFILE_REQUIRED');
  if(operational.kind==='legacy'&&!fs.existsSync(identityFile))durableWrite(identityFile,JSON.stringify({format:1,product:'FOX Kafeteri',createdAt:new Date().toISOString()}));
  Menu.setApplicationMenu(null);
  const devUrl = !app.isPackaged && /^http:\/\/127\.0\.0\.1:\d+$/.test(process.env.FOX_DEV_URL ?? '')
    ? process.env.FOX_DEV_URL : undefined;
  const licenseQa=!FOX_RELEASE&&!app.isPackaged&&qaDirectory!==undefined&&operational.profile==='dynamic-v10'&&process.env.FOX_VERIFY_LICENSE_QA==='1';
  const window = new BrowserWindow({
    width: 1366, height: 768, minWidth: 900, minHeight: 460,
    title: isLaSicilia?'LA SICILIA – MALERA POS':'FOX Kafeteri', show: offlineEdition||!process.env.FOX_VERIFY_DIR,
    backgroundColor: '#f4f3ef', autoHideMenuBar: true,
    webPreferences: { preload: path.join(__dirname, 'preload.cjs'), contextIsolation: true, nodeIntegration: false, sandbox: true, devTools: !app.isPackaged, offscreen: Boolean(qaDirectory)&&!presentation, backgroundThrottling: !qaDirectory,additionalArguments:[...(offlineEdition?['--la-offline']:[]),...(isLaSicilia?['--la-sicilia']:[]),...(operational.profile==='dynamic-v11'?['--fox-staff-qa','--fox-governance-qa','--fox-categories-qa',...((process.env.FOX_VERIFY_ONBOARDING==='1'||process.env.FOX_VERIFY_ACT02==='1')?['--fox-onboarding-qa']:[])]:operational.profile==='dynamic-v10'?['--fox-staff-qa','--fox-governance-qa']:operational.profile==='dynamic-v9'?['--fox-staff-qa']:[]),...(licenseQa?['--fox-license-qa']:[]),...(provisionedLicense?['--fox-activation-qa']:[])] },
  });
  mainWindow=window;
  if(provisionedLicense)ipcMain.handle(ACTIVATION_QA_IPC,(event,...args:unknown[])=>{if(window.isDestroyed()||event.sender!==window.webContents||event.senderFrame!==window.webContents.mainFrame||event.senderFrame?.url!==window.webContents.getURL()||args.length!==0)throw Error('FOX_AUTH_DENIED');return provisionedLicense!.status();});
  if(!FOX_RELEASE&&qaDirectory&&process.env.FOX_VERIFY_CUTOVER_DIALOGS) (await import('./cutover-dialogs')).cutoverDialogs(qaDirectory);
  window.on('closed',()=>{if(mainWindow===window)mainWindow=undefined;});
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  window.webContents.on('will-navigate', (event,url) => {if(url!==window.webContents.getURL())event.preventDefault();});
  window.webContents.on('will-attach-webview', event => event.preventDefault());
  window.webContents.session.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
  window.webContents.session.setPermissionCheckHandler(() => false);
  window.webContents.session.webRequest.onBeforeRequest((details, callback) => {
    callback({cancel:!allowedResource(details.url,path.resolve(__dirname,'../dist'),devUrl)});
  });
  const repositories = createRepositories(database);
  const orders = createOrderService(database, repositories);
  const receiptOptions={internalOnly:!printingEnabled,manualPrintOnly:laReceiptPrinting};
  const receiptRepository=createReceiptRepository(database,receiptOptions),printerAdapter=new WindowsPrinterAdapter(window);
  printManager=new PrintManager(receiptRepository,printerAdapter,undefined,laReceiptPrinting ? renderLaReceipt : undefined);
  protection=createDataProtection(window,database,()=>{printManager?.stop();operational?.retire();},offlineEdition?operational:undefined);
  const boundContext=operational;
  const authority=createAuthorization(boundContext);
  const preview=provisionedLicense?{license:provisionedLicense}:!FOX_RELEASE&&licenseQa&&qaDirectory?await(await import('./qaLicensePreview')).openQaLicensePreview(window,boundContext,qaDirectory):undefined;
  if(offlineEdition||!FOX_RELEASE&&!app.isPackaged&&qaDirectory&&(operational.profile==='dynamic-v9'||operational.profile==='dynamic-v10'||operational.profile==='dynamic-v11')){
    staff=(await import('../security/staffSession')).openQaStaff(boundContext,offlineEdition?{laShiftAccess:true,laReceiptPrinting}:preview?{captureProduct:preview.license.capture}:{});
    const {registerQaStaffIpc}=await import('../security/qaStaffIpc');
    registerQaStaffIpc(window,staff,offlineEdition);
  }else if(!FOX_RELEASE&&!app.isPackaged&&qaDirectory){
    (await import('./qaAuthorization')).authorizeSyntheticQa(boundContext,authority,{release:FOX_RELEASE,packaged:app.isPackaged,qaDirectory,explicitQA:true});
  }
  const layout=createLayoutService(boundContext,()=>allowQaLayoutEdit(boundContext,{release:FOX_RELEASE,packaged:app.isPackaged,qaDirectory,explicitQA:!FOX_RELEASE&&(process.env.FOX_VERIFY_FLOOR_BUILDER==='1'||process.env.FOX_VERIFY_ACT02==='1')}));
  const operationalAuthority=staff?.authorization??authority.authorization;
  registerIpc(window, repositories, createConfigurationService(database,repositories,offlineEdition), orders, createCheckoutService(database, orders,receiptOptions),createReceiptService(receiptRepository,printerAdapter,printManager,receiptOptions),printManager,protection,createFinanceService(database,undefined,offlineEdition?boundContext.binding?.locationId:undefined),createReservationService(database,orders),operational,layout,operationalAuthority,offlineEdition,printingEnabled);
  if(printingEnabled)printManager.start();
  const rendererErrors: string[] = [];
  window.webContents.on('console-message', details => { if (details.level === 'error') { if(rendererErrors.length<50)rendererErrors.push(details.message);logError('RENDERER_CONSOLE_ERROR'); if (process.env.FOX_VERIFY_DIR) console.error('FOX verification renderer:', details.message); } });
  window.webContents.on('preload-error', (_event, _preloadPath, error) => {rendererErrors.push(error.message);logError('PRELOAD_ERROR',error);});
  window.webContents.on('render-process-gone', (_event, details) => {rendererErrors.push(`Renderer stopped: ${details.reason}`);logError('RENDERER_GONE');if(!process.env.FOX_VERIFY_DIR)dialog.showErrorBox('FOX','Ekrani u ndërpre. Të dhënat e ruajtura janë ruajtur. Rihap FOX.');});
  if (devUrl) await window.loadURL(devUrl);
  else await window.loadFile(path.join(__dirname, '../dist/index.html'));
  if(presentation&&qaDirectory&&staff){
    const {owner,table}=JSON.parse(fs.readFileSync(path.join(qaDirectory,'la-flow-fixture.json'),'utf8')) as {owner:string;table:string};
    const pin=process.env.FOX_QA_OWNER_SECRET;
    if(!pin)throw Error('LA_PRESENTATION_FIXTURE_REQUIRED');
    const ui=(await import('./verify-staff-ui')).staffUiDriver(window);
    window.maximize();
    window.show();
    await ui.login(owner,pin);
    const selector=JSON.stringify('[data-position-id="'+table+'"]');
    await ui.until('!!document.querySelector('+selector+')');
    await window.webContents.executeJavaScript('document.querySelector('+selector+').click()');
    await ui.until('!!document.querySelector(".la-sicilia [data-order-product]")');
    fs.writeFileSync(path.join(qaDirectory,'presentation-ready.json'),JSON.stringify({pid:process.pid}));
    return;
  }
  if(offlineEdition||!process.env.FOX_VERIFY_DIR)window.maximize();
  // Interactive QA keeps the same isolated, hidden window open for native input.
  if (!offlineEdition && !FOX_RELEASE && process.env.FOX_VERIFY_DIR && !process.env.FOX_VERIFY_MANUAL) {
    if(process.env.FOX_VERIFY_LA_FLOW==='1'&&staff)await(await import('./verify-la-flow')).verifyLaFlow(window,process.env.FOX_VERIFY_DIR,boundContext,staff,rendererErrors);
    else if(process.env.FOX_VERIFY_ACT02==='1'&&staff)await(await import('./verify-act02')).verifyAct02(window,process.env.FOX_VERIFY_DIR,boundContext,staff,rendererErrors);
    else if(process.env.FOX_VERIFY_ONBOARDING==='1'&&staff)await(await import('./verify-onboarding')).verifyOnboarding(window,process.env.FOX_VERIFY_DIR,boundContext,staff,rendererErrors);
    else if(process.env.FOX_VERIFY_CAT02==='1'&&staff)await(await import('./verify-categories')).verifyCategories(window,process.env.FOX_VERIFY_DIR,boundContext,staff,rendererErrors);
    else if(process.env.FOX_VERIFY_CAT01==='1'&&staff)await(await import('./verify-catalog-create')).verifyCatalogCreate(window,process.env.FOX_VERIFY_DIR,boundContext,staff,rendererErrors);
    else if(process.env.FOX_VERIFY_STAFF_MANAGEMENT==='1'&&staff)await(await import('./verify-staff-management')).verifyStaffManagement(window,process.env.FOX_VERIFY_DIR,boundContext,staff,rendererErrors);
    else if(process.env.FOX_VERIFY_GOVERNANCE==='1'&&staff)await(await import('./verify-governance')).verifyGovernance(window,process.env.FOX_VERIFY_DIR,boundContext,staff,rendererErrors);
    else if(process.env.FOX_VERIFY_STAFF==='1'&&staff)await(await import('./verify-staff')).verifyStaff(window,process.env.FOX_VERIFY_DIR,boundContext,staff,rendererErrors);
    else if(process.env.FOX_VERIFY_FLOOR_BUILDER==='1'&&process.env.FOX_VERIFY_FLOOR_PHASE==='performance')await(await import('./verify-floor-performance')).verifyFloorPerformance(window,process.env.FOX_VERIFY_DIR,database,rendererErrors);
    else if(process.env.FOX_VERIFY_FLOOR_BUILDER==='1')await(await import('./verify-floor-builder')).verifyFloorBuilder(window,process.env.FOX_VERIFY_DIR,database,rendererErrors,process.env.FOX_VERIFY_FLOOR_PHASE==='restart');
    else if(process.env.FOX_VERIFY_DYNAMIC)await(await import('./verify-dynamic')).verifyDynamic(window,process.env.FOX_VERIFY_DIR,database,rendererErrors,process.env.FOX_VERIFY_DYNAMIC==='restart');
    else if(process.env.FOX_VERIFY_HARDENING)await(await import('./verify-hardening')).verifyHardening(window,process.env.FOX_VERIFY_DIR,database,printManager,rendererErrors);
    else if (process.env.FOX_VERIFY_RECEIPTS) await (await import('./verify-receipts')).verifyReceipts(window,process.env.FOX_VERIFY_DIR,database,printManager,rendererErrors);
    else if (process.env.FOX_VERIFY_CHECKOUT) await (await import('./verify-checkout')).verifyCheckout(window,process.env.FOX_VERIFY_DIR,database,rendererErrors,Boolean(process.env.FOX_VERIFY_CHECKOUT_RESTART));
    else if (process.env.FOX_VERIFY_ORDER_RESTART) await (await import('./verify-orders')).verifyOrderRestart(window,process.env.FOX_VERIFY_DIR,database,rendererErrors);
    else await (await import('./verify')).verifyRuntime(window, process.env.FOX_VERIFY_DIR, repositories, database, rendererErrors);
    app.quit();
  }
}
if (!app.requestSingleInstanceLock()) app.quit();
else app.whenReady().then(async ()=>{
  if(offlineDirectory) clearInterruptedOfflineRecovery(offlineDirectory);
  let updater: ReturnType<typeof createLaDesktopUpdate> | undefined;
  if (offlineDirectory && offlineEdition && !installerQa && app.isPackaged && process.platform==='win32' &&
      !process.argv.includes('--restore-la-sicilia') && typeof LA_DESKTOP_UPDATE!=='undefined' && LA_DESKTOP_UPDATE) {
    try {
      initializeLogging(app.getPath('userData'));
      const stamp=JSON.parse(fs.readFileSync(path.join(process.resourcesPath,'fox-release.json'),'utf8'));
      const expectedSigning = LA_DESKTOP_UPDATE.signer === null ? 'UNSIGNED' : 'SIGNED';
      if(stamp.edition!=='la-sicilia-offline-acceptance'||stamp.signing!==expectedSigning||stamp.updateSequence!==LA_DESKTOP_UPDATE.sequence||
          !/^[a-f0-9]{40}$/.test(stamp.sourceCommit)||!/^[a-f0-9]{64}$/.test(stamp.sourceSha256))throw Error('FOX_LA_UPDATE_INSTALLED_STAMP');
      updater=createLaDesktopUpdate(LA_DESKTOP_UPDATE,offlineDirectory,windowsOfflineProtector(),stamp);
      if (await updater.apply()==='installing') { app.quit(); return; }
    } catch (error) { logError('LA_UPDATE_STARTUP',error); }
  }
  await start();
  if (mainWindow && !mainWindow.isDestroyed()) updater?.startChecks();
}).catch(async error => {
  if(process.env.FOX_VERIFY_DIR)console.error('FOX isolated startup verification failed',error);
  logError('STARTUP_FAILED',error);
  if(database?.open)database.close();
  if (!qaDirectory) {
    dialog.showErrorBox('LA SICILIA – MALERA POS',offlineEdition?'Profili lokal nuk mund të hapet. Kontrollo dosjen dhe kopjen rezervë me administratorin.':'Ky instalim nuk ka aktivizim të verifikuar për LA SICILIA. Kontakto administratorin.');
  }
  // Let Electron's ready callback finish before terminating a failed early startup.
  // Immediate native exit here produced a Windows access violation in acceptance.
  setImmediate(()=>app.exit(1));
});
app.on('second-instance', () => {
  const window = mainWindow;
  if (window?.isMinimized()) window.restore();
  window?.focus();
});
app.on('before-quit', event => {
  staff?.close();
  printManager?.stop();
  if(protection?.isBusy()){
    event.preventDefault();if(waitingToQuit)return;waitingToQuit=true;
    void protection.whenIdle().then(()=>{waitingToQuit=false;app.quit();}).catch(error=>{logError('CONTROLLED_SHUTDOWN_TIMEOUT',error);app.exit(1);});return;
  }
  operational?.close();if(database?.open)database.close();
});
app.on('window-all-closed', () => app.quit());
process.on('uncaughtException',error=>{logError('MAIN_FATAL_EXCEPTION',error);printManager?.stop();if(database?.open)database.close();app.exit(1);});
process.on('unhandledRejection',error=>{logError('MAIN_FATAL_REJECTION',error);printManager?.stop();if(database?.open)database.close();app.exit(1);});
