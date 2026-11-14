// Experimental new synthetic profiles only. Frozen contracts 1–8 are unchanged.
export const staffAttributionSql=`
CREATE TABLE operation_attributions (
 id TEXT PRIMARY KEY NOT NULL CHECK(fox_uuid_v1(id)=1),
 actor_id TEXT NOT NULL CHECK(fox_uuid_v1(actor_id)=1),
 actor_name TEXT NOT NULL CHECK(length(actor_name) BETWEEN 1 AND 80),
 actor_revision INTEGER NOT NULL CHECK(actor_revision>0),
 credential_version INTEGER NOT NULL CHECK(credential_version>0),
 location_id TEXT NOT NULL CHECK(fox_uuid_v1(location_id)=1),
 action TEXT NOT NULL CHECK(length(action) BETWEEN 1 AND 100),
 resource_id TEXT, created_at TEXT NOT NULL
) STRICT;
CREATE INDEX operation_actor_history ON operation_attributions(actor_id,created_at);
CREATE TRIGGER operation_actor_no_update BEFORE UPDATE ON operation_attributions
 BEGIN SELECT RAISE(ABORT,'Immutable operation attribution'); END;
CREATE TRIGGER operation_actor_no_delete BEFORE DELETE ON operation_attributions
 BEGIN SELECT RAISE(ABORT,'Immutable operation attribution'); END;
`;
