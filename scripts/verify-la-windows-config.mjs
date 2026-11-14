import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// Static preflight only. Does not build, sign, run or inspect an installer.
const read = file => readFileSync(new URL(file, import.meta.url), 'utf8');
const builder = JSON.parse(read('../electron-builder.json'));
const startup = read('../electron/main/index.ts');
const id = 'com.malerastudio.lasicilia.pos';
const name = 'LA SICILIA MALERA POS';

assert.equal(builder.appId, id);
assert.equal(builder.productName, name);
assert.equal(builder.win.executableName, name);
assert.equal(builder.win.artifactName, 'LA-SICILIA-MALERA-POS-Setup-${version}-${arch}.exe');
assert.deepEqual(builder.win.target, [{ target: 'nsis', arch: ['x64'] }]);
assert.equal(builder.nsis.shortcutName, name);
assert.equal(builder.nsis.uninstallDisplayName, name);
for (const key of ['perMachine', 'allowElevation', 'allowToChangeInstallationDirectory', 'deleteAppDataOnUninstall', 'runAfterFinish']) {
  assert.equal(builder.nsis[key], false, key);
}
assert.equal(builder.publish, null);
assert.ok(startup.includes(`app.setName('${name}')`));
assert.ok(startup.includes(`app.setAppUserModelId('${id}')`));
const resources = builder.extraResources.map(resource => [resource.from, resource.to]);
assert.deepEqual(resources, [['work/fox-release.json', 'fox-release.json']]);
assert.ok(builder.files.includes('!**/*.{sqlite,db,pfx,p12,pem,key,c,cc,h,hpp,pdb,lib,exp,ilk,gyp,gypi}'));
assert.ok(builder.files.includes('!**/.env*'));

console.log(JSON.stringify({ staticWindowsConfig: 'PASS', appId: id, installer: 'NOT RUN' }));
