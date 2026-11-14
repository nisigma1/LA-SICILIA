import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {captureHistoricalQaCleanup} from './qa-directory.mjs';

function fixture(t) {
  const temp = fs.realpathSync.native(os.tmpdir());
  const root = fs.mkdtempSync(path.join(temp, 'fox-rel01e-path-test-'));
  t.after(() => {
    assert.equal(path.dirname(root), temp);
    assert.ok(path.basename(root).startsWith('fox-rel01e-path-test-'));
    assert.ok(fs.lstatSync(root).isDirectory());
    assert.equal(fs.realpathSync.native(root), root);
    fs.rmSync(root, {recursive: true});
  });
  const temporaryDirectory = path.join(root, 'Temporary Files for QA');
  const directory = path.join(temporaryDirectory, 'fox-qa-installed-test');
  const userProfile = path.join(root, 'Synthetic Runner User');
  const roaming = path.join(userProfile, 'AppData', 'Roaming');
  const dataDirectory = path.join(roaming, 'FOX Kafeteri');
  const marker = path.join(directory, '.fox-qa.json');
  fs.mkdirSync(directory, {recursive: true});
  fs.mkdirSync(roaming, {recursive: true});
  fs.writeFileSync(marker, JSON.stringify({version: 1, directory}));
  return {root, temporaryDirectory, directory, userProfile, roaming, dataDirectory, marker};
}

const capture = (f) => captureHistoricalQaCleanup(f.directory, f.dataDirectory, f.userProfile, f.temporaryDirectory);
const linkDirectory = (target, link) => fs.symlinkSync(target, link, process.platform === 'win32' ? 'junction' : 'dir');

function windowsShortPath(filename) {
  const result = spawnSync('cmd.exe', ['/d', '/v:off', '/c', 'for %I in ("%FOX_R4_LONG_PATH%") do @echo %~sI'], {
    env: {...process.env, FOX_R4_LONG_PATH: filename},
    windowsHide: true,
    windowsVerbatimArguments: true,
    encoding: 'utf8',
  });
  assert.equal(result.status, 0, 'Windows short path lookup failed');
  return result.stdout.trim();
}

test('native Windows 8.3 aliases for the QA path, marker and AppData match their long paths', {skip: process.platform !== 'win32'}, (t) => {
  const f = fixture(t);
  const shortTemp = windowsShortPath(f.temporaryDirectory);
  const shortUser = windowsShortPath(f.userProfile);
  if (shortTemp.toLowerCase() === f.temporaryDirectory.toLowerCase() || shortUser.toLowerCase() === f.userProfile.toLowerCase()) {
    t.skip('The temporary volume did not generate both 8.3 aliases');
    return;
  }
  const shortQa = path.join(shortTemp, path.basename(f.directory));
  const shortData = path.join(shortUser, 'AppData', 'Roaming', 'FOX Kafeteri');
  assert.notEqual(fs.realpathSync.native(shortQa), shortQa, 'Reproduce the old literal comparison failure');
  fs.writeFileSync(f.marker, JSON.stringify({version: 1, directory: shortQa}));
  const validate = capture({...f, directory: shortQa, userProfile: shortUser, dataDirectory: shortData});
  fs.mkdirSync(f.dataDirectory);
  assert.deepEqual(validate(), {directory: f.directory, dataDirectory: f.dataDirectory});
});

test('accepts equivalent case on Windows and returns canonical cleanup targets', {skip: process.platform !== 'win32'}, (t) => {
  const f = fixture(t);
  const validate = capture({...f, directory: f.directory.toUpperCase()});
  fs.mkdirSync(f.dataDirectory);
  assert.deepEqual(validate(), {directory: f.directory, dataDirectory: f.dataDirectory});
});

test('rejects a different QA directory named by the marker, including after startup', (t) => {
  const f = fixture(t);
  const validate = capture(f);
  const other = path.join(f.temporaryDirectory, 'fox-qa-installed-other');
  fs.mkdirSync(other);
  fs.writeFileSync(f.marker, JSON.stringify({version: 1, directory: other}));
  fs.mkdirSync(f.dataDirectory);
  assert.throws(validate, /QA marker must identify/);
});

test('rejects a similarly named directory outside the trusted temporary root', (t) => {
  const f = fixture(t);
  const outside = path.join(f.root, 'fox-qa-installed-outside');
  fs.mkdirSync(outside);
  assert.throws(() => capture({...f, directory: outside}), /direct child of the temp root/);
});

test('rejects a linked QA root or redirected AppData', (t) => {
  const f = fixture(t);
  const outside = path.join(f.root, 'outside');
  fs.mkdirSync(outside);
  const linkedQa = path.join(f.temporaryDirectory, 'fox-qa-installed-link');
  linkDirectory(outside, linkedQa);
  assert.throws(() => capture({...f, directory: linkedQa}), /without a symlink or junction/);
  const redirected = path.join(f.root, 'redirected-roaming');
  linkDirectory(outside, redirected);
  assert.throws(() => capture({...f, dataDirectory: path.join(redirected, 'FOX Kafeteri')}), /without a symlink or junction/);
});

test('rejects a post-startup data directory junction or a nested cleanup link', (t) => {
  const f = fixture(t);
  const validate = capture(f);
  const sentinel = path.join(f.root, 'protected.txt');
  fs.writeFileSync(sentinel, 'retain');
  linkDirectory(f.root, f.dataDirectory);
  assert.throws(validate, /without a symlink or junction/);
  fs.rmdirSync(f.dataDirectory);
  fs.mkdirSync(f.dataDirectory);
  linkDirectory(f.root, path.join(f.dataDirectory, 'outside-link'));
  assert.throws(validate, /symlink or junction inside/);
  assert.equal(fs.readFileSync(sentinel, 'utf8'), 'retain');
});

test('requires the original marker version and rejects a hard-linked marker', (t) => {
  const f = fixture(t);
  fs.writeFileSync(f.marker, JSON.stringify({version: 2, directory: f.directory}));
  assert.throws(() => capture(f), /QA marker version/);
  fs.writeFileSync(f.marker, JSON.stringify({version: 1, directory: f.directory}));
  fs.linkSync(f.marker, path.join(f.root, 'marker-hardlink.json'));
  assert.throws(() => capture(f), /regular, unlinked QA marker/);
});

test('rejects an existing or off-profile customer directory without deleting its data', (t) => {
  const f = fixture(t);
  fs.mkdirSync(f.dataDirectory);
  const preexisting = path.join(f.dataDirectory, 'fox.sqlite');
  fs.writeFileSync(preexisting, 'synthetic pre-existing data');
  assert.throws(() => capture(f), /without an existing FOX profile/);
  const outside = path.join(f.root, 'Other User', 'AppData', 'Roaming', 'FOX Kafeteri');
  fs.mkdirSync(outside, {recursive: true});
  const customer = path.join(outside, 'fox.sqlite');
  fs.writeFileSync(customer, 'synthetic other user data');
  assert.throws(() => capture({...f, dataDirectory: outside}), /must be under runner AppData/);
  assert.equal(fs.readFileSync(preexisting, 'utf8'), 'synthetic pre-existing data');
  assert.equal(fs.readFileSync(customer, 'utf8'), 'synthetic other user data');
});

test('rejects local historical installer execution at the existing hosted-runner gate', (t) => {
  const f = fixture(t);
  const result = spawnSync(process.execPath, ['scripts/verify-installed.mjs', 'unused-a.exe', 'unused-b.exe'], {
    env: {...process.env, FOX_HISTORICAL_SCENARIO: 'A', GITHUB_ACTIONS: 'false', APPDATA: f.roaming},
    encoding: 'utf8',
    windowsHide: true,
  });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /Historical installs require a GitHub-hosted Windows QA job/);
  assert.ok(!fs.existsSync(f.dataDirectory));
});

test('recursive cleanup removes only the validated synthetic directories', (t) => {
  const f = fixture(t);
  const validate = capture(f);
  const sentinel = path.join(f.roaming, 'keep.txt');
  fs.writeFileSync(sentinel, 'retain');
  fs.mkdirSync(f.dataDirectory);
  fs.writeFileSync(path.join(f.dataDirectory, 'synthetic-data.txt'), 'remove');
  const targets = validate();
  assert.deepEqual(targets, {directory: f.directory, dataDirectory: f.dataDirectory});
  fs.rmSync(targets.dataDirectory, {recursive: true});
  fs.rmSync(targets.directory, {recursive: true});
  assert.ok(!fs.existsSync(f.dataDirectory) && !fs.existsSync(f.directory));
  assert.equal(fs.readFileSync(sentinel, 'utf8'), 'retain');
});
