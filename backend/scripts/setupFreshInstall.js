// One-step setup for a brand-new installation on a single computer (the
// flash-drive copy): an empty database with the full schema and one admin
// account, and nothing else — no students, staff, sections or grades.
//
//   npm run setup:fresh        (or "SETUP (run once).bat" at the top level)
//
// Steps:
//   1. start the embedded PostgreSQL (config/embeddedPostgres.js), which
//      creates an empty data directory on the very first run;
//   2. apply every migration in migrations/ (node-pg-migrate, the same tool
//      and the same PG* settings `npm run migrate:up` uses);
//   3. create the first admin from ADMIN_EMAIL / ADMIN_PASSWORD in .env,
//      who must change that password at the first sign-in;
//   4. stop the database again, so START.bat starts from a clean state.
//
// Safe to run again: applied migrations are skipped and the admin step does
// nothing once an admin exists. It never deletes anything.
const path = require('path');
const { spawnSync } = require('child_process');
require('dotenv').config({ path: path.join(__dirname, '..', '.env'), quiet: true });

const { startEmbeddedPostgres, stopEmbeddedPostgres } = require('../config/embeddedPostgres');

function runMigrations() {
  // The package's export map hides its bin/ folder from require.resolve, so
  // the CLI is found by its path inside node_modules.
  const cli = path.join(__dirname, '..', 'node_modules', 'node-pg-migrate', 'bin', 'node-pg-migrate.js');
  const result = spawnSync(process.execPath, [cli, 'up'], {
    cwd: path.join(__dirname, '..'),
    env: process.env,
    stdio: 'inherit',
  });
  if (result.status !== 0) throw new Error('Database migrations failed (see the messages above).');
}

async function seedFirstAdmin() {
  const { pool } = require('../config/db');
  const userModel = require('../models/userModel');
  try {
    const email = process.env.ADMIN_EMAIL;
    const password = process.env.ADMIN_PASSWORD;
    if (!email || !password) throw new Error('Set ADMIN_EMAIL and ADMIN_PASSWORD in backend/.env.');
    const { rows } = await pool.query("SELECT email FROM users WHERE role = 'admin' LIMIT 1");
    if (rows.length > 0) {
      console.log(`An admin account already exists (${rows[0].email}) — not creating another.`);
      return;
    }
    await userModel.createUser({
      email,
      password,
      fullName: process.env.ADMIN_FULL_NAME || 'System Administrator',
      role: 'admin',
      mustChangePassword: true,
    });
    console.log(`Created the admin account ${email}. It must change its password at the first sign-in.`);
  } finally {
    await pool.end();
  }
}

async function main() {
  if (process.env.USE_EMBEDDED_DB !== 'true') {
    throw new Error('This setup is for the built-in database (USE_EMBEDDED_DB=true). On Railway, follow the deployment guide.');
  }
  console.log('1/3 Starting the built-in database (the first run takes a minute)...');
  await startEmbeddedPostgres();
  try {
    console.log('2/3 Creating the tables...');
    runMigrations();
    console.log('3/3 Creating the admin account...');
    await seedFirstAdmin();
  } finally {
    await stopEmbeddedPostgres();
  }
  console.log('\nSetup complete. Start the portal with START.bat (or: npm start).');
}

main().then(
  () => process.exit(0),
  (error) => {
    console.error(`\nSetup failed: ${error.message}`);
    // An explicit exit code, so "SETUP (run once).bat" can tell failure
    // from success.
    process.exit(1);
  }
);
