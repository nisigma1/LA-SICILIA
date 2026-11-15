import {ipcMain,type BrowserWindow} from 'electron';
import {LA_SHIFT_ENROLL_IPC,STAFF_IPC} from '../../src/domain/staff';
import {GOVERNANCE_IPC} from '../../src/domain/governance';
import type {openQaStaff} from './staffSession';
import {isCatalogMaintenance} from '../main/catalogMaintenance';
/** Registers staff operations for the isolated LA SICILIA edition or staff QA. */
export function registerQaStaffIpc(window:BrowserWindow,staff:ReturnType<typeof openQaStaff>,laOffline=false){
 for(const [channel,count,action] of [
  [STAFF_IPC.status,0,()=>staff.status()],[STAFF_IPC.list,0,()=>staff.list()],
  [STAFF_IPC.logout,0,()=>staff.logout()],[STAFF_IPC.login,1,(input:unknown)=>staff.login(input)],
  ...(laOffline?[[LA_SHIFT_ENROLL_IPC,1,(input:unknown)=>staff.enrollShifts(input)]] as const:[]),
  ...(!laOffline&&(staff.authorization?.context.profile==='dynamic-v10'||staff.authorization?.context.profile==='dynamic-v11')?[
   [GOVERNANCE_IPC.list,0,()=>staff.governance.list()],
   [GOVERNANCE_IPC.audit,0,()=>staff.governance.audit()],
   [GOVERNANCE_IPC.change,1,(input:unknown)=>staff.governance.change(input)],
  ] as const:[]),
 ] as const)ipcMain.handle(channel,(event,...args:unknown[])=>{
  if(window.isDestroyed()||window.webContents.isDestroyed()||event.sender!==window.webContents||event.senderFrame!==window.webContents.mainFrame||args.length!==count||!event.senderFrame?.url||event.senderFrame.url!==window.webContents.getURL())throw Error('FOX_AUTH_DENIED');
  if(staff.authorization?.context&&isCatalogMaintenance(staff.authorization.context))throw Error('FOX_DATA_MAINTENANCE');
  return action(args[0]);
 });
}
