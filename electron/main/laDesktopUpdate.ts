import fs from 'node:fs';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {execFileSync, spawn} from 'node:child_process';
import {pipeline} from 'node:stream/promises';
import {durableWrite,fileHash} from '../database/backups';
import {logError} from './logging';
import {copyLaProfileForUpdate} from './laUpdateBackup';
import type {OfflineProtector} from './laOfflineProfile';
import {maxDescriptorBytes, readUpdateDescriptor, validateUpdateConfig, type LaUpdateConfig, type LaUpdateDescriptor} from './laUpdateProtocol';

type FetchUpdate = typeof fetch;
const checkInterval = 5 * 60 * 1000;

function managedDirectory(dir: string): string {
  if (!fs.existsSync(dir)) fs.mkdirSync(dir);
  if (!fs.lstatSync(dir).isDirectory() || path.relative(dir, fs.realpathSync.native(dir)) !== '')
    throw Error('Invalid LA SICILIA update directory');
  return dir;
}

function regularFile(file: string): fs.Stats {
  const stat = fs.lstatSync(file);
  if (!stat.isFile() || stat.isSymbolicLink() || stat.nlink !== 1) throw Error('Invalid LA SICILIA update file');
  return stat;
}

function writeState(file: string, content: string) {
  const temporary = file + '.' + randomUUID();
  try {
    durableWrite(temporary, content);
    fs.renameSync(temporary,file);
  } finally {
    fs.rmSync(temporary,{force:true});
  }
}

async function download(fetchUpdate: FetchUpdate, url: string, timeout: number): Promise<Response> {
  const response = await fetchUpdate(url, {signal: AbortSignal.timeout(timeout)});
  if (!response.ok || !response.body || new URL(response.url).protocol !== 'https:') throw Error('LA SICILIA update download failed');
  return response;
}

async function* bounded(body: ReadableStream<Uint8Array>, limit: number) {
  const reader = body.getReader();
  let bytes = 0;
  try {
    for (;;) {
      const chunk = await reader.read();
      if (chunk.done) return;
      bytes += chunk.value.length;
      if (bytes > limit) throw Error('LA SICILIA update exceeds the expected size');
      yield Buffer.from(chunk.value);
    }
  } finally {
    try { await reader.cancel(); } catch { /* Stream already finished or errored. */ }
    reader.releaseLock();
  }
}

function assetPath(cache: string, info: LaUpdateDescriptor) {
  return path.join(cache, `installer-${info.sha256}.exe`);
}

async function verifyInstaller(file: string, info: LaUpdateDescriptor) {
  if (regularFile(file).size !== info.bytes || await fileHash(file) !== info.sha256) throw Error('LA SICILIA installer checksum failed');
  const header = Buffer.alloc(2);
  const fd = fs.openSync(file, 'r');
  try { fs.readSync(fd, header); } finally { fs.closeSync(fd); }
  if (header.toString('ascii') !== 'MZ') throw Error('LA SICILIA installer format failed');
}

export function verifyWindowsUpdateSigner(file: string, signer: string) {
  const powershell = path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  execFileSync(powershell, [
    '-NoProfile', '-NonInteractive', '-Command',
    "$ErrorActionPreference='Stop'; Import-Module (Join-Path $PSHOME 'Modules/Microsoft.PowerShell.Security/Microsoft.PowerShell.Security.psd1'); $s=Get-AuthenticodeSignature -LiteralPath $env:LA_VERIFY_INSTALLER; if($s.Status -ne 'Valid' -or $s.SignerCertificate.Subject -cne $env:LA_VERIFY_SIGNER -or !$s.TimeStamperCertificate){exit 1}",
  ], {env:{...process.env, LA_VERIFY_INSTALLER:file, LA_VERIFY_SIGNER:signer}, windowsHide:true, timeout:20000, stdio:'ignore'});
}

async function startInstaller(file: string): Promise<number> {
  // NSIS handles the short interval while this pre-database instance exits
  // and launches the newly installed POS after a successful silent update.
  const child = spawn(file, ['/currentuser', '/S', '--updated', '--force-run'], {
    detached:true, windowsHide:true, stdio:'ignore', cwd:path.dirname(file),
  });
  return new Promise((resolve, reject) => {
    child.once('error', reject);
    child.once('spawn', () => {
      child.unref();
      resolve(child.pid!);
    });
  });
}

export function createLaDesktopUpdate(rawConfig: LaUpdateConfig, offlineRoot: string, protector: OfflineProtector,
                                      installed?: {sourceCommit:string;sourceSha256:string}) {
  const config = validateUpdateConfig(rawConfig);
  const cache = managedDirectory(path.join(path.dirname(offlineRoot), 'updates-v1'));
  const pending = path.join(cache, 'pending.json');
  const attempt = path.join(cache, 'attempt.json');
  let checking = false;
  let bestSeen = config.sequence;

  function pendingRelease() {
    if (!fs.existsSync(pending)) return;
    if (regularFile(pending).size > maxDescriptorBytes) throw Error('LA SICILIA pending descriptor is too large');
    return readUpdateDescriptor(fs.readFileSync(pending), config);
  }

  async function check(fetchUpdate: FetchUpdate = fetch) {
    if (checking) return;
    checking = true;
    const temporary = path.join(cache, `download-${randomUUID()}.partial`);
    try {
      let previous: LaUpdateDescriptor | undefined;
      try { previous = pendingRelease(); } catch (error) { logError('LA_UPDATE_PENDING',error); }
      const metadata = await download(fetchUpdate, config.feed, 15000);
      const chunks: Buffer[] = [];
      for await (const chunk of bounded(metadata.body!, maxDescriptorBytes)) chunks.push(chunk);
      const bytes = Buffer.concat(chunks);
      const info = readUpdateDescriptor(bytes, config);
      if (info.sequence <= config.sequence || info.sequence < Math.max(bestSeen, previous?.sequence ?? 0)) return;
      if (previous?.sequence === info.sequence && previous.sha256 !== info.sha256) throw Error('Published LA SICILIA update was replaced');
      const target = assetPath(cache, info);
      if (previous?.sha256 === info.sha256) {
        try { await verifyInstaller(target, info); return; } catch { /* Re-download corrupted cache. */ }
      }
      const response = await download(fetchUpdate, info.url, 180000);
      await pipeline(bounded(response.body!, info.bytes), fs.createWriteStream(temporary,{flags:'wx',mode:0o600}));
      await verifyInstaller(temporary, info);
      fs.renameSync(temporary, target);
      writeState(pending, bytes.toString('utf8'));
      bestSeen = info.sequence;
      if (previous && previous.sha256 !== info.sha256) fs.rmSync(assetPath(cache, previous), {force:true});
    } finally {
      checking = false;
      fs.rmSync(temporary,{force:true});
    }
  }

  async function apply(verifySigner = verifyWindowsUpdateSigner, launch = startInstaller): Promise<'continue'|'installing'> {
    const info = pendingRelease();
    if (!info) return 'continue';
    if (info.sequence <= config.sequence) {
      if (info.sequence === config.sequence && installed &&
          (installed.sourceCommit !== info.commit || installed.sourceSha256 !== info.sourceSha256))
        throw Error('Installed LA SICILIA update does not match the staged release');
      fs.unlinkSync(pending);
      fs.rmSync(assetPath(cache, info),{force:true});
      fs.rmSync(attempt,{force:true});
      return 'continue';
    }
    if (fs.existsSync(attempt)) {
      const previous = JSON.parse(fs.readFileSync(attempt,'utf8')) as {sequence:number;startedAt:number;pid?:number};
      if (previous.pid && Date.now() - previous.startedAt < 10 * 60 * 1000) {
        try { process.kill(previous.pid, 0); return 'installing'; }
        catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ESRCH') return 'installing'; }
      }
      if (previous.sequence >= info.sequence) return 'continue'; // No repeated failed installs.
    }
    const file = assetPath(cache, info);
    await verifyInstaller(file, info);
    if (config.signer !== null) verifySigner(file, config.signer);
    const backups = managedDirectory(path.join(cache, 'backups'));
    const target = fs.mkdtempSync(path.join(backups,`before-${info.sequence}-`));
    await copyLaProfileForUpdate(offlineRoot,target,protector);
    await verifyInstaller(file, info);
    writeState(attempt,JSON.stringify({sequence:info.sequence,startedAt:Date.now()}));
    const pid = await launch(file);
    try { writeState(attempt,JSON.stringify({sequence:info.sequence,startedAt:Date.now(),pid})); }
    catch (error) { logError('LA_UPDATE_STATUS',error); }
    return 'installing';
  }

  function startChecks() {
    const tick = () => void check().catch(error => logError('LA_UPDATE_CHECK', error));
    tick();
    const timer = setInterval(tick, checkInterval);
    timer.unref();
  }

  return {apply, check, startChecks};
}
