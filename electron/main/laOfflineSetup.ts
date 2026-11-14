import {dialog,safeStorage} from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {assertQaDirectory} from '../database/safety';
import {recoverPortableOfflineProfile} from '../database/laPortableRecovery';


export function resolveOfflineDirectory(appData:string,qa:boolean,qaRoot:unknown){
 const production=path.join(appData,'LA SICILIA MALERA POS','offline-v1');
 if(!qa)return production;
 if(typeof qaRoot!=='string'||!/^fox-qa-la-installer-[a-zA-Z0-9_-]+$/.test(path.basename(qaRoot)))throw Error('FOX_LA_INSTALLER_QA_PATH');
 assertQaDirectory(qaRoot,production);
 if(path.relative(fs.realpathSync.native(qaRoot),path.resolve(qaRoot))!==''||path.relative(fs.realpathSync.native(os.tmpdir()),path.dirname(qaRoot))!=='')throw Error('FOX_LA_INSTALLER_QA_PATH');
 return path.join(qaRoot,'offline-v1');
}
export function ensureOfflineDirectory(directory:string){
 const base=path.dirname(directory);
 if(!fs.existsSync(base))fs.mkdirSync(base);
 const assertDirectory=(file:string)=>{const s=fs.lstatSync(file);if(!s.isDirectory()||s.isSymbolicLink()||path.relative(fs.realpathSync.native(file),path.resolve(file))!=='')throw Error('FOX_LA_OFFLINE_PATH');};
 assertDirectory(base);if(!fs.existsSync(directory))fs.mkdirSync(directory);assertDirectory(directory);
}
export function windowsOfflineProtector(){
 if(process.platform!=='win32'||!safeStorage.isEncryptionAvailable())throw Error('FOX_LA_OFFLINE_KEY_UNAVAILABLE');
 return {
  protect(value:Buffer){return safeStorage.encryptString(value.toString('base64'));},
  unprotect(value:Buffer){return Buffer.from(safeStorage.decryptString(value),'base64');}
 };
}
export async function restoreOpenOfflineProfile(directory:string,protector:ReturnType<typeof windowsOfflineProtector>){
 const archive=await dialog.showOpenDialog({title:'Zgjidh kopjen për rikuperim',filters:[{name:'Kopje LA SICILIA',extensions:['lasiciliarecovery']}],properties:['openFile']});
 if(archive.canceled||!archive.filePaths[0])return false;
 const key=await dialog.showOpenDialog({title:'Zgjidh çelësin e rikuperimit',filters:[{name:'Çelës LA SICILIA',extensions:['lasiciliakey']}],properties:['openFile']});
 if(key.canceled||!key.filePaths[0])return false;
 await recoverPortableOfflineProfile(directory,protector,archive.filePaths[0],key.filePaths[0],null);
 return true;
}
