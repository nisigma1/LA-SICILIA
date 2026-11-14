const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { dialog } = require('electron');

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
dialog.showSaveDialog = async (_window, options) => {
  const extension = options.filters?.[0]?.extensions?.[0];
  assert.ok(['lasiciliarecovery', 'lasiciliakey'].includes(extension));
  return { canceled: false, filePath: extension === 'lasiciliarecovery' ? archive : key };
};
dialog.showOpenDialog = async (options) => {
  const extension = options.filters?.[0]?.extensions?.[0];
  assert.ok(['lasiciliarecovery', 'lasiciliakey'].includes(extension));
  return { canceled: false, filePaths: [extension === 'lasiciliarecovery' ? archive : key] };
};
require('../dist-electron/main.cjs');
