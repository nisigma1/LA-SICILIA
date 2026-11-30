import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
export function verifyLaQaArtifact(staging, output, installerGuid, version, provenance, acceptance = false, update = null) {
  const asar = createRequire(import.meta.url)('@electron/asar');
  const archive = path.join(output, 'win-unpacked/resources/app.asar');
  const archiveFiles = asar.listPackage(archive).map(name => name.replaceAll('\\', '/'));
  const forbidden = /(?:^|\/)\.env(?:\.|$)|\.(?:sqlite|db)(?:-wal|-shm)?$|\.(?:pfx|p12|pem|key)$/i;
  assert.ok(!archiveFiles.some(name => forbidden.test(name) || /^\/(?:work|tests|scripts|docs|\.github)\//.test(name)), 'Unexpected contents in packaged QA application');
  const secretPattern = /(?:gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{50,}|-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----)/;
  for (const file of archiveFiles.filter(name => /\.(?:cjs|js|json|html|css)$/i.test(name))) {
    const filename = path.normalize(file.slice(1));
    const entry = asar.statFile(archive, filename, false);
    const bytes = entry.unpacked ? fs.readFileSync(path.join(archive + '.unpacked', filename)) : asar.extractFile(archive, filename);
    assert.ok(!secretPattern.test(bytes.toString()), 'Possible secret in packaged QA application');
  }
  const artifact = `LA-SICILIA-MALERA-POS${acceptance ? '' : '-QA'}-Setup-${version}-x64.exe`;
  const hash = filename => createHash('sha256').update(fs.readFileSync(filename)).digest('hex');
  const native = 'node_modules/better-sqlite3/prebuilds/win32-x64.node';
  const builtNativeSha256=hash(path.join(staging,native));
  const nativeSha256=hash(path.join(output,'win-unpacked/resources/app.asar.unpacked',native));
  const windowsSigned = Boolean(update && update.signer !== null);
  if (!windowsSigned) assert.equal(builtNativeSha256,nativeSha256);
  const signatures = JSON.parse(fs.readFileSync(path.join(output, 'signature-verification.json'), 'utf8').replace(/^\uFEFF/, ''));
  const signature = signatures.find(entry => entry.file === artifact);
  assert.equal(signature?.status, windowsSigned?'Valid':'NotSigned', 'Unexpected installer signature status');
  const installerSha256 = hash(path.join(output, artifact));
  fs.writeFileSync(path.join(output, artifact + '.sha256'), `${installerSha256}  ${artifact}\n`);
  fs.writeFileSync(path.join(output, acceptance ? 'la-installer-acceptance.json' : 'la-installer-qa.json'), JSON.stringify({
    edition: acceptance ? 'la-sicilia-offline-acceptance' : 'la-sicilia-offline-installer-qa', artifact, installerGuid, version, sha256: installerSha256,
    packageType: 'NSIS per-user x64', authenticode: signature.status, provenance,
    nativeSha256, archiveEntries: archiveFiles.length, signing: windowsSigned?'SIGNED':'UNSIGNED',
    ...(update ? {updateSequence:update.sequence,builtNativeSha256} : {}),
  }, null, 2));
  console.log(`${windowsSigned?'Signed':'Unsigned'} Windows installer: ${output}`);
}
