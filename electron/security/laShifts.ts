import type Database from 'better-sqlite3';
import {randomUUID} from 'node:crypto';
import {PERMISSIONS} from '../main/permissions';
import {enrollShiftPin, validatePinVerifier} from './staffCredential';

export const shifts = [
 {code:'morning',id:'1d33085b-5fbb-4a71-8788-e8477ee5d101',name:'Punonjësi paradite'},
 {code:'afternoon',id:'1d33085b-5fbb-4a71-8788-e8477ee5d102',name:'Punonjësi masdite'},
] as const;
export const shiftIds = shifts.map(shift=>shift.id);
export const isShiftId = (id:string) => shifts.some(shift=>shift.id===id);
const permissions = JSON.stringify(PERMISSIONS.filter(p=>!['printer.manage','receipt.copy','receipt.retry','receipt.queue','floor.publish'].includes(p)).sort());
const readShifts = (db:Database.Database) => db.prepare('SELECT id,name,role,active,credential,permissions FROM staff WHERE id IN (?,?)')
 .all(...shiftIds) as {id:string;name:string;role:string;active:number;credential:string;permissions:string}[];

export function hasConfiguredShifts(db:Database.Database):boolean {
 const records=readShifts(db);
 if(records.length===0)return false;
 if(records.length!==shifts.length||shifts.some(shift=>!records.some(row=>row.id===shift.id&&row.name===shift.name&&row.role==='MANAGER'&&row.active===1&&row.permissions===permissions)))throw Error('LA_SHIFT_CONFIGURATION');
 for(const record of records)validatePinVerifier(JSON.parse(record.credential));
 return true;
}

function assertCanEnroll(db:Database.Database){
 if(hasConfiguredShifts(db)||db.prepare('SELECT 1 FROM staff WHERE active=1 LIMIT 1').get())throw Error('LA_SHIFT_CONFIGURATION');
}
export async function enrollLaShifts(db:Database.Database,input:unknown,assertCurrent:()=>void) {
 if(!input||typeof input!=='object'||Array.isArray(input)||Object.keys(input).sort().join(',')!=='afternoon,morning')throw Error('LA_SHIFT_PINS');
 const {morning,afternoon}=input as {morning:unknown;afternoon:unknown};
 if(typeof morning!=='string'||typeof afternoon!=='string'||!/^\d{4}$/.test(morning)||!/^\d{4}$/.test(afternoon)||morning===afternoon)throw Error('LA_SHIFT_PINS');
 assertCurrent();
 assertCanEnroll(db);
 const credentials=await Promise.all([enrollShiftPin(morning),enrollShiftPin(afternoon)]);
 assertCurrent();
 db.transaction(()=>{
  assertCanEnroll(db);
  const now=Date.now(),insert=db.prepare('INSERT INTO staff VALUES (?,?,?,1,?,?,1,1,?,?)');
  const audit=db.prepare('INSERT INTO events VALUES (?,?,?,?)');
  for(const [index,shift] of shifts.entries()){
   insert.run(shift.id,shift.name,'MANAGER',permissions,JSON.stringify(credentials[index]),now,now);
   audit.run(randomUUID(),shift.id,'LA_SHIFT_ENROLLED',now);
  }
 }).immediate();
}
