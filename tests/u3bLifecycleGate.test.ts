import {expect,it} from 'vitest';
import {randomUUID} from 'node:crypto';
import {openDatabase} from '../electron/database/connection';
import {inspectDatabase} from '../electron/database/health';
import {snapshot} from './support/reliability';

// Characterization of the preserved U3-A contract, NOT a passing U3-B restore.
// Keep this schema-7 oracle if a later owner-approved schema adds restoration.
function fixture(){
 const db=openDatabase(':memory:',undefined,{initialization:'empty',profile:'dynamic-v7'});
 const areaId=randomUUID(),positionId=randomUUID();
 db.prepare('INSERT INTO floor_areas(id,name) VALUES (?,?)').run(areaId,'Synthetic lifecycle gate');
 db.prepare('INSERT INTO cafe_tables(id,code,area,sort_order,created_at,updated_at,display_label,capacity) VALUES (?,?,?,0,?,?,?,4)').run(positionId,positionId,areaId,'now','now','Unique idle table');
 db.prepare("UPDATE cafe_tables SET lifecycle='ARCHIVED',enabled=0,revision=revision+1 WHERE id=?").run(positionId);
 return {db,positionId,areaId};
}
it('B0 blocker: schema7 rejects even a collision-free revisioned restore in an active area',()=>{
 const {db,positionId}=fixture();
 try{
  const before=snapshot(db);
  expect(()=>db.transaction(()=>{
   db.prepare("UPDATE cafe_tables SET lifecycle='ACTIVE',enabled=1,revision=revision+1,updated_at=? WHERE id=? AND revision=2").run('later',positionId);
  }).immediate()).toThrow('Archived position immutable');
  expect(snapshot(db)).toEqual(before);
  expect(inspectDatabase(db,true,'dynamic-v7')).toBe(7);
  expect(db.pragma('integrity_check',{simple:true})).toBe('ok');
  expect(db.pragma('foreign_key_check')).toEqual([]);
 }finally{db.close();}
});
it('B0 blocker: deleting or replacing the archived identity cannot be used as a restore workaround',()=>{
 const {db,positionId,areaId}=fixture();
 try{
  const before=snapshot(db);
  expect(()=>db.prepare('DELETE FROM cafe_tables WHERE id=?').run(positionId)).toThrow('Archive positions instead');
  expect(()=>db.prepare('INSERT OR REPLACE INTO cafe_tables(id,code,area,sort_order,created_at,updated_at,display_label) VALUES (?,?,?,0,?,?,?)').run(positionId,positionId,areaId,'now','now','Unique idle table')).toThrow('Archive positions instead');
  expect(snapshot(db)).toEqual(before);expect(db.pragma('recursive_triggers',{simple:true})).toBe(1);
 }finally{db.close();}
});
