// The login limiter slows password guessing without getting in the way of
// people who know their password.
//
// It used to count EVERY attempt, successful ones included, so a demo that
// signed in as several accounts in a row locked the presenter out after ten
// logins. It now counts only failed attempts (skipSuccessfulRequests in
// routes/authRoutes.js). These tests pin both halves of that:
//   - correct logins never use up the limit;
//   - ten wrong passwords still block the connection, right password or not.
//
// A file of its own on purpose: node --test runs each file in a separate
// process, and the limiter's counter lives in memory, so exhausting it here
// cannot leak into any other suite.

// The production ceiling, whatever the developer's .env raises it to. Set
// before the app is required: config/rateLimits.js reads it once at load,
// and dotenv never overrides a variable that is already set.
process.env.LOGIN_RATE_LIMIT_MAX = '10';
process.env.LOGIN_RATE_LIMIT_WINDOW_MINUTES = '15';
// As on Railway: the app runs behind a proxy, so every request arrives from
// the proxy's address and the client's own IP is in X-Real-IP.
process.env.TRUST_PROXY = 'true';

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

const { startTestServer } = require('./helpers/testServer');
const { createClient } = require('./helpers/client');
const fixtures = require('./helpers/fixtures');
const { pool } = require('../../config/db');

const FIXTURE_PASSWORD = 'IntegrationTest123!';

let server;
let api;
let user;

before(async () => {
  server = await startTestServer();
  api = createClient(server.baseUrl);
  user = await fixtures.createStaffUser('registrar', 'login-limit');
});

after(async () => {
  try {
    await pool.query('DELETE FROM users WHERE id = $1', [user.id]);
  } finally {
    await server.close();
    await pool.end();
  }
});

// Runs first: with a fresh counter, more correct logins than the ceiling
// must all succeed. Before the fix the eleventh one was refused.
test('correct logins do not count towards the limit', async () => {
  for (let i = 1; i <= 15; i += 1) {
    const res = await api.post('/api/auth/login', { body: { email: user.email, password: FIXTURE_PASSWORD } });
    assert.equal(res.status, 200, `correct login #${i} was refused (${res.status})`);
  }
});

test('ten wrong passwords block the connection, even for the right password', async () => {
  for (let i = 1; i <= 10; i += 1) {
    const res = await api.post('/api/auth/login', { body: { email: user.email, password: 'wrong-password' } });
    assert.equal(res.status, 401, `wrong attempt #${i} should be refused as wrong, got ${res.status}`);
  }
  const blocked = await api.post('/api/auth/login', { body: { email: user.email, password: FIXTURE_PASSWORD } });
  assert.equal(blocked.status, 429);
  assert.match(blocked.body.error, /Too many login attempts/);
});

// Behind Railway's proxy, req.ip is one of a handful of proxy addresses, so
// keying on it put the whole school on a few shared counters: one person's
// wrong passwords (and, before, everyone's correct logins) locked out others.
// The limiter keys on X-Real-IP, which Railway's edge sets to the client's IP.
async function login(realIp, password) {
  const response = await fetch(`${server.baseUrl}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Real-IP': realIp },
    body: JSON.stringify({ email: user.email, password }),
  });
  return response.status;
}

test('behind the proxy, each client IP has its own counter', async () => {
  for (let i = 1; i <= 10; i += 1) {
    assert.equal(await login('203.0.113.7', 'wrong-password'), 401, `wrong attempt #${i}`);
  }
  assert.equal(await login('203.0.113.7', FIXTURE_PASSWORD), 429, 'the guessing client is blocked');
  assert.equal(await login('203.0.113.8', FIXTURE_PASSWORD), 200, 'another client is not');
});
