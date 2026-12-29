/* ==========================================================================
   KAYSTA.com — Real Relational SQLite Database (Node 24 built-in `node:sqlite`)
   Schema, foreign keys, unique constraints, indexes, transactions & seeding.
   ========================================================================== */

const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { hashPassword, generateId, slugify } = require('./security');

const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, '..', 'data');
const DB_PATH = path.join(DATA_DIR, 'kaysta.db');
const UPLOADS_DIR = process.env.DATA_DIR ? path.join(process.env.DATA_DIR, 'uploads') : path.join(__dirname, '..', 'uploads');

fs.mkdirSync(DATA_DIR, { recursive: true });
fs.mkdirSync(UPLOADS_DIR, { recursive: true });

const db = new DatabaseSync(DB_PATH);
db.exec('PRAGMA foreign_keys = ON;');
db.exec('PRAGMA journal_mode = WAL;');

/* Initialize Schema */
function initSchema() {
  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      owner_id TEXT UNIQUE,
      role TEXT NOT NULL CHECK(role IN ('SUPER_ADMIN','HOTEL_OWNER','CUSTOMER')),
      first_name TEXT NOT NULL,
      last_name TEXT NOT NULL,
      email TEXT NOT NULL UNIQUE COLLATE NOCASE,
      phone_code TEXT NOT NULL DEFAULT '+91',
      phone TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      email_verified INTEGER NOT NULL DEFAULT 0,
      phone_verified INTEGER NOT NULL DEFAULT 0,
      two_factor_enabled INTEGER NOT NULL DEFAULT 1,
      village TEXT NOT NULL DEFAULT '',
      city TEXT NOT NULL DEFAULT '',
      state TEXT NOT NULL DEFAULT '',
      country TEXT NOT NULL DEFAULT 'India',
      pincode TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK(status IN ('ACTIVE','SUSPENDED')),
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS sessions (
      token_hash TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      ip TEXT,
      user_agent TEXT,
      created_at TEXT NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS properties (
      id TEXT PRIMARY KEY,
      owner_user_id TEXT NOT NULL,
      property_type TEXT NOT NULL CHECK(property_type IN ('apartment','homes','hotel','alternative')),
      name TEXT NOT NULL DEFAULT '',
      description TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'DRAFT' CHECK(status IN ('DRAFT','PENDING_APPROVAL','APPROVED','REJECTED','SUSPENDED')),
      is_available INTEGER NOT NULL DEFAULT 1,
      rejection_reason TEXT,
      current_step INTEGER NOT NULL DEFAULT 1,
      city_slug TEXT,
      slug TEXT,
      custom_url_enabled INTEGER NOT NULL DEFAULT 0,
      commission_rate_override REAL,
      is_submitted INTEGER NOT NULL DEFAULT 0,
      submitted_at TEXT,
      approved_at TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      FOREIGN KEY (owner_user_id) REFERENCES users(id) ON DELETE CASCADE
    );
    CREATE UNIQUE INDEX IF NOT EXISTS idx_properties_url_unique
      ON properties(city_slug, slug)
      WHERE city_slug IS NOT NULL AND slug IS NOT NULL;
    CREATE INDEX IF NOT EXISTS idx_properties_owner ON properties(owner_user_id);
    CREATE INDEX IF NOT EXISTS idx_properties_status ON properties(status);

    CREATE TABLE IF NOT EXISTS owner_property_access (
      owner_user_id TEXT NOT NULL,
      property_id TEXT NOT NULL,
      access_level TEXT NOT NULL DEFAULT 'OWNER',
      granted_at TEXT NOT NULL,
      PRIMARY KEY (owner_user_id, property_id),
      FOREIGN KEY (owner_user_id) REFERENCES users(id) ON DELETE CASCADE,
      FOREIGN KEY (property_id) REFERENCES properties(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS property_addresses (
      property_id TEXT PRIMARY KEY,
      full_address TEXT NOT NULL DEFAULT '',
      unit_floor TEXT NOT NULL DEFAULT '',
      country TEXT NOT NULL DEFAULT 'India',
      state TEXT NOT NULL DEFAULT '',
      city TEXT NOT NULL DEFAULT '',
      pincode TEXT NOT NULL DEFAULT '',
      maps_url TEXT NOT NULL DEFAULT '',
      updated_at TEXT NOT NULL,
      FOREIGN KEY (property_id) REFERENCES properties(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS property_rooms (
      id TEXT PRIMARY KEY,
      property_id TEXT NOT NULL,
      space_name TEXT NOT NULL,
      space_type TEXT NOT NULL CHECK(space_type IN ('bedroom','living_room','other','hotel_category')),
      category_name TEXT NOT NULL DEFAULT '',
      quantity INTEGER NOT NULL DEFAULT 1,
      max_guests INTEGER NOT NULL DEFAULT 2,
      base_price REAL,
      beds_json TEXT NOT NULL DEFAULT '{}',
      sort_order INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      FOREIGN KEY (property_id) REFERENCES properties(id) ON DELETE CASCADE
    );
    CREATE INDEX IF NOT EXISTS idx_rooms_property ON property_rooms(property_id);

    CREATE TABLE IF NOT EXISTS property_facilities (
      property_id TEXT NOT NULL,
      facility_key TEXT NOT NULL,
      category TEXT NOT NULL,
      PRIMARY KEY (property_id, facility_key),
      FOREIGN KEY (property_id) REFERENCES properties(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS property_services (
      property_id TEXT PRIMARY KEY,
      breakfast_served INTEGER NOT NULL DEFAULT 0,
      parking_type TEXT NOT NULL DEFAULT 'none' CHECK(parking_type IN ('free','paid','none')),
      parking_charge REAL NOT NULL DEFAULT 0,
      updated_at TEXT NOT NULL,
      FOREIGN KEY (property_id) REFERENCES properties(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS property_house_rules (
      property_id TEXT PRIMARY KEY,
      smoking_allowed INTEGER NOT NULL DEFAULT 0,
      parties_allowed INTEGER NOT NULL DEFAULT 0,
      pets_allowed TEXT NOT NULL DEFAULT 'no' CHECK(pets_allowed IN ('yes','request','no')),
      check_in_time TEXT NOT NULL DEFAULT '14:00',
      check_out_time TEXT NOT NULL DEFAULT '11:00',
      updated_at TEXT NOT NULL,
      FOREIGN KEY (property_id) REFERENCES properties(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS property_photos (
      id TEXT PRIMARY KEY,
      property_id TEXT NOT NULL,
      file_path TEXT NOT NULL,
      original_name TEXT NOT NULL DEFAULT '',
      mime_type TEXT NOT NULL DEFAULT 'image/jpeg',
      size_bytes INTEGER NOT NULL DEFAULT 0,
      is_cover INTEGER NOT NULL DEFAULT 0,
      sort_order INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      FOREIGN KEY (property_id) REFERENCES properties(id) ON DELETE CASCADE
    );
    CREATE INDEX IF NOT EXISTS idx_photos_property ON property_photos(property_id);

    CREATE TABLE IF NOT EXISTS property_pricing (
      property_id TEXT PRIMARY KEY,
      currency TEXT NOT NULL DEFAULT 'INR',
      base_price REAL NOT NULL DEFAULT 0,
      tax_rate REAL NOT NULL DEFAULT 12,
      promo_enabled INTEGER NOT NULL DEFAULT 0,
      promo_discount_pct REAL NOT NULL DEFAULT 20,
      promo_max_bookings INTEGER NOT NULL DEFAULT 3,
      promo_used_bookings INTEGER NOT NULL DEFAULT 0,
      promo_started_at TEXT,
      promo_expires_at TEXT,
      weekend_price REAL,
      midweek_price REAL,
      seasonal_price REAL,
      updated_at TEXT NOT NULL,
      FOREIGN KEY (property_id) REFERENCES properties(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS room_availability (
      id TEXT PRIMARY KEY,
      property_id TEXT NOT NULL,
      room_id TEXT NOT NULL,
      date TEXT NOT NULL,
      available_rooms INTEGER NOT NULL DEFAULT 1,
      price_override REAL,
      is_blocked INTEGER NOT NULL DEFAULT 0,
      UNIQUE (room_id, date),
      FOREIGN KEY (property_id) REFERENCES properties(id) ON DELETE CASCADE,
      FOREIGN KEY (room_id) REFERENCES property_rooms(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS bookings (
      id TEXT PRIMARY KEY,
      property_id TEXT NOT NULL,
      owner_user_id TEXT,
      room_id TEXT,
      customer_user_id TEXT,
      guest_first_name TEXT NOT NULL,
      guest_last_name TEXT NOT NULL,
      guest_email TEXT NOT NULL DEFAULT '',
      guest_phone TEXT NOT NULL,
      guest_city TEXT NOT NULL DEFAULT '',
      guest_country TEXT NOT NULL DEFAULT 'India',
      check_in TEXT NOT NULL,
      check_out TEXT NOT NULL,
      total_days INTEGER NOT NULL DEFAULT 2,
      nights INTEGER NOT NULL,
      rooms_count INTEGER NOT NULL DEFAULT 1,
      adults INTEGER NOT NULL DEFAULT 1,
      children INTEGER NOT NULL DEFAULT 0,
      price_per_night REAL NOT NULL DEFAULT 0,
      base_amount REAL NOT NULL,
      discount_amount REAL NOT NULL DEFAULT 0,
      tax_amount REAL NOT NULL DEFAULT 0,
      commission_rate REAL NOT NULL,
      commission_amount REAL NOT NULL,
      owner_earnings REAL NOT NULL,
      total_amount REAL NOT NULL,
      status TEXT NOT NULL DEFAULT 'CONFIRMED' CHECK(status IN ('PENDING','CONFIRMED','CHECKED_IN','CHECKED_OUT','COMPLETED','CANCELLED','NO_SHOW')),
      payment_status TEXT NOT NULL DEFAULT 'PAY_AT_PROPERTY' CHECK(payment_status IN ('PAY_AT_PROPERTY','PAID','REFUNDED')),
      special_requests TEXT NOT NULL DEFAULT '',
      pin_code TEXT NOT NULL,
      promo_applied INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL DEFAULT '',
      FOREIGN KEY (property_id) REFERENCES properties(id) ON DELETE CASCADE,
      FOREIGN KEY (room_id) REFERENCES property_rooms(id) ON DELETE SET NULL
    );
    CREATE INDEX IF NOT EXISTS idx_bookings_property ON bookings(property_id);

    CREATE TABLE IF NOT EXISTS booking_status_history (
      id TEXT PRIMARY KEY,
      booking_id TEXT NOT NULL,
      old_status TEXT,
      new_status TEXT NOT NULL,
      actor_user_id TEXT,
      actor_role TEXT,
      note TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      FOREIGN KEY (booking_id) REFERENCES bookings(id) ON DELETE CASCADE
    );
    CREATE INDEX IF NOT EXISTS idx_booking_history_bk ON booking_status_history(booking_id);

    CREATE TABLE IF NOT EXISTS owner_verifications (
      property_id TEXT PRIMARY KEY,
      owner_user_id TEXT NOT NULL,
      first_name TEXT NOT NULL,
      last_name TEXT NOT NULL,
      private_phone TEXT NOT NULL,
      customer_care_phone TEXT NOT NULL,
      public_business_email TEXT NOT NULL DEFAULT '',
      dob TEXT NOT NULL,
      village TEXT NOT NULL,
      city TEXT NOT NULL,
      state TEXT NOT NULL,
      consent_accepted INTEGER NOT NULL DEFAULT 0,
      verified_status TEXT NOT NULL DEFAULT 'PENDING' CHECK(verified_status IN ('PENDING','VERIFIED','REJECTED')),
      submitted_at TEXT NOT NULL,
      FOREIGN KEY (property_id) REFERENCES properties(id) ON DELETE CASCADE,
      FOREIGN KEY (owner_user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS url_redirects (
      id TEXT PRIMARY KEY,
      old_city_slug TEXT NOT NULL,
      old_slug TEXT NOT NULL,
      property_id TEXT NOT NULL,
      new_city_slug TEXT NOT NULL,
      new_slug TEXT NOT NULL,
      created_at TEXT NOT NULL,
      UNIQUE (old_city_slug, old_slug),
      FOREIGN KEY (property_id) REFERENCES properties(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS platform_settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS notifications (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      title TEXT NOT NULL,
      message TEXT NOT NULL,
      type TEXT NOT NULL DEFAULT 'GENERAL',
      property_id TEXT,
      booking_id TEXT,
      link_tab TEXT,
      is_read INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS contact_enquiries (
      id TEXT PRIMARY KEY,
      full_name TEXT NOT NULL,
      email TEXT NOT NULL,
      phone TEXT NOT NULL DEFAULT '',
      subject TEXT NOT NULL DEFAULT 'General Enquiry',
      message TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'NEW' CHECK(status IN ('NEW','READ','IN_PROGRESS','REPLIED','RESOLVED')),
      is_read INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_enquiries_status ON contact_enquiries(status);
    CREATE INDEX IF NOT EXISTS idx_enquiries_created ON contact_enquiries(created_at DESC);

    CREATE TABLE IF NOT EXISTS audit_logs (
      id TEXT PRIMARY KEY,
      actor_user_id TEXT,
      actor_role TEXT,
      action TEXT NOT NULL,
      entity_type TEXT NOT NULL,
      entity_id TEXT,
      details_json TEXT NOT NULL DEFAULT '{}',
      ip TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS idempotency_keys (
      key TEXT PRIMARY KEY,
      user_id TEXT,
      endpoint TEXT NOT NULL,
      response_json TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS emails (
      id TEXT PRIMARY KEY,
      email TEXT NOT NULL UNIQUE COLLATE NOCASE,
      full_name TEXT NOT NULL DEFAULT '',
      phone TEXT NOT NULL DEFAULT '',
      user_type TEXT NOT NULL CHECK(user_type IN ('Customer','Hotel Owner','Subscriber')),
      source TEXT NOT NULL,
      marketing_consent INTEGER NOT NULL DEFAULT 0,
      unsubscribed INTEGER NOT NULL DEFAULT 0,
      unsubscribe_token TEXT NOT NULL UNIQUE,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_emails_type ON emails(user_type);
    CREATE INDEX IF NOT EXISTS idx_emails_consent ON emails(marketing_consent, unsubscribed);

    CREATE TABLE IF NOT EXISTS newsletter_subscribers (
      id TEXT PRIMARY KEY,
      email TEXT NOT NULL UNIQUE COLLATE NOCASE,
      status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK(status IN ('ACTIVE','UNSUBSCRIBED')),
      unsubscribe_token TEXT NOT NULL UNIQUE,
      subscribed_at TEXT NOT NULL,
      unsubscribed_at TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_subscribers_status ON newsletter_subscribers(status);

    CREATE TABLE IF NOT EXISTS email_campaigns (
      id TEXT PRIMARY KEY,
      subject TEXT NOT NULL,
      body TEXT NOT NULL,
      target_scope TEXT NOT NULL,
      recipients_count INTEGER NOT NULL DEFAULT 0,
      provider TEXT NOT NULL DEFAULT 'console',
      sent_by TEXT,
      created_at TEXT NOT NULL
    );
  `);
}

/* Helper: run function inside an atomic SQLite transaction */
function withTransaction(fn) {
  db.exec('BEGIN IMMEDIATE;');
  try {
    const result = fn();
    db.exec('COMMIT;');
    return result;
  } catch (err) {
    try { db.exec('ROLLBACK;'); } catch {}
    throw err;
  }
}

/* Platform Settings Helpers */
function getSetting(key, fallback) {
  const row = db.prepare('SELECT value FROM platform_settings WHERE key = ?').get(key);
  return row ? row.value : fallback;
}

function setSetting(key, value) {
  const now = new Date().toISOString();
  db.prepare(`
    INSERT INTO platform_settings (key, value, updated_at) VALUES (?, ?, ?)
    ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at
  `).run(key, String(value), now);
}

/* Audit Log Helper */
function logAudit({ actorUserId = null, actorRole = null, action, entityType, entityId = null, details = {}, ip = '' }) {
  db.prepare(`
    INSERT INTO audit_logs (id, actor_user_id, actor_role, action, entity_type, entity_id, details_json, ip, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(generateId('AUD'), actorUserId, actorRole, action, entityType, entityId, JSON.stringify(details), ip, new Date().toISOString());
}

/* Helper: format UTC ISO timestamp into Indian Standard Time (IST) */
function formatIST(isoUtc) {
  if (!isoUtc) return '';
  const d = new Date(isoUtc);
  if (Number.isNaN(d.getTime())) return String(isoUtc);
  return d.toLocaleString('en-IN', {
    timeZone: 'Asia/Kolkata',
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
  }) + ' IST';
}

/* Helper: format UTC ISO timestamp into Indian Standard Time (IST) date or time */
function formatDateIST(isoUtc) {
  if (!isoUtc) return '';
  const d = new Date(isoUtc);
  if (Number.isNaN(d.getTime())) return String(isoUtc);
  return d.toLocaleDateString('en-IN', {
    timeZone: 'Asia/Kolkata',
    day: '2-digit',
    month: 'long',
    year: 'numeric',
  });
}

function formatTimeIST(isoUtc) {
  if (!isoUtc) return '';
  const d = new Date(isoUtc);
  if (Number.isNaN(d.getTime())) return String(isoUtc);
  return d.toLocaleTimeString('en-IN', {
    timeZone: 'Asia/Kolkata',
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
  }) + ' IST';
}

/* Idempotent Schema Migrations for Existing SQLite Databases */
function migrateSchema() {
  // 0. Add extended Hotel Owner profile columns to users if missing (zero data loss)
  const usrCols = new Set(db.prepare('PRAGMA table_info(users)').all().map(c => c.name));
  if (!usrCols.has('village')) db.exec("ALTER TABLE users ADD COLUMN village TEXT NOT NULL DEFAULT '';");
  if (!usrCols.has('city')) db.exec("ALTER TABLE users ADD COLUMN city TEXT NOT NULL DEFAULT '';");
  if (!usrCols.has('state')) db.exec("ALTER TABLE users ADD COLUMN state TEXT NOT NULL DEFAULT '';");
  if (!usrCols.has('country')) db.exec("ALTER TABLE users ADD COLUMN country TEXT NOT NULL DEFAULT 'India';");
  if (!usrCols.has('pincode')) db.exec("ALTER TABLE users ADD COLUMN pincode TEXT NOT NULL DEFAULT '';");

  // 0b. Add property availability flag (1 = AVAILABLE, 0 = NOT_AVAILABLE) if missing (zero data loss)
  const propCols = new Set(db.prepare('PRAGMA table_info(properties)').all().map(c => c.name));
  if (!propCols.has('is_available')) {
    db.exec('ALTER TABLE properties ADD COLUMN is_available INTEGER NOT NULL DEFAULT 1;');
  }

  // 1. Add optional public_business_email to owner_verifications if missing
  const ovCols = new Set(db.prepare('PRAGMA table_info(owner_verifications)').all().map(c => c.name));
  if (!ovCols.has('public_business_email')) {
    db.exec("ALTER TABLE owner_verifications ADD COLUMN public_business_email TEXT NOT NULL DEFAULT '';");
  }

  // 1b. Add cancellation & refund tracking columns to bookings if missing
  const bkColsPre = new Set(db.prepare('PRAGMA table_info(bookings)').all().map(c => c.name));
  if (!bkColsPre.has('cancelled_at')) db.exec('ALTER TABLE bookings ADD COLUMN cancelled_at TEXT;');
  if (!bkColsPre.has('cancelled_by')) db.exec('ALTER TABLE bookings ADD COLUMN cancelled_by TEXT;');
  if (!bkColsPre.has('cancellation_reason')) db.exec("ALTER TABLE bookings ADD COLUMN cancellation_reason TEXT NOT NULL DEFAULT '';");
  if (!bkColsPre.has('cancellation_charge')) db.exec('ALTER TABLE bookings ADD COLUMN cancellation_charge REAL NOT NULL DEFAULT 0;');
  if (!bkColsPre.has('refund_amount')) db.exec('ALTER TABLE bookings ADD COLUMN refund_amount REAL NOT NULL DEFAULT 0;');
  if (!bkColsPre.has('refund_status')) db.exec("ALTER TABLE bookings ADD COLUMN refund_status TEXT NOT NULL DEFAULT 'NONE';");

  // 1c. Add metadata columns to notifications if missing
  const ntCols = new Set(db.prepare('PRAGMA table_info(notifications)').all().map(c => c.name));
  if (!ntCols.has('type')) db.exec("ALTER TABLE notifications ADD COLUMN type TEXT NOT NULL DEFAULT 'GENERAL';");
  if (!ntCols.has('property_id')) db.exec('ALTER TABLE notifications ADD COLUMN property_id TEXT;');
  if (!ntCols.has('booking_id')) db.exec('ALTER TABLE notifications ADD COLUMN booking_id TEXT;');
  if (!ntCols.has('link_tab')) db.exec('ALTER TABLE notifications ADD COLUMN link_tab TEXT;');

  // 2. Rebuild bookings table if new columns or expanded 7-status CHECK constraint are missing
  const bkCols = new Set(db.prepare('PRAGMA table_info(bookings)').all().map(c => c.name));
  const bkMeta = db.prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name='bookings'").get();
  const hasNewStatuses = bkMeta && bkMeta.sql && bkMeta.sql.includes("'CHECKED_IN'") && bkMeta.sql.includes("'NO_SHOW'");
  const needsRebuild = !hasNewStatuses || !bkCols.has('owner_user_id') || !bkCols.has('guest_city') || !bkCols.has('guest_country') || !bkCols.has('total_days') || !bkCols.has('price_per_night') || !bkCols.has('updated_at');

  if (needsRebuild) {
    console.log('[KAYSTA DB] Migrating bookings table to centralized 7-status schema...');
    db.exec('PRAGMA foreign_keys = OFF;');
    try {
      db.exec('BEGIN IMMEDIATE;');
      db.exec(`
        CREATE TABLE bookings_new (
          id TEXT PRIMARY KEY,
          property_id TEXT NOT NULL,
          owner_user_id TEXT,
          room_id TEXT,
          customer_user_id TEXT,
          guest_first_name TEXT NOT NULL,
          guest_last_name TEXT NOT NULL,
          guest_email TEXT NOT NULL DEFAULT '',
          guest_phone TEXT NOT NULL,
          guest_city TEXT NOT NULL DEFAULT '',
          guest_country TEXT NOT NULL DEFAULT 'India',
          check_in TEXT NOT NULL,
          check_out TEXT NOT NULL,
          total_days INTEGER NOT NULL DEFAULT 2,
          nights INTEGER NOT NULL,
          rooms_count INTEGER NOT NULL DEFAULT 1,
          adults INTEGER NOT NULL DEFAULT 1,
          children INTEGER NOT NULL DEFAULT 0,
          price_per_night REAL NOT NULL DEFAULT 0,
          base_amount REAL NOT NULL,
          discount_amount REAL NOT NULL DEFAULT 0,
          tax_amount REAL NOT NULL DEFAULT 0,
          commission_rate REAL NOT NULL,
          commission_amount REAL NOT NULL,
          owner_earnings REAL NOT NULL,
          total_amount REAL NOT NULL,
          status TEXT NOT NULL DEFAULT 'CONFIRMED' CHECK(status IN ('PENDING','CONFIRMED','CHECKED_IN','CHECKED_OUT','COMPLETED','CANCELLED','NO_SHOW')),
          payment_status TEXT NOT NULL DEFAULT 'PAY_AT_PROPERTY' CHECK(payment_status IN ('PAY_AT_PROPERTY','PAID','REFUNDED')),
          special_requests TEXT NOT NULL DEFAULT '',
          pin_code TEXT NOT NULL,
          promo_applied INTEGER NOT NULL DEFAULT 0,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL DEFAULT '',
          FOREIGN KEY (property_id) REFERENCES properties(id) ON DELETE CASCADE,
          FOREIGN KEY (room_id) REFERENCES property_rooms(id) ON DELETE SET NULL
        );
      `);
      const ownerExpr = bkCols.has('owner_user_id') ? 'b.owner_user_id' : 'p.owner_user_id';
      const cityExpr = bkCols.has('guest_city') ? 'b.guest_city' : "''";
      const countryExpr = bkCols.has('guest_country') ? 'b.guest_country' : "'India'";
      const daysExpr = bkCols.has('total_days') ? 'b.total_days' : '(b.nights + 1)';
      const ppnExpr = bkCols.has('price_per_night') ? 'b.price_per_night' : 'ROUND(b.base_amount / MAX(1, b.nights * b.rooms_count), 2)';
      const updExpr = bkCols.has('updated_at') ? 'b.updated_at' : 'b.created_at';
      db.exec(`
        INSERT INTO bookings_new (
          id, property_id, owner_user_id, room_id, customer_user_id,
          guest_first_name, guest_last_name, guest_email, guest_phone, guest_city, guest_country,
          check_in, check_out, total_days, nights, rooms_count, adults, children,
          price_per_night, base_amount, discount_amount, tax_amount,
          commission_rate, commission_amount, owner_earnings, total_amount,
          status, payment_status, special_requests, pin_code, promo_applied, created_at, updated_at
        )
        SELECT
          b.id, b.property_id, COALESCE(${ownerExpr}, p.owner_user_id), b.room_id, b.customer_user_id,
          b.guest_first_name, b.guest_last_name, COALESCE(b.guest_email, ''), b.guest_phone, ${cityExpr}, ${countryExpr},
          b.check_in, b.check_out, ${daysExpr}, b.nights, b.rooms_count, b.adults, b.children,
          ${ppnExpr}, b.base_amount, b.discount_amount, b.tax_amount,
          b.commission_rate, b.commission_amount, b.owner_earnings, b.total_amount,
          b.status, b.payment_status, b.special_requests, b.pin_code, b.promo_applied, b.created_at, ${updExpr}
        FROM bookings b
        LEFT JOIN properties p ON p.id = b.property_id;
      `);
      db.exec('DROP TABLE bookings;');
      db.exec('ALTER TABLE bookings_new RENAME TO bookings;');
      db.exec('CREATE INDEX IF NOT EXISTS idx_bookings_property ON bookings(property_id);');
      db.exec('CREATE INDEX IF NOT EXISTS idx_bookings_owner ON bookings(owner_user_id);');
      db.exec('COMMIT;');
    } catch (err) {
      try { db.exec('ROLLBACK;'); } catch {}
      throw err;
    } finally {
      db.exec('PRAGMA foreign_keys = ON;');
    }
  } else {
    db.exec('CREATE INDEX IF NOT EXISTS idx_bookings_owner ON bookings(owner_user_id);');
  }
}

/* Booking Status History Helper */
function recordBookingStatusHistory({ bookingId, oldStatus = null, newStatus, actorUserId = null, actorRole = 'SYSTEM', note = '' }) {
  db.prepare(`
    INSERT INTO booking_status_history (id, booking_id, old_status, new_status, actor_user_id, actor_role, note, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `).run(generateId('BKH'), bookingId, oldStatus, newStatus, actorUserId, actorRole, String(note || '').slice(0, 300), new Date().toISOString());
}

/* Notification Helper (supports typed deep links to booking/property details) */
function addNotification(userId, title, message, meta = {}) {
  db.prepare(`
    INSERT INTO notifications (id, user_id, title, message, type, property_id, booking_id, link_tab, is_read, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?)
  `).run(
    generateId('NTF'),
    userId,
    title,
    message,
    String(meta.type || 'GENERAL'),
    meta.propertyId || null,
    meta.bookingId || null,
    meta.linkTab || null,
    new Date().toISOString()
  );
}

/* Seed Initial Platform Settings, Super Admin & Approved Showcase Properties */
function seedDefaults() {
  const now = new Date().toISOString();

  if (getSetting('default_commission_rate', null) === null) {
    setSetting('default_commission_rate', process.env.DEFAULT_COMMISSION_RATE || '15');
  }
  if (getSetting('default_tax_rate', null) === null) {
    setSetting('default_tax_rate', process.env.DEFAULT_TAX_RATE || '12');
  }

  // Seed Super Admin if none exists
  const adminExists = db.prepare("SELECT id FROM users WHERE role = 'SUPER_ADMIN' LIMIT 1").get();
  if (!adminExists) {
    const adminEmail = (process.env.SUPER_ADMIN_EMAIL || 'admin@kaysta.com').toLowerCase();
    const adminPass = process.env.SUPER_ADMIN_PASSWORD || 'KaystaAdmin@2026';
    const adminPhone = process.env.SUPER_ADMIN_PHONE || '+919999900001';
    db.prepare(`
      INSERT INTO users (id, owner_id, role, first_name, last_name, email, phone_code, phone, password_hash, email_verified, phone_verified, two_factor_enabled, status, created_at, updated_at)
      VALUES (?, ?, 'SUPER_ADMIN', 'KAYSTA', 'SuperAdmin', ?, '+91', ?, ?, 1, 1, 0, 'ACTIVE', ?, ?)
    `).run(generateId('USR'), 'ADMIN-MASTER', adminEmail, adminPhone, hashPassword(adminPass), now, now);
    console.log(`[KAYSTA DB] Seeded Super Admin: ${adminEmail}`);
  }

  // Demo/testing properties (Meera Palace Lakefront, Palm Breeze Private Villa, Pink City Courtyard Studio)
  // are intentionally NOT auto-seeded so removed demo listings never reappear on restart.
}

/* Centralized Deduplicated Email Directory Helper */
function upsertCentralEmail({ email, fullName = '', phone = '', userType = 'Customer', source = 'Website', marketingConsent = 0 }) {
  const cleanEmail = String(email || '').trim().toLowerCase();
  if (!cleanEmail || !cleanEmail.includes('@')) return null;
  const now = new Date().toISOString();
  const existing = db.prepare('SELECT * FROM emails WHERE email = ?').get(cleanEmail);
  if (existing) {
    const nextName = existing.full_name || String(fullName || '').trim();
    const nextPhone = existing.phone || String(phone || '').trim();
    const nextType = existing.user_type === 'Hotel Owner' ? 'Hotel Owner'
      : (userType === 'Hotel Owner' ? 'Hotel Owner'
        : (userType === 'Customer' ? 'Customer' : existing.user_type));
    const nextConsent = marketingConsent ? (existing.unsubscribed ? 1 : 1) : existing.marketing_consent;
    const nextUnsub = marketingConsent && source === 'Newsletter' ? 0 : existing.unsubscribed;
    db.prepare(`
      UPDATE emails
      SET full_name = ?, phone = ?, user_type = ?, marketing_consent = ?, unsubscribed = ?, updated_at = ?
      WHERE id = ?
    `).run(nextName, nextPhone, nextType, nextConsent, nextUnsub, now, existing.id);
    return existing.id;
  }
  const id = generateId('EML');
  const unsubToken = generateId('UNS') + '-' + Math.random().toString(36).slice(2, 10).toUpperCase();
  db.prepare(`
    INSERT INTO emails (id, email, full_name, phone, user_type, source, marketing_consent, unsubscribed, unsubscribe_token, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?)
  `).run(id, cleanEmail, String(fullName || '').trim(), String(phone || '').trim(), userType, source, marketingConsent ? 1 : 0, unsubToken, now, now);
  return id;
}

/* Backfill all existing users, verifications & bookings into centralized emails table */
function syncExistingEmails() {
  const users = db.prepare("SELECT first_name, last_name, email, phone, role FROM users").all();
  for (const u of users) {
    if (u.role === 'SUPER_ADMIN') continue;
    upsertCentralEmail({
      email: u.email,
      fullName: `${u.first_name} ${u.last_name}`.trim(),
      phone: u.phone,
      userType: u.role === 'HOTEL_OWNER' ? 'Hotel Owner' : 'Customer',
      source: u.role === 'HOTEL_OWNER' ? 'Hotel Owner Registration' : 'Customer Registration',
      marketingConsent: 0,
    });
  }
  const bks = db.prepare('SELECT guest_first_name, guest_last_name, guest_email, guest_phone FROM bookings').all();
  for (const b of bks) {
    upsertCentralEmail({
      email: b.guest_email,
      fullName: `${b.guest_first_name} ${b.guest_last_name}`.trim(),
      phone: b.guest_phone,
      userType: 'Customer',
      source: 'Hotel Booking',
      marketingConsent: 0,
    });
  }
}

initSchema();
migrateSchema();
seedDefaults();
syncExistingEmails();

module.exports = {
  db,
  DATA_DIR,
  DB_PATH,
  UPLOADS_DIR,
  withTransaction,
  getSetting,
  setSetting,
  logAudit,
  addNotification,
  recordBookingStatusHistory,
  formatIST,
  formatDateIST,
  formatTimeIST,
  upsertCentralEmail,
  syncExistingEmails,
};
