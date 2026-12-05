'use strict';
// One place that reads the Supabase settings. Accepts the new key names and the legacy ones.
//   SUPABASE_URL, SUPABASE_SECRET_KEY (sb_secret_… or legacy service_role JWT), SUPABASE_PUBLISHABLE_KEY (sb_publishable_… or legacy anon JWT)
const env = () => ({
  url: String(process.env.SUPABASE_URL || '').trim().replace(/\/+$/, ''),
  secretKey: String(process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim(),
  // optional overrides (tests / unusual setups) when the database API lives elsewhere than storage
  dbUrl: String(process.env.SUPABASE_DB_URL || process.env.SUPABASE_URL || '').trim().replace(/\/+$/, ''),
  dbKey: String(process.env.SUPABASE_DB_KEY || process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim(),
  publishableKey: String(process.env.SUPABASE_PUBLISHABLE_KEY || process.env.SUPABASE_ANON_KEY || '').trim(),
});
// new-style keys (sb_…) go in the apikey header only; legacy JWT keys also go in Authorization
const headers = (key, extra = {}) => ({ apikey: key, ...(key.startsWith('eyJ') ? { Authorization: 'Bearer ' + key } : {}), ...extra });
const restEnabled = () => { const e = env(); return !!(e.dbUrl && e.dbKey) && process.env.TOPCHAT_DB !== 'sqlite' && !process.env.DATABASE_URL; };
module.exports = { env, headers, restEnabled };
