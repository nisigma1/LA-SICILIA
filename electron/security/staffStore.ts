import Database from 'better-sqlite3';
import {legacyStaffDdl,governanceStaffDdl} from './staffSchema';
import type {OperationalDatabaseBinding} from '../main/operationalContext';

export function validateStaffStore(db:Database.Database,binding:OperationalDatabaseBinding,version:1|2):void {
 if(JSON.stringify(db.pragma('integrity_check'))!==JSON.stringify([{integrity_check:'ok'}])||(db.pragma('foreign_key_check') as unknown[]).length)throw Error('FOX_STAFF_STORE_INVALID');
 const rows=db.prepare('SELECT * FROM binding').all() as {identity:string;version:number}[];
 if(rows.length!==1||rows[0]!.version!==version||rows[0]!.identity!==JSON.stringify(binding))throw Error('FOX_STAFF_BINDING');
 const reference=new Database(':memory:');try{
  reference.exec(version===1?legacyStaffDdl:governanceStaffDdl);
  const structure=(d:Database.Database)=>JSON.stringify(d.prepare("SELECT type,name,sql FROM sqlite_master WHERE name NOT LIKE 'sqlite_%' ORDER BY type,name").all());
  if(structure(reference)!==structure(db))throw Error('FOX_STAFF_STORE_INVALID');
 }finally{reference.close();}
}
