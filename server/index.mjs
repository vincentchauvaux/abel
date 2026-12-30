import { createServer } from 'node:http';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import dns from 'node:dns';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

// Google refuse parfois les certificats OAuth en IPv6 depuis le VPS (403).
dns.setDefaultResultOrder('ipv4first');

import { OAuth2Client } from 'google-auth-library';
import pg from 'pg';

import { dailyHoroscope } from './horoscope.mjs';
import {
  albumConfigured,
  handleAlbumAccess,
  handleAlbumDelete,
  handleAlbumDownload,
  handleAlbumGet,
  handleAlbumPrepare,
  handleAlbumUpload,
  sendJpeg,
  wipeAlbumFiles,
} from './album.mjs';
import {
  handleWatchPairConfirm,
  handleWatchPairStart,
  handleWatchPairStatus,
} from './watch-pair.mjs';

const root = dirname(fileURLToPath(import.meta.url));
const envFile = join(root, '.env');
if (existsSync(envFile)) {
  for (const line of readFileSync(envFile, 'utf8').split('\n')) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq < 1) continue;
    const key = trimmed.slice(0, eq).trim();
    const value = trimmed.slice(eq + 1).trim();
    if (!process.env[key]) process.env[key] = value;
  }
}

const PORT = Number(process.env.PORT || 3030);
const DATABASE_URL = process.env.DATABASE_URL;
const GOOGLE_CLIENT_ID = process.env.GOOGLE_CLIENT_ID;
const ALLOWED_ORIGINS = new Set([
  'https://mimom.be',
  'https://www.mimom.be',
  'https://vincentchauvaux.github.io',
  'http://localhost:5173',
  'http://127.0.0.1:5173',
]);

if (!DATABASE_URL || !GOOGLE_CLIENT_ID) {
  console.error('DATABASE_URL et GOOGLE_CLIENT_ID sont requis');
  process.exit(1);
}

const google = new OAuth2Client(GOOGLE_CLIENT_ID);
const pool = new pg.Pool({ connectionString: DATABASE_URL, max: 8 });

const TABLES = {
  babies: {
    sql: 'babies',
    fields: {
      id: 'id',
      name: 'name',
      userId: 'user_id',
      bornOn: 'born_on',
      photoUrl: 'photo_url',
      createdAt: 'created_at',
      updatedAt: 'updated_at',
      deletedAt: 'deleted_at',
    },
  },
  feedingSessions: {
    sql: 'feeding_sessions',
    fields: {
      id: 'id',
      babyId: 'baby_id',
      startedAt: 'started_at',
      endedAt: 'ended_at',
      createdBy: 'created_by',
      createdAt: 'created_at',
      updatedAt: 'updated_at',
      deletedAt: 'deleted_at',
    },
  },
  feedingSegments: {
    sql: 'feeding_segments',
    fields: {
      id: 'id',
      feedingSessionId: 'feeding_session_id',
      side: 'side',
      startedAt: 'started_at',
      endedAt: 'ended_at',
      createdAt: 'created_at',
      updatedAt: 'updated_at',
      deletedAt: 'deleted_at',
    },
  },
  bottleFeeds: {
    sql: 'bottle_feeds',
    fields: {
      id: 'id',
      babyId: 'baby_id',
      milkType: 'milk_type',
      amountMl: 'amount_ml',
      fedAt: 'fed_at',
      pumpingSessionId: 'pumping_session_id',
      createdBy: 'created_by',
      createdAt: 'created_at',
      updatedAt: 'updated_at',
      deletedAt: 'deleted_at',
    },
  },
  diaperEvents: {
    sql: 'diaper_events',
    fields: {
      id: 'id',
      babyId: 'baby_id',
      kind: 'kind',
      occurredAt: 'occurred_at',
      createdBy: 'created_by',
      createdAt: 'created_at',
      updatedAt: 'updated_at',
      deletedAt: 'deleted_at',
    },
  },
  bathEvents: {
    sql: 'bath_events',
    fields: {
      id: 'id',
      babyId: 'baby_id',
      occurredAt: 'occurred_at',
      createdBy: 'created_by',
      createdAt: 'created_at',
      updatedAt: 'updated_at',
      deletedAt: 'deleted_at',
    },
  },
  pumpingSessions: {
    sql: 'pumping_sessions',
    fields: {
      id: 'id',
      babyId: 'baby_id',
      startedAt: 'started_at',
      amountMl: 'amount_ml',
      remainingMl: 'remaining_ml',
      stockNo: 'stock_no',
      durationMinutes: 'duration_minutes',
      side: 'side',
      createdBy: 'created_by',
      createdAt: 'created_at',
      updatedAt: 'updated_at',
      deletedAt: 'deleted_at',
    },
  },
  measurements: {
    sql: 'measurements',
    fields: {
      id: 'id',
      babyId: 'baby_id',
      type: 'type',
      value: 'value',
      unit: 'unit',
      measuredAt: 'measured_at',
      createdBy: 'created_by',
      createdAt: 'created_at',
      updatedAt: 'updated_at',
      deletedAt: 'deleted_at',
    },
  },
  reminderRules: {
    sql: 'reminder_rules',
    fields: {
      id: 'id',
      babyId: 'baby_id',
      enabled: 'enabled',
      delayMinutes: 'delay_minutes',
      bottleMl: 'bottle_ml',
      bottleMinutes: 'bottle_minutes',
      diaperMinutes: 'diaper_minutes',
      diaperWhen: 'diaper_when',
      createdAt: 'created_at',
      updatedAt: 'updated_at',
      deletedAt: 'deleted_at',
    },
  },
  solidFoods: {
    sql: 'solid_foods',
    fields: {
      id: 'id',
      babyId: 'baby_id',
      food: 'food',
      eatenAt: 'eaten_at',
      createdBy: 'created_by',
      createdAt: 'created_at',
      updatedAt: 'updated_at',
      deletedAt: 'deleted_at',
    },
  },
  supplements: {
    sql: 'supplements',
    fields: {
      id: 'id',
      babyId: 'baby_id',
      name: 'name',
      givenAt: 'given_at',
      createdBy: 'created_by',
      createdAt: 'created_at',
      updatedAt: 'updated_at',
      deletedAt: 'deleted_at',
    },
  },
  sleepSessions: {
    sql: 'sleep_sessions',
    fields: {
      id: 'id',
      babyId: 'baby_id',
      startedAt: 'started_at',
      endedAt: 'ended_at',
      createdBy: 'created_by',
      createdAt: 'created_at',
      updatedAt: 'updated_at',
      deletedAt: 'deleted_at',
    },
  },
  temperatures: {
    sql: 'temperatures',
    fields: {
      id: 'id',
      babyId: 'baby_id',
      celsius: 'celsius',
      measuredAt: 'measured_at',
      createdBy: 'created_by',
      createdAt: 'created_at',
      updatedAt: 'updated_at',
      deletedAt: 'deleted_at',
    },
  },
  notes: {
    sql: 'notes',
    fields: {
      id: 'id',
      babyId: 'baby_id',
      body: 'body',
      notedAt: 'noted_at',
      isTodo: 'is_todo',
      doneAt: 'done_at',
      remindAt: 'remind_at',
      createdBy: 'created_by',
      createdAt: 'created_at',
      updatedAt: 'updated_at',
      deletedAt: 'deleted_at',
    },
  },
  exerciseItems: {
    sql: 'exercise_items',
    fields: {
      id: 'id',
      babyId: 'baby_id',
      title: 'title',
      durationMinutes: 'duration_minutes',
      startedAt: 'started_at',
      createdBy: 'created_by',
      createdAt: 'created_at',
      updatedAt: 'updated_at',
      deletedAt: 'deleted_at',
    },
  },
  exerciseSessions: {
    sql: 'exercise_sessions',
    fields: {
      id: 'id',
      babyId: 'baby_id',
      exerciseItemId: 'exercise_item_id',
      title: 'title',
      durationMinutes: 'duration_minutes',
      startedAt: 'started_at',
      endedAt: 'ended_at',
      createdBy: 'created_by',
      createdAt: 'created_at',
      updatedAt: 'updated_at',
      deletedAt: 'deleted_at',
    },
  },
};

const PUSH_ORDER = [
  'babies',
  'feedingSessions',
  'feedingSegments',
  'bottleFeeds',
  'diaperEvents',
  'bathEvents',
  'pumpingSessions',
  'measurements',
  'reminderRules',
  'solidFoods',
  'supplements',
  'sleepSessions',
  'temperatures',
  'notes',
  'exerciseItems',
  'exerciseSessions',
];

function dateOnly(value) {
  if (value == null) return null;
  if (typeof value === 'string') return value.slice(0, 10);
  if (value instanceof Date) {
    const y = value.getUTCFullYear();
    const m = String(value.getUTCMonth() + 1).padStart(2, '0');
    const d = String(value.getUTCDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }
  return null;
}

function toRow(fields, record) {
  const row = {};
  for (const [camel, sql] of Object.entries(fields)) {
    let value = record[camel];
    if (value === undefined) continue;
    if (sql === 'born_on') {
      row[sql] = value ? String(value).slice(0, 10) : null;
      continue;
    }
    if (typeof value === 'string' && (sql.endsWith('_at') || sql === 'created_at')) {
      value = value ? new Date(value) : null;
    }
    row[sql] = value ?? null;
  }
  return row;
}

function fromRow(fields, pgRow) {
  const record = { syncStatus: 'synced' };
  for (const [camel, sql] of Object.entries(fields)) {
    const value = pgRow[sql];
    if (sql === 'born_on') {
      record[camel] = dateOnly(value);
    } else {
      record[camel] = value instanceof Date ? value.toISOString() : value;
    }
  }
  return record;
}

function cors(req, res) {
  const origin = req.headers.origin;
  if (origin && ALLOWED_ORIGINS.has(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PATCH, DELETE, OPTIONS');
    res.setHeader('Access-Control-Expose-Headers', 'X-Photo-Taken-At');
  }
}

const RATE_LIMITS = {
  horoscope: { max: 40, windowMs: 60_000 },
  sync: { max: 120, windowMs: 60_000 },
  account: { max: 5, windowMs: 60_000 },
  sharing: { max: 60, windowMs: 60_000 },
  invites: { max: 10, windowMs: 3_600_000 },
  session: { max: 30, windowMs: 15 * 60 * 1000 },
  album: { max: 240, windowMs: 60_000 },
  album_upload: { max: 20, windowMs: 60_000 },
  watch_pair: { max: 30, windowMs: 15 * 60 * 1000 },
};

const SESSION_TTL_MS = 90 * 24 * 60 * 60 * 1000;
const MAX_SESSIONS_PER_USER = 8;

const MAX_COPARENTS = 1;
const MAX_GUARDIANS = 5;
const INVITE_TTL_MS = 7 * 24 * 60 * 60 * 1000;

const rateBuckets = new Map();

function clientIp(req) {
  const fwd = req.headers['x-forwarded-for'];
  if (typeof fwd === 'string') return fwd.split(',')[0].trim();
  return req.socket?.remoteAddress || 'unknown';
}

function overRateLimit(req, route) {
  const cfg = RATE_LIMITS[route];
  if (!cfg) return false;
  const key = `${clientIp(req)}:${route}`;
  const now = Date.now();
  let bucket = rateBuckets.get(key);
  if (!bucket || now > bucket.reset) {
    bucket = { count: 0, reset: now + cfg.windowMs };
  }
  bucket.count += 1;
  rateBuckets.set(key, bucket);
  return bucket.count > cfg.max;
}

function securityHeaders(res) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'geolocation=(), microphone=(), camera=()');
  res.setHeader('Cache-Control', 'no-store');
}

function bearerToken(req) {
  const header = req.headers.authorization || '';
  return header.startsWith('Bearer ') ? header.slice(7) : '';
}

function looksLikeJwt(token) {
  return token.split('.').length === 3;
}

function hashToken(token) {
  return createHash('sha256').update(token).digest('hex');
}

async function verifyGoogleIdToken(token) {
  const ticket = await google.verifyIdToken({ idToken: token, audience: GOOGLE_CLIENT_ID });
  const payload = ticket.getPayload();
  if (!payload?.sub) return null;
  return {
    sub: payload.sub,
    email: payload.email || '',
    name: payload.name || payload.email || '',
    picture: payload.picture || '',
  };
}

async function verifyAbelSession(token) {
  const hash = hashToken(token);
  const { rows } = await pool.query(
    `SELECT user_id, email, name, picture, expires_at, last_used_at, revoked_at
     FROM auth_sessions WHERE token_hash = $1`,
    [hash],
  );
  const row = rows[0];
  if (!row || row.revoked_at) return null;
  const now = Date.now();
  if (new Date(row.expires_at).getTime() <= now) return null;

  const lastUsed = new Date(row.last_used_at).getTime();
  const expiresAt = new Date(row.expires_at).getTime();
  const needTouch = now - lastUsed > 60 * 60 * 1000;
  const needExtend = expiresAt - now < SESSION_TTL_MS / 2;
  if (needTouch || needExtend) {
    const nextExp = needExtend ? new Date(now + SESSION_TTL_MS) : row.expires_at;
    await pool.query(
      `UPDATE auth_sessions SET last_used_at = NOW(), expires_at = $2 WHERE token_hash = $1`,
      [hash, nextExp],
    );
  }
  return {
    sub: row.user_id,
    email: row.email || '',
    name: row.name || '',
    picture: row.picture || '',
  };
}

async function createAbelSession(user) {
  const token = randomBytes(32).toString('base64url');
  const now = new Date();
  const expiresAt = new Date(now.getTime() + SESSION_TTL_MS);
  await pool.query(
    `INSERT INTO auth_sessions (id, token_hash, user_id, email, name, picture, created_at, expires_at, last_used_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $7)`,
    [
      randomUUID(),
      hashToken(token),
      user.sub,
      user.email || '',
      user.name || '',
      user.picture || '',
      now,
      expiresAt,
    ],
  );
  await pool.query(
    `WITH keep AS (
       SELECT id FROM auth_sessions
       WHERE user_id = $1 AND revoked_at IS NULL
       ORDER BY last_used_at DESC
       LIMIT $2
     )
     UPDATE auth_sessions SET revoked_at = NOW()
     WHERE user_id = $1 AND revoked_at IS NULL AND id NOT IN (SELECT id FROM keep)`,
    [user.sub, MAX_SESSIONS_PER_USER],
  );
  return { token, expiresAt: expiresAt.toISOString() };
}

async function revokeAbelSession(token) {
  if (!token) return;
  await pool.query(
    `UPDATE auth_sessions SET revoked_at = NOW() WHERE token_hash = $1 AND revoked_at IS NULL`,
    [hashToken(token)],
  );
}

async function verifyUser(req) {
  const token = bearerToken(req);
  if (!token) return null;
  if (!looksLikeJwt(token)) {
    return verifyAbelSession(token);
  }
  try {
    const payload = await verifyGoogleIdToken(token);
    if (!payload) return null;
    return {
      sub: payload.sub,
      email: payload.email,
      name: payload.name || '',
      picture: payload.picture || '',
    };
  } catch {
    return null;
  }
}

async function readBody(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 2_000_000) throw new Error('too_large');
    chunks.push(chunk);
  }
  if (!chunks.length) return {};
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

async function upsert(client, sqlTable, row) {
  const cols = Object.keys(row);
  const vals = cols.map((_, i) => `$${i + 1}`);
  const updates = cols
    .filter((c) => c !== 'id')
    .map((c) =>
      c === 'created_by'
        ? `${c} = COALESCE(${sqlTable}.${c}, EXCLUDED.${c})`
        : `${c} = EXCLUDED.${c}`,
    );
  await client.query(
    `INSERT INTO ${sqlTable} (${cols.join(', ')}) VALUES (${vals.join(', ')})
     ON CONFLICT (id) DO UPDATE SET ${updates.join(', ')}
     WHERE ${sqlTable}.updated_at <= EXCLUDED.updated_at`,
    cols.map((c) => row[c]),
  );
}

async function canonicalBabyId(client, sub) {
  const { rows } = await client.query(
    `SELECT id FROM babies WHERE user_id = $1 AND deleted_at IS NULL ORDER BY created_at ASC LIMIT 1`,
    [sub],
  );
  return rows[0]?.id ?? null;
}

function normalizeEmail(email) {
  return (email || '').trim().toLowerCase();
}

async function upsertUserProfile(db, user) {
  if (!user?.sub) return;
  await db.query(
    `INSERT INTO user_profiles (user_id, email, name, picture, updated_at)
     VALUES ($1, $2, $3, $4, NOW())
     ON CONFLICT (user_id) DO UPDATE SET
       email = CASE WHEN EXCLUDED.email <> '' THEN EXCLUDED.email ELSE user_profiles.email END,
       name = CASE WHEN EXCLUDED.name <> '' THEN EXCLUDED.name ELSE user_profiles.name END,
       picture = CASE WHEN EXCLUDED.picture <> '' THEN EXCLUDED.picture ELSE user_profiles.picture END,
       updated_at = NOW()`,
    [user.sub, normalizeEmail(user.email), user.name || '', user.picture || ''],
  );
}

async function ensureOwnerMembership(client, babyId, sub, ts = new Date().toISOString()) {
  const { rows } = await client.query(
    `SELECT id FROM baby_members
     WHERE baby_id = $1 AND user_id = $2 AND deleted_at IS NULL`,
    [babyId, sub],
  );
  if (rows.length) return;
  await client.query(
    `INSERT INTO baby_members (id, baby_id, user_id, role, joined_at, created_at)
     VALUES ($1, $2, $3, 'owner', $4, $4)`,
    [randomUUID(), babyId, sub, ts],
  );
}

async function resolveBabyAccess(client, user) {
  const { rows } = await client.query(
    `SELECT m.baby_id, m.role, m.album_access FROM baby_members m
     JOIN babies b ON b.id = m.baby_id AND b.deleted_at IS NULL
     WHERE m.user_id = $1 AND m.deleted_at IS NULL
     ORDER BY m.joined_at ASC LIMIT 1`,
    [user.sub],
  );
  if (rows[0]) {
    return {
      babyId: rows[0].baby_id,
      role: rows[0].role,
      albumAccess: rows[0].role === 'owner' || Boolean(rows[0].album_access),
    };
  }
  const babyId = await canonicalBabyId(client, user.sub);
  if (!babyId) return { babyId: null, role: null, albumAccess: false };
  await ensureOwnerMembership(client, babyId, user.sub);
  return { babyId, role: 'owner', albumAccess: true };
}

async function countMembersByRole(client, babyId, role) {
  const { rows } = await client.query(
    `SELECT COUNT(*)::int AS n FROM baby_members
     WHERE baby_id = $1 AND role = $2 AND deleted_at IS NULL`,
    [babyId, role],
  );
  return rows[0]?.n ?? 0;
}

async function countPendingInvitesByRole(client, babyId, role) {
  const { rows } = await client.query(
    `SELECT COUNT(*)::int AS n FROM baby_invites
     WHERE baby_id = $1 AND role = $2 AND status = 'pending' AND expires_at > NOW()`,
    [babyId, role],
  );
  return rows[0]?.n ?? 0;
}

function parseInviteRole(value) {
  if (value === 'guardian' || value === 'member') return value;
  return null;
}

function memberRoleLabel(role, isYou) {
  if (isYou) return 'Vous';
  if (role === 'owner') return 'Propriétaire';
  if (role === 'guardian') return 'Gardien';
  return 'Co-parent';
}

function canManageSharing(role) {
  return role === 'owner' || role === 'member';
}

async function expirePendingInvites(client) {
  const ts = new Date().toISOString();
  await client.query(
    `UPDATE baby_invites SET status = 'expired', responded_at = $1
     WHERE status = 'pending' AND expires_at < $1`,
    [ts],
  );
}

async function userOwnsNonPlaceholderBaby(client, sub) {
  const { rows } = await client.query(
    `SELECT name, born_on FROM babies WHERE user_id = $1 AND deleted_at IS NULL LIMIT 1`,
    [sub],
  );
  if (!rows[0]) return false;
  const name = (rows[0].name || '').trim();
  return Boolean(rows[0].born_on) || (name !== 'Bébé' && name !== '');
}

async function getBabyName(client, babyId) {
  const { rows } = await client.query(`SELECT name FROM babies WHERE id = $1 AND deleted_at IS NULL`, [babyId]);
  return rows[0]?.name ?? 'Bébé';
}

async function handleProfilePush(user, body) {
  const name = typeof body?.name === 'string' ? body.name.trim() : '';
  const picture = typeof body?.picture === 'string' ? body.picture.trim() : '';
  if (!name && !picture) {
    return { status: 400, body: { error: 'invalid' } };
  }
  await upsertUserProfile(pool, {
    sub: user.sub,
    email: user.email || '',
    name: name || user.name || '',
    picture: picture || user.picture || '',
  });
  if (name || picture) {
    await pool.query(
      `UPDATE auth_sessions
       SET name = CASE WHEN $2 <> '' THEN $2 ELSE name END,
           picture = CASE WHEN $3 <> '' THEN $3 ELSE picture END
       WHERE user_id = $1 AND revoked_at IS NULL`,
      [user.sub, name, picture],
    );
  }
  return { status: 200, body: { ok: true } };
}

async function handleSharingGet(user) {
  const client = await pool.connect();
  try {
    await expirePendingInvites(client);
    await upsertUserProfile(client, user);
    const access = await resolveBabyAccess(client, user);
    const email = normalizeEmail(user.email);
    const received = email
      ? (
          await client.query(
            `SELECT i.id, i.baby_id, i.expires_at, i.role, b.name AS baby_name
             FROM baby_invites i
             JOIN babies b ON b.id = i.baby_id AND b.deleted_at IS NULL
             WHERE i.invited_email = $1 AND i.status = 'pending' AND i.expires_at > NOW()
             ORDER BY i.created_at DESC`,
            [email],
          )
        ).rows.map((row) => ({
          id: row.id,
          babyName: row.baby_name,
          role: row.role === 'guardian' ? 'guardian' : 'member',
          expiresAt: row.expires_at instanceof Date ? row.expires_at.toISOString() : row.expires_at,
        }))
      : [];

    if (!access.babyId) {
      return {
        babyId: null,
        babyName: null,
        role: null,
        members: [],
        sentInvites: [],
        receivedInvites: received,
        pendingInvitesCount: received.length,
      };
    }

    const babyName = await getBabyName(client, access.babyId);
    const members = (
      await client.query(
        `SELECT m.role, m.user_id, m.album_access,
            COALESCE(NULLIF(p.email, ''), NULLIF(s.email, ''), CASE WHEN m.role IN ('member', 'guardian') THEN NULLIF(inv.invited_email, '') END, '') AS email,
            COALESCE(NULLIF(p.name, ''), NULLIF(s.name, ''), '') AS name,
            COALESCE(NULLIF(p.picture, ''), NULLIF(s.picture, ''), '') AS picture
         FROM baby_members m
         LEFT JOIN user_profiles p ON p.user_id = m.user_id
         LEFT JOIN LATERAL (
           SELECT email, name, picture FROM auth_sessions
           WHERE user_id = m.user_id AND revoked_at IS NULL
           ORDER BY last_used_at DESC
           LIMIT 1
         ) s ON true
         LEFT JOIN LATERAL (
           SELECT invited_email FROM baby_invites
           WHERE baby_id = m.baby_id AND status = 'accepted'
           ORDER BY responded_at DESC NULLS LAST
           LIMIT 1
         ) inv ON true
         WHERE m.baby_id = $1 AND m.deleted_at IS NULL
         ORDER BY m.joined_at ASC`,
        [access.babyId],
      )
    ).rows.map((row) => ({
      role: row.role,
      userId: row.user_id,
      isYou: row.user_id === user.sub,
      email: row.email || '',
      name: row.name || '',
      picture: row.picture || '',
      label: memberRoleLabel(row.role, row.user_id === user.sub),
      albumAccess: row.role === 'owner' || Boolean(row.album_access),
    }));

    const sentInvites = (
      await client.query(
        `SELECT id, invited_email, status, expires_at, role FROM baby_invites
         WHERE baby_id = $1 AND status IN ('pending', 'accepted', 'declined', 'cancelled', 'expired')
         ORDER BY created_at DESC LIMIT 20`,
        [access.babyId],
      )
    ).rows.map((row) => ({
      id: row.id,
      email: row.invited_email,
      status: row.status,
      role: row.role === 'guardian' ? 'guardian' : 'member',
      expiresAt: row.expires_at instanceof Date ? row.expires_at.toISOString() : row.expires_at,
    }));

    return {
      babyId: access.babyId,
      babyName,
      role: access.role,
      members,
      sentInvites,
      receivedInvites: received,
      pendingInvitesCount: received.length,
    };
  } finally {
    client.release();
  }
}

async function handleInviteCreate(user, body) {
  const invitedEmail = normalizeEmail(body?.email);
  if (!invitedEmail || !invitedEmail.includes('@')) {
    return { status: 400, body: { error: 'invalid_email' } };
  }
  if (normalizeEmail(user.email) === invitedEmail) {
    return { status: 400, body: { error: 'self_invite' } };
  }
  const role = parseInviteRole(body?.role) ?? 'member';

  const client = await pool.connect();
  const ts = new Date().toISOString();
  try {
    await expirePendingInvites(client);
    const access = await resolveBabyAccess(client, user);
    if (!access.babyId || !canManageSharing(access.role)) {
      return { status: 403, body: { error: 'forbidden' } };
    }
    if (role === 'member' && access.role !== 'owner') {
      return { status: 403, body: { error: 'forbidden' } };
    }
    const active = await countMembersByRole(client, access.babyId, role);
    const pendingCount = await countPendingInvitesByRole(client, access.babyId, role);
    if (role === 'member' && active + pendingCount >= MAX_COPARENTS) {
      return { status: 409, body: { error: 'max_members' } };
    }
    if (role === 'guardian' && active + pendingCount >= MAX_GUARDIANS) {
      return { status: 409, body: { error: 'max_guardians' } };
    }
    const pending = await client.query(
      `SELECT id FROM baby_invites
       WHERE baby_id = $1 AND invited_email = $2 AND status = 'pending' AND expires_at > NOW()`,
      [access.babyId, invitedEmail],
    );
    if (pending.rows.length) {
      return { status: 409, body: { error: 'already_invited' } };
    }
    const id = randomUUID();
    const expiresAt = new Date(Date.now() + INVITE_TTL_MS).toISOString();
    await client.query(
      `INSERT INTO baby_invites (id, baby_id, invited_email, invited_by, status, expires_at, created_at, role)
       VALUES ($1, $2, $3, $4, 'pending', $5, $6, $7)`,
      [id, access.babyId, invitedEmail, user.sub, expiresAt, ts, role],
    );
    return { status: 201, body: { ok: true, id, expiresAt } };
  } finally {
    client.release();
  }
}

async function getInviteForUser(client, inviteId, user) {
  const email = normalizeEmail(user.email);
  const { rows } = await client.query(`SELECT * FROM baby_invites WHERE id = $1`, [inviteId]);
  return { invite: rows[0] ?? null, email };
}

async function handleInviteAccept(user, inviteId) {
  const client = await pool.connect();
  const ts = new Date().toISOString();
  try {
    await client.query('BEGIN');
    await expirePendingInvites(client);
    const { invite, email } = await getInviteForUser(client, inviteId, user);
    if (!invite) {
      await client.query('ROLLBACK');
      return { status: 404, body: { error: 'not_found' } };
    }
    if (invite.status !== 'pending' || new Date(invite.expires_at) <= new Date()) {
      await client.query('ROLLBACK');
      return { status: 410, body: { error: 'expired' } };
    }
    if (invite.invited_email !== email) {
      await client.query('ROLLBACK');
      return { status: 403, body: { error: 'forbidden' } };
    }
    const existingMember = await client.query(
      `SELECT 1 FROM baby_members WHERE user_id = $1 AND deleted_at IS NULL`,
      [user.sub],
    );
    if (existingMember.rows.length) {
      await client.query('ROLLBACK');
      return { status: 409, body: { error: 'already_member' } };
    }
    if (await userOwnsNonPlaceholderBaby(client, user.sub)) {
      await client.query('ROLLBACK');
      return { status: 409, body: { error: 'has_own_baby' } };
    }
    const inviteRole = invite.role === 'guardian' ? 'guardian' : 'member';
    const active = await countMembersByRole(client, invite.baby_id, inviteRole);
    if (inviteRole === 'member' && active >= MAX_COPARENTS) {
      await client.query('ROLLBACK');
      return { status: 409, body: { error: 'max_members' } };
    }
    if (inviteRole === 'guardian' && active >= MAX_GUARDIANS) {
      await client.query('ROLLBACK');
      return { status: 409, body: { error: 'max_guardians' } };
    }
    await client.query(
      `INSERT INTO baby_members (id, baby_id, user_id, role, joined_at, created_at)
       VALUES ($1, $2, $3, $4, $5, $5)`,
      [randomUUID(), invite.baby_id, user.sub, inviteRole, ts],
    );
    await upsertUserProfile(client, { ...user, email });
    await client.query(
      `UPDATE baby_invites SET status = 'accepted', responded_at = $2 WHERE id = $1`,
      [inviteId, ts],
    );
    await client.query(
      `UPDATE baby_invites SET status = 'cancelled', responded_at = $2
       WHERE baby_id = $1 AND invited_email = $3 AND status = 'pending' AND id <> $4`,
      [invite.baby_id, ts, email, inviteId],
    );
    await client.query('COMMIT');
    return { status: 200, body: { ok: true, babyId: invite.baby_id } };
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

async function handleInviteDecline(user, inviteId) {
  const client = await pool.connect();
  const ts = new Date().toISOString();
  try {
    const { invite, email } = await getInviteForUser(client, inviteId, user);
    if (!invite) return { status: 404, body: { error: 'not_found' } };
    if (invite.status !== 'pending') return { status: 410, body: { error: 'expired' } };
    if (invite.invited_email !== email) return { status: 403, body: { error: 'forbidden' } };
    await client.query(`UPDATE baby_invites SET status = 'declined', responded_at = $2 WHERE id = $1`, [
      inviteId,
      ts,
    ]);
    return { status: 200, body: { ok: true } };
  } finally {
    client.release();
  }
}

async function handleInviteCancel(user, inviteId) {
  const client = await pool.connect();
  const ts = new Date().toISOString();
  try {
    const access = await resolveBabyAccess(client, user);
    const { rows } = await client.query(`SELECT * FROM baby_invites WHERE id = $1`, [inviteId]);
    const invite = rows[0];
    if (!invite) return { status: 404, body: { error: 'not_found' } };
    if (!access.babyId || invite.baby_id !== access.babyId) {
      return { status: 403, body: { error: 'forbidden' } };
    }
    if (!canManageSharing(access.role)) {
      return { status: 403, body: { error: 'forbidden' } };
    }
    if (invite.status !== 'pending') return { status: 410, body: { error: 'expired' } };
    await client.query(`UPDATE baby_invites SET status = 'cancelled', responded_at = $2 WHERE id = $1`, [
      inviteId,
      ts,
    ]);
    return { status: 200, body: { ok: true } };
  } finally {
    client.release();
  }
}

async function handleRemoveMember(user, targetUserId) {
  if (!targetUserId) {
    return { status: 400, body: { error: 'not_found' } };
  }
  const client = await pool.connect();
  const ts = new Date().toISOString();
  try {
    const access = await resolveBabyAccess(client, user);
    if (!access.babyId || !canManageSharing(access.role)) {
      return { status: 403, body: { error: 'forbidden' } };
    }
    const { rows } = await client.query(
      `SELECT user_id, role FROM baby_members
       WHERE baby_id = $1 AND user_id = $2 AND deleted_at IS NULL`,
      [access.babyId, targetUserId],
    );
    const target = rows[0];
    if (!target) return { status: 404, body: { error: 'not_found' } };
    if (target.role !== 'guardian') {
      return { status: 403, body: { error: 'forbidden' } };
    }
    await client.query(
      `UPDATE baby_members SET deleted_at = $3
       WHERE baby_id = $1 AND user_id = $2 AND deleted_at IS NULL`,
      [access.babyId, targetUserId, ts],
    );
    return { status: 200, body: { ok: true } };
  } finally {
    client.release();
  }
}

function isPlaceholderBabyRow(baby) {
  const name = (baby.name || '').trim();
  return !baby.bornOn && (name === 'Bébé' || name === '');
}

async function handlePull(user) {
  const client = await pool.connect();
  try {
    const { babyId } = await resolveBabyAccess(client, user);
    if (!babyId) return { babyId: null, records: emptyRecords() };
    return { babyId, records: await dumpUser(babyId) };
  } finally {
    client.release();
  }
}

async function getOwnerUserId(client, babyId) {
  const { rows } = await client.query(`SELECT user_id FROM babies WHERE id = $1 AND deleted_at IS NULL`, [babyId]);
  return rows[0]?.user_id ?? null;
}

async function handleSync(user, body) {
  const changes = body?.changes && typeof body.changes === 'object' ? body.changes : {};
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const access = await resolveBabyAccess(client, user);
    let babyId = access.babyId;
    const ownerUserId = babyId ? await getOwnerUserId(client, babyId) : null;

    const incomingBabies =
      access.role === 'guardian' ? [] : Array.isArray(changes.babies) ? changes.babies : [];
    for (const baby of incomingBabies) {
      if (access.role === 'member') {
        if (!babyId) continue;
        if (baby.id && baby.id !== babyId) continue;
      } else if (baby.userId && baby.userId !== user.sub) {
        continue;
      }
      if (babyId && isPlaceholderBabyRow(baby)) continue;
      const record = { ...baby };
      if (access.role === 'owner' || !babyId) {
        record.userId = user.sub;
      } else if (ownerUserId) {
        record.userId = ownerUserId;
      }
      if (babyId && record.id !== babyId) {
        record.id = babyId;
      }
      try {
        await upsert(client, 'babies', toRow(TABLES.babies.fields, record));
        if (!babyId) {
          babyId = record.id;
          await ensureOwnerMembership(client, babyId, user.sub);
        }
      } catch (err) {
        if (err && typeof err === 'object' && 'code' in err && err.code === '23505') {
          const resolved = await resolveBabyAccess(client, user);
          babyId = resolved.babyId;
        } else {
          throw err;
        }
      }
    }

    if (!babyId) {
      await client.query('COMMIT');
      return { babyId: null, records: emptyRecords() };
    }

    const allowed = await resolveBabyAccess(client, user);
    if (allowed.babyId !== babyId) {
      await client.query('ROLLBACK');
      return { babyId: null, records: emptyRecords() };
    }

    const rewrite = (row) => {
      if (row && 'babyId' in row) return { ...row, babyId };
      return row;
    };

    for (const key of PUSH_ORDER) {
      if (key === 'babies') continue;
      if (access.role === 'guardian' && key === 'reminderRules') continue;
      if (access.role === 'guardian' && key === 'exerciseItems') {
        const rows = Array.isArray(changes[key]) ? changes[key] : [];
        for (const raw of rows) {
          const record = rewrite(raw);
          if (!record?.id || (record.babyId && record.babyId !== babyId)) continue;
          const { rows: existing } = await client.query(
            `SELECT 1 FROM exercise_items WHERE id = $1 AND baby_id = $2 AND deleted_at IS NULL`,
            [record.id, babyId],
          );
          if (!existing.length) continue;
          await client.query(
            `UPDATE exercise_items SET started_at = $3, updated_at = $4 WHERE id = $1 AND baby_id = $2`,
            [record.id, babyId, record.startedAt ?? null, record.updatedAt],
          );
        }
        continue;
      }
      const def = TABLES[key];
      const rows = Array.isArray(changes[key]) ? changes[key] : [];
      for (const raw of rows) {
        const record = rewrite(raw);
        if (record.babyId && record.babyId !== babyId) continue;
        if (key === 'feedingSegments') {
          const { rows: sessions } = await client.query(
            `SELECT 1 FROM feeding_sessions WHERE id = $1 AND baby_id = $2`,
            [record.feedingSessionId, babyId],
          );
          if (!sessions.length) continue;
        }
        await upsert(client, def.sql, toRow(def.fields, record));
      }
    }

    await client.query('COMMIT');
    return { babyId, records: await dumpUser(babyId) };
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

function emptyRecords() {
  return Object.fromEntries(PUSH_ORDER.map((key) => [key, []]));
}

async function dumpUser(babyId) {
  const records = emptyRecords();
  for (const [key, def] of Object.entries(TABLES)) {
    let result;
    if (key === 'feedingSegments') {
      result = await pool.query(
        `SELECT s.* FROM feeding_segments s
         JOIN feeding_sessions f ON f.id = s.feeding_session_id
         WHERE f.baby_id = $1 AND s.deleted_at IS NULL`,
        [babyId],
      );
    } else if (key === 'babies') {
      result = await pool.query(`SELECT * FROM babies WHERE id = $1 AND deleted_at IS NULL`, [babyId]);
    } else {
      result = await pool.query(`SELECT * FROM ${def.sql} WHERE baby_id = $1 AND deleted_at IS NULL`, [babyId]);
    }
    records[key] = result.rows.map((row) => fromRow(def.fields, row));
  }
  return records;
}

async function deleteAccount(user) {
  const client = await pool.connect();
  const ts = new Date().toISOString();
  try {
    await client.query('BEGIN');
    const access = await resolveBabyAccess(client, user);
    if (!access.babyId) {
      await client.query('COMMIT');
      return { action: 'none' };
    }

    if (access.role === 'member' || access.role === 'guardian') {
      await client.query(
        `UPDATE baby_members SET deleted_at = $2 WHERE baby_id = $1 AND user_id = $3 AND deleted_at IS NULL`,
        [access.babyId, ts, user.sub],
      );
      await client.query('COMMIT');
      return { action: 'left' };
    }

    const babyId = access.babyId;
    await client.query(`UPDATE babies SET deleted_at = $2, updated_at = $2, user_id = NULL WHERE id = $1`, [
      babyId,
      ts,
    ]);
    const babyTables = [
      'feeding_sessions',
      'bottle_feeds',
      'diaper_events',
      'bath_events',
      'pumping_sessions',
      'measurements',
      'reminder_rules',
      'solid_foods',
      'supplements',
      'sleep_sessions',
      'temperatures',
      'notes',
      'exercise_items',
      'exercise_sessions',
    ];
    for (const table of babyTables) {
      await client.query(`UPDATE ${table} SET deleted_at = $2, updated_at = $2 WHERE baby_id = $1`, [babyId, ts]);
    }
    await client.query(`UPDATE album_photos SET deleted_at = $2 WHERE baby_id = $1 AND deleted_at IS NULL`, [
      babyId,
      ts,
    ]);
    await client.query(
      `UPDATE feeding_segments s SET deleted_at = $2, updated_at = $2
       FROM feeding_sessions f WHERE f.id = s.feeding_session_id AND f.baby_id = $1`,
      [babyId, ts],
    );
    await client.query(`UPDATE baby_members SET deleted_at = $2 WHERE baby_id = $1 AND deleted_at IS NULL`, [
      babyId,
      ts,
    ]);
    await client.query(
      `UPDATE baby_invites SET status = 'cancelled', responded_at = $2
       WHERE baby_id = $1 AND status = 'pending'`,
      [babyId, ts],
    );
    await client.query('COMMIT');
    await wipeAlbumFiles(babyId);
    return { action: 'deleted' };
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

async function ensureSchema() {
  const sql = readFileSync(join(root, 'schema.sql'), 'utf8');
  await pool.query(sql);
  await pool.query(
    `INSERT INTO baby_members (id, baby_id, user_id, role, joined_at, created_at)
     SELECT gen_random_uuid(), b.id, b.user_id, 'owner', b.created_at, b.created_at
     FROM babies b
     WHERE b.deleted_at IS NULL
       AND b.user_id IS NOT NULL
       AND NOT EXISTS (
         SELECT 1 FROM baby_members m
         WHERE m.baby_id = b.id AND m.user_id = b.user_id AND m.deleted_at IS NULL
       )`,
  );
  await pool.query(
    `INSERT INTO user_profiles (user_id, email, name, picture, updated_at)
     SELECT DISTINCT ON (user_id) user_id, email, '', '', NOW()
     FROM auth_sessions
     WHERE email <> ''
     ORDER BY user_id, last_used_at DESC
     ON CONFLICT (user_id) DO NOTHING`,
  );
}

function send(res, status, body) {
  const json = JSON.stringify(body);
  securityHeaders(res);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(json),
  });
  res.end(json);
}

const server = createServer(async (req, res) => {
  cors(req, res);
  securityHeaders(res);
  if (req.method === 'OPTIONS') {
    res.writeHead(204);
    res.end();
    return;
  }

  const url = new URL(req.url || '/', 'http://127.0.0.1');
  const pathname =
    url.pathname.length > 1 && url.pathname.endsWith('/')
      ? url.pathname.replace(/\/+$/, '')
      : url.pathname;
  try {
    if (req.method === 'GET' && (pathname === '/health' || pathname === '/')) {
      send(res, 200, { ok: true, album: albumConfigured() });
      return;
    }
    if (req.method === 'POST' && pathname === '/session') {
      if (overRateLimit(req, 'session')) {
        send(res, 429, { error: 'rate_limit' });
        return;
      }
      const body = await readBody(req);
      const credential = typeof body.credential === 'string' ? body.credential : '';
      if (!credential) {
        send(res, 400, { error: 'credential' });
        return;
      }
      let googleUser;
      try {
        googleUser = await verifyGoogleIdToken(credential);
      } catch {
        googleUser = null;
      }
      if (!googleUser) {
        send(res, 401, { error: 'auth' });
        return;
      }
      const session = await createAbelSession(googleUser);
      await upsertUserProfile(pool, googleUser);
      send(res, 200, {
        token: session.token,
        expiresAt: session.expiresAt,
        user: {
          sub: googleUser.sub,
          email: googleUser.email,
          name: googleUser.name,
          picture: googleUser.picture,
        },
      });
      return;
    }
    if (req.method === 'POST' && pathname === '/watch/pair/start') {
      if (overRateLimit(req, 'watch_pair')) {
        send(res, 429, { error: 'rate_limit' });
        return;
      }
      const result = await handleWatchPairStart(pool, clientIp(req));
      send(res, result.status, result.body);
      return;
    }
    if (req.method === 'POST' && pathname === '/watch/pair/confirm') {
      if (overRateLimit(req, 'watch_pair')) {
        send(res, 429, { error: 'rate_limit' });
        return;
      }
      const user = await verifyUser(req);
      if (!user) {
        send(res, 401, { error: 'auth' });
        return;
      }
      const body = await readBody(req);
      const result = await handleWatchPairConfirm(pool, user, body);
      send(res, result.status, result.body);
      return;
    }
    if (req.method === 'GET' && pathname === '/watch/pair/status') {
      if (overRateLimit(req, 'watch_pair')) {
        send(res, 429, { error: 'rate_limit' });
        return;
      }
      const pollToken = url.searchParams.get('pollToken') || '';
      const result = await handleWatchPairStatus(pool, pollToken, createAbelSession);
      send(res, result.status, result.body);
      return;
    }
    if (req.method === 'DELETE' && pathname === '/session') {
      if (overRateLimit(req, 'session')) {
        send(res, 429, { error: 'rate_limit' });
        return;
      }
      await revokeAbelSession(bearerToken(req));
      send(res, 200, { ok: true });
      return;
    }
    if (req.method === 'GET' && pathname === '/horoscope') {
      if (overRateLimit(req, 'horoscope')) {
        send(res, 429, { error: 'rate_limit' });
        return;
      }
      const payload = await dailyHoroscope(url.searchParams.get('sign'));
      if (!payload) {
        send(res, 400, { error: 'sign' });
        return;
      }
      send(res, 200, payload);
      return;
    }
    if (req.method === 'GET' && pathname === '/sync') {
      if (overRateLimit(req, 'sync')) {
        send(res, 429, { error: 'rate_limit' });
        return;
      }
      const user = await verifyUser(req);
      if (!user) {
        send(res, 401, { error: 'auth' });
        return;
      }
      const result = await handlePull(user);
      send(res, 200, result);
      return;
    }
    if (req.method === 'POST' && pathname === '/sync') {
      if (overRateLimit(req, 'sync')) {
        send(res, 429, { error: 'rate_limit' });
        return;
      }
      const user = await verifyUser(req);
      if (!user) {
        send(res, 401, { error: 'auth' });
        return;
      }
      const body = await readBody(req);
      const result = await handleSync(user, body);
      send(res, 200, result);
      return;
    }
    if (req.method === 'GET' && pathname === '/sharing') {
      if (overRateLimit(req, 'sharing')) {
        send(res, 429, { error: 'rate_limit' });
        return;
      }
      const user = await verifyUser(req);
      if (!user) {
        send(res, 401, { error: 'auth' });
        return;
      }
      const result = await handleSharingGet(user);
      send(res, 200, result);
      return;
    }
    if (req.method === 'POST' && pathname === '/profile') {
      if (overRateLimit(req, 'sharing')) {
        send(res, 429, { error: 'rate_limit' });
        return;
      }
      const user = await verifyUser(req);
      if (!user) {
        send(res, 401, { error: 'auth' });
        return;
      }
      const body = await readBody(req);
      const result = await handleProfilePush(user, body);
      send(res, result.status, result.body);
      return;
    }
    if (req.method === 'POST' && pathname === '/invites') {
      if (overRateLimit(req, 'invites')) {
        send(res, 429, { error: 'rate_limit' });
        return;
      }
      const user = await verifyUser(req);
      if (!user) {
        send(res, 401, { error: 'auth' });
        return;
      }
      const body = await readBody(req);
      const result = await handleInviteCreate(user, body);
      send(res, result.status, result.body);
      return;
    }
    const inviteAction = pathname.match(/^\/invites\/([^/]+)\/(accept|decline)$/);
    if (req.method === 'POST' && inviteAction) {
      if (overRateLimit(req, 'invites')) {
        send(res, 429, { error: 'rate_limit' });
        return;
      }
      const user = await verifyUser(req);
      if (!user) {
        send(res, 401, { error: 'auth' });
        return;
      }
      const [, inviteId, action] = inviteAction;
      const result =
        action === 'accept' ? await handleInviteAccept(user, inviteId) : await handleInviteDecline(user, inviteId);
      send(res, result.status, result.body);
      return;
    }
    const inviteDelete = pathname.match(/^\/invites\/([^/]+)$/);
    if (req.method === 'DELETE' && inviteDelete) {
      if (overRateLimit(req, 'invites')) {
        send(res, 429, { error: 'rate_limit' });
        return;
      }
      const user = await verifyUser(req);
      if (!user) {
        send(res, 401, { error: 'auth' });
        return;
      }
      const result = await handleInviteCancel(user, inviteDelete[1]);
      send(res, result.status, result.body);
      return;
    }
    const memberDelete = pathname.match(/^\/members\/([^/]+)$/);
    if (req.method === 'DELETE' && memberDelete) {
      if (overRateLimit(req, 'sharing')) {
        send(res, 429, { error: 'rate_limit' });
        return;
      }
      const user = await verifyUser(req);
      if (!user) {
        send(res, 401, { error: 'auth' });
        return;
      }
      const result = await handleRemoveMember(user, decodeURIComponent(memberDelete[1]));
      send(res, result.status, result.body);
      return;
    }
    if (req.method === 'DELETE' && pathname === '/account') {
      if (overRateLimit(req, 'account')) {
        send(res, 429, { error: 'rate_limit' });
        return;
      }
      const user = await verifyUser(req);
      if (!user) {
        send(res, 401, { error: 'auth' });
        return;
      }
      const result = await deleteAccount(user);
      send(res, 200, { ok: true, ...result });
      return;
    }
    if (req.method === 'GET' && pathname === '/album') {
      if (overRateLimit(req, 'album')) {
        send(res, 429, { error: 'rate_limit' });
        return;
      }
      const user = await verifyUser(req);
      if (!user) {
        send(res, 401, { error: 'auth' });
        return;
      }
      const result = await handleAlbumGet(pool, user, resolveBabyAccess);
      send(res, result.status, result.body);
      return;
    }
    if (req.method === 'PATCH' && pathname === '/album/access') {
      if (overRateLimit(req, 'sharing')) {
        send(res, 429, { error: 'rate_limit' });
        return;
      }
      const user = await verifyUser(req);
      if (!user) {
        send(res, 401, { error: 'auth' });
        return;
      }
      const body = await readBody(req);
      const result = await handleAlbumAccess(pool, user, body, resolveBabyAccess);
      send(res, result.status, result.body);
      return;
    }
    if (req.method === 'POST' && pathname === '/album/prepare') {
      if (overRateLimit(req, 'album_upload')) {
        send(res, 429, { error: 'rate_limit' });
        return;
      }
      const user = await verifyUser(req);
      if (!user) {
        send(res, 401, { error: 'auth' });
        return;
      }
      const result = await handleAlbumPrepare(pool, user, req, resolveBabyAccess);
      if (result.jpeg) {
        res.setHeader('X-Photo-Taken-At', result.takenAt || '');
        sendJpeg(res, result.jpeg);
        return;
      }
      send(res, result.status, result.body);
      return;
    }
    if (req.method === 'POST' && pathname === '/album/photos') {
      if (overRateLimit(req, 'album_upload')) {
        send(res, 429, { error: 'rate_limit' });
        return;
      }
      const user = await verifyUser(req);
      if (!user) {
        send(res, 401, { error: 'auth' });
        return;
      }
      const result = await handleAlbumUpload(pool, user, req, resolveBabyAccess);
      send(res, result.status, result.body);
      return;
    }
    const albumPhoto = pathname.match(/^\/album\/photos\/([^/]+)$/);
    if (albumPhoto) {
      if (overRateLimit(req, 'album')) {
        send(res, 429, { error: 'rate_limit' });
        return;
      }
      const user = await verifyUser(req);
      if (!user) {
        send(res, 401, { error: 'auth' });
        return;
      }
      const photoId = albumPhoto[1];
      if (req.method === 'GET') {
        const result = await handleAlbumDownload(
          pool,
          user,
          photoId,
          url.searchParams.get('variant') === 'full' ? 'full' : 'thumb',
          resolveBabyAccess,
        );
        if (result.jpeg) {
          sendJpeg(res, result.jpeg);
          return;
        }
        send(res, result.status, result.body);
        return;
      }
      if (req.method === 'DELETE') {
        const result = await handleAlbumDelete(pool, user, photoId, resolveBabyAccess);
        send(res, result.status, result.body);
        return;
      }
    }
    send(res, 404, { error: 'not_found' });
  } catch (err) {
    console.error(err);
    send(res, err.message === 'too_large' ? 413 : 500, { error: 'server' });
  }
});

await ensureSchema();
server.listen(PORT, '127.0.0.1', () => {
  console.log(`abel-api sur 127.0.0.1:${PORT}`);
});
