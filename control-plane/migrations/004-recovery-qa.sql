-- Explicit isolated-QA PG3-to-4. Human conditional approval covers recovery4.
-- Caller owns BEGIN/registration/COMMIT and requires a verified QA backup.
-- Migrations001-003 remain byte-identical. No startup migration or pilot access.
ALTER TABLE fox_control.schema_migrations DROP CONSTRAINT schema_migrations_version_check;
ALTER TABLE fox_control.schema_migrations ADD CONSTRAINT schema_migrations_version_check CHECK(version IN(1,2,3,4));
CREATE TABLE fox_control.recovery_operations (
 id uuid PRIMARY KEY,tenant_id uuid NOT NULL,location_id uuid NOT NULL,
 source_enrollment_id uuid NOT NULL,source_generation integer NOT NULL CHECK(source_generation>0),
 target_device_id uuid NOT NULL,target_generation integer NOT NULL CHECK(target_generation=source_generation+1),
 target_public_key jsonb NOT NULL CHECK(COALESCE(jsonb_typeof(target_public_key)='object' AND target_public_key ?& ARRAY['kty','crv','x','y'] AND target_public_key-ARRAY['kty','crv','x','y']='{}'::jsonb AND target_public_key->>'kty'='EC' AND target_public_key->>'crv'='P-256' AND target_public_key->>'x' ~ '^[A-Za-z0-9_-]{43}$' AND target_public_key->>'y' ~ '^[A-Za-z0-9_-]{43}$',false)),
 target_enrollment_id uuid NOT NULL UNIQUE,target_profile_id uuid NOT NULL UNIQUE,target_registry_id uuid NOT NULL UNIQUE,recovery_owner_id uuid NOT NULL UNIQUE,
 source_profile_id uuid NOT NULL,source_registry_id uuid NOT NULL,source_security_epoch integer NOT NULL CHECK(source_security_epoch>0),
 old_authority_until bigint NOT NULL CHECK(old_authority_until>0 AND old_authority_until<=9007199254740991),
 target_key_thumbprint text NOT NULL CHECK(target_key_thumbprint ~ '^[a-f0-9]{64}$'),
 actor_id uuid NOT NULL REFERENCES fox_control.accounts(id),membership_revision integer NOT NULL CHECK(membership_revision>0),
 backup_digest text NOT NULL CHECK(backup_digest ~ '^[a-f0-9]{64}$'),
 backup_header jsonb NOT NULL CHECK(COALESCE(jsonb_typeof(backup_header)='object' AND backup_header->>'environment'='ISOLATED_QA' AND backup_header->>'version'='2',false)),
 policy_digest text NOT NULL CHECK(policy_digest ~ '^[a-f0-9]{64}$'),
 nonce_digest text NOT NULL UNIQUE CHECK(nonce_digest ~ '^[a-f0-9]{64}$'),
 state text NOT NULL CHECK(state IN('REQUESTED','REVIEWED','GRANT_ISSUED','LOCAL_PREPARED','CONFIRMED','REJECTED','EXPIRED')),
 revision integer NOT NULL CHECK(revision>0),expires_at bigint NOT NULL CHECK(expires_at>0 AND expires_at<=9007199254740991),
 prepared_commitment text CHECK(prepared_commitment IS NULL OR prepared_commitment ~ '^[a-f0-9]{64}$'),
 created_at timestamptz NOT NULL DEFAULT now(),updated_at timestamptz NOT NULL DEFAULT now(),
 FOREIGN KEY(tenant_id,location_id,source_enrollment_id) REFERENCES fox_control.device_enrollments(tenant_id,location_id,id),
 UNIQUE(tenant_id,location_id,id),
 CHECK(COALESCE((state IN('REQUESTED','REVIEWED','GRANT_ISSUED') AND prepared_commitment IS NULL)
 OR (state IN('LOCAL_PREPARED','CONFIRMED') AND prepared_commitment IS NOT NULL)
 OR state IN('REJECTED','EXPIRED'),false))
);
CREATE UNIQUE INDEX one_pending_recovery_per_location ON fox_control.recovery_operations(tenant_id,location_id)
 WHERE state IN('REQUESTED','REVIEWED','GRANT_ISSUED','LOCAL_PREPARED');
CREATE TABLE fox_control.recovery_reviews (
 id uuid PRIMARY KEY,tenant_id uuid NOT NULL,location_id uuid NOT NULL,operation_id uuid NOT NULL,
 reviewer_id uuid NOT NULL REFERENCES fox_control.accounts(id),reviewer_authority_revision integer NOT NULL CHECK(reviewer_authority_revision>0),
 evidence_digest text NOT NULL CHECK(evidence_digest ~ '^[a-f0-9]{64}$'),
 created_at timestamptz NOT NULL DEFAULT now(),
 FOREIGN KEY(tenant_id,location_id,operation_id) REFERENCES fox_control.recovery_operations(tenant_id,location_id,id),
 UNIQUE(operation_id,reviewer_id)
);
CREATE TABLE fox_control.recovery_decisions (
 id uuid PRIMARY KEY,tenant_id uuid NOT NULL,location_id uuid NOT NULL,operation_id uuid NOT NULL,
 kind text NOT NULL CHECK(kind IN('RECOVERY_GRANT','RECOVERY_CONFIRMATION')),
 claims jsonb NOT NULL CHECK(COALESCE(jsonb_typeof(claims)='object' AND claims->>'environment'='ISOLATED_QA',false)),
 claims_digest text NOT NULL CHECK(claims_digest ~ '^[a-f0-9]{64}$'),
 signing_state text NOT NULL CHECK(signing_state IN('PENDING','SIGNED')),document text,document_digest text,signed_at timestamptz,
 FOREIGN KEY(tenant_id,location_id,operation_id) REFERENCES fox_control.recovery_operations(tenant_id,location_id,id),UNIQUE(operation_id,kind),
 CHECK(COALESCE((signing_state='PENDING' AND document IS NULL AND document_digest IS NULL AND signed_at IS NULL)
 OR (signing_state='SIGNED' AND document IS NOT NULL AND length(document)<=32768 AND document_digest ~ '^[a-f0-9]{64}$' AND signed_at IS NOT NULL),false))
);
CREATE FUNCTION fox_control.recovery_reviews_current(wanted_operation uuid) RETURNS boolean LANGUAGE sql STABLE AS $$
 SELECT count(DISTINCT r.reviewer_id)>=2 FROM fox_control.recovery_reviews r
 JOIN fox_control.recovery_operations o ON o.id=r.operation_id
 JOIN fox_control.platform_grants g ON g.account_id=r.reviewer_id AND g.capability='recovery.review' AND g.active=true AND g.revision=r.reviewer_authority_revision
 JOIN fox_control.accounts a ON a.id=r.reviewer_id AND a.state='ACTIVE'
 JOIN fox_control.tenants t ON t.id=o.tenant_id AND t.state='VERIFIED'
 WHERE o.expires_at>extract(epoch FROM clock_timestamp()) AND r.operation_id=wanted_operation AND r.reviewer_id<>o.actor_id AND r.reviewer_id<>t.owner_account_id
$$;
CREATE FUNCTION fox_control.protect_recovery_review() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM fox_control.recovery_operations o
 JOIN fox_control.tenants t ON t.id=o.tenant_id AND t.state='VERIFIED'
 JOIN fox_control.accounts a ON a.id=NEW.reviewer_id AND a.state='ACTIVE'
 JOIN fox_control.platform_grants g ON g.account_id=a.id AND g.capability='recovery.review' AND g.active=true AND g.revision=NEW.reviewer_authority_revision
 WHERE o.id=NEW.operation_id AND o.tenant_id=NEW.tenant_id AND o.location_id=NEW.location_id
 AND o.state='REQUESTED' AND o.expires_at>extract(epoch FROM clock_timestamp())::bigint
 AND NEW.reviewer_id<>o.actor_id AND NEW.reviewer_id<>t.owner_account_id)
 THEN RAISE EXCEPTION 'FOX_RECOVERY_REVIEW_AUTHORITY'; END IF;RETURN NEW;
END $$;
CREATE TRIGGER bound_recovery_review BEFORE INSERT ON fox_control.recovery_reviews FOR EACH ROW EXECUTE FUNCTION fox_control.protect_recovery_review();
CREATE FUNCTION fox_control.initial_recovery_operation() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF COALESCE(NEW.state='REQUESTED' AND NEW.revision=1 AND NEW.prepared_commitment IS NULL
 AND NEW.expires_at>extract(epoch FROM clock_timestamp())
 AND EXISTS(SELECT 1 FROM fox_control.device_enrollments e WHERE e.id=NEW.source_enrollment_id AND e.tenant_id=NEW.tenant_id AND e.location_id=NEW.location_id AND e.generation=NEW.source_generation AND e.state='ACTIVE' AND e.device_id<>NEW.target_device_id AND e.key_thumbprint<>NEW.target_key_thumbprint)
 AND EXISTS(SELECT 1 FROM fox_control.memberships m JOIN fox_control.tenants t ON t.id=m.tenant_id JOIN fox_control.accounts a ON a.id=m.account_id WHERE m.tenant_id=NEW.tenant_id AND m.account_id=NEW.actor_id AND m.role='OWNER' AND m.state='ACTIVE' AND m.revision=NEW.membership_revision AND a.state='ACTIVE' AND t.state='VERIFIED' AND t.owner_account_id=NEW.actor_id AND 'memberships.manage'=ANY(m.capabilities))
 AND NEW.old_authority_until=(SELECT MAX(GREATEST((d.claims->>'expiresAt')::bigint,(d.claims->>'graceUntil')::bigint,(d.claims->>'settlementUntil')::bigint)+COALESCE((d.claims#>>'{policy,clockToleranceSeconds}')::bigint,0)) FROM fox_control.entitlement_decisions d WHERE d.enrollment_id=NEW.source_enrollment_id AND d.signing_state='SIGNED' AND d.claims->>'status'='ACTIVE'),false)<>true
 THEN RAISE EXCEPTION 'FOX_RECOVERY_INITIAL_STATE'; END IF;RETURN NEW;
END $$;
CREATE TRIGGER initial_recovery BEFORE INSERT ON fox_control.recovery_operations FOR EACH ROW EXECUTE FUNCTION fox_control.initial_recovery_operation();
CREATE FUNCTION fox_control.recovery_owner_current(wanted_operation uuid) RETURNS boolean LANGUAGE sql STABLE AS $$
 SELECT EXISTS(SELECT 1 FROM fox_control.recovery_operations o JOIN fox_control.tenants t ON t.id=o.tenant_id JOIN fox_control.memberships m ON m.tenant_id=t.id AND m.account_id=o.actor_id JOIN fox_control.accounts a ON a.id=o.actor_id WHERE o.id=wanted_operation AND t.state='VERIFIED' AND t.owner_account_id=o.actor_id AND a.state='ACTIVE' AND m.role='OWNER' AND m.state='ACTIVE' AND m.revision=o.membership_revision AND 'memberships.manage'=ANY(m.capabilities))
$$;
REVOKE ALL ON FUNCTION fox_control.recovery_owner_current(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION fox_control.recovery_owner_current(uuid) TO fox_cp_api;
CREATE FUNCTION fox_control.protect_recovery_operation() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE allowed boolean;
BEGIN
 allowed := (to_jsonb(NEW)-ARRAY['state','revision','prepared_commitment','updated_at']) IS NOT DISTINCT FROM
 (to_jsonb(OLD)-ARRAY['state','revision','prepared_commitment','updated_at']) AND NEW.revision=OLD.revision+1
 AND (OLD.prepared_commitment IS NULL OR NEW.prepared_commitment IS NOT DISTINCT FROM OLD.prepared_commitment)
 AND (fox_control.recovery_owner_current(OLD.id) OR NEW.state IN('REJECTED','EXPIRED'))
 AND ((OLD.expires_at>extract(epoch FROM clock_timestamp()) AND OLD.state='REQUESTED' AND NEW.state='REVIEWED'
 AND fox_control.recovery_reviews_current(OLD.id))
 OR (OLD.expires_at>extract(epoch FROM clock_timestamp()) AND OLD.state='REVIEWED' AND NEW.state='GRANT_ISSUED' AND fox_control.recovery_reviews_current(OLD.id) AND EXISTS(SELECT 1 FROM fox_control.recovery_decisions d WHERE d.operation_id=OLD.id AND d.kind='RECOVERY_GRANT' AND d.signing_state='SIGNED'))
 OR (OLD.expires_at>extract(epoch FROM clock_timestamp()) AND OLD.state='GRANT_ISSUED' AND NEW.state='LOCAL_PREPARED' AND NEW.prepared_commitment IS NOT NULL)
 OR (OLD.expires_at>extract(epoch FROM clock_timestamp()) AND OLD.state='LOCAL_PREPARED' AND NEW.state='CONFIRMED' AND OLD.old_authority_until<=floor(extract(epoch FROM clock_timestamp()))
 AND EXISTS(SELECT 1 FROM fox_control.device_enrollments e WHERE e.id=OLD.source_enrollment_id AND e.state='REVOKED')
 AND EXISTS(SELECT 1 FROM fox_control.device_enrollments e WHERE e.id=OLD.target_enrollment_id AND e.tenant_id=OLD.tenant_id AND e.location_id=OLD.location_id AND e.device_id=OLD.target_device_id AND e.generation=OLD.target_generation AND e.key_thumbprint=OLD.target_key_thumbprint AND e.public_key=OLD.target_public_key AND e.state='ACTIVE') AND fox_control.recovery_reviews_current(OLD.id) AND EXISTS(SELECT 1 FROM fox_control.recovery_decisions d WHERE d.operation_id=OLD.id AND d.kind='RECOVERY_CONFIRMATION' AND d.signing_state='SIGNED'))
 OR (OLD.state IN('REQUESTED','REVIEWED','GRANT_ISSUED','LOCAL_PREPARED') AND NEW.state IN('REJECTED','EXPIRED')));
 IF COALESCE(allowed,false)<>true THEN RAISE EXCEPTION 'FOX_RECOVERY_TRANSITION'; END IF;RETURN NEW;
END $$;
CREATE TRIGGER stable_recovery BEFORE UPDATE ON fox_control.recovery_operations FOR EACH ROW EXECUTE FUNCTION fox_control.protect_recovery_operation();
CREATE TRIGGER stable_recovery_decision BEFORE UPDATE ON fox_control.recovery_decisions FOR EACH ROW EXECUTE FUNCTION fox_control.protect_entitlement_decision();
CREATE FUNCTION fox_control.initial_recovery_decision() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF COALESCE(NEW.signing_state='PENDING' AND NEW.document IS NULL AND NEW.document_digest IS NULL AND NEW.signed_at IS NULL,false)<>true THEN RAISE EXCEPTION 'FOX_RECOVERY_INITIAL_DECISION'; END IF;RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION fox_control.initial_recovery_decision() FROM PUBLIC;
CREATE TRIGGER initial_recovery_decision BEFORE INSERT ON fox_control.recovery_decisions FOR EACH ROW EXECUTE FUNCTION fox_control.initial_recovery_decision();
CREATE TRIGGER recovery_no_delete BEFORE DELETE ON fox_control.recovery_operations FOR EACH ROW EXECUTE FUNCTION fox_control.reject_history_change();
CREATE TRIGGER recovery_review_no_update BEFORE UPDATE OR DELETE ON fox_control.recovery_reviews FOR EACH ROW EXECUTE FUNCTION fox_control.reject_history_change();
CREATE TRIGGER recovery_decision_no_delete BEFORE DELETE ON fox_control.recovery_decisions FOR EACH ROW EXECUTE FUNCTION fox_control.reject_history_change();
ALTER TABLE fox_control.recovery_operations ENABLE ROW LEVEL SECURITY;
ALTER TABLE fox_control.recovery_operations FORCE ROW LEVEL SECURITY;
ALTER TABLE fox_control.recovery_reviews ENABLE ROW LEVEL SECURITY;
ALTER TABLE fox_control.recovery_reviews FORCE ROW LEVEL SECURITY;
ALTER TABLE fox_control.recovery_decisions ENABLE ROW LEVEL SECURITY;
ALTER TABLE fox_control.recovery_decisions FORCE ROW LEVEL SECURITY;
REVOKE ALL ON fox_control.recovery_operations,fox_control.recovery_reviews,fox_control.recovery_decisions FROM PUBLIC,fox_cp_api;
REVOKE ALL ON FUNCTION fox_control.protect_recovery_operation() FROM PUBLIC;
REVOKE ALL ON FUNCTION fox_control.protect_recovery_review(),fox_control.recovery_reviews_current(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION fox_control.initial_recovery_operation() FROM PUBLIC;
CREATE FUNCTION fox_control.recovery_reviewer_scope(wanted_tenant uuid,wanted_operation uuid) RETURNS boolean LANGUAGE sql STABLE AS $$
 SELECT COALESCE(wanted_operation=nullif(current_setting('fox.recovery_operation',true),'')::uuid AND EXISTS(
 SELECT 1 FROM fox_control.platform_grants g JOIN fox_control.accounts a ON a.id=g.account_id
 JOIN fox_control.tenants t ON t.id=wanted_tenant
 WHERE g.account_id=nullif(current_setting('fox.actor',true),'')::uuid AND g.capability='recovery.review' AND g.active=true
 AND a.state='ACTIVE' AND t.state='VERIFIED'),false)
$$;
REVOKE ALL ON FUNCTION fox_control.recovery_reviewer_scope(uuid,uuid) FROM PUBLIC;
CREATE POLICY recovery_read ON fox_control.recovery_operations FOR SELECT USING(
 fox_control.device_scope(tenant_id) OR fox_control.recovery_reviewer_scope(tenant_id,id));
CREATE POLICY recovery_insert ON fox_control.recovery_operations FOR INSERT WITH CHECK(
 fox_control.device_scope(tenant_id) AND actor_id=nullif(current_setting('fox.actor',true),'')::uuid);
CREATE POLICY recovery_update ON fox_control.recovery_operations FOR UPDATE USING(
 fox_control.device_scope(tenant_id) AND actor_id=nullif(current_setting('fox.actor',true),'')::uuid)
 WITH CHECK(fox_control.device_scope(tenant_id) AND actor_id=nullif(current_setting('fox.actor',true),'')::uuid);
CREATE POLICY recovery_review_read ON fox_control.recovery_reviews FOR SELECT USING(
 fox_control.device_scope(tenant_id) OR (fox_control.recovery_reviewer_scope(tenant_id,operation_id)
 AND reviewer_id=nullif(current_setting('fox.actor',true),'')::uuid));
CREATE POLICY recovery_review_insert ON fox_control.recovery_reviews FOR INSERT WITH CHECK(
 fox_control.recovery_reviewer_scope(tenant_id,operation_id) AND reviewer_id=nullif(current_setting('fox.actor',true),'')::uuid);
CREATE POLICY recovery_decision_bound ON fox_control.recovery_decisions USING(fox_control.device_scope(tenant_id)) WITH CHECK(fox_control.device_scope(tenant_id));
GRANT SELECT,INSERT ON fox_control.recovery_operations,fox_control.recovery_reviews,fox_control.recovery_decisions TO fox_cp_api;
GRANT UPDATE(state,revision,prepared_commitment,updated_at) ON fox_control.recovery_operations TO fox_cp_api;
GRANT UPDATE(signing_state,document,document_digest,signed_at) ON fox_control.recovery_decisions TO fox_cp_api;
GRANT EXECUTE ON FUNCTION fox_control.recovery_reviewer_scope(uuid,uuid),fox_control.recovery_reviews_current(uuid) TO fox_cp_api;
ALTER TABLE fox_control.audit_events DROP CONSTRAINT audit_events_action_check;
ALTER TABLE fox_control.audit_events ADD CONSTRAINT audit_events_action_check CHECK(action IN(
 'claim.submitted','claim.approved','claim.rejected','tenant.authority','membership.created','membership.delegated','membership.revoked','membership.policy','location.created','location.updated','request.denied',
 'device.challenge','device.enrolled','device.revoked','license.queued','license.signed',
 'provisioning.reserved','provisioning.grant_signed','provisioning.prepared','provisioning.confirmed','provisioning.rejected',
 'recovery.requested','recovery.reviewed','recovery.grant_signed','recovery.prepared','recovery.confirmed','recovery.rejected','recovery.expired'));
-- The existing main/backend-owned actor GUC convention is preserved. Renderer
-- identities, raw SQL and reviewer authority selection are never exposed.
-- This DDL does not authenticate an actor, prove device possession, sign a grant,
-- impose an offline cutoff, or guarantee application mutation/audit coupling.
-- Required service tests must prove current-authority checks and audit failure
-- rollback in the same PG transaction, location locking/CAS and exact idempotency.
-- Version4 registration belongs to the explicit validated migrator transaction.
-- Existing enrollment UNIQUE index is preserved; this DDL revokes no devices.

ALTER TABLE fox_control.device_enrollments DROP CONSTRAINT device_enrollments_revocation_reason_check;
ALTER TABLE fox_control.device_enrollments ADD CONSTRAINT device_enrollments_revocation_reason_check CHECK(revocation_reason IS NULL OR revocation_reason IN('QA_SECURITY_TEST','QA_RECOVERY_REPLACED'));

-- Once the cutoff is captured no new signed ACTIVE authority may extend A.
-- The existing location lock serializes the service; SQL also guards late signers.
CREATE FUNCTION fox_control.freeze_recovering_source() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NEW.state='ACTIVE' AND EXISTS(SELECT 1 FROM fox_control.recovery_operations o
 WHERE o.source_enrollment_id=OLD.id AND o.state IN('REQUESTED','REVIEWED','GRANT_ISSUED','LOCAL_PREPARED'))
 THEN RAISE EXCEPTION 'FOX_RECOVERY_SOURCE_FROZEN'; END IF;RETURN NEW;
END $$;
CREATE TRIGGER recovering_source BEFORE UPDATE ON fox_control.device_enrollments FOR EACH ROW EXECUTE FUNCTION fox_control.freeze_recovering_source();
CREATE FUNCTION fox_control.freeze_recovering_lease() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NEW.signing_state='SIGNED' AND NEW.claims->>'status'='ACTIVE' AND
 (NOT EXISTS(SELECT 1 FROM fox_control.device_enrollments e WHERE e.id=NEW.enrollment_id AND e.state='ACTIVE')
 OR EXISTS(SELECT 1 FROM fox_control.recovery_operations o WHERE o.source_enrollment_id=NEW.enrollment_id
 AND o.state IN('REQUESTED','REVIEWED','GRANT_ISSUED','LOCAL_PREPARED','CONFIRMED')))
 THEN RAISE EXCEPTION 'FOX_RECOVERY_SOURCE_FROZEN'; END IF;RETURN NEW;
END $$;
CREATE TRIGGER recovering_lease BEFORE INSERT OR UPDATE ON fox_control.entitlement_decisions FOR EACH ROW EXECUTE FUNCTION fox_control.freeze_recovering_lease();
CREATE FUNCTION fox_control.bind_replacement_enrollment() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NEW.generation=1 THEN
  IF EXISTS(SELECT 1 FROM fox_control.device_enrollments e WHERE e.tenant_id=NEW.tenant_id AND e.location_id=NEW.location_id)
  THEN RAISE EXCEPTION 'FOX_RECOVERY_REPLACEMENT_REQUIRED'; END IF;
 ELSE
  IF NOT EXISTS(SELECT 1 FROM fox_control.recovery_operations o JOIN fox_control.device_enrollments e ON e.id=o.source_enrollment_id
   WHERE o.tenant_id=NEW.tenant_id AND o.location_id=NEW.location_id AND o.target_enrollment_id=NEW.id
   AND o.target_device_id=NEW.device_id AND o.target_generation=NEW.generation AND o.target_key_thumbprint=NEW.key_thumbprint
   AND o.target_public_key=NEW.public_key AND o.actor_id=NEW.created_by AND o.state='LOCAL_PREPARED'
   AND o.old_authority_until<=floor(extract(epoch FROM clock_timestamp())) AND e.state='REVOKED'
   AND fox_control.recovery_owner_current(o.id) AND fox_control.recovery_reviews_current(o.id)
   AND EXISTS(SELECT 1 FROM fox_control.recovery_decisions d WHERE d.operation_id=o.id AND d.kind='RECOVERY_CONFIRMATION' AND d.signing_state='SIGNED'))
  THEN RAISE EXCEPTION 'FOX_RECOVERY_REPLACEMENT_REQUIRED'; END IF;
 END IF;RETURN NEW;
END $$;
CREATE TRIGGER bound_replacement_enrollment BEFORE INSERT ON fox_control.device_enrollments FOR EACH ROW EXECUTE FUNCTION fox_control.bind_replacement_enrollment();
REVOKE ALL ON FUNCTION fox_control.freeze_recovering_source(),fox_control.freeze_recovering_lease(),fox_control.bind_replacement_enrollment() FROM PUBLIC;
