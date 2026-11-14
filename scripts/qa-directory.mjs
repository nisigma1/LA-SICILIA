import assert from 'node:assert/strict';
import {lstatSync, mkdtempSync, readdirSync, readFileSync, realpathSync, writeFileSync} from 'node:fs';
import path from 'node:path';
import os from 'node:os';
export function createQaDirectory(kind, { native = false } = {}) {
  // Keep os.tmpdir's spelling for legacy installers; current guards compare native identity.
  const created = mkdtempSync(path.join(os.tmpdir(), `fox-qa-${kind}-`));
  const directory = native ? realpathSync.native(created) : realpathSync(created);
  writeFileSync(path.join(directory, '.fox-qa.json'), JSON.stringify({version:1,directory}));
  return directory;
}

function plainDirectory(filename) {
  assert.ok(typeof filename === 'string' && path.isAbsolute(filename), 'Expected an absolute QA path');
  const stat = lstatSync(filename);
  assert.ok(stat.isDirectory() && !stat.isSymbolicLink(), 'Expected a directory without a symlink or junction');
  return realpathSync.native(filename);
}

function assertSamePath(actual, expected, message) {
  // On Windows, path.relative uses case-insensitive comparison.
  assert.equal(path.relative(expected, actual), '', message);
}

function assertNoCleanupLinks(directory) {
  for (const entry of readdirSync(directory, {withFileTypes: true})) {
    assert.ok(!entry.isSymbolicLink(), 'Unexpected symlink or junction inside the QA cleanup target');
    if (entry.isDirectory()) assertNoCleanupLinks(path.join(directory, entry.name));
  }
}

export function captureHistoricalQaCleanup(directory, dataDirectory, userProfile, temporaryDirectory = os.tmpdir()) {
  const temporaryRoot = plainDirectory(temporaryDirectory);
  const qaRoot = plainDirectory(directory);
  assertSamePath(path.dirname(qaRoot), temporaryRoot, 'Installed QA directory must be a direct child of the temp root');
  assert.ok(path.basename(qaRoot).startsWith('fox-qa-installed-'), 'Expected an installed QA directory');

  const profile = plainDirectory(userProfile);
  const appData = path.join(profile, 'AppData');
  const roaming = path.join(appData, 'Roaming');
  const dataRoot = path.join(roaming, 'FOX Kafeteri');
  assert.equal(path.basename(dataDirectory), 'FOX Kafeteri', 'Unexpected historical QA profile name');

  function verifyRootsAndMarker() {
    assertSamePath(plainDirectory(temporaryDirectory), temporaryRoot, 'QA temporary root changed');
    assertSamePath(plainDirectory(directory), qaRoot, 'Installed QA directory changed');
    assertSamePath(plainDirectory(userProfile), profile, 'Runner user profile changed');
    assertSamePath(plainDirectory(appData), appData, 'Runner AppData escaped its profile');
    assertSamePath(plainDirectory(path.dirname(dataDirectory)), roaming, 'Historical QA profile must be under runner AppData/Roaming');

    const markerPath = path.join(qaRoot, '.fox-qa.json');
    const markerStat = lstatSync(markerPath);
    assert.ok(markerStat.isFile() && markerStat.nlink === 1, 'Expected a regular, unlinked QA marker');
    const marker = JSON.parse(readFileSync(markerPath, 'utf8'));
    assert.equal(marker.version, 1, 'Unexpected QA marker version');
    assertSamePath(plainDirectory(marker.directory), qaRoot, 'QA marker must identify the installed QA directory');
  }

  verifyRootsAndMarker();
  assert.ok(!readdirSync(roaming).some(name => name.toLowerCase() === 'fox kafeteri'),
    'Historical runner must start without an existing FOX profile');
  return () => {
    verifyRootsAndMarker();
    assertSamePath(plainDirectory(dataDirectory), dataRoot, 'Historical QA profile escaped its original path');
    assertNoCleanupLinks(qaRoot);
    assertNoCleanupLinks(dataRoot);
    return {directory: qaRoot, dataDirectory: dataRoot};
  };
}
