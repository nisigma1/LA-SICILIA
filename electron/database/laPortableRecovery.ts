import fs from 'node:fs';
import path from 'node:path';
import {createCipheriv,createDecipheriv,hkdfSync,randomBytes,randomUUID,type CipherGCM} from 'node:crypto';
import {pipeline} from 'node:stream/promises';
import {setImmediate as yieldToEventLoop} from 'node:timers/promises';
import type {FileHandle} from 'node:fs/promises';
import Database from 'better-sqlite3';
import type {LocalOperationalContext} from '../main/localOperationalContext';
import {createOfflineRecoveryStage,discardOfflineRecoveryStage,offlineFilesForContext,offlinePath,offlineProfileExists,publishRecoveredOfflineProfile,type OfflineProtector} from '../main/laOfflineProfile';
import {validateStaffStore} from '../security/staffStore';
import {registerDynamicFunctions} from './dynamicSchema';

const magic=Buffer.from('LASICILIA-REC01\n');
const kitMagic=Buffer.from('LASICILIA-KEY01\n');
const prefixSize=magic.length+16+32+12,tagSize=16;
const maxStoreBytes=8*1024**3,maxHeaderBytes=4096;
const archiveExt='.lasiciliarecovery',kitExt='.lasiciliakey';
const recoveryDomain='LA_SICILIA_PORTABLE_RECOVERY_V1';

function protectedFile(file:string,extension:string){
 if(!path.isAbsolute(file)||path.extname(file).toLowerCase()!==extension||/[\x00-\x1f]/.test(file))throw Error('FOX_LA_RECOVERY_PATH');
 const parent=path.dirname(file);
 if(path.relative(fs.realpathSync.native(parent),path.resolve(parent))!=='')throw Error('FOX_LA_RECOVERY_PATH');
 return path.join(parent,path.basename(file));
}
function inside(root:string,file:string){
 const relative=path.relative(fs.realpathSync.native(root),file);
 return relative!=='..'&&!relative.startsWith('..'+path.sep)&&!path.isAbsolute(relative);
}
function discard(file:string){try{fs.unlinkSync(file);}catch(error){if((error as NodeJS.ErrnoException).code!=='ENOENT')throw error;}}
function discardSnapshot(file:string){for(const suffix of ['','-wal','-shm','-journal'])discard(file+suffix);}
function derive(secret:Buffer,salt:Buffer){return Buffer.from(hkdfSync('sha256',secret,salt,recoveryDomain,32));}
function writeExclusive(file:string,value:Buffer){
 const handle=fs.openSync(file,'wx',0o600);
 try{fs.writeFileSync(handle,value);fs.fsyncSync(handle);}catch(error){fs.closeSync(handle);discard(file);throw error;}
 fs.closeSync(handle);
}
function publishFile(staging:string,target:string){
 try{fs.linkSync(staging,target);}catch(error){
  if(!['ENOTSUP','ENOSYS','EPERM','EINVAL','EXDEV'].includes((error as NodeJS.ErrnoException).code??''))throw error;
  // Some removable Windows filesystems lack hard links. A partial copy cannot
  // pass archive authentication, and the exclusive copy preserves prior files.
  fs.copyFileSync(staging,target,fs.constants.COPYFILE_EXCL);
 }
 try{const fd=fs.openSync(target,'r+');try{fs.fsyncSync(fd);}finally{fs.closeSync(fd);}}
 catch(error){discard(target);throw error;}
}
function snapshotPair(context:LocalOperationalContext,operational:string,security:string,assertAuthority:()=>void){
 const files=offlineFilesForContext(context);
 if(!files||context.database.inTransaction)throw Error('FOX_LA_RECOVERY_CONTEXT');
 const lock=new Database(files.database,{fileMustExist:true});
 let staff:Database.Database|undefined;
 try{
  staff=new Database(files.staff,{fileMustExist:true});
  lock.exec('BEGIN IMMEDIATE');
  try{
   staff.exec('BEGIN IMMEDIATE');
   try{
    assertAuthority();
    for(const [source,target] of [[files.database,operational],[files.staff,security]] as const){
     const reader=new Database(source,{readonly:true,fileMustExist:true});
     try{
      // Both write reservations above remain in force while SQLite snapshots
      // the committed contents, including the WAL, in one operation.
      registerDynamicFunctions(reader);
      reader.prepare('VACUUM INTO ?').run(target);
     }finally{reader.close();}
    }
    assertAuthority();
   }finally{staff.exec('ROLLBACK');}
  }finally{lock.exec('ROLLBACK');}
 }finally{staff?.close();lock.close();}
 files.verifyDatabase(operational);
 const captured=new Database(security,{readonly:true,fileMustExist:true});
 try{validateStaffStore(captured,files.binding,2);}finally{captured.close();}
}

function writeAll(handle:number,bytes:Buffer,position:number){
 let offset=0;
 while(offset<bytes.length){
  const bytesWritten=fs.writeSync(handle,bytes,offset,bytes.length-offset,position+offset);
  if(!bytesWritten)throw Error('FOX_LA_RECOVERY_WRITE');
  offset+=bytesWritten;
 }
 return position+offset;
}
async function encryptSnapshots(archive:string,cipher:CipherGCM,header:Buffer[],snapshots:string[]){
 // Keep the staged prefix intact and write bounded chunks. Yield between
 // chunks so the POS remains responsive during a large backup.
 const output=fs.openSync(archive,'r+');
 let position=prefixSize;
 try{
  for(const segment of header)position=writeAll(output,cipher.update(segment),position);
  const chunk=Buffer.allocUnsafe(1024*1024);
  for(const file of snapshots){
   const input=fs.openSync(file,'r');
   try{
    let bytesRead=fs.readSync(input,chunk,0,chunk.length,null);
    while(bytesRead){
     position=writeAll(output,cipher.update(chunk.subarray(0,bytesRead)),position);
     await yieldToEventLoop();
     bytesRead=fs.readSync(input,chunk,0,chunk.length,null);
    }
   }finally{fs.closeSync(input);}
  }
  position=writeAll(output,cipher.final(),position);
  writeAll(output,cipher.getAuthTag(),position);
  fs.fsyncSync(output);
 }finally{fs.closeSync(output);}
}

export async function createPortableOfflineBackup(context:LocalOperationalContext,archiveFile:string,kitFile:string,assertAuthority:()=>void,installRoot?:string){
 context.assertActive();
 const files=offlineFilesForContext(context);
 if(!files)throw Error('FOX_LA_RECOVERY_CONTEXT');
 const archive=protectedFile(archiveFile,archiveExt),kit=protectedFile(kitFile,kitExt);
 if(path.relative(path.dirname(archive),path.dirname(kit))===''||fs.existsSync(archive)||fs.existsSync(kit)||
    [archive,kit].some(file=>inside(files.root,file)||(installRoot&&inside(installRoot,file))))throw Error('FOX_LA_RECOVERY_DESTINATION');
 const id=randomBytes(16),secret=randomBytes(32),salt=randomBytes(32),nonce=randomBytes(12),key=derive(secret,salt);
 const prefix=Buffer.concat([magic,id,salt,nonce]),kitBytes=Buffer.concat([kitMagic,id,secret]);
 const pendingId=randomUUID(),op=offlinePath(files.directory,'portable-op-'+pendingId+'.sqlite'),staff=offlinePath(files.directory,'portable-staff-'+pendingId+'.sqlite');
 const tempArchive=path.join(path.dirname(archive),'.la-recovery-'+pendingId+'.partial'),tempKit=path.join(path.dirname(kit),'.la-key-'+pendingId+'.partial');
 let ownedOp=false,ownedStaff=false,ownedArchive=false,ownedKit=false,publishedArchive=false,publishedKit=false;
 try{
  assertAuthority();
  writeExclusive(op,Buffer.alloc(0));ownedOp=true;
  writeExclusive(staff,Buffer.alloc(0));ownedStaff=true;
  snapshotPair(context,op,staff,assertAuthority);
  const opBytes=fs.statSync(op).size,staffBytes=fs.statSync(staff).size;
  if([opBytes,staffBytes].some(n=>n<512||n>maxStoreBytes))throw Error('FOX_LA_RECOVERY_SIZE');
  const header=Buffer.from(JSON.stringify({format:1,edition:'LA_SICILIA_OFFLINE_V1',schema:11,staffSchema:2,binding:files.binding,
   sourceProof:files.databaseProof(),opBytes,staffBytes}));
  const headerLength=Buffer.alloc(4);headerLength.writeUInt32BE(header.length);
  const cipher=createCipheriv('aes-256-gcm',key,nonce);cipher.setAAD(prefix);
  writeExclusive(tempArchive,prefix);ownedArchive=true;
  await encryptSnapshots(tempArchive,cipher,[headerLength,header],[op,staff]);
  writeExclusive(tempKit,kitBytes);ownedKit=true;
  assertAuthority();
  publishFile(tempArchive,archive);publishedArchive=true;
  publishFile(tempKit,kit);publishedKit=true;
  return {createdAt:new Date().toISOString()};
 }catch(error){
  if(publishedArchive)discard(archive);if(publishedKit)discard(kit);
  throw error;
 }finally{
  secret.fill(0);kitBytes.fill(0);key.fill(0);
  if(ownedArchive)discard(tempArchive);if(ownedKit)discard(tempKit);
  if(ownedOp)discardSnapshot(op);if(ownedStaff)discardSnapshot(staff);
 }
}
async function openFile(file:string,extension:string,maxSize:number){
 const target=protectedFile(file,extension),before=fs.lstatSync(target);
 if(!before.isFile()||before.isSymbolicLink()||before.nlink!==1||before.size>maxSize)throw Error('FOX_LA_RECOVERY_PATH');
 const handle=await fs.promises.open(target,'r');
 try{
  const after=await handle.stat();
  if(after.ino!==before.ino||after.dev!==before.dev||after.size!==before.size)throw Error('FOX_LA_RECOVERY_PATH');
  return {handle,size:after.size};
 }catch(error){await handle.close();throw error;}
}
async function readExactly(handle:FileHandle,size:number,position:number){
 const bytes=Buffer.alloc(size);let offset=0;
 while(offset<size){
  const {bytesRead}=await handle.read(bytes,offset,size-offset,position+offset);
  if(!bytesRead)throw Error('FOX_LA_RECOVERY_FORMAT');offset+=bytesRead;
 }
 return bytes;
}
async function decryptPair(archive:string,kit:string,quarantine:string){
 const kitFile=await openFile(kit,kitExt,kitMagic.length+48);
 let kitBytes:Buffer;
 try{
  if(kitFile.size!==kitMagic.length+48)throw Error('FOX_LA_RECOVERY_KIT');
  kitBytes=await readExactly(kitFile.handle,kitFile.size,0);
 }finally{await kitFile.handle.close();}
 try{
  if(!kitBytes.subarray(0,kitMagic.length).equals(kitMagic))throw Error('FOX_LA_RECOVERY_KIT');
  const archiveFile=await openFile(archive,archiveExt,prefixSize+4+maxHeaderBytes+2*maxStoreBytes+tagSize);
  try{
   if(archiveFile.size<prefixSize+tagSize+1028)throw Error('FOX_LA_RECOVERY_FORMAT');
   const prefix=await readExactly(archiveFile.handle,prefixSize,0);
   if(!prefix.subarray(0,magic.length).equals(magic)||!prefix.subarray(magic.length,magic.length+16).equals(kitBytes.subarray(kitMagic.length,kitMagic.length+16)))throw Error('FOX_LA_RECOVERY_KIT');
   const tag=await readExactly(archiveFile.handle,tagSize,archiveFile.size-tagSize),key=derive(kitBytes.subarray(kitMagic.length+16),prefix.subarray(magic.length+16,magic.length+48));
   try{
    const decipher=createDecipheriv('aes-256-gcm',key,prefix.subarray(magic.length+48));decipher.setAAD(prefix);decipher.setAuthTag(tag);
    await pipeline(archiveFile.handle.createReadStream({start:prefixSize,end:archiveFile.size-tagSize-1,autoClose:false}),decipher,fs.createWriteStream(quarantine,{flags:'r+',mode:0o600}));
   }finally{key.fill(0);}
  }finally{await archiveFile.handle.close();}
 }finally{kitBytes.fill(0);}
}
export async function recoverPortableOfflineProfile(root:string,protector:OfflineProtector,archive:string,kit:string,pin:unknown,checkpoint?:(point:string)=>void){
 if(offlineProfileExists(root))throw Error('FOX_LA_OFFLINE_ALREADY_SETUP');
 if(pin!==null&&(typeof pin!=='string'||!/^\d{6,8}$/.test(pin)))throw Error('FOX_LA_RECOVERY_OWNER');
 const pending=createOfflineRecoveryStage(root);
 const quarantine=offlinePath(pending,'archive.bin');
 try{
  writeExclusive(quarantine,Buffer.alloc(0));
  await decryptPair(archive,kit,quarantine);
  checkpoint?.('ARCHIVE_AUTHENTICATED');
  const plaintext=await fs.promises.open(quarantine,'r');
  let header:{binding:unknown;sourceProof:string};
  try{
   const length=(await readExactly(plaintext,4,0)).readUInt32BE();
   if(length<1||length>maxHeaderBytes)throw Error('FOX_LA_RECOVERY_FORMAT');
   const wire=JSON.parse((await readExactly(plaintext,length,4)).toString('utf8'));
   if(!wire||Object.keys(wire).sort().join(',')!=='binding,edition,format,opBytes,schema,sourceProof,staffBytes,staffSchema'||
      wire.format!==1||wire.edition!=='LA_SICILIA_OFFLINE_V1'||wire.schema!==11||wire.staffSchema!==2||
      typeof wire.sourceProof!=='string'||!/^[a-f0-9]{64}$/.test(wire.sourceProof)||
      [wire.opBytes,wire.staffBytes].some(n=>!Number.isSafeInteger(n)||n<512||n>maxStoreBytes)||
      (await plaintext.stat()).size!==4+length+wire.opBytes+wire.staffBytes)throw Error('FOX_LA_RECOVERY_FORMAT');
   let offset=4+length;
   for(const [name,size] of [['fox.sqlite',wire.opBytes],['fox-staff-security.sqlite',wire.staffBytes]] as const){
    const output=fs.createWriteStream(offlinePath(pending,name),{flags:'wx',mode:0o600});
    await pipeline(plaintext.createReadStream({start:offset,end:offset+size-1,autoClose:false}),output);
    offset+=size;
   }
   header=wire;
  }finally{await plaintext.close();}
  discard(quarantine);
  await publishRecoveredOfflineProfile(root,pending,protector,header.binding,header.sourceProof,pin,checkpoint);
 }finally{
  discardOfflineRecoveryStage(root,pending);
 }
}
