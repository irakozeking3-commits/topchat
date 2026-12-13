'use strict';
const { DatabaseSync } = require('node:sqlite');
const path = require('node:path');
const fs = require('node:fs');

const file = process.env.DATABASE_FILE || path.join(__dirname, '..', 'data', 'topchat.db');
if (file !== ':memory:') fs.mkdirSync(path.dirname(file), { recursive: true });
const db = new DatabaseSync(file);
db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');

// Versioned migrations. Add new entries at the end; never edit applied ones.
const migrations = [
  `
  CREATE TABLE users (
    id INTEGER PRIMARY KEY,
    email TEXT NOT NULL UNIQUE COLLATE NOCASE,
    username TEXT NOT NULL UNIQUE COLLATE NOCASE,
    display_name TEXT NOT NULL,
    password_hash TEXT NOT NULL,
    bio TEXT NOT NULL DEFAULT '',
    avatar_url TEXT,
    website TEXT,
    role TEXT NOT NULL DEFAULT 'user' CHECK (role IN ('user','creator','seller','advertiser','moderator','admin')),
    status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','restricted','suspended','deactivated')),
    is_private INTEGER NOT NULL DEFAULT 0,
    totp_secret TEXT,
    totp_enabled INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL DEFAULT (unixepoch())
  );
  CREATE TABLE sessions (
    id TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    kind TEXT NOT NULL DEFAULT 'user',
    mfa_ok INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL DEFAULT (unixepoch()),
    expires_at INTEGER NOT NULL,
    user_agent TEXT
  );
  CREATE INDEX idx_sessions_user ON sessions(user_id);
  CREATE TABLE posts (
    id INTEGER PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    body TEXT NOT NULL,
    image_url TEXT,
    status TEXT NOT NULL DEFAULT 'published' CHECK (status IN ('published','removed')),
    created_at INTEGER NOT NULL DEFAULT (unixepoch()),
    edited_at INTEGER
  );
  CREATE INDEX idx_posts_feed ON posts(status, id DESC);
  CREATE INDEX idx_posts_user ON posts(user_id, id DESC);
  CREATE TABLE likes (
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    post_id INTEGER NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
    created_at INTEGER NOT NULL DEFAULT (unixepoch()),
    PRIMARY KEY (user_id, post_id)
  );
  CREATE INDEX idx_likes_post ON likes(post_id);
  CREATE TABLE saves (
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    post_id INTEGER NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
    created_at INTEGER NOT NULL DEFAULT (unixepoch()),
    PRIMARY KEY (user_id, post_id)
  );
  CREATE TABLE comments (
    id INTEGER PRIMARY KEY,
    post_id INTEGER NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    parent_id INTEGER REFERENCES comments(id) ON DELETE CASCADE,
    body TEXT NOT NULL,
    created_at INTEGER NOT NULL DEFAULT (unixepoch())
  );
  CREATE INDEX idx_comments_post ON comments(post_id, id);
  CREATE TABLE follows (
    follower_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    followee_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    created_at INTEGER NOT NULL DEFAULT (unixepoch()),
    PRIMARY KEY (follower_id, followee_id),
    CHECK (follower_id <> followee_id)
  );
  CREATE INDEX idx_follows_followee ON follows(followee_id);
  CREATE TABLE blocks (
    blocker_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    blocked_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    PRIMARY KEY (blocker_id, blocked_id)
  );
  CREATE TABLE conversations (
    id INTEGER PRIMARY KEY,
    created_at INTEGER NOT NULL DEFAULT (unixepoch()),
    last_message_at INTEGER NOT NULL DEFAULT (unixepoch())
  );
  CREATE TABLE conversation_participants (
    conversation_id INTEGER NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    last_read_message_id INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (conversation_id, user_id)
  );
  CREATE INDEX idx_cp_user ON conversation_participants(user_id);
  CREATE TABLE messages (
    id INTEGER PRIMARY KEY,
    conversation_id INTEGER NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
    sender_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    body TEXT NOT NULL,
    reply_to_id INTEGER REFERENCES messages(id) ON DELETE SET NULL,
    client_id TEXT,
    created_at INTEGER NOT NULL DEFAULT (unixepoch()),
    UNIQUE (conversation_id, sender_id, client_id)
  );
  CREATE INDEX idx_messages_conv ON messages(conversation_id, id DESC);
  CREATE TABLE message_reactions (
    message_id INTEGER NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    emoji TEXT NOT NULL,
    PRIMARY KEY (message_id, user_id)
  );
  CREATE TABLE notifications (
    id INTEGER PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    actor_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
    type TEXT NOT NULL,
    post_id INTEGER REFERENCES posts(id) ON DELETE CASCADE,
    read INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL DEFAULT (unixepoch())
  );
  CREATE INDEX idx_notif_user ON notifications(user_id, read, id DESC);
  CREATE TABLE reports (
    id INTEGER PRIMARY KEY,
    reporter_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    target_type TEXT NOT NULL CHECK (target_type IN ('user','post','comment')),
    target_id INTEGER NOT NULL,
    reason TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','actioned','dismissed')),
    created_at INTEGER NOT NULL DEFAULT (unixepoch())
  );
  CREATE TABLE audit_logs (
    id INTEGER PRIMARY KEY,
    admin_id INTEGER REFERENCES users(id),
    action TEXT NOT NULL,
    target TEXT,
    detail TEXT,
    ip TEXT,
    created_at INTEGER NOT NULL DEFAULT (unixepoch())
  );
  CREATE TABLE login_attempts (
    id INTEGER PRIMARY KEY,
    scope TEXT NOT NULL,
    identifier TEXT NOT NULL,
    ip TEXT,
    success INTEGER NOT NULL,
    created_at INTEGER NOT NULL DEFAULT (unixepoch())
  );
  CREATE INDEX idx_login_attempts ON login_attempts(scope, identifier, created_at);
  CREATE TABLE user_preferences (
    user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    theme TEXT NOT NULL DEFAULT 'dark',
    sidebar_collapsed INTEGER NOT NULL DEFAULT 0,
    data_saver INTEGER NOT NULL DEFAULT 0,
    message_sound INTEGER NOT NULL DEFAULT 0,
    message_preview INTEGER NOT NULL DEFAULT 1,
    quiet_mode INTEGER NOT NULL DEFAULT 0
  );
  CREATE TABLE platform_settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );
  INSERT INTO platform_settings(key, value) VALUES
    ('registration_open', '1'),
    ('maintenance_mode', '0'),
    ('ad_rate_image_per_1000_usd', '1.00'),
    ('ad_rate_video_per_1000_usd', '1.50');
  `,
  `
  ALTER TABLE posts ADD COLUMN media_kind TEXT;
  ALTER TABLE posts ADD COLUMN media_id INTEGER;
  ALTER TABLE posts ADD COLUMN is_reel INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE messages ADD COLUMN attachment TEXT;
  ALTER TABLE users ADD COLUMN cover_url TEXT;
  ALTER TABLE user_preferences ADD COLUMN bg_kind TEXT NOT NULL DEFAULT 'default';
  ALTER TABLE user_preferences ADD COLUMN bg_value TEXT NOT NULL DEFAULT '';
  CREATE INDEX idx_posts_reels ON posts(is_reel, status, id DESC);
  ALTER TABLE notifications ADD COLUMN message TEXT;
  ALTER TABLE notifications ADD COLUMN url TEXT;

  CREATE TABLE reports_new (
    id INTEGER PRIMARY KEY,
    reporter_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    target_type TEXT NOT NULL CHECK (target_type IN ('user','post','comment','product','ad','story')),
    target_id INTEGER NOT NULL,
    reason TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','actioned','dismissed')),
    created_at INTEGER NOT NULL DEFAULT (unixepoch())
  );
  INSERT INTO reports_new SELECT id, reporter_id, target_type, target_id, reason, status, created_at FROM reports;
  DROP TABLE reports;
  ALTER TABLE reports_new RENAME TO reports;

  CREATE TABLE media (
    id INTEGER PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    kind TEXT NOT NULL CHECK (kind IN ('image','video','audio','file')),
    path TEXT NOT NULL UNIQUE,
    url TEXT NOT NULL,
    mime TEXT NOT NULL,
    size INTEGER NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','ready','deleted')),
    created_at INTEGER NOT NULL DEFAULT (unixepoch())
  );
  CREATE INDEX idx_media_user ON media(user_id, created_at);

  CREATE TABLE stories (
    id INTEGER PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    media_id INTEGER REFERENCES media(id) ON DELETE SET NULL,
    media_url TEXT NOT NULL DEFAULT '',
    media_kind TEXT NOT NULL,
    bg TEXT,
    caption TEXT NOT NULL DEFAULT '',
    audience TEXT NOT NULL DEFAULT 'everyone' CHECK (audience IN ('everyone','followers')),
    created_at INTEGER NOT NULL DEFAULT (unixepoch()),
    expires_at INTEGER NOT NULL
  );
  CREATE INDEX idx_stories_user ON stories(user_id, expires_at);
  CREATE TABLE story_views (
    story_id INTEGER NOT NULL REFERENCES stories(id) ON DELETE CASCADE,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    created_at INTEGER NOT NULL DEFAULT (unixepoch()),
    PRIMARY KEY (story_id, user_id)
  );
  CREATE TABLE story_reactions (
    story_id INTEGER NOT NULL REFERENCES stories(id) ON DELETE CASCADE,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    emoji TEXT NOT NULL,
    PRIMARY KEY (story_id, user_id)
  );

  CREATE TABLE ai_usage (
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    day TEXT NOT NULL,
    count INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (user_id, day)
  );

  CREATE TABLE categories (
    id INTEGER PRIMARY KEY,
    slug TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL,
    sort INTEGER NOT NULL DEFAULT 0,
    active INTEGER NOT NULL DEFAULT 1
  );
  INSERT INTO categories(slug,name,sort) VALUES
    ('electronics','Electronics',1),('phones','Phones',2),('computers','Computers',3),('fashion','Fashion',4),('shoes','Shoes',5),
    ('beauty','Beauty',6),('home','Home & furniture',7),('vehicles','Vehicles',8),('property','Property',9),('sports','Sports',10),
    ('books','Books',11),('services','Services',12),('digital','Digital products',13);
  CREATE TABLE shops (
    id INTEGER PRIMARY KEY,
    owner_id INTEGER NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
    slug TEXT NOT NULL UNIQUE COLLATE NOCASE,
    name TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    policies TEXT NOT NULL DEFAULT '',
    contact_phone TEXT,
    location TEXT NOT NULL DEFAULT '',
    logo_url TEXT,
    verified INTEGER NOT NULL DEFAULT 0,
    status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','suspended')),
    created_at INTEGER NOT NULL DEFAULT (unixepoch())
  );
  CREATE TABLE products (
    id INTEGER PRIMARY KEY,
    shop_id INTEGER NOT NULL REFERENCES shops(id) ON DELETE CASCADE,
    category_id INTEGER REFERENCES categories(id),
    title TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    price_rwf INTEGER NOT NULL CHECK (price_rwf > 0),
    compare_at_rwf INTEGER,
    stock INTEGER NOT NULL DEFAULT 0 CHECK (stock >= 0),
    condition TEXT NOT NULL DEFAULT 'new' CHECK (condition IN ('new','used','refurbished')),
    delivery_info TEXT NOT NULL DEFAULT '',
    location TEXT NOT NULL DEFAULT '',
    views INTEGER NOT NULL DEFAULT 0,
    status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','hidden','removed')),
    created_at INTEGER NOT NULL DEFAULT (unixepoch())
  );
  CREATE INDEX idx_products_shop ON products(shop_id, status);
  CREATE INDEX idx_products_cat ON products(category_id, status, id DESC);
  CREATE TABLE product_images (
    product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE,
    media_id INTEGER REFERENCES media(id) ON DELETE SET NULL,
    url TEXT NOT NULL,
    position INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (product_id, position)
  );
  CREATE TABLE cart_items (
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE,
    qty INTEGER NOT NULL CHECK (qty > 0),
    PRIMARY KEY (user_id, product_id)
  );
  CREATE TABLE wishlist (
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE,
    created_at INTEGER NOT NULL DEFAULT (unixepoch()),
    PRIMARY KEY (user_id, product_id)
  );
  CREATE TABLE orders (
    id INTEGER PRIMARY KEY,
    buyer_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    shop_id INTEGER NOT NULL REFERENCES shops(id) ON DELETE CASCADE,
    total_rwf INTEGER NOT NULL,
    status TEXT NOT NULL DEFAULT 'requested' CHECK (status IN ('requested','accepted','rejected','paid','shipped','delivered','cancelled','refund_requested','refunded')),
    seller_note TEXT,
    delivery_address TEXT NOT NULL,
    contact_phone TEXT NOT NULL,
    tracking_note TEXT,
    created_at INTEGER NOT NULL DEFAULT (unixepoch()),
    updated_at INTEGER NOT NULL DEFAULT (unixepoch()),
    delivered_at INTEGER
  );
  CREATE INDEX idx_orders_buyer ON orders(buyer_id, id DESC);
  CREATE INDEX idx_orders_shop ON orders(shop_id, id DESC);
  CREATE TABLE order_items (
    order_id INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
    product_id INTEGER REFERENCES products(id) ON DELETE SET NULL,
    title TEXT NOT NULL,
    price_rwf INTEGER NOT NULL,
    qty INTEGER NOT NULL
  );
  CREATE INDEX idx_order_items_order ON order_items(order_id);
  CREATE TABLE reviews (
    id INTEGER PRIMARY KEY,
    product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE,
    order_id INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
    buyer_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    rating INTEGER NOT NULL CHECK (rating BETWEEN 1 AND 5),
    body TEXT NOT NULL DEFAULT '',
    created_at INTEGER NOT NULL DEFAULT (unixepoch()),
    UNIQUE (order_id, product_id)
  );
  CREATE INDEX idx_reviews_product ON reviews(product_id, id DESC);

  CREATE TABLE payments (
    id TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    purpose TEXT NOT NULL CHECK (purpose IN ('order','ad','tip')),
    ref_id INTEGER NOT NULL,
    provider TEXT NOT NULL CHECK (provider IN ('mtn','airtel')),
    msisdn_last4 TEXT NOT NULL,
    amount_rwf INTEGER NOT NULL CHECK (amount_rwf > 0),
    currency TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','success','failed','expired')),
    failure_reason TEXT,
    last_checked_at INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL DEFAULT (unixepoch()),
    completed_at INTEGER
  );
  CREATE INDEX idx_payments_status ON payments(status, created_at);
  CREATE INDEX idx_payments_ref ON payments(purpose, ref_id);
  CREATE TABLE refunds (
    id INTEGER PRIMARY KEY,
    source TEXT NOT NULL CHECK (source IN ('order','ad')),
    source_id INTEGER NOT NULL,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    amount_rwf INTEGER NOT NULL CHECK (amount_rwf > 0),
    reason TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','processed')),
    reference TEXT,
    created_at INTEGER NOT NULL DEFAULT (unixepoch()),
    processed_at INTEGER,
    UNIQUE (source, source_id)
  );

  CREATE TABLE ad_campaigns (
    id INTEGER PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    format TEXT NOT NULL CHECK (format IN ('image','video')),
    title TEXT NOT NULL,
    body TEXT NOT NULL DEFAULT '',
    link_url TEXT NOT NULL,
    product_id INTEGER REFERENCES products(id) ON DELETE SET NULL,
    media_id INTEGER REFERENCES media(id) ON DELETE SET NULL,
    media_url TEXT NOT NULL,
    placements TEXT NOT NULL DEFAULT 'feed',
    target_views INTEGER NOT NULL CHECK (target_views >= 1000),
    price_rwf INTEGER NOT NULL,
    price_usd TEXT NOT NULL,
    rate_usd_per_1000 TEXT NOT NULL,
    usd_to_rwf TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending_review' CHECK (status IN ('pending_review','approved','rejected','active','paused','completed','ended')),
    paused_by TEXT,
    reject_reason TEXT,
    appeal_text TEXT,
    paid INTEGER NOT NULL DEFAULT 0,
    impressions INTEGER NOT NULL DEFAULT 0,
    valid_views INTEGER NOT NULL DEFAULT 0,
    video_starts INTEGER NOT NULL DEFAULT 0,
    video_completes INTEGER NOT NULL DEFAULT 0,
    clicks INTEGER NOT NULL DEFAULT 0,
    invalid_events INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL DEFAULT (unixepoch()),
    reviewed_at INTEGER,
    started_at INTEGER,
    ended_at INTEGER
  );
  CREATE INDEX idx_ads_status ON ad_campaigns(status);
  CREATE INDEX idx_ads_user ON ad_campaigns(user_id, id DESC);
  CREATE TABLE ad_events (
    id INTEGER PRIMARY KEY,
    campaign_id INTEGER NOT NULL REFERENCES ad_campaigns(id) ON DELETE CASCADE,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    nonce TEXT NOT NULL,
    event TEXT NOT NULL CHECK (event IN ('impression','start','view','complete')),
    ip_hash TEXT NOT NULL,
    billable INTEGER NOT NULL DEFAULT 0,
    reason TEXT,
    created_at INTEGER NOT NULL DEFAULT (unixepoch()),
    UNIQUE (nonce, event)
  );
  CREATE INDEX idx_ad_events_c ON ad_events(campaign_id, created_at);
  CREATE INDEX idx_ad_events_dedupe ON ad_events(campaign_id, user_id, billable, created_at);
  CREATE TABLE ad_clicks (
    id INTEGER PRIMARY KEY,
    campaign_id INTEGER NOT NULL REFERENCES ad_campaigns(id) ON DELETE CASCADE,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    created_at INTEGER NOT NULL DEFAULT (unixepoch())
  );
  CREATE INDEX idx_ad_clicks ON ad_clicks(campaign_id, user_id, created_at);
  CREATE TABLE ad_hides (
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    campaign_id INTEGER NOT NULL REFERENCES ad_campaigns(id) ON DELETE CASCADE,
    PRIMARY KEY (user_id, campaign_id)
  );


  CREATE TABLE password_resets (
    id INTEGER PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    kind TEXT NOT NULL CHECK (kind IN ('link','request')),
    token_hash TEXT UNIQUE,
    expires_at INTEGER,
    used_at INTEGER,
    fulfilled_at INTEGER,
    created_at INTEGER NOT NULL DEFAULT (unixepoch())
  );
  CREATE TABLE monetization_applications (
    user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected','suspended')),
    followers INTEGER NOT NULL DEFAULT 0,
    likes INTEGER NOT NULL DEFAULT 0,
    note TEXT,
    applied_at INTEGER NOT NULL DEFAULT (unixepoch()),
    reviewed_at INTEGER
  );
  CREATE TABLE wallet_ledger (
    id INTEGER PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    kind TEXT NOT NULL CHECK (kind IN ('tip','sale','withdrawal','withdrawal_refund','adjustment')),
    amount_rwf INTEGER NOT NULL,
    ref TEXT NOT NULL,
    note TEXT,
    created_at INTEGER NOT NULL DEFAULT (unixepoch()),
    UNIQUE (kind, ref)
  );
  CREATE INDEX idx_ledger_user ON wallet_ledger(user_id, id DESC);
  CREATE TABLE withdrawals (
    id INTEGER PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    amount_rwf INTEGER NOT NULL CHECK (amount_rwf > 0),
    provider TEXT NOT NULL CHECK (provider IN ('mtn','airtel')),
    msisdn TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','paid','rejected')),
    reference TEXT,
    note TEXT,
    created_at INTEGER NOT NULL DEFAULT (unixepoch()),
    processed_at INTEGER
  );
  CREATE TABLE tips (
    id INTEGER PRIMARY KEY,
    from_user INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    to_user INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    amount_rwf INTEGER NOT NULL CHECK (amount_rwf > 0),
    fee_rwf INTEGER NOT NULL DEFAULT 0,
    message TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','paid','failed')),
    created_at INTEGER NOT NULL DEFAULT (unixepoch())
  );

  INSERT INTO platform_settings(key, value) VALUES
    ('usd_to_rwf', '1450'),
    ('ai_enabled', '1'),
    ('ai_daily_limit', '30'),
    ('marketplace_enabled', '1'),
    ('ads_enabled', '1'),
    ('uploads_enabled', '1'),
    ('ad_ip_daily_cap', '100'),
    ('prohibited_terms', 'weapon,gun,ammunition,explosive,cocaine,heroin,counterfeit,fake id,stolen'),
    ('monetization_enabled', '1'),
    ('monetization_min_followers', '5000'),
    ('monetization_min_likes', '10000'),
    ('min_withdrawal_rwf', '5000'),
    ('tip_fee_percent', '0'),
    ('marketplace_fee_percent', '3'),
    ('unpaid_order_hours', '24'),
    ('request_expiry_hours', '72');
  `,
  `
  ALTER TABLE users ADD COLUMN is_owner INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE users ADD COLUMN must_change_password INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE users ADD COLUMN last_seen_at INTEGER;
  CREATE UNIQUE INDEX one_owner ON users(is_owner) WHERE is_owner = 1;
  CREATE TABLE admin_setup_state (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    completed_at INTEGER NOT NULL DEFAULT (unixepoch()),
    owner_id INTEGER NOT NULL REFERENCES users(id)
  );
  UPDATE users SET is_owner = 1 WHERE id = (SELECT MIN(id) FROM users WHERE role = 'admin');
  INSERT INTO admin_setup_state(id, owner_id) SELECT 1, id FROM users WHERE is_owner = 1;
  CREATE TABLE admin_password_resets (
    id INTEGER PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    token_hash TEXT NOT NULL UNIQUE,
    expires_at INTEGER NOT NULL,
    used_at INTEGER,
    created_at INTEGER NOT NULL DEFAULT (unixepoch())
  );

  -- messaging v2 (additive)
  ALTER TABLE conversations ADD COLUMN is_group INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE conversations ADD COLUMN title TEXT;
  ALTER TABLE conversations ADD COLUMN image_url TEXT;
  ALTER TABLE conversations ADD COLUMN created_by INTEGER REFERENCES users(id) ON DELETE SET NULL;
  ALTER TABLE conversation_participants ADD COLUMN role TEXT NOT NULL DEFAULT 'member';
  ALTER TABLE conversation_participants ADD COLUMN accepted INTEGER NOT NULL DEFAULT 1;
  ALTER TABLE conversation_participants ADD COLUMN muted_until INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE conversation_participants ADD COLUMN pinned_at INTEGER;
  ALTER TABLE conversation_participants ADD COLUMN last_delivered_message_id INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE conversation_participants ADD COLUMN cleared_before_id INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE messages ADD COLUMN deleted_at INTEGER;
  ALTER TABLE messages ADD COLUMN forwarded INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE messages ADD COLUMN system INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE user_preferences ADD COLUMN msg_privacy TEXT NOT NULL DEFAULT 'everyone';
  ALTER TABLE user_preferences ADD COLUMN show_presence INTEGER NOT NULL DEFAULT 1;
  ALTER TABLE user_preferences ADD COLUMN show_read_receipts INTEGER NOT NULL DEFAULT 1;
  ALTER TABLE user_preferences ADD COLUMN story_replies TEXT NOT NULL DEFAULT 'everyone';
  ALTER TABLE user_preferences ADD COLUMN story_share INTEGER NOT NULL DEFAULT 1;
  ALTER TABLE user_preferences ADD COLUMN allow_repost INTEGER NOT NULL DEFAULT 1;

  -- stories v2
  CREATE TABLE story_likes (
    story_id INTEGER NOT NULL REFERENCES stories(id) ON DELETE CASCADE,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    created_at INTEGER NOT NULL DEFAULT (unixepoch()),
    PRIMARY KEY (story_id, user_id)
  );
  CREATE TABLE story_comments (
    id INTEGER PRIMARY KEY,
    story_id INTEGER NOT NULL REFERENCES stories(id) ON DELETE CASCADE,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    body TEXT NOT NULL,
    created_at INTEGER NOT NULL DEFAULT (unixepoch())
  );
  CREATE INDEX idx_story_comments ON story_comments(story_id, id);
  CREATE TABLE story_shares (
    id INTEGER PRIMARY KEY,
    story_id INTEGER NOT NULL REFERENCES stories(id) ON DELETE CASCADE,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    to_user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
    conversation_id INTEGER REFERENCES conversations(id) ON DELETE SET NULL,
    created_at INTEGER NOT NULL DEFAULT (unixepoch())
  );
  CREATE TABLE story_hidden (
    owner_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    PRIMARY KEY (owner_id, user_id)
  );
  CREATE TABLE story_highlights (
    id INTEGER PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    title TEXT NOT NULL,
    created_at INTEGER NOT NULL DEFAULT (unixepoch())
  );
  CREATE TABLE story_highlight_items (
    id INTEGER PRIMARY KEY,
    highlight_id INTEGER NOT NULL REFERENCES story_highlights(id) ON DELETE CASCADE,
    src_story_id INTEGER,
    media_id INTEGER,
    media_url TEXT NOT NULL DEFAULT '',
    media_kind TEXT NOT NULL,
    bg TEXT,
    caption TEXT NOT NULL DEFAULT '',
    created_at INTEGER NOT NULL,
    UNIQUE (highlight_id, src_story_id)
  );

  -- reposts
  ALTER TABLE posts ADD COLUMN allow_repost INTEGER NOT NULL DEFAULT 1;
  CREATE TABLE reposts (
    id INTEGER PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    post_id INTEGER NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
    caption TEXT NOT NULL DEFAULT '',
    created_at INTEGER NOT NULL DEFAULT (unixepoch()),
    UNIQUE (user_id, post_id)
  );
  CREATE INDEX idx_reposts_user ON reposts(user_id, id DESC);
  CREATE INDEX idx_reposts_post ON reposts(post_id);

  -- appearance
  CREATE TABLE user_appearance (
    user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    theme_id TEXT NOT NULL DEFAULT 'topchat-dark',
    accent TEXT, accent2 TEXT, highlight TEXT, button_color TEXT, nav_color TEXT,
    updated_at INTEGER NOT NULL DEFAULT (unixepoch())
  );
  `,
  // v1.2: one identity model — Full Name + Username. The old display_name column is renamed in place (data preserved, no copy needed).
  `ALTER TABLE users RENAME COLUMN display_name TO full_name`,
  `ALTER TABLE user_appearance ADD COLUMN bg_intensity INTEGER NOT NULL DEFAULT 100;
   ALTER TABLE user_appearance ADD COLUMN bg_motion INTEGER NOT NULL DEFAULT 1;
   ALTER TABLE user_appearance ADD COLUMN bg_tint TEXT;
   ALTER TABLE user_appearance ADD COLUMN bg_tint2 TEXT;`,
  // v1.2 Communities (own tables so private community content can never leak into the global feed)
  `CREATE TABLE communities (
    id INTEGER PRIMARY KEY, owner_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    slug TEXT NOT NULL UNIQUE COLLATE NOCASE, name TEXT NOT NULL, description TEXT NOT NULL DEFAULT '',
    avatar_url TEXT, cover_url TEXT, category TEXT NOT NULL DEFAULT 'Other', rules TEXT NOT NULL DEFAULT '',
    privacy TEXT NOT NULL DEFAULT 'public' CHECK (privacy IN ('public','restricted','private')),
    post_perm TEXT NOT NULL DEFAULT 'members' CHECK (post_perm IN ('members','mods')),
    require_approval INTEGER NOT NULL DEFAULT 0, location TEXT NOT NULL DEFAULT '', tags TEXT NOT NULL DEFAULT '',
    featured INTEGER NOT NULL DEFAULT 0, suspended INTEGER NOT NULL DEFAULT 0,
    member_count INTEGER NOT NULL DEFAULT 0, post_count INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL DEFAULT (unixepoch()), last_activity_at INTEGER NOT NULL DEFAULT (unixepoch())
  );
  CREATE INDEX idx_comm_cat ON communities(category);
  CREATE TABLE community_members (
    community_id INTEGER NOT NULL REFERENCES communities(id) ON DELETE CASCADE, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    role TEXT NOT NULL DEFAULT 'member' CHECK (role IN ('owner','mod','member')),
    status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','pending','invited','banned')),
    joined_at INTEGER NOT NULL DEFAULT (unixepoch()), invited_by INTEGER,
    PRIMARY KEY (community_id, user_id)
  );
  CREATE INDEX idx_cm_user ON community_members(user_id, status);
  CREATE TABLE community_posts (
    id INTEGER PRIMARY KEY, community_id INTEGER NOT NULL REFERENCES communities(id) ON DELETE CASCADE, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    kind TEXT NOT NULL DEFAULT 'text' CHECK (kind IN ('text','media','poll','question','announcement','repost')),
    body TEXT NOT NULL DEFAULT '', media TEXT, poll TEXT, repost_of INTEGER,
    status TEXT NOT NULL DEFAULT 'published' CHECK (status IN ('published','pending','removed')),
    pinned_at INTEGER, created_at INTEGER NOT NULL DEFAULT (unixepoch()), edited_at INTEGER
  );
  CREATE INDEX idx_cp_comm ON community_posts(community_id, status, created_at);
  CREATE TABLE community_post_likes (post_id INTEGER NOT NULL REFERENCES community_posts(id) ON DELETE CASCADE, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, PRIMARY KEY (post_id, user_id));
  CREATE TABLE community_post_saves (post_id INTEGER NOT NULL REFERENCES community_posts(id) ON DELETE CASCADE, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, PRIMARY KEY (post_id, user_id));
  CREATE TABLE community_comments (
    id INTEGER PRIMARY KEY, post_id INTEGER NOT NULL REFERENCES community_posts(id) ON DELETE CASCADE, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    parent_id INTEGER, body TEXT NOT NULL, created_at INTEGER NOT NULL DEFAULT (unixepoch())
  );
  CREATE TABLE community_poll_votes (post_id INTEGER NOT NULL REFERENCES community_posts(id) ON DELETE CASCADE, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, option_idx INTEGER NOT NULL, PRIMARY KEY (post_id, user_id));
  CREATE TABLE community_reports (
    id INTEGER PRIMARY KEY, community_id INTEGER NOT NULL REFERENCES communities(id) ON DELETE CASCADE, post_id INTEGER, comment_id INTEGER,
    reporter_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, reason TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','actioned','dismissed')), created_at INTEGER NOT NULL DEFAULT (unixepoch())
  );`,
  // v1.2 Payments: PayPal, card (Stripe), Flutterwave and manual bank transfer next to MTN MoMo / Airtel Money. Table rebuilt to relax the provider CHECK; every row is copied.
  `CREATE TABLE payments_new (
    id TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    purpose TEXT NOT NULL CHECK (purpose IN ('order','ad','tip')), ref_id INTEGER NOT NULL,
    provider TEXT NOT NULL CHECK (provider IN ('mtn','airtel','paypal','stripe','flutterwave','bank')),
    msisdn_last4 TEXT NOT NULL DEFAULT '', amount_rwf INTEGER NOT NULL CHECK (amount_rwf > 0), currency TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','success','failed','expired')), failure_reason TEXT,
    last_checked_at INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL DEFAULT (unixepoch()), completed_at INTEGER,
    ext_ref TEXT, ext_url TEXT, ext_amount TEXT, ext_currency TEXT, proof TEXT, reviewed_by INTEGER
  );
  INSERT INTO payments_new(id,user_id,purpose,ref_id,provider,msisdn_last4,amount_rwf,currency,status,failure_reason,last_checked_at,created_at,completed_at)
    SELECT id,user_id,purpose,ref_id,provider,msisdn_last4,amount_rwf,currency,status,failure_reason,last_checked_at,created_at,completed_at FROM payments;
  DROP TABLE payments; ALTER TABLE payments_new RENAME TO payments;
  CREATE INDEX idx_payments_status ON payments(status, created_at);
  CREATE INDEX idx_payments_ref ON payments(purpose, ref_id);`,
  // v1.2 Marketplace: subcategories, category icons, brand, featured products, offers. Category names/icons follow the requested list; existing slugs and products are untouched.
  `ALTER TABLE categories ADD COLUMN parent_id INTEGER REFERENCES categories(id);
   ALTER TABLE categories ADD COLUMN icon TEXT NOT NULL DEFAULT '';
   ALTER TABLE products ADD COLUMN brand TEXT NOT NULL DEFAULT '';
   ALTER TABLE products ADD COLUMN featured INTEGER NOT NULL DEFAULT 0;
   UPDATE categories SET name='Electronics', icon='📺' WHERE slug='electronics';
   UPDATE categories SET name='Phones and Accessories', icon='📱' WHERE slug='phones';
   UPDATE categories SET name='Computers and Technology', icon='💻' WHERE slug='computers';
   UPDATE categories SET name='Fashion and Clothing', icon='👗' WHERE slug='fashion';
   UPDATE categories SET name='Shoes and Bags', icon='👟' WHERE slug='shoes';
   UPDATE categories SET name='Beauty and Personal Care', icon='💄' WHERE slug='beauty';
   UPDATE categories SET name='Home and Furniture', icon='🛋️' WHERE slug='home';
   UPDATE categories SET name='Vehicles', icon='🚗' WHERE slug='vehicles';
   UPDATE categories SET name='Property and Real Estate', icon='🏠' WHERE slug='property';
   UPDATE categories SET name='Sports and Outdoor Equipment', icon='⚽' WHERE slug='sports';
   UPDATE categories SET name='Books and Education', icon='📚' WHERE slug='books';
   UPDATE categories SET name='Services', icon='🛠️' WHERE slug='services';
   UPDATE categories SET name='Digital Products', icon='💾' WHERE slug='digital';
   INSERT OR IGNORE INTO categories(slug,name,icon,sort) VALUES ('health','Health and Fitness Products','💪',14),('baby-kids','Baby and Kids','🧸',15),('agriculture','Agriculture and Farming','🌾',16),('food','Food and Groceries','🛒',17),('tools','Tools and Equipment','🔧',18),('arts-crafts','Art and Crafts','🎨',19),('other','Other Products','📦',99);
   CREATE TABLE offers (
     id INTEGER PRIMARY KEY, product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE, buyer_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
     amount_rwf INTEGER NOT NULL CHECK (amount_rwf > 0), message TEXT NOT NULL DEFAULT '', status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','accepted','declined','withdrawn')),
     created_at INTEGER NOT NULL DEFAULT (unixepoch()), decided_at INTEGER
   );
   CREATE INDEX idx_offers_product ON offers(product_id, status);
   CREATE INDEX idx_offers_buyer ON offers(buyer_id, status);`,
  // v1.3: contact form, verification, phone/Google identity, push, copyright, calls, live, payouts
  `CREATE TABLE contact_messages (id INTEGER PRIMARY KEY, name TEXT NOT NULL, email TEXT NOT NULL, subject TEXT NOT NULL, message TEXT NOT NULL, ip TEXT, delivered INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL DEFAULT (unixepoch()));`,
  `CREATE TABLE username_history (id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, old_username TEXT NOT NULL, new_username TEXT NOT NULL, changed_at INTEGER NOT NULL DEFAULT (unixepoch()));
   CREATE INDEX idx_unamehist_old ON username_history(old_username COLLATE NOCASE);`,
  `ALTER TABLE users ADD COLUMN phone TEXT;
   ALTER TABLE users ADD COLUMN phone_verified INTEGER NOT NULL DEFAULT 0;
   ALTER TABLE users ADD COLUMN email_verified INTEGER NOT NULL DEFAULT 0;
   ALTER TABLE users ADD COLUMN google_sub TEXT;
   CREATE UNIQUE INDEX idx_users_phone ON users(phone) WHERE phone IS NOT NULL;
   CREATE UNIQUE INDEX idx_users_google ON users(google_sub) WHERE google_sub IS NOT NULL;
   CREATE TABLE email_verifications (id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, email TEXT NOT NULL, token_hash TEXT NOT NULL UNIQUE, expires_at INTEGER NOT NULL, used_at INTEGER, created_at INTEGER NOT NULL DEFAULT (unixepoch()));`,
  `ALTER TABLE users ADD COLUMN verified_until INTEGER;
   ALTER TABLE users ADD COLUMN verified_admin INTEGER NOT NULL DEFAULT 0;
   ALTER TABLE users ADD COLUMN verified_block INTEGER NOT NULL DEFAULT 0;
   CREATE TABLE suggestion_dismissals (user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, target_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, created_at INTEGER NOT NULL DEFAULT (unixepoch()), PRIMARY KEY (user_id, target_id));
   INSERT OR IGNORE INTO platform_settings(key,value) VALUES ('verified_min_followers','10000'),('verified_min_posts','50'),('verified_min_likes','5000'),('verified_price_usd','2');`,
  // v1.3 Payments: new purposes (verified subscription, live shopping) and a 'refunded' status. Rebuilt with every row and column copied.
  `CREATE TABLE payments_new (
    id TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    purpose TEXT NOT NULL CHECK (purpose IN ('order','ad','tip','verified','live')), ref_id INTEGER NOT NULL,
    provider TEXT NOT NULL CHECK (provider IN ('mtn','airtel','paypal','stripe','flutterwave','bank')),
    msisdn_last4 TEXT NOT NULL DEFAULT '', amount_rwf INTEGER NOT NULL CHECK (amount_rwf > 0), currency TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','success','failed','expired','refunded')), failure_reason TEXT,
    last_checked_at INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL DEFAULT (unixepoch()), completed_at INTEGER,
    ext_ref TEXT, ext_url TEXT, ext_amount TEXT, ext_currency TEXT, proof TEXT, reviewed_by INTEGER
  );
  INSERT INTO payments_new(id,user_id,purpose,ref_id,provider,msisdn_last4,amount_rwf,currency,status,failure_reason,last_checked_at,created_at,completed_at,ext_ref,ext_url,ext_amount,ext_currency,proof,reviewed_by)
    SELECT id,user_id,purpose,ref_id,provider,msisdn_last4,amount_rwf,currency,status,failure_reason,last_checked_at,created_at,completed_at,ext_ref,ext_url,ext_amount,ext_currency,proof,reviewed_by FROM payments;
  DROP TABLE payments; ALTER TABLE payments_new RENAME TO payments;
  CREATE INDEX idx_payments_status ON payments(status, created_at);
  CREATE INDEX idx_payments_ref ON payments(purpose, ref_id);`,
  // v1.3 Copyright review, post views, creator revenue runs, disputes. Existing posts are backfilled: text-only = approved, media = pending_review (never auto-monetized).
  `CREATE TABLE content_copyright (post_id INTEGER PRIMARY KEY REFERENCES posts(id) ON DELETE CASCADE,
     status TEXT NOT NULL DEFAULT 'pending_review' CHECK (status IN ('pending_review','approved','copyright_detected','manual_review','disputed','cleared')),
     provider TEXT, match_title TEXT, match_artist TEXT, confidence INTEGER, note TEXT, decided_by INTEGER, updated_at INTEGER NOT NULL DEFAULT (unixepoch()), created_at INTEGER NOT NULL DEFAULT (unixepoch()));
   CREATE INDEX idx_cc_status ON content_copyright(status);
   CREATE TABLE copyright_events (id INTEGER PRIMARY KEY, post_id INTEGER NOT NULL, actor_kind TEXT NOT NULL CHECK (actor_kind IN ('system','provider','creator','admin')), actor_id INTEGER, action TEXT NOT NULL, from_status TEXT, to_status TEXT, note TEXT, created_at INTEGER NOT NULL DEFAULT (unixepoch()));
   CREATE INDEX idx_ce_post ON copyright_events(post_id, id);
   CREATE TABLE copyright_disputes (id INTEGER PRIMARY KEY, post_id INTEGER NOT NULL REFERENCES posts(id) ON DELETE CASCADE, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, reason TEXT NOT NULL, evidence_media_id INTEGER, status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','accepted','rejected')), decision_note TEXT, reviewed_by INTEGER, created_at INTEGER NOT NULL DEFAULT (unixepoch()), reviewed_at INTEGER);
   CREATE INDEX idx_cd_status ON copyright_disputes(status, id);
   CREATE TABLE post_views (post_id INTEGER NOT NULL REFERENCES posts(id) ON DELETE CASCADE, viewer_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, day TEXT NOT NULL, created_at INTEGER NOT NULL DEFAULT (unixepoch()), PRIMARY KEY (post_id, viewer_id, day));
   CREATE INDEX idx_pv_time ON post_views(created_at);
   CREATE TABLE creator_revenue_runs (id INTEGER PRIMARY KEY, period_start INTEGER NOT NULL, period_end INTEGER NOT NULL, rpm_rwf INTEGER NOT NULL, total_rwf INTEGER NOT NULL, creators INTEGER NOT NULL, created_by INTEGER, created_at INTEGER NOT NULL DEFAULT (unixepoch()));
   INSERT INTO content_copyright(post_id,status,provider,note) SELECT id, CASE WHEN media_id IS NULL THEN 'approved' ELSE 'pending_review' END, CASE WHEN media_id IS NULL THEN 'n/a' ELSE NULL END, CASE WHEN media_id IS NULL THEN 'Text-only post: nothing to scan' ELSE 'Published before copyright review existed' END FROM posts;
   INSERT OR IGNORE INTO platform_settings(key,value) VALUES ('creator_rpm_rwf','0'),('copyright_auto_approve','0');`,
  `ALTER TABLE posts ADD COLUMN restricted INTEGER NOT NULL DEFAULT 0;
   CREATE TABLE moderation_decisions (id INTEGER PRIMARY KEY, admin_id INTEGER, kind TEXT NOT NULL, target_id INTEGER NOT NULL, action TEXT NOT NULL, reason TEXT NOT NULL, snapshot TEXT, created_at INTEGER NOT NULL DEFAULT (unixepoch()));
   CREATE INDEX idx_md_target ON moderation_decisions(kind, target_id, id);`,
  `ALTER TABLE users ADD COLUMN country TEXT;
   ALTER TABLE users ADD COLUMN gender TEXT;
   ALTER TABLE users ADD COLUMN birth_year INTEGER;
   ALTER TABLE users ADD COLUMN birth_month INTEGER;
   CREATE INDEX idx_users_country ON users(country);
   CREATE TABLE country_rules (code TEXT PRIMARY KEY, min_age INTEGER NOT NULL CHECK (min_age BETWEEN 10 AND 21), updated_by INTEGER, updated_at INTEGER NOT NULL DEFAULT (unixepoch()));`,
  `CREATE TABLE message_hides (message_id INTEGER NOT NULL REFERENCES messages(id) ON DELETE CASCADE, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, created_at INTEGER NOT NULL DEFAULT (unixepoch()), PRIMARY KEY (message_id, user_id));
   CREATE INDEX idx_message_hides_user ON message_hides(user_id);`,
  `ALTER TABLE users ADD COLUMN language TEXT NOT NULL DEFAULT 'en';
   CREATE TABLE i18n_translations (lang TEXT NOT NULL, src TEXT NOT NULL, text TEXT NOT NULL, origin TEXT NOT NULL DEFAULT 'machine' CHECK (origin IN ('machine','manual')), created_at INTEGER NOT NULL DEFAULT (unixepoch()), PRIMARY KEY (lang, src));
   CREATE INDEX idx_i18n_lang ON i18n_translations(lang);`,
  `ALTER TABLE stories ADD COLUMN music_url TEXT;
  ALTER TABLE stories ADD COLUMN music_title TEXT;
  ALTER TABLE stories ADD COLUMN music_artist TEXT;
  ALTER TABLE stories ADD COLUMN muted INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE stories ADD COLUMN text_color TEXT;
  ALTER TABLE stories ADD COLUMN font_size INTEGER;
  ALTER TABLE stories ADD COLUMN overlay_text TEXT;
  ALTER TABLE stories ADD COLUMN overlay_y INTEGER;`,
  `ALTER TABLE posts ADD COLUMN post_bg TEXT;
   ALTER TABLE posts ADD COLUMN text_color TEXT;
   ALTER TABLE posts ADD COLUMN font_size INTEGER;
   ALTER TABLE posts ADD COLUMN music_url TEXT;
   ALTER TABLE posts ADD COLUMN music_title TEXT;
   ALTER TABLE posts ADD COLUMN music_artist TEXT;`,
  `ALTER TABLE posts ADD COLUMN post_items TEXT NOT NULL DEFAULT '[]';`,
  // v1.10: finance (double-entry platform ledger in micro-RWF, daily settlement, automatic payouts), view counts, recovery codes
  `CREATE TABLE fin_txns (id INTEGER PRIMARY KEY AUTOINCREMENT, ref TEXT NOT NULL UNIQUE, kind TEXT NOT NULL, note TEXT, created_at INTEGER NOT NULL DEFAULT (unixepoch()));
   CREATE TABLE fin_entries (id INTEGER PRIMARY KEY AUTOINCREMENT, txn_id INTEGER NOT NULL REFERENCES fin_txns(id) ON DELETE CASCADE, account TEXT NOT NULL, amount_u INTEGER NOT NULL);
   CREATE INDEX idx_fin_entries_account ON fin_entries(account);
   CREATE INDEX idx_fin_entries_txn ON fin_entries(txn_id);
   CREATE TABLE fin_days (day TEXT PRIMARY KEY, revenue_u INTEGER NOT NULL DEFAULT 0, creator_pool_u INTEGER NOT NULL DEFAULT 0, distributed_u INTEGER NOT NULL DEFAULT 0, platform_u INTEGER NOT NULL DEFAULT 0, rolled_u INTEGER NOT NULL DEFAULT 0, views_total INTEGER NOT NULL DEFAULT 0, views_monetized INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL DEFAULT (unixepoch()));
   CREATE TABLE creator_earnings (day TEXT NOT NULL, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, views INTEGER NOT NULL, amount_u INTEGER NOT NULL, PRIMARY KEY (day, user_id));
   CREATE INDEX idx_creator_earnings_user ON creator_earnings(user_id);
   ALTER TABLE ad_events ADD COLUMN settled INTEGER NOT NULL DEFAULT 0;
   CREATE INDEX idx_ad_events_settle ON ad_events(settled, billable, created_at);`,
  `CREATE TABLE payouts (id INTEGER PRIMARY KEY AUTOINCREMENT, kind TEXT NOT NULL CHECK (kind IN ('creator','owner')), user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, method TEXT NOT NULL, amount_rwf INTEGER NOT NULL CHECK (amount_rwf > 0), currency TEXT NOT NULL DEFAULT 'RWF', ext_amount TEXT, details TEXT NOT NULL DEFAULT '{}', label TEXT,
     status TEXT NOT NULL DEFAULT 'queued' CHECK (status IN ('queued','sending','processing','paid','failed','stuck')), ext_ref TEXT, failure_reason TEXT, attempts INTEGER NOT NULL DEFAULT 0, next_run_at INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL DEFAULT (unixepoch()), updated_at INTEGER NOT NULL DEFAULT (unixepoch()), completed_at INTEGER);
   CREATE INDEX idx_payouts_status ON payouts(status, next_run_at);
   CREATE INDEX idx_payouts_user ON payouts(user_id, id);`,
  `ALTER TABLE posts ADD COLUMN view_count INTEGER NOT NULL DEFAULT 0;
   UPDATE posts SET view_count = (SELECT COUNT(*) FROM post_views v WHERE v.post_id = posts.id);
   CREATE TABLE post_view_starts (post_id INTEGER NOT NULL REFERENCES posts(id) ON DELETE CASCADE, viewer_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, started_at INTEGER NOT NULL, PRIMARY KEY (post_id, viewer_id));
   CREATE TABLE recovery_codes (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, code_hash TEXT NOT NULL UNIQUE, used_at INTEGER, created_at INTEGER NOT NULL DEFAULT (unixepoch()));
   CREATE INDEX idx_recovery_user ON recovery_codes(user_id);
   UPDATE ad_campaigns SET status='approved', reviewed_at=unixepoch() WHERE status='pending_review';`,
  // v1.10: marketplace escrow (delivery code, auto-release, automatic disputes)
  `CREATE TABLE order_trust (order_id INTEGER PRIMARY KEY REFERENCES orders(id) ON DELETE CASCADE, code TEXT NOT NULL, ship_by INTEGER NOT NULL DEFAULT 0, auto_release_at INTEGER NOT NULL DEFAULT 0, code_attempts INTEGER NOT NULL DEFAULT 0, code_locked_until INTEGER NOT NULL DEFAULT 0, released_by TEXT, released_at INTEGER, created_at INTEGER NOT NULL DEFAULT (unixepoch()));
   CREATE TABLE order_disputes (id INTEGER PRIMARY KEY AUTOINCREMENT, order_id INTEGER NOT NULL UNIQUE REFERENCES orders(id) ON DELETE CASCADE, reason TEXT NOT NULL CHECK (reason IN ('not_received','not_as_described','damaged')), detail TEXT, seller_reply TEXT, replied_at INTEGER, respond_by INTEGER NOT NULL, decide_by INTEGER NOT NULL,
     status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','refunded','withdrawn')), opened_at INTEGER NOT NULL DEFAULT (unixepoch()), resolved_at INTEGER);
   CREATE INDEX idx_order_disputes_status ON order_disputes(status);`,
  // v1.10: Web Push subscriptions (one row per installed device/browser)
  `CREATE TABLE push_subscriptions (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, endpoint TEXT NOT NULL UNIQUE, p256dh TEXT NOT NULL, auth TEXT NOT NULL, ua TEXT, fails INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL DEFAULT (unixepoch()), last_ok_at INTEGER);
   CREATE INDEX idx_push_user ON push_subscriptions(user_id);`,
  // v1.10: automatic copyright detection fingerprints (exact hash + perceptual frame hashes)
  `CREATE TABLE media_fingerprints (id INTEGER PRIMARY KEY AUTOINCREMENT, media_id INTEGER NOT NULL UNIQUE REFERENCES media(id) ON DELETE CASCADE, post_id INTEGER NOT NULL REFERENCES posts(id) ON DELETE CASCADE, user_id INTEGER NOT NULL, kind TEXT NOT NULL, sha TEXT NOT NULL, size INTEGER NOT NULL DEFAULT 0, frames TEXT NOT NULL DEFAULT '', flips TEXT NOT NULL DEFAULT '', informative INTEGER NOT NULL DEFAULT 0, partial INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL DEFAULT (unixepoch()));
   CREATE INDEX idx_mfp_sha ON media_fingerprints(sha);
   CREATE INDEX idx_mfp_post ON media_fingerprints(post_id);
   CREATE INDEX idx_mfp_kind ON media_fingerprints(kind, informative, id);`,
  // v1.10: display currency chosen by the user (amounts are stored in RWF and converted for display/entry)
  `ALTER TABLE users ADD COLUMN currency TEXT;`,
  // v1.10: platform commission on marketplace sales is 3% by default (only replaces the old untouched default of 0)
  `UPDATE platform_settings SET value='3' WHERE key='marketplace_fee_percent' AND value='0';`,
  // v1.10: product country + seller-set place (searchable/filterable)
  `ALTER TABLE products ADD COLUMN country TEXT NOT NULL DEFAULT 'Rwanda';
   ALTER TABLE products ADD COLUMN place TEXT NOT NULL DEFAULT '';
   CREATE INDEX idx_products_country ON products(country, status);`,
  // v1.11: likes on comments (home-feed comment panel)
  `CREATE TABLE comment_likes (comment_id INTEGER NOT NULL REFERENCES comments(id) ON DELETE CASCADE, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, created_at INTEGER NOT NULL DEFAULT (unixepoch()), PRIMARY KEY (comment_id, user_id));
   CREATE INDEX idx_comment_likes_user ON comment_likes(user_id);`,
  // v1.12: call history (answered / missed / declined / cancelled) shown in Messages
  `CREATE TABLE call_log (id INTEGER PRIMARY KEY AUTOINCREMENT, caller_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, callee_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, conversation_id INTEGER, video INTEGER NOT NULL DEFAULT 0, status TEXT NOT NULL, duration INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL DEFAULT (unixepoch()));
   CREATE INDEX idx_call_log_caller ON call_log(caller_id, id);
   CREATE INDEX idx_call_log_callee ON call_log(callee_id, id);`,
  // v1.12: optional chat sounds (sent / received / typing), all off by default
  `ALTER TABLE user_preferences ADD COLUMN sound_sent INTEGER NOT NULL DEFAULT 0;
   ALTER TABLE user_preferences ADD COLUMN sound_received INTEGER NOT NULL DEFAULT 0;
   ALTER TABLE user_preferences ADD COLUMN sound_typing INTEGER NOT NULL DEFAULT 0;`,
  // v1.12.4: delete call history per person (the other side keeps theirs) + "missed calls you have not looked at yet"
  `ALTER TABLE call_log ADD COLUMN caller_hidden INTEGER NOT NULL DEFAULT 0;
   ALTER TABLE call_log ADD COLUMN callee_hidden INTEGER NOT NULL DEFAULT 0;
   ALTER TABLE call_log ADD COLUMN seen INTEGER NOT NULL DEFAULT 0;`,
];

db.exec('CREATE TABLE IF NOT EXISTS schema_migrations (version INTEGER PRIMARY KEY, applied_at INTEGER NOT NULL DEFAULT (unixepoch()))');
const applied = new Set(db.prepare('SELECT version FROM schema_migrations').all().map((r) => r.version));
migrations.forEach((sql, i) => {
  const v = i + 1;
  if (applied.has(v)) return;
  db.exec('BEGIN');
  try {
    db.exec(sql);
    db.prepare('INSERT INTO schema_migrations(version) VALUES (?)').run(v);
    db.exec('COMMIT');
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
});

module.exports = db;
