'use strict';
// Database selector: PostgreSQL (Supabase) when DATABASE_URL is set; otherwise the SQLite file used for local development/tests.
const SB = require('./supabase-env');
// 1) DATABASE_URL (direct Postgres)  2) SUPABASE_URL + SUPABASE_SECRET_KEY (Supabase REST API only)  3) local SQLite file (development/tests)
if (process.env.DATABASE_URL || SB.restEnabled()) module.exports = require('./pgdb');
else {
  if (process.env.NODE_ENV === 'production' && process.env.ALLOW_LOCAL_DB !== '1') throw new Error('Production requires SUPABASE_URL + SUPABASE_SECRET_KEY (or DATABASE_URL). TopChat will not store accounts on local disk in production.');
  module.exports = require('./db-sqlite');
}
