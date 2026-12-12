-- PostgreSQL 17. One transaction, safe to run on startup under concurrent deploys.
BEGIN;
SELECT pg_advisory_xact_lock(hashtext('folio-ops.growth.001'));
CREATE SCHEMA IF NOT EXISTS growth;

CREATE TABLE IF NOT EXISTS growth.work_licenses (
  work_slug text PRIMARY KEY CHECK (work_slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  work_title text NOT NULL CHECK (btrim(work_title) <> ''),
  licensor_name text,
  legal_ticket_no text,
  license_status text NOT NULL DEFAULT 'UNCONTACTED' CHECK (license_status IN
    ('UNCONTACTED','NEGOTIATING','CONTRACTING','LICENSED_ORGANIC','LICENSED_COMMERCIAL')),
  authorized_edition text,
  valid_until timestamptz,
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  updated_by text NOT NULL DEFAULT 'system',
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS licenses_by_status ON growth.work_licenses(license_status,valid_until);

CREATE TABLE IF NOT EXISTS growth.license_history (
  work_slug text NOT NULL REFERENCES growth.work_licenses(work_slug),
  version integer NOT NULL, snapshot jsonb NOT NULL,
  recorded_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (work_slug,version)
);
CREATE OR REPLACE FUNCTION growth.record_license() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    NEW.version := OLD.version + 1;
    NEW.updated_at := clock_timestamp();
  END IF;
  RETURN NEW;
END $$;
CREATE OR REPLACE FUNCTION growth.archive_license() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO growth.license_history(work_slug,version,snapshot)
    VALUES (NEW.work_slug,NEW.version,to_jsonb(NEW));
  RETURN NULL;
END $$;
CREATE OR REPLACE TRIGGER license_revision BEFORE UPDATE ON growth.work_licenses
  FOR EACH ROW EXECUTE FUNCTION growth.record_license();
CREATE OR REPLACE TRIGGER license_snapshot AFTER INSERT OR UPDATE ON growth.work_licenses
  FOR EACH ROW EXECUTE FUNCTION growth.archive_license();

CREATE TABLE IF NOT EXISTS growth.packs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  title text NOT NULL CHECK (btrim(title)<>''),
  work_slug text NOT NULL REFERENCES growth.work_licenses(work_slug),
  chapter_slug text NOT NULL CHECK (chapter_slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  episode integer NOT NULL CHECK (episode > 0),
  character_slug text NOT NULL, character_name text NOT NULL,
  selected_provider text NOT NULL CHECK (selected_provider IN ('openai','gemini')),
  selected_model text NOT NULL CHECK (btrim(selected_model)<>''),
  hook_prompt text NOT NULL CHECK (length(btrim(hook_prompt)) BETWEEN 1 AND 600),
  pi_session_id text NOT NULL CHECK (btrim(pi_session_id)<>''),
  status text NOT NULL DEFAULT 'DRAFT' CHECK (status IN ('DRAFT','APPROVED','PUBLISHED','ARCHIVED')),
  version integer NOT NULL DEFAULT 1 CHECK (version>0),
  created_at timestamptz NOT NULL DEFAULT now(),
  published_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS packs_by_work ON growth.packs(work_slug,chapter_slug,created_at DESC);
CREATE INDEX IF NOT EXISTS packs_by_session ON growth.packs(pi_session_id,created_at DESC);
CREATE INDEX IF NOT EXISTS packs_by_queue ON growth.packs(status,created_at DESC);
CREATE INDEX IF NOT EXISTS packs_by_publication ON growth.packs(published_at DESC) WHERE published_at IS NOT NULL;

CREATE TABLE IF NOT EXISTS growth.assets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  pack_id uuid NOT NULL REFERENCES growth.packs(id) ON DELETE CASCADE,
  slot text NOT NULL CHECK (slot IN ('slide_1_meme','slide_2_chat','social_copy')),
  channel text NOT NULL CHECK (channel IN ('xiaohongshu','bilibili','community','tieba')),
  media_url text, copy_title text, copy_body text, prompt_used text,
  copyright_status text NOT NULL DEFAULT 'PENDING' CHECK (copyright_status IN ('PENDING','PASS','REVIEW','BLOCK')),
  copyright_score numeric(5,2) CHECK (copyright_score BETWEEN 0 AND 100),
  copyright_report jsonb, copyright_mock boolean NOT NULL DEFAULT false,
  scan_id uuid, scan_started_at timestamptz, checked_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(pack_id,channel,slot),
  CHECK (CASE WHEN slot='social_copy' THEN copy_title IS NOT NULL AND copy_body IS NOT NULL
              ELSE media_url IS NOT NULL END)
);
CREATE UNIQUE INDEX IF NOT EXISTS assets_scan_id ON growth.assets(scan_id) WHERE scan_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS assets_scan_queue ON growth.assets(copyright_status,scan_started_at,created_at)
  WHERE slot<>'social_copy';

CREATE TABLE IF NOT EXISTS growth.pack_links (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  pack_id uuid NOT NULL UNIQUE REFERENCES growth.packs(id) ON DELETE CASCADE,
  channel text NOT NULL CHECK (channel IN ('xiaohongshu','bilibili','community','tieba')),
  utm_campaign text NOT NULL, utm_content text NOT NULL UNIQUE CHECK (utm_content=pack_id::text),
  target_url text NOT NULL, external_post_url text,
  clicks integer NOT NULL DEFAULT 0,
  guest_turn1_users integer NOT NULL DEFAULT 0,
  guest_turn2_users integer NOT NULL DEFAULT 0,
  registered_users integer NOT NULL DEFAULT 0,
  synced_at timestamptz, updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (clicks >= guest_turn1_users AND guest_turn1_users >= guest_turn2_users
    AND guest_turn2_users >= registered_users AND registered_users >= 0)
);
CREATE INDEX IF NOT EXISTS links_by_campaign ON growth.pack_links(channel,utm_campaign);

CREATE TABLE IF NOT EXISTS growth.approvals (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), session_id text NOT NULL,
  preview jsonb NOT NULL CHECK (jsonb_typeof(preview)='object'),
  expires_at timestamptz NOT NULL, confirmed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS approvals_pending ON growth.approvals(session_id,expires_at) WHERE confirmed_at IS NULL;
COMMIT;
