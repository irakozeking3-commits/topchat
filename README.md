# Tokpat

Social feed, stories, reels, messaging (floating messenger + full Messages page with photo/video/file sending), marketplace (purchase requests, MTN MoMo / Airtel Money payment), user-created ads, creator monetization with wallet and withdrawals, Gemini AI assistant, and a hidden admin portal.
Zero npm dependencies. Needs **Node.js 22.13 or newer**.

## Run it
```bash
cp .env.example .env      # then edit .env (see below)
npm run dev               # or: npm start
```
Open http://localhost:3000 . Run the checks with `npm test`.

## Where your secrets go (only in `.env`, never in code)
Open `.env` in the project folder and fill in:
| What | Variables |
|---|---|
| Admin portal login | `TOPCHAT_ADMIN_EMAIL=irakozeking3@gmail.com` and `TOPCHAT_ADMIN_PASSWORD="your password"` (keep the quotes; 12+ characters with upper/lower/number/symbol) |
| Photos, stories, reels, files (Supabase) | `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_SECRET_KEY` (server-side key, never put it in the browser), `SUPABASE_BUCKET` |
| AI (Groq) | `GROQ_API_KEY`, `GROQ_MODEL` |
| MTN MoMo | `MTN_SUBSCRIPTION_KEY`, `MTN_API_USER`, `MTN_API_KEY`, `MTN_BASE_URL`, `MTN_TARGET_ENV`, `MTN_CURRENCY` |
| Airtel Money | `AIRTEL_CLIENT_ID`, `AIRTEL_CLIENT_SECRET`, `AIRTEL_BASE_URL`, `AIRTEL_COUNTRY`, `AIRTEL_CURRENCY` |
| Public address | `PUBLIC_URL` (needed for payment callbacks and reset links), `PAYMENT_CALLBACK_SECRET` |
| Reset-password emails (optional) | `RESEND_API_KEY`, `EMAIL_FROM` |
Restart the server after editing `.env`. Then open **/tc-control → Integrations** to test storage and AI.

**Admin sign-in:** go to `/tc-control`, sign in with the admin email + password, then set up the authenticator app (mandatory 2FA). If you cannot sign in, run `npm run reset-admin`. Admin and user password reset: users use "Forgot password?" on the login page (email link if email is configured, otherwise the admin generates a one-time link in Admin → Passwords).

## What is real and what is not
Built and covered by automated tests against fake provider servers: uploads (signed URLs), posts/reels/stories, messages with attachments, AI calls, MTN/Airtel payment flow with server-side verification, marketplace orders, wallet/tips/withdrawals, ad measurement, password reset, admin portal.
**Not tested against the real services** (no network was available while building): live Supabase, Gemini, MTN MoMo and Airtel Money. The code follows their documented APIs; base URLs, currency and field details are configurable. Test with sandbox credentials first (MTN sandbox uses EUR).
Manual by design: withdrawals and refunds are paid by the owner from their own MoMo/Airtel and then marked paid in the admin portal (automatic payouts are not built).
Not built: live shopping, duets, push notifications, email verification, Google sign-in, server-side video transcoding/thumbnails, location targeting for ads.
See `docs/ADS_MEASUREMENT.md` for exactly how ad views are counted.

## Security notes
Passwords hashed with scrypt; HTTP-only cookies; CSRF protection; rate limits; admin 2FA and audit log; secrets only in `.env` and never sent to the browser; payments counted only after the provider confirms to the server; uploads limited by type and size.


## v1.1 additions
- **Admin setup**: open `/tc-control` → "First-time owner setup", enter `TOPCHAT_ADMIN_EMAIL`, the setup code (env `TOPCHAT_SETUP_CODE` or printed in the server console) and a strong password. It works once; afterwards it is disabled in the server and the database. Sign-in then forces a password change. Forgot password: `/tc-control` → "Forgot password" (needs email configured) or `npm run reset-admin` on the server. Owners can add/revoke other admins in "Admins & security". There is no public admin signup.
- **Appearance** (`/appearance`): 10 themes + system theme, custom accent/button/nav colours, and a Chrome/Gmail-style background gallery (56 built-in, abstract, animated and mouse-reactive images, dark/light, colours, gradients, upload from device). Preview first, then Done or Cancel. Built-ins need no external files.
- **Messaging, stories, reposts, navigation**: Instagram-style inbox with requests, groups, reactions, replies, forward, unsend, seen/delivered, typing; story likes, replies, sharing, highlights; reposts; Create/More menus; mobile top-right menu.
- Password fields everywhere have a show/hide eye.
- Tests: `npm test` (21 tests). Not exercised against live Supabase, Gemini, MTN, Airtel or email providers; verify with your own keys.


## v1.2 additions
- **Communities** (`/communities`, `/c/<slug>`): discovery (recommended, trending, popular, recent, categories, search, featured), create with unique URL/rules/privacy (public, restricted, private), join/leave/request/approve/invite/ban, roles (owner, moderator, member), text/poll/question/announcement posts, likes/comments/save/share/report, pinning and post approval, analytics. Permissions are enforced on the server. Image/video posts need Supabase storage.
- **Marketplace**: 20 categories with icons and live counts, admin-managed categories and subcategories, home sections (featured, recommended, recent, popular, nearby by area you choose, saved, recently viewed), search suggestions, filters and sorts, compare, make-an-offer (offers do not change prices), related and seller products.
- **More payment methods**: MTN MoMo, Airtel Money, PayPal, card (Stripe Checkout), Flutterwave and manual bank transfer. Each shows "not set up" until its keys are in `.env` (see `.env.example`). Hosted-checkout payments are verified from the server with the provider API; bank transfers are confirmed by an administrator only after the money arrived.
- **Backgrounds** (`/appearance`): 56 interactive/animated/static art backgrounds, your own image upload (kept on your device), intensity, animation on/off, art colours, restore original; all work in light and dark and respect reduced-motion.
- **Identity**: Full Name + Username only (Display Name removed; existing data migrated).
- **Sidebar/mobile**: desktop hover-expand overlay and overlay "More" menu (page never shifts); mobile layout preserved (checked at 320, 360, 375, 390, 414, 768).
- **Branded loading**: logo splash and a top progress line.
- **Admin dashboard** (`/tc-control`): grouped navigation (Overview, Users & Safety, Social Platform, Marketplace, Financial, Advertising, Platform Management), "needs attention" counters, real platform/revenue stats, 14-day charts, user search/status filter/suspend/reactivate, community feature/suspend, category and subcategory management, product featuring, bank-transfer confirmation, audit log. MFA is mandatory by default.
- Tests: `npm test` (40 tests).
- **Not tested against live services** (no access here): Supabase, Gemini, MTN, Airtel, PayPal, Stripe, Flutterwave, email. Use sandbox keys first.
- **Not built**: push notifications, email verification, Google sign-in, video thumbnails/transcoding, ad location targeting, live shopping, automatic payouts/refunds.

## v1.3 additions (production-readiness upgrade)
**Implemented and covered by `npm test` (46 tests, all passing against fake/stub providers):** installable PWA (manifest, icons, service worker with no caching of private/API data, offline page, update prompt, install prompt); global loading/busy indicators with timeouts and duplicate-submit protection; editable full name + username (availability check, history, redirect from old name) with username shown first; Groq AI (server-side only); email verification, phone OTP (Twilio Verify) and Google sign-in — each active only when its credentials are set; verified blue tick (admin grant, earned at 10k followers + 50 posts + 5k likes, or paid $2/30 days via a hosted payment; thresholds/price editable in Settings); suggested accounts (home feed cards, desktop right panel, New chat / New group search); copyright review pipeline (statuses, creator dashboard, disputes, history, revenue only for approved/cleared content); admin content moderation (reasons required, decisions recorded and audited, "restrict reach" removes posts from trending); admin copyright queue, disputes, creator revenue run, contact messages, integration checklist; 1:1 audio/video call signaling (WebRTC) with honest connection states; SEO (meta, canonical, OG/Twitter, sitemap, robots, JSON-LD, noindex on private pages); public pages (About, Privacy, Terms, Guidelines, Copyright, Moderation, Contact); `/healthz`, graceful shutdown.

**Implemented but awaiting your credentials (not verified live here):** Supabase storage, Groq, MTN MoMo, Airtel, PayPal, Stripe, Flutterwave, Twilio, Google OAuth, ACRCloud (+ ffmpeg), email delivery, TURN relay for calls. Admin → Integrations lists each provider's variables, dependent features and how to test it.

**Not implemented (placeholders only):** Web Push sending/subscriptions, server-generated video thumbnails, ad location targeting, live shopping, automatic payouts/refunds (admins process withdrawals/refunds manually; the ledger records them). Env names are reserved in `.env.example`.

**Database:** migrations apply automatically at start and are additive (never edit earlier ones). Back up the SQLite file (`DATABASE_FILE`) before upgrading: stop the server, copy the file, restart. Restore by replacing the file.

**Deploy:** `cp .env.example .env`, fill values (quote any value containing `$`), `npm start` (Node ≥ 22.13), put it behind HTTPS (required for PWA install, calls and secure cookies), set `PUBLIC_URL` and `TRUST_PROXY`. First admin: open `/tc-control` and use the one-time setup; MFA is on by default and the first password must be changed at first sign-in. Health check: `GET /healthz`. Use persistent disk for the DB or move to a hosted DB; use Supabase Storage for media on ephemeral hosts (private buckets, service-role key server-side only; enable RLS if you also expose Supabase to clients).

**Security reminder:** rotate any key or password you have ever pasted into a chat.


## v1.4 additions
Sign-up: full name → username (live availability, suggestions when taken), email **or** phone (searchable country picker with flag + dial code), gender, birth month + year, country-based minimum age (editable by admin; conservative because only month/year are stored; defaults are common digital-consent ages — have a lawyer confirm them). Login with username, email or phone. Follow back / Following → Unfollow confirm, followers & following lists with search and Remove follower, follow-back buttons in notifications, profile Message button → Messages page. Floating messenger is one container (list → chat with back arrow). "Delete for me" on messages. Usernames shown instead of full names across the app. Admin → demographics by country / age range / gender (+ per-country minimum age). Supabase SQL (schema, RLS, seed, storage bucket) in `supabase/` — see `supabase/README.md` for the honest status: **relational data still runs on SQLite until the server is ported to Postgres.**
Phone sign-up without an SMS provider saves the number unverified (Twilio Verify is used automatically when configured).
Run `npm test` (48 tests).

## v1.5 additions
* **Language picker** (192 languages, searchable by English/native name, English default) shown before login/sign-up on the first visit, a 🌐 button on the auth screens and in Settings. Choice is saved to the account (`users.language`); before login it is kept in a small `tc_lang` cookie.
* **Whole-app translation:** the fixed UI texts (`i18n/catalog.json`, regenerate with `node scripts/extract-i18n.js`) are translated by Groq on first request of a language and stored in the database (`i18n_translations`); admins can override single strings (`PUT /api/tc/i18n/:lang`). User content (posts, messages, names) is never translated or sent to the provider. Without `GROQ_API_KEY`/`GROQ_MODEL` only English is complete and the picker says so. RTL languages flip the layout. Machine translation quality varies (weak for small languages); sentences assembled from pieces at runtime and e-mails/SMS stay in English; the admin console stays in English.
* **Login/forgot by phone:** pick the country by name (flag + search) and type only the local number.
* Received-message ⋯ menu is no longer clipped (viewport-aware popup).
Run `npm test` (48 tests).

## v1.6 additions: story studio
- Text stories: choose text colour, background (gradients or solid) and font size.
- Photo stories: add text on the photo (colour, size, position). Video stories: mute the original sound.
- Optional music on any story: search (`GET /api/music/search`, Jamendo via `JAMENDO_CLIENT_ID`), preview, add/remove. The music is stored on the story and autoplays in the viewer.
- Without `JAMENDO_CLIENT_ID` the search shows "not set up yet" (no fake results). Jamendo's free tier is non-commercial; commercial use needs a licence. Live provider playback is untested here.
- New story columns via the last migration; the Supabase SQL was regenerated to include them. 49 tests.

## v1.7 additions: Supabase Postgres runtime, feed/reels, switch account
- **All data in Supabase**: set `DATABASE_URL`; accounts, profiles, sessions, posts, messages… live in Postgres, nothing on local disk (production refuses to start without it). Migrations in `supabase/migrations/` are applied automatically. See `supabase/README.md` (including the honest limits: sync bridge, not tested on a real Supabase project).
- Home feed shows posts **and reels** (stories stay in the story tray). Instagram-style borderless post cards; videos autoplay (muted) when visible.
- Reels: on desktop the like/comment/repost/share/save buttons sit outside the video like Instagram; sound toggle; autoplay immediately.
- Suggested accounts panel from 1000px wide with a **Switch** button; **Switch account** (remembers only usernames, never passwords) in the panel, settings and menus.
- Language button on login, signup and forgot-password pages and in Settings.
- Tools: `npm run test:pg`, `npm run db:lint`, `npm run db:check`.

## v1.8: connect with only the Supabase URL + publishable key + secret key
- Set `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_SECRET_KEY`, run `supabase/SETUP_ALL.sql` once in the SQL Editor, start the server: **all** data (accounts, profiles, sessions, posts, messages…) lives in your Supabase database; media in Supabase Storage. No database password or connection string needed.
- Security self-check at start-up (the publishable key must not be able to run SQL), RLS on every table, production refuses to start without Supabase.
- Details, honest limits and what was/was not verified: `supabase/README.md`. Tools: `npm run test:rest`, `npm run test:pg`, `npm run db:check`, `npm run db:setup-sql`.

## v1.9 – speed and upgrade fix
- Every script/stylesheet URL carries the build hash (`/core.js?v=<build>`): cached for a year, and a new release can never be mixed with old cached files (this fixed the blank signup/login page some returning visitors saw after an upgrade).
- Static files are held in memory with gzip + brotli copies and ETag/304; the HTML shell and large API JSON responses are gzip-compressed (core.js 17.9 KB → ~6 KB).
- Service worker: versioned assets cache-first, unversioned network-first. Boot watchdog clears caches and reloads once if the app has not drawn after 12 s; auth pages show a Reload card instead of a blank page if rendering fails.


## v1.9.1 — multi-item stories and post carousels

- Story publishing supports mixed image/video selections in one publishing session, optional multiple text slides separated by `---`, drag-and-drop media ordering, and choosing whether text slides appear before or after media. Stories remain individual 24-hour story entries so existing viewer, reaction, reply, highlight, and expiry behavior is retained.
- Posts support up to 10 ordered image/video items and optional multiple text slides separated by `---`. Items can be reordered by drag and drop; media items have a `First` control. Feed/profile responses include the same ordered item data for every viewer.
- Existing single-media and text-only posts remain supported through the original columns and rendering fallback.
- Supabase schema addition: `supabase/migrations/20261206000000_multi_post_items.sql` adds `posts.post_items`. `supabase/SETUP_ALL.sql` has been regenerated and includes this migration. Run the setup SQL in the Supabase SQL Editor before deploying the updated server if automatic migrations are disabled (`AUTO_MIGRATE=0`).

## Administrator accounts created directly in Supabase
1. `npm run admin:sql` asks for the email, username, name and password of two admins and writes `supabase/admin-accounts.generated.sql` (password **hashes** only).
2. Paste that file into Supabase → SQL Editor → Run (safe to re-run; it resets those two admins). Then delete the file.
3. Sign in at `/tc-control` with email + password; on first sign-in each admin scans a TOTP authenticator QR code (MFA is mandatory).
- The first admin becomes the owner (unless an owner already exists), and the public "Create owner account" setup is closed.
- Admin accounts are always shown as verified. In the admin dashboard → Users, search by `@username`, name or email (exact username matches first) and use the verified button to give or remove the blue tick for any user, without the follower/post/like requirements. Every grant is written to the audit log.

## Ads: external provider + Tokpat campaigns
- `public/ads.js` is the file for your external ads provider: verification meta tags, provider scripts, direct image/video creatives or a `mount()` function for provider-drawn ads. `public/ads.txt` holds your ads.txt lines. Add the provider's web addresses to `ADS_PROVIDER_ORIGINS` (.env / Vercel) so the browser's security policy lets them load.
- Provider ads appear as a post-style container every 5 posts in the home feed (`feedEvery`; `reelsEvery` / `storiesEvery` are off by default).
- Tokpat campaigns (created in Tokpat → Ads) appear every 6 posts, every 5 reels and after every 5 stories (`topchat` block in `public/ads.js`). Advertisers can now choose the "stories" placement.
- When no ad is available nothing is shown (no placeholder). Story ads can be skipped after 3 seconds.


## v1.10 — finance, trust, boosts, marketplace
- **Finance:** 65% of valid ad revenue is shared among monetized creators by valid views; 35% goes to the two owners equally (private owner wallets). Daily automatic settlement, double-entry ledger, integrity audit, automatic payouts with auto-refund on failure. No admin confirmation.
- **Marketplace trust (escrow):** buyer pays into escrow; seller ships; buyer confirms with the delivery code or funds auto-release after `order_confirm_days`; if the seller never ships the buyer is refunded automatically; disputes resolve automatically by deadlines.
- **Boost:** owners can boost a post, reel or product (during upload, from the post menu, or from the product page); paid like an ad and shown as a sponsored item in feeds/reels.
- Marketplace: category header, all products with Buy, search by name, filters for location, country and seller-set place. 30 more post/story backgrounds. Double-click a home video to open it in Reels. Verified tick shown on reels, messages, notifications, comments.
- Database: apply `supabase/migrations/20261208000000_v1_10.sql` (or the rebuilt `SETUP_ALL.sql`). Not yet run against a real Supabase project.

- **Push notifications (Web Push):** messages and notifications are sent to every device where the user turned notifications on (Settings, or the one-time prompt). Run `npm run vapid`, set `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT`, redeploy. Muted chats and quiet mode are respected; nothing is shown if the app is open on screen. Needs the migration (adds `push_subscriptions`).

- **Display currency:** each user picks a currency (about 50 popular ones, Settings > Currency, saved on the account). Every price, balance, ad price and payment amount is shown in it, and amounts typed (product prices, offers, tips, withdrawals) are entered in it. Money is stored and settled in RWF; rates refresh every 6 hours from open.er-api.com (`FX_RATES_URL`, `FX_REFRESH=off` to disable), fall back to the last stored or built-in indicative rates, and `FX_RWF_PER_USD` pins the RWF rate. Pin any rate with the platform setting `fx_overrides` (JSON, e.g. `{"KES":129.5}`). Payment providers still charge in their own currency.
- **Copyright is fully automatic:** each photo/video (including carousel slides) is fingerprinted (file hash + perceptual frame hashes via ffmpeg) and compared with content uploaded earlier. A match marks the later post as copyright-detected (visible, earns nothing); the earliest upload is the original. Re-uploads, re-encodes, resized and mirrored copies are caught; heavy crops/overlays and music-only reuse are not (optional ACRCloud adds music). Disputes are re-checked automatically. There is no manual review, approval or bulk approval; the admin pages are read-only. Existing content is fingerprinted in the background. **Needs ffmpeg on the server** (without it only identical files are caught).
