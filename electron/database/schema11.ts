// Explicit isolated QA10→11 only. No historical migration or startup registration.
// FK enforcement remains ON; the parent-table replacement is deferred until commit.
export const categoryMigrationSql=`
CREATE TEMP TABLE fox_catalog_11_rows AS SELECT id,name,sort_order FROM categories;
DROP TABLE categories;
CREATE TABLE categories (
 id TEXT PRIMARY KEY NOT NULL CHECK(id IN ('KAFE','CAJ','PIJE','UJE','ALKOOL') OR fox_uuid_v1(id)=1),
 name TEXT NOT NULL UNIQUE CHECK(length(trim(name))>0), sort_order INTEGER NOT NULL,
 name_key TEXT GENERATED ALWAYS AS (fox_category_key_v1(name)) STORED NOT NULL UNIQUE,
 active INTEGER NOT NULL DEFAULT 1 CHECK(active IN (0,1)),
 revision INTEGER NOT NULL DEFAULT 1 CHECK(revision BETWEEN 1 AND 9007199254740991)
) STRICT;
INSERT INTO categories(id,name,sort_order) SELECT id,name,sort_order FROM temp.fox_catalog_11_rows;
DROP TABLE temp.fox_catalog_11_rows;
CREATE TRIGGER category_no_delete BEFORE DELETE ON categories
 BEGIN SELECT RAISE(ABORT,'Deactivate category'); END;
CREATE TRIGGER category_no_replace BEFORE INSERT ON categories
 WHEN EXISTS(SELECT 1 FROM categories WHERE id=NEW.id OR name_key=NEW.name_key)
 BEGIN SELECT RAISE(ABORT,'Duplicate category'); END;
CREATE TRIGGER category_update_contract BEFORE UPDATE ON categories
 WHEN COALESCE(NEW.id IS OLD.id AND NEW.sort_order IS OLD.sort_order AND NEW.revision=OLD.revision+1
  AND NOT EXISTS(SELECT 1 FROM categories c WHERE c.id<>OLD.id AND c.name_key=NEW.name_key),0)<>1
 BEGIN SELECT RAISE(ABORT,'Invalid category transition'); END;
CREATE TRIGGER product_active_category_insert BEFORE INSERT ON products
 WHEN NOT EXISTS(SELECT 1 FROM categories WHERE id=NEW.category_id AND active=1)
 BEGIN SELECT RAISE(ABORT,'Active category required'); END;
CREATE TRIGGER product_active_category_update BEFORE UPDATE OF category_id ON products
 WHEN NEW.category_id IS NOT OLD.category_id AND NOT EXISTS(SELECT 1 FROM categories WHERE id=NEW.category_id AND active=1)
 BEGIN SELECT RAISE(ABORT,'Active category required'); END;
`;
