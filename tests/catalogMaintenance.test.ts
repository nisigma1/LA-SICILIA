import {it,expect,vi} from 'vitest';import type {BrowserWindow,IpcMainInvokeEvent} from 'electron';
const handlers=vi.hoisted(()=>new Map<string,(e:IpcMainInvokeEvent,...args:unknown[])=>unknown>());
vi.mock('electron',()=>({ipcMain:{handle:(c:string,h:(...args:unknown[])=>unknown)=>handlers.set(c,h as never)},app:{getVersion:()=> '0.7.2-rc.4',getPath:()=>process.cwd(),isPackaged:false}}));
import {governanceFixture} from './support/governance';import {upgradeQaCatalog} from '../electron/database/catalogUpgrade';
import {registerIpc} from '../electron/ipc/register';import {PrintManager,createReceiptService} from '../electron/receipts/manager';
it('CAT02 maintenance rejects ordinary and previously admitted writes to its source while another café continues normally',async()=>{
 const a=await governanceFixture(),b=await governanceFixture();
 const bind=(f:typeof a)=>{const s=f.services,adapter={list:async()=>[],submit:async()=>{}},manager=new PrintManager(s.receipts,adapter);manager.stop();const contents={mainFrame:{}},event={sender:contents,senderFrame:contents.mainFrame} as unknown as IpcMainInvokeEvent;handlers.clear();registerIpc({webContents:contents} as unknown as BrowserWindow,s.repo,s.configuration,s.orders,s.checkout,createReceiptService(s.receipts,adapter,manager),manager,undefined,s.finance,s.reservations,f.context,undefined,f.staff.authorization);const map=new Map(handlers);return (c:string,...args:unknown[])=>map.get(c)!(event,...args);};
 try{
  const callA=bind(a),callB=bind(b),inputA={tableId:a.f.tableId,productId:'p'},admitted=a.staff.authorization.admit('fox:orders:add-product',[inputA]);let reached=false;
  await upgradeQaCatalog(a.context,a.staff,p=>{if(p==='BACKED_UP'){reached=true;expect(()=>callA('fox:orders:add-product',inputA)).toThrow('MAINTENANCE');expect(()=>admitted.assertCurrent()).toThrow('MAINTENANCE');expect(callB('fox:orders:add-product',{tableId:b.f.tableId,productId:'p'})).toMatchObject({ok:true});}});
  expect(reached).toBe(true);a.reopen();expect(a.context.database.prepare('SELECT count(*) n FROM orders').get()).toEqual({n:0});
 }finally{a.cleanup();b.cleanup();}
},20000);
