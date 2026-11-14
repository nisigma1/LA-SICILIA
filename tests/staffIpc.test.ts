import {expect,it,vi} from 'vitest';
import type {BrowserWindow,IpcMainInvokeEvent} from 'electron';
const state=vi.hoisted(()=>({handlers:new Map<string,(event:IpcMainInvokeEvent,...args:unknown[])=>unknown>()}));
vi.mock('electron',()=>({ipcMain:{handle:(channel:string,listener:(event:IpcMainInvokeEvent,...args:unknown[])=>unknown)=>state.handlers.set(channel,listener)}}));
import {registerQaStaffIpc} from '../electron/security/qaStaffIpc';
import type {openQaStaff} from '../electron/security/staffSession';
import {STAFF_IPC} from '../src/domain/staff';
it('staff authentication IPC admits only the owning frame/origin/arity and exposes no provisioning',()=>{
 const action=vi.fn(),frame={url:'file:///trusted/index.html'},contents={mainFrame:frame,getURL:()=>frame.url,isDestroyed:()=>false},window={webContents:contents,isDestroyed:()=>false};
 registerQaStaffIpc(window as unknown as BrowserWindow,{status:action,list:action,login:action,logout:action} as unknown as ReturnType<typeof openQaStaff>);
 expect([...state.handlers.keys()].sort()).toEqual(Object.values(STAFF_IPC).sort());
 const call=state.handlers.get(STAFF_IPC.login)!,event={sender:contents,senderFrame:frame} as unknown as IpcMainInvokeEvent;
 for(const bad of [{...event,sender:{}},{...event,senderFrame:{url:frame.url}},{...event,senderFrame:{url:'https://attacker.invalid'}}])expect(()=>call(bad as IpcMainInvokeEvent,{})).toThrow('AUTH_DENIED');
 expect(()=>call(event)).toThrow('AUTH_DENIED');expect(()=>call(event,{},{})).toThrow('AUTH_DENIED');expect(action).not.toHaveBeenCalled();
 call(event,{staffId:'selected',pin:'synthetic'});expect(action).toHaveBeenCalledOnce();
});
