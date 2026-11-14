import type Database from 'better-sqlite3';
import type {TableSummary} from '../../src/domain/types';
import {hospitalityUuidV1} from '../../src/domain/hospitality';
import {profileForSchema,type DatabaseProfile} from './dynamicSchema';

// Only a main-owned, already validated DB is supplied by service composition.
// IDs never select a profile, filename or another database.
// One prepared operation per handle, never a cached version or location verdict.
// Closed/replaced connections cannot reuse it; WeakMap entries follow DB lifetime.
const profileQueries=new WeakMap<Database.Database,Database.Statement>();
export function databaseProfile(db:Database.Database):DatabaseProfile {
 let query=profileQueries.get(db);
 if(!query){query=db.prepare('SELECT MAX(version) version FROM schema_migrations');profileQueries.set(db,query);}
 const row=query.get() as {version:number};return profileForSchema(row.version);
}
export function createPositionReader(db:Database.Database,profile:DatabaseProfile){
 const query=`SELECT t.id,t.code,t.area,t.sort_order AS sortOrder,t.created_at AS createdAt,t.updated_at AS updatedAt,
  t.display_label AS displayLabel,a.name AS areaName,t.lifecycle,t.capacity,t.revision,
  CASE WHEN o.id IS NOT NULL THEN 'ACTIVE' WHEN EXISTS(SELECT 1 FROM table_reservations r WHERE r.table_id=t.id AND r.status='BOOKED') THEN 'RESERVED' WHEN t.status='AWAITING_PAYMENT' THEN t.status ELSE 'FREE' END status,
  CASE WHEN t.lifecycle='ACTIVE' AND a.lifecycle='ACTIVE' THEN 1 ELSE 0 END enabled,
  CASE WHEN o.id IS NULL THEN NULL ELSE (SELECT COALESCE(SUM(quantity*unit_price_cents),0) FROM order_items WHERE order_id=o.id) END activeOrderTotalCents
  FROM cafe_tables t JOIN floor_areas a ON a.id=t.area LEFT JOIN orders o ON o.table_id=t.id AND o.status='OPEN'`;
 const map=(row:unknown):TableSummary=>{
  const r=row as Omit<TableSummary,'enabled'>&{enabled:number};if(r.activeOrderTotalCents!==null&&!Number.isSafeInteger(r.activeOrderTotalCents))throw Error('Unsafe position total');
  return {...r,enabled:r.enabled===1,profile:profile as 'dynamic-v7'|'dynamic-v8'|'dynamic-v9'};
 };
 return {
  list:()=>db.prepare(query+" WHERE t.lifecycle!='ARCHIVED' ORDER BY t.sort_order,t.id").all().map(map),
  get:(id:string)=>{if(!hospitalityUuidV1(id))return undefined;const row=db.prepare(query+" WHERE t.id=? AND t.lifecycle!='ARCHIVED'").get(id);return row?map(row):undefined;},
 };
}
