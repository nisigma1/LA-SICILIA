import {testAuthority} from './support/ipcAuthority';
import {afterEach,expect,it,vi} from 'vitest';
import fs from 'node:fs';import os from 'node:os';import path from 'node:path';import {randomUUID} from 'node:crypto';
import {spawn} from 'node:child_process';import {build} from 'esbuild';
import type {BrowserWindow,IpcMainInvokeEvent} from 'electron';
const handlers=vi.hoisted(()=>new Map<string,(event:IpcMainInvokeEvent,...args:unknown[])=>unknown>());
vi.mock('electron',()=>({ipcMain:{handle:(channel:string,handler:(event:IpcMainInvokeEvent,...args:unknown[])=>unknown)=>handlers.set(channel,handler)}}));
import {openOperationalContext,initializeSyntheticLocation,type LocalOperationalContext} from '../electron/main/localOperationalContext';
import {createBackup,validateBackup} from '../electron/database/backups';
import {replaceDatabase} from '../electron/database/restore';
import {openDatabase} from '../electron/database/connection';
import {inspectDatabase} from '../electron/database/health';
import {registerIpc} from '../electron/ipc/register';
import {createReceiptService,PrintManager} from '../electron/receipts/manager';
import {IPC,DATA_IPC} from '../src/types/api';
import type {DataProtectionService} from '../electron/main/dataProtection';
import {services,accepted,snapshot,independentFinance,assertDatabaseIntegrity,assertInventoryInvariants} from './support/reliability';

const roots:string[]=[],contexts:LocalOperationalContext[]=[];
function root(){const value=fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(),'fox-u2-isolation-')));roots.push(value);return value;}
const binding=()=>({businessId:randomUUID(),locationId:randomUUID(),databaseId:randomUUID(),deviceId:randomUUID(),databaseEpoch:1});
const open=(directory:string,first=false)=>{const c=openOperationalContext(directory,'0.7.2-rc.4',first);contexts.push(c);return c;};
function café(name:string,price=100,stock=10){
 const directory=root(),id=binding();initializeSyntheticLocation(directory,id);const ctx=open(directory),db=ctx.database;
 db.prepare("INSERT INTO cafe_tables(id,code,area,sort_order,created_at,updated_at) VALUES (?,'M1','MAIN',1,'now','now')").run('table-'+name);
 db.prepare("INSERT INTO categories VALUES ('PIJE',?,1)").run('Category '+name);
 db.prepare("INSERT INTO products(id,name,category_id,selling_price_cents,purchase_cost_cents,track_inventory,active,created_at,updated_at) VALUES (?,?,'PIJE',?,50,1,1,'now','now')").run('product-'+name,'Drink '+name,price);
 db.prepare("INSERT INTO inventory_balances VALUES (?,0,'now')").run('product-'+name);db.prepare("INSERT INTO settings VALUES ('business_name',?)").run('Synthetic Café '+name);
 const s=services(db);accepted(s.configuration.addSupply({requestId:randomUUID(),productId:'product-'+name,quantity:stock}));
 function sale(){const order=accepted(s.orders.addProduct({tableId:'table-'+name,productId:'product-'+name})).order!;accepted(s.checkout.completeOrder({orderId:order.id}));return order.id;}
 const saleId=sale();return {directory,id,ctx,db,s,sale,saleId,name};
}
function ipc(c:ReturnType<typeof café>,data?:DataProtectionService){
 const contents={mainFrame:{}},window={webContents:contents} as unknown as BrowserWindow;
 const adapter={list:async()=>[],submit:async()=>{throw Error('No physical printing in U2 tests');}},manager=new PrintManager(c.s.receipts,adapter);manager.stop();
 handlers.clear();registerIpc(window,c.s.repo,c.s.configuration,c.s.orders,c.s.checkout,createReceiptService(c.s.receipts,adapter,manager),manager,data,c.s.finance,c.s.reservations,c.ctx,undefined,testAuthority(c.ctx));
 return {handlers:new Map(handlers),event:{sender:contents,senderFrame:contents.mainFrame} as unknown as IpcMainInvokeEvent};
}
afterEach(()=>{for(const c of contexts.splice(0))c.close();vi.restoreAllMocks();for(const directory of roots.splice(0)){if(path.dirname(directory)!==fs.realpathSync.native(os.tmpdir())||!path.basename(directory).startsWith('fox-u2-isolation-'))throw Error('Unsafe U2 cleanup');fs.rmSync(directory,{recursive:true,force:true});}});

it('ISO-01 / ISO-11 separate files, handles and simultaneously active synthetic installation contexts',()=>{
 const a=café('A'),b=café('B',250,20);expect(a.db.name).not.toBe(b.db.name);expect(a.db).not.toBe(b.db);expect(a.ctx.binding).toEqual(a.id);expect(b.ctx.binding).toEqual(b.id);
 expect(()=>open(a.directory)).toThrow('ALREADY_ACTIVE');expect(a.s.repo.listProducts().map(p=>p.name)).toEqual(['Drink A']);expect(b.s.repo.listProducts().map(p=>p.name)).toEqual(['Drink B']);a.ctx.retire();expect(()=>open(a.directory)).toThrow('ALREADY_ACTIVE');
});
it('ISO-02 approved IPC reads A only and cannot resolve B order or receipt identities',()=>{
 const a=café('A'),b=café('B'),request=ipc(a);expect(request.handlers.get(IPC.products)!(request.event)).toMatchObject([{name:'Drink A'}]);
 expect(()=>a.s.orders.getForTable('table-B')).toThrow('Tavolina');expect(()=>request.handlers.get(IPC.getOrder)!(request.event,'table-B')).toThrow();expect(()=>a.s.receipts.document(b.saleId)).toThrow();expect(snapshot(b.db).orders).toHaveLength(1);
});
it('ISO-03 / ISO-15 approved A writes and checkout never alter B rows or stock',()=>{
 const a=café('A'),b=café('B',250,20),before=snapshot(b.db),request=ipc(a);
 expect(request.handlers.get(IPC.addProduct)!(request.event,{tableId:'table-B',productId:'product-B'})).toMatchObject({ok:false});a.sale();expect(snapshot(b.db)).toEqual(before);
 expect(a.db.prepare('SELECT quantity FROM inventory_balances').get()).toEqual({quantity:8});expect(b.db.prepare('SELECT quantity FROM inventory_balances').get()).toEqual({quantity:19});assertInventoryInvariants(a.db);assertInventoryInvariants(b.db);
});
it('ISO-04 rejects renderer location/path spoofing and other frames before an operation',()=>{
 const a=café('A'),b=café('B'),request=ipc(a),before=snapshot(a.db);
 for(const field of ['businessId','locationId','databaseId','databasePath','filename','userDataPath'])expect(()=>request.handlers.get(IPC.addProduct)!(request.event,{tableId:'table-A',productId:'product-A',[field]:b.id.locationId})).toThrow('RENDERER_SELECTION');
 expect(()=>request.handlers.get(IPC.products)!({...request.event,sender:{}} as IpcMainInvokeEvent)).toThrow('Unauthorized');expect(snapshot(a.db)).toEqual(before);
});
it.each(['../escape','..\\escape','C:\\Windows\\foreign.sqlite','/tmp/foreign','%2e%2e%2f','abc/../../','valid:stream','{bad}','A'.repeat(36)])('ISO-05 identifier path injection %j is rejected before any creation',bad=>{
 const directory=root();expect(()=>initializeSyntheticLocation(directory,{...binding(),locationId:bad,databaseId:bad})).toThrow('IDENTITY');expect(fs.readdirSync(directory)).toEqual([]);
});
it('ISO-05 rejects junction redirection, hard-linked DBs and database substitution',()=>{
 const a=café('A'),b=café('B');a.ctx.close();b.ctx.close();const file=a.db.name,original=file+'.saved';fs.renameSync(file,original);fs.linkSync(b.db.name,file);
 expect(()=>open(a.directory)).toThrow('PATH');fs.unlinkSync(file);fs.copyFileSync(b.db.name,file);expect(()=>open(a.directory)).toThrow('OWNERSHIP');fs.unlinkSync(file);fs.renameSync(original,file);
 const directory=path.dirname(file),moved=path.join(root(),'moved');fs.renameSync(directory,moved);fs.symlinkSync(moved,directory,'junction');expect(()=>open(a.directory)).toThrow('PATH');
});
it('ISO-06 missing/tampered binding and unknown root never fall back to pilot or another café',()=>{
 const directory=root();expect(()=>open(directory)).toThrow('MISSING_EXISTING');expect(fs.readdirSync(directory)).toEqual([]);
 const a=café('A');a.ctx.close();const filename=path.join(a.directory,'fox-location-binding.json'),value=JSON.parse(fs.readFileSync(filename,'utf8'));value.identity.locationId=randomUUID();fs.writeFileSync(filename,JSON.stringify(value));expect(()=>open(a.directory)).toThrow('MAC');expect(fs.existsSync(path.join(a.directory,'fox.sqlite'))).toBe(false);
});
it('ISO-07 / ISO-08 cross-location backup and forged/stripped provenance leave B fully unchanged',async()=>{
 const a=café('A'),b=café('B'),backup=path.join(root(),'A.sqlite');await createBackup(a.db,backup,'0.7.2-rc.4');const original=fs.readFileSync(backup+'.json','utf8'),before=snapshot(b.db);
 await expect(replaceDatabase(b.db,backup,b.ctx.directory,'0.7.2-rc.4',()=>{})).rejects.toThrow('OWNERSHIP');
 const metadata=JSON.parse(original);metadata.localProvenance.identity=b.id;fs.writeFileSync(backup+'.json',JSON.stringify(metadata));await expect(replaceDatabase(b.db,backup,b.ctx.directory,'0.7.2-rc.4',()=>{})).rejects.toThrow('MAC');
 delete metadata.localProvenance;fs.writeFileSync(backup+'.json',JSON.stringify(metadata));await expect(replaceDatabase(b.db,backup,b.ctx.directory,'0.7.2-rc.4',()=>{})).rejects.toThrow('OWNERSHIP');
 expect(snapshot(b.db)).toEqual(before);expect(b.db.open).toBe(true);expect(fs.existsSync(path.join(b.ctx.directory,'fox-restore-stage.sqlite'))).toBe(false);assertDatabaseIntegrity(b.db);
});
it('ISO-09 / ISO-18 existing pilot stays at its original path and preserves every record',()=>{
 const directory=root(),filename=path.join(directory,'fox.sqlite'),db=openDatabase(filename);const before=snapshot(db);db.close();const ctx=open(directory);expect(ctx.kind).toBe('legacy');expect(ctx.binding).toBeUndefined();expect(ctx.database.name).toBe(filename);expect(snapshot(ctx.database)).toEqual(before);expect(fs.readdirSync(directory).some(f=>f.includes('location'))).toBe(false);
});
it('ISO-10 authorized synthetic new location contains no pilot catalog/history and never seeds on restart',()=>{
 const directory=root();initializeSyntheticLocation(directory,binding());let ctx=open(directory);for(const table of ['products','categories','cafe_tables','orders','receipt_documents'])expect(ctx.database.prepare(`SELECT COUNT(*) n FROM ${table}`).get()).toEqual({n:0});ctx.close();ctx=open(directory);expect(ctx.database.prepare('SELECT COUNT(*) n FROM products').get()).toEqual({n:0});expect(inspectDatabase(ctx.database,true)).toBe(6);
});
it('legacy opener cannot accidentally seed a bound database; bound backups require a new reader',async()=>{
 const a=café('A'),before=snapshot(a.db),backup=path.join(root(),'bound.sqlite');const manifest=await createBackup(a.db,backup,'0.7.2-rc.4');expect(manifest.formatVersion).toBe(2);expect((await validateBackup(backup)).formatVersion).toBe(2);
 expect(()=>openDatabase(a.db.name)).toThrow('CONTEXT_REQUIRED');expect(snapshot(a.db)).toEqual(before);
 const metadata=JSON.parse(fs.readFileSync(backup+'.json','utf8'));metadata.formatVersion=1;fs.writeFileSync(backup+'.json',JSON.stringify(metadata));await expect(replaceDatabase(a.db,backup,a.ctx.directory,'0.7.2-rc.4',()=>{})).rejects.toThrow('MAC');expect(snapshot(a.db)).toEqual(before);
});
it('ISO-12 retired context refuses delayed writes and suppresses a late response without touching B',async()=>{
 const a=café('A'),b=café('B'),before=snapshot(b.db);let release!:()=>void;const gate=new Promise<void>(resolve=>{release=resolve;});
 const delayed=a.ctx.run(()=>gate.then(()=>a.ctx.run(()=>a.s.orders.addProduct({tableId:'table-A',productId:'product-A'}))));const rejected=expect(delayed).rejects.toThrow('RETIRED');a.ctx.close();release();await rejected;expect(snapshot(b.db)).toEqual(before);
 const request=ipc(a);expect(()=>request.handlers.get(IPC.products)!(request.event)).toThrow('RETIRED');
});
it('ISO-13 receipt documents and durable jobs remain bound to their own DB',()=>{
 const a=café('A'),b=café('B');a.s.receipts.saveSettings({deviceName:'QA',displayName:'QA',autoPrint:false,paperWidth:80,copies:1});a.s.receipts.enqueueCopy({saleId:a.saleId,requestId:randomUUID()});
 expect(a.s.receipts.recentJobs()).toHaveLength(1);expect(b.s.receipts.recentJobs()).toEqual([]);expect(a.s.receipts.document(a.saleId).payload.businessDisplayName).toBe('Synthetic Café A');expect(b.s.receipts.document(b.saleId).payload.businessDisplayName).toBe('Synthetic Café B');
});
it('ISO-14 independent cent reports, cash and inventory are location-scoped',()=>{
 const a=café('A'),b=café('B',250,20);expect(independentFinance(a.db)).toMatchObject({revenue:100,cogs:50,operating:50});expect(independentFinance(b.db)).toMatchObject({revenue:250,cogs:50,operating:200});expect(a.s.finance.report({period:'ALL'}).sales.summary.salesCents).toBe(100);expect(b.s.finance.report({period:'ALL'}).sales.summary.salesCents).toBe(250);expect(a.s.finance.cashPreview({openingCents:0}).cashSalesCents).toBe(100);expect(b.s.finance.cashPreview({openingCents:0}).cashSalesCents).toBe(250);
});
it('ISO-16 binding survives reopening and same-install authenticated restore preserves full snapshots',async()=>{
 const a=café('A'),backup=path.join(root(),'same.sqlite'),before=snapshot(a.db);await createBackup(a.db,backup,'0.7.2-rc.4');a.sale();await replaceDatabase(a.db,backup,a.ctx.directory,'0.7.2-rc.4',()=>{});const reopened=open(a.directory);expect(reopened.binding).toEqual(a.id);expect(snapshot(reopened.database)).toEqual(before);a.ctx.close();expect(()=>open(a.directory)).toThrow('ALREADY_ACTIVE');assertDatabaseIntegrity(reopened.database);
});
it('ISO-17 missing/corrupt DB, missing key and ambiguous pilot paths never create replacements',()=>{
 const a=café('A');a.ctx.close();const bytes=fs.readFileSync(a.db.name);fs.unlinkSync(a.db.name);expect(()=>open(a.directory)).toThrow('MISSING_EXISTING');expect(fs.existsSync(a.db.name)).toBe(false);fs.writeFileSync(a.db.name,Buffer.alloc(1024,7));expect(()=>open(a.directory)).toThrow();expect(fs.readFileSync(a.db.name)).toEqual(Buffer.alloc(1024,7));fs.writeFileSync(a.db.name,bytes);
 fs.renameSync(path.join(a.directory,'fox-location-key'),path.join(a.directory,'key.saved'));expect(()=>open(a.directory)).toThrow('KEY_MISSING');fs.renameSync(path.join(a.directory,'key.saved'),path.join(a.directory,'fox-location-key'));fs.copyFileSync(a.db.name,path.join(a.directory,'fox.sqlite'));expect(()=>open(a.directory)).toThrow('AMBIGUOUS');
});
it('legacy missing expected DB cannot reset even through the explicit QA first-run flag',()=>{
 const directory=root();fs.writeFileSync(path.join(directory,'fox-data-identity.json'),'{}');expect(()=>open(directory,true)).toThrow('MISSING_EXISTING');expect(fs.existsSync(path.join(directory,'fox.sqlite'))).toBe(false);
});
it.each(['SAFETY_BACKUP','ORIGINAL_RENAMED','CANDIDATE_RENAMED'])('same-location restore interrupted at %s retains original rows and valid binding',async phase=>{
 const a=café('A'),backup=path.join(root(),'same.sqlite');await createBackup(a.db,backup,'0.7.2-rc.4');a.sale();const before=snapshot(a.db);
 await expect(replaceDatabase(a.db,backup,a.ctx.directory,'0.7.2-rc.4',()=>{},stage=>{if(stage===phase)throw Error('U2 injected interruption');})).rejects.toThrow('injected');
 if(a.db.open){expect(snapshot(a.db)).toEqual(before);a.ctx.close();}const ctx=open(a.directory);expect(snapshot(ctx.database)).toEqual(before);expect(ctx.binding).toEqual(a.id);assertDatabaseIntegrity(ctx.database);
});
it('unidentified legacy backup is not accepted into a bound location',async()=>{
 const a=café('A'),legacyRoot=root(),legacy=openDatabase(path.join(legacyRoot,'fox.sqlite'));try{const filename=path.join(root(),'legacy.sqlite');await createBackup(legacy,filename,'0.7.2-rc.4');const before=snapshot(a.db);await expect(replaceDatabase(a.db,filename,a.ctx.directory,'0.7.2-rc.4',()=>{})).rejects.toThrow('OWNERSHIP');expect(snapshot(a.db)).toEqual(before);}finally{legacy.close();}
});
it('partial enrollment cannot become a legacy first run or silently recreate data',()=>{
 const directory=root(),rename=fs.renameSync;vi.spyOn(fs,'renameSync').mockImplementation((from,to)=>{if(String(from).endsWith('fox-location-binding.json.next'))throw Error('Injected enrollment interruption');return rename(from,to);});
 expect(()=>initializeSyntheticLocation(directory,binding())).toThrow('interruption');vi.restoreAllMocks();expect(()=>open(directory,true)).toThrow('INCOMPLETE');expect(fs.existsSync(path.join(directory,'fox.sqlite'))).toBe(false);
});
it('restore stage substitution is detected before destination mutation or closure',async()=>{
 const a=café('A'),b=café('B'),backup=path.join(root(),'A.sqlite');await createBackup(a.db,backup,'0.7.2-rc.4');const before=snapshot(a.db),beforeB=snapshot(b.db),copy=fs.copyFileSync;
 b.db.pragma('wal_checkpoint(TRUNCATE)');vi.spyOn(fs,'copyFileSync').mockImplementation((source,destination,flags)=>copy(String(destination).endsWith('fox-restore-stage.sqlite')?b.db.name:source,destination,flags));
 await expect(replaceDatabase(a.db,backup,a.ctx.directory,'0.7.2-rc.4',()=>{})).rejects.toThrow('OWNERSHIP_STAGE');expect(a.db.open).toBe(true);expect(snapshot(a.db)).toEqual(before);expect(snapshot(b.db)).toEqual(beforeB);expect(fs.existsSync(path.join(a.ctx.directory,'fox-restore-stage.sqlite'))).toBe(false);
});
it('restore cannot use another operational directory and delayed read responses are suppressed',async()=>{
 const a=café('A'),b=café('B'),backup=path.join(root(),'A.sqlite');await createBackup(a.db,backup,'0.7.2-rc.4');const before=snapshot(b.db);await expect(replaceDatabase(a.db,backup,b.ctx.directory,'0.7.2-rc.4',()=>{})).rejects.toThrow('TARGET_CONTEXT');
 let release!:(value:string)=>void;const response=a.ctx.run(()=>new Promise<string>(resolve=>{release=resolve;})),rejected=expect(response).rejects.toThrow('RETIRED');a.ctx.close();release('old café result');await rejected;expect(snapshot(b.db)).toEqual(before);
});
it('successful restore may acknowledge its terminal restart after retiring the old context',async()=>{
 const a=café('A'),data={isMaintenance:()=>false,restore:async()=>{a.ctx.retire();return {ok:true,message:'Restarting'};}} as unknown as DataProtectionService,request=ipc(a,data);
 await expect(request.handlers.get(DATA_IPC.restore)!(request.event)).resolves.toEqual({ok:true,message:'Restarting'});expect(()=>request.handlers.get(IPC.products)!(request.event)).toThrow('RETIRED');
});
it('ISO-16 process kill after committed checkout recovers A only; B and binding remain exact',async()=>{
 const a=café('A'),b=café('B'),beforeB=snapshot(b.db);a.ctx.close();const outfile=path.join(root(),'process.cjs');
 await build({stdin:{contents:`import {openOperationalContext} from './electron/main/localOperationalContext';import {services,accepted,snapshot} from './tests/support/reliability';const c=openOperationalContext(process.argv[2]!,'0.7.2-rc.4'),s=services(c.database);const order=accepted(s.orders.addProduct({tableId:'table-A',productId:'product-A'})).order!;accepted(s.checkout.completeOrder({orderId:order.id}));console.log(JSON.stringify(snapshot(c.database)));setInterval(()=>{},1000);`,resolveDir:process.cwd(),loader:'ts'},outfile,bundle:true,platform:'node',format:'cjs',external:['better-sqlite3']});
 const child=spawn(process.execPath,[outfile,a.directory],{env:{...process.env,NODE_ENV:'test',ELECTRON_RUN_AS_NODE:'1',NODE_PATH:path.join(process.cwd(),'node_modules')},windowsHide:true,stdio:['ignore','pipe','pipe']});let expected:unknown;
 try{
  expected=await new Promise((resolve,reject)=>{let out='',err='';const timer=setTimeout(()=>reject(Error('U2 child did not reach committed barrier')),20000);child.stdout.on('data',chunk=>{out+=chunk;if(out.includes('\n')){clearTimeout(timer);try{resolve(JSON.parse(out.split('\n')[0]!));}catch(error){reject(error);}}});child.stderr.on('data',chunk=>{err+=chunk;});child.once('exit',code=>{clearTimeout(timer);reject(Error('U2 child exited before barrier '+code+' '+err));});});
 }finally{child.kill('SIGKILL');if(child.exitCode===null&&child.signalCode===null)await new Promise(resolve=>child.once('exit',resolve));}
 const reopened=open(a.directory);expect(snapshot(reopened.database)).toEqual(expected);expect(reopened.binding).toEqual(a.id);expect(snapshot(b.db)).toEqual(beforeB);assertDatabaseIntegrity(reopened.database);assertInventoryInvariants(reopened.database);
},30000);
