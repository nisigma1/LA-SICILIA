import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';
import { backupName, createBackup, durableWrite, validateBackup } from './backups';
import { inspectDatabase } from './health';
import {profileForSchema,type DatabaseProfile} from './dynamicSchema';
import { openDatabase } from './connection';
import {isolationPolicy,LOCAL_BINDING_SETTING,type DatabaseIsolationPolicy} from './isolationPolicy';
declare const FOX_RELEASE: boolean;

const journalName = 'fox-restore-journal.json';
const oldName = 'fox-restore-original.sqlite';
const stageName = 'fox-restore-stage.sqlite';
function paths(directory: string) { return { current: path.join(directory, 'fox.sqlite'), old: path.join(directory, oldName), stage: path.join(directory, stageName), journal: path.join(directory, journalName) }; }
function removeFile(filename: string) { if (fs.existsSync(filename)) { if (!fs.lstatSync(filename).isFile() || fs.lstatSync(filename).isSymbolicLink()) throw Error('FOX_RESTORE_PATH'); fs.unlinkSync(filename); } }
export function recoverInterruptedRestore(directory: string,profile:DatabaseProfile='legacy-v6'): void {
  const p = paths(directory);
  if (!fs.existsSync(p.journal)) return;
  if (fs.lstatSync(p.journal).isSymbolicLink() || fs.statSync(p.journal).size > 1024) throw Error('FOX_RESTORE_JOURNAL');
  const journal = JSON.parse(fs.readFileSync(p.journal, 'utf8')) as {format?:unknown; state?:unknown};
  if (journal.format !== 1 || !['REPLACING','COMPLETE'].includes(String(journal.state))) throw Error('FOX_RESTORE_JOURNAL');
  if (journal.state === 'COMPLETE') {
    const db = new Database(p.current, { readonly: true, fileMustExist: true });
    try { inspectDatabase(db, true,profile); } finally { db.close(); }
    removeFile(p.old);
  } else if (fs.existsSync(p.old)) {
    // A verified pre-restore backup also exists. Preserve failed candidate rather than repairing it.
    if (fs.existsSync(p.current)) fs.renameSync(p.current, path.join(directory, backupName('failed-restore')));
    fs.renameSync(p.old, p.current);
    for (const suffix of ['-wal', '-shm']) if (fs.existsSync(p.old + suffix)) fs.renameSync(p.old + suffix, p.current + suffix);
  } else if (!fs.existsSync(p.current)) throw Error('FOX_RESTORE_MISSING_ORIGINAL');
  removeFile(p.stage); removeFile(p.journal + '.next'); removeFile(p.journal);
}
export async function prepareRestore(backup: string, directory: string, applicationVersion?: string,policy?:DatabaseIsolationPolicy): Promise<string> {
  const manifest=await validateBackup(backup);
  if(manifest.schemaVersion>=7&&policy?.profile!==profileForSchema(manifest.schemaVersion))throw Error('FOX_RESTORE_PROFILE');
  if(policy)policy.authorize(backup,manifest);
  else {
    const source=new Database(backup,{readonly:true,fileMustExist:true});
    try{if(manifest.localProvenance!==undefined||source.prepare('SELECT 1 FROM settings WHERE key=?').get(LOCAL_BINDING_SETTING))throw Error('FOX_BACKUP_OWNERSHIP_REQUIRED');}finally{source.close();}
  }
  const p = paths(directory);
  if ([p.stage, p.old, p.journal].some(file => fs.existsSync(file))) throw Error('FOX_RESTORE_IN_PROGRESS');
  try {
    if(policy)fs.copyFileSync(backup,p.stage,fs.constants.COPYFILE_EXCL);
    else {const source = new Database(backup, { readonly: true, fileMustExist: true });try { await source.backup(p.stage); } finally { source.close(); }}
    // Revalidate staged bytes/schema and perform only the existing forward migrations.
    if(policy)await policy.staged(p.stage,manifest);
    const candidate = openDatabase(p.stage,applicationVersion,{initialization:policy?'empty':'legacy',mustExist:true,profile:policy?.profile});
    try { inspectDatabase(candidate, true,policy?.profile); candidate.pragma('wal_checkpoint(TRUNCATE)'); } finally { candidate.close(); }
    return p.stage;
  } catch (error) { removeFile(p.stage); throw error; }
}
function assertRestoreIdle(db: Database.Database): void {
  if ((db.prepare("SELECT COUNT(*) AS n FROM orders WHERE status='OPEN'").get() as {n:number}).n) throw Error('FOX_RESTORE_OPEN_ORDERS');
  if ((db.prepare("SELECT COUNT(*) AS n FROM receipt_print_jobs WHERE status IN ('PENDING','SUBMITTING')").get() as {n:number}).n) throw Error('FOX_RESTORE_PRINT_ACTIVE');
}
interface OfflineRestoreSource {profile:'dynamic-v11';prepare(stage:string):void;safetyBackup():Promise<string>}
export async function replaceDatabase(db: Database.Database, backup: string, directory: string, version: string, stopServices: () => void, inject?: (stage: string) => void, assertAuthority:()=>void=()=>{},offline?:OfflineRestoreSource): Promise<string> {
  const policy=offline?undefined:isolationPolicy(db),profile=offline?.profile??policy?.profile;
  if(path.basename(db.name).toLowerCase()!=='fox.sqlite'||path.resolve(directory).toLowerCase()!==path.dirname(path.resolve(db.name)).toLowerCase())throw Error('FOX_RESTORE_TARGET_CONTEXT');
  assertRestoreIdle(db);
  const p = paths(directory);
  if(offline){
    if([p.stage,p.old,p.journal,p.journal+'.next'].some(file=>fs.existsSync(file)))throw Error('FOX_RESTORE_IN_PROGRESS');
    try{offline.prepare(p.stage);}catch(error){removeFile(p.stage);throw error;}
  }else await prepareRestore(backup, directory,version,policy);
  let closed = false;
  try {
    assertAuthority();
    let safety:string;
    if(offline)safety=await offline.safetyBackup();
    else{
      const backupDirectory = path.join(directory, 'backups'); fs.mkdirSync(backupDirectory, { recursive: true });
      safety=path.join(backupDirectory,backupName('before-restore'));
      await createBackup(db,safety,version,'PRE_RESTORE');
    }
    if (typeof FOX_RELEASE === 'undefined' || !FOX_RELEASE) inject?.('SAFETY_BACKUP');
    assertAuthority();
    // Snapshot validation and the safety backup are asynchronous. Recheck before
    // replacing the live file so a later order or print job is never discarded.
    assertRestoreIdle(db);
    // Ensure all committed pages are in the original main file before renaming it.
    const checkpoint = db.pragma('wal_checkpoint(TRUNCATE)') as {busy:number}[];
    if (checkpoint[0]?.busy) throw Error('FOX_RESTORE_CHECKPOINT_BUSY');
    stopServices();policy?.onClose(); db.close(); closed = true;
    durableWrite(p.journal, JSON.stringify({format:1,state:'REPLACING'}));
    fs.renameSync(p.current, p.old); if (typeof FOX_RELEASE === 'undefined' || !FOX_RELEASE) inject?.('ORIGINAL_RENAMED');
    fs.renameSync(p.stage, p.current); if (typeof FOX_RELEASE === 'undefined' || !FOX_RELEASE) inject?.('CANDIDATE_RENAMED');
    const restored = new Database(p.current, { readonly: true, fileMustExist: true });
    try { inspectDatabase(restored, true,profile); } finally { restored.close(); }
    // Replace journal via a flushed temp then atomic rename; a pre-COMPLETE crash rolls back.
    durableWrite(p.journal + '.next', JSON.stringify({format:1,state:'COMPLETE'}));
    fs.renameSync(p.journal + '.next', p.journal);
    recoverInterruptedRestore(directory,profile);
    return safety;
  } catch (error) {
    if (closed) recoverInterruptedRestore(directory,profile);
    else removeFile(p.stage);
    throw error;
  }
}
export async function restoreUnreadableDatabase(backup: string, directory: string, applicationVersion?: string): Promise<void> {
  // Used only with the operational connection closed and explicit native confirmation.
  await prepareRestore(backup, directory,applicationVersion);
  const p = paths(directory), preservation = path.join(directory, backupName('unreadable-preserved'));
  try {
    durableWrite(p.journal, JSON.stringify({format:1,state:'REPLACING'}));
    for (const suffix of ['', '-wal', '-shm']) if (fs.existsSync(p.current + suffix)) fs.renameSync(p.current + suffix, p.old + suffix);
    fs.renameSync(p.stage, p.current);
    durableWrite(p.journal + '.next', JSON.stringify({format:1,state:'COMPLETE'})); fs.renameSync(p.journal + '.next', p.journal);
    for (const suffix of ['', '-wal', '-shm']) if (fs.existsSync(p.old + suffix)) fs.renameSync(p.old + suffix, preservation + suffix);
    recoverInterruptedRestore(directory);
  } catch (error) {
    recoverInterruptedRestore(directory);
    throw error;
  }
}
