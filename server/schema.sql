CREATE TABLE IF NOT EXISTS babies (
  id UUID PRIMARY KEY,
  name TEXT NOT NULL,
  user_id TEXT NOT NULL,
  born_on DATE,
  created_at TIMESTAMPTZ NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL,
  deleted_at TIMESTAMPTZ
);

CREATE UNIQUE INDEX IF NOT EXISTS babies_one_per_user
  ON babies (user_id)
  WHERE deleted_at IS NULL;

CREATE TABLE IF NOT EXISTS feeding_sessions (
  id UUID PRIMARY KEY,
  baby_id UUID NOT NULL REFERENCES babies (id) ON DELETE CASCADE,
  started_at TIMESTAMPTZ NOT NULL,
  ended_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL,
  deleted_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS feeding_segments (
  id UUID PRIMARY KEY,
  feeding_session_id UUID NOT NULL REFERENCES feeding_sessions (id) ON DELETE CASCADE,
  side TEXT NOT NULL,
  started_at TIMESTAMPTZ NOT NULL,
  ended_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL,
  deleted_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS bottle_feeds (
  id UUID PRIMARY KEY,
  baby_id UUID NOT NULL REFERENCES babies (id) ON DELETE CASCADE,
  milk_type TEXT NOT NULL,
  amount_ml INTEGER,
  fed_at TIMESTAMPTZ NOT NULL,
  pumping_session_id UUID,
  created_at TIMESTAMPTZ NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL,
  deleted_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS diaper_events (
  id UUID PRIMARY KEY,
  baby_id UUID NOT NULL REFERENCES babies (id) ON DELETE CASCADE,
  kind TEXT NOT NULL,
  occurred_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL,
  deleted_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS bath_events (
  id UUID PRIMARY KEY,
  baby_id UUID NOT NULL REFERENCES babies (id) ON DELETE CASCADE,
  occurred_at TIMESTAMPTZ NOT NULL,
  created_by TEXT,
  created_at TIMESTAMPTZ NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL,
  deleted_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS pumping_sessions (
  id UUID PRIMARY KEY,
  baby_id UUID NOT NULL REFERENCES babies (id) ON DELETE CASCADE,
  started_at TIMESTAMPTZ NOT NULL,
  amount_ml INTEGER,
  remaining_ml INTEGER,
  stock_no INTEGER,
  duration_minutes INTEGER,
  side TEXT,
  created_at TIMESTAMPTZ NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL,
  deleted_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS measurements (
  id UUID PRIMARY KEY,
  baby_id UUID NOT NULL REFERENCES babies (id) ON DELETE CASCADE,
  type TEXT NOT NULL,
  value DOUBLE PRECISION NOT NULL,
  unit TEXT NOT NULL,
  measured_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL,
  deleted_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS reminder_rules (
  id UUID PRIMARY KEY,
  baby_id UUID NOT NULL REFERENCES babies (id) ON DELETE CASCADE,
  enabled BOOLEAN NOT NULL,
  delay_minutes INTEGER NOT NULL,
  bottle_ml INTEGER,
  bottle_minutes INTEGER,
  diaper_minutes INTEGER,
  created_at TIMESTAMPTZ NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL,
  deleted_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS solid_foods (
  id UUID PRIMARY KEY,
  baby_id UUID NOT NULL REFERENCES babies (id) ON DELETE CASCADE,
  food TEXT NOT NULL,
  eaten_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL,
  deleted_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS supplements (
  id UUID PRIMARY KEY,
  baby_id UUID NOT NULL REFERENCES babies (id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  given_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL,
  deleted_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS sleep_sessions (
  id UUID PRIMARY KEY,
  baby_id UUID NOT NULL REFERENCES babies (id) ON DELETE CASCADE,
  started_at TIMESTAMPTZ NOT NULL,
  ended_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL,
  deleted_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS temperatures (
  id UUID PRIMARY KEY,
  baby_id UUID NOT NULL REFERENCES babies (id) ON DELETE CASCADE,
  celsius DOUBLE PRECISION NOT NULL,
  measured_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL,
  deleted_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS notes (
  id UUID PRIMARY KEY,
  baby_id UUID NOT NULL REFERENCES babies (id) ON DELETE CASCADE,
  body TEXT NOT NULL,
  noted_at TIMESTAMPTZ NOT NULL,
  is_todo BOOLEAN NOT NULL DEFAULT false,
  done_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL,
  deleted_at TIMESTAMPTZ
);

ALTER TABLE babies ADD COLUMN IF NOT EXISTS born_on DATE;
ALTER TABLE reminder_rules ADD COLUMN IF NOT EXISTS bottle_ml INTEGER;
ALTER TABLE reminder_rules ADD COLUMN IF NOT EXISTS bottle_minutes INTEGER;
ALTER TABLE reminder_rules ADD COLUMN IF NOT EXISTS diaper_minutes INTEGER;
ALTER TABLE reminder_rules ADD COLUMN IF NOT EXISTS diaper_when TEXT;
ALTER TABLE bottle_feeds ADD COLUMN IF NOT EXISTS pumping_session_id UUID;
ALTER TABLE pumping_sessions ADD COLUMN IF NOT EXISTS remaining_ml INTEGER;
ALTER TABLE pumping_sessions ADD COLUMN IF NOT EXISTS stock_no INTEGER;

WITH maxes AS (
  SELECT baby_id, COALESCE(MAX(stock_no), 0) AS mx
  FROM pumping_sessions
  GROUP BY baby_id
),
missing AS (
  SELECT
    p.id,
    p.baby_id,
    ROW_NUMBER() OVER (
      PARTITION BY p.baby_id
      ORDER BY p.started_at ASC, p.created_at ASC, p.id ASC
    ) AS rn
  FROM pumping_sessions p
  WHERE p.stock_no IS NULL
)
UPDATE pumping_sessions p
SET stock_no = m.mx + x.rn
FROM missing x
JOIN maxes m ON m.baby_id = x.baby_id
WHERE p.id = x.id;
ALTER TABLE bottle_feeds ALTER COLUMN amount_ml DROP NOT NULL;
ALTER TABLE notes ADD COLUMN IF NOT EXISTS is_todo BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE notes ADD COLUMN IF NOT EXISTS done_at TIMESTAMPTZ;
ALTER TABLE notes ADD COLUMN IF NOT EXISTS remind_at TIMESTAMPTZ;
ALTER TABLE babies ADD COLUMN IF NOT EXISTS photo_url TEXT;

CREATE TABLE IF NOT EXISTS baby_members (
  id UUID PRIMARY KEY,
  baby_id UUID NOT NULL REFERENCES babies (id) ON DELETE CASCADE,
  user_id TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('owner', 'member', 'guardian')),
  joined_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL,
  deleted_at TIMESTAMPTZ
);

CREATE UNIQUE INDEX IF NOT EXISTS baby_members_one_per_user
  ON baby_members (user_id)
  WHERE deleted_at IS NULL;

CREATE UNIQUE INDEX IF NOT EXISTS baby_members_one_per_baby_user
  ON baby_members (baby_id, user_id)
  WHERE deleted_at IS NULL;

CREATE TABLE IF NOT EXISTS baby_invites (
  id UUID PRIMARY KEY,
  baby_id UUID NOT NULL REFERENCES babies (id) ON DELETE CASCADE,
  invited_email TEXT NOT NULL,
  invited_by TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('pending', 'accepted', 'declined', 'cancelled', 'expired')),
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL,
  responded_at TIMESTAMPTZ
);

CREATE UNIQUE INDEX IF NOT EXISTS baby_invites_one_pending
  ON baby_invites (baby_id, invited_email)
  WHERE status = 'pending';

CREATE TABLE IF NOT EXISTS auth_sessions (
  id UUID PRIMARY KEY,
  token_hash TEXT NOT NULL UNIQUE,
  user_id TEXT NOT NULL,
  email TEXT NOT NULL DEFAULT '',
  name TEXT NOT NULL DEFAULT '',
  picture TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  last_used_at TIMESTAMPTZ NOT NULL,
  revoked_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS auth_sessions_user
  ON auth_sessions (user_id)
  WHERE revoked_at IS NULL;

CREATE TABLE IF NOT EXISTS user_profiles (
  user_id TEXT PRIMARY KEY,
  email TEXT NOT NULL DEFAULT '',
  name TEXT NOT NULL DEFAULT '',
  picture TEXT NOT NULL DEFAULT '',
  updated_at TIMESTAMPTZ NOT NULL
);

ALTER TABLE baby_members DROP CONSTRAINT IF EXISTS baby_members_role_check;
ALTER TABLE baby_members ADD CONSTRAINT baby_members_role_check CHECK (role IN ('owner', 'member', 'guardian'));

ALTER TABLE baby_invites ADD COLUMN IF NOT EXISTS role TEXT NOT NULL DEFAULT 'member';
ALTER TABLE baby_invites DROP CONSTRAINT IF EXISTS baby_invites_role_check;
ALTER TABLE baby_invites ADD CONSTRAINT baby_invites_role_check CHECK (role IN ('member', 'guardian'));

ALTER TABLE feeding_sessions ADD COLUMN IF NOT EXISTS created_by TEXT;
ALTER TABLE bottle_feeds ADD COLUMN IF NOT EXISTS created_by TEXT;
ALTER TABLE diaper_events ADD COLUMN IF NOT EXISTS created_by TEXT;
ALTER TABLE pumping_sessions ADD COLUMN IF NOT EXISTS created_by TEXT;
ALTER TABLE measurements ADD COLUMN IF NOT EXISTS created_by TEXT;
ALTER TABLE solid_foods ADD COLUMN IF NOT EXISTS created_by TEXT;
ALTER TABLE supplements ADD COLUMN IF NOT EXISTS created_by TEXT;
ALTER TABLE sleep_sessions ADD COLUMN IF NOT EXISTS created_by TEXT;
ALTER TABLE temperatures ADD COLUMN IF NOT EXISTS created_by TEXT;
ALTER TABLE notes ADD COLUMN IF NOT EXISTS created_by TEXT;
ALTER TABLE baby_members ADD COLUMN IF NOT EXISTS album_access BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE baby_members ADD COLUMN IF NOT EXISTS album_granted_at TIMESTAMPTZ;
ALTER TABLE baby_members ADD COLUMN IF NOT EXISTS album_granted_by TEXT;

CREATE TABLE IF NOT EXISTS album_photos (
  id UUID PRIMARY KEY,
  baby_id UUID NOT NULL REFERENCES babies (id) ON DELETE CASCADE,
  created_by TEXT NOT NULL,
  taken_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL,
  deleted_at TIMESTAMPTZ,
  mime_type TEXT NOT NULL,
  byte_size INTEGER NOT NULL,
  width INTEGER,
  height INTEGER
);

CREATE INDEX IF NOT EXISTS album_photos_baby_taken
  ON album_photos (baby_id, taken_at DESC)
  WHERE deleted_at IS NULL;

CREATE TABLE IF NOT EXISTS exercise_items (
  id UUID PRIMARY KEY,
  baby_id UUID NOT NULL REFERENCES babies (id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  duration_minutes INTEGER NOT NULL,
  started_at TIMESTAMPTZ,
  created_by TEXT,
  created_at TIMESTAMPTZ NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL,
  deleted_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS exercise_items_baby
  ON exercise_items (baby_id, created_at)
  WHERE deleted_at IS NULL;

CREATE TABLE IF NOT EXISTS exercise_sessions (
  id UUID PRIMARY KEY,
  baby_id UUID NOT NULL REFERENCES babies (id) ON DELETE CASCADE,
  exercise_item_id UUID NOT NULL,
  title TEXT NOT NULL,
  duration_minutes INTEGER NOT NULL,
  started_at TIMESTAMPTZ NOT NULL,
  ended_at TIMESTAMPTZ,
  created_by TEXT,
  created_at TIMESTAMPTZ NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL,
  deleted_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS exercise_sessions_baby
  ON exercise_sessions (baby_id, started_at DESC)
  WHERE deleted_at IS NULL;

CREATE TABLE IF NOT EXISTS watch_pair_codes (
  id UUID PRIMARY KEY,
  code_hash TEXT NOT NULL,
  poll_token_hash TEXT NOT NULL UNIQUE,
  started_ip TEXT NOT NULL DEFAULT '',
  user_id TEXT,
  status TEXT NOT NULL CHECK (status IN ('pending', 'confirmed', 'consumed', 'expired')),
  created_at TIMESTAMPTZ NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  confirmed_at TIMESTAMPTZ
);

CREATE UNIQUE INDEX IF NOT EXISTS watch_pair_codes_pending_code
  ON watch_pair_codes (code_hash)
  WHERE status = 'pending';
