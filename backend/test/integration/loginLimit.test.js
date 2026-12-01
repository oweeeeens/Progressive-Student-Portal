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
