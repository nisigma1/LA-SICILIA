import type Database from 'better-sqlite3';
import {migrations} from './migrations';
import {hospitalityLabelKeyV1,hospitalityUuidV1,hospitalityGeometryFitsV1} from '../../src/domain/hospitality';
import {categoryKeyV1} from '../../src/domain/categories';

export type DatabaseProfile='legacy-v6'|'dynamic-v7'|'dynamic-v8'|'dynamic-v9'|'dynamic-v10'|'dynamic-v11';
export function profileSchema(profile:DatabaseProfile):number {
 if(profile==='legacy-v6')return 6;if(profile==='dynamic-v7')return 7;if(profile==='dynamic-v8')return 8;if(profile==='dynamic-v9')return 9;if(profile==='dynamic-v10')return 10;if(profile==='dynamic-v11')return 11;
 throw Error('FOX_DB_UNKNOWN_PROFILE');
}
export function profileForSchema(version:number):DatabaseProfile {
 if(Number.isInteger(version)&&version>=1&&version<=6)return 'legacy-v6';
 if(version===7)return 'dynamic-v7';if(version===8)return 'dynamic-v8';if(version===9)return 'dynamic-v9';if(version===10)return 'dynamic-v10';if(version===11)return 'dynamic-v11';throw Error('FOX_DB_SCHEMA_VERSION');
}
export function registerDynamicFunctions(db:Database.Database):void {
 db.function('fox_category_key_v1',{deterministic:true},categoryKeyV1);
 db.function('fox_label_key_v1',{deterministic:true},hospitalityLabelKeyV1);
 db.function('fox_uuid_v1',{deterministic:true},hospitalityUuidV1);
 db.function('fox_geometry_fits_v1',{deterministic:true,varargs:true},hospitalityGeometryFitsV1);
}
// Sources are U1's frozen historical SQL, not runtime configuration or owner data.
const trigger=(name:string)=>{
 const sql=migrations.map(m=>m.sql).join('\n').match(new RegExp(`CREATE TRIGGER ${name}\\b[\\s\\S]*?END;`))?.[0];
 if(!sql)throw Error('FOX_DYNAMIC_HISTORICAL_TRIGGER');return sql;
};
const receiptDDL=migrations[3]!.sql.match(/CREATE TABLE receipt_documents \([\s\S]*?\) STRICT;/)![0];
const receiptTriggers=['receipt_document_closed','receipt_document_no_update','receipt_document_no_delete'];
const life="CHECK(lifecycle IN ('ACTIVE','INACTIVE','ARCHIVED'))";
const revision='INTEGER NOT NULL DEFAULT 1 CHECK(revision BETWEEN 1 AND 9007199254740991)';
export const dynamicMigrationSql=`
CREATE TABLE floor_areas (
 id TEXT PRIMARY KEY NOT NULL CHECK(fox_uuid_v1(id)=1 OR id IN ('MAIN','BAR','TERRACE')),
 name TEXT NOT NULL, name_key TEXT GENERATED ALWAYS AS (fox_label_key_v1(name)) STORED NOT NULL,
 lifecycle TEXT NOT NULL DEFAULT 'ACTIVE' ${life}, sort_order INTEGER NOT NULL DEFAULT 0 CHECK(sort_order BETWEEN 0 AND 1000000),
 canvas_width REAL CHECK(canvas_width BETWEEN 1 AND 100000), canvas_height REAL CHECK(canvas_height BETWEEN 1 AND 100000),
 revision ${revision}, CHECK((canvas_width IS NULL)=(canvas_height IS NULL))
) STRICT;
CREATE UNIQUE INDEX floor_area_names ON floor_areas(name_key) WHERE lifecycle!='ARCHIVED';
INSERT INTO floor_areas(id,name,sort_order) SELECT DISTINCT area,area,CASE area WHEN 'MAIN' THEN 0 WHEN 'BAR' THEN 1 ELSE 2 END FROM cafe_tables;
CREATE TABLE cafe_tables_next (
 id TEXT PRIMARY KEY NOT NULL, code TEXT NOT NULL UNIQUE,
 area TEXT NOT NULL REFERENCES floor_areas(id) ON DELETE RESTRICT,
 status TEXT NOT NULL DEFAULT 'FREE' CHECK(status IN ('FREE','ACTIVE','AWAITING_PAYMENT','RESERVED')),
 enabled INTEGER NOT NULL DEFAULT 1 CHECK(enabled IN (0,1)), sort_order INTEGER NOT NULL,
 created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
 display_label TEXT NOT NULL, label_key TEXT GENERATED ALWAYS AS (fox_label_key_v1(display_label)) STORED NOT NULL,
 lifecycle TEXT NOT NULL DEFAULT 'ACTIVE' ${life}, capacity INTEGER CHECK(capacity BETWEEN 0 AND 1000), revision ${revision},
 CHECK(enabled=(lifecycle='ACTIVE')), CHECK(lifecycle='ACTIVE' OR status='FREE')
) STRICT;
INSERT INTO cafe_tables_next(id,code,area,status,enabled,sort_order,created_at,updated_at,display_label,lifecycle)
SELECT id,code,area,status,enabled,sort_order,created_at,updated_at,
 CASE WHEN code='M13' THEN 'J11' WHEN code GLOB 'M*' THEN 'B'||substr(code,2) WHEN code GLOB 'T*' THEN 'J'||substr(code,2) ELSE code END,
 CASE enabled WHEN 1 THEN 'ACTIVE' ELSE 'INACTIVE' END FROM cafe_tables;
DROP TRIGGER reservation_free_table;
DROP TABLE cafe_tables;
ALTER TABLE cafe_tables_next RENAME TO cafe_tables;
${trigger('reservation_free_table')}
CREATE UNIQUE INDEX floor_position_labels ON cafe_tables(label_key) WHERE lifecycle!='ARCHIVED';
CREATE INDEX floor_positions_by_area ON cafe_tables(area,lifecycle,sort_order);
CREATE TRIGGER position_new_identity BEFORE INSERT ON cafe_tables
WHEN fox_uuid_v1(NEW.id)!=1 OR NEW.code!=NEW.id
BEGIN SELECT RAISE(ABORT,'New position requires stable UUID'); END;
CREATE TRIGGER position_identity_immutable BEFORE UPDATE OF id,code ON cafe_tables WHEN NEW.id!=OLD.id OR NEW.code!=OLD.code
BEGIN SELECT RAISE(ABORT,'Position identity immutable'); END;
CREATE TRIGGER position_no_delete BEFORE DELETE ON cafe_tables BEGIN SELECT RAISE(ABORT,'Archive positions instead'); END;
CREATE TRIGGER position_area_active_insert BEFORE INSERT ON cafe_tables
WHEN COALESCE((SELECT lifecycle FROM floor_areas WHERE id=NEW.area),'')!='ACTIVE'
BEGIN SELECT RAISE(ABORT,'Position requires active area'); END;
CREATE TRIGGER position_area_active_update BEFORE UPDATE ON cafe_tables
WHEN NEW.lifecycle='ACTIVE' AND COALESCE((SELECT lifecycle FROM floor_areas WHERE id=NEW.area),'')!='ACTIVE'
BEGIN SELECT RAISE(ABORT,'Position requires active area'); END;
CREATE TRIGGER position_busy BEFORE UPDATE OF area,display_label,lifecycle,capacity ON cafe_tables
WHEN (NEW.area!=OLD.area OR NEW.display_label!=OLD.display_label OR NEW.lifecycle!=OLD.lifecycle OR NEW.capacity IS NOT OLD.capacity)
 AND (EXISTS(SELECT 1 FROM orders WHERE table_id=OLD.id AND status='OPEN') OR EXISTS(SELECT 1 FROM table_reservations WHERE table_id=OLD.id AND status='BOOKED'))
BEGIN SELECT RAISE(ABORT,'Position has open order or reservation'); END;
CREATE TRIGGER position_archived BEFORE UPDATE ON cafe_tables WHEN OLD.lifecycle='ARCHIVED'
BEGIN SELECT RAISE(ABORT,'Archived position immutable'); END;
CREATE TRIGGER area_new_identity BEFORE INSERT ON floor_areas WHEN fox_uuid_v1(NEW.id)!=1
BEGIN SELECT RAISE(ABORT,'New area requires stable UUID'); END;
CREATE TRIGGER area_identity_immutable BEFORE UPDATE OF id ON floor_areas WHEN NEW.id!=OLD.id
BEGIN SELECT RAISE(ABORT,'Area identity immutable'); END;
CREATE TRIGGER area_archived BEFORE UPDATE ON floor_areas WHEN OLD.lifecycle='ARCHIVED'
BEGIN SELECT RAISE(ABORT,'Archived area immutable'); END;
CREATE TRIGGER area_no_delete BEFORE DELETE ON floor_areas BEGIN SELECT RAISE(ABORT,'Archive areas instead'); END;
CREATE TRIGGER area_lifecycle BEFORE UPDATE OF lifecycle ON floor_areas
WHEN OLD.lifecycle='ARCHIVED' OR (NEW.lifecycle!='ACTIVE' AND EXISTS(SELECT 1 FROM cafe_tables WHERE area=OLD.id AND lifecycle!='ARCHIVED'))
BEGIN SELECT RAISE(ABORT,'Area has retained positions or is archived'); END;
CREATE TRIGGER dynamic_order_active BEFORE INSERT ON orders
WHEN NEW.status='OPEN' AND COALESCE((SELECT lifecycle FROM cafe_tables WHERE id=NEW.table_id),'')!='ACTIVE'
BEGIN SELECT RAISE(ABORT,'Order requires active position'); END;
CREATE TRIGGER dynamic_order_rebind BEFORE UPDATE OF table_id,status ON orders
WHEN NEW.status='OPEN' AND COALESCE((SELECT lifecycle FROM cafe_tables WHERE id=NEW.table_id),'')!='ACTIVE'
BEGIN SELECT RAISE(ABORT,'Order requires active position'); END;
CREATE TRIGGER dynamic_reservation_capacity BEFORE INSERT ON table_reservations
WHEN NEW.guests>COALESCE((SELECT capacity FROM cafe_tables WHERE id=NEW.table_id),1000)
BEGIN SELECT RAISE(ABORT,'Reservation exceeds capacity'); END;
ALTER TABLE orders ADD COLUMN position_label_snapshot TEXT CHECK(position_label_snapshot IS NULL OR fox_label_key_v1(position_label_snapshot) IS NOT NULL);
CREATE TRIGGER dynamic_close_snapshot BEFORE UPDATE OF status ON orders
WHEN NEW.status='CLOSED' AND (NEW.position_label_snapshot IS NULL OR NEW.position_label_snapshot!=(SELECT display_label FROM cafe_tables WHERE id=NEW.table_id))
BEGIN SELECT RAISE(ABORT,'Closing requires current label snapshot'); END;
CREATE TRIGGER dynamic_closed_insert BEFORE INSERT ON orders WHEN NEW.status='CLOSED'
BEGIN SELECT RAISE(ABORT,'Sale must complete from open order'); END;
CREATE TABLE floor_positions (
 position_id TEXT PRIMARY KEY NOT NULL REFERENCES cafe_tables(id) ON DELETE RESTRICT,
 x REAL NOT NULL CHECK(x BETWEEN 0 AND 100000), y REAL NOT NULL CHECK(y BETWEEN 0 AND 100000),
 width REAL NOT NULL CHECK(width BETWEEN 1 AND 10000), height REAL NOT NULL CHECK(height BETWEEN 1 AND 10000),
 rotation REAL NOT NULL CHECK(rotation>=0 AND rotation<360), shape TEXT NOT NULL CHECK(shape IN ('ROUND','SQUARE','RECT')),
 sort_order INTEGER NOT NULL DEFAULT 0 CHECK(sort_order BETWEEN 0 AND 1000000), revision ${revision},
 CHECK(shape='RECT' OR width=height)
) STRICT;
CREATE TRIGGER geometry_bounds_insert BEFORE INSERT ON floor_positions
WHEN EXISTS(SELECT 1 FROM cafe_tables p JOIN floor_areas a ON a.id=p.area WHERE p.id=NEW.position_id
 AND (p.lifecycle='ARCHIVED' OR fox_geometry_fits_v1(NEW.x,NEW.y,NEW.width,NEW.height,NEW.rotation,NEW.shape,a.canvas_width,a.canvas_height)=0))
BEGIN SELECT RAISE(ABORT,'Geometry outside canvas or archived'); END;
CREATE TRIGGER geometry_bounds_update BEFORE UPDATE ON floor_positions
WHEN NEW.position_id!=OLD.position_id OR EXISTS(SELECT 1 FROM cafe_tables p JOIN floor_areas a ON a.id=p.area WHERE p.id=NEW.position_id
 AND (p.lifecycle='ARCHIVED' OR fox_geometry_fits_v1(NEW.x,NEW.y,NEW.width,NEW.height,NEW.rotation,NEW.shape,a.canvas_width,a.canvas_height)=0))
BEGIN SELECT RAISE(ABORT,'Geometry identity/bounds'); END;
CREATE TRIGGER area_canvas_resize BEFORE UPDATE OF canvas_width,canvas_height ON floor_areas
WHEN NEW.canvas_width IS NOT NULL AND EXISTS(SELECT 1 FROM floor_positions g JOIN cafe_tables p ON p.id=g.position_id WHERE p.area=OLD.id
 AND fox_geometry_fits_v1(g.x,g.y,g.width,g.height,g.rotation,g.shape,NEW.canvas_width,NEW.canvas_height)=0)
BEGIN SELECT RAISE(ABORT,'Canvas would exclude positions'); END;
CREATE TRIGGER position_move_bounds BEFORE UPDATE OF area ON cafe_tables
WHEN EXISTS(SELECT 1 FROM floor_positions g JOIN floor_areas a ON a.id=NEW.area WHERE g.position_id=OLD.id AND a.canvas_width IS NOT NULL
 AND fox_geometry_fits_v1(g.x,g.y,g.width,g.height,g.rotation,g.shape,a.canvas_width,a.canvas_height)=0)
BEGIN SELECT RAISE(ABORT,'Position outside destination canvas'); END;
${receiptDDL.replace('receipt_documents (','receipt_documents_next (').replace('CHECK(schema_version=1)','CHECK(schema_version IN (1,2))')}
INSERT INTO receipt_documents_next SELECT * FROM receipt_documents;
${receiptTriggers.map(name=>`DROP TRIGGER ${name};`).join('\n')}
DROP TABLE receipt_documents;
ALTER TABLE receipt_documents_next RENAME TO receipt_documents;
${receiptTriggers.map(trigger).join('\n')}
`;
