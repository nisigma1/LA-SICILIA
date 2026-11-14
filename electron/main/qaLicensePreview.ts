import {ipcMain,type BrowserWindow} from 'electron';
import type {LocalOperationalContext} from './localOperationalContext';
import {createWindowsQaDeviceKey} from '../security/windowsDeviceKey';
import {createQaEntitlementAuthority,untrustedQaCacheBinding} from '../security/offlineEntitlement';
import {publicDeviceKey} from '../../control-plane/src/license-format';
// Only a trusted isolated build harness pins this disposable public key. There
// is no downloaded/configuration/environment-variable verification-root input.
declare const FOX_QA_LICENSE_TRUST:undefined|{kid:string;publicKey:JsonWebKey;provider:'SOFTWARE'|'TPM'};
export async function openQaLicensePreview(window:BrowserWindow,context:LocalOperationalContext,qaDirectory:string){
 const pinned=typeof FOX_QA_LICENSE_TRUST==='undefined'?undefined:FOX_QA_LICENSE_TRUST;if(!pinned)throw Error('FOX_LICENSE_NO_PINNED_QA_ROOT');
 const policy={release:false,packaged:false,qaDirectory,explicitQA:true},key=createWindowsQaDeviceKey(context,policy,pinned.provider),binding=untrustedQaCacheBinding(context,policy);
 const license=await createQaEntitlementAuthority(context,policy,key,{environment:'ISOLATED_QA',keys:new Map([[pinned.kid,publicDeviceKey(pinned.publicKey)]])},binding);
 ipcMain.handle('fox:qa:entitlement:status',(event,...args:unknown[])=>{
  if(window.isDestroyed()||event.sender!==window.webContents||event.senderFrame!==window.webContents.mainFrame||event.senderFrame?.url!==window.webContents.getURL()||args.length!==0)throw Error('FOX_AUTH_DENIED');return license.status();
 });
 return Object.freeze({license});
}
