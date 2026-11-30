import assert from 'node:assert/strict';
import {createHash,createPrivateKey,createPublicKey,sign} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import {laUpdateAppId,laUpdateSchema,readUpdateDescriptor,validateUpdateConfig} from '../electron/main/laUpdateProtocol.ts';

const directory=fs.realpathSync.native(process.argv[2]);
const repo=process.env.GITHUB_REPOSITORY;
assert.equal(repo,'nisigma1/LA-SICILIA','Use the LA SICILIA release channel');
const manifest=JSON.parse(fs.readFileSync(path.join(directory,'la-installer-acceptance.json'),'utf8'));
const feedSigning=process.argv.includes('--feed-signing');
const config=validateUpdateConfig({feed:process.env.LA_UPDATE_FEED_URL,publicKey:process.env.LA_UPDATE_PUBLIC_KEY,
  signer:feedSigning ? null : process.env.FOX_SIGNER_SUBJECT,sequence:Number(process.env.LA_UPDATE_SEQUENCE)});
assert.equal(config.feed,`https://github.com/${repo}/releases/latest/download/la-sicilia-update.json`);
const evidence=JSON.parse(fs.readFileSync(path.join(directory,'installed-qa-evidence.json'),'utf8'));
const head=execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim();
assert.equal(manifest.provenance.head,head);
assert.equal(manifest.edition,'la-sicilia-offline-acceptance');
assert.equal(manifest.signing,feedSigning?'UNSIGNED':'SIGNED');
assert.equal(manifest.authenticode,feedSigning?'NotSigned':'Valid');
assert.equal(manifest.updateSequence,config.sequence);
assert.equal(evidence.passed,true);
assert.equal(evidence.installer.sha256,manifest.sha256);
assert.ok(evidence.checks.some(check=>check.startsWith('A real silent in-place update preserved')));
assert.equal(manifest.artifact,`LA-SICILIA-MALERA-POS-Setup-${manifest.version}-x64.exe`);
const installer=path.join(directory,manifest.artifact);
const hash=createHash('sha256');
for await(const bytes of fs.createReadStream(installer)) hash.update(bytes);
assert.equal(hash.digest('hex'),manifest.sha256);
const key=createPrivateKey(process.env.LA_UPDATE_PRIVATE_KEY);
assert.deepEqual(createPublicKey(key).export({format:'der',type:'spki'}),createPublicKey(config.publicKey).export({format:'der',type:'spki'}),'The update signing key does not match the updater');
const tag=`la-update-${config.sequence}`;
const payload=Buffer.from(JSON.stringify({format:1,appId:laUpdateAppId,schema:laUpdateSchema,sequence:config.sequence,
  commit:head,sourceSha256:manifest.provenance.sourceSha256,version:manifest.version,bytes:fs.statSync(installer).size,
  url:`https://github.com/${repo}/releases/download/${tag}/${manifest.artifact}`,sha256:manifest.sha256}));
const envelope=JSON.stringify({payload:payload.toString('base64'),signature:sign(null,payload,key).toString('base64')});
readUpdateDescriptor(Buffer.from(envelope),config);
fs.writeFileSync(path.join(directory,'la-sicilia-update.json'),envelope,{flag:'wx'});
console.log(`Prepared verified LA SICILIA update ${tag}`);
