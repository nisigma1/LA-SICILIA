import fs from 'node:fs';
import path from 'node:path';
import {createCipheriv,createDecipheriv,hkdfSync,randomBytes,randomUUID} from 'node:crypto';
import {pipeline} from 'node:stream/promises';
import type {LocalOperationalContext} from '../main/localOperationalContext';
import {offlineFilesForContext,offlinePath} from '../main/laOfflineProfile';
import {replaceDatabase} from './restore';

const magic=Buffer.from('LASICILIA-BKP01\n');
const maxSize=8*1024**3,tagSize=16;
function local(context:LocalOperationalContext){context.assertActive();const files=offlineFilesForContext(context);if(!files)throw Error('FOX_LA_OFFLINE_CONTEXT');return files;}
function metadata(context:LocalOperationalContext){return Buffer.from(JSON.stringify({edition:'LA_SICILIA_OFFLINE_V1',schema:11,binding:context.binding}));}
function derive(master:Buffer,salt:Buffer){return Buffer.from(hkdfSync('sha256',master,salt,'LA_SICILIA_BACKUP_V1',32));}
function remove(file:string){if(fs.existsSync(file))fs.unlinkSync(file);}
function destination(context:LocalOperationalContext,file:string,installRoot?:string){
 const files=local(context);
 if(!path.isAbsolute(file)||path.extname(file).toLowerCase()!=='.lasiciliabackup'||/[\x00-\x1f]/.test(file))throw Error('FOX_LA_BACKUP_PATH');
 const directory=path.dirname(file);
 if(fs.realpathSync.native(directory).toLowerCase()!==path.resolve(directory).toLowerCase()||fs.existsSync(file))throw Error('FOX_LA_BACKUP_PATH');
 for(const root of [files.root,installRoot])if(root){
  const relative=path.relative(fs.realpathSync.native(root),file);
  if(!relative.startsWith('..'+path.sep)&&relative!=='..'&&!path.isAbsolute(relative))throw Error('FOX_LA_BACKUP_PATH');
 }
}
export async function createOfflineBackup(context:LocalOperationalContext,file:string,assertAuthority:()=>void,installRoot?:string,internal=false){
 const files=local(context);if(!internal)destination(context,file,installRoot);
 assertAuthority();
 const staging=offlinePath(files.directory,'archive-source-'+randomUUID()+'.sqlite');
 const temporary=path.join(path.dirname(file),'.la-archive-'+randomUUID()+'.partial');
 const salt=randomBytes(32),nonce=randomBytes(12),prefix=Buffer.concat([magic,salt,nonce]),key=derive(files.key,salt);
 let owned=false,snapshotOwned=false,published=false;
 try{
  fs.closeSync(fs.openSync(staging,'wx',0o600));snapshotOwned=true;
  await context.database.backup(staging);files.verifyDatabase(staging);
  if(fs.statSync(staging).size>maxSize)throw Error('FOX_LA_BACKUP_SIZE');
  assertAuthority();
  const cipher=createCipheriv('aes-256-gcm',key,nonce);cipher.setAAD(Buffer.concat([prefix,metadata(context)]));
  const fd=fs.openSync(temporary,'wx',0o600);owned=true;
  try{fs.writeFileSync(fd,prefix);}finally{fs.closeSync(fd);}
  await pipeline(fs.createReadStream(staging),cipher,fs.createWriteStream(temporary,{flags:'a'}));
  const out=fs.openSync(temporary,'a');try{fs.writeFileSync(out,cipher.getAuthTag());fs.fsyncSync(out);}finally{fs.closeSync(out);}
  assertAuthority();
  // Publish only complete bytes. A same-directory hard link is exclusive and atomic on NTFS.
  fs.linkSync(temporary,file);published=true;
  return {createdAt:new Date().toISOString()};
 }catch(error){if(published)remove(file);throw error;}
 finally{
  key.fill(0);if(owned)remove(temporary);
  if(snapshotOwned)for(const suffix of ['','-wal','-shm'])remove(staging+suffix);
 }
}
async function openArchive(context:LocalOperationalContext,source:string,target:string){
 const files=local(context),stat=fs.lstatSync(source);
 if(!path.isAbsolute(source)||path.extname(source).toLowerCase()!=='.lasiciliabackup'||!stat.isFile()||stat.isSymbolicLink()||stat.nlink!==1||stat.size<magic.length+60||stat.size>maxSize+magic.length+60)throw Error('FOX_LA_BACKUP_FORMAT');
 const handle=await fs.promises.open(source,'r');
 try{
  const opened=await handle.stat();if(opened.ino!==stat.ino||opened.dev!==stat.dev||opened.size!==stat.size)throw Error('FOX_LA_BACKUP_FORMAT');
  const prefix=Buffer.alloc(magic.length+44),tag=Buffer.alloc(tagSize);
  if((await handle.read(prefix,0,prefix.length,0)).bytesRead!==prefix.length||!prefix.subarray(0,magic.length).equals(magic)||(await handle.read(tag,0,tagSize,stat.size-tagSize)).bytesRead!==tagSize)throw Error('FOX_LA_BACKUP_FORMAT');
  const key=derive(files.key,prefix.subarray(magic.length,magic.length+32));
  try{
   const decipher=createDecipheriv('aes-256-gcm',key,prefix.subarray(magic.length+32));decipher.setAAD(Buffer.concat([prefix,metadata(context)]));decipher.setAuthTag(tag);
   await pipeline(handle.createReadStream({start:prefix.length,end:stat.size-tagSize-1,autoClose:false}),decipher,fs.createWriteStream(target,{flags:'r+',mode:0o600}));
   const out=fs.openSync(target,'r+');try{fs.fsyncSync(out);}finally{fs.closeSync(out);}
   files.verifyDatabase(target);
  }finally{key.fill(0);}
 }finally{await handle.close();}
}
export async function restoreOfflineBackup(context:LocalOperationalContext,file:string,version:string,stop:()=>void,assertAuthority:()=>void,inject?:(stage:string)=>void){
 const files=local(context),staging=offlinePath(files.directory,'archive-restore-'+randomUUID()+'.sqlite');
 assertAuthority();
 fs.closeSync(fs.openSync(staging,'wx',0o600));
 try{
  await openArchive(context,file,staging);
  assertAuthority();
  return await replaceDatabase(context.database,staging,files.directory,version,stop,inject,assertAuthority,{
   profile:'dynamic-v11',
   prepare(stage){files.verifyDatabase(staging);fs.copyFileSync(staging,stage,fs.constants.COPYFILE_EXCL);files.verifyDatabase(stage);},
   async safetyBackup(){
    const safe=offlinePath(files.directory,'before-restore-'+randomUUID()+'.lasiciliabackup');
    await createOfflineBackup(context,safe,assertAuthority,undefined,true);return safe;
   }
  });
 }finally{for(const suffix of ['','-wal','-shm'])remove(staging+suffix);}
}
