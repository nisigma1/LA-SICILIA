const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const { crc32 } = require('node:zlib');
require('app-builder-lib');
const { NsisTarget } = require('app-builder-lib/out/targets/nsis/NsisTarget');
const { UninstallerReader } = require('app-builder-lib/out/targets/nsis/nsisUtil');
const { WineVmManager } = require('app-builder-lib/out/vm/WineVm');
const { getMakeNsisPath } = require('app-builder-lib/out/toolsets/windows');

const config = JSON.parse(fs.readFileSync('electron-builder.json', 'utf8'));
assert.match(config.appId, /^com\.malerastudio\.lasicilia\.pos(?:\.installerqa)?$/);
assert.equal(require('app-builder-lib/package.json').version, '26.15.3');
assert.equal(typeof config.forceCodeSigning, 'boolean');
assert.equal(config.win.signExecutable, config.forceCodeSigning);

// Use electron-builder's existing static extraction path for the QA bootstrap.
// Windows policy still applies to the finished installer and installed program.
const prepare = NsisTarget.prototype.computeScriptAndSignUninstaller;
NsisTarget.prototype.computeScriptAndSignUninstaller = async function (defines, commands, installer, header, architectures) {
  assert.equal(this.options.script, undefined);
  // Different install/uninstall icons require a PE icon patch in WriteUninstaller.
  // Reusing one stock NSIS icon lets the static extraction preserve its CRC.
  const makensis = await getMakeNsisPath(this.packager.config.toolsets?.nsis, this.options.customNsisBinary);
  const icon = path.join(makensis.env.NSISDIR, 'Contrib', 'Graphics', 'Icons', 'nsis3-install.ico');
  assert.ok(fs.existsSync(icon));
  defines.MUI_ICON = icon;
  defines.MUI_UNICON = icon;
  const execute = WineVmManager.prototype.exec;
  try {
    WineVmManager.prototype.exec = async function (filename, args, options) {
      if (filename !== installer) return execute.call(this, filename, args, options);
      const uninstaller = defines.UNINSTALLER_OUT_FILE;
      assert.equal(path.dirname(uninstaller), path.dirname(installer));
      assert.match(path.basename(uninstaller), /^LA-SICILIA-MALERA-POS(?:-QA)?-Setup-.*__uninstaller\.exe$/);
      await UninstallerReader.exec(installer, uninstaller);
      const bytes = fs.readFileSync(uninstaller);
      assert.equal(crc32(bytes.subarray(512, -4)), bytes.readUInt32LE(bytes.length - 4), 'Extracted QA uninstaller failed its NSIS CRC');
    };
    const result = await prepare.call(this, defines, commands, installer, header, architectures);
    if(config.forceCodeSigning) fs.copyFileSync(defines.UNINSTALLER_OUT_FILE, path.join('work','Uninstall LA SICILIA MALERA POS.exe'),fs.constants.COPYFILE_EXCL);
    return result;
  } finally {
    WineVmManager.prototype.exec = execute;
  }
};
require('electron-builder/cli.js');
