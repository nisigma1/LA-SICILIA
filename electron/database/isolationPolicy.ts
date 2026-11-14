import type Database from 'better-sqlite3';
import type {BackupManifest} from './backups';
import type {DatabaseProfile} from './dynamicSchema';

export const LOCAL_BINDING_SETTING='fox_local_binding_v1';
export interface DatabaseIsolationPolicy {
  readonly profile?:DatabaseProfile;
  stamp(manifest:BackupManifest):BackupManifest;
  authorize(filename:string,manifest:BackupManifest):void;
  staged(filename:string,manifest:BackupManifest):Promise<void>;
  onClose():void;
}
// Main-only connection capability, never a lookup by renderer-supplied ID.
const policies=new WeakMap<Database.Database,DatabaseIsolationPolicy>();
export function attachIsolationPolicy(db:Database.Database,policy:DatabaseIsolationPolicy):void {
  if(policies.has(db))throw Error('FOX_CONTEXT_ALREADY_BOUND');policies.set(db,policy);
}
export function isolationPolicy(db:Database.Database):DatabaseIsolationPolicy|undefined {
  const policy=policies.get(db);
  if(!policy&&db.prepare('SELECT 1 FROM settings WHERE key=?').get(LOCAL_BINDING_SETTING))throw Error('FOX_DB_OWNERSHIP_UNBOUND');
  return policy;
}
