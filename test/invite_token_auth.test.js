const { test, describe, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const http = require('http');

const TEST_DB = path.join(__dirname, 'test_invite_token_auth.db');
process.env.DB_PATH = TEST_DB;
process.env.JWT_SECRET = 'test-secret-jwt-very-long-and-secure-12345';
process.env.ADMIN_PASSWORD = 'AdminStrongPassword2026!';
process.env.ADMIN_USERNAME = 'admin';

const { initDb, closeDb, getDb } = require('../src/db');
const { isPrivateOrLoopbackIp, getRequestNetworkInfo } = require('../src/middlewares/securityMiddleware');
const app = require('../src/app');

let server;
let baseUrl;

describe('Admin Password Auth Toggle & User-Specific Invite Token Authentication', () => {
  before(async () => {
    if (fs.existsSync(TEST_DB)) fs.unlinkSync(TEST_DB);
    initDb(TEST_DB);

    await new Promise((resolve) => {
      server = http.createServer(app);
      server.listen(0, '127.0.0.1', () => {
        baseUrl = `http://127.0.0.1:${server.address().port}`;
        resolve();
      });
    });
  });

  after(async () => {
    await new Promise((resolve) => server.close(resolve));
    closeDb();
    for (const f of [TEST_DB, `${TEST_DB}-wal`, `${TEST_DB}-shm`]) {
      if (fs.existsSync(f)) fs.unlinkSync(f);
    }
  });

  let adminToken;
  let adminUserId;
  let viewerUserId;
  let viewerTokenRaw;
  let viewerInviteUrl;
  let viewerCookie;
  let adminInviteTokenId;
  let adminInviteRaw;
  let singleUseTokenRaw;

  test('1. GET /api/auth/config defaults to passwordLoginEnabled=true, passwordLoginLanOnly=true, and tokenLoginEnabled=true', async () => {
    const res = await fetch(`${baseUrl}/api/auth/config`);
    assert.equal(res.status, 200);
    const data = await res.json();
    assert.equal(data.success, true);
    assert.equal(data.passwordLoginEnabled, true);
    assert.equal(data.passwordLoginLanOnly, true);
    assert.equal(data.isLocalNetwork, true);
    assert.equal(data.passwordLoginAllowedForClient, true);
    assert.equal(data.tokenLoginEnabled, true);

    // Simulated Internet client via reverse proxy headers sees passwordLoginAllowedForClient=false
    const extRes = await fetch(`${baseUrl}/api/auth/config`, {
      headers: { 'X-Forwarded-For': '203.0.113.50' }
    });
    const extData = await extRes.json();
    assert.equal(extData.isLocalNetwork, false);
    assert.equal(extData.passwordLoginAllowedForClient, false);
    assert.equal(extData.tokenLoginEnabled, true);
  });

  test('2. Admin logs in with password and cannot disable password auth without an active admin token', async () => {
    const loginRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'admin', password: 'AdminStrongPassword2026!' })
    });
    assert.equal(loginRes.status, 200);
    const loginData = await loginRes.json();
    adminToken = loginData.token;
    adminUserId = loginData.user.id;

    const disableRes = await fetch(`${baseUrl}/api/auth/admin/settings`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ passwordLoginEnabled: false })
    });
    assert.equal(disableRes.status, 400);
    const disableData = await disableRes.json();
    assert.equal(disableData.code, 'ADMIN_TOKEN_REQUIRED');
  });

  test('3. Admin creates a viewer user with a personal invite link and hash-only DB storage', async () => {
    const createRes = await fetch(`${baseUrl}/api/auth/admin/users`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({
        username: 'marco_viewer',
        email: 'marco@example.com',
        role: 'viewer',
        label: 'iPhone Marco',
        expiresInDays: 30,
        allowedUses: null
      })
    });
    assert.equal(createRes.status, 201);
    const data = await createRes.json();
    assert.equal(data.success, true);
    assert.equal(data.user.username, 'marco_viewer');
    assert.equal(data.user.role, 'viewer');
    assert.ok(data.token && data.token.startsWith('ftk_') && data.token.length >= 40);
    assert.ok(data.inviteUrl.startsWith('https://') && data.inviteUrl.includes('/login.html#invite=ftk_'), 'Invite URL must always use HTTPS even from local HTTP');

    viewerUserId = data.user.id;
    viewerTokenRaw = data.token;
    viewerInviteUrl = data.inviteUrl;

    // Verify raw token is NOT persisted in DB (only SHA-256 hash)
    const dbRow = getDb().prepare('SELECT * FROM user_invite_tokens WHERE id = ?').get(data.tokenInfo.id);
    assert.ok(dbRow);
    assert.notEqual(dbRow.token_hash, viewerTokenRaw);
    assert.equal(dbRow.token_hash.length, 64);
  });

  test('4. Token login works with full invite URL, grants session & view access, and enforces admin RBAC', async () => {
    const tokRes = await fetch(`${baseUrl}/api/auth/token-login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: viewerInviteUrl })
    });
    assert.equal(tokRes.status, 200);
    const tokData = await tokRes.json();
    assert.equal(tokData.success, true);
    assert.equal(tokData.user.username, 'marco_viewer');
    assert.equal(tokData.user.role, 'viewer');
    assert.ok(tokData.token);

    const setCookie = tokRes.headers.get('set-cookie');
    assert.ok(setCookie && setCookie.includes('foliotrack_token='));
    viewerCookie = setCookie.split(';')[0];

    // View access succeeds with invite session cookie
    const dashRes = await fetch(`${baseUrl}/`, { headers: { Cookie: viewerCookie } });
    assert.equal(dashRes.status, 200);

    // Non-admin viewer cannot access admin auth endpoints
    const forbiddenRes = await fetch(`${baseUrl}/api/auth/admin/settings`, {
      headers: { Authorization: `Bearer ${tokData.token}` }
    });
    assert.equal(forbiddenRes.status, 403);
  });

  test('5. Single-use invite token allows exactly 1 login and rejects reuse, expired, or revoked tokens', async () => {
    const oneUseRes = await fetch(`${baseUrl}/api/auth/admin/tokens`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({
        userId: viewerUserId,
        label: 'Link Monouso',
        expiresInDays: 7,
        allowedUses: 1
      })
    });
    assert.equal(oneUseRes.status, 201);
    const oneUseData = await oneUseRes.json();
    singleUseTokenRaw = oneUseData.token;

    // 1st use succeeds
    const firstTry = await fetch(`${baseUrl}/api/auth/token-login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: singleUseTokenRaw })
    });
    assert.equal(firstTry.status, 200);

    // 2nd use fails cleanly
    const secondTry = await fetch(`${baseUrl}/api/auth/token-login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: singleUseTokenRaw })
    });
    assert.equal(secondTry.status, 401);

    // Create and test an already-expired token directly via DB timestamp adjustment
    const expCreate = await fetch(`${baseUrl}/api/auth/admin/tokens`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ userId: viewerUserId, label: 'Token Scaduto', expiresInDays: 1 })
    });
    const expData = await expCreate.json();
    getDb().prepare("UPDATE user_invite_tokens SET expires_at = '2020-01-01T00:00:00.000Z' WHERE id = ?")
      .run(expData.tokenInfo.id);

    const expTry = await fetch(`${baseUrl}/api/auth/token-login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: expData.token })
    });
    assert.equal(expTry.status, 401);

    // Revoke viewer reusable token and verify subsequent login fails
    const revRes = await fetch(`${baseUrl}/api/auth/admin/tokens/${oneUseData.tokenInfo.id}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${adminToken}` }
    });
    assert.equal(revRes.status, 200);

    const revViewerMain = await fetch(`${baseUrl}/api/auth/admin/tokens`, {
      headers: { Authorization: `Bearer ${adminToken}` }
    });
    const tokensList = (await revViewerMain.json()).tokens;
    const mainTok = tokensList.find(t => t.label === 'iPhone Marco');
    await fetch(`${baseUrl}/api/auth/admin/tokens/${mainTok.id}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${adminToken}` }
    });

    const revokedTry = await fetch(`${baseUrl}/api/auth/token-login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: viewerTokenRaw })
    });
    assert.equal(revokedTry.status, 401);
  });

  test('6. Admin issues an admin key, disables password login, blocks password attempts, and logs in via admin key', async () => {
    const createAdmTok = await fetch(`${baseUrl}/api/auth/admin/tokens`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ userId: adminUserId, label: 'Chiave Principale Admin', expiresInDays: 90 })
    });
    assert.equal(createAdmTok.status, 201);
    const admTokData = await createAdmTok.json();
    adminInviteTokenId = admTokData.tokenInfo.id;
    adminInviteRaw = admTokData.token;

    // Disable username/password authentication globally
    const disableRes = await fetch(`${baseUrl}/api/auth/admin/settings`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ passwordLoginEnabled: false })
    });
    assert.equal(disableRes.status, 200);

    // Public config reflects disabled state
    const cfgRes = await fetch(`${baseUrl}/api/auth/config`);
    const cfgData = await cfgRes.json();
    assert.equal(cfgData.passwordLoginEnabled, false);

    // Even valid password login is blocked with 403 PASSWORD_LOGIN_DISABLED
    const pwdAttempt = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'admin', password: 'AdminStrongPassword2026!' })
    });
    assert.equal(pwdAttempt.status, 403);
    const pwdAttemptData = await pwdAttempt.json();
    assert.equal(pwdAttemptData.code, 'PASSWORD_LOGIN_DISABLED');

    // Cannot revoke the last active admin key while password login is disabled
    const blockRevoke = await fetch(`${baseUrl}/api/auth/admin/tokens/${adminInviteTokenId}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${adminToken}` }
    });
    assert.equal(blockRevoke.status, 400);

    // Admin logs in via invite key successfully
    const admKeyLogin = await fetch(`${baseUrl}/api/auth/token-login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: adminInviteRaw })
    });
    assert.equal(admKeyLogin.status, 200);
    const admKeyData = await admKeyLogin.json();
    assert.equal(admKeyData.user.role, 'admin');

    // Re-enable password login and verify login works again
    const reEnableRes = await fetch(`${baseUrl}/api/auth/admin/settings`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${admKeyData.token}` },
      body: JSON.stringify({ passwordLoginEnabled: true })
    });
    assert.equal(reEnableRes.status, 200);

    const pwdOk = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'admin', password: 'AdminStrongPassword2026!' })
    });
    assert.equal(pwdOk.status, 200);
  });

  test('7. Admin revoking a user session immediately blocks both API and private HTML view access', async () => {
    const revSessRes = await fetch(`${baseUrl}/api/auth/admin/users/${viewerUserId}/revoke-sessions`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminToken}` }
    });
    assert.equal(revSessRes.status, 200);

    const viewRes = await fetch(`${baseUrl}/`, { headers: { Cookie: viewerCookie }, redirect: 'manual' });
    assert.equal(viewRes.status, 302);
    assert.ok(viewRes.headers.get('location').includes('login.html'));
  });

  test('8. Frontend login.html and Settings UI expose token login, #invite auto-handling, and admin controls', () => {
    const loginHtml = fs.readFileSync(path.join(__dirname, '../public/login.html'), 'utf8');
    const settingsHtml = fs.readFileSync(path.join(__dirname, '../private_views/settings.html'), 'utf8');
    const settingsMobHtml = fs.readFileSync(path.join(__dirname, '../private_views/settings_mobile.html'), 'utf8');
    const settingsJs = fs.readFileSync(path.join(__dirname, '../public/settings.js'), 'utf8');
    const styleCss = fs.readFileSync(path.join(__dirname, '../public/dist/style.css'), 'utf8');

    assert.ok(loginHtml.includes('/api/auth/config') && loginHtml.includes('/api/auth/token-login'));
    assert.ok(loginHtml.includes('PASSWORD_LOGIN_LAN_ONLY') && loginHtml.includes('passwordLoginAllowedForClient'));
    assert.ok(loginHtml.includes('tokenLoginForm') && loginHtml.includes('extractInviteFromLocation'));
    assert.ok(settingsHtml.includes('admin-auth-section') && settingsHtml.includes('admin-password-login-toggle') && settingsHtml.includes('admin-password-lan-only-toggle'));
    assert.ok(settingsHtml.includes('id="btn-admin-create-token"') && settingsMobHtml.includes('id="btn-admin-create-token-m"'));
    assert.ok(styleCss.includes('bg-sky-600'), 'Compiled CSS must include bg-sky-600 so admin token buttons are clearly visible');
    assert.ok(settingsMobHtml.includes('admin-auth-section-m') && settingsMobHtml.includes('admin-password-login-toggle-m') && settingsMobHtml.includes('admin-password-lan-only-toggle-m'));
    assert.ok(settingsJs.includes('/api/auth/admin/settings') && settingsJs.includes('/api/auth/admin/tokens') && settingsJs.includes('passwordLoginLanOnly'));
  });

  test('9. LAN vs Internet detection prevents X-Forwarded-For spoofing and blocks Internet password login while allowing tokens', async () => {
    // Unit verification of IP classification & anti-spoofing
    assert.equal(isPrivateOrLoopbackIp('127.0.0.1'), true);
    assert.equal(isPrivateOrLoopbackIp('::1'), true);
    assert.equal(isPrivateOrLoopbackIp('::ffff:192.168.1.42'), true);
    assert.equal(isPrivateOrLoopbackIp('10.20.30.40'), true);
    assert.equal(isPrivateOrLoopbackIp('172.18.0.5'), true);
    assert.equal(isPrivateOrLoopbackIp('192.168.0.10'), true);
    assert.equal(isPrivateOrLoopbackIp('8.8.8.8'), false);
    assert.equal(isPrivateOrLoopbackIp('172.32.0.1'), false);

    // Direct public peer cannot spoof X-Forwarded-For=127.0.0.1
    assert.equal(
      getRequestNetworkInfo({ socket: { remoteAddress: '203.0.113.99' }, headers: { 'x-forwarded-for': '127.0.0.1' } }).isLocal,
      false
    );
    // Reverse-proxied Internet request with spoofed leftmost IP + proxy-appended public IP is caught
    assert.equal(
      getRequestNetworkInfo({ socket: { remoteAddress: '127.0.0.1' }, headers: { 'x-forwarded-for': '127.0.0.1, 203.0.113.99' } }).isLocal,
      false
    );
    // Reverse-proxied LAN client stays local
    assert.equal(
      getRequestNetworkInfo({ socket: { remoteAddress: '127.0.0.1' }, headers: { 'x-forwarded-for': '192.168.1.25' } }).isLocal,
      true
    );

    // Internet password login blocked with 403 PASSWORD_LOGIN_LAN_ONLY even with valid password
    const internetPwdRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Forwarded-For': '127.0.0.1, 203.0.113.50'
      },
      body: JSON.stringify({ username: 'admin', password: 'AdminStrongPassword2026!' })
    });
    assert.equal(internetPwdRes.status, 403);
    const internetPwdData = await internetPwdRes.json();
    assert.equal(internetPwdData.code, 'PASSWORD_LOGIN_LAN_ONLY');

    const blockedAudit = getDb().prepare("SELECT * FROM audit_logs WHERE action = 'PASSWORD_LOGIN_INTERNET_BLOCKED'").get();
    assert.ok(blockedAudit, 'Audit log should record blocked Internet password login attempt');

    // Invite token login from Internet succeeds smoothly
    const internetTokRes = await fetch(`${baseUrl}/api/auth/token-login`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'CF-Connecting-IP': '198.51.100.77'
      },
      body: JSON.stringify({ token: adminInviteRaw })
    });
    assert.equal(internetTokRes.status, 200);

    // Admin can optionally allow password login from Internet and restore LAN-only restriction
    const allowExtRes = await fetch(`${baseUrl}/api/auth/admin/settings`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ passwordLoginLanOnly: false })
    });
    assert.equal(allowExtRes.status, 200);

    const extAllowedLogin = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '203.0.113.50' },
      body: JSON.stringify({ username: 'admin', password: 'AdminStrongPassword2026!' })
    });
    assert.equal(extAllowedLogin.status, 200);

    // Re-enable LAN-only
    await fetch(`${baseUrl}/api/auth/admin/settings`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ passwordLoginLanOnly: true })
    });
  });

  test('10. Invite links always enforce HTTPS and resolve configured public FQDN (with env fallback)', async () => {
    // Reject malformed FQDN
    const badFqdnRes = await fetch(`${baseUrl}/api/auth/admin/settings`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ publicInviteFqdn: 'http:///bad-path' })
    });
    assert.equal(badFqdnRes.status, 400);

    // Normalize bare / http FQDN into https://<host>
    const setFqdnRes = await fetch(`${baseUrl}/api/auth/admin/settings`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ publicInviteFqdn: 'http://foliotrack.casa-esempio.it:8443/' })
    });
    assert.equal(setFqdnRes.status, 200);
    const setFqdnData = await setFqdnRes.json();
    assert.equal(setFqdnData.settings.publicInviteFqdn, 'https://foliotrack.casa-esempio.it:8443');

    // Newly generated token uses https://<FQDN>/login.html#invite=...
    const fqdnTokRes = await fetch(`${baseUrl}/api/auth/admin/tokens`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ userId: adminUserId, label: 'Remote FQDN Test', expiresInDays: 7 })
    });
    assert.equal(fqdnTokRes.status, 201);
    const fqdnTokData = await fqdnTokRes.json();
    assert.equal(fqdnTokData.fqdnConfigured, true);
    assert.ok(
      fqdnTokData.inviteUrl.startsWith('https://foliotrack.casa-esempio.it:8443/login.html#invite=ftk_'),
      `Expected HTTPS FQDN URL, got: ${fqdnTokData.inviteUrl}`
    );

    // Clear DB setting and verify ALLOWED_ORIGINS FQDN fallback also builds https://
    await fetch(`${baseUrl}/api/auth/admin/settings`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ publicInviteFqdn: '' })
    });
    const prevAllowed = process.env.ALLOWED_ORIGINS;
    process.env.ALLOWED_ORIGINS = 'http://localhost:3000,https://finance.esempio.org';
    try {
      const envTokRes = await fetch(`${baseUrl}/api/auth/admin/tokens`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
        body: JSON.stringify({ userId: adminUserId, label: 'Env Fallback Test', expiresInDays: 7 })
      });
      const envTokData = await envTokRes.json();
      assert.equal(envTokData.fqdnConfigured, true);
      assert.ok(envTokData.inviteUrl.startsWith('https://finance.esempio.org/login.html#invite=ftk_'));
    } finally {
      if (prevAllowed === undefined) delete process.env.ALLOWED_ORIGINS;
      else process.env.ALLOWED_ORIGINS = prevAllowed;
    }

    // Settings UI includes FQDN inputs
    const settingsHtml = fs.readFileSync(path.join(__dirname, '../private_views/settings.html'), 'utf8');
    const settingsMobHtml = fs.readFileSync(path.join(__dirname, '../private_views/settings_mobile.html'), 'utf8');
    assert.ok(settingsHtml.includes('id="admin-invite-fqdn"') && settingsMobHtml.includes('id="admin-invite-fqdn-m"'));
  });
});
