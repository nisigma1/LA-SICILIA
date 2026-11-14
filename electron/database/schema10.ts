// QA-only explicit upgrade; no legacy migration registry change.
export const governanceMigrationSql=`-- Explicit isolated QA9-to-10 staged upgrade only; no startup registration.
-- Executed with the version10 registration inside one operational transaction.
CREATE TABLE security_operation_audit (
 id TEXT PRIMARY KEY NOT NULL CHECK(fox_uuid_v1(id)=1),
 attribution_id TEXT NOT NULL UNIQUE REFERENCES operation_attributions(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
 correlation_id TEXT NOT NULL CHECK(fox_uuid_v1(correlation_id)=1),
 session_generation INTEGER NOT NULL CHECK(session_generation>0),
 resource_kind TEXT NOT NULL CHECK(resource_kind IN ('ORDER','PRODUCT','STOCK','EXPENSE','CASH','RESERVATION','FLOOR','BUSINESS')),
 outcome TEXT NOT NULL CHECK(outcome='SUCCEEDED'),
 before_values TEXT NOT NULL CHECK(json_valid(before_values) AND json_type(before_values)='object'),
 after_values TEXT NOT NULL CHECK(json_valid(after_values) AND json_type(after_values)='object')
) STRICT;
CREATE INDEX security_operation_correlation ON security_operation_audit(correlation_id);
CREATE TRIGGER security_operation_audit_no_update BEFORE UPDATE ON security_operation_audit
 BEGIN SELECT RAISE(ABORT,'Immutable operation audit'); END;
CREATE TRIGGER security_operation_audit_no_delete BEFORE DELETE ON security_operation_audit
 BEGIN SELECT RAISE(ABORT,'Immutable operation audit'); END;
-- Actor/location/action/resource/time are obtained through attribution_id,
-- never from renderer audit fields. Existing attribution guards remain intact.
-- Per-action before/after field allowlists must be enforced by main BEFORE
-- serialization; JSON validity is not secret redaction or authorization.
-- All admitted synchronous mutations must append attribution + audit in the
-- SAME operational transaction. Failure rolls back the original service effect.
-- Registration occurs in the same transaction before full-contract validation:
-- INSERT INTO schema_migrations(version,applied_at) VALUES (10, :main_timestamp);
-- Manifest READY only after successful commit and bound-profile validation.
`;
