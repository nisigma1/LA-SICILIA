// Frozen independent security-store1; version2 is an explicit QA upgrade only.
export const legacyStaffDdl=`
CREATE TABLE binding(identity TEXT NOT NULL,version INTEGER NOT NULL CHECK(version=1)) STRICT;
CREATE TABLE staff(id TEXT PRIMARY KEY NOT NULL,name TEXT NOT NULL,role TEXT NOT NULL,
 active INTEGER NOT NULL CHECK(active IN (0,1)),permissions TEXT NOT NULL,credential TEXT NOT NULL,
 revision INTEGER NOT NULL CHECK(revision>0),credential_version INTEGER NOT NULL CHECK(credential_version>0),
 created_at INTEGER NOT NULL,updated_at INTEGER NOT NULL) STRICT;
CREATE TABLE attempts(id TEXT PRIMARY KEY NOT NULL,failures INTEGER NOT NULL CHECK(failures>=0),
 next_at INTEGER NOT NULL,last_at INTEGER NOT NULL) STRICT;
CREATE TABLE events(id TEXT PRIMARY KEY NOT NULL,staff_id TEXT,action TEXT NOT NULL,at INTEGER NOT NULL) STRICT;
CREATE TRIGGER staff_no_delete BEFORE DELETE ON staff BEGIN SELECT RAISE(ABORT,'Deactivate staff'); END;
CREATE TRIGGER staff_identity BEFORE UPDATE OF id,created_at ON staff
 WHEN NEW.id IS NOT OLD.id OR NEW.created_at IS NOT OLD.created_at BEGIN SELECT RAISE(ABORT,'Immutable staff'); END;
CREATE TRIGGER events_no_delete BEFORE DELETE ON events BEGIN SELECT RAISE(ABORT,'Immutable security event'); END;
CREATE TRIGGER events_no_update BEFORE UPDATE ON events BEGIN SELECT RAISE(ABORT,'Immutable security event'); END;
`;
export const governanceStaffDdl=`-- Independent QA registry2. Created only by an explicitly admitted staged upgrade.
-- Staff, credentials, requests and administration audit commit in this one file.
-- Full schema; existing registry1 is retained unchanged outside the new generation.
CREATE TABLE binding(identity TEXT NOT NULL,version INTEGER NOT NULL CHECK(version=2)) STRICT;
CREATE TABLE staff(id TEXT PRIMARY KEY NOT NULL,name TEXT NOT NULL,role TEXT NOT NULL,
 active INTEGER NOT NULL CHECK(active IN (0,1)),permissions TEXT NOT NULL,credential TEXT NOT NULL,
 revision INTEGER NOT NULL CHECK(revision>0),credential_version INTEGER NOT NULL CHECK(credential_version>0),
 created_at INTEGER NOT NULL,updated_at INTEGER NOT NULL) STRICT;
CREATE TABLE attempts(id TEXT PRIMARY KEY NOT NULL,failures INTEGER NOT NULL CHECK(failures>=0),
 next_at INTEGER NOT NULL,last_at INTEGER NOT NULL) STRICT;
CREATE TABLE events(id TEXT PRIMARY KEY NOT NULL,staff_id TEXT,action TEXT NOT NULL,at INTEGER NOT NULL) STRICT;
CREATE TRIGGER staff_no_delete BEFORE DELETE ON staff BEGIN SELECT RAISE(ABORT,'Deactivate staff'); END;
CREATE TRIGGER staff_identity BEFORE UPDATE OF id,created_at ON staff
 WHEN NEW.id IS NOT OLD.id OR NEW.created_at IS NOT OLD.created_at BEGIN SELECT RAISE(ABORT,'Immutable staff'); END;
CREATE TRIGGER events_no_delete BEFORE DELETE ON events BEGIN SELECT RAISE(ABORT,'Immutable security event'); END;
CREATE TRIGGER events_no_update BEFORE UPDATE ON events BEGIN SELECT RAISE(ABORT,'Immutable security event'); END;
CREATE TABLE staff_admin_requests (
 request_id TEXT PRIMARY KEY NOT NULL CHECK(length(request_id)=36),
 actor_id TEXT NOT NULL REFERENCES staff(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
 actor_revision INTEGER NOT NULL CHECK(actor_revision>0),
 credential_version INTEGER NOT NULL CHECK(credential_version>0),
 session_generation INTEGER NOT NULL CHECK(session_generation>0),
 location_id TEXT NOT NULL CHECK(length(location_id)=36),
 action TEXT NOT NULL CHECK(action IN ('CREATE','STATUS','POLICY','CREDENTIAL_ROTATE','RECOVER')),
 target_id TEXT NOT NULL REFERENCES staff(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
 expected_revision INTEGER NOT NULL CHECK(expected_revision>=0),
 result_revision INTEGER NOT NULL CHECK(result_revision>0),
 safe_request TEXT NOT NULL CHECK(json_valid(safe_request) AND json_type(safe_request)='object'),
 committed_at INTEGER NOT NULL CHECK(committed_at>=0),
 CHECK((action='CREATE' AND expected_revision=0 AND result_revision=1)
  OR (action<>'CREATE' AND expected_revision>0 AND result_revision=expected_revision+1))
) STRICT;
CREATE TABLE staff_admin_audit (
 id TEXT PRIMARY KEY NOT NULL CHECK(length(id)=36),
 correlation_id TEXT NOT NULL CHECK(length(correlation_id)=36),
 committed_request_id TEXT REFERENCES staff_admin_requests(request_id) ON DELETE RESTRICT ON UPDATE RESTRICT,
 actor_id TEXT REFERENCES staff(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
 actor_name TEXT,
 actor_revision INTEGER,
 credential_version INTEGER,
 session_generation INTEGER,
 location_id TEXT NOT NULL CHECK(length(location_id)=36),
 target_id TEXT,
 action TEXT NOT NULL CHECK(action IN ('CREATE','STATUS','POLICY','CREDENTIAL_ROTATE','RECOVER')),
 outcome TEXT NOT NULL CHECK(outcome IN ('SUCCEEDED','DENIED','FAILED')),
 reason TEXT NOT NULL CHECK(reason IN ('COMMITTED','AUTHORIZATION','INPUT','CONFLICT','LAST_ADMIN','STORAGE')),
 before_values TEXT NOT NULL CHECK(json_valid(before_values) AND json_type(before_values)='object'),
 after_values TEXT NOT NULL CHECK(json_valid(after_values) AND json_type(after_values)='object'),
 at INTEGER NOT NULL CHECK(at>=0),
 CHECK(COALESCE((actor_id IS NULL AND actor_name IS NULL AND actor_revision IS NULL
   AND credential_version IS NULL AND session_generation IS NULL AND outcome='DENIED')
  OR (actor_id IS NOT NULL AND length(actor_name) BETWEEN 1 AND 80
   AND actor_revision>0 AND credential_version>0 AND session_generation>0),0)=1),
 CHECK((outcome='SUCCEEDED' AND committed_request_id IS NOT NULL AND reason='COMMITTED')
  OR (outcome<>'SUCCEEDED' AND committed_request_id IS NULL AND reason<>'COMMITTED'))
) STRICT;
CREATE UNIQUE INDEX staff_admin_success_once ON staff_admin_audit(committed_request_id)
 WHERE outcome='SUCCEEDED';
CREATE INDEX staff_admin_actor_history ON staff_admin_audit(actor_id,at);
CREATE TRIGGER staff_admin_success_binding BEFORE INSERT ON staff_admin_audit
 WHEN NEW.outcome='SUCCEEDED' AND NOT EXISTS (
  SELECT 1 FROM staff_admin_requests r WHERE r.request_id=NEW.committed_request_id
   AND r.request_id=NEW.correlation_id AND r.actor_id=NEW.actor_id
   AND r.actor_revision=NEW.actor_revision AND r.credential_version=NEW.credential_version
   AND r.session_generation=NEW.session_generation AND r.location_id=NEW.location_id
   AND r.target_id=NEW.target_id AND r.action=NEW.action
 ) BEGIN SELECT RAISE(ABORT,'Mismatched administration audit'); END;
CREATE TABLE security_external_audit (
 id TEXT PRIMARY KEY NOT NULL CHECK(length(id)=36),
 correlation_id TEXT NOT NULL CHECK(length(correlation_id)=36),
 actor_id TEXT NOT NULL REFERENCES staff(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
 actor_name TEXT NOT NULL CHECK(length(actor_name) BETWEEN 1 AND 80),
 actor_revision INTEGER NOT NULL CHECK(actor_revision>0),
 credential_version INTEGER NOT NULL CHECK(credential_version>0),
 session_generation INTEGER NOT NULL CHECK(session_generation>0),
 location_id TEXT NOT NULL CHECK(length(location_id)=36),
 action TEXT NOT NULL CHECK(action IN ('BACKUP','RESTORE','PRINTER_SETTINGS','PRINT_TEST','PRINT_COPY','PRINT_RETRY','DIAGNOSTICS_EXPORT')),
 phase TEXT NOT NULL CHECK(phase IN ('REQUEST','RESULT','RECOVERY')),
 outcome TEXT NOT NULL CHECK(outcome IN ('REQUESTED','CONFIRMED','FAILED','CANCELLED','UNKNOWN')),
 at INTEGER NOT NULL CHECK(at>=0),
 UNIQUE(correlation_id,phase),
 CHECK((phase='REQUEST' AND outcome='REQUESTED')
  OR (phase='RESULT' AND outcome IN ('CONFIRMED','FAILED','CANCELLED','UNKNOWN'))
  OR (phase='RECOVERY' AND outcome='UNKNOWN'))
) STRICT;
CREATE INDEX security_external_actor_history ON security_external_audit(actor_id,at);
CREATE TRIGGER staff_admin_requests_no_update BEFORE UPDATE ON staff_admin_requests
 BEGIN SELECT RAISE(ABORT,'Immutable administration request'); END;
CREATE TRIGGER staff_admin_requests_no_delete BEFORE DELETE ON staff_admin_requests
 BEGIN SELECT RAISE(ABORT,'Immutable administration request'); END;
CREATE TRIGGER staff_admin_audit_no_update BEFORE UPDATE ON staff_admin_audit
 BEGIN SELECT RAISE(ABORT,'Immutable administration audit'); END;
CREATE TRIGGER staff_admin_audit_no_delete BEFORE DELETE ON staff_admin_audit
 BEGIN SELECT RAISE(ABORT,'Immutable administration audit'); END;
CREATE TRIGGER security_external_audit_no_update BEFORE UPDATE ON security_external_audit
 BEGIN SELECT RAISE(ABORT,'Immutable external audit'); END;
CREATE TRIGGER security_external_audit_no_delete BEFORE DELETE ON security_external_audit
 BEGIN SELECT RAISE(ABORT,'Immutable external audit'); END;
-- All staff mutation + successful request + successful audit writes belong to
-- ONE IMMEDIATE security-DB transaction. NO ATTACH/WAL cross-file atomicity claim.
-- Missing success audit must roll back the staff change. Failures/denials never
-- report success if logging fails. External requests must durably log REQUESTED
-- before effects; no terminal event after crash means UNKNOWN, never replay.
-- SQL length checks above are structural only: UUID, bound location, correlation,
-- actor authorization, outcome transitions and secret-free JSON field allowlists
-- require exact application validation, fail-closed guards and negative tests.
-- Never include PIN, PIN digest, verifier, salt, token, key, or arbitrary payload
-- in safe_request/before_values/after_values. These are main-created projections.

-- Correlated external outcomes: unknown recovery cannot fabricate a result.
CREATE TRIGGER security_external_outcome_binding BEFORE INSERT ON security_external_audit
 WHEN NEW.phase<>'REQUEST' AND NOT EXISTS (
  SELECT 1 FROM security_external_audit r WHERE r.correlation_id=NEW.correlation_id
   AND r.phase='REQUEST' AND r.actor_id=NEW.actor_id AND r.actor_name=NEW.actor_name
   AND r.actor_revision=NEW.actor_revision AND r.credential_version=NEW.credential_version
   AND r.session_generation=NEW.session_generation AND r.location_id=NEW.location_id
   AND r.action=NEW.action
 ) BEGIN SELECT RAISE(ABORT,'Unmatched external audit'); END;
CREATE TRIGGER security_external_terminal_recovery BEFORE INSERT ON security_external_audit
 WHEN NEW.phase='RECOVERY' AND EXISTS (SELECT 1 FROM security_external_audit r
  WHERE r.correlation_id=NEW.correlation_id AND r.phase='RESULT')
 BEGIN SELECT RAISE(ABORT,'Terminal external audit'); END;
`;
