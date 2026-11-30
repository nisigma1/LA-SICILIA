import {expect,it,vi} from 'vitest';
import {createHash,generateKeyPairSync,randomUUID,sign} from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createLaDesktopUpdate,verifyWindowsUpdateSigner} from '../electron/main/laDesktopUpdate';
import {fileHash} from '../electron/database/backups';
import {laUpdateAppId,laUpdateReleaseBase,readUpdateDescriptor,validateUpdateConfig,type LaUpdateDescriptor} from '../electron/main/laUpdateProtocol';
import {admitOfflineFiles,openOfflineContext,setupOpenOfflineProfile} from '../electron/main/laOfflineProfile';
import {createRepositories} from '../electron/database/repositories';
import {createConfigurationService} from '../electron/database/configuration';
import {createOrderService} from '../electron/database/orders';
import {createCheckoutService} from '../electron/database/checkout';
import {accepted} from './support/reliability';

const {privateKey,publicKey} = generateKeyPairSync('ed25519');
const config = {
  feed:'https://updates.example.test/la-sicilia-update.json',
  publicKey:publicKey.export({type:'spki',format:'pem'}).toString(),signer:'CN=Synthetic LA SICILIA signer',sequence:1,
};
const installer=Buffer.concat([Buffer.from('MZ'),Buffer.alloc(4094,1)]);
const candidate:LaUpdateDescriptor={
  format:1,appId:laUpdateAppId,schema:11,sequence:2,commit:'1'.repeat(40),sourceSha256:'2'.repeat(64),
  version:'0.7.2-rc.5',url:'https://updates.example.test/LA-SICILIA-MALERA-POS-Setup-0.7.2-rc.5-x64.exe',
  bytes:installer.length,sha256:createHash('sha256').update(installer).digest('hex'),
};
const protector={protect:(value:Buffer)=>Buffer.from(value),unprotect:(value:Buffer)=>Buffer.from(value)};
function signed(info:unknown,key=privateKey) {
  const payload=Buffer.from(JSON.stringify(info));
  return JSON.stringify({payload:payload.toString('base64'),signature:sign(null,payload,key).toString('base64')});
}
function transport(descriptor:string, binary=installer, feed=config.feed) {
  return vi.fn<typeof fetch>(async url=>{
    const address=String(url);
    const response=new Response(address===feed?descriptor:new Uint8Array(binary));
    Object.defineProperty(response,'url',{value:address});
    return response;
  });
}
function fixture() {
  const folder=fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(),'fox-qa-la-update-')));
  const root=path.join(folder,'offline-v1');
  fs.mkdirSync(root);
  setupOpenOfflineProfile(root,protector);
  return {folder,root,cache:path.join(folder,'updates-v1'),close:()=>fs.rmSync(folder,{recursive:true,force:true})};
}

it.each(['Windows publisher and release signature','release signature'] as const)('stages an update trusted by %s and takes a complete backup before installing',async trust=>{
  const qa=fixture();
  const releaseOnly=trust === 'release signature';
  const runtimeConfig=releaseOnly ? {...config,signer:null,feed:`${laUpdateReleaseBase}/latest/download/la-sicilia-update.json`} : config;
  const release=releaseOnly ? {...candidate,url:`${laUpdateReleaseBase}/download/la-update-2/LA-SICILIA-MALERA-POS-Setup-0.7.2-rc.5-x64.exe`} : candidate;
  try{
    const ctx=openOfflineContext(admitOfflineFiles(qa.root,protector));
    let saleId:string,productId:string;
    try{
      const db=ctx.database,repos=createRepositories(db),stock=createConfigurationService(db,repos,true);
      const product=repos.listProducts()[0]!;
      productId=product.id;
      accepted(stock.updateProduct({...product,trackInventory:true}));
      accepted(stock.addSupply({productId,quantity:10,requestId:randomUUID()}));
      const orders=createOrderService(db,repos);
      const tableId=repos.listTables()[0]!.id;
      const order=accepted(orders.addProduct({tableId,productId})).order!;
      saleId=accepted(createCheckoutService(db,orders,{internalOnly:true}).completeOrder({orderId:order.id})).orderId;
    }finally{ctx.close();}
    const updater=createLaDesktopUpdate(runtimeConfig,qa.root,protector);
    if(releaseOnly){
      await expect(updater.check(transport(signed(release,generateKeyPairSync('ed25519').privateKey),installer,runtimeConfig.feed))).rejects.toThrow('signature failed');
      expect(()=>readUpdateDescriptor(Buffer.from(signed({...release,url:release.url.replace('/LA-SICILIA/','/DUO-BAR/')})),runtimeConfig)).toThrow('release channel');
    }
    const fetchUpdate=transport(signed(release),installer,runtimeConfig.feed);
    await updater.check(fetchUpdate);
    expect(fetchUpdate).toHaveBeenCalledTimes(2);
    expect(fs.existsSync(path.join(qa.cache,'attempt.json'))).toBe(false);
    const verifySigner=vi.fn();
    const launch=vi.fn(async ()=>2147483647);
    expect(await updater.apply(verifySigner,launch)).toBe('installing');
    expect(verifySigner).toHaveBeenCalledTimes(releaseOnly ? 0 : 1);
    expect(launch).toHaveBeenCalledOnce();
    const backups=path.join(qa.cache,'backups');
    const copy=path.join(backups,fs.readdirSync(backups)[0]!);
    const evidence=JSON.parse(fs.readFileSync(path.join(copy,'verification.json'),'utf8'));
    for(const name of ['fox.sqlite','fox-staff-security.sqlite','la-offline.json','la-profile-key']){
      expect(await fileHash(path.join(qa.root,'profile-v1',name))).toBe(evidence.files[name]);
      expect(await fileHash(path.join(copy,'profile-v1',name))).toBe(evidence.files[name]);
    }
    const restored=openOfflineContext(admitOfflineFiles(copy,protector));
    try{
      expect(restored.database.prepare('SELECT payment_method FROM order_payments WHERE order_id=?').get(saleId)).toEqual({payment_method:'CASH'});
      expect(restored.database.prepare('SELECT payload_hash FROM receipt_documents WHERE sale_id=?').get(saleId)).toMatchObject({payload_hash:expect.stringMatching(/^[a-f0-9]{64}$/)});
      expect(createRepositories(restored.database).listProducts().find(p=>p.id===productId)?.stockQuantity).toBe(9);
    }finally{restored.close();}
    const installedConfig={...runtimeConfig,sequence:2};
    await expect(createLaDesktopUpdate(installedConfig,qa.root,protector,{sourceCommit:'3'.repeat(40),sourceSha256:candidate.sourceSha256}).apply(verifySigner,launch)).rejects.toThrow('staged release');
    expect(await createLaDesktopUpdate(installedConfig,qa.root,protector,{sourceCommit:candidate.commit,sourceSha256:candidate.sourceSha256}).apply(verifySigner,launch)).toBe('continue');
    expect(launch).toHaveBeenCalledOnce();
    expect(fs.existsSync(path.join(qa.cache,'pending.json'))).toBe(false);
  }finally{qa.close();}
});

it('rejects invalid trust, wrong edition and cached tampering, ignores older releases, and protects a damaged local backup',async()=>{
  const qa=fixture();
  try{
    const updater=createLaDesktopUpdate(config,qa.root,protector);
    const envelope=signed(candidate);
    expect(()=>validateUpdateConfig({...config,publicKey:privateKey.export({type:'pkcs8',format:'pem'}).toString()})).toThrow();
    expect(()=>readUpdateDescriptor(Buffer.from(signed({...candidate,appId:'com.foxkafeteri.pos'})),config)).toThrow();
    expect(()=>readUpdateDescriptor(Buffer.from(signed(candidate,generateKeyPairSync('ed25519').privateKey)),config)).toThrow();
    expect(()=>readUpdateDescriptor(Buffer.from(signed({...candidate,url:'https://elsewhere.example/LA-SICILIA-MALERA-POS-Setup-0.7.2-rc.5-x64.exe'})),config)).toThrow();
    const old=transport(signed({...candidate,sequence:1}));
    await updater.check(old);
    expect(old).toHaveBeenCalledOnce();
    await expect(updater.check(transport(envelope,Buffer.concat([installer,Buffer.from([1])])))).rejects.toThrow();
    expect(fs.existsSync(path.join(qa.cache,'pending.json'))).toBe(false);
    await updater.check(transport(envelope));
    const staged=path.join(qa.cache,`installer-${candidate.sha256}.exe`);
    if(process.platform==='win32') expect(()=>verifyWindowsUpdateSigner(staged,config.signer)).toThrow();
    fs.writeFileSync(staged,Buffer.alloc(installer.length,4));
    const launch=vi.fn(async ()=>2147483647);
    const verifySigner=vi.fn();
    await expect(updater.apply(verifySigner,launch)).rejects.toThrow('checksum');
    expect(verifySigner).not.toHaveBeenCalled();
    await updater.check(transport(envelope));
    fs.writeFileSync(path.join(qa.root,'profile-v1','la-profile-key'),'broken');
    await expect(updater.apply(verifySigner,launch)).rejects.toThrow();
    expect(launch).not.toHaveBeenCalled();
    expect(fs.existsSync(path.join(qa.cache,'attempt.json'))).toBe(false);
  }finally{qa.close();}
});
