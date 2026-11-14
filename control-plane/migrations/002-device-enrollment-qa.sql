-- Explicit isolated-QA PostgreSQL upgrade only. Migration001 remains immutable.
ALTER TABLE fox_control.schema_migrations DROP CONSTRAINT schema_migrations_version_check;
ALTER TABLE fox_control.schema_migrations ADD CONSTRAINT schema_migrations_version_check CHECK(version IN(1,2));
ALTER TABLE fox_control.audit_events DROP CONSTRAINT audit_events_action_check;
ALTER TABLE fox_control.audit_events ADD CONSTRAINT audit_events_action_check CHECK(action IN(
 'claim.submitted','claim.approved','claim.rejected','tenant.authority','membership.created','membership.delegated','membership.revoked','membership.policy','location.created','location.updated','request.denied',
 'device.challenge','device.enrolled','device.revoked','license.queued','license.signed'
));
CREATE TABLE fox_control.device_enrollments(
 id uuid PRIMARY KEY,tenant_id uuid NOT NULL,location_id uuid NOT NULL,device_id uuid NOT NULL UNIQUE,
 public_key jsonb NOT NULL CHECK(COALESCE(jsonb_typeof(public_key)='object' AND public_key ?& ARRAY['kty','crv','x','y'] AND public_key-ARRAY['kty','crv','x','y']='{}'::jsonb AND public_key->>'kty'='EC' AND public_key->>'crv'='P-256' AND public_key->>'x' ~ '^[A-Za-z0-9_-]{43}$' AND public_key->>'y' ~ '^[A-Za-z0-9_-]{43}$',false)),
 key_thumbprint text NOT NULL UNIQUE CHECK(key_thumbprint ~ '^[a-f0-9]{64}$'),
 protection text NOT NULL CHECK(protection IN('QA_CNG_SOFTWARE','QA_CNG_TPM_UNATTESTED')),hardware_attested boolean NOT NULL DEFAULT false CHECK(hardware_attested=false),
 generation integer NOT NULL CHECK(generation>0),revision integer NOT NULL DEFAULT 1 CHECK(revision>0),entitlement_revision integer NOT NULL DEFAULT 1 CHECK(entitlement_revision>0),
 state text NOT NULL DEFAULT 'ACTIVE' CHECK(state IN('ACTIVE','REVOKED')),revocation_reason text CHECK(revocation_reason IS NULL OR revocation_reason='QA_SECURITY_TEST'),
 created_by uuid NOT NULL REFERENCES fox_control.accounts(id),created_at timestamptz NOT NULL DEFAULT now(),updated_at timestamptz NOT NULL DEFAULT now(),
 FOREIGN KEY(tenant_id,location_id) REFERENCES fox_control.locations(tenant_id,id),UNIQUE(tenant_id,location_id,id),UNIQUE(tenant_id,location_id,generation),
 CHECK((state='ACTIVE' AND revocation_reason IS NULL) OR (state='REVOKED' AND revocation_reason IS NOT NULL))
);
CREATE UNIQUE INDEX one_active_device_per_location ON fox_control.device_enrollments(tenant_id,location_id) WHERE state='ACTIVE';
CREATE TABLE fox_control.device_challenges(
 id uuid PRIMARY KEY,tenant_id uuid NOT NULL,location_id uuid NOT NULL,actor_id uuid NOT NULL REFERENCES fox_control.accounts(id),member_revision integer NOT NULL CHECK(member_revision>0),
 device_id uuid NOT NULL,public_key jsonb NOT NULL CHECK(COALESCE(jsonb_typeof(public_key)='object' AND public_key ?& ARRAY['kty','crv','x','y'] AND public_key-ARRAY['kty','crv','x','y']='{}'::jsonb AND public_key->>'kty'='EC' AND public_key->>'crv'='P-256' AND public_key->>'x' ~ '^[A-Za-z0-9_-]{43}$' AND public_key->>'y' ~ '^[A-Za-z0-9_-]{43}$',false)),key_thumbprint text NOT NULL CHECK(key_thumbprint ~ '^[a-f0-9]{64}$'),
 protection text NOT NULL CHECK(protection IN('QA_CNG_SOFTWARE','QA_CNG_TPM_UNATTESTED')),purpose text NOT NULL CHECK(purpose IN('ENROLL','RENEW')),operation_id uuid NOT NULL,
 expected_generation integer NOT NULL CHECK(expected_generation>=0),nonce_hash text NOT NULL CHECK(nonce_hash ~ '^[a-f0-9]{64}$'),
 expires_at bigint NOT NULL CHECK(expires_at>0 AND expires_at<=9007199254740991),consumed boolean NOT NULL DEFAULT false,created_at timestamptz NOT NULL DEFAULT now(),
 FOREIGN KEY(tenant_id,location_id) REFERENCES fox_control.locations(tenant_id,id),UNIQUE(actor_id,operation_id)
);
CREATE INDEX active_device_challenges ON fox_control.device_challenges(actor_id,location_id,expires_at) WHERE consumed=false;
CREATE TABLE fox_control.entitlement_decisions(
 id uuid PRIMARY KEY,tenant_id uuid NOT NULL,location_id uuid NOT NULL,enrollment_id uuid NOT NULL,actor_id uuid NOT NULL REFERENCES fox_control.accounts(id),request_id uuid NOT NULL,
 revision integer NOT NULL CHECK(revision>0),claims jsonb NOT NULL CHECK(COALESCE(jsonb_typeof(claims)='object' AND claims->>'environment'='ISOLATED_QA',false)),
 claims_digest text NOT NULL CHECK(claims_digest ~ '^[a-f0-9]{64}$'),signing_state text NOT NULL DEFAULT 'PENDING' CHECK(signing_state IN('PENDING','SIGNED')),
 document text,document_digest text,created_at timestamptz NOT NULL DEFAULT now(),signed_at timestamptz,
 FOREIGN KEY(tenant_id,location_id,enrollment_id) REFERENCES fox_control.device_enrollments(tenant_id,location_id,id),UNIQUE(enrollment_id,revision),
 CHECK((signing_state='PENDING' AND document IS NULL AND document_digest IS NULL AND signed_at IS NULL) OR
       (signing_state='SIGNED' AND document IS NOT NULL AND length(document)<=24000 AND document_digest IS NOT NULL AND document_digest ~ '^[a-f0-9]{64}$' AND signed_at IS NOT NULL))
);
CREATE FUNCTION fox_control.protect_device_enrollment() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF (to_jsonb(NEW)-ARRAY['state','revision','entitlement_revision','revocation_reason','updated_at']) IS DISTINCT FROM
    (to_jsonb(OLD)-ARRAY['state','revision','entitlement_revision','revocation_reason','updated_at']) OR
    OLD.state='REVOKED' OR NEW.revision<>OLD.revision+1 OR NEW.entitlement_revision<>OLD.entitlement_revision+1 THEN RAISE EXCEPTION 'FOX_CP_DEVICE_IMMUTABLE'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER stable_device BEFORE UPDATE ON fox_control.device_enrollments FOR EACH ROW EXECUTE FUNCTION fox_control.protect_device_enrollment();
CREATE FUNCTION fox_control.protect_device_challenge() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF (to_jsonb(NEW)-'consumed') IS DISTINCT FROM (to_jsonb(OLD)-'consumed') OR OLD.consumed OR NOT NEW.consumed THEN RAISE EXCEPTION 'FOX_CP_CHALLENGE_IMMUTABLE'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER stable_challenge BEFORE UPDATE ON fox_control.device_challenges FOR EACH ROW EXECUTE FUNCTION fox_control.protect_device_challenge();
CREATE FUNCTION fox_control.protect_entitlement_decision() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF (to_jsonb(NEW)-ARRAY['signing_state','document','document_digest','signed_at']) IS DISTINCT FROM
    (to_jsonb(OLD)-ARRAY['signing_state','document','document_digest','signed_at']) OR OLD.signing_state<>'PENDING' OR NEW.signing_state<>'SIGNED' THEN RAISE EXCEPTION 'FOX_CP_DECISION_IMMUTABLE'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER stable_entitlement BEFORE UPDATE ON fox_control.entitlement_decisions FOR EACH ROW EXECUTE FUNCTION fox_control.protect_entitlement_decision();
CREATE TRIGGER no_device_delete BEFORE DELETE ON fox_control.device_enrollments FOR EACH ROW EXECUTE FUNCTION fox_control.reject_history_change();
CREATE TRIGGER no_challenge_delete BEFORE DELETE ON fox_control.device_challenges FOR EACH ROW EXECUTE FUNCTION fox_control.reject_history_change();
CREATE TRIGGER no_decision_delete BEFORE DELETE ON fox_control.entitlement_decisions FOR EACH ROW EXECUTE FUNCTION fox_control.reject_history_change();
ALTER TABLE fox_control.device_enrollments ENABLE ROW LEVEL SECURITY;
ALTER TABLE fox_control.device_enrollments FORCE ROW LEVEL SECURITY;
ALTER TABLE fox_control.device_challenges ENABLE ROW LEVEL SECURITY;
ALTER TABLE fox_control.device_challenges FORCE ROW LEVEL SECURITY;
ALTER TABLE fox_control.entitlement_decisions ENABLE ROW LEVEL SECURITY;
ALTER TABLE fox_control.entitlement_decisions FORCE ROW LEVEL SECURITY;
CREATE FUNCTION fox_control.device_scope(wanted_tenant uuid) RETURNS boolean LANGUAGE sql STABLE AS $$
 SELECT wanted_tenant=nullif(current_setting('fox.tenant',true),'')::uuid AND EXISTS(
 SELECT 1 FROM fox_control.memberships m JOIN fox_control.accounts a ON a.id=m.account_id JOIN fox_control.tenants t ON t.id=m.tenant_id
 WHERE m.tenant_id=wanted_tenant AND m.account_id=nullif(current_setting('fox.actor',true),'')::uuid AND m.state='ACTIVE' AND m.role='OWNER' AND a.state='ACTIVE' AND t.state='VERIFIED' AND t.owner_account_id=a.id AND 'memberships.manage'=ANY(m.capabilities))
$$;
CREATE POLICY device_bound ON fox_control.device_enrollments USING(fox_control.device_scope(tenant_id)) WITH CHECK(fox_control.device_scope(tenant_id));
CREATE POLICY challenge_bound ON fox_control.device_challenges USING(fox_control.device_scope(tenant_id)) WITH CHECK(fox_control.device_scope(tenant_id));
CREATE POLICY entitlement_bound ON fox_control.entitlement_decisions USING(fox_control.device_scope(tenant_id)) WITH CHECK(fox_control.device_scope(tenant_id));
GRANT SELECT,INSERT ON fox_control.device_enrollments,fox_control.device_challenges,fox_control.entitlement_decisions TO fox_cp_api;
GRANT UPDATE(state,revision,entitlement_revision,revocation_reason,updated_at) ON fox_control.device_enrollments TO fox_cp_api;
GRANT UPDATE(consumed) ON fox_control.device_challenges TO fox_cp_api;
GRANT UPDATE(signing_state,document,document_digest,signed_at) ON fox_control.entitlement_decisions TO fox_cp_api;
REVOKE ALL ON FUNCTION fox_control.protect_device_enrollment(),fox_control.protect_device_challenge(),fox_control.protect_entitlement_decision(),fox_control.device_scope(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION fox_control.device_scope(uuid) TO fox_cp_api;
