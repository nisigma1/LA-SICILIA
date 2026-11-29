import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {admitOfflineFiles, offlinePath, offlineProfileExists, type OfflineProtector} from './laOfflineProfile';
import {durableWrite} from '../database/backups';

export async function fileSha256(file: string): Promise<string> {
  const hash = createHash('sha256');
  for await (const bytes of fs.createReadStream(file)) hash.update(bytes);
  return hash.digest('hex');
}

// Called under the application instance lock, before the operational DB opens.
// Preserve the complete bound profile, including staff and DPAPI material.
export async function copyLaProfileForUpdate(root: string, target: string, protector: OfflineProtector): Promise<boolean> {
  if (!offlineProfileExists(root)) return false;
  const source = path.join(root, 'profile-v1');
  const names = fs.readdirSync(source);
  if (names.some(name => name.startsWith('fox-restore-'))) throw Error('Local restore must finish before updating');
  const required = ['fox.sqlite', 'fox-staff-security.sqlite', 'la-offline.json', 'la-profile-key'];
  const databaseFiles = names.filter(name => /^fox(?:-staff-security)?\.sqlite-(?:wal|shm|journal)$/.test(name));
  const targetProfile = path.join(target, 'profile-v1');
  fs.mkdirSync(targetProfile);
  const files: Record<string, string> = {};
  for (const name of [...required, ...databaseFiles]) {
    const original = offlinePath(source, name, true);
    const copy = path.join(targetProfile, name);
    const before = await fileSha256(original);
    fs.copyFileSync(original, copy, fs.constants.COPYFILE_EXCL);
    if (before !== await fileSha256(copy) || before !== await fileSha256(original))
      throw Error('Pre-update backup contents did not match');
    const fd = fs.openSync(copy,'r+');
    try { fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
    files[name] = before;
  }
  // Verify the actual copied DBs and the encrypted profile binding.
  const verified = admitOfflineFiles(target, protector);
  verified.key.fill(0);
  durableWrite(path.join(target, 'verification.json'), JSON.stringify({schema: 11, files}));
  return true;
}
