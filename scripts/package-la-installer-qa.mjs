import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';
import { verifyLaQaArtifact } from './verify-la-qa-artifact.mjs';
import { signingConfiguration } from './signing-config.mjs';
import { validateUpdateConfig } from '../electron/main/laUpdateProtocol.ts';

// Build in a fresh source snapshot. The active
// presentation can keep its existing native DLL loaded throughout the build.
const windowsSigning = process.argv.includes('--update-release');
const feedSigning = process.argv.includes('--update-release-feed');
const releaseUpdate = windowsSigning || feedSigning;
const acceptance = releaseUpdate || process.argv.includes('--acceptance');
const signing = signingConfiguration(process.env, !windowsSigning);
const update = releaseUpdate ? validateUpdateConfig({feed:process.env.LA_UPDATE_FEED_URL, publicKey:process.env.LA_UPDATE_PUBLIC_KEY,
  signer:feedSigning ? null : process.env.FOX_SIGNER_SUBJECT, sequence:Number(process.env.LA_UPDATE_SEQUENCE)}) : null;
const npm = process.env.npm_execpath;
assert.ok(npm && process.platform === 'win32' && process.arch === 'x64', 'Use npm run package:win -- --qa on Windows x64');
const workspace = fs.realpathSync.native('.');
const work = path.join(workspace, 'work');
fs.mkdirSync(work, { recursive: true });
assert.equal(fs.realpathSync.native(work), work, 'QA work must not traverse a link');
const staging = fs.mkdtempSync(path.join(work, 'la-installer-qa-'));
const release = path.join(workspace, 'release');
fs.mkdirSync(release, { recursive: true });
assert.equal(fs.realpathSync.native(release), release, 'QA output must not traverse a link');
const output = fs.mkdtempSync(path.join(release, acceptance ? 'la-installer-acceptance-' : 'la-installer-qa-'));

function copy(source, target) {
  const stat = fs.lstatSync(source);
  assert.ok(!stat.isSymbolicLink(), 'Source snapshot refuses links');
  if (stat.isDirectory()) {
    fs.mkdirSync(target);
    for (const entry of fs.readdirSync(source)) copy(path.join(source, entry), path.join(target, entry));
  } else {
    assert.ok(stat.isFile(), 'Unexpected source entry');
    fs.copyFileSync(source, target, fs.constants.COPYFILE_EXCL);
  }
}
for (const name of ['build', 'electron', 'src', 'tests', 'patches', 'index.html', 'package.json', 'package-lock.json', 'tsconfig.json', 'vite.config.ts', 'vitest.config.ts']) {
  copy(path.join(workspace, name), path.join(staging, name));
}
fs.mkdirSync(path.join(staging, 'scripts'));
fs.mkdirSync(path.join(staging, 'docs'));
copy(path.join(workspace, 'docs/catalog'), path.join(staging, 'docs/catalog'));
fs.mkdirSync(path.join(staging, 'control-plane'));
copy(path.join(workspace, 'control-plane/src'), path.join(staging, 'control-plane/src'));
for (const name of ['build-electron.mjs', 'build-la-nsis-qa.cjs', 'rebuild-native.mjs', 'supply-chain.mjs', 'verify-signatures.ps1', 'reliability-fixture.ts', 'windows-shm-fixture.ts']) {
  copy(path.join(workspace, 'scripts', name), path.join(staging, 'scripts', name));
}
const env = { ...process.env };
for (const key of Object.keys(env)) {
  if (/^(?:(?:WIN_)?CSC_|AZURE_|FOX_(?:SIGN|AZURE_)|LA_UPDATE_|GH_|GITHUB_|ELECTRON_RUN_AS_NODE$|NODE_OPTIONS$)/i.test(key)) delete env[key];
}
env.CSC_IDENTITY_AUTO_DISCOVERY = 'false';
function run(executable, args, childEnv=env) {
  const result = spawnSync(executable, args, { cwd: staging, env:childEnv, stdio: 'inherit', windowsHide: true });
  assert.equal(result.status, 0, result.error?.message ?? `Failed: ${args.slice(0, 4).join(' ')}`);
}
copy(path.join(workspace, 'electron-builder.json'), path.join(staging, 'electron-builder.json'));
const sourceFiles = [];
function inventory(directory) {
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    const filename = path.join(directory, entry.name);
    if (entry.isDirectory()) inventory(filename);
    else sourceFiles.push({
      path: path.relative(staging, filename).replaceAll('\\', '/'),
      sha256: createHash('sha256').update(fs.readFileSync(filename)).digest('hex'),
    });
  }
}
inventory(staging);
sourceFiles.sort((a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0);
const git = (...args) => {
  const result = spawnSync('git', args, { cwd: workspace, encoding: 'utf8', windowsHide: true });
  return result.status === 0 ? result.stdout.trim() : null;
};
const provenance = {
  branch: git('branch', '--show-current'), head: git('rev-parse', '--verify', 'HEAD'),
  sourceSha256: createHash('sha256').update(JSON.stringify(sourceFiles)).digest('hex'),
  sourceFiles: sourceFiles.length, builtAt: new Date().toISOString(),
  buildEnvironment: { platform: process.platform, arch: process.arch, windowsRelease: os.release(), node: process.version,
    npm: process.env.npm_config_user_agent?.match(/npm\/([^ ]+)/)?.[1] ?? null,
    electron: JSON.parse(fs.readFileSync(path.join(staging, 'package-lock.json'), 'utf8')).packages['node_modules/electron'].version,
    electronBuilder: JSON.parse(fs.readFileSync(path.join(staging, 'package-lock.json'), 'utf8')).packages['node_modules/electron-builder'].version },
};
fs.writeFileSync(path.join(output, 'build-source-inventory.json'), JSON.stringify({ ...provenance, files: sourceFiles }, null, 2));
const config = JSON.parse(fs.readFileSync(path.join(staging, 'electron-builder.json'), 'utf8'));
const version = JSON.parse(fs.readFileSync('package.json', 'utf8')).version;
const name = acceptance ? 'LA SICILIA MALERA POS' : 'LA SICILIA MALERA POS QA';
assert.equal(config.appId, 'com.malerastudio.lasicilia.pos');
if (!acceptance) config.appId += '.installerqa';
config.productName = name;
const installerGuid = acceptance ? '1d33085b-5fbb-5a71-8788-e8477ee5d911' : randomUUID();
config.directories.output = output;
config.npmRebuild = false; // The patched native binary is rebuilt explicitly below.
config.forceCodeSigning = signing.forceCodeSigning;
Object.assign(config.win, {
  ...signing.win, signAndEditExecutable: windowsSigning,
  executableName: name,
  ...(!acceptance ? { artifactName: 'LA-SICILIA-MALERA-POS-QA-Setup-${version}-${arch}.exe' } : {}),
});
Object.assign(config.nsis, {
  guid: installerGuid, shortcutName: name, uninstallDisplayName: name, createDesktopShortcut: acceptance, createStartMenuShortcut: acceptance,
});
fs.writeFileSync(path.join(staging, 'electron-builder.json'), JSON.stringify(config));
fs.mkdirSync(path.join(staging, 'work'));
const sourceState=git('status', '--porcelain');
assert.ok(!releaseUpdate || sourceState === '', 'Signed LA SICILIA updates require clean committed source');
const updateStamp = update ? {updateSequence:update.sequence,sourceCommit:provenance.head} : {};
fs.writeFileSync(path.join(staging, 'work/fox-release.json'), JSON.stringify({ version, channel: acceptance ? 'ACCEPTANCE' : 'QA', signing: windowsSigning?'SIGNED':'UNSIGNED', edition: acceptance ? 'la-sicilia-offline-acceptance' : 'la-sicilia-offline-installer-qa', sourceState: sourceState === '' ? 'CLEAN' : 'DIRTY', sourceSha256: provenance.sourceSha256,...updateStamp }));
run(process.execPath, [npm, 'ci', '--ignore-scripts', '--prefer-offline', '--no-audit', '--no-fund']);
run(process.execPath, ['node_modules/electron/install.js']);
run(process.execPath, ['scripts/rebuild-native.mjs']);
run(process.execPath, [npm, 'run', 'typecheck']);
run(process.execPath, ['node_modules/vite/bin/vite.js', 'build']);
const bundleEnv = update ? {...env,LA_UPDATE_FEED_URL:update.feed,LA_UPDATE_PUBLIC_KEY:update.publicKey,
  FOX_SIGNER_SUBJECT:update.signer ?? '',LA_UPDATE_SEQUENCE:String(update.sequence)} : env;
run(process.execPath, ['scripts/build-electron.mjs', '--release', '--la-offline', ...(acceptance ? [] : ['--la-installer-qa']),
  ...(releaseUpdate ? [feedSigning ? '--la-update-feed' : '--la-update-release'] : [])],bundleEnv);
const signerEnv={...env};
if(windowsSigning) for(const [key,value] of Object.entries(process.env))
  if(/^(?:(?:WIN_)?CSC_(?:LINK|KEY_PASSWORD)$|AZURE_)/i.test(key)) signerEnv[key]=value;
run(process.execPath, ['scripts/build-la-nsis-qa.cjs', '--config', 'electron-builder.json', '--win', 'nsis', '--x64', '--publish', 'never'],signerEnv);
const signatureArgs=['-NoProfile', '-File', 'scripts/verify-signatures.ps1', '-Root', output];
if(windowsSigning) signatureArgs.push('-RequireSigned','-EmbeddedUninstaller',path.join(staging,'work','Uninstall LA SICILIA MALERA POS.exe'));
run('powershell.exe', signatureArgs, windowsSigning ? {...env,FOX_SIGNER_SUBJECT:update.signer} : env);
run(process.execPath, [npm, 'run', 'release:sbom', '--', output]);
verifyLaQaArtifact(staging, output, installerGuid, version, provenance, acceptance, update);
