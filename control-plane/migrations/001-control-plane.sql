-- Cloud PostgreSQL only. Never run against operational SQLite.
CREATE SCHEMA fox_control;
REVOKE ALL ON SCHEMA fox_control FROM PUBLIC;
CREATE TABLE fox_control.schema_migrations(version integer PRIMARY KEY CHECK(version=1), digest text NOT NULL CHECK(length(digest)=64), installed_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE fox_control.deployment(id integer PRIMARY KEY CHECK(id=1), profile text NOT NULL CHECK(profile='ISOLATED_QA'));
INSERT INTO fox_control.deployment VALUES(1,'ISOLATED_QA');
CREATE TABLE fox_control.accounts(
 id uuid PRIMARY KEY, issuer text NOT NULL CHECK(length(issuer) BETWEEN 1 AND 512), subject text NOT NULL CHECK(length(subject) BETWEEN 1 AND 255),
 state text NOT NULL DEFAULT 'ACTIVE' CHECK(state IN('ACTIVE','DISABLED')), created_at timestamptz NOT NULL DEFAULT now(), UNIQUE(issuer,subject)
);
CREATE TABLE fox_control.platform_grants(
 account_id uuid NOT NULL REFERENCES fox_control.accounts(id), capability text NOT NULL CHECK(capability IN('claim.review','recovery.review')),
 active boolean NOT NULL, revision integer NOT NULL DEFAULT 1 CHECK(revision>0), created_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY(account_id,capability)
);
CREATE TABLE fox_control.claims(
 id uuid PRIMARY KEY, applicant_id uuid NOT NULL REFERENCES fox_control.accounts(id), business_name text NOT NULL CHECK(length(business_name) BETWEEN 4 AND 120 AND business_name LIKE 'QA %'),
 evidence_ref text NOT NULL UNIQUE CHECK(evidence_ref ~ '^qa-evidence:[0-9a-f-]{36}$'), state text NOT NULL DEFAULT 'PENDING' CHECK(state IN('PENDING','APPROVED','REJECTED')),
 revision integer NOT NULL DEFAULT 1 CHECK(revision>0), created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE fox_control.claim_reviews(
 claim_id uuid PRIMARY KEY REFERENCES fox_control.claims(id), reviewer_id uuid NOT NULL REFERENCES fox_control.accounts(id), decision text NOT NULL CHECK(decision IN('APPROVE','REJECT')),
 evidence_ref text NOT NULL CHECK(evidence_ref ~ '^qa-review:[0-9a-f-]{36}$'), created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE fox_control.tenants(
 id uuid PRIMARY KEY, owner_account_id uuid NOT NULL REFERENCES fox_control.accounts(id), approved_claim_id uuid NOT NULL UNIQUE REFERENCES fox_control.claims(id),
 name text NOT NULL CHECK(length(name) BETWEEN 4 AND 120), state text NOT NULL DEFAULT 'VERIFIED' CHECK(state IN('VERIFIED','CLOSED')), revision integer NOT NULL DEFAULT 1 CHECK(revision>0),
 created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE fox_control.memberships(
 id uuid PRIMARY KEY, tenant_id uuid NOT NULL REFERENCES fox_control.tenants(id), account_id uuid NOT NULL REFERENCES fox_control.accounts(id),
 role text NOT NULL CHECK(role IN('OWNER','ADMIN')), state text NOT NULL CHECK(state IN('ACTIVE','DISABLED','REVOKED')),
 capabilities text[] NOT NULL CHECK(capabilities <@ ARRAY['locations.read','locations.write','memberships.read','memberships.manage','audit.read']::text[]),
 revision integer NOT NULL DEFAULT 1 CHECK(revision>0), created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(tenant_id,account_id), UNIQUE(tenant_id,id),
 CHECK(role='OWNER' OR NOT(capabilities && ARRAY['memberships.manage','audit.read']::text[]))
);
CREATE UNIQUE INDEX one_ultimate_owner ON fox_control.memberships(tenant_id) WHERE role='OWNER';
CREATE TABLE fox_control.locations(
 id uuid PRIMARY KEY, tenant_id uuid NOT NULL REFERENCES fox_control.tenants(id), name text NOT NULL CHECK(length(name) BETWEEN 1 AND 80),
 state text NOT NULL DEFAULT 'ACTIVE' CHECK(state IN('ACTIVE','ARCHIVED')), revision integer NOT NULL DEFAULT 1 CHECK(revision>0),
 created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(), UNIQUE(tenant_id,id), UNIQUE(tenant_id,name)
);
CREATE TABLE fox_control.audit_events(
 id uuid PRIMARY KEY, actor_id uuid NOT NULL REFERENCES fox_control.accounts(id), action text NOT NULL CHECK(action IN('claim.submitted','claim.approved','claim.rejected','tenant.authority','membership.created','membership.delegated','membership.revoked','membership.policy','location.created','location.updated','request.denied')),
 target_id uuid NOT NULL, tenant_id uuid REFERENCES fox_control.tenants(id), location_id uuid, outcome text NOT NULL CHECK(outcome IN('SUCCESS','DENIED')),
 request_id uuid NOT NULL, metadata jsonb NOT NULL CHECK(jsonb_typeof(metadata)='object' AND NOT(metadata ?| ARRAY['pin','password','token','access_token','refresh_token','secret','credential','evidence','document'])),
 created_at timestamptz NOT NULL DEFAULT now(), FOREIGN KEY(tenant_id,location_id) REFERENCES fox_control.locations(tenant_id,id)
);
CREATE INDEX tenant_audit_order ON fox_control.audit_events(tenant_id,created_at,id);
CREATE TABLE fox_control.idempotency(
 actor_id uuid NOT NULL REFERENCES fox_control.accounts(id), request_id uuid NOT NULL, operation text NOT NULL,
 payload_hash text NOT NULL CHECK(length(payload_hash)=64), result jsonb NOT NULL CHECK(jsonb_typeof(result)='object'), created_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY(actor_id,request_id)
);
-- Assessment only. No API can execute an ownership transfer or recovery.
CREATE TABLE fox_control.critical_review_requests(id uuid PRIMARY KEY, tenant_id uuid NOT NULL REFERENCES fox_control.tenants(id), purpose text NOT NULL CHECK(purpose='OWNER_RECOVERY'), expires_at timestamptz NOT NULL);
CREATE TABLE fox_control.critical_approvals(request_id uuid NOT NULL REFERENCES fox_control.critical_review_requests(id), reviewer_id uuid NOT NULL REFERENCES fox_control.accounts(id), reviewer_revision integer NOT NULL CHECK(reviewer_revision>0), PRIMARY KEY(request_id,reviewer_id));

CREATE FUNCTION fox_control.reject_history_change() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'FOX_CP_IMMUTABLE'; END $$;
CREATE TRIGGER immutable_audit BEFORE UPDATE OR DELETE ON fox_control.audit_events FOR EACH ROW EXECUTE FUNCTION fox_control.reject_history_change();
CREATE TRIGGER immutable_review BEFORE UPDATE OR DELETE ON fox_control.claim_reviews FOR EACH ROW EXECUTE FUNCTION fox_control.reject_history_change();
CREATE TRIGGER immutable_idempotency BEFORE UPDATE OR DELETE ON fox_control.idempotency FOR EACH ROW EXECUTE FUNCTION fox_control.reject_history_change();

CREATE FUNCTION fox_control.protect_account_identity() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF (to_jsonb(NEW)-'state') IS DISTINCT FROM (to_jsonb(OLD)-'state') THEN RAISE EXCEPTION 'FOX_CP_ACCOUNT_IDENTITY'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER stable_account BEFORE UPDATE ON fox_control.accounts FOR EACH ROW EXECUTE FUNCTION fox_control.protect_account_identity();
CREATE FUNCTION fox_control.protect_platform_grant() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF (to_jsonb(NEW)-ARRAY['active','revision']) IS DISTINCT FROM (to_jsonb(OLD)-ARRAY['active','revision']) THEN RAISE EXCEPTION 'FOX_CP_REVIEWER_IDENTITY'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER stable_platform_grant BEFORE UPDATE ON fox_control.platform_grants FOR EACH ROW EXECUTE FUNCTION fox_control.protect_platform_grant();

CREATE FUNCTION fox_control.protect_location() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF (to_jsonb(NEW)-ARRAY['name','state','revision','updated_at']) IS DISTINCT FROM (to_jsonb(OLD)-ARRAY['name','state','revision','updated_at']) OR NEW.revision<>OLD.revision+1 THEN RAISE EXCEPTION 'FOX_CP_LOCATION_IDENTITY'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER stable_location BEFORE UPDATE ON fox_control.locations FOR EACH ROW EXECUTE FUNCTION fox_control.protect_location();
CREATE FUNCTION fox_control.protect_tenant() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NEW.id IS DISTINCT FROM OLD.id OR NEW.owner_account_id IS DISTINCT FROM OLD.owner_account_id OR NEW.approved_claim_id IS DISTINCT FROM OLD.approved_claim_id THEN RAISE EXCEPTION 'FOX_CP_OWNER_IMMUTABLE'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER stable_tenant BEFORE UPDATE ON fox_control.tenants FOR EACH ROW EXECUTE FUNCTION fox_control.protect_tenant();
CREATE FUNCTION fox_control.protect_membership() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE owner_id uuid;
BEGIN
 SELECT owner_account_id INTO owner_id FROM fox_control.tenants WHERE id=NEW.tenant_id;
 IF (NEW.role='OWNER' AND (NEW.account_id IS DISTINCT FROM owner_id OR NEW.state<>'ACTIVE')) OR (NEW.role='ADMIN' AND NEW.account_id=owner_id) THEN RAISE EXCEPTION 'FOX_CP_OWNER_POLICY'; END IF;
 IF TG_OP='UPDATE' AND ((to_jsonb(NEW)-ARRAY['state','capabilities','revision','updated_at']) IS DISTINCT FROM (to_jsonb(OLD)-ARRAY['state','capabilities','revision','updated_at']) OR NEW.revision<>OLD.revision+1) THEN RAISE EXCEPTION 'FOX_CP_MEMBERSHIP_IDENTITY'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER stable_membership BEFORE INSERT OR UPDATE ON fox_control.memberships FOR EACH ROW EXECUTE FUNCTION fox_control.protect_membership();

ALTER TABLE fox_control.locations ENABLE ROW LEVEL SECURITY;
ALTER TABLE fox_control.locations FORCE ROW LEVEL SECURITY;
CREATE POLICY location_read ON fox_control.locations FOR SELECT USING(
 tenant_id=nullif(current_setting('fox.tenant',true),'')::uuid AND EXISTS(
 SELECT 1 FROM fox_control.memberships m JOIN fox_control.accounts a ON a.id=m.account_id JOIN fox_control.tenants t ON t.id=m.tenant_id
 WHERE m.tenant_id=locations.tenant_id AND m.account_id=nullif(current_setting('fox.actor',true),'')::uuid AND m.state='ACTIVE' AND a.state='ACTIVE' AND t.state='VERIFIED' AND 'locations.read'=ANY(m.capabilities))
);
CREATE POLICY location_insert ON fox_control.locations FOR INSERT WITH CHECK(
 tenant_id=nullif(current_setting('fox.tenant',true),'')::uuid AND EXISTS(SELECT 1 FROM fox_control.memberships m JOIN fox_control.accounts a ON a.id=m.account_id JOIN fox_control.tenants t ON t.id=m.tenant_id WHERE m.tenant_id=locations.tenant_id AND m.account_id=nullif(current_setting('fox.actor',true),'')::uuid AND m.state='ACTIVE' AND a.state='ACTIVE' AND t.state='VERIFIED' AND 'locations.write'=ANY(m.capabilities))
);
CREATE POLICY location_update ON fox_control.locations FOR UPDATE USING(
 tenant_id=nullif(current_setting('fox.tenant',true),'')::uuid AND EXISTS(SELECT 1 FROM fox_control.memberships m JOIN fox_control.accounts a ON a.id=m.account_id JOIN fox_control.tenants t ON t.id=m.tenant_id WHERE m.tenant_id=locations.tenant_id AND m.account_id=nullif(current_setting('fox.actor',true),'')::uuid AND m.state='ACTIVE' AND a.state='ACTIVE' AND t.state='VERIFIED' AND 'locations.write'=ANY(m.capabilities))
) WITH CHECK(tenant_id=nullif(current_setting('fox.tenant',true),'')::uuid);

GRANT USAGE ON SCHEMA fox_control TO fox_cp_api;
GRANT SELECT ON ALL TABLES IN SCHEMA fox_control TO fox_cp_api;
GRANT INSERT ON fox_control.accounts,fox_control.claims,fox_control.claim_reviews,fox_control.tenants,fox_control.memberships,fox_control.locations,fox_control.audit_events,fox_control.idempotency TO fox_cp_api;
-- PostgreSQL row locks require UPDATE on at least one column. These columns are
-- immutable through triggers; this grants locking, not account/grant/owner changes.
GRANT UPDATE(id) ON fox_control.accounts,fox_control.tenants TO fox_cp_api;
GRANT UPDATE(account_id) ON fox_control.platform_grants TO fox_cp_api;
GRANT UPDATE(state,revision,updated_at) ON fox_control.claims TO fox_cp_api;
GRANT UPDATE(state,capabilities,revision,updated_at) ON fox_control.memberships TO fox_cp_api;
GRANT UPDATE(name,state,revision,updated_at) ON fox_control.locations TO fox_cp_api;
REVOKE ALL ON FUNCTION fox_control.reject_history_change(),fox_control.protect_location(),fox_control.protect_tenant(),fox_control.protect_membership(),fox_control.protect_account_identity(),fox_control.protect_platform_grant() FROM PUBLIC;
