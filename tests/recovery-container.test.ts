import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {generateKeyPairSync,randomBytes,randomUUID,sign,createHash} from 'node:crypto';
import {afterEach,describe,expect,it,vi} from 'vitest';
import {exportRecoveryContainer,openRecoveryContainer,generateOwnerRecoveryKey,readRecoveryHeader,recoveryHeaderBytes,type RecoverySource} from '../electron/security/recoveryContainer';
import {deviceThumbprint} from '../control-plane/src/license-format';
import {recoverySnapshotFixture} from './support/recoverySnapshot';

const roots:string[]=[];
function fixture(schema:10|11=10){
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'fox-qa-recovery-container-'));roots.push(root);
 fs.writeFileSync(path.join(root,'.fox-qa.json'),JSON.stringify({version:1,directory:root}));
 const pair=generateKeyPairSync('ec',{namedCurve:'prime256v1'}),publicKey=pair.publicKey.export({format:'jwk'});
 const source:RecoverySource={tenantId:randomUUID(),locationId:randomUUID(),profileId:randomUUID(),registryId:randomUUID(),deviceId:randomUUID(),enrollmentId:randomUUID(),generation:1,keyThumbprint:deviceThumbprint(publicKey),operationalSchema:schema,registryVersion:3};
 const snapshot=path.join(root,'snapshot.sqlite'),db=recoverySnapshotFixture(snapshot,schema).db;db.pragma('wal_checkpoint(TRUNCATE)');db.close();
 const history=[{id:randomUUID(),name:'QA owner',role:'OWNER' as const,createdAt:1}];
 const policy={root,release:false,packaged:false,explicitQA:true};
 const input={policy,source,snapshot,history,...(schema===11?{securityState:{epoch:1,sequence:1,digest:'a'.repeat(64)}}:{}),ownerKey:generateOwnerRecoveryKey(),signHeader:async(bytes:Buffer)=>sign('sha256',bytes,{key:pair.privateKey,dsaEncoding:'ieee-p1363'}).toString('base64url')};
 return{root,pair,publicKey,source,snapshot,history,policy,input};
}
afterEach(()=>{vi.restoreAllMocks();for(const root of roots.splice(0)){const resolved=path.resolve(root);if(path.dirname(resolved)!==path.resolve(os.tmpdir())||!path.basename(resolved).startsWith('fox-qa-recovery-container-'))throw Error('QA cleanup boundary');fs.rmSync(resolved,{recursive:true,force:true});}});

describe('isolated QA portable encrypted container (not restore authorization)',()=>{
 it.each([10,11] as const)('schema %i decrypts with owner material and independently supplied public key',async(schema)=>{
  const f=fixture(schema),backup=await exportRecoveryContainer(f.input);
  const opened=await openRecoveryContainer({policy:f.policy,file:backup.file,ownerKey:f.input.ownerKey,expectedSource:f.source,trustedPublicKey:f.publicKey});
  expect(fs.readFileSync(opened.snapshot)).toEqual(fs.readFileSync(f.snapshot));expect(opened.history).toEqual(f.history);
  expect(opened.header.source).toEqual(f.source);expect(backup.digest).toBe(createHash('sha256').update(fs.readFileSync(backup.file)).digest('hex'));
 });
 it('uses distinct data/wrap nonces, salt, backup identity and ciphertext for identical inputs',async()=>{
  const f=fixture(),a=await exportRecoveryContainer(f.input),b=await exportRecoveryContainer(f.input);
  const ah=readRecoveryHeader(a.file).header,bh=readRecoveryHeader(b.file).header;
  for(const key of ['backupId','dataNonce','wrapNonce','salt','ciphertextSha256'] as const)expect(ah[key]).not.toBe(bh[key]);
  const raw=fs.readFileSync(a.file);expect(raw.includes(fs.readFileSync(f.snapshot).subarray(100,180))).toBe(false);expect(raw.includes(f.input.ownerKey)).toBe(false);
 });
 it.each(['missing','wrong'] as const)('fails closed with %s recovery material and leaves no plaintext',async(kind)=>{
  const f=fixture(),b=await exportRecoveryContainer(f.input),before=fs.readdirSync(f.root);
  await expect(openRecoveryContainer({policy:f.policy,file:b.file,ownerKey:kind==='missing'?undefined:randomBytes(32),expectedSource:f.source,trustedPublicKey:f.publicKey})).rejects.toThrow('RECOVERY KEY UNAVAILABLE');
  expect(fs.readdirSync(f.root)).toEqual(before);
 });
 it.each(['tenantId','locationId','deviceId','enrollmentId','profileId','registryId','generation','keyThumbprint'] as const)('rejects mismatched trusted source %s',async(field)=>{
  const f=fixture(),b=await exportRecoveryContainer(f.input),expectedSource={...f.source,[field]:field==='generation'?2:field==='keyThumbprint'?'a'.repeat(64):randomUUID()};
  await expect(openRecoveryContainer({policy:f.policy,file:b.file,ownerKey:f.input.ownerKey,expectedSource,trustedPublicKey:f.publicKey})).rejects.toThrow();
 });
 it('rejects schema 11 without a security state and rejects v10/v11 snapshot relabeling',async()=>{
  const legacy=fixture(),current=fixture(11);
  await expect(exportRecoveryContainer({...current.input,securityState:undefined})).rejects.toThrow('RECOVERY_SCHEMA');
  await expect(exportRecoveryContainer({...current.input,source:legacy.source})).rejects.toThrow('FOX_DB_SCHEMA_VERSION');
  await expect(exportRecoveryContainer({...legacy.input,source:current.source,securityState:current.input.securityState})).rejects.toThrow('FOX_DB_SCHEMA_VERSION');
 });
 it('rejects a self-appointed source signing key',async()=>{
  const f=fixture(),b=await exportRecoveryContainer(f.input),other=generateKeyPairSync('ec',{namedCurve:'prime256v1'}).publicKey.export({format:'jwk'});
  await expect(openRecoveryContainer({policy:f.policy,file:b.file,ownerKey:f.input.ownerKey,expectedSource:f.source,trustedPublicKey:other})).rejects.toThrow();
 });
 it.each(['ciphertext','truncated','trailing','header-length','signature'] as const)('rejects schema 11 %s tampering before publishing plaintext',async(kind)=>{
  const f=fixture(11),b=await exportRecoveryContainer(f.input),bytes=fs.readFileSync(b.file),info=readRecoveryHeader(b.file);
  let changed:Buffer=bytes;
  if(kind==='ciphertext')changed[changed.length-1]=changed[changed.length-1]!^1;
  if(kind==='truncated')changed=bytes.subarray(0,bytes.length-1);
  if(kind==='trailing')changed=Buffer.concat([bytes,Buffer.from('x')]);
  if(kind==='header-length')changed.writeUInt32BE(0xffffffff,16);
  if(kind==='signature'){const p=bytes.indexOf(Buffer.from(info.header.signature));changed[p]=changed[p]===65?66:65;}
  fs.writeFileSync(b.file,changed);const before=fs.readdirSync(f.root);
  await expect(openRecoveryContainer({policy:f.policy,file:b.file,ownerKey:f.input.ownerKey,expectedSource:f.source,trustedPublicKey:f.publicKey})).rejects.toThrow();
  expect(fs.readdirSync(f.root)).toEqual(before);
 });
 it('authenticates GCM even when a source-signed header carries a modified data tag',async()=>{
  const f=fixture(),b=await exportRecoveryContainer(f.input),bytes=fs.readFileSync(b.file),parsed=readRecoveryHeader(b.file),header={...parsed.header,authTag:randomBytes(16).toString('base64url')};
  header.signature=await f.input.signHeader(recoveryHeaderBytes(header));
  const {canonicalJson}=await import('../control-plane/src/license-format');const canonical=Buffer.from(canonicalJson(header));
  const prefix=Buffer.from(bytes.subarray(0,20));prefix.writeUInt32BE(canonical.length,16);fs.writeFileSync(b.file,Buffer.concat([prefix,canonical,bytes.subarray(parsed.cipherOffset)]));
  const before=fs.readdirSync(f.root);
  await expect(openRecoveryContainer({policy:f.policy,file:b.file,ownerKey:f.input.ownerKey,expectedSource:f.source,trustedPublicKey:f.publicKey})).rejects.toThrow();
  expect(fs.readdirSync(f.root)).toEqual(before);
 });
 it.each(['verifier','pin','permissions','token','active'] as const)('refuses credential/authority history field %s',async(field)=>{
  const f=fixture();await expect(exportRecoveryContainer({...f.input,history:[{...f.history[0],[field]:'not allowed'}]})).rejects.toThrow();
 });
 it('rejects symlink/hardlink substitution and existing publication targets',async()=>{
  const f=fixture(),b=await exportRecoveryContainer(f.input),link=path.join(f.root,'hardlink.foxrecovery');fs.linkSync(b.file,link);
  await expect(openRecoveryContainer({policy:f.policy,file:link,ownerKey:f.input.ownerKey,expectedSource:f.source,trustedPublicKey:f.publicKey})).rejects.toThrow();
 });
 it('rejects production policy independently of the QA environment',async()=>{
  const f=fixture();await expect(exportRecoveryContainer({...f.input,policy:{...f.policy,release:true}})).rejects.toThrow('QA_ONLY');
 });
 it('rejects a SQLite-looking corrupt snapshot instead of trusting declared schema metadata',async()=>{
  const f=fixture();fs.writeFileSync(f.snapshot,Buffer.concat([Buffer.from('SQLite format 3\0'),randomBytes(1000)]));await expect(exportRecoveryContainer(f.input)).rejects.toThrow();
 });
 it('refuses a live WAL path; callers must make a consistent SQLite online snapshot first',async()=>{
  const f=fixture();fs.writeFileSync(f.snapshot+'-wal',Buffer.alloc(32));await expect(exportRecoveryContainer(f.input)).rejects.toThrow('SNAPSHOT_NOT_STANDALONE');
 });
 it('publishes a final path only from a complete fsynced container and binds snapshot identity/time',async()=>{
  const f=fixture(),link=fs.linkSync;let publicationChecked=false;
  vi.spyOn(fs,'linkSync').mockImplementation((from,to)=>{
   expect(String(from)).toMatch(/\.publishing$/);expect(fs.existsSync(to)).toBe(false);
   const parsed=readRecoveryHeader(String(from));expect(parsed.header.snapshotId).toMatch(/^[a-f0-9-]{36}$/);expect(parsed.header.createdAt).toBeGreaterThan(0);
   expect(fs.statSync(from).size).toBe(parsed.cipherOffset+parsed.header.ciphertextBytes);publicationChecked=true;link(from,to);
  });
  const backup=await exportRecoveryContainer(f.input);expect(publicationChecked).toBe(true);expect(fs.existsSync(backup.file+'.publishing')).toBe(false);
 });
 it('leaves no final or partial container when exclusive publication fails',async()=>{
  const f=fixture(),before=fs.readdirSync(f.root);vi.spyOn(fs,'linkSync').mockImplementation(()=>{throw Error('QA_PUBLICATION_DENIED');});
  await expect(exportRecoveryContainer(f.input)).rejects.toThrow('QA_PUBLICATION_DENIED');expect(fs.readdirSync(f.root)).toEqual(before);
 });
 it('does not publish when source signing fails',async()=>{
  const f=fixture(),before=fs.readdirSync(f.root);await expect(exportRecoveryContainer({...f.input,signHeader:async()=>{throw Error('QA_SIGNER_OUTAGE');}})).rejects.toThrow('QA_SIGNER_OUTAGE');expect(fs.readdirSync(f.root)).toEqual(before);
 });
});
