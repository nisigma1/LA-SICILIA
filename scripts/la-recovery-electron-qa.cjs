const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { app, clipboard, dialog } = require('electron');

// Source verifier only. This file is excluded from the application package.
const temp = fs.realpathSync.native(os.tmpdir());
function qaRoot(value, prefix) {
  assert.equal(fs.realpathSync.native(value), value);
  assert.equal(path.dirname(value), temp);
  assert.ok(path.basename(value).startsWith(prefix));
  assert.equal(JSON.parse(fs.readFileSync(path.join(value, '.fox-qa.json'))).directory, value);
  return value;
}
qaRoot(process.env.LA_INSTALLER_QA_ROOT, 'fox-qa-la-installer-');
const files = qaRoot(process.env.LA_RECOVERY_QA_FILES, 'fox-qa-la-recovery-');
const archive = path.join(files, 'archive', 'synthetic.lasiciliarecovery');
const key = path.join(files, 'key', 'synthetic.lasiciliakey');
const local = path.join(files, 'archive', 'synthetic.lasiciliabackup');
const locations = {lasiciliabackup: local, lasiciliarecovery: archive, lasiciliakey: key};
function selectedFile(options) {
  const extension = options.filters?.[0]?.extensions?.[0];
  assert.ok(Object.hasOwn(locations, extension));
  return locations[extension];
}
dialog.showSaveDialog = async (_window, options) => ({canceled: false, filePath: selectedFile(options)});
dialog.showOpenDialog = async (...args) => ({canceled: false, filePaths: [selectedFile(args.at(-1))]});
dialog.showMessageBox = async (_window, options) => {
  assert.equal(options.defaultId, 0);
  assert.equal(options.cancelId, 0);
  assert.equal(options.buttons[0], 'Anulo');
  return {response: 1, checkboxChecked: false};
};
// The verifier starts a fresh process after restoring the isolated profile.
app.relaunch = () => {};
clipboard.writeText = value => {
  assert.ok(JSON.parse(value).version);
};
require('../dist-electron/main.cjs');
