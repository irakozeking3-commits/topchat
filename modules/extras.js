'use strict';
// Integration checklist + honest status for features that need external credentials or are not built yet.
// Nothing here pretends to work: each entry says what it needs, which features depend on it, how to test it, and whether the code exists.
module.exports = (kit) => {
  const { route } = kit; const env = process.env; const has = (...k) => k.every((x) => !!env[x]);
  const ffmpeg = () => { try { return require('node:child_process').spawnSync('ffmpeg', ['-version'], { timeout: 3000 }).status === 0; } catch { return false; } };
  kit.integrations.push_notifications = () => ({ configured: has('VAPID_PUBLIC_KEY', 'VAPID_PRIVATE_KEY'), implemented: false });
  const I = (key, name, implemented, configured, env_vars, depends, test, note) => ({ key, name, implemented, configured, env: env_vars, features: depends, how_to_test: test, note: note || '' });
  const list = () => {
    const s = (k) => (kit.integrations[k] ? kit.integrations[k]() : {}); const pay = s('payments') || {};
    return [
      I('supabase', 'Supabase Storage', true, !!s('storage').configured, ['SUPABASE_URL', 'SUPABASE_SECRET_KEY', 'SUPABASE_BUCKET'], ['Photos, videos, stories, reels, voice notes, files'], 'Admin → Integrations → Test storage', 'Service-role key stays server-side. Without it, uploads use local disk (not suitable for ephemeral hosting).'),
      I('groq', 'Groq AI', true, !!s('ai').configured, ['GROQ_API_KEY', 'GROQ_MODEL'], ['AI assistant'], 'Admin → Integrations → Test AI'),
      I('email', 'Email (SMTP/provider)', true, !!s('email').configured, ['EMAIL_* (see .env.example)'], ['Email verification', 'Password reset links', 'Contact-form delivery', 'Verified renewal reminders'], 'Sign up with a real address and check the inbox', 'Without it, contact messages are stored in Admin → Contact messages and nothing claims an email was sent.'),
      I('phone', 'Phone OTP (Twilio Verify)', true, !!s('phone').configured, ['TWILIO_ACCOUNT_SID', 'TWILIO_AUTH_TOKEN', 'TWILIO_VERIFY_SERVICE_SID'], ['Phone sign-up/login'], 'Sign up with phone on /signup/phone'),
      I('google', 'Google sign-in', true, !!s('google').configured, ['GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET', 'PUBLIC_URL'], ['Continue with Google'], 'Click Continue with Google on /login', 'Authorized redirect URI: PUBLIC_URL + /api/auth/google/callback'),
      I('payments', 'MTN MoMo / Airtel / PayPal / Stripe / Flutterwave / bank transfer', true, [pay.mtn, pay.airtel, pay.paypal, pay.stripe, pay.flutterwave].some((x) => x && x.configured), ['MTN_*', 'AIRTEL_*', 'PAYPAL_*', 'STRIPE_*', 'FLUTTERWAVE_*'], ['Marketplace checkout', 'Ads', 'Tips', 'Verified subscription'], 'Sandbox payment per provider; bank transfer is manual admin review', 'Each provider is untested live until you add credentials.'),
      I('copyright', 'Copyright detection (ACRCloud + ffmpeg)', true, !!s('copyright').configured && ffmpeg(), ['COPYRIGHT_PROVIDER=acrcloud', 'ACRCLOUD_HOST', 'ACRCLOUD_ACCESS_KEY', 'ACRCLOUD_ACCESS_SECRET'], ['Automatic copyright flags', 'Creator earnings eligibility'], 'Upload a known track and watch Admin → Copyright queue', ffmpeg() ? 'ffmpeg is installed.' : 'ffmpeg is NOT installed on this server.'),
      I('calls', 'Audio/video calls (WebRTC)', true, true, ['STUN_URLS (optional)', 'TURN_URLS', 'TURN_USERNAME', 'TURN_CREDENTIAL'], ['Calls in 1:1 chats'], 'Call between two devices on different networks', (s('calls').note || '')),
      I('push', 'Web Push notifications', true, has('VAPID_PUBLIC_KEY', 'VAPID_PRIVATE_KEY'), ['VAPID_PUBLIC_KEY', 'VAPID_PRIVATE_KEY', 'VAPID_SUBJECT'], ['Notifications when the app is closed'], 'Run `npm run vapid`, set the three variables, redeploy, then in Settings turn on notifications on a real phone and send yourself a message from another account.', 'Built and tested against a mock push service; not yet tested against real FCM/APNs devices. iPhone needs Tokpat added to the Home Screen (iOS 16.4+).'),
      I('thumbnails', 'Video thumbnails', false, ffmpeg(), ['ffmpeg binary on the server'], ['Poster images for videos'], 'n/a', 'NOT IMPLEMENTED: videos show the first frame in the browser; server-generated posters are not built.'),
      I('geo_ads', 'Ad location targeting', false, !!env.GEOIP_PROVIDER, ['GEOIP_PROVIDER', 'GEOIP_API_KEY'], ['Country/region ad targeting'], 'n/a', 'NOT IMPLEMENTED: ads are not geo-targeted; no location is collected.'),
      I('live', 'Live shopping', false, !!env.LIVE_PROVIDER, ['LIVE_PROVIDER', 'LIVE_API_KEY'], ['Live-streamed product sales'], 'n/a', 'NOT IMPLEMENTED: needs a streaming provider (e.g. LiveKit/Agora). The payment purpose "live" is reserved only.'),
      I('payouts', 'Automatic payouts and refunds', false, false, ['Provider disbursement/refund credentials'], ['Auto withdrawals', 'Auto refunds'], 'n/a', 'NOT IMPLEMENTED: withdrawals and refunds are processed manually by an admin; the ledger records them.'),
      I('analytics', 'Google Analytics / Search Console', true, !!env.GOOGLE_ANALYTICS_ID, ['GOOGLE_ANALYTICS_ID', 'GOOGLE_SITE_VERIFICATION', 'BING_SITE_VERIFICATION'], ['Traffic analytics', 'Search verification'], 'View page source / Search Console verification'),
    ];
  };
  route('GET', '/api/tc/integration-checklist', { admin: true }, () => ({ items: list() }));
};
