import {afterEach,expect,it,vi} from 'vitest';
import type {BrowserWindow,IpcMainInvokeEvent} from 'electron';
const handlers=vi.hoisted(()=>new Map<string,(event:IpcMainInvokeEvent,...args:unknown[])=>unknown>());
vi.mock('electron',()=>({ipcMain:{handle:(channel:string,handler:(event:IpcMainInvokeEvent,...args:unknown[])=>unknown)=>handlers.set(channel,handler)}}));
import {registerIpc} from '../electron/ipc/register';
import {dynamicFixture} from './support/dynamic';
import {PrintManager,createReceiptService} from '../electron/receipts/manager';
import {FINANCE_IPC,IPC} from '../src/types/api';
import {snapshot} from './support/reliability';
const fixtures:ReturnType<typeof dynamicFixture>[]=[];
afterEach(()=>{fixtures.splice(0).forEach(c=>c.cleanup());handlers.clear();});
function setup(){const c=dynamicFixture();fixtures.push(c);const contents={mainFrame:{}},window={webContents:contents} as unknown as BrowserWindow,event={sender:contents,senderFrame:contents.mainFrame} as unknown as IpcMainInvokeEvent,adapter={list:async()=>[],submit:async()=>{}},manager=new PrintManager(c.s.receipts,adapter);manager.stop();registerIpc(window,c.s.repo,c.s.configuration,c.s.orders,c.s.checkout,createReceiptService(c.s.receipts,adapter,manager),manager,undefined,c.s.finance,c.s.reservations,c.ctx);return {c,event};}
it('absent dynamic principal cannot read financial records through real registered service',()=>{const {c,event}=setup(),before=snapshot(c.db);expect(()=>handlers.get(FINANCE_IPC.report)!(event,{period:'ALL'})).toThrow('FOX_AUTH_DENIED');expect(snapshot(c.db)).toEqual(before);});
it('absent dynamic principal cannot change a purchase cost through real registered service',()=>{const {c,event}=setup(),before=snapshot(c.db),product=c.s.repo.listProducts()[0]!;expect(()=>handlers.get(IPC.updateProduct)!(event,{...product,purchaseCostCents:60})).toThrow('FOX_AUTH_DENIED');expect(snapshot(c.db)).toEqual(before);});
