import {expect,it,vi} from 'vitest';import {buildSync} from 'esbuild';import {runInNewContext} from 'node:vm';
import fs from 'node:fs';import os from 'node:os';import path from 'node:path';
import type {BrowserWindow,IpcMainInvokeEvent} from 'electron';
const state=vi.hoisted(()=>({handlers:new Map<string,(event:IpcMainInvokeEvent,...args:unknown[])=>unknown>()}));
vi.mock('electron',()=>({ipcMain:{handle:(c:string,h:(event:IpcMainInvokeEvent,...args:unknown[])=>unknown)=>state.handlers.set(c,h)}}));
import {registerQaStaffIpc} from '../electron/security/qaStaffIpc';
import type {openQaStaff} from '../electron/security/staffSession';
import {GOVERNANCE_IPC} from '../src/domain/governance';import {STAFF_IPC} from '../src/domain/staff';
import {GOVERNANCE_POLICY} from '../electron/main/permissions';
import {openOperationalContext} from '../electron/main/localOperationalContext';import {createAuthorization} from '../electron/main/authorization';

function preload(release:boolean,argv:string[]){
 let api:Record<string,unknown>|undefined;
 const code=buildSync({entryPoints:['electron/preload/index.ts'],write:false,bundle:true,platform:'node',format:'cjs',external:['electron'],define:{FOX_RELEASE:String(release)},minifySyntax:true}).outputFiles[0]!.text;
 runInNewContext(code,{require:()=>({ipcRenderer:{invoke:()=>{}},contextBridge:{exposeInMainWorld:(_name:string,value:Record<string,unknown>)=>{api=value;}}}),process:{argv}});return api!;
}
it('release preload ignores forged QA flags and exposes neither staff nor governance',()=>{
 const api=preload(true,['--fox-staff-qa','--fox-governance-qa']);expect(api.staff).toBeUndefined();expect(api.governance).toBeUndefined();
 const normal=preload(false,[]);expect(normal.governance).toBeUndefined();
 const qa=preload(false,['--fox-staff-qa','--fox-governance-qa']);expect(Object.keys(qa.governance as object).sort()).toEqual(['audit','change','list']);
});
it('only schema10 registers the three fixed QA governance routes with frame/origin/arity checks',()=>{
 const action=vi.fn(),frame={url:'file:///trusted/index.html'},contents={mainFrame:frame,getURL:()=>frame.url,isDestroyed:()=>false},window={webContents:contents,isDestroyed:()=>false};
 const service={authorization:{context:{profile:'dynamic-v10'}},status:action,list:action,login:action,logout:action,governance:{list:action,audit:action,change:action}};
 state.handlers.clear();registerQaStaffIpc(window as unknown as BrowserWindow,service as unknown as ReturnType<typeof openQaStaff>);
 expect([...state.handlers.keys()].sort()).toEqual([...Object.values(STAFF_IPC),...Object.values(GOVERNANCE_IPC)].sort());
 const call=state.handlers.get(GOVERNANCE_IPC.change)!,event={sender:contents,senderFrame:frame} as unknown as IpcMainInvokeEvent;
 for(const bad of [{...event,sender:{}},{...event,senderFrame:{url:frame.url}},{...event,senderFrame:{url:'https://attacker.invalid'}}])expect(()=>call(bad as IpcMainInvokeEvent,{})).toThrow('AUTH_DENIED');
 expect(()=>call(event)).toThrow('AUTH_DENIED');expect(()=>call(event,{},{})).toThrow('AUTH_DENIED');expect(action).not.toHaveBeenCalled();
 call(event,{});expect(action).toHaveBeenCalledOnce();
});
it('legacy schema6 preserves 27 identities and denies every new governance grant',()=>{
 const root=fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(),'fox-governance-legacy-'))),context=openOperationalContext(root,'0.7.2-rc.4',true);
 try{const auth=createAuthorization(context);for(const channel of Object.keys(GOVERNANCE_POLICY))expect(()=>auth.authorization.admit(channel,[])).toThrow('AUTH_DENIED');expect(context.database.prepare('SELECT count(*) n FROM cafe_tables').get()).toEqual({n:27});expect(context.profile).toBe('legacy-v6');}
 finally{context.close();if(path.dirname(root)!==fs.realpathSync.native(os.tmpdir())||!path.basename(root).startsWith('fox-governance-legacy-'))throw Error('Unsafe cleanup');fs.rmSync(root,{recursive:true,force:true});}
});
