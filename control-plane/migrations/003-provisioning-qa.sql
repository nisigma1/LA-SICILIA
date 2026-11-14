-- Owner-approved explicit disposable QA PostgreSQL2-to-3 only.
-- Caller must verify exact001/002 digests and ISOLATED_QA, acquire the existing
-- advisory transaction lock, and register003 with this DDL in ONE transaction.
ALTER TABLE fox_control.schema_migrations DROP CONSTRAINT schema_migrations_version_check;
ALTER TABLE fox_control.schema_migrations ADD CONSTRAINT schema_migrations_version_check CHECK(version IN(1,2,3));
ALTER TABLE fox_control.audit_events DROP CONSTRAINT audit_events_action_check;
ALTER TABLE fox_control.audit_events ADD CONSTRAINT audit_events_action_check CHECK(action IN(
 'claim.submitted','claim.approved','claim.rejected','tenant.authority','membership.created','membership.delegated','membership.revoked','membership.policy','location.created','location.updated','request.denied',
 'device.challenge','device.enrolled','device.revoked','license.queued','license.signed',
 'provisioning.reserved','provisioning.grant_signed','provisioning.prepared','provisioning.confirmed','provisioning.rejected'));
CREATE TABLE fox_control.provisioning_operations (
 id uuid PRIMARY KEY, tenant_id uuid NOT NULL, location_id uuid NOT NULL, enrollment_id uuid NOT NULL,
 generation integer NOT NULL CHECK(generation>0), actor_id uuid NOT NULL REFERENCES fox_control.accounts(id),
 membership_revision integer NOT NULL CHECK(membership_revision>0), enrollment_revision integer NOT NULL CHECK(enrollment_revision>0),
 entitlement_id uuid NOT NULL REFERENCES fox_control.entitlement_decisions(id), entitlement_revision integer NOT NULL CHECK(entitlement_revision>0),
 profile_id uuid NOT NULL UNIQUE, registry_id uuid NOT NULL UNIQUE, initial_owner_id uuid NOT NULL UNIQUE,
 nonce_hash text NOT NULL UNIQUE CHECK(nonce_hash ~ '^[a-f0-9]{64}$'),
 state text NOT NULL CHECK(state IN('RESERVED','GRANT_ISSUED','LOCAL_PREPARED','ACTIVE','REVOKED')),
 revision integer NOT NULL CHECK(revision>0), expires_at bigint NOT NULL CHECK(expires_at>0 AND expires_at<=9007199254740991),
 prepared_commitment text CHECK(prepared_commitment IS NULL OR prepared_commitment ~ '^[a-f0-9]{64}$'),
 created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
 FOREIGN KEY(tenant_id,location_id,enrollment_id) REFERENCES fox_control.device_enrollments(tenant_id,location_id,id),
 UNIQUE(tenant_id,location_id,generation), UNIQUE(tenant_id,location_id,id),
 CHECK(COALESCE((state IN('RESERVED','GRANT_ISSUED') AND prepared_commitment IS NULL) OR (state IN('LOCAL_PREPARED','ACTIVE') AND prepared_commitment IS NOT NULL) OR state='REVOKED',false))
);
CREATE TABLE fox_control.provisioning_decisions (
 id uuid PRIMARY KEY, tenant_id uuid NOT NULL, location_id uuid NOT NULL, operation_id uuid NOT NULL,
 kind text NOT NULL CHECK(kind IN('INITIAL_GRANT','ACTIVATION_RECEIPT')),
 claims jsonb NOT NULL CHECK(COALESCE(jsonb_typeof(claims)='object' AND claims->>'environment'='ISOLATED_QA',false)),
 claims_digest text NOT NULL CHECK(claims_digest ~ '^[a-f0-9]{64}$'),
 signing_state text NOT NULL CHECK(signing_state IN('PENDING','SIGNED')), document text, document_digest text, signed_at timestamptz,
 FOREIGN KEY(tenant_id,location_id,operation_id) REFERENCES fox_control.provisioning_operations(tenant_id,location_id,id), UNIQUE(operation_id,kind),
 CHECK(COALESCE((signing_state='PENDING' AND document IS NULL AND document_digest IS NULL AND signed_at IS NULL) OR (signing_state='SIGNED' AND document IS NOT NULL AND length(document)<=32768 AND document_digest ~ '^[a-f0-9]{64}$' AND signed_at IS NOT NULL),false))
);
CREATE FUNCTION fox_control.protect_provisioning_operation() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE allowed boolean;
BEGIN
 allowed := (to_jsonb(NEW)-ARRAY['state','revision','prepared_commitment','updated_at']) IS NOT DISTINCT FROM (to_jsonb(OLD)-ARRAY['state','revision','prepared_commitment','updated_at'])
 AND NEW.revision=OLD.revision+1 AND (OLD.prepared_commitment IS NULL OR NEW.prepared_commitment IS NOT DISTINCT FROM OLD.prepared_commitment)
 AND ((OLD.state='RESERVED' AND NEW.state='GRANT_ISSUED' AND EXISTS(SELECT 1 FROM fox_control.provisioning_decisions d WHERE d.operation_id=OLD.id AND d.kind='INITIAL_GRANT' AND d.signing_state='SIGNED'))
 OR (OLD.state='GRANT_ISSUED' AND NEW.state='LOCAL_PREPARED' AND NEW.prepared_commitment IS NOT NULL)
 OR (OLD.state='LOCAL_PREPARED' AND NEW.state='ACTIVE' AND EXISTS(SELECT 1 FROM fox_control.provisioning_decisions d WHERE d.operation_id=OLD.id AND d.kind='ACTIVATION_RECEIPT' AND d.signing_state='SIGNED'))
 OR (OLD.state IN('RESERVED','GRANT_ISSUED','LOCAL_PREPARED','ACTIVE') AND NEW.state='REVOKED'));
 IF COALESCE(allowed,false)<>true THEN RAISE EXCEPTION 'FOX_CP_PROVISIONING_TRANSITION'; END IF; RETURN NEW;
END $$;
CREATE TRIGGER stable_provisioning BEFORE UPDATE ON fox_control.provisioning_operations FOR EACH ROW EXECUTE FUNCTION fox_control.protect_provisioning_operation();
CREATE TRIGGER stable_provisioning_decision BEFORE UPDATE ON fox_control.provisioning_decisions FOR EACH ROW EXECUTE FUNCTION fox_control.protect_entitlement_decision();
CREATE TRIGGER provisioning_no_delete BEFORE DELETE ON fox_control.provisioning_operations FOR EACH ROW EXECUTE FUNCTION fox_control.reject_history_change();
CREATE TRIGGER provisioning_decision_no_delete BEFORE DELETE ON fox_control.provisioning_decisions FOR EACH ROW EXECUTE FUNCTION fox_control.reject_history_change();
ALTER TABLE fox_control.provisioning_operations ENABLE ROW LEVEL SECURITY;
ALTER TABLE fox_control.provisioning_operations FORCE ROW LEVEL SECURITY;
ALTER TABLE fox_control.provisioning_decisions ENABLE ROW LEVEL SECURITY;
ALTER TABLE fox_control.provisioning_decisions FORCE ROW LEVEL SECURITY;
CREATE POLICY provisioning_bound ON fox_control.provisioning_operations USING(fox_control.device_scope(tenant_id)) WITH CHECK(fox_control.device_scope(tenant_id));
CREATE POLICY provisioning_decision_bound ON fox_control.provisioning_decisions USING(fox_control.device_scope(tenant_id)) WITH CHECK(fox_control.device_scope(tenant_id));
GRANT SELECT,INSERT ON fox_control.provisioning_operations,fox_control.provisioning_decisions TO fox_cp_api;
GRANT UPDATE(state,revision,prepared_commitment,updated_at) ON fox_control.provisioning_operations TO fox_cp_api;
GRANT UPDATE(signing_state,document,document_digest,signed_at) ON fox_control.provisioning_decisions TO fox_cp_api;
REVOKE ALL ON FUNCTION fox_control.protect_provisioning_operation() FROM PUBLIC;
-- No DELETE/TRUNCATE/DDL grant. Server service must enforce current actor,
-- same enrollment/entitlement scope, actual signatures/PoP, expiry, audit and
-- idempotency in each transaction. RLS alone is not all eligibility checks.
