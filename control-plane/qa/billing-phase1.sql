-- Disposable U6 QA fixture only. Not a control-plane migration or production bootstrap.
CREATE SCHEMA fox_billing_qa;
CREATE TABLE fox_billing_qa.contract(version integer PRIMARY KEY CHECK(version=2),digest text NOT NULL);
CREATE FUNCTION fox_billing_qa.unique_journal(value jsonb) RETURNS boolean LANGUAGE sql IMMUTABLE AS $$
 SELECT count(*)=count(DISTINCT j->>'id') FROM jsonb_array_elements(value->'journal') j
$$;
CREATE TABLE fox_billing_qa.grants(tenant_id uuid NOT NULL REFERENCES fox_control.tenants(id),account_id uuid NOT NULL REFERENCES fox_control.accounts(id),capability text NOT NULL CHECK(capability IN('plan.publish','invoice.correct')),active boolean NOT NULL,revision integer NOT NULL CHECK(revision>0),PRIMARY KEY(tenant_id,account_id,capability));
CREATE TABLE fox_billing_qa.state(
 tenant_id uuid PRIMARY KEY REFERENCES fox_control.tenants(id),
 revision integer NOT NULL DEFAULT 0 CHECK(revision>=0),
 data jsonb NOT NULL CHECK(COALESCE(data->>'version'='1' AND jsonb_typeof(data->'plans')='array' AND jsonb_typeof(data->'invoices')='array' AND jsonb_typeof(data->'journal')='array' AND jsonb_typeof(data->'events')='array' AND octet_length(data::text)<=2097152,false)),
 CONSTRAINT state_journal_unique CHECK(fox_billing_qa.unique_journal(data))
);
CREATE TABLE fox_billing_qa.audit(
 id uuid PRIMARY KEY,tenant_id uuid NOT NULL REFERENCES fox_billing_qa.state(tenant_id),revision integer NOT NULL,
 actor_id uuid REFERENCES fox_control.accounts(id),source text NOT NULL CHECK(source IN('OWNER','WORKER')),action text NOT NULL,
 request_id text NOT NULL,digest text NOT NULL,at timestamptz NOT NULL DEFAULT clock_timestamp(),UNIQUE(tenant_id,revision),UNIQUE(tenant_id,request_id),CHECK((source='OWNER')=(actor_id IS NOT NULL))
);
CREATE TABLE fox_billing_qa.requests(tenant_id uuid REFERENCES fox_billing_qa.state(tenant_id),id text NOT NULL,actor_id uuid REFERENCES fox_control.accounts(id),digest text NOT NULL,result jsonb NOT NULL,PRIMARY KEY(tenant_id,id));
CREATE TABLE fox_billing_qa.jobs(
 tenant_id uuid NOT NULL REFERENCES fox_billing_qa.state(tenant_id),id text NOT NULL,kind text NOT NULL CHECK(kind IN('RENEW','COLLECT','RECONCILE')),target text NOT NULL,
 due timestamptz NOT NULL,state text NOT NULL DEFAULT 'READY' CHECK(state IN('READY','LEASED','DONE','DEAD')),
 attempt integer NOT NULL DEFAULT 0 CHECK(attempt BETWEEN 0 AND 3),token uuid,lease_until timestamptz,last_error text,
 observations integer NOT NULL DEFAULT 0 CHECK(observations BETWEEN 0 AND 32),provider_reference text,
 PRIMARY KEY(tenant_id,id),CHECK((state='LEASED' AND token IS NOT NULL AND lease_until IS NOT NULL) OR (state<>'LEASED' AND token IS NULL AND lease_until IS NULL))
);
CREATE INDEX billing_due ON fox_billing_qa.jobs(due) WHERE state IN('READY','LEASED');
CREATE TABLE fox_billing_qa.inbox(
 tenant_id uuid NOT NULL REFERENCES fox_billing_qa.state(tenant_id),id text NOT NULL,digest text NOT NULL,payload jsonb NOT NULL,
 state text NOT NULL DEFAULT 'PENDING' CHECK(state IN('PENDING','APPLIED','DEAD')),attempt integer NOT NULL DEFAULT 0 CHECK(attempt BETWEEN 0 AND 3),due timestamptz NOT NULL DEFAULT clock_timestamp(),last_error text,PRIMARY KEY(tenant_id,id)
);
CREATE TABLE fox_billing_qa.provider(
 tenant_id uuid NOT NULL REFERENCES fox_control.tenants(id),intent_id text NOT NULL,currency text NOT NULL,amount text NOT NULL,
 status text NOT NULL CHECK(status IN('PENDING','DECLINED','SUCCEEDED')),reference text NOT NULL UNIQUE,PRIMARY KEY(tenant_id,intent_id)
);
CREATE FUNCTION fox_billing_qa.immutable() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'BILLING_IMMUTABLE'; END $$;
CREATE TRIGGER billing_audit_frozen BEFORE UPDATE OR DELETE ON fox_billing_qa.audit FOR EACH ROW EXECUTE FUNCTION fox_billing_qa.immutable();
CREATE TRIGGER billing_requests_frozen BEFORE UPDATE OR DELETE ON fox_billing_qa.requests FOR EACH ROW EXECUTE FUNCTION fox_billing_qa.immutable();
CREATE FUNCTION fox_billing_qa.protect_grant() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 IF (to_jsonb(NEW)-'active'-'revision') IS DISTINCT FROM (to_jsonb(OLD)-'active'-'revision') OR NEW.revision<>OLD.revision+1 THEN RAISE EXCEPTION 'BILLING_GRANT'; END IF;RETURN NEW;END $$;
CREATE TRIGGER billing_grant_guard BEFORE UPDATE ON fox_billing_qa.grants FOR EACH ROW EXECUTE FUNCTION fox_billing_qa.protect_grant();
CREATE FUNCTION fox_billing_qa.protect_state() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE k text;item record;
BEGIN
 IF TG_OP='DELETE' THEN RAISE EXCEPTION 'BILLING_IMMUTABLE'; END IF;
 IF EXISTS(SELECT 1 FROM jsonb_array_elements(NEW.data->'journal') j GROUP BY j->>'id' HAVING count(*)>1) THEN RAISE EXCEPTION 'BILLING_JOURNAL_ID_CONFLICT'; END IF;
 IF TG_OP='INSERT' THEN RETURN NEW; END IF;
 IF COALESCE(NEW.tenant_id=OLD.tenant_id AND NEW.revision=OLD.revision+1 AND NEW.data->>'version'=OLD.data->>'version',false)<>true THEN RAISE EXCEPTION 'BILLING_REVISION'; END IF;
 FOREACH k IN ARRAY ARRAY['plans','invoices','journal','events'] LOOP
  IF COALESCE(jsonb_typeof(NEW.data->k)='array' AND jsonb_array_length(NEW.data->k)>=jsonb_array_length(OLD.data->k),false)<>true THEN RAISE EXCEPTION 'BILLING_HISTORY'; END IF;
  FOR item IN SELECT value,ordinality FROM jsonb_array_elements(OLD.data->k) WITH ORDINALITY LOOP
   IF (NEW.data->k->(item.ordinality::integer-1)) IS DISTINCT FROM item.value THEN RAISE EXCEPTION 'BILLING_HISTORY'; END IF;
  END LOOP;
 END LOOP;
 RETURN NEW;
END $$;
CREATE TRIGGER billing_state_guard BEFORE INSERT OR UPDATE OR DELETE ON fox_billing_qa.state FOR EACH ROW EXECUTE FUNCTION fox_billing_qa.protect_state();
CREATE FUNCTION fox_billing_qa.allowed(t uuid) RETURNS boolean LANGUAGE sql STABLE AS $$
 SELECT t=nullif(current_setting('fox.tenant',true),'')::uuid AND
 (current_user='fox_billing_worker_qa' OR EXISTS(SELECT 1 FROM fox_control.memberships m JOIN fox_control.accounts a ON a.id=m.account_id JOIN fox_control.tenants x ON x.id=m.tenant_id WHERE m.tenant_id=t AND m.account_id=nullif(current_setting('fox.actor',true),'')::uuid AND m.role='OWNER' AND m.state='ACTIVE' AND a.state='ACTIVE' AND x.state='VERIFIED' AND x.owner_account_id=a.id))
$$;
DO $$ DECLARE t text;BEGIN
 FOREACH t IN ARRAY ARRAY['state','audit','requests','jobs','provider','inbox','grants'] LOOP
  EXECUTE format('ALTER TABLE fox_billing_qa.%I ENABLE ROW LEVEL SECURITY',t);
  EXECUTE format('ALTER TABLE fox_billing_qa.%I FORCE ROW LEVEL SECURITY',t);
  EXECUTE format('CREATE POLICY bound_tenant ON fox_billing_qa.%I USING(fox_billing_qa.allowed(tenant_id)) WITH CHECK(fox_billing_qa.allowed(tenant_id))',t);
 END LOOP;
END $$;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA fox_billing_qa FROM PUBLIC;
GRANT USAGE ON SCHEMA fox_billing_qa TO fox_cp_api,fox_billing_worker_qa;
GRANT EXECUTE ON FUNCTION fox_billing_qa.allowed(uuid) TO fox_cp_api,fox_billing_worker_qa;
GRANT EXECUTE ON FUNCTION fox_billing_qa.unique_journal(jsonb) TO fox_cp_api,fox_billing_worker_qa;
GRANT SELECT ON ALL TABLES IN SCHEMA fox_billing_qa TO fox_cp_api,fox_billing_worker_qa;
GRANT INSERT ON fox_billing_qa.state,fox_billing_qa.audit,fox_billing_qa.requests TO fox_cp_api,fox_billing_worker_qa;
GRANT UPDATE(revision,data) ON fox_billing_qa.state TO fox_cp_api,fox_billing_worker_qa;
-- Locking authority rows requires UPDATE privilege on one immutable column.
GRANT UPDATE(account_id) ON fox_billing_qa.grants TO fox_cp_api;
GRANT INSERT ON fox_billing_qa.jobs TO fox_billing_worker_qa;
GRANT UPDATE(state,attempt,token,lease_until,due,last_error,observations,provider_reference) ON fox_billing_qa.jobs TO fox_billing_worker_qa;
GRANT INSERT,UPDATE(status) ON fox_billing_qa.provider TO fox_billing_worker_qa;
GRANT INSERT,UPDATE(state,attempt,due,last_error) ON fox_billing_qa.inbox TO fox_billing_worker_qa;
GRANT USAGE ON SCHEMA fox_control TO fox_billing_worker_qa;
GRANT SELECT ON fox_control.deployment,fox_control.accounts,fox_control.memberships,fox_control.tenants TO fox_billing_worker_qa;
