import {decodeRecoverySource as source,decodeRecoveryBackupHeader as decodeHeader,decodeRecoverySecurityState as securityState,backupMetadata as metadata,recoveryHeaderBytes,type RecoverySource,type RecoverySecurityState,type Metadata,type RecoveryHeader} from '../../control-plane/src/recovery-backup-format';
export {recoveryHeaderBytes};
export type {RecoverySource,RecoverySecurityState,RecoveryHeader};
import fs from 'node:fs';
import path from 'node:path';
import {createCipheriv,createDecipheriv,createHash,createPublicKey,hkdfSync,randomBytes,randomUUID,verify} from 'node:crypto';
import {assertQaDirectory} from '../database/safety';
import Database from 'better-sqlite3';
import {inspectDatabase} from '../database/health';
import {base64url,canonicalJson,deviceThumbprint,exact,identifier,integer,licenseCheck,parseCanonicalJson,publicDeviceKey} from '../../control-plane/src/license-format';

// QA-only primitive. It neither grants restore authority nor admits an operational SQLite context, creates
// an OWNER, publishes a profile, or upgrades any operational/security database.
const MAGIC=Buffer.from('FOXRECOVERYQA1\r\n','ascii'); // exactly 16 bytes
const MAX_SNAPSHOT=8*1024**3,MAX_HISTORY=1024**2,MAX_HEADER=8192,CHUNK=1024**2;
export interface RecoveryHistory {id:string;name:string;role:'OWNER'|'MANAGER'|'WAITER';createdAt:number}
export interface RecoveryPolicy {root:string;release:boolean;packaged:boolean;explicitQA:boolean}
function hash(bytes:Uint8Array){return createHash('sha256').update(bytes).digest('hex');}
function history(value:unknown):RecoveryHistory[]{
 licenseCheck(Array.isArray(value)&&value.length<=10000);const ids=new Set<string>();
 const records=value.map(v=>{const r=exact(v,['id','name','role','createdAt']);const id=identifier(r.id);licenseCheck(!ids.has(id));ids.add(id);
  licenseCheck(typeof r.name==='string'&&r.name.trim().length>0&&r.name.length<=80&&['OWNER','MANAGER','WAITER'].includes(String(r.role)));integer(r.createdAt);
  return {...r} as unknown as RecoveryHistory;});
 licenseCheck(Buffer.byteLength(canonicalJson(records))<=MAX_HISTORY);return records;
}
function assertPolicy(p:RecoveryPolicy){
 if(process.env.NODE_ENV!=='test'||p.release||p.packaged||!p.explicitQA)throw Error('FOX_RECOVERY_QA_ONLY');assertQaDirectory(p.root);
 const s=fs.lstatSync(p.root);licenseCheck(s.isDirectory()&&!s.isSymbolicLink(),'RECOVERY_PATH');
}
function openFile(file:string,root?:string):number {
 const absolute=path.resolve(file),s=fs.lstatSync(absolute);licenseCheck(s.isFile()&&!s.isSymbolicLink()&&s.nlink===1,'RECOVERY_PATH');
 if(root)licenseCheck(path.dirname(fs.realpathSync.native(absolute))===fs.realpathSync.native(root),'RECOVERY_PATH');
 const fd=fs.openSync(absolute,fs.constants.O_RDONLY);
 try{const now=fs.fstatSync(fd);licenseCheck(now.isFile()&&now.nlink===1&&now.dev===s.dev&&now.ino===s.ino&&now.size===s.size,'RECOVERY_PATH');return fd;}catch(error){fs.closeSync(fd);throw error;}
}
function read(fd:number,n:number,offset:number):Buffer {
 const b=Buffer.alloc(n);let done=0;while(done<n){const count=fs.readSync(fd,b,done,n-done,offset+done);licenseCheck(count>0,'RECOVERY_TRUNCATED');done+=count;}return b;
}
function write(fd:number,b:Uint8Array){let done=0;while(done<b.length){const count=fs.writeSync(fd,b,done,b.length-done);licenseCheck(count>0,'RECOVERY_WRITE');done+=count;}}
function copy(fd:number,offset:number,length:number,consume:(b:Buffer)=>void){for(let pos=0;pos<length;){const b=read(fd,Math.min(CHUNK,length-pos),offset+pos);consume(b);pos+=b.length;}}
function fileDigest(fd:number,offset:number,length:number){const h=createHash('sha256');copy(fd,offset,length,b=>h.update(b));return h.digest('hex');}
function dataAad(h:Metadata&{wrappedKey:string;wrapTag:string}){return Buffer.from('FOX_BACKUP_DATA_QA_V1\0'+canonicalJson({...metadata(h),wrappedKey:h.wrappedKey,wrapTag:h.wrapTag}));}
function wrapAad(h:Metadata){return Buffer.from('FOX_BACKUP_WRAP_QA_V1\0'+canonicalJson(metadata(h)));}
function wrappingKey(ownerKey:Buffer,h:Metadata){return Buffer.from(hkdfSync('sha256',ownerKey,base64url(h.salt,32),Buffer.from('FOX_BACKUP_WRAP_KEY_QA_V1\0'+hash(wrapAad(h))),32));}
function key(value:Buffer|undefined):Buffer {if(!Buffer.isBuffer(value)||value.length!==32)throw Error('RECOVERY KEY UNAVAILABLE — BACKUP CANNOT BE DECRYPTED');return value;}
function keyError():never {throw Error('RECOVERY KEY UNAVAILABLE — BACKUP CANNOT BE DECRYPTED');}
function validateSnapshot(file:string,schema:RecoverySource['operationalSchema']){
 // Even read-only SQLite can create empty WAL/SHM for a WAL-mode snapshot.
 // Own only sidecars absent before this private validation; never discard WAL data.
 const sidecars=[file+'-wal',file+'-shm'];licenseCheck(sidecars.every(p=>!fs.existsSync(p)),'RECOVERY_SNAPSHOT_NOT_STANDALONE');
 const db=new Database(file,{readonly:true,fileMustExist:true});try{inspectDatabase(db,true,schema===11?'dynamic-v11':'dynamic-v10');}finally{
  db.close();const wal=sidecars[0]!;
  licenseCheck(!fs.existsSync(wal)||fs.lstatSync(wal).isFile()&&!fs.lstatSync(wal).isSymbolicLink()&&fs.lstatSync(wal).size===0,'RECOVERY_SNAPSHOT_CHANGED');
  for(const p of sidecars)if(fs.existsSync(p)){const s=fs.lstatSync(p);licenseCheck(s.isFile()&&!s.isSymbolicLink()&&s.nlink===1,'RECOVERY_PATH');fs.unlinkSync(p);}
 }
}
export function generateOwnerRecoveryKey():Buffer {return randomBytes(32);}
function readHeader(fd:number){
 const prefix=read(fd,20,0);licenseCheck(prefix.subarray(0,16).equals(MAGIC),'RECOVERY_MAGIC');const n=prefix.readUInt32BE(16);integer(n,1,MAX_HEADER);
 const header=decodeHeader(parseCanonicalJson(read(fd,n,20))),cipherOffset=20+n;
 licenseCheck(fs.fstatSync(fd).size===cipherOffset+header.ciphertextBytes,'RECOVERY_LENGTH');return{header,cipherOffset};
}
export function readRecoveryHeader(file:string){const fd=openFile(file);try{return readHeader(fd);}finally{fs.closeSync(fd);}}

export async function exportRecoveryContainer(input:{policy:RecoveryPolicy;source:RecoverySource;snapshot:string;history:unknown;ownerKey:Buffer;signHeader:(bytes:Buffer)=>Promise<string>;assertAuthority?:()=>void;securityState?:RecoverySecurityState}):Promise<{file:string;digest:string}> {
 assertPolicy(input.policy);input.assertAuthority?.();const owner=key(input.ownerKey),origin=source(input.source),records=Buffer.from(canonicalJson(history(input.history))),fd=openFile(input.snapshot,input.policy.root),initial=fs.fstatSync(fd);
 const temp=path.join(input.policy.root,'recovery-cipher-'+randomUUID()+'.tmp'),output=path.join(input.policy.root,'recovery-'+randomUUID()+'.foxrecovery'),publication=output+'.publishing';let cipherFd:number|undefined,outFd:number|undefined,createdPublication=false;
 const dek=randomBytes(32);let wk:Buffer|undefined,createdOutput=false;
 try{
  integer(initial.size,16,MAX_SNAPSHOT);licenseCheck(read(fd,16,0).equals(Buffer.from('SQLite format 3\0')),'RECOVERY_SQLITE_MAGIC');
  licenseCheck(!fs.existsSync(input.snapshot+'-wal')&&!fs.existsSync(input.snapshot+'-shm'),'RECOVERY_SNAPSHOT_NOT_STANDALONE');
  licenseCheck(origin.operationalSchema===10||input.securityState,'RECOVERY_SCHEMA');
  validateSnapshot(input.snapshot,origin.operationalSchema);
  const meta:Metadata={format:'FOX_RECOVERY_BACKUP_QA',version:input.securityState?2:1,environment:'ISOLATED_QA',backupId:randomUUID(),snapshotId:randomUUID(),createdAt:Date.now(),source:origin,snapshotBytes:initial.size,snapshotSha256:fileDigest(fd,0,initial.size),historyBytes:records.length,historySha256:hash(records),cipher:'AES-256-GCM',ownerKeyId:hash(owner),salt:randomBytes(32).toString('base64url'),wrapNonce:randomBytes(12).toString('base64url'),dataNonce:randomBytes(12).toString('base64url'),...(input.securityState?{securityState:securityState(input.securityState)}:{})};
  wk=wrappingKey(owner,meta);const wrap=createCipheriv('aes-256-gcm',wk,base64url(meta.wrapNonce,12));wrap.setAAD(wrapAad(meta));
  const wrappedKey=Buffer.concat([wrap.update(dek),wrap.final()]).toString('base64url'),wrapTag=wrap.getAuthTag().toString('base64url'),aad={...meta,wrappedKey,wrapTag};
  const cipher=createCipheriv('aes-256-gcm',dek,base64url(meta.dataNonce,12));cipher.setAAD(dataAad(aad));cipherFd=fs.openSync(temp,'wx',0o600);
  const lengths=Buffer.alloc(16);lengths.writeBigUInt64BE(BigInt(initial.size),0);lengths.writeBigUInt64BE(BigInt(records.length),8);
  const cipherHash=createHash('sha256');let cipherLength=0;const save=(b:Buffer)=>{write(cipherFd!,b);cipherHash.update(b);cipherLength+=b.length;};
  save(cipher.update(lengths));copy(fd,0,initial.size,b=>save(cipher.update(b)));save(cipher.update(records));save(cipher.final());fs.fsyncSync(cipherFd);fs.closeSync(cipherFd);cipherFd=undefined;
  const end=fs.fstatSync(fd);licenseCheck(end.size===initial.size&&end.mtimeMs===initial.mtimeMs&&fileDigest(fd,0,initial.size)===meta.snapshotSha256,'RECOVERY_SOURCE_CHANGED');
  const h:RecoveryHeader={...aad,ciphertextBytes:cipherLength,ciphertextSha256:cipherHash.digest('hex'),authTag:cipher.getAuthTag().toString('base64url'),signature:''};
  input.assertAuthority?.();h.signature=await input.signHeader(recoveryHeaderBytes(h));assertPolicy(input.policy);input.assertAuthority?.();decodeHeader(h);
  const encoded=Buffer.from(canonicalJson(h));integer(encoded.length,1,MAX_HEADER);const prefix=Buffer.alloc(20);MAGIC.copy(prefix);prefix.writeUInt32BE(encoded.length,16);
  outFd=fs.openSync(publication,'wx',0o600);createdPublication=true;write(outFd,prefix);write(outFd,encoded);const encrypted=openFile(temp,input.policy.root);
  try{copy(encrypted,0,cipherLength,b=>write(outFd!,b));}finally{fs.closeSync(encrypted);}fs.fsyncSync(outFd);fs.closeSync(outFd);outFd=undefined;
  // Same-directory exclusive link publishes complete durable bytes, never a
  // partially written final pathname. Unsupported filesystems fail closed.
  input.assertAuthority?.();fs.linkSync(publication,output);createdOutput=true;fs.unlinkSync(publication);createdPublication=false;
  const published=openFile(output,input.policy.root);try{return{file:output,digest:fileDigest(published,0,fs.fstatSync(published).size)};}finally{fs.closeSync(published);}
 }catch(error){if(outFd!==undefined){fs.closeSync(outFd);outFd=undefined;}if(createdOutput&&fs.existsSync(output))fs.unlinkSync(output);throw error;}
 finally{fs.closeSync(fd);if(cipherFd!==undefined)fs.closeSync(cipherFd);if(createdPublication&&fs.existsSync(publication))fs.unlinkSync(publication);if(fs.existsSync(temp))fs.unlinkSync(temp);dek.fill(0);wk?.fill(0);}
}

export async function openRecoveryContainer(input:{policy:RecoveryPolicy;file:string;ownerKey:Buffer|undefined;expectedSource:RecoverySource;trustedPublicKey:JsonWebKey;checkpoint?:(point:string)=>void}):Promise<{snapshot:string;history:RecoveryHistory[];header:RecoveryHeader}> {
 assertPolicy(input.policy);const owner=key(input.ownerKey),expected=source(input.expectedSource),fd=openFile(input.file,input.policy.root);
 const quarantine=path.join(input.policy.root,'recovery-quarantine-'+randomUUID()+'.tmp'),snapshot=path.join(input.policy.root,'recovery-staged-'+randomUUID()+'.sqlite');
 let qfd:number|undefined,sfd:number|undefined,dek:Buffer|undefined,wk:Buffer|undefined,createdSnapshot=false,createdQuarantine=false;
 try{
  input.checkpoint?.('RECOVERY_BEFORE_BACKUP_VERIFICATION');
  const {header:h,cipherOffset}=readHeader(fd);licenseCheck(canonicalJson(h.source)===canonicalJson(expected),'RECOVERY_SOURCE');
  const jwk=publicDeviceKey(input.trustedPublicKey);licenseCheck(deviceThumbprint(jwk)===expected.keyThumbprint,'RECOVERY_TRUST');
  licenseCheck(verify('sha256',recoveryHeaderBytes(h),{key:createPublicKey({key:jwk,format:'jwk'}),dsaEncoding:'ieee-p1363'},base64url(h.signature,64)),'RECOVERY_SIGNATURE');
  licenseCheck(fileDigest(fd,cipherOffset,h.ciphertextBytes)===h.ciphertextSha256,'RECOVERY_CIPHERTEXT');
  input.checkpoint?.('RECOVERY_BACKUP_VERIFIED');
  if(hash(owner)!==h.ownerKeyId)keyError();wk=wrappingKey(owner,h);
  try{const unwrap=createDecipheriv('aes-256-gcm',wk,base64url(h.wrapNonce,12));unwrap.setAAD(wrapAad(h));unwrap.setAuthTag(base64url(h.wrapTag,16));dek=Buffer.concat([unwrap.update(base64url(h.wrappedKey,32)),unwrap.final()]);}catch{keyError();}
  const decipher=createDecipheriv('aes-256-gcm',dek,base64url(h.dataNonce,12));decipher.setAAD(dataAad(h));decipher.setAuthTag(base64url(h.authTag,16));
  qfd=fs.openSync(quarantine,'wx',0o600);createdQuarantine=true;let traced=false;copy(fd,cipherOffset,h.ciphertextBytes,b=>{write(qfd!,decipher.update(b));if(!traced){traced=true;input.checkpoint?.('DURING_RECOVERY_DECRYPTION');}});write(qfd,decipher.final());fs.fsyncSync(qfd);fs.closeSync(qfd);qfd=undefined;
  // No SQLite consumer sees output until signature, GCM, framing and digests pass.
  const plain=openFile(quarantine,input.policy.root);
  try{
   const lengths=read(plain,16,0);licenseCheck(lengths.readBigUInt64BE(0)===BigInt(h.snapshotBytes)&&lengths.readBigUInt64BE(8)===BigInt(h.historyBytes),'RECOVERY_SECTIONS');
   licenseCheck(read(plain,16,16).equals(Buffer.from('SQLite format 3\0'))&&fileDigest(plain,16,h.snapshotBytes)===h.snapshotSha256,'RECOVERY_SNAPSHOT');
   const raw=read(plain,h.historyBytes,16+h.snapshotBytes);licenseCheck(hash(raw)===h.historySha256,'RECOVERY_HISTORY');
   const text=new TextDecoder('utf-8',{fatal:true}).decode(raw),parsed:unknown=JSON.parse(text);licenseCheck(canonicalJson(parsed)===text);const records=history(parsed);
   assertPolicy(input.policy);sfd=fs.openSync(snapshot,'wx',0o600);createdSnapshot=true;copy(plain,16,h.snapshotBytes,b=>write(sfd!,b));fs.fsyncSync(sfd);fs.closeSync(sfd);sfd=undefined;
   validateSnapshot(snapshot,h.source.operationalSchema);input.checkpoint?.('RECOVERY_DECRYPTED_STAGED');return{snapshot,history:records,header:h};
  }finally{fs.closeSync(plain);}
 }catch(error){if(sfd!==undefined){fs.closeSync(sfd);sfd=undefined;}if(createdSnapshot&&fs.existsSync(snapshot))fs.unlinkSync(snapshot);throw error;}
 finally{fs.closeSync(fd);if(qfd!==undefined)fs.closeSync(qfd);if(createdQuarantine&&fs.existsSync(quarantine))fs.unlinkSync(quarantine);dek?.fill(0);wk?.fill(0);}
}
