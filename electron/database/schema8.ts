// Owner-approved new profile contract. Historical SQL 1–7 stays unchanged.
export const restorationMigrationSql=`
DROP TRIGGER position_archived;
CREATE TRIGGER position_archived BEFORE UPDATE ON cafe_tables
WHEN OLD.lifecycle='ARCHIVED' AND COALESCE((
 NEW.lifecycle IS 'ACTIVE' AND NEW.enabled IS 1 AND NEW.status IS 'FREE'
 AND NEW.revision IS OLD.revision+1
 AND NEW.id IS OLD.id AND NEW.code IS OLD.code AND NEW.area IS OLD.area
 AND NEW.sort_order IS OLD.sort_order AND NEW.capacity IS OLD.capacity
 AND NEW.created_at IS OLD.created_at AND NEW.updated_at IS OLD.updated_at
 AND NEW.display_label IS OLD.display_label
 AND fox_label_key_v1(NEW.display_label) IS OLD.label_key
 AND EXISTS(SELECT 1 FROM floor_areas WHERE id=NEW.area AND lifecycle='ACTIVE')
 AND NOT EXISTS(SELECT 1 FROM orders WHERE table_id=OLD.id AND status='OPEN')
 AND NOT EXISTS(SELECT 1 FROM table_reservations WHERE table_id=OLD.id AND status='BOOKED')
),0)<>1
BEGIN SELECT RAISE(ABORT,'Archived position requires validated restoration'); END;
`;
