'use strict';

const bcrypt = require('bcryptjs');
const { createRuntimeDatabase } = require('../database');

async function main() {
  const username = process.env.RKM_ADMIN_ID?.trim();
  const displayName = process.env.RKM_ADMIN_NAME?.trim();
  const email = process.env.RKM_ADMIN_EMAIL?.trim().toLowerCase();
  const password = process.env.RKM_ADMIN_PASSWORD;

  if (!username || !displayName || !email) {
    throw new Error('Set RKM_ADMIN_ID, RKM_ADMIN_NAME, and RKM_ADMIN_EMAIL before running this command.');
  }
  if (!/^[A-Z0-9][A-Z0-9_-]{2,31}$/i.test(username)) {
    throw new Error('RKM_ADMIN_ID must be 3–32 letters, numbers, hyphens, or underscores.');
  }
  if (displayName.length > 120) throw new Error('RKM_ADMIN_NAME must be at most 120 characters.');
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error('RKM_ADMIN_EMAIL must be a valid email address.');
  if (password && password.length < 12) {
    throw new Error('RKM_ADMIN_PASSWORD must be at least 12 characters long.');
  }

  const db = await createRuntimeDatabase();
  try {
    const passwordHash = password ? await bcrypt.hash(password, 12) : null;
    await db.prepare(`
      INSERT INTO users (username, email, password_hash, role, display_name)
      VALUES (?, ?, ?, 'admin', ?)
    `).run(username, email, passwordHash, displayName);
    console.log(`Administrator created. Sign in with Google using ${email}.`);
  } finally {
    await db.close();
  }
}

main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
