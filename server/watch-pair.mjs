import { createHash, randomBytes, randomInt, randomUUID } from 'node:crypto';

const PAIR_TTL_MS = 5 * 60 * 1000;
const MAX_OPEN_CODES_PER_IP = 8;

function hashToken(token) {
  return createHash('sha256').update(token).digest('hex');
}

function sixDigitCode() {
  return String(randomInt(0, 1_000_000)).padStart(6, '0');
}

export async function expireWatchPairCodes(db) {
  await db.query(
    `UPDATE watch_pair_codes
     SET status = 'expired'
     WHERE status IN ('pending', 'confirmed') AND expires_at <= NOW()`,
  );
}

export async function handleWatchPairStart(pool, ip) {
  await expireWatchPairCodes(pool);
  const open = await pool.query(
    `SELECT COUNT(*)::int AS n FROM watch_pair_codes
     WHERE started_ip = $1 AND status = 'pending' AND expires_at > NOW()`,
    [ip],
  );
  if ((open.rows[0]?.n ?? 0) >= MAX_OPEN_CODES_PER_IP) {
    return { status: 429, body: { error: 'rate_limit' } };
  }

  const pollToken = randomBytes(32).toString('base64url');
  const expiresAt = new Date(Date.now() + PAIR_TTL_MS);
  let code = '';
  for (let attempt = 0; attempt < 8; attempt += 1) {
    code = sixDigitCode();
    try {
      await pool.query(
        `INSERT INTO watch_pair_codes
           (id, code_hash, poll_token_hash, started_ip, status, created_at, expires_at)
         VALUES ($1, $2, $3, $4, 'pending', NOW(), $5)`,
        [randomUUID(), hashToken(code), hashToken(pollToken), ip, expiresAt],
      );
      return {
        status: 200,
        body: { code, pollToken, expiresAt: expiresAt.toISOString() },
      };
    } catch (err) {
      if (!(err && typeof err === 'object' && 'code' in err && err.code === '23505')) throw err;
    }
  }
  return { status: 503, body: { error: 'busy' } };
}

export async function handleWatchPairConfirm(pool, user, body) {
  const code = typeof body?.code === 'string' ? body.code.replace(/\s/g, '') : '';
  if (!/^\d{6}$/.test(code)) {
    return { status: 400, body: { error: 'invalid_code' } };
  }
  await expireWatchPairCodes(pool);
  const { rows } = await pool.query(
    `SELECT id, status, expires_at FROM watch_pair_codes WHERE code_hash = $1`,
    [hashToken(code)],
  );
  const row = rows[0];
  if (!row || row.status === 'expired' || new Date(row.expires_at) <= new Date()) {
    return { status: 410, body: { error: 'expired' } };
  }
  if (row.status !== 'pending') {
    return { status: 409, body: { error: 'already_used' } };
  }
  await pool.query(
    `UPDATE watch_pair_codes
     SET status = 'confirmed', user_id = $2, confirmed_at = NOW()
     WHERE id = $1 AND status = 'pending'`,
    [row.id, user.sub],
  );
  return { status: 200, body: { ok: true } };
}

export async function handleWatchPairStatus(pool, pollToken, createSession) {
  if (!pollToken) return { status: 400, body: { error: 'poll_token' } };
  await expireWatchPairCodes(pool);
  const { rows } = await pool.query(
    `SELECT id, status, user_id, expires_at FROM watch_pair_codes WHERE poll_token_hash = $1`,
    [hashToken(pollToken)],
  );
  const row = rows[0];
  if (!row || row.status === 'expired' || new Date(row.expires_at) <= new Date()) {
    return { status: 410, body: { error: 'expired' } };
  }
  if (row.status === 'pending') {
    return { status: 200, body: { status: 'pending' } };
  }
  if (row.status === 'consumed') {
    return { status: 410, body: { error: 'consumed' } };
  }
  if (row.status !== 'confirmed' || !row.user_id) {
    return { status: 409, body: { error: 'invalid' } };
  }

  const profile = await pool.query(
    `SELECT user_id, email, name, picture FROM user_profiles WHERE user_id = $1`,
    [row.user_id],
  );
  const sessionUser = {
    sub: row.user_id,
    email: profile.rows[0]?.email || '',
    name: profile.rows[0]?.name || '',
    picture: profile.rows[0]?.picture || '',
  };
  const session = await createSession(sessionUser);
  await pool.query(
    `UPDATE watch_pair_codes SET status = 'consumed' WHERE id = $1 AND status = 'confirmed'`,
    [row.id],
  );
  return {
    status: 200,
    body: {
      status: 'ready',
      token: session.token,
      expiresAt: session.expiresAt,
      user: sessionUser,
    },
  };
}
