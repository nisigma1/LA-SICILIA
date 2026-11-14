-- Explicit disposable QA billing contract1->2 only; no financial/history rewrite.
ALTER TABLE fox_billing_qa.jobs DROP CONSTRAINT jobs_kind_check;
ALTER TABLE fox_billing_qa.jobs ADD CONSTRAINT jobs_kind_check CHECK(kind IN('RENEW','COLLECT','RECONCILE'));
ALTER TABLE fox_billing_qa.jobs ADD COLUMN observations integer NOT NULL DEFAULT 0 CHECK(observations BETWEEN 0 AND 32);
ALTER TABLE fox_billing_qa.jobs ADD COLUMN provider_reference text;
ALTER TABLE fox_billing_qa.jobs DROP CONSTRAINT jobs_check;
ALTER TABLE fox_billing_qa.jobs ADD CONSTRAINT jobs_check CHECK((state='LEASED' AND token IS NOT NULL AND lease_until IS NOT NULL) OR (state<>'LEASED' AND token IS NULL AND lease_until IS NULL));
GRANT UPDATE(observations,provider_reference) ON fox_billing_qa.jobs TO fox_billing_worker_qa;
CREATE OR REPLACE FUNCTION fox_billing_qa.protect_state() RETURNS trigger LANGUAGE plpgsql AS $$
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
DROP TRIGGER billing_state_guard ON fox_billing_qa.state;
CREATE TRIGGER billing_state_guard BEFORE INSERT OR UPDATE OR DELETE ON fox_billing_qa.state FOR EACH ROW EXECUTE FUNCTION fox_billing_qa.protect_state();

CREATE FUNCTION fox_billing_qa.unique_journal(value jsonb) RETURNS boolean LANGUAGE sql IMMUTABLE AS $$
 SELECT count(*)=count(DISTINCT j->>'id') FROM jsonb_array_elements(value->'journal') j
$$;
REVOKE ALL ON FUNCTION fox_billing_qa.unique_journal(jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION fox_billing_qa.unique_journal(jsonb) TO fox_cp_api,fox_billing_worker_qa;
ALTER TABLE fox_billing_qa.state ADD CONSTRAINT state_journal_unique CHECK(fox_billing_qa.unique_journal(data));
ALTER TABLE fox_billing_qa.contract DROP CONSTRAINT contract_version_check;
