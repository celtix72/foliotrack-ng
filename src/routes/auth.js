const express = require('express');
const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const { db, getSystemSetting, isPasswordLoginEnabled, isPasswordLoginLanOnly, setSystemSetting } = require('../db');
const { hashToken } = require('../crypto');
const { requireAuth, requireRole, JWT_SECRET } = require('../middlewares/authMiddleware');
const { strictLoginLimiter, credentialChangeLimiter, isRequestHttps, getRequestNetworkInfo } = require('../middlewares/securityMiddleware');

const router = express.Router();

const JWT_EXPIRES_IN = process.env.JWT_EXPIRES_IN || '7d';
const SESSION_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000; // 7 days
const INVITE_TOKEN_PREFIX = 'ftk_';

/**
 * Normalizes a domain/FQDN or URL into a canonical HTTPS origin (`https://host[:port]`).
 * Rejects bare paths or malformed values; upgrades `http://` to `https://`.
 * @param {string} raw
 * @returns {string} Canonical `https://...` origin, or `''` if blank.
 */
function normalizeHttpsOrigin(raw) {
  const trimmed = String(raw || '').trim();
  if (!trimmed) return '';
  if (/\s/.test(trimmed) || /^https?:\/\/\//i.test(trimmed) || trimmed.startsWith('/')) {
    throw new Error('FQDN non valido');
  }
  let candidate = trimmed;
  if (/^http:\/\//i.test(candidate)) {
    candidate = `https://${candidate.slice(7)}`;
  } else if (!/^https:\/\//i.test(candidate)) {
    candidate = `https://${candidate}`;
  }
  const parsed = new URL(candidate);
  if (!parsed.hostname || /\s/.test(parsed.hostname)) {
    throw new Error('FQDN non valido');
  }
  return `https://${parsed.host}`;
}

/**
 * Returns true if a hostname (with optional :port) is a real FQDN rather than localhost/raw IP.
 * @param {string} hostWithPort
 * @returns {boolean}
 */
function isFqdnHost(hostWithPort) {
  const raw = String(hostWithPort || '').trim().toLowerCase();
  if (!raw) return false;
  const hostname = raw.startsWith('[')
    ? raw.slice(1, raw.indexOf(']') > 0 ? raw.indexOf(']') : raw.length)
    : raw.split(':')[0];
  if (!hostname || hostname === 'localhost' || hostname === '::1') return false;
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(hostname)) return false;
  if (hostname.includes(':')) return false;
  return hostname.includes('.');
}

/**
 * Generates a high-entropy 256-bit URL-safe invite/auth token.
 * @returns {string}
 */
function generateRawInviteToken() {
  return `${INVITE_TOKEN_PREFIX}${crypto.randomBytes(32).toString('base64url')}`;
}

/**
 * Extracts a raw invite token from either a bare key or a pasted invite URL (#invite=..., ?invite=..., ?token=...).
 * @param {string} input
 * @returns {string}
 */
function extractRawInviteToken(input) {
  const trimmed = String(input || '').trim();
  if (!trimmed) return '';
  if (trimmed.includes('#') || trimmed.includes('?')) {
    try {
      const normalized = trimmed.startsWith('http://') || trimmed.startsWith('https://')
        ? trimmed
        : `https://foliotrack.local/${trimmed.replace(/^\/+/, '')}`;
      const u = new URL(normalized);
      const hashStr = u.hash && u.hash.startsWith('#') ? u.hash.slice(1) : '';
      const hashParams = new URLSearchParams(hashStr);
      const fromHash = hashParams.get('invite') || hashParams.get('token');
      if (fromHash) return fromHash.trim();
      const fromQuery = u.searchParams.get('invite') || u.searchParams.get('token');
      if (fromQuery) return fromQuery.trim();
    } catch {
      // Fallback regex if malformed partial URL
      const m = trimmed.match(/(?:invite|token)=([A-Za-z0-9_-]{16,})/);
      if (m && m[1]) return m[1];
    }
  }
  return trimmed;
}

/**
 * Evaluates current lifecycle state of a user_invite_tokens row.
 * @param {object} row
 * @param {number} [nowMs]
 * @returns {{ active: boolean, status: 'ACTIVE'|'REVOKED'|'EXPIRED'|'EXHAUSTED' }}
 */
function getInviteTokenStatus(row, nowMs = Date.now()) {
  if (!row || row.revoked_at) {
    return { active: false, status: 'REVOKED' };
  }
  if (row.expires_at) {
    const expMs = Date.parse(row.expires_at);
    if (!Number.isNaN(expMs) && expMs <= nowMs) {
      return { active: false, status: 'EXPIRED' };
    }
  }
  if (row.allowed_uses !== null && row.allowed_uses !== undefined && Number(row.use_count) >= Number(row.allowed_uses)) {
    return { active: false, status: 'EXHAUSTED' };
  }
  return { active: true, status: 'ACTIVE' };
}

/**
 * Builds the invite URL using HTTPS + configured FQDN (always https://, never http://)
 * and URL fragment (#invite=...) so the secret is never sent in HTTP Referer or server logs.
 *
 * @param {import('express').Request} req
 * @param {string} rawToken
 * @param {string|null} [overrideFqdn=null]
 * @returns {{ inviteUrl: string, fqdnConfigured: boolean, origin: string }}
 */
function resolveInviteUrlInfo(req, rawToken, overrideFqdn = null) {
  let origin = '';
  let fqdnConfigured = false;

  const candidates = [
    overrideFqdn,
    getSystemSetting('public_invite_fqdn', ''),
    process.env.PUBLIC_FQDN,
    process.env.APP_URL,
    process.env.PUBLIC_URL
  ];

  for (const cand of candidates) {
    if (!cand || !String(cand).trim()) continue;
    try {
      origin = normalizeHttpsOrigin(cand);
      if (origin) {
        fqdnConfigured = true;
        break;
      }
    } catch {
      // Ignore malformed env candidate
    }
  }

  // Fallback 1: check ALLOWED_ORIGINS for a configured non-local FQDN domain
  if (!origin && process.env.ALLOWED_ORIGINS) {
    const allowedList = process.env.ALLOWED_ORIGINS.split(',').map(s => s.trim()).filter(Boolean);
    for (const item of allowedList) {
      try {
        const norm = normalizeHttpsOrigin(item);
        const host = new URL(norm).host;
        if (isFqdnHost(host)) {
          origin = norm;
          fqdnConfigured = true;
          break;
        }
      } catch {}
    }
  }

  // Fallback 2: request Host / X-Forwarded-Host, always forced to https://
  if (!origin) {
    const reqHost = (req && typeof req.get === 'function' ? (req.get('x-forwarded-host') || req.get('host')) : '') || 'localhost:3000';
    try {
      origin = normalizeHttpsOrigin(reqHost);
      fqdnConfigured = isFqdnHost(new URL(origin).host);
    } catch {
      origin = 'https://localhost:3000';
      fqdnConfigured = false;
    }
  }

  return {
    inviteUrl: `${origin}/login.html#invite=${encodeURIComponent(rawToken)}`,
    fqdnConfigured,
    origin
  };
}

function resolveInviteUrl(req, rawToken, overrideFqdn = null) {
  return resolveInviteUrlInfo(req, rawToken, overrideFqdn).inviteUrl;
}

/**
 * Persists a new hashed invite token record and returns { rawToken, tokenInfo }.
 */
function createInviteTokenRecord({ userId, label, expiresInDays = 30, allowedUses = null, createdBy = null }) {
  const rawToken = generateRawInviteToken();
  const tokenHash = hashToken(rawToken);
  const tokenPrefix = `${rawToken.slice(0, 12)}…`;
  const id = crypto.randomUUID();
  const cleanLabel = String(label || 'Accesso Personale').trim().slice(0, 80) || 'Accesso Personale';

  let expiresAt = null;
  if (expiresInDays !== null && expiresInDays !== undefined && expiresInDays !== '' && Number(expiresInDays) > 0) {
    const ms = Number(expiresInDays) * 24 * 60 * 60 * 1000;
    expiresAt = new Date(Date.now() + ms).toISOString();
  }

  let parsedAllowedUses = null;
  if (allowedUses !== null && allowedUses !== undefined && allowedUses !== '') {
    const n = parseInt(allowedUses, 10);
    if (Number.isInteger(n) && n >= 1) {
      parsedAllowedUses = n;
    }
  }

  db.prepare(`
    INSERT INTO user_invite_tokens (id, user_id, label, token_prefix, token_hash, allowed_uses, use_count, expires_at, created_by)
    VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?)
  `).run(id, userId, cleanLabel, tokenPrefix, tokenHash, parsedAllowedUses, expiresAt, createdBy);

  const row = db.prepare(`
    SELECT t.id, t.user_id, t.label, t.token_prefix, t.allowed_uses, t.use_count, t.expires_at,
           t.last_used_at, t.last_used_ip, t.revoked_at, t.created_at, u.username, u.role
    FROM user_invite_tokens t
    JOIN users u ON u.id = t.user_id
    WHERE t.id = ?
  `).get(id);

  return {
    rawToken,
    tokenInfo: formatInviteTokenRow(row)
  };
}

function formatInviteTokenRow(row) {
  if (!row) return null;
  const st = getInviteTokenStatus(row);
  return {
    id: row.id,
    userId: row.user_id,
    username: row.username,
    role: row.role,
    label: row.label,
    tokenPrefix: row.token_prefix,
    allowedUses: row.allowed_uses,
    useCount: row.use_count,
    expiresAt: row.expires_at,
    lastUsedAt: row.last_used_at,
    lastUsedIp: row.last_used_ip,
    revokedAt: row.revoked_at,
    createdAt: row.created_at,
    status: st.status,
    active: st.active
  };
}

function countActiveAdminTokens() {
  const rows = db.prepare(`
    SELECT t.revoked_at, t.expires_at, t.allowed_uses, t.use_count
    FROM user_invite_tokens t
    JOIN users u ON u.id = t.user_id
    WHERE u.role = 'admin'
  `).all();
  return rows.filter(r => getInviteTokenStatus(r).active).length;
}

/**
 * Shared helper that issues a signed JWT, registers user_sessions, logs audit event, and sets httpOnly cookie.
 */
function issueUserSession(req, res, user, auditAction, auditDetails) {
  const clientIp = req.ip || req.connection?.remoteAddress || '127.0.0.1';
  const userAgent = req.get('user-agent') || 'unknown';

  const tokenPayload = {
    id: user.id,
    username: user.username,
    role: user.role
  };
  const token = jwt.sign(tokenPayload, JWT_SECRET, { expiresIn: JWT_EXPIRES_IN });

  const sessionId = crypto.randomUUID();
  const tokenHash = hashToken(token);
  const expiresAt = new Date(Date.now() + SESSION_MAX_AGE_MS).toISOString();

  try {
    db.prepare(`
      INSERT INTO user_sessions (id, user_id, token_hash, ip_address, user_agent, expires_at)
      VALUES (?, ?, ?, ?, ?, ?)
    `).run(sessionId, user.id, tokenHash, clientIp, userAgent, expiresAt);
  } catch (err) {
    console.error('[Auth] Error saving session to database:', err.message);
  }

  recordAuditLog(user.id, auditAction, auditDetails, clientIp);

  const isHttps = isRequestHttps(req);
  res.cookie('foliotrack_token', token, {
    httpOnly: true,
    secure: isHttps,
    sameSite: 'lax',
    maxAge: SESSION_MAX_AGE_MS,
    path: '/'
  });

  return {
    token,
    user: {
      id: user.id,
      username: user.username,
      email: user.email,
      role: user.role,
      createdAt: user.createdAt
    }
  };
}

/**
 * Helper to record failed login attempts.
 */
function recordFailedLogin(ip, username) {
  try {
    const stmt = db.prepare('INSERT INTO failed_logins (ip_address, username) VALUES (?, ?)');
    stmt.run(ip, username || null);
  } catch (err) {
    console.error('[Auth] Error recording failed login:', err.message);
  }
}

/**
 * Helper to record audit logs.
 */
function recordAuditLog(userId, action, details, ip) {
  try {
    const stmt = db.prepare('INSERT INTO audit_logs (user_id, action, details, ip_address) VALUES (?, ?, ?, ?)');
    stmt.run(userId || null, action, details || null, ip || null);
  } catch (err) {
    console.error('[Auth] Error recording audit log:', err.message);
  }
}

/**
 * GET /api/auth/config
 * Public authentication configuration so login UI knows which auth methods are enabled for this client.
 */
router.get('/config', (req, res) => {
  const passwordLoginEnabled = isPasswordLoginEnabled();
  const passwordLoginLanOnly = isPasswordLoginLanOnly();
  const netInfo = getRequestNetworkInfo(req);
  const passwordLoginAllowedForClient = passwordLoginEnabled && (!passwordLoginLanOnly || netInfo.isLocal);

  return res.json({
    success: true,
    passwordLoginEnabled,
    passwordLoginLanOnly,
    isLocalNetwork: netInfo.isLocal,
    passwordLoginAllowedForClient,
    tokenLoginEnabled: true
  });
});

/**
 * POST /api/auth/login
 * Strict rate-limited username/password login endpoint.
 * Enforces both admin global password toggle and LAN-only origin policy.
 */
router.post('/login', strictLoginLimiter, (req, res) => {
  const { username, password } = req.body || {};
  const netInfo = getRequestNetworkInfo(req);
  const clientIp = netInfo.clientIp || req.ip || req.connection?.remoteAddress || '127.0.0.1';

  if (!isPasswordLoginEnabled()) {
    recordAuditLog(null, 'PASSWORD_LOGIN_BLOCKED', `Tentativo di accesso password bloccato (metodo disabilitato) per "${username || 'unknown'}"`, clientIp);
    return res.status(403).json({
      success: false,
      code: 'PASSWORD_LOGIN_DISABLED',
      error: "L'autenticazione con username e password è stata disabilitata dall'amministratore. Usa un link di invito o la tua chiave di accesso."
    });
  }

  if (isPasswordLoginLanOnly() && !netInfo.isLocal) {
    recordFailedLogin(clientIp, username);
    recordAuditLog(null, 'PASSWORD_LOGIN_INTERNET_BLOCKED', `Tentativo di accesso username/password bloccato da rete Internet (${clientIp}) per "${username || 'unknown'}"`, clientIp);
    return res.status(403).json({
      success: false,
      code: 'PASSWORD_LOGIN_LAN_ONLY',
      error: "L'autenticazione con username e password è consentita solo dalla rete locale (LAN). Da Internet usa un link d'invito o la tua chiave personale."
    });
  }

  if (!username || !password) {
    recordFailedLogin(clientIp, username);
    return res.status(400).json({
      success: false,
      error: 'Username ed email e password sono richiesti.'
    });
  }

  // Look up user by username or email
  const user = db.prepare(`
    SELECT id, username, email, password_hash, role, createdAt
    FROM users
    WHERE username = ? OR email = ?
  `).get(username.trim(), username.trim());

  if (!user) {
    recordFailedLogin(clientIp, username);
    return res.status(401).json({
      success: false,
      error: 'Credenziali non valide.'
    });
  }

  const isPasswordValid = bcrypt.compareSync(password, user.password_hash);
  if (!isPasswordValid) {
    recordFailedLogin(clientIp, username);
    return res.status(401).json({
      success: false,
      error: 'Credenziali non valide.'
    });
  }

  // Security Hardening: Default password "admin123" is permanently deactivated in production
  if (process.env.NODE_ENV !== 'test' && password === 'admin123') {
    recordFailedLogin(clientIp, username);
    recordAuditLog(user.id, 'BLOCKED_DEFAULT_PASSWORD', 'Attempted login with permanently deactivated default password', clientIp);
    return res.status(401).json({
      success: false,
      error: 'Credenziali non valide.'
    });
  }

  const sessionData = issueUserSession(req, res, user, 'LOGIN', `User ${user.username} logged in successfully`);

  return res.json({
    success: true,
    ...sessionData
  });
});

/**
 * POST /api/auth/token-login
 * Authenticates a user using a robust user-specific invite/access token (or invite URL).
 * Uses atomic usage accounting, constant-time hash comparison, expiration & revocation checks.
 */
router.post('/token-login', strictLoginLimiter, (req, res) => {
  const clientIp = req.ip || req.connection?.remoteAddress || '127.0.0.1';
  const rawInput = req.body?.token ?? req.body?.inviteToken ?? req.body?.key ?? '';
  const rawToken = extractRawInviteToken(rawInput);

  if (!rawToken || rawToken.length < 24) {
    recordFailedLogin(clientIp, '[TOKEN_AUTH]');
    return res.status(401).json({
      success: false,
      error: 'Chiave o link di invito non valido.'
    });
  }

  const candidateHash = hashToken(rawToken);
  const candidateBuf = Buffer.from(candidateHash, 'hex');

  const verifyAndConsume = db.transaction(() => {
    const row = db.prepare(`
      SELECT t.id, t.user_id, t.label, t.token_prefix, t.token_hash, t.allowed_uses, t.use_count,
             t.expires_at, t.revoked_at,
             u.id as u_id, u.username, u.email, u.role, u.createdAt
      FROM user_invite_tokens t
      JOIN users u ON u.id = t.user_id
      WHERE t.token_hash = ?
    `).get(candidateHash);

    if (!row || !row.token_hash) {
      return { ok: false, reason: 'NOT_FOUND', userId: null };
    }

    const storedBuf = Buffer.from(row.token_hash, 'hex');
    if (storedBuf.length !== candidateBuf.length || !crypto.timingSafeEqual(storedBuf, candidateBuf)) {
      return { ok: false, reason: 'MISMATCH', userId: row.user_id };
    }

    const statusInfo = getInviteTokenStatus(row);
    if (!statusInfo.active) {
      return { ok: false, reason: statusInfo.status, userId: row.user_id, label: row.label, prefix: row.token_prefix };
    }

    const updateRes = db.prepare(`
      UPDATE user_invite_tokens
      SET use_count = use_count + 1,
          last_used_at = datetime('now'),
          last_used_ip = ?
      WHERE id = ?
        AND revoked_at IS NULL
        AND (allowed_uses IS NULL OR use_count < allowed_uses)
    `).run(clientIp, row.id);

    if (updateRes.changes !== 1) {
      return { ok: false, reason: 'CONCURRENT_EXHAUSTED', userId: row.user_id, label: row.label, prefix: row.token_prefix };
    }

    return {
      ok: true,
      tokenLabel: row.label,
      tokenPrefix: row.token_prefix,
      user: {
        id: row.u_id,
        username: row.username,
        email: row.email,
        role: row.role,
        createdAt: row.createdAt
      }
    };
  });

  const outcome = verifyAndConsume();
  if (!outcome.ok) {
    recordFailedLogin(clientIp, '[TOKEN_AUTH]');
    recordAuditLog(
      outcome.userId,
      'TOKEN_LOGIN_FAILED',
      `Tentativo fallito con chiave (${outcome.reason}${outcome.prefix ? ` • ${outcome.prefix}` : ''})`,
      clientIp
    );
    return res.status(401).json({
      success: false,
      error: 'Chiave o link di invito non valido, scaduto, esaurito o revocato.'
    });
  }

  const sessionData = issueUserSession(
    req,
    res,
    outcome.user,
    'TOKEN_LOGIN',
    `Accesso con chiave/invito "${outcome.tokenLabel}" (${outcome.tokenPrefix})`
  );

  return res.json({
    success: true,
    ...sessionData
  });
});

/**
 * POST /api/auth/logout
 * Clears session cookie and invalidates user session.
 */
router.post('/logout', (req, res) => {
  const clientIp = req.ip || req.connection?.remoteAddress || '127.0.0.1';
  let token = null;

  if (req.cookies && req.cookies.foliotrack_token) {
    token = req.cookies.foliotrack_token;
  } else if (req.headers.authorization) {
    const parts = req.headers.authorization.split(' ');
    if (parts.length === 2 && /^Bearer$/i.test(parts[0])) {
      token = parts[1];
    }
  }

  if (token) {
    try {
      const decoded = jwt.decode(token);
      const tokenHash = hashToken(token);

      // Remove session from DB
      db.prepare('DELETE FROM user_sessions WHERE token_hash = ?').run(tokenHash);

      if (decoded && decoded.id) {
        recordAuditLog(decoded.id, 'LOGOUT', `User ${decoded.username} logged out`, clientIp);
      }
    } catch (err) {
      console.warn('[Auth] Error during logout session invalidation:', err.message);
    }
  }

  const isHttps = isRequestHttps(req);
  res.clearCookie('foliotrack_token', {
    httpOnly: true,
    secure: isHttps,
    sameSite: 'lax',
    path: '/'
  });
  res.clearCookie('token', {
    httpOnly: true,
    secure: isHttps,
    sameSite: 'lax',
    path: '/'
  });

  return res.json({
    success: true,
    message: 'Logout effettuato con successo.'
  });
});

/**
 * GET /api/auth/me
 * Retrieves current authenticated user profile.
 */
router.get('/me', requireAuth, (req, res) => {
  return res.json({
    success: true,
    user: req.user
  });
});

/**
 * Controller to handle credential updates (username and/or password and/or email).
 */
async function handleChangeCredentials(req, res) {
  const userId = req.user.id;
  const clientIp = req.ip || req.connection?.remoteAddress || '127.0.0.1';
  const { currentPassword, newUsername, newPassword, newEmail } = req.body || {};

  // 1. Current password is required for security verification
  if (!currentPassword || typeof currentPassword !== 'string') {
    return res.status(400).json({
      success: false,
      error: 'La password attuale è obbligatoria per confermare le modifiche.'
    });
  }

  // 2. Fetch user with password_hash from DB
  const user = db.prepare('SELECT id, username, email, password_hash, role FROM users WHERE id = ?').get(userId);
  if (!user) {
    return res.status(404).json({
      success: false,
      error: 'Utente non trovato.'
    });
  }

  // 3. Verify current password
  const isMatch = bcrypt.compareSync(currentPassword, user.password_hash);
  if (!isMatch) {
    recordAuditLog(userId, 'FAILED_CREDENTIAL_CHANGE', 'Tentativo di modifica credenziali con password errata', clientIp);
    return res.status(401).json({
      success: false,
      error: 'Password attuale non corretta.'
    });
  }

  let updatedUsername = user.username;
  let updatedEmail = user.email;
  let updatedPasswordHash = user.password_hash;
  const auditChanges = [];

  // 4. Validate and prepare username change
  if (newUsername !== undefined && newUsername !== null) {
    const trimmedUsername = String(newUsername).trim();
    if (!trimmedUsername) {
      return res.status(400).json({
        success: false,
        error: 'Il nuovo username non può essere vuoto.'
      });
    }

    if (trimmedUsername !== user.username) {
      // Username validation: alphanumeric, dot, underscore, hyphen, 3-30 chars
      const usernameRegex = /^[a-zA-Z0-9_.-]{3,30}$/;
      if (!usernameRegex.test(trimmedUsername)) {
        return res.status(400).json({
          success: false,
          error: 'Lo username deve avere tra 3 e 30 caratteri alfanumerici (lettere, numeri, _, -, .).'
        });
      }

      // Check collision (case-insensitive)
      const existingUser = db.prepare('SELECT id FROM users WHERE username = ? COLLATE NOCASE AND id != ?').get(trimmedUsername, userId);
      if (existingUser) {
        return res.status(409).json({
          success: false,
          error: `Lo username "${trimmedUsername}" è già utilizzato da un altro utente.`
        });
      }

      updatedUsername = trimmedUsername;
      auditChanges.push(`username da "${user.username}" a "${trimmedUsername}"`);
    }
  }

  // 5. Validate and prepare password change
  if (newPassword !== undefined && newPassword !== null && String(newPassword).length > 0) {
    const trimmedPassword = String(newPassword);
    if (trimmedPassword.length < 8) {
      return res.status(400).json({
        success: false,
        error: 'La nuova password deve contenere almeno 8 caratteri.'
      });
    }

    if (bcrypt.compareSync(trimmedPassword, user.password_hash)) {
      return res.status(400).json({
        success: false,
        error: 'La nuova password deve essere diversa da quella attuale.'
      });
    }

    const salt = bcrypt.genSaltSync(12);
    updatedPasswordHash = bcrypt.hashSync(trimmedPassword, salt);
    auditChanges.push('password aggiornata');
  }

  // 6. Validate and prepare email change
  if (newEmail !== undefined && newEmail !== null) {
    const trimmedEmail = String(newEmail).trim();
    if (trimmedEmail && trimmedEmail !== user.email) {
      const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
      if (!emailRegex.test(trimmedEmail)) {
        return res.status(400).json({
          success: false,
          error: 'Formato indirizzo email non valido.'
        });
      }

      const existingEmail = db.prepare('SELECT id FROM users WHERE email = ? COLLATE NOCASE AND id != ?').get(trimmedEmail, userId);
      if (existingEmail) {
        return res.status(409).json({
          success: false,
          error: 'L\'indirizzo email è già registrato per un altro utente.'
        });
      }

      updatedEmail = trimmedEmail;
      auditChanges.push(`email da "${user.email}" a "${trimmedEmail}"`);
    }
  }

  if (auditChanges.length === 0) {
    return res.status(400).json({
      success: false,
      error: 'Nessuna modifica rilevata nei dati inseriti.'
    });
  }

  // 7. Update database atomically
  try {
    db.transaction(() => {
      db.prepare(`
        UPDATE users
        SET username = ?, email = ?, password_hash = ?
        WHERE id = ?
      `).run(updatedUsername, updatedEmail, updatedPasswordHash, userId);

      // If password was changed, revoke all other active sessions for security
      if (updatedPasswordHash !== user.password_hash) {
        const currentTokenHash = req.token ? hashToken(req.token) : null;
        if (currentTokenHash) {
          db.prepare('DELETE FROM user_sessions WHERE user_id = ? AND token_hash != ?').run(userId, currentTokenHash);
        } else {
          db.prepare('DELETE FROM user_sessions WHERE user_id = ?').run(userId);
        }
      }
    })();
  } catch (err) {
    console.error('[Auth Error] Error updating user credentials:', err);
    return res.status(500).json({
      success: false,
      error: 'Errore interno durante il salvataggio delle credenziali.'
    });
  }

  // 8. Sign new JWT token with updated username
  const tokenPayload = {
    id: user.id,
    username: updatedUsername,
    role: user.role
  };
  const newToken = jwt.sign(tokenPayload, JWT_SECRET, { expiresIn: JWT_EXPIRES_IN });
  const newTokenHash = hashToken(newToken);
  const expiresAt = new Date(Date.now() + SESSION_MAX_AGE_MS).toISOString();
  const userAgent = req.get('user-agent') || 'unknown';

  try {
    const currentTokenHash = req.token ? hashToken(req.token) : null;
    if (currentTokenHash) {
      db.prepare('UPDATE user_sessions SET token_hash = ?, expires_at = ? WHERE token_hash = ?').run(newTokenHash, expiresAt, currentTokenHash);
    } else {
      const sessionId = crypto.randomUUID();
      db.prepare(`
        INSERT INTO user_sessions (id, user_id, token_hash, ip_address, user_agent, expires_at)
        VALUES (?, ?, ?, ?, ?, ?)
      `).run(sessionId, user.id, newTokenHash, clientIp, userAgent, expiresAt);
    }
  } catch (err) {
    console.warn('[Auth] Error updating session with new token:', err.message);
  }

  // 9. Re-issue cookie
  const isHttps = isRequestHttps(req);
  res.cookie('foliotrack_token', newToken, {
    httpOnly: true,
    secure: isHttps || process.env.COOKIE_SECURE === 'true',
    sameSite: 'lax',
    maxAge: SESSION_MAX_AGE_MS,
    path: '/'
  });

  // 10. Audit log
  recordAuditLog(userId, 'CHANGE_CREDENTIALS', `Credenziali modificate: ${auditChanges.join(', ')}`, clientIp);

  return res.json({
    success: true,
    message: 'Credenziali aggiornate con successo.',
    token: newToken,
    user: {
      id: user.id,
      username: updatedUsername,
      email: updatedEmail,
      role: user.role
    }
  });
}

/**
 * POST /api/auth/change-credentials
 * POST /api/auth/change-password
 * POST /api/auth/change-username
 * Secure endpoints for updating username, password, or email.
 */
router.post('/change-credentials', credentialChangeLimiter, requireAuth, handleChangeCredentials);
router.post('/change-password', credentialChangeLimiter, requireAuth, handleChangeCredentials);
router.post('/change-username', credentialChangeLimiter, requireAuth, handleChangeCredentials);

/**
 * GET /api/auth/security-status
 * Live diagnostic check for Internet exposure readiness and account security.
 */
router.get('/security-status', requireAuth, (req, res) => {
  const userId = req.user.id;
  const user = db.prepare('SELECT id, username, email, password_hash FROM users WHERE id = ?').get(userId);

  const isDefaultPassword = Boolean(user && bcrypt.compareSync('admin123', user.password_hash));
  const isDefaultAdminUsername = Boolean(user && user.username.toLowerCase() === 'admin');
  const isDefaultJwtSecret = !process.env.JWT_SECRET || process.env.JWT_SECRET === 'foliotrack-super-secret-jwt-key-change-in-production-min32chars' || process.env.JWT_SECRET.length < 32;
  const isDefaultEncryptionKey = !process.env.SETTINGS_ENCRYPTION_KEY || process.env.SETTINGS_ENCRYPTION_KEY === 'foliotrack-encryption-secret-key-32chars' || process.env.SETTINGS_ENCRYPTION_KEY.length < 32;
  const isHttps = isRequestHttps(req);
  const isProduction = process.env.NODE_ENV === 'production';
  const trustProxy = Boolean(req.app.get('trust proxy'));
  const passwordLoginEnabled = isPasswordLoginEnabled();
  const passwordLoginLanOnly = isPasswordLoginLanOnly();
  const netInfo = getRequestNetworkInfo(req);
  const tokenRows = db.prepare('SELECT revoked_at, expires_at, allowed_uses, use_count FROM user_invite_tokens').all();
  const activeInviteTokensCount = tokenRows.filter(r => getInviteTokenStatus(r).active).length;

  // Active sessions count
  const sessionRow = db.prepare(`
    SELECT COUNT(*) as count FROM user_sessions
    WHERE user_id = ? AND expires_at > datetime('now')
  `).get(userId);
  const activeSessionsCount = sessionRow ? sessionRow.count : 1;

  // Failed logins last 24 hours
  const failedRow = db.prepare(`
    SELECT COUNT(*) as count FROM failed_logins
    WHERE attempted_at >= datetime('now', '-24 hours')
  `).get();
  const failedLogins24h = failedRow ? failedRow.count : 0;

  // Compute security score & recommendations
  const recommendations = [];
  let score = 100;

  if (passwordLoginEnabled && isDefaultPassword) {
    score -= 40;
    recommendations.push({
      level: 'CRITICAL',
      title: 'Password predefinita attiva',
      message: 'L\'account sta ancora usando la password predefinita "admin123". Cambiala immediatamente prima di esporre l\'app su Internet.'
    });
  }

  if (passwordLoginEnabled && isDefaultAdminUsername) {
    score -= 20;
    recommendations.push({
      level: 'WARNING',
      title: 'Username predefinito "admin"',
      message: 'L\'account sta ancora usando l\'username generico "admin". Si raccomanda di personalizzarlo per impedire attacchi di enumerazione.'
    });
  }

  if (isDefaultJwtSecret) {
    score -= 25;
    recommendations.push({
      level: 'HIGH',
      title: 'Chiave JWT predefinita o debole',
      message: 'Imposta una variabile JWT_SECRET casuale di almeno 32 caratteri in .env per impedire la contraffazione dei token.'
    });
  }

  if (isDefaultEncryptionKey) {
    score -= 20;
    recommendations.push({
      level: 'HIGH',
      title: 'Chiave crittografia impostazioni predefinita',
      message: 'Imposta una chiave SETTINGS_ENCRYPTION_KEY dedicata a 32 caratteri per proteggere i dati sensibili.'
    });
  }

  if (!isHttps) {
    score -= 15;
    recommendations.push({
      level: 'MEDIUM',
      title: 'Connessione HTTP non crittografata',
      message: 'Attiva HTTPS o usa un Reverse Proxy (NGINX, Caddy, Traefik, Cloudflare) per proteggere i dati in transito.'
    });
  }

  return res.json({
    success: true,
    status: {
      score: Math.max(0, score),
      isDefaultPassword: passwordLoginEnabled ? isDefaultPassword : false,
      isDefaultAdminUsername: passwordLoginEnabled ? isDefaultAdminUsername : false,
      passwordLoginEnabled,
      passwordLoginLanOnly,
      isLocalNetwork: netInfo.isLocal,
      activeInviteTokensCount,
      isDefaultJwtSecret,
      isDefaultEncryptionKey,
      isHttps,
      isProduction,
      trustProxy,
      activeSessionsCount,
      failedLogins24h,
      recommendations
    }
  });
});

/**
 * GET /api/auth/sessions
 * Returns all active sessions for the current authenticated user.
 */
router.get('/sessions', requireAuth, (req, res) => {
  const userId = req.user.id;
  const currentTokenHash = req.token ? hashToken(req.token) : null;

  const rows = db.prepare(`
    SELECT id, ip_address, user_agent, created_at, expires_at, token_hash
    FROM user_sessions
    WHERE user_id = ? AND expires_at > datetime('now')
    ORDER BY created_at DESC
  `).all(userId);

  const sessions = rows.map(s => ({
    id: s.id,
    ipAddress: s.ip_address || '127.0.0.1',
    userAgent: s.user_agent || 'Sconosciuto',
    createdAt: s.created_at,
    expiresAt: s.expires_at,
    isCurrent: Boolean(currentTokenHash && s.token_hash === currentTokenHash)
  }));

  return res.json({
    success: true,
    sessions
  });
});

/**
 * DELETE /api/auth/sessions
 * Revokes all active sessions for this user except the current active session.
 */
router.delete('/sessions', requireAuth, (req, res) => {
  const userId = req.user.id;
  const clientIp = req.ip || req.connection?.remoteAddress || '127.0.0.1';
  const currentTokenHash = req.token ? hashToken(req.token) : null;

  if (currentTokenHash) {
    db.prepare('DELETE FROM user_sessions WHERE user_id = ? AND token_hash != ?').run(userId, currentTokenHash);
  } else {
    db.prepare('DELETE FROM user_sessions WHERE user_id = ?').run(userId);
  }

  recordAuditLog(userId, 'REVOKE_SESSIONS', 'Revocate tutte le altre sessioni attive', clientIp);

  return res.json({
    success: true,
    message: 'Tutte le altre sessioni sono state revocate con successo.'
  });
});

/**
 * GET /api/auth/audit-logs
 * Retrieves the recent security audit log entries for the current user.
 */
router.get('/audit-logs', requireAuth, (req, res) => {
  const userId = req.user.id;
  const logs = db.prepare(`
    SELECT id, action, details, ip_address, created_at
    FROM audit_logs
    WHERE user_id = ?
    ORDER BY id DESC
    LIMIT 25
  `).all(userId);

  return res.json({
    success: true,
    logs
  });
});

// ==========================================
// ADMIN AUTHENTICATION SETTINGS & INVITE TOKENS
// ==========================================

/**
 * GET /api/auth/admin/settings
 * Returns global authentication configuration & summary counts (Admin only).
 */
router.get('/admin/settings', requireAuth, requireRole('admin'), (req, res) => {
  const usersCountRow = db.prepare('SELECT COUNT(*) as count FROM users').get();
  const allTokens = db.prepare('SELECT revoked_at, expires_at, allowed_uses, use_count FROM user_invite_tokens').all();
  const activeTokensCount = allTokens.filter(r => getInviteTokenStatus(r).active).length;

  return res.json({
    success: true,
    settings: {
      passwordLoginEnabled: isPasswordLoginEnabled(),
      passwordLoginLanOnly: isPasswordLoginLanOnly(),
      publicInviteFqdn: getSystemSetting('public_invite_fqdn', '') || ''
    },
    summary: {
      usersCount: usersCountRow ? usersCountRow.count : 0,
      activeTokensCount,
      activeAdminTokensCount: countActiveAdminTokens()
    }
  });
});

/**
 * PUT /api/auth/admin/settings
 * Enables or disables username/password authentication globally, restricts it strictly to LAN,
 * and configures the public HTTPS FQDN used for invite links (Admin only).
 */
router.put('/admin/settings', requireAuth, requireRole('admin'), (req, res) => {
  const clientIp = req.ip || req.connection?.remoteAddress || '127.0.0.1';
  const body = req.body || {};
  const hasEnabled = typeof body.passwordLoginEnabled === 'boolean';
  const hasLanOnly = typeof body.passwordLoginLanOnly === 'boolean';
  const hasFqdn = typeof body.publicInviteFqdn === 'string';

  if (!hasEnabled && !hasLanOnly && !hasFqdn) {
    return res.status(400).json({
      success: false,
      error: 'Specifica almeno passwordLoginEnabled, passwordLoginLanOnly o publicInviteFqdn.'
    });
  }

  let normalizedFqdn = getSystemSetting('public_invite_fqdn', '') || '';
  if (hasFqdn) {
    try {
      normalizedFqdn = normalizeHttpsOrigin(body.publicInviteFqdn);
      if (normalizedFqdn && !isFqdnHost(new URL(normalizedFqdn).host)) {
        throw new Error('FQDN richiesto');
      }
    } catch {
      return res.status(400).json({
        success: false,
        error: 'Dominio Pubblico (FQDN) non valido. Inserisci un dominio reale (es. foliotrack.tuodominio.it), non un IP o localhost.'
      });
    }
  }

  const nextEnabled = hasEnabled ? body.passwordLoginEnabled : isPasswordLoginEnabled();
  const nextLanOnly = hasLanOnly ? body.passwordLoginLanOnly : isPasswordLoginLanOnly();

  if (!nextEnabled && countActiveAdminTokens() === 0) {
    return res.status(400).json({
      success: false,
      code: 'ADMIN_TOKEN_REQUIRED',
      error: "Per evitare di rimanere bloccato fuori dall'app, genera prima almeno una chiave/link d'invito attivo per un amministratore."
    });
  }

  if (hasEnabled) {
    setSystemSetting('password_login_enabled', nextEnabled ? 'true' : 'false');
  }
  if (hasLanOnly) {
    setSystemSetting('password_login_lan_only', nextLanOnly ? 'true' : 'false');
  }
  if (hasFqdn) {
    setSystemSetting('public_invite_fqdn', normalizedFqdn);
  }

  recordAuditLog(
    req.user.id,
    'ADMIN_AUTH_SETTINGS_UPDATED',
    `Policy auth aggiornata: password=${nextEnabled ? 'ON' : 'OFF'}, soloLAN=${nextLanOnly ? 'ON' : 'OFF'}${normalizedFqdn ? `, FQDN=${normalizedFqdn}` : ''}`,
    clientIp
  );

  let msg = 'Policy di autenticazione aggiornata.';
  if (!nextEnabled) {
    msg = 'Accesso con username/password disabilitato: consentite solo chiavi o link d\'invito.';
  } else if (nextLanOnly) {
    msg = 'Accesso username/password limitato alla rete locale (LAN); da Internet consentiti solo link/chiavi d\'invito.';
  } else {
    msg = 'Accesso username/password consentito anche fuori dalla rete locale.';
  }

  return res.json({
    success: true,
    settings: {
      passwordLoginEnabled: nextEnabled,
      passwordLoginLanOnly: nextLanOnly,
      publicInviteFqdn: normalizedFqdn
    },
    message: msg
  });
});

/**
 * GET /api/auth/admin/users
 * Lists all registered users along with active token/session counts (Admin only).
 */
router.get('/admin/users', requireAuth, requireRole('admin'), (req, res) => {
  const users = db.prepare(`
    SELECT id, username, email, role, createdAt
    FROM users
    ORDER BY CASE WHEN role = 'admin' THEN 0 WHEN role = 'user' THEN 1 ELSE 2 END, id ASC
  `).all();

  const tokenRows = db.prepare('SELECT user_id, revoked_at, expires_at, allowed_uses, use_count FROM user_invite_tokens').all();
  const sessionRows = db.prepare("SELECT user_id, COUNT(*) as count FROM user_sessions WHERE expires_at > datetime('now') GROUP BY user_id").all();

  const sessionMap = new Map(sessionRows.map(s => [s.user_id, s.count]));
  const activeTokenMap = new Map();
  for (const t of tokenRows) {
    if (getInviteTokenStatus(t).active) {
      activeTokenMap.set(t.user_id, (activeTokenMap.get(t.user_id) || 0) + 1);
    }
  }

  return res.json({
    success: true,
    users: users.map(u => ({
      ...u,
      activeTokensCount: activeTokenMap.get(u.id) || 0,
      activeSessionsCount: sessionMap.get(u.id) || 0
    }))
  });
});

/**
 * POST /api/auth/admin/users
 * Creates a new user account and optionally issues their personal invite link & token (Admin only).
 */
router.post('/admin/users', requireAuth, requireRole('admin'), (req, res) => {
  const clientIp = req.ip || req.connection?.remoteAddress || '127.0.0.1';
  const {
    username,
    email,
    role = 'user',
    password,
    createInvite = true,
    label,
    expiresInDays = 30,
    allowedUses = null,
    grantPortfolioAccess = 'auto'
  } = req.body || {};

  const trimmedUsername = String(username || '').trim();
  const usernameRegex = /^[a-zA-Z0-9_.-]{3,30}$/;
  if (!usernameRegex.test(trimmedUsername)) {
    return res.status(400).json({
      success: false,
      error: 'Lo username deve avere tra 3 e 30 caratteri alfanumerici (lettere, numeri, _, -, .).'
    });
  }

  if (!['admin', 'user', 'viewer'].includes(role)) {
    return res.status(400).json({
      success: false,
      error: 'Ruolo non valido. Valori ammessi: admin, user, viewer.'
    });
  }

  let trimmedEmail = null;
  if (email !== undefined && email !== null && String(email).trim() !== '') {
    trimmedEmail = String(email).trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmedEmail)) {
      return res.status(400).json({
        success: false,
        error: 'Formato indirizzo email non valido.'
      });
    }
    const existingEmail = db.prepare('SELECT id FROM users WHERE email = ? COLLATE NOCASE').get(trimmedEmail);
    if (existingEmail) {
      return res.status(409).json({
        success: false,
        error: 'Indirizzo email già registrato.'
      });
    }
  }

  const existingUser = db.prepare('SELECT id FROM users WHERE username = ? COLLATE NOCASE').get(trimmedUsername);
  if (existingUser) {
    return res.status(409).json({
      success: false,
      error: `Lo username "${trimmedUsername}" è già in uso.`
    });
  }

  let rawPassword = password && String(password).length > 0 ? String(password) : null;
  if (rawPassword && rawPassword.length < 8) {
    return res.status(400).json({
      success: false,
      error: 'La password opzionale deve contenere almeno 8 caratteri.'
    });
  }
  if (!rawPassword) {
    // High-entropy random password for invite-only users so password hash column remains non-empty and unguessable
    rawPassword = crypto.randomBytes(32).toString('hex');
  }

  const passwordHash = bcrypt.hashSync(rawPassword, bcrypt.genSaltSync(12));

  let createdUserId;
  let createdInvite = null;

  db.transaction(() => {
    const info = db.prepare(`
      INSERT INTO users (username, email, password_hash, role)
      VALUES (?, ?, ?, ?)
    `).run(trimmedUsername, trimmedEmail, passwordHash, role);
    createdUserId = Number(info.lastInsertRowid);

    // Grant shared access to existing portfolios when creating non-admin users so their view is populated
    if (role !== 'admin' && grantPortfolioAccess !== 'none') {
      const puRole = (grantPortfolioAccess === 'all_owner' || (grantPortfolioAccess === 'auto' && role === 'user')) ? 'owner' : 'viewer';
      const portfolios = db.prepare('SELECT id FROM portfolios').all();
      const insertPu = db.prepare('INSERT OR IGNORE INTO portfolio_users (portfolio_id, user_id, role) VALUES (?, ?, ?)');
      for (const p of portfolios) {
        insertPu.run(p.id, createdUserId, puRole);
      }
    }

    if (createInvite !== false) {
      createdInvite = createInviteTokenRecord({
        userId: createdUserId,
        label: label || `Invito ${trimmedUsername}`,
        expiresInDays,
        allowedUses,
        createdBy: req.user.id
      });
    }
  })();

  const user = db.prepare('SELECT id, username, email, role, createdAt FROM users WHERE id = ?').get(createdUserId);
  const urlInfo = createdInvite ? resolveInviteUrlInfo(req, createdInvite.rawToken, req.body?.fqdn || null) : null;
  recordAuditLog(req.user.id, 'ADMIN_USER_CREATED', `Creato utente "${trimmedUsername}" (ruolo: ${role})`, clientIp);

  return res.status(201).json({
    success: true,
    user,
    token: createdInvite ? createdInvite.rawToken : null,
    inviteUrl: urlInfo ? urlInfo.inviteUrl : null,
    fqdnConfigured: urlInfo ? urlInfo.fqdnConfigured : false,
    tokenInfo: createdInvite ? createdInvite.tokenInfo : null
  });
});

/**
 * DELETE /api/auth/admin/users/:userId
 * Deletes a user account (cannot delete self or the last remaining admin).
 */
router.delete('/admin/users/:userId', requireAuth, requireRole('admin'), (req, res) => {
  const clientIp = req.ip || req.connection?.remoteAddress || '127.0.0.1';
  const targetId = parseInt(req.params.userId, 10);
  if (!Number.isInteger(targetId) || targetId <= 0) {
    return res.status(400).json({ success: false, error: 'ID utente non valido.' });
  }

  if (targetId === req.user.id) {
    return res.status(400).json({ success: false, error: 'Non puoi eliminare il tuo account attualmente connesso.' });
  }

  const target = db.prepare('SELECT id, username, role FROM users WHERE id = ?').get(targetId);
  if (!target) {
    return res.status(404).json({ success: false, error: 'Utente non trovato.' });
  }

  if (target.role === 'admin') {
    const adminCount = db.prepare("SELECT COUNT(*) as count FROM users WHERE role = 'admin'").get();
    if (!adminCount || adminCount.count <= 1) {
      return res.status(400).json({ success: false, error: 'Impossibile eliminare l\'ultimo amministratore del sistema.' });
    }
  }

  db.prepare('DELETE FROM users WHERE id = ?').run(targetId);
  recordAuditLog(req.user.id, 'ADMIN_USER_DELETED', `Eliminato utente "${target.username}" (ID ${targetId})`, clientIp);

  return res.json({
    success: true,
    message: `Utente "${target.username}" eliminato con successo.`
  });
});

/**
 * POST /api/auth/admin/users/:userId/revoke-sessions
 * Revokes all active sessions for a specific user (Admin only).
 */
router.post('/admin/users/:userId/revoke-sessions', requireAuth, requireRole('admin'), (req, res) => {
  const clientIp = req.ip || req.connection?.remoteAddress || '127.0.0.1';
  const targetId = parseInt(req.params.userId, 10);
  if (!Number.isInteger(targetId) || targetId <= 0) {
    return res.status(400).json({ success: false, error: 'ID utente non valido.' });
  }

  const target = db.prepare('SELECT id, username FROM users WHERE id = ?').get(targetId);
  if (!target) {
    return res.status(404).json({ success: false, error: 'Utente non trovato.' });
  }

  const resDel = db.prepare('DELETE FROM user_sessions WHERE user_id = ?').run(targetId);
  recordAuditLog(req.user.id, 'ADMIN_USER_SESSIONS_REVOKED', `Revocate ${resDel.changes} sessioni di "${target.username}"`, clientIp);

  return res.json({
    success: true,
    revokedCount: resDel.changes,
    message: `Sessioni di "${target.username}" revocate.`
  });
});

/**
 * GET /api/auth/admin/tokens
 * Lists all user-specific invite/access tokens with computed status (Admin only).
 */
router.get('/admin/tokens', requireAuth, requireRole('admin'), (req, res) => {
  const rows = db.prepare(`
    SELECT t.id, t.user_id, t.label, t.token_prefix, t.allowed_uses, t.use_count,
           t.expires_at, t.last_used_at, t.last_used_ip, t.revoked_at, t.created_at,
           u.username, u.role
    FROM user_invite_tokens t
    JOIN users u ON u.id = t.user_id
    ORDER BY t.created_at DESC
  `).all();

  return res.json({
    success: true,
    tokens: rows.map(formatInviteTokenRow)
  });
});

/**
 * POST /api/auth/admin/tokens
 * Generates a new user-specific invite/access key and returns the raw secret & invite link once (Admin only).
 */
router.post('/admin/tokens', requireAuth, requireRole('admin'), (req, res) => {
  const clientIp = req.ip || req.connection?.remoteAddress || '127.0.0.1';
  const { userId, label, expiresInDays = 30, allowedUses = null } = req.body || {};

  const parsedUserId = parseInt(userId, 10);
  if (!Number.isInteger(parsedUserId) || parsedUserId <= 0) {
    return res.status(400).json({ success: false, error: 'Seleziona un utente valido.' });
  }

  const targetUser = db.prepare('SELECT id, username, role FROM users WHERE id = ?').get(parsedUserId);
  if (!targetUser) {
    return res.status(404).json({ success: false, error: 'Utente destinatario non trovato.' });
  }

  const created = createInviteTokenRecord({
    userId: parsedUserId,
    label: label || `Chiave ${targetUser.username}`,
    expiresInDays,
    allowedUses,
    createdBy: req.user.id
  });

  recordAuditLog(
    req.user.id,
    'INVITE_TOKEN_CREATED',
    `Creata chiave/link "${created.tokenInfo.label}" (${created.tokenInfo.tokenPrefix}) per utente "${targetUser.username}"`,
    clientIp
  );

  const urlInfo = resolveInviteUrlInfo(req, created.rawToken, req.body?.fqdn || null);

  return res.status(201).json({
    success: true,
    token: created.rawToken,
    inviteUrl: urlInfo.inviteUrl,
    fqdnConfigured: urlInfo.fqdnConfigured,
    tokenInfo: created.tokenInfo
  });
});

/**
 * DELETE /api/auth/admin/tokens/:tokenId
 * Revokes an invite/access token immediately (Admin only).
 */
router.delete('/admin/tokens/:tokenId', requireAuth, requireRole('admin'), (req, res) => {
  const clientIp = req.ip || req.connection?.remoteAddress || '127.0.0.1';
  const { tokenId } = req.params;

  const existing = db.prepare(`
    SELECT t.id, t.user_id, t.label, t.token_prefix, t.revoked_at, u.username, u.role
    FROM user_invite_tokens t
    JOIN users u ON u.id = t.user_id
    WHERE t.id = ?
  `).get(tokenId);

  if (!existing) {
    return res.status(404).json({ success: false, error: 'Chiave/token non trovata.' });
  }

  if (!existing.revoked_at) {
    if (!isPasswordLoginEnabled() && existing.role === 'admin' && countActiveAdminTokens() <= 1) {
      return res.status(400).json({
        success: false,
        error: "Impossibile revocare l'unica chiave admin attiva mentre l'accesso con password è disabilitato."
      });
    }
    db.prepare("UPDATE user_invite_tokens SET revoked_at = datetime('now') WHERE id = ?").run(tokenId);
    recordAuditLog(
      req.user.id,
      'INVITE_TOKEN_REVOKED',
      `Revocata chiave "${existing.label}" (${existing.token_prefix}) per "${existing.username}"`,
      clientIp
    );
  }

  return res.json({
    success: true,
    message: `Chiave "${existing.label}" revocata con successo.`
  });
});

module.exports = router;

