/* ==========================================================================
   KAYSTA.com — Full-Stack Node.js Server + REST API + Dynamic SEO Routing
   Built on Node 24 built-ins (`http`, `fs`, `path`, `node:sqlite`, `crypto`).
   ========================================================================== */

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const {
  db, UPLOADS_DIR, withTransaction, getSetting, setSetting, logAudit, addNotification,
  recordBookingStatusHistory, formatIST, formatDateIST, formatTimeIST, upsertCentralEmail,
} = require('./db');
const { generateBookingConfirmationPdf } = require('./pdf');

const BOOKING_STATUSES = ['PENDING', 'CONFIRMED', 'CHECKED_IN', 'CHECKED_OUT', 'COMPLETED', 'CANCELLED', 'NO_SHOW'];
const REFUND_STATUSES = ['NONE', 'NOT_APPLICABLE', 'PENDING', 'COMPLETED'];
const ENQUIRY_STATUSES = ['NEW', 'READ', 'IN_PROGRESS', 'REPLIED', 'RESOLVED'];

function computeCancellationTerms(booking) {
  const checkInDate = new Date(`${booking.check_in}T00:00:00+05:30`);
  const hoursUntilCheckIn = (checkInDate.getTime() - Date.now()) / 3600_000;
  const totalAmount = Number(booking.total_amount || 0);
  const isPaid = String(booking.payment_status || '').toUpperCase() === 'PAID';
  const freeCancel = hoursUntilCheckIn >= 48;
  const chargePct = freeCancel ? 0 : 20;
  const cancellationCharge = Math.round(totalAmount * (chargePct / 100) * 100) / 100;
  const refundAmount = isPaid ? Math.max(0, Math.round((totalAmount - cancellationCharge) * 100) / 100) : 0;
  const refundStatus = isPaid ? (refundAmount > 0 ? 'PENDING' : 'NOT_APPLICABLE') : 'NOT_APPLICABLE';
  const policyText = freeCancel
    ? 'Free cancellation (48+ hours before check-in date).'
    : 'Late cancellation (less than 48 hours before check-in): 20% cancellation charge applies.';
  return { freeCancel, chargePct, cancellationCharge, refundAmount, refundStatus, policyText, isPaid };
}

function csvCell(v) {
  let s = String(v ?? '');
  if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;
  return `"${s.replace(/"/g, '""')}"`;
}

function todayIST() {
  return new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
}

async function sendEmailMessage(to, subject, htmlBody) {
  if (!to || !String(to).includes('@')) return { sent: false, provider: 'none' };
  const provider = (process.env.EMAIL_PROVIDER || 'console').toLowerCase();
  const fromAddr = process.env.EMAIL_FROM || 'KAYSTA.com <bookings@kaysta.com>';
  if (provider === 'resend' && process.env.RESEND_API_KEY) {
    try {
      const r = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: { Authorization: `Bearer ${process.env.RESEND_API_KEY}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ from: fromAddr, to: [to], subject, html: htmlBody }),
      });
      return { sent: r.ok, provider };
    } catch {
      return { sent: false, provider };
    }
  }
  console.log(`[KAYSTA EMAIL:${provider}] To=${to} Subject="${subject}"`);
  return { sent: true, provider };
}
const {
  hashPassword, verifyPassword, validatePassword, generateToken, hashToken,
  generateId, RESERVED_SLUGS, slugify, isValidSlug, isValidEmail,
  normalizePhone, isValidPinCode, isValidMapsUrl, parseCookies, checkRateLimit,
  escapeHtml,
} = require('./security');

const ROOT_DIR = path.join(__dirname, '..');
const PORT = Number(process.env.PORT || 4173);
const HOST = process.env.HOST || (process.env.DATA_DIR || process.env.APP_NAME ? '0.0.0.0' : '127.0.0.1');
const SITE_URL = (process.env.SITE_URL || (process.env.APP_NAME ? `https://${process.env.APP_NAME}.embarko.app` : `http://${HOST}:${PORT}`)).replace(/\/$/, '');
const SESSION_TTL_HOURS = Number(process.env.SESSION_TTL_HOURS || 72);
const MAX_UPLOAD_BYTES = Number(process.env.MAX_UPLOAD_MB || 12) * 1024 * 1024;
const SESSION_COOKIE = 'kaysta_session';
const ADMIN_SESSION_COOKIE = 'kaysta_admin_session';
const ADMIN_HEARTBEAT_TTL_SECONDS = Number(process.env.ADMIN_HEARTBEAT_TTL_SECONDS || 120);
const ADMIN_MAX_LIFETIME_HOURS = Number(process.env.ADMIN_MAX_LIFETIME_HOURS || 4);

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.xml': 'application/xml; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
};

/* --------------------------------------------------------------------------
   HTTP Helpers
   -------------------------------------------------------------------------- */
function getClientIp(req) {
  return String(req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',')[0].trim();
}

function sendJson(res, status, payload, extraHeaders = {}) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    ...extraHeaders,
  });
  res.end(body);
}

function sendText(res, status, text, contentType = 'text/plain; charset=utf-8') {
  res.writeHead(status, { 'Content-Type': contentType });
  res.end(text);
}

function sendFile(res, filePath) {
  if (!fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) {
    sendText(res, 404, 'Not found');
    return;
  }
  const ext = path.extname(filePath).toLowerCase();
  res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream' });
  fs.createReadStream(filePath).pipe(res);
}

function readBody(req, limitBytes = 15 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on('data', (chunk) => {
      total += chunk.length;
      if (total > limitBytes) {
        reject(new Error('Request body too large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

async function readJson(req) {
  const raw = await readBody(req);
  if (!raw.length) return {};
  try {
    return JSON.parse(raw.toString('utf8'));
  } catch {
    throw Object.assign(new Error('Invalid JSON payload'), { status: 400 });
  }
}

/* --------------------------------------------------------------------------
   Session & Auth Helpers
   -------------------------------------------------------------------------- */
function createSession(userId, req) {
  const rawToken = generateToken(32);
  const tokenHash = hashToken(rawToken);
  const now = new Date();
  const exp = new Date(now.getTime() + SESSION_TTL_HOURS * 3600_000);
  db.prepare(`
    INSERT INTO sessions (token_hash, user_id, expires_at, ip, user_agent, created_at)
    VALUES (?, ?, ?, ?, ?, ?)
  `).run(tokenHash, userId, exp.toISOString(), getClientIp(req), String(req.headers['user-agent'] || '').slice(0, 200), now.toISOString());
  const isSecure = process.env.NODE_ENV === 'production' && SITE_URL.startsWith('https://');
  const cookie = `${SESSION_COOKIE}=${rawToken}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${SESSION_TTL_HOURS * 3600}${isSecure ? '; Secure' : ''}`;
  return { rawToken, cookie };
}

function clearSessionCookie() {
  return `${SESSION_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`;
}

/* Isolated Super Admin Session (non-persistent cookie, short TTL + heartbeat) */
function createAdminSession(userId, req) {
  const rawToken = generateToken(32);
  const tokenHash = hashToken(rawToken);
  const now = new Date();
  const exp = new Date(now.getTime() + ADMIN_HEARTBEAT_TTL_SECONDS * 1000);
  db.prepare(`
    INSERT INTO sessions (token_hash, user_id, expires_at, ip, user_agent, created_at)
    VALUES (?, ?, ?, ?, ?, ?)
  `).run(tokenHash, userId, exp.toISOString(), getClientIp(req), `SUPER_ADMIN|${String(req.headers['user-agent'] || '').slice(0, 180)}`, now.toISOString());
  const isSecure = process.env.NODE_ENV === 'production' && SITE_URL.startsWith('https://');
  // Non-persistent session cookie (NO Max-Age / Expires) — cleared on browser close!
  const cookie = `${ADMIN_SESSION_COOKIE}=${rawToken}; Path=/; HttpOnly; SameSite=Strict${isSecure ? '; Secure' : ''}`;
  return { rawToken, cookie };
}

function clearAdminSessionCookie() {
  return `${ADMIN_SESSION_COOKIE}=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0`;
}

function getAdminSessionUser(req) {
  const cookies = parseCookies(req.headers.cookie || '');
  const raw = cookies[ADMIN_SESSION_COOKIE];
  if (!raw) return null;
  const tokenHash = hashToken(raw);
  const row = db.prepare(`
    SELECT u.id, u.owner_id, u.role, u.first_name, u.last_name, u.email, u.phone_code, u.phone,
           u.email_verified, u.phone_verified, u.two_factor_enabled, u.status,
           s.expires_at, s.created_at AS session_created_at
    FROM sessions s
    JOIN users u ON u.id = s.user_id
    WHERE s.token_hash = ?
  `).get(tokenHash);
  if (!row) return null;
  const nowMs = Date.now();
  const isExpired = new Date(row.expires_at).getTime() < nowMs;
  const exceededMaxLife = (nowMs - new Date(row.session_created_at).getTime()) > ADMIN_MAX_LIFETIME_HOURS * 3600_000;
  if (isExpired || exceededMaxLife) {
    db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(tokenHash);
    return null;
  }
  if (row.status !== 'ACTIVE' || row.role !== 'SUPER_ADMIN') return null;
  return { ...row, _tokenHash: tokenHash };
}

function requireSuperAdmin(req, res) {
  const admin = getAdminSessionUser(req);
  if (!admin) {
    sendJson(res, 401, { error: 'Super Admin session expired or unauthorized. Please sign in again.' }, { 'Set-Cookie': clearAdminSessionCookie() });
    return null;
  }
  return admin;
}

function getSessionUser(req) {
  const cookies = parseCookies(req.headers.cookie || '');
  const raw = cookies[SESSION_COOKIE] || (req.headers.authorization || '').replace(/^Bearer\s+/i, '');
  if (!raw) return null;
  const tokenHash = hashToken(raw);
  const row = db.prepare(`
    SELECT u.id, u.owner_id, u.role, u.first_name, u.last_name, u.email, u.phone_code, u.phone,
           u.email_verified, u.phone_verified, u.two_factor_enabled, u.village, u.city, u.state,
           u.country, u.pincode, u.status, s.expires_at
    FROM sessions s
    JOIN users u ON u.id = s.user_id
    WHERE s.token_hash = ?
  `).get(tokenHash);
  if (!row) return null;
  if (new Date(row.expires_at) < new Date()) {
    db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(tokenHash);
    return null;
  }
  if (row.status !== 'ACTIVE') return null;
  return { ...row, _tokenHash: tokenHash };
}

function sanitizeUser(u) {
  if (!u) return null;
  return {
    id: u.id,
    ownerId: u.owner_id,
    role: u.role,
    firstName: u.first_name,
    lastName: u.last_name,
    email: u.email,
    phoneCode: u.phone_code,
    phone: u.phone,
    emailVerified: !!u.email_verified,
    phoneVerified: !!u.phone_verified,
    twoFactorEnabled: !!u.two_factor_enabled,
    village: u.village || '',
    city: u.city || '',
    state: u.state || '',
    country: u.country || 'India',
    pincode: u.pincode || '',
    status: u.status,
  };
}

function requireAuth(req, res) {
  const user = getSessionUser(req);
  if (!user) {
    sendJson(res, 401, { error: 'Authentication required. Please sign in.' });
    return null;
  }
  return user;
}

function requireRole(req, res, allowedRoles) {
  const user = requireAuth(req, res);
  if (!user) return null;
  if (!allowedRoles.includes(user.role)) {
    sendJson(res, 403, { error: 'Forbidden: insufficient permissions.' });
    return null;
  }
  return user;
}

function verifyPropertyOwnership(user, propertyId) {
  const prop = db.prepare('SELECT * FROM properties WHERE id = ?').get(propertyId);
  if (!prop) return { ok: false, status: 404, error: 'Property not found.' };
  if (user.role === 'SUPER_ADMIN') return { ok: true, prop };
  const access = db.prepare('SELECT 1 FROM owner_property_access WHERE owner_user_id = ? AND property_id = ?').get(user.id, propertyId);
  if (prop.owner_user_id !== user.id || !access) {
    return { ok: false, status: 403, error: 'Unauthorized: you do not have access to this property.' };
  }
  return { ok: true, prop };
}

/* Idempotency helper */
function getIdempotentResponse(key, userId, endpoint) {
  if (!key) return null;
  const row = db.prepare('SELECT response_json FROM idempotency_keys WHERE key = ? AND endpoint = ?').get(key, endpoint);
  if (!row) return null;
  return JSON.parse(row.response_json);
}

function saveIdempotentResponse(key, userId, endpoint, responseObj) {
  if (!key) return;
  try {
    db.prepare(`
      INSERT OR REPLACE INTO idempotency_keys (key, user_id, endpoint, response_json, created_at)
      VALUES (?, ?, ?, ?, ?)
    `).run(key, userId || null, endpoint, JSON.stringify(responseObj), new Date().toISOString());
  } catch {}
}

/* --------------------------------------------------------------------------
   Property Data Hydrators
   -------------------------------------------------------------------------- */
function getEffectiveCommission(prop) {
  if (prop.commission_rate_override !== null && prop.commission_rate_override !== undefined) {
    return Number(prop.commission_rate_override);
  }
  return Number(getSetting('default_commission_rate', 15));
}

function isPromoActive(pricing) {
  if (!pricing || !pricing.promo_enabled) return false;
  if (pricing.promo_used_bookings >= pricing.promo_max_bookings) return false;
  if (pricing.promo_expires_at && new Date(pricing.promo_expires_at) < new Date()) return false;
  return true;
}

function hydratePropertyFull(propertyId, { includePrivate = false } = {}) {
  const prop = db.prepare('SELECT * FROM properties WHERE id = ?').get(propertyId);
  if (!prop) return null;
  const address = db.prepare('SELECT * FROM property_addresses WHERE property_id = ?').get(propertyId) || null;
  const rooms = db.prepare('SELECT * FROM property_rooms WHERE property_id = ? ORDER BY sort_order, created_at').all(propertyId)
    .map(r => ({ ...r, beds: JSON.parse(r.beds_json || '{}') }));
  const facilities = db.prepare('SELECT facility_key, category FROM property_facilities WHERE property_id = ?').all(propertyId);
  const services = db.prepare('SELECT * FROM property_services WHERE property_id = ?').get(propertyId) || { breakfast_served: 0, parking_type: 'none', parking_charge: 0 };
  const houseRules = db.prepare('SELECT * FROM property_house_rules WHERE property_id = ?').get(propertyId) || { smoking_allowed: 0, parties_allowed: 0, pets_allowed: 'no', check_in_time: '14:00', check_out_time: '11:00' };
  const photos = db.prepare('SELECT * FROM property_photos WHERE property_id = ? ORDER BY is_cover DESC, sort_order ASC, created_at ASC').all(propertyId);
  const pricing = db.prepare('SELECT * FROM property_pricing WHERE property_id = ?').get(propertyId) || null;
  const verificationRaw = db.prepare('SELECT * FROM owner_verifications WHERE property_id = ?').get(propertyId) || null;
  const bookingsCount = db.prepare('SELECT COUNT(*) AS c FROM bookings WHERE property_id = ?').get(propertyId).c;

  const commRate = getEffectiveCommission(prop);
  const basePrice = pricing ? Number(pricing.base_price) : 0;
  const commAmount = Math.round(basePrice * commRate) / 100;
  const ownerEarnings = Math.round((basePrice - commAmount) * 100) / 100;
  const promoActive = isPromoActive(pricing);
  const promoPrice = promoActive ? Math.round(basePrice * (1 - (pricing.promo_discount_pct || 20) / 100) * 100) / 100 : null;

  const verification = verificationRaw
    ? (includePrivate ? verificationRaw : {
        customer_care_phone: verificationRaw.customer_care_phone,
        public_business_email: verificationRaw.public_business_email || '',
        verified_status: verificationRaw.verified_status,
      })
    : null;

  const publicUrl = (prop.city_slug && prop.slug) ? `/${prop.city_slug}/${prop.slug}` : null;
  const coverPhoto = photos.find(p => p.is_cover) || photos[0] || null;

  return {
    ...prop,
    is_available: prop.is_available === 0 ? 0 : 1,
    availability_status: prop.is_available === 0 ? 'NOT_AVAILABLE' : 'AVAILABLE',
    commission_rate: commRate,
    public_url: publicUrl,
    cover_photo: coverPhoto ? coverPhoto.file_path : null,
    address,
    rooms,
    facilities,
    services,
    houseRules,
    photos,
    pricing: pricing ? {
      ...pricing,
      commission_rate: commRate,
      commission_amount: commAmount,
      owner_earnings: ownerEarnings,
      promo_active: promoActive,
      promo_price: promoPrice,
    } : null,
    verification,
    bookings_count: bookingsCount,
  };
}

function checkSlugAvailability(cityInput, slugInput, excludePropertyId = null) {
  const citySlug = slugify(cityInput);
  const cleanSlug = slugify(slugInput);
  if (!citySlug) return { available: false, reason: 'Please enter a valid city first.', citySlug, slug: cleanSlug };
  if (!cleanSlug || !isValidSlug(cleanSlug)) {
    return { available: false, reason: 'Use lowercase letters, numbers, and hyphens only (min 2 chars).', citySlug, slug: cleanSlug };
  }
  if (RESERVED_SLUGS.has(cleanSlug) || RESERVED_SLUGS.has(citySlug)) {
    return { available: false, reason: 'This URL is reserved. Please choose another.', citySlug, slug: cleanSlug };
  }
  const existing = excludePropertyId
    ? db.prepare('SELECT id FROM properties WHERE city_slug = ? AND slug = ? AND id != ?').get(citySlug, cleanSlug, excludePropertyId)
    : db.prepare('SELECT id FROM properties WHERE city_slug = ? AND slug = ?').get(citySlug, cleanSlug);
  if (existing) {
    return { available: false, reason: 'This URL is already taken. Please choose another.', citySlug, slug: cleanSlug };
  }
  const redirectClash = excludePropertyId
    ? db.prepare('SELECT property_id FROM url_redirects WHERE old_city_slug = ? AND old_slug = ? AND property_id != ?').get(citySlug, cleanSlug, excludePropertyId)
    : db.prepare('SELECT property_id FROM url_redirects WHERE old_city_slug = ? AND old_slug = ?').get(citySlug, cleanSlug);
  if (redirectClash) {
    return { available: false, reason: 'This URL is already taken. Please choose another.', citySlug, slug: cleanSlug };
  }
  return { available: true, citySlug, slug: cleanSlug, url: `${SITE_URL}/${citySlug}/${cleanSlug}`, path: `/${citySlug}/${cleanSlug}` };
}

function calculateComparablePrices(excludeId = null) {
  const rows = excludeId
    ? db.prepare(`
        SELECT pp.base_price
        FROM property_pricing pp
        JOIN properties p ON p.id = pp.property_id
        WHERE p.status = 'APPROVED' AND pp.base_price > 0 AND p.id != ?
        ORDER BY pp.base_price ASC
      `).all(excludeId)
    : db.prepare(`
        SELECT pp.base_price
        FROM property_pricing pp
        JOIN properties p ON p.id = pp.property_id
        WHERE p.status = 'APPROVED' AND pp.base_price > 0
        ORDER BY pp.base_price ASC
      `).all();
  if (rows.length < 3) return { available: false, count: rows.length };
  const vals = rows.map(r => Number(r.base_price));
  const min = vals[0];
  const max = vals[vals.length - 1];
  const mid = Math.floor(vals.length / 2);
  const median = vals.length % 2 === 0 ? (vals[mid - 1] + vals[mid]) / 2 : vals[mid];
  return { available: true, count: vals.length, min, median, max };
}

function datesBetween(checkInStr, checkOutStr) {
  const dates = [];
  const d = new Date(`${checkInStr}T00:00:00Z`);
  const end = new Date(`${checkOutStr}T00:00:00Z`);
  if (Number.isNaN(d.getTime()) || Number.isNaN(end.getTime()) || end <= d) return dates;
  while (d < end && dates.length < 90) {
    dates.push(d.toISOString().slice(0, 10));
    d.setUTCDate(d.getUTCDate() + 1);
  }
  return dates;
}

/* --------------------------------------------------------------------------
   API Route Handler
   -------------------------------------------------------------------------- */
async function handleApi(req, res, pathname, urlObj) {
  const method = req.method.toUpperCase();
  const ip = getClientIp(req);

  try {
    /* -------------------- PUBLIC SETTINGS -------------------- */
    if (method === 'GET' && pathname === '/api/public/settings') {
      return sendJson(res, 200, {
        defaultCommissionRate: Number(getSetting('default_commission_rate', 15)),
        defaultTaxRate: Number(getSetting('default_tax_rate', 12)),
        siteUrl: SITE_URL,
      });
    }

    /* -------------------- PUBLIC SLUG CHECK -------------------- */
    if (method === 'GET' && pathname === '/api/slug/check') {
      const city = urlObj.searchParams.get('city') || '';
      const slug = urlObj.searchParams.get('slug') || '';
      const excludeId = urlObj.searchParams.get('excludeId') || null;
      return sendJson(res, 200, checkSlugAvailability(city, slug, excludeId));
    }

    /* -------------------- AUTH: CHECK EMAIL -------------------- */
    if (method === 'POST' && pathname === '/api/auth/check-email') {
      if (!checkRateLimit(`check-email:${ip}`, 30, 60_000)) {
        return sendJson(res, 429, { error: 'Too many requests. Please wait a minute.' });
      }
      const { email } = await readJson(req);
      if (!isValidEmail(email)) return sendJson(res, 400, { error: 'Please enter a valid email address.' });
      const existing = db.prepare('SELECT id, role FROM users WHERE email = ?').get(email.trim().toLowerCase());
      return sendJson(res, 200, { exists: !!existing, role: existing ? existing.role : null });
    }

    /* -------------------- AUTH: REGISTER CUSTOMER -------------------- */
    if (method === 'POST' && pathname === '/api/auth/register-customer') {
      if (!checkRateLimit(`regcust:${ip}`, 15, 60_000)) {
        return sendJson(res, 429, { error: 'Too many registration attempts. Please wait a minute.' });
      }
      const body = await readJson(req);
      let firstName = String(body.firstName || '').trim();
      let lastName = String(body.lastName || '').trim();
      if (!firstName && body.fullName) {
        const parts = String(body.fullName).trim().split(/\s+/);
        firstName = parts.shift() || '';
        lastName = parts.join(' ') || '';
      }
      const email = String(body.email || '').trim().toLowerCase();
      const norm = normalizePhone(body.phone || '', body.phoneCode || '+91');
      const password = String(body.password || '');

      if (!firstName) return sendJson(res, 400, { error: 'Full name is required.' });
      if (!isValidEmail(email)) return sendJson(res, 400, { error: 'Please enter a valid email address.' });
      if (!norm.valid) return sendJson(res, 400, { error: 'Please enter a valid mobile number.' });
      if (password.length < 8) return sendJson(res, 400, { error: 'Password must be at least 8 characters long.' });

      if (db.prepare('SELECT id FROM users WHERE email = ?').get(email)) {
        return sendJson(res, 409, { error: 'An account with this email already exists. Please sign in.' });
      }
      if (db.prepare('SELECT id FROM users WHERE phone = ?').get(norm.e164)) {
        return sendJson(res, 409, { error: 'An account with this phone number already exists. Please sign in.' });
      }

      const now = new Date().toISOString();
      const userId = generateId('USR');
      withTransaction(() => {
        db.prepare(`
          INSERT INTO users (id, owner_id, role, first_name, last_name, email, phone_code, phone, password_hash, email_verified, phone_verified, two_factor_enabled, status, created_at, updated_at)
          VALUES (?, NULL, 'CUSTOMER', ?, ?, ?, ?, ?, ?, 1, 1, 0, 'ACTIVE', ?, ?)
        `).run(userId, firstName, lastName, email, norm.code, norm.e164, hashPassword(password), now, now);
        upsertCentralEmail({
          email,
          fullName: `${firstName} ${lastName}`.trim(),
          phone: norm.e164,
          userType: 'Customer',
          source: 'Customer Registration',
          marketingConsent: 0,
        });
        logAudit({ actorUserId: userId, actorRole: 'CUSTOMER', action: 'CUSTOMER_REGISTERED', entityType: 'user', entityId: userId, details: { email }, ip });
      });

      const user = db.prepare('SELECT * FROM users WHERE id = ?').get(userId);
      const { cookie } = createSession(userId, req);
      return sendJson(res, 201, { ok: true, user: sanitizeUser(user) }, { 'Set-Cookie': cookie });
    }

    /* -------------------- CUSTOMER: MY BOOKINGS & CANCELLATION -------------------- */
    if (method === 'GET' && pathname === '/api/customer/bookings') {
      const user = requireAuth(req, res);
      if (!user) return;
      const rows = db.prepare(`
        SELECT b.*, p.name AS hotel_name, p.city_slug, p.slug,
               pa.full_address, pa.city AS prop_city, pa.state AS prop_state, pa.pincode AS prop_pincode, pa.maps_url,
               ov.customer_care_phone, ov.public_business_email,
               r.space_name AS room_name
        FROM bookings b
        JOIN properties p ON p.id = b.property_id
        LEFT JOIN property_addresses pa ON pa.property_id = b.property_id
        LEFT JOIN owner_verifications ov ON ov.property_id = b.property_id
        LEFT JOIN property_rooms r ON r.id = b.room_id
        WHERE b.customer_user_id = ?
        ORDER BY b.created_at DESC
      `).all(user.id).map(b => {
        const cover = db.prepare('SELECT file_path FROM property_photos WHERE property_id = ? ORDER BY is_cover DESC, sort_order ASC LIMIT 1').get(b.property_id);
        const canCancel = ['PENDING', 'CONFIRMED'].includes(b.status) && b.check_in >= todayIST();
        const terms = canCancel ? computeCancellationTerms(b) : null;
        return {
          ...b,
          cover_photo: cover?.file_path || '/assets/hotel.jpg',
          hotel_address: [b.full_address, b.prop_city, b.prop_state].filter(Boolean).join(', ') + (b.prop_pincode ? ` – ${b.prop_pincode}` : ''),
          listing_url: (b.city_slug && b.slug) ? `/${b.city_slug}/${b.slug}` : '',
          created_at_ist: formatIST(b.created_at),
          booking_date_ist: formatDateIST(b.created_at),
          booking_time_ist: formatTimeIST(b.created_at),
          cancelled_at_ist: b.cancelled_at ? formatIST(b.cancelled_at) : '',
          can_cancel: canCancel,
          cancel_terms: terms,
          can_download_pdf: b.status !== 'CANCELLED',
        };
      });
      return sendJson(res, 200, { bookings: rows });
    }

    const custCancelPrevMatch = pathname.match(/^\/api\/customer\/bookings\/([^/]+)\/cancel-preview$/);
    if (method === 'GET' && custCancelPrevMatch) {
      const user = requireAuth(req, res);
      if (!user) return;
      const bid = decodeURIComponent(custCancelPrevMatch[1]);
      const bk = db.prepare('SELECT b.*, p.name AS hotel_name FROM bookings b JOIN properties p ON p.id = b.property_id WHERE b.id = ? AND b.customer_user_id = ?').get(bid, user.id);
      if (!bk) return sendJson(res, 404, { error: 'Booking not found in your account.' });
      if (!['PENDING', 'CONFIRMED'].includes(bk.status)) {
        return sendJson(res, 400, { error: `This booking cannot be cancelled (current status: ${bk.status}).` });
      }
      return sendJson(res, 200, { bookingId: bk.id, hotelName: bk.hotel_name, status: bk.status, ...computeCancellationTerms(bk) });
    }

    const custCancelMatch = pathname.match(/^\/api\/customer\/bookings\/([^/]+)\/cancel$/);
    if (method === 'POST' && custCancelMatch) {
      const user = requireAuth(req, res);
      if (!user) return;
      const bid = decodeURIComponent(custCancelMatch[1]);
      const body = await readJson(req);
      const reason = String(body.reason || '').trim().slice(0, 400);
      const now = new Date().toISOString();
      const nowIst = formatIST(now);

      const outcome = withTransaction(() => {
        const bk = db.prepare('SELECT b.*, p.name AS hotel_name, p.owner_user_id AS prop_owner_id FROM bookings b JOIN properties p ON p.id = b.property_id WHERE b.id = ? AND b.customer_user_id = ?').get(bid, user.id);
        if (!bk) throw Object.assign(new Error('Booking not found in your account.'), { status: 404 });
        if (bk.status === 'CANCELLED') throw Object.assign(new Error('This booking has already been cancelled.'), { status: 409 });
        if (!['PENDING', 'CONFIRMED'].includes(bk.status)) {
          throw Object.assign(new Error(`Bookings with status ${bk.status} cannot be cancelled.`), { status: 400 });
        }
        const terms = computeCancellationTerms(bk);
        const nextPayStatus = terms.isPaid && terms.refundAmount > 0 ? 'REFUNDED' : bk.payment_status;

        db.prepare(`
          UPDATE bookings
          SET status = 'CANCELLED', cancelled_at = ?, cancelled_by = 'CUSTOMER',
              cancellation_reason = ?, cancellation_charge = ?, refund_amount = ?,
              refund_status = ?, payment_status = ?, updated_at = ?
          WHERE id = ?
        `).run(now, reason, terms.cancellationCharge, terms.refundAmount, terms.refundStatus, nextPayStatus, now, bid);

        if (bk.promo_applied) {
          db.prepare('UPDATE property_pricing SET promo_used_bookings = MAX(0, promo_used_bookings - 1) WHERE property_id = ?').run(bk.property_id);
        }

        recordBookingStatusHistory({
          bookingId: bid,
          oldStatus: bk.status,
          newStatus: 'CANCELLED',
          actorUserId: user.id,
          actorRole: user.role,
          note: reason ? `Cancelled by customer: ${reason}` : 'Cancelled by customer',
        });

        // Notify Hotel Owner
        addNotification(
          bk.prop_owner_id,
          'Booking Cancelled by Customer',
          `A customer has cancelled a booking at your property (${bk.hotel_name}, Ref ${bid}). Please check your Cancelled Bookings section for details.`,
          { type: 'BOOKING_CANCELLED', propertyId: bk.property_id, bookingId: bid, linkTab: 'cancelled' },
        );
        // Notify Customer
        addNotification(
          user.id,
          'Booking Cancellation Confirmed',
          `Your booking (${bid} at ${bk.hotel_name}) has been successfully cancelled. You can view your cancellation and refund details in My Bookings.`,
          { type: 'BOOKING_CANCELLED', propertyId: bk.property_id, bookingId: bid },
        );
        // Notify Super Admin(s)
        const admins = db.prepare("SELECT id FROM users WHERE role = 'SUPER_ADMIN'").all();
        for (const a of admins) {
          addNotification(
            a.id,
            'Customer Booking Cancelled',
            `${bk.hotel_name} · Ref ${bid} cancelled by customer (${nowIst}). Refund: ₹${terms.refundAmount} (${terms.refundStatus}).`,
            { type: 'BOOKING_CANCELLED', propertyId: bk.property_id, bookingId: bid, linkTab: 'cancelled' },
          );
        }

        logAudit({
          actorUserId: user.id, actorRole: user.role, action: 'BOOKING_CANCELLED_BY_CUSTOMER',
          entityType: 'booking', entityId: bid,
          details: { propertyId: bk.property_id, reason, cancellationCharge: terms.cancellationCharge, refundAmount: terms.refundAmount, refundStatus: terms.refundStatus },
          ip,
        });

        return {
          bookingId: bid,
          hotelName: bk.hotel_name,
          status: 'CANCELLED',
          cancelledAtIst: nowIst,
          cancellationCharge: terms.cancellationCharge,
          refundAmount: terms.refundAmount,
          refundStatus: terms.refundStatus,
        };
      });

      return sendJson(res, 200, { ok: true, message: 'Your booking has been successfully cancelled.', cancellation: outcome });
    }

    /* -------------------- BOOKING CONFIRMATION PDF DOWNLOAD -------------------- */
    const pdfMatch = pathname.match(/^\/api\/bookings\/([^/]+)\/confirmation\.pdf$/);
    if (method === 'GET' && pdfMatch) {
      const user = getAdminSessionUser(req) || getSessionUser(req);
      if (!user) return sendJson(res, 401, { error: 'Authentication required. Please sign in.' });
      const bid = decodeURIComponent(pdfMatch[1]);
      const row = db.prepare(`
        SELECT b.*, p.name AS hotel_name, p.owner_user_id AS prop_owner_id, p.city_slug, p.slug,
               pa.full_address, pa.city AS prop_city, pa.state AS prop_state, pa.pincode AS prop_pincode,
               ov.customer_care_phone, ov.public_business_email,
               r.space_name AS room_name
        FROM bookings b
        JOIN properties p ON p.id = b.property_id
        LEFT JOIN property_addresses pa ON pa.property_id = b.property_id
        LEFT JOIN owner_verifications ov ON ov.property_id = b.property_id
        LEFT JOIN property_rooms r ON r.id = b.room_id
        WHERE b.id = ?
      `).get(bid);
      if (!row) return sendJson(res, 404, { error: 'Booking not found.' });

      const isCustomer = row.customer_user_id && row.customer_user_id === user.id;
      const isOwner = row.prop_owner_id === user.id;
      const isAdmin = user.role === 'SUPER_ADMIN';
      if (!isCustomer && !isOwner && !isAdmin) {
        return sendJson(res, 403, { error: 'Forbidden: you are not authorized to download this booking confirmation.' });
      }

      const addrParts = [row.full_address];
      if (row.prop_city && !String(row.full_address || '').toLowerCase().includes(String(row.prop_city).toLowerCase())) addrParts.push(row.prop_city);
      if (row.prop_state && !String(row.full_address || '').toLowerCase().includes(String(row.prop_state).toLowerCase())) addrParts.push(row.prop_state);
      const hotelAddr = addrParts.filter(Boolean).join(', ') + (row.prop_pincode ? ` - ${row.prop_pincode}` : '');
      const listingUrl = (row.city_slug && row.slug) ? `${SITE_URL}/${row.city_slug}/${row.slug}` : SITE_URL;
      const pdfBuffer = generateBookingConfirmationPdf({
        bookingId: row.id,
        status: row.status,
        hotelName: row.hotel_name,
        hotelAddress: hotelAddr,
        customerCarePhone: row.customer_care_phone || 'Not provided',
        publicBusinessEmail: row.public_business_email || 'Not provided',
        listingUrl,
        guestName: `${row.guest_first_name} ${row.guest_last_name}`.trim(),
        phone: row.guest_phone,
        email: row.guest_email || 'Not provided',
        roomName: row.room_name || 'Standard Room',
        bookingDateIst: formatDateIST(row.created_at),
        bookingTimeIst: formatTimeIST(row.created_at),
        checkIn: row.check_in,
        checkOut: row.check_out,
        totalDays: row.total_days || (row.nights + 1),
        nights: row.nights,
        adults: row.adults,
        children: row.children,
        roomsCount: row.rooms_count,
        specialRequests: row.special_requests || 'Not provided',
        totalAmount: row.total_amount,
        paymentStatus: row.payment_status,
        cancelledAtIst: row.cancelled_at ? formatIST(row.cancelled_at) : '',
        cancellationReason: row.cancellation_reason || '',
        cancellationCharge: row.cancellation_charge || 0,
        refundAmount: row.refund_amount || 0,
      });

      const filePrefix = row.status === 'CANCELLED' ? 'KAYSTA-Cancellation-Summary' : 'KAYSTA-Booking-Confirmation';
      res.writeHead(200, {
        'Content-Type': 'application/pdf',
        'Content-Disposition': `attachment; filename="${filePrefix}-${row.id}.pdf"`,
        'Content-Length': pdfBuffer.length,
        'Cache-Control': 'no-store',
      });
      res.end(pdfBuffer);
      return;
    }

    /* -------------------- AUTH: REGISTER HOTEL OWNER -------------------- */
    if (method === 'POST' && pathname === '/api/auth/register-owner') {
      if (!checkRateLimit(`register:${ip}`, 10, 60_000)) {
        return sendJson(res, 429, { error: 'Too many registration attempts. Wait a minute.' });
      }
      const body = await readJson(req);
      const idemKey = String(req.headers['x-idempotency-key'] || body.idempotencyKey || '').trim();
      const cached = getIdempotentResponse(idemKey, null, 'register-owner');
      if (cached) return sendJson(res, 200, cached);

      const email = String(body.email || '').trim().toLowerCase();
      const firstName = String(body.firstName || '').trim();
      const lastName = String(body.lastName || '').trim();
      const norm = normalizePhone(body.phone, body.phoneCode || '+91');
      const village = String(body.village || '').trim().slice(0, 120);
      const city = String(body.city || '').trim().slice(0, 120);
      const stateName = String(body.state || '').trim().slice(0, 120);
      const country = String(body.country || 'India').trim().slice(0, 80) || 'India';
      const pincode = String(body.pincode || '').trim().slice(0, 12);
      const password = String(body.password || '');
      const confirmPassword = String(body.confirmPassword || '');

      if (!isValidEmail(email)) return sendJson(res, 400, { error: 'Please enter a valid email address.' });
      if (!firstName || !lastName) return sendJson(res, 400, { error: 'First and last name are required.' });
      if (!norm.valid) return sendJson(res, 400, { error: 'Please enter a valid phone number.' });
      if (pincode && country.toLowerCase() === 'india' && !isValidPinCode(pincode)) {
        return sendJson(res, 400, { error: 'Please enter a valid 6-digit Indian PIN code.' });
      }
      if (password !== confirmPassword) return sendJson(res, 400, { error: 'Passwords do not match.' });
      const pwCheck = validatePassword(password);
      if (!pwCheck.valid) return sendJson(res, 400, { error: pwCheck.errors.join('. ') });

      const emailDup = db.prepare('SELECT id FROM users WHERE email = ?').get(email);
      if (emailDup) return sendJson(res, 409, { error: 'An account with this email already exists. Please sign in.' });
      const phoneDup = db.prepare('SELECT id FROM users WHERE phone = ?').get(norm.e164);
      if (phoneDup) return sendJson(res, 409, { error: 'An account with this phone number already exists. Please sign in.' });

      const now = new Date().toISOString();
      const userId = generateId('USR');
      const ownerId = generateId('OWN');

      withTransaction(() => {
        db.prepare(`
          INSERT INTO users (id, owner_id, role, first_name, last_name, email, phone_code, phone, password_hash, email_verified, phone_verified, two_factor_enabled, village, city, state, country, pincode, status, created_at, updated_at)
          VALUES (?, ?, 'HOTEL_OWNER', ?, ?, ?, ?, ?, ?, 1, 1, 0, ?, ?, ?, ?, ?, 'ACTIVE', ?, ?)
        `).run(userId, ownerId, firstName, lastName, email, norm.code, norm.e164, hashPassword(password), village, city, stateName, country, pincode, now, now);
        addNotification(userId, 'Welcome to KAYSTA Partner!', 'Your partner account is ready. Click "New Property" to list your first property.', { type: 'ACCOUNT_CREATED' });
        // Instant notification to EVERY Super Admin
        const admins = db.prepare("SELECT id FROM users WHERE role = 'SUPER_ADMIN'").all();
        for (const a of admins) {
          addNotification(
            a.id,
            'New Hotel Owner Registered',
            `A new Hotel Owner has registered on KAYSTA.com. (${firstName} ${lastName}, Owner ID: ${ownerId}, ${email})`,
            { type: 'NEW_OWNER', linkTab: 'owners' },
          );
        }
        upsertCentralEmail({
          email,
          fullName: `${firstName} ${lastName}`.trim(),
          phone: norm.e164,
          userType: 'Hotel Owner',
          source: 'Hotel Owner Registration',
          marketingConsent: 0,
        });
        logAudit({ actorUserId: userId, actorRole: 'HOTEL_OWNER', action: 'OWNER_REGISTERED', entityType: 'user', entityId: userId, details: { ownerId, email, city, state: stateName }, ip });
      });

      const user = db.prepare('SELECT * FROM users WHERE id = ?').get(userId);
      const { cookie } = createSession(userId, req);
      const resp = { ok: true, user: sanitizeUser(user) };
      saveIdempotentResponse(idemKey, userId, 'register-owner', resp);
      return sendJson(res, 201, resp, { 'Set-Cookie': cookie });
    }

    /* -------------------- AUTH: LOGIN (Email OR Phone + Password) -------------------- */
    if (method === 'POST' && pathname === '/api/auth/login') {
      if (!checkRateLimit(`login:${ip}`, 15, 60_000)) {
        return sendJson(res, 429, { error: 'Too many login attempts. Please wait a minute.' });
      }
      const body = await readJson(req);
      const identifier = String(body.identifier || body.email || '').trim();
      const password = String(body.password || '');
      const requiredRole = body.portal === 'super-admin' ? 'SUPER_ADMIN' : null;
      if (!identifier || !password) return sendJson(res, 400, { error: 'Login ID and password are required.' });

      let user = null;
      if (identifier.includes('@')) {
        user = db.prepare('SELECT * FROM users WHERE email = ?').get(identifier.toLowerCase());
      } else {
        const digits = identifier.replace(/\D/g, '');
        user = db.prepare('SELECT * FROM users WHERE phone = ? OR phone LIKE ?').get(identifier, `%${digits.slice(-10)}`);
      }
      if (!user || !verifyPassword(password, user.password_hash)) {
        logAudit({ action: 'LOGIN_FAILED', entityType: 'auth', details: { identifier }, ip });
        return sendJson(res, 401, { error: 'Invalid login credentials.' });
      }
      if (user.status !== 'ACTIVE') {
        return sendJson(res, 403, { error: 'Your account has been suspended. Please contact KAYSTA support.' });
      }
      if (requiredRole && user.role !== requiredRole) {
        return sendJson(res, 403, { error: 'Super Admin access required for this portal.' });
      }

      const { cookie } = body.portal === 'super-admin'
        ? createAdminSession(user.id, req)
        : createSession(user.id, req);
      logAudit({ actorUserId: user.id, actorRole: user.role, action: 'LOGIN_SUCCESS', entityType: 'user', entityId: user.id, ip });
      return sendJson(res, 200, { ok: true, user: sanitizeUser(user) }, { 'Set-Cookie': cookie });
    }

    /* -------------------- AUTH: RESET PASSWORD (Email + Registered Phone) -------------------- */
    if (method === 'POST' && pathname === '/api/auth/reset-password') {
      if (!checkRateLimit(`reset:${ip}`, 10, 60_000)) return sendJson(res, 429, { error: 'Too many requests.' });
      const { email, phone, newPassword, confirmPassword } = await readJson(req);
      if (newPassword !== confirmPassword) return sendJson(res, 400, { error: 'Passwords do not match.' });
      const pw = validatePassword(newPassword);
      if (!pw.valid) return sendJson(res, 400, { error: pw.errors.join('. ') });

      const cleanEmail = String(email || '').trim().toLowerCase();
      const digits = String(phone || '').replace(/\D/g, '').slice(-10);
      if (!isValidEmail(cleanEmail) || digits.length < 7) {
        return sendJson(res, 400, { error: 'Enter your registered email address and phone number.' });
      }
      const user = db.prepare('SELECT id, role, phone FROM users WHERE email = ?').get(cleanEmail);
      if (!user || !user.phone.replace(/\D/g, '').endsWith(digits)) {
        return sendJson(res, 400, { error: 'Email and phone number do not match an existing account.' });
      }

      withTransaction(() => {
        db.prepare('UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ?').run(hashPassword(newPassword), new Date().toISOString(), user.id);
        db.prepare('DELETE FROM sessions WHERE user_id = ?').run(user.id);
        logAudit({ actorUserId: user.id, actorRole: user.role, action: 'PASSWORD_RESET', entityType: 'user', entityId: user.id, ip });
      });
      return sendJson(res, 200, { ok: true, message: 'Password updated successfully. Please sign in.' });
    }

    if (method === 'POST' && pathname === '/api/auth/logout') {
      const user = getSessionUser(req);
      if (user) db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(user._tokenHash);
      return sendJson(res, 200, { ok: true }, { 'Set-Cookie': clearSessionCookie() });
    }

    if (method === 'GET' && pathname === '/api/auth/me') {
      const user = getSessionUser(req);
      if (!user) return sendJson(res, 200, { authenticated: false, user: null });
      return sendJson(res, 200, { authenticated: true, user: sanitizeUser(user) });
    }

    /* -------------------- OWNER: DASHBOARD & PROPERTIES -------------------- */
    if (method === 'GET' && pathname === '/api/owner/dashboard') {
      const user = requireRole(req, res, ['HOTEL_OWNER', 'SUPER_ADMIN']);
      if (!user) return;
      const props = db.prepare('SELECT id FROM properties WHERE owner_user_id = ? ORDER BY created_at DESC').all(user.id)
        .map(r => hydratePropertyFull(r.id, { includePrivate: true }));
      const notifs = db.prepare('SELECT * FROM notifications WHERE user_id = ? ORDER BY created_at DESC LIMIT 30').all(user.id)
        .map(n => ({ ...n, created_at_ist: formatIST(n.created_at) }));
      const totals = db.prepare(`
        SELECT
          COUNT(*) AS totalBookings,
          SUM(CASE WHEN b.status = 'CONFIRMED' THEN 1 ELSE 0 END) AS confirmedBookings,
          SUM(CASE WHEN b.status = 'CANCELLED' THEN 1 ELSE 0 END) AS cancelledBookings,
          SUM(CASE WHEN b.status = 'COMPLETED' THEN 1 ELSE 0 END) AS completedBookings,
          SUM(CASE WHEN b.refund_status = 'PENDING' THEN 1 ELSE 0 END) AS pendingRefunds,
          SUM(CASE WHEN b.refund_status = 'COMPLETED' THEN 1 ELSE 0 END) AS completedRefunds,
          COALESCE(SUM(CASE WHEN b.status NOT IN ('CANCELLED','NO_SHOW') THEN b.owner_earnings ELSE 0 END), 0) AS totalEarnings
        FROM bookings b JOIN properties p ON p.id = b.property_id
        WHERE p.owner_user_id = ?
      `).get(user.id);
      const unreadNotifications = db.prepare('SELECT COUNT(*) AS c FROM notifications WHERE user_id = ? AND is_read = 0').get(user.id).c;
      return sendJson(res, 200, {
        user: sanitizeUser(user),
        properties: props,
        notifications: notifs,
        stats: {
          totalProperties: props.length,
          approvedProperties: props.filter(p => p.status === 'APPROVED').length,
          pendingProperties: props.filter(p => p.status === 'PENDING_APPROVAL').length,
          draftProperties: props.filter(p => p.status === 'DRAFT').length,
          totalBookings: totals.totalBookings || 0,
          confirmedBookings: totals.confirmedBookings || 0,
          cancelledBookings: totals.cancelledBookings || 0,
          completedBookings: totals.completedBookings || 0,
          pendingRefunds: totals.pendingRefunds || 0,
          completedRefunds: totals.completedRefunds || 0,
          totalEarnings: totals.totalEarnings || 0,
          unreadNotifications,
        },
        defaultCommissionRate: Number(getSetting('default_commission_rate', 15)),
        defaultTaxRate: Number(getSetting('default_tax_rate', 12)),
      });
    }

    if (method === 'GET' && pathname === '/api/owner/notifications') {
      const user = requireRole(req, res, ['HOTEL_OWNER', 'SUPER_ADMIN']);
      if (!user) return;
      const filter = (urlObj.searchParams.get('filter') || 'all').toLowerCase();
      let rows = db.prepare('SELECT * FROM notifications WHERE user_id = ? ORDER BY created_at DESC LIMIT 200').all(user.id)
        .map(n => ({ ...n, created_at_ist: formatIST(n.created_at) }));
      const totalCount = rows.length;
      const unreadCount = rows.filter(n => !n.is_read).length;
      if (filter === 'read') rows = rows.filter(n => !!n.is_read);
      if (filter === 'unread') rows = rows.filter(n => !n.is_read);
      return sendJson(res, 200, { notifications: rows, unreadCount, totalCount });
    }

    const ownerNtfReadMatch = pathname.match(/^\/api\/owner\/notifications\/([^/]+)\/read$/);
    if (method === 'POST' && ownerNtfReadMatch) {
      const user = requireRole(req, res, ['HOTEL_OWNER', 'SUPER_ADMIN']);
      if (!user) return;
      const nid = decodeURIComponent(ownerNtfReadMatch[1]);
      db.prepare('UPDATE notifications SET is_read = 1 WHERE id = ? AND user_id = ?').run(nid, user.id);
      return sendJson(res, 200, { ok: true });
    }

    if (method === 'GET' && pathname === '/api/owner/comparable-prices') {
      const user = requireRole(req, res, ['HOTEL_OWNER', 'SUPER_ADMIN']);
      if (!user) return;
      const excludeId = urlObj.searchParams.get('excludeId') || null;
      return sendJson(res, 200, calculateComparablePrices(excludeId));
    }

    if (method === 'POST' && pathname === '/api/owner/notifications/read') {
      const user = requireRole(req, res, ['HOTEL_OWNER', 'SUPER_ADMIN']);
      if (!user) return;
      db.prepare('UPDATE notifications SET is_read = 1 WHERE user_id = ?').run(user.id);
      return sendJson(res, 200, { ok: true });
    }

    if (method === 'GET' && pathname === '/api/owner/properties') {
      const user = requireRole(req, res, ['HOTEL_OWNER', 'SUPER_ADMIN']);
      if (!user) return;
      const props = db.prepare('SELECT id FROM properties WHERE owner_user_id = ? ORDER BY created_at DESC').all(user.id)
        .map(r => hydratePropertyFull(r.id, { includePrivate: true }));
      return sendJson(res, 200, { properties: props });
    }

    if (method === 'POST' && pathname === '/api/owner/properties') {
      const user = requireRole(req, res, ['HOTEL_OWNER', 'SUPER_ADMIN']);
      if (!user) return;
      const body = await readJson(req);
      const idemKey = String(req.headers['x-idempotency-key'] || body.idempotencyKey || '').trim();
      const cached = getIdempotentResponse(idemKey, user.id, 'create-property');
      if (cached) return sendJson(res, 200, cached);

      const validTypes = ['apartment', 'homes', 'hotel', 'alternative'];
      const propertyType = String(body.propertyType || '').toLowerCase();
      if (!validTypes.includes(propertyType)) {
        return sendJson(res, 400, { error: 'Please select a valid property type.' });
      }

      const now = new Date().toISOString();
      const propertyId = generateId('PROP');
      const defTax = Number(getSetting('default_tax_rate', 12));

      withTransaction(() => {
        db.prepare(`
          INSERT INTO properties (id, owner_user_id, property_type, name, description, status, current_step, created_at, updated_at)
          VALUES (?, ?, ?, '', '', 'DRAFT', 1, ?, ?)
        `).run(propertyId, user.id, propertyType, now, now);

        db.prepare(`
          INSERT INTO owner_property_access (owner_user_id, property_id, access_level, granted_at)
          VALUES (?, ?, 'OWNER', ?)
        `).run(user.id, propertyId, now);

        db.prepare(`INSERT INTO property_addresses (property_id, country, updated_at) VALUES (?, 'India', ?)`).run(propertyId, now);
        db.prepare(`INSERT INTO property_services (property_id, updated_at) VALUES (?, ?)`).run(propertyId, now);
        db.prepare(`INSERT INTO property_house_rules (property_id, updated_at) VALUES (?, ?)`).run(propertyId, now);
        db.prepare(`INSERT INTO property_pricing (property_id, currency, base_price, tax_rate, updated_at) VALUES (?, 'INR', 0, ?, ?)`).run(propertyId, defTax, now);

        // Seed default sleeping spaces
        const defaultSpaces = propertyType === 'hotel'
          ? [{ name: 'Deluxe Room', type: 'hotel_category', qty: 1, guests: 2, beds: { double: 1 } }]
          : [
              { name: 'Bedroom 1', type: 'bedroom', qty: 1, guests: 2, beds: {} },
              { name: 'Living Room', type: 'living_room', qty: 1, guests: 0, beds: {} },
              { name: 'Other Spaces', type: 'other', qty: 1, guests: 0, beds: {} },
            ];
        defaultSpaces.forEach((sp, i) => {
          db.prepare(`
            INSERT INTO property_rooms (id, property_id, space_name, space_type, category_name, quantity, max_guests, beds_json, sort_order, created_at, updated_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          `).run(generateId('RM'), propertyId, sp.name, sp.type, sp.type === 'hotel_category' ? sp.name : '', sp.qty, sp.guests, JSON.stringify(sp.beds), i, now, now);
        });

        logAudit({ actorUserId: user.id, actorRole: user.role, action: 'PROPERTY_CREATED', entityType: 'property', entityId: propertyId, details: { propertyType }, ip });
      });

      const resp = { ok: true, property: hydratePropertyFull(propertyId, { includePrivate: true }) };
      saveIdempotentResponse(idemKey, user.id, 'create-property', resp);
      return sendJson(res, 201, resp);
    }

    /* -------------------- OWNER: PROPERTY-SCOPED ROUTES -------------------- */
    const ownerPropMatch = pathname.match(/^\/api\/owner\/properties\/([^/]+)(?:\/(.*))?$/);
    if (ownerPropMatch) {
      const user = requireRole(req, res, ['HOTEL_OWNER', 'SUPER_ADMIN']);
      if (!user) return;
      const propertyId = decodeURIComponent(ownerPropMatch[1]);
      const sub = ownerPropMatch[2] || '';
      const auth = verifyPropertyOwnership(user, propertyId);
      if (!auth.ok) return sendJson(res, auth.status, { error: auth.error });
      const prop = auth.prop;
      const now = new Date().toISOString();

      // GET full property
      if (method === 'GET' && sub === '') {
        return sendJson(res, 200, { property: hydratePropertyFull(propertyId, { includePrivate: true }) });
      }

      // Update type
      if (method === 'PUT' && sub === 'type') {
        const { propertyType } = await readJson(req);
        if (!['apartment', 'homes', 'hotel', 'alternative'].includes(propertyType)) {
          return sendJson(res, 400, { error: 'Invalid property type.' });
        }
        db.prepare('UPDATE properties SET property_type = ?, updated_at = ? WHERE id = ?').run(propertyType, now, propertyId);
        return sendJson(res, 200, { ok: true, property: hydratePropertyFull(propertyId, { includePrivate: true }) });
      }

      // Update address & Google Maps URL
      if (method === 'PUT' && sub === 'address') {
        const b = await readJson(req);
        const fullAddress = String(b.fullAddress || '').trim();
        const unitFloor = String(b.unitFloor || '').trim();
        const country = String(b.country || 'India').trim();
        const stateName = String(b.state || '').trim();
        const city = String(b.city || '').trim();
        const pincode = String(b.pincode || '').trim();
        const mapsUrl = String(b.mapsUrl || '').trim();

        if (!fullAddress || !stateName || !city) return sendJson(res, 400, { error: 'Full address, state, and city are required.' });
        if (!isValidPinCode(pincode)) return sendJson(res, 400, { error: 'Please enter a valid 6-digit Indian PIN code.' });
        if (mapsUrl && !isValidMapsUrl(mapsUrl)) return sendJson(res, 400, { error: 'Please enter a valid Google Maps URL.' });

        withTransaction(() => {
          db.prepare(`
            INSERT INTO property_addresses (property_id, full_address, unit_floor, country, state, city, pincode, maps_url, updated_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(property_id) DO UPDATE SET
              full_address = excluded.full_address, unit_floor = excluded.unit_floor,
              country = excluded.country, state = excluded.state, city = excluded.city,
              pincode = excluded.pincode, maps_url = excluded.maps_url, updated_at = excluded.updated_at
          `).run(propertyId, fullAddress, unitFloor, country, stateName, city, pincode, mapsUrl, now);

          const nextStep = Math.max(prop.current_step, 2);
          db.prepare('UPDATE properties SET current_step = ?, updated_at = ? WHERE id = ?').run(nextStep, now, propertyId);
        });
        return sendJson(res, 200, { ok: true, property: hydratePropertyFull(propertyId, { includePrivate: true }) });
      }

      // Update rooms & bed configurations
      if (method === 'PUT' && sub === 'rooms') {
        const b = await readJson(req);
        const rooms = Array.isArray(b.rooms) ? b.rooms : [];
        if (!rooms.length) return sendJson(res, 400, { error: 'Configure at least one bedroom or room category.' });

        withTransaction(() => {
          const existingIds = new Set(db.prepare('SELECT id FROM property_rooms WHERE property_id = ?').all(propertyId).map(r => r.id));
          const keepIds = new Set();

          rooms.forEach((rm, idx) => {
            const bedsClean = {};
            for (const [k, v] of Object.entries(rm.beds || {})) {
              const n = Math.max(0, Math.min(20, Math.floor(Number(v) || 0)));
              if (n > 0) bedsClean[k] = n;
            }
            const spaceType = ['bedroom', 'living_room', 'other', 'hotel_category'].includes(rm.space_type) ? rm.space_type : 'bedroom';
            const qty = Math.max(1, Math.min(200, Math.floor(Number(rm.quantity) || 1)));
            const maxGuests = Math.max(0, Math.min(30, Math.floor(Number(rm.max_guests) || 2)));
            const price = rm.base_price !== undefined && rm.base_price !== null && rm.base_price !== '' ? Math.max(0, Number(rm.base_price)) : null;

            if (rm.id && existingIds.has(rm.id)) {
              keepIds.add(rm.id);
              db.prepare(`
                UPDATE property_rooms
                SET space_name = ?, space_type = ?, category_name = ?, quantity = ?, max_guests = ?, base_price = ?, beds_json = ?, sort_order = ?, updated_at = ?
                WHERE id = ? AND property_id = ?
              `).run(String(rm.space_name || 'Room'), spaceType, String(rm.category_name || ''), qty, maxGuests, price, JSON.stringify(bedsClean), idx, now, rm.id, propertyId);
            } else {
              const newId = generateId('RM');
              keepIds.add(newId);
              db.prepare(`
                INSERT INTO property_rooms (id, property_id, space_name, space_type, category_name, quantity, max_guests, base_price, beds_json, sort_order, created_at, updated_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
              `).run(newId, propertyId, String(rm.space_name || 'Room'), spaceType, String(rm.category_name || ''), qty, maxGuests, price, JSON.stringify(bedsClean), idx, now, now);
            }
          });

          for (const exId of existingIds) {
            if (!keepIds.has(exId)) {
              db.prepare('DELETE FROM property_rooms WHERE id = ? AND property_id = ?').run(exId, propertyId);
            }
          }
          db.prepare('UPDATE properties SET current_step = MAX(current_step, 2), updated_at = ? WHERE id = ?').run(now, propertyId);
        });
        return sendJson(res, 200, { ok: true, property: hydratePropertyFull(propertyId, { includePrivate: true }) });
      }

      // Update facilities
      if (method === 'PUT' && sub === 'facilities') {
        const b = await readJson(req);
        const list = Array.isArray(b.facilities) ? b.facilities : [];
        withTransaction(() => {
          db.prepare('DELETE FROM property_facilities WHERE property_id = ?').run(propertyId);
          const stmt = db.prepare('INSERT OR IGNORE INTO property_facilities (property_id, facility_key, category) VALUES (?, ?, ?)');
          for (const item of list) {
            if (typeof item === 'string') stmt.run(propertyId, item, 'general');
            else if (item && item.key) stmt.run(propertyId, String(item.key), String(item.category || 'general'));
          }
          db.prepare('UPDATE properties SET updated_at = ? WHERE id = ?').run(now, propertyId);
        });
        return sendJson(res, 200, { ok: true, property: hydratePropertyFull(propertyId, { includePrivate: true }) });
      }

      // Update services (breakfast & parking)
      if (method === 'PUT' && sub === 'services') {
        const b = await readJson(req);
        const breakfast = b.breakfastServed ? 1 : 0;
        const parkingType = ['free', 'paid', 'none'].includes(b.parkingType) ? b.parkingType : 'none';
        const parkingCharge = parkingType === 'paid' ? Math.max(0, Number(b.parkingCharge) || 0) : 0;
        db.prepare(`
          INSERT INTO property_services (property_id, breakfast_served, parking_type, parking_charge, updated_at)
          VALUES (?, ?, ?, ?, ?)
          ON CONFLICT(property_id) DO UPDATE SET
            breakfast_served = excluded.breakfast_served, parking_type = excluded.parking_type,
            parking_charge = excluded.parking_charge, updated_at = excluded.updated_at
        `).run(propertyId, breakfast, parkingType, parkingCharge, now);
        db.prepare('UPDATE properties SET updated_at = ? WHERE id = ?').run(now, propertyId);
        return sendJson(res, 200, { ok: true, property: hydratePropertyFull(propertyId, { includePrivate: true }) });
      }

      // Update house rules
      if (method === 'PUT' && sub === 'house-rules') {
        const b = await readJson(req);
        const smoking = b.smokingAllowed ? 1 : 0;
        const parties = b.partiesAllowed ? 1 : 0;
        const pets = ['yes', 'request', 'no'].includes(b.petsAllowed) ? b.petsAllowed : 'no';
        const checkIn = String(b.checkInTime || '14:00').slice(0, 5);
        const checkOut = String(b.checkOutTime || '11:00').slice(0, 5);
        db.prepare(`
          INSERT INTO property_house_rules (property_id, smoking_allowed, parties_allowed, pets_allowed, check_in_time, check_out_time, updated_at)
          VALUES (?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(property_id) DO UPDATE SET
            smoking_allowed = excluded.smoking_allowed, parties_allowed = excluded.parties_allowed,
            pets_allowed = excluded.pets_allowed, check_in_time = excluded.check_in_time,
            check_out_time = excluded.check_out_time, updated_at = excluded.updated_at
        `).run(propertyId, smoking, parties, pets, checkIn, checkOut, now);
        db.prepare('UPDATE properties SET updated_at = ? WHERE id = ?').run(now, propertyId);
        return sendJson(res, 200, { ok: true, property: hydratePropertyFull(propertyId, { includePrivate: true }) });
      }

      // Update Property Name, Description & Custom URL (with old URL redirect preservation!)
      if (method === 'PUT' && sub === 'details') {
        const b = await readJson(req);
        const name = String(b.name || '').trim();
        const description = String(b.description || '').trim();
        if (name.length < 3) return sendJson(res, 400, { error: 'Property name must be at least 3 characters.' });

        const addr = db.prepare('SELECT city FROM property_addresses WHERE property_id = ?').get(propertyId);
        const cityName = addr && addr.city ? addr.city : String(b.city || 'india');
        const desiredSlug = slugify(b.customSlug || name);
        const check = checkSlugAvailability(cityName, desiredSlug, propertyId);
        if (!check.available) {
          return sendJson(res, 409, { error: check.reason });
        }

        withTransaction(() => {
          // Preserve old URL as 301 redirect if it changed
          if (prop.city_slug && prop.slug && (prop.city_slug !== check.citySlug || prop.slug !== check.slug)) {
            db.prepare(`
              INSERT OR REPLACE INTO url_redirects (id, old_city_slug, old_slug, property_id, new_city_slug, new_slug, created_at)
              VALUES (?, ?, ?, ?, ?, ?, ?)
            `).run(generateId('RDR'), prop.city_slug, prop.slug, propertyId, check.citySlug, check.slug, now);
          }
          db.prepare(`
            UPDATE properties
            SET name = ?, description = ?, city_slug = ?, slug = ?, custom_url_enabled = ?, current_step = MAX(current_step, 3), updated_at = ?
            WHERE id = ?
          `).run(name, description, check.citySlug, check.slug, b.customSlug ? 1 : 0, now, propertyId);
          logAudit({ actorUserId: user.id, actorRole: user.role, action: 'PROPERTY_DETAILS_UPDATED', entityType: 'property', entityId: propertyId, details: { name, url: `/${check.citySlug}/${check.slug}` }, ip });
        });
        return sendJson(res, 200, { ok: true, property: hydratePropertyFull(propertyId, { includePrivate: true }) });
      }

      // Upload Photo (validated dataURL / base64 JSON)
      if (method === 'POST' && sub === 'photos') {
        const b = await readJson(req);
        const dataUrl = String(b.dataUrl || '');
        const originalName = String(b.name || 'photo.jpg').slice(0, 120);
        const match = dataUrl.match(/^data:(image\/(jpeg|jpg|png|webp));base64,(.+)$/i);
        if (!match) return sendJson(res, 400, { error: 'Only JPG, PNG, and WEBP image uploads are allowed.' });
        const mimeType = match[1].toLowerCase() === 'image/jpg' ? 'image/jpeg' : match[1].toLowerCase();
        const ext = mimeType === 'image/png' ? '.png' : mimeType === 'image/webp' ? '.webp' : '.jpg';
        const buf = Buffer.from(match[3], 'base64');
        if (buf.length > MAX_UPLOAD_BYTES) return sendJson(res, 400, { error: `Image exceeds ${MAX_UPLOAD_BYTES / (1024 * 1024)} MB limit.` });
        if (buf.length < 100) return sendJson(res, 400, { error: 'Uploaded image file is empty or corrupt.' });

        const propDir = path.join(UPLOADS_DIR, propertyId);
        fs.mkdirSync(propDir, { recursive: true });
        const photoId = generateId('PHO');
        const filename = `${photoId}${ext}`;
        const absPath = path.join(propDir, filename);
        fs.writeFileSync(absPath, buf);

        const count = db.prepare('SELECT COUNT(*) AS c FROM property_photos WHERE property_id = ?').get(propertyId).c;
        const relUrl = `/uploads/${propertyId}/${filename}`;

        db.prepare(`
          INSERT INTO property_photos (id, property_id, file_path, original_name, mime_type, size_bytes, is_cover, sort_order, created_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        `).run(photoId, propertyId, relUrl, originalName, mimeType, buf.length, count === 0 ? 1 : 0, count, now);
        db.prepare('UPDATE properties SET current_step = MAX(current_step, 4), updated_at = ? WHERE id = ?').run(now, propertyId);

        return sendJson(res, 201, { ok: true, photoId, filePath: relUrl, property: hydratePropertyFull(propertyId, { includePrivate: true }) });
      }

      // Reorder photos & select cover photo
      if (method === 'PUT' && sub === 'photos/order') {
        const b = await readJson(req);
        const order = Array.isArray(b.order) ? b.order : [];
        const coverId = b.coverPhotoId || null;
        withTransaction(() => {
          order.forEach((pid, idx) => {
            db.prepare('UPDATE property_photos SET sort_order = ? WHERE id = ? AND property_id = ?').run(idx, pid, propertyId);
          });
          if (coverId) {
            db.prepare('UPDATE property_photos SET is_cover = 0 WHERE property_id = ?').run(propertyId);
            db.prepare('UPDATE property_photos SET is_cover = 1 WHERE id = ? AND property_id = ?').run(coverId, propertyId);
          }
          db.prepare('UPDATE properties SET updated_at = ? WHERE id = ?').run(now, propertyId);
        });
        return sendJson(res, 200, { ok: true, property: hydratePropertyFull(propertyId, { includePrivate: true }) });
      }

      // Delete photo
      const delPhotoMatch = sub.match(/^photos\/([^/]+)$/);
      if (method === 'DELETE' && delPhotoMatch) {
        const photoId = decodeURIComponent(delPhotoMatch[1]);
        const row = db.prepare('SELECT * FROM property_photos WHERE id = ? AND property_id = ?').get(photoId, propertyId);
        if (!row) return sendJson(res, 404, { error: 'Photo not found.' });
        withTransaction(() => {
          db.prepare('DELETE FROM property_photos WHERE id = ? AND property_id = ?').run(photoId, propertyId);
          if (row.is_cover) {
            const next = db.prepare('SELECT id FROM property_photos WHERE property_id = ? ORDER BY sort_order ASC LIMIT 1').get(propertyId);
            if (next) db.prepare('UPDATE property_photos SET is_cover = 1 WHERE id = ?').run(next.id);
          }
        });
        if (row.file_path.startsWith('/uploads/')) {
          const abs = path.join(ROOT_DIR, row.file_path.replace(/^\//, ''));
          if (fs.existsSync(abs)) { try { fs.unlinkSync(abs); } catch {} }
        }
        return sendJson(res, 200, { ok: true, property: hydratePropertyFull(propertyId, { includePrivate: true }) });
      }

      // Update pricing & promotion
      if (method === 'PUT' && sub === 'pricing') {
        const b = await readJson(req);
        const basePrice = Number(b.basePrice);
        if (!Number.isFinite(basePrice) || basePrice < 50) {
          return sendJson(res, 400, { error: 'Please enter a valid price per night (minimum ₹50).' });
        }
        const taxRate = Number(getSetting('default_tax_rate', 12));
        const promoEnabled = b.promoEnabled ? 1 : 0;
        const existingPricing = db.prepare('SELECT * FROM property_pricing WHERE property_id = ?').get(propertyId);
        const startedAt = promoEnabled ? (existingPricing?.promo_started_at || now) : null;
        const expiresAt = promoEnabled ? (existingPricing?.promo_expires_at || new Date(Date.now() + 90 * 86400_000).toISOString()) : null;
        const weekendPrice = b.weekendPrice !== undefined && b.weekendPrice !== '' ? Number(b.weekendPrice) : null;
        const midweekPrice = b.midweekPrice !== undefined && b.midweekPrice !== '' ? Number(b.midweekPrice) : null;
        const seasonalPrice = b.seasonalPrice !== undefined && b.seasonalPrice !== '' ? Number(b.seasonalPrice) : null;

        db.prepare(`
          INSERT INTO property_pricing (property_id, currency, base_price, tax_rate, promo_enabled, promo_discount_pct, promo_max_bookings, promo_used_bookings, promo_started_at, promo_expires_at, weekend_price, midweek_price, seasonal_price, updated_at)
          VALUES (?, 'INR', ?, ?, ?, 20, 3, COALESCE((SELECT promo_used_bookings FROM property_pricing WHERE property_id = ?), 0), ?, ?, ?, ?, ?, ?)
          ON CONFLICT(property_id) DO UPDATE SET
            base_price = excluded.base_price, tax_rate = excluded.tax_rate,
            promo_enabled = excluded.promo_enabled, promo_started_at = excluded.promo_started_at,
            promo_expires_at = excluded.promo_expires_at, weekend_price = excluded.weekend_price,
            midweek_price = excluded.midweek_price, seasonal_price = excluded.seasonal_price, updated_at = excluded.updated_at
        `).run(propertyId, basePrice, taxRate, promoEnabled, propertyId, startedAt, expiresAt, weekendPrice, midweekPrice, seasonalPrice, now);
        db.prepare('UPDATE properties SET current_step = MAX(current_step, 5), updated_at = ? WHERE id = ?').run(now, propertyId);

        return sendJson(res, 200, { ok: true, property: hydratePropertyFull(propertyId, { includePrivate: true }) });
      }

      // Partner / Owner Verification
      if (method === 'PUT' && sub === 'verification') {
        const b = await readJson(req);
        const firstName = String(b.firstName || '').trim();
        const lastName = String(b.lastName || '').trim();
        const privPhone = normalizePhone(b.privatePhone, '+91');
        const carePhone = String(b.customerCarePhone || '').trim();
        const publicBusinessEmail = String(b.publicBusinessEmail || '').trim().toLowerCase();
        const dob = String(b.dob || '').trim();
        const village = String(b.village || '').trim();
        const city = String(b.city || '').trim();
        const stateName = String(b.state || '').trim();
        const consent = b.consentAccepted ? 1 : 0;

        if (!firstName || !lastName || !privPhone.valid || carePhone.replace(/\D/g, '').length < 7 || !dob || !village || !city || !stateName) {
          return sendJson(res, 400, { error: 'All partner verification fields are required.' });
        }
        if (publicBusinessEmail && !isValidEmail(publicBusinessEmail)) {
          return sendJson(res, 400, { error: 'Please enter a valid public business email address (or leave blank).' });
        }
        if (!consent) return sendJson(res, 400, { error: 'Please accept the consent and privacy policy to continue.' });

        db.prepare(`
          INSERT INTO owner_verifications (property_id, owner_user_id, first_name, last_name, private_phone, customer_care_phone, public_business_email, dob, village, city, state, consent_accepted, verified_status, submitted_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 'PENDING', ?)
          ON CONFLICT(property_id) DO UPDATE SET
            first_name = excluded.first_name, last_name = excluded.last_name,
            private_phone = excluded.private_phone, customer_care_phone = excluded.customer_care_phone,
            public_business_email = excluded.public_business_email,
            dob = excluded.dob, village = excluded.village, city = excluded.city,
            state = excluded.state, consent_accepted = 1, submitted_at = excluded.submitted_at
        `).run(propertyId, prop.owner_user_id, firstName, lastName, privPhone.e164, carePhone, publicBusinessEmail, dob, village, city, stateName, now);
        db.prepare('UPDATE properties SET current_step = MAX(current_step, 6), updated_at = ? WHERE id = ?').run(now, propertyId);
        const ownerRow = db.prepare('SELECT email, village, city, state, pincode FROM users WHERE id = ?').get(prop.owner_user_id);
        if (ownerRow) {
          const propAddr = db.prepare('SELECT pincode, country FROM property_addresses WHERE property_id = ?').get(propertyId);
          db.prepare(`
            UPDATE users
            SET village = ?, city = ?, state = ?, pincode = COALESCE(NULLIF(pincode, ''), ?), country = COALESCE(NULLIF(country, ''), ?), updated_at = ?
            WHERE id = ?
          `).run(
            village || ownerRow.village || '',
            city || ownerRow.city || '',
            stateName || ownerRow.state || '',
            propAddr?.pincode || '',
            propAddr?.country || 'India',
            now,
            prop.owner_user_id,
          );
          upsertCentralEmail({
            email: ownerRow.email,
            fullName: `${firstName} ${lastName}`.trim(),
            phone: privPhone.e164,
            userType: 'Hotel Owner',
            source: 'Property Registration',
            marketingConsent: 0,
          });
        }
        logAudit({ actorUserId: user.id, actorRole: user.role, action: 'VERIFICATION_SUBMITTED', entityType: 'property', entityId: propertyId, ip });
        return sendJson(res, 200, { ok: true, property: hydratePropertyFull(propertyId, { includePrivate: true }) });
      }

      // Final Submit Property for Super Admin Approval
      if (method === 'POST' && sub === 'submit') {
        if (prop.status === 'PENDING_APPROVAL' || prop.status === 'APPROVED') {
          return sendJson(res, 200, { ok: true, alreadySubmitted: true, property: hydratePropertyFull(propertyId, { includePrivate: true }) });
        }
        const full = hydratePropertyFull(propertyId, { includePrivate: true });
        const missing = [];
        if (!full.address?.full_address || !full.address?.city || !full.address?.pincode) missing.push('Property address');
        if (!full.rooms?.length) missing.push('Room & bed configuration');
        if (!full.name || full.name.length < 3) missing.push('Property name');
        if (!full.city_slug || !full.slug) missing.push('Custom URL / slug');
        if (!full.photos?.length) missing.push('At least 1 property photo');
        if (!full.pricing?.base_price || full.pricing.base_price < 50) missing.push('Price per night');
        if (!full.verification?.consent_accepted) missing.push('Partner verification');
        if (missing.length) {
          return sendJson(res, 400, { error: `Please complete: ${missing.join(', ')}` });
        }

        withTransaction(() => {
          db.prepare(`
            UPDATE properties
            SET status = 'PENDING_APPROVAL', is_submitted = 1, submitted_at = ?, current_step = 6, updated_at = ?
            WHERE id = ?
          `).run(now, now, propertyId);
          addNotification(user.id, 'Property Submitted!', `${full.name} (${propertyId}) is now under review by KAYSTA Super Admin.`);
          logAudit({ actorUserId: user.id, actorRole: user.role, action: 'PROPERTY_SUBMITTED', entityType: 'property', entityId: propertyId, ip });
        });

        return sendJson(res, 200, { ok: true, property: hydratePropertyFull(propertyId, { includePrivate: true }) });
      }

      // Bookings for this property only (synchronized from centralized bookings table)
      if (method === 'GET' && sub === 'bookings') {
        const filter = (urlObj.searchParams.get('filter') || 'all').toLowerCase();
        const today = todayIST();
        const histStmt = db.prepare('SELECT * FROM booking_status_history WHERE booking_id = ? ORDER BY created_at DESC');
        let bookings = db.prepare(`
          SELECT b.*, p.name AS property_name, u.owner_id AS owner_code, r.space_name AS room_name
          FROM bookings b
          JOIN properties p ON p.id = b.property_id
          LEFT JOIN users u ON u.id = COALESCE(b.owner_user_id, p.owner_user_id)
          LEFT JOIN property_rooms r ON r.id = b.room_id
          WHERE b.property_id = ?
          ORDER BY b.created_at DESC
        `).all(propertyId).map(row => ({
          ...row,
          created_at_ist: formatIST(row.created_at),
          updated_at_ist: formatIST(row.updated_at || row.created_at),
          status_history: histStmt.all(row.id).map(h => ({ ...h, created_at_ist: formatIST(h.created_at) })),
        }));

        const counts = {
          all: bookings.length,
          new: bookings.filter(b => b.status === 'PENDING' || (b.status === 'CONFIRMED' && (b.created_at || '').slice(0, 10) === new Date().toISOString().slice(0, 10))).length,
          upcoming: bookings.filter(b => b.check_in >= today && ['PENDING', 'CONFIRMED'].includes(b.status)).length,
          today_checkin: bookings.filter(b => b.check_in === today && !['CANCELLED', 'NO_SHOW'].includes(b.status)).length,
          today_checkout: bookings.filter(b => b.check_out === today && !['CANCELLED', 'NO_SHOW'].includes(b.status)).length,
          completed: bookings.filter(b => ['CHECKED_OUT', 'COMPLETED'].includes(b.status)).length,
          cancelled: bookings.filter(b => ['CANCELLED', 'NO_SHOW'].includes(b.status)).length,
        };

        if (filter === 'new') bookings = bookings.filter(b => b.status === 'PENDING' || (b.status === 'CONFIRMED' && (b.created_at || '').slice(0, 10) === new Date().toISOString().slice(0, 10)));
        else if (filter === 'upcoming') bookings = bookings.filter(b => b.check_in >= today && ['PENDING', 'CONFIRMED'].includes(b.status));
        else if (filter === 'today_checkin') bookings = bookings.filter(b => b.check_in === today && !['CANCELLED', 'NO_SHOW'].includes(b.status));
        else if (filter === 'today_checkout') bookings = bookings.filter(b => b.check_out === today && !['CANCELLED', 'NO_SHOW'].includes(b.status));
        else if (filter === 'completed') bookings = bookings.filter(b => ['CHECKED_OUT', 'COMPLETED'].includes(b.status));
        else if (filter === 'cancelled') bookings = bookings.filter(b => ['CANCELLED', 'NO_SHOW'].includes(b.status));

        return sendJson(res, 200, { bookings, counts, todayIst: today });
      }

      // Cancelled bookings for this property only
      if (method === 'GET' && sub === 'cancelled-bookings') {
        const bookings = db.prepare(`
          SELECT b.*, p.name AS property_name, r.space_name AS room_name
          FROM bookings b
          JOIN properties p ON p.id = b.property_id
          LEFT JOIN property_rooms r ON r.id = b.room_id
          WHERE b.property_id = ? AND b.status = 'CANCELLED'
          ORDER BY COALESCE(b.cancelled_at, b.updated_at, b.created_at) DESC
        `).all(propertyId).map(row => ({
          ...row,
          created_at_ist: formatIST(row.created_at),
          cancelled_at_ist: formatIST(row.cancelled_at || row.updated_at || row.created_at),
        }));
        return sendJson(res, 200, { bookings });
      }

      const bkStatusMatch = sub.match(/^bookings\/([^/]+)\/status$/);
      if (method === 'PUT' && bkStatusMatch) {
        const bookingId = decodeURIComponent(bkStatusMatch[1]);
        const { status, paymentStatus, note } = await readJson(req);
        const bk = db.prepare('SELECT * FROM bookings WHERE id = ? AND property_id = ?').get(bookingId, propertyId);
        if (!bk) return sendJson(res, 404, { error: 'Booking not found for this property.' });
        if (status && !BOOKING_STATUSES.includes(status)) {
          return sendJson(res, 400, { error: `Invalid booking status. Allowed: ${BOOKING_STATUSES.join(', ')}` });
        }
        const nextStatus = status || bk.status;
        // Security: never allow marking a cancelled unpaid booking as PAID
        let nextPay = bk.payment_status;
        if (paymentStatus && ['PAY_AT_PROPERTY', 'PAID', 'REFUNDED'].includes(paymentStatus)) {
          if (nextStatus === 'CANCELLED' && paymentStatus === 'PAID' && bk.payment_status !== 'PAID') {
            return sendJson(res, 400, { error: 'Cannot mark a cancelled unpaid booking as paid.' });
          }
          nextPay = paymentStatus;
        }
        withTransaction(() => {
          db.prepare('UPDATE bookings SET status = ?, payment_status = ?, updated_at = ? WHERE id = ?').run(nextStatus, nextPay, now, bookingId);
          if (nextStatus !== bk.status || note) {
            recordBookingStatusHistory({ bookingId, oldStatus: bk.status, newStatus: nextStatus, actorUserId: user.id, actorRole: user.role, note: note || `Updated by Hotel Owner` });
          }
          const admins = db.prepare("SELECT id FROM users WHERE role = 'SUPER_ADMIN'").all();
          for (const a of admins) {
            addNotification(a.id, `Booking ${nextStatus}`, `${prop.name} · Ref ${bookingId} updated from ${bk.status} to ${nextStatus} (${formatIST(now)}).`);
          }
          logAudit({ actorUserId: user.id, actorRole: user.role, action: 'BOOKING_UPDATED', entityType: 'booking', entityId: bookingId, details: { oldStatus: bk.status, nextStatus, nextPay, propertyId }, ip });
        });
        return sendJson(res, 200, { ok: true, status: nextStatus, paymentStatus: nextPay, updatedAtIst: formatIST(now) });
      }

      // Update property-level availability status (AVAILABLE / NOT_AVAILABLE) — never cancels existing bookings
      if (method === 'PUT' && sub === 'availability-status') {
        const b = await readJson(req);
        let nextAvail = 1;
        if (typeof b.isAvailable === 'boolean') nextAvail = b.isAvailable ? 1 : 0;
        else if (String(b.availabilityStatus || '').toUpperCase() === 'NOT_AVAILABLE') nextAvail = 0;
        else if (String(b.availabilityStatus || '').toUpperCase() === 'AVAILABLE') nextAvail = 1;
        else return sendJson(res, 400, { error: 'Please choose Available or Not Available.' });

        db.prepare('UPDATE properties SET is_available = ?, updated_at = ? WHERE id = ?').run(nextAvail, now, propertyId);
        logAudit({
          actorUserId: user.id, actorRole: user.role, action: 'PROPERTY_AVAILABILITY_UPDATED',
          entityType: 'property', entityId: propertyId,
          details: { availabilityStatus: nextAvail ? 'AVAILABLE' : 'NOT_AVAILABLE' }, ip,
        });
        return sendJson(res, 200, {
          ok: true,
          isAvailable: nextAvail === 1,
          availabilityStatus: nextAvail ? 'AVAILABLE' : 'NOT_AVAILABLE',
          property: hydratePropertyFull(propertyId, { includePrivate: true }),
        });
      }

      // Availability
      if (method === 'GET' && sub === 'availability') {
        const rows = db.prepare('SELECT * FROM room_availability WHERE property_id = ? ORDER BY date ASC').all(propertyId);
        return sendJson(res, 200, { availability: rows });
      }

      if (method === 'PUT' && sub === 'availability') {
        const b = await readJson(req);
        const { roomId, date, availableRooms, priceOverride, isBlocked } = b;
        const rm = db.prepare('SELECT id FROM property_rooms WHERE id = ? AND property_id = ?').get(roomId, propertyId);
        if (!rm) return sendJson(res, 404, { error: 'Room not found.' });
        db.prepare(`
          INSERT INTO room_availability (id, property_id, room_id, date, available_rooms, price_override, is_blocked)
          VALUES (?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(room_id, date) DO UPDATE SET
            available_rooms = excluded.available_rooms, price_override = excluded.price_override, is_blocked = excluded.is_blocked
        `).run(generateId('AVL'), propertyId, roomId, date, Math.max(0, Number(availableRooms) || 0), priceOverride ? Number(priceOverride) : null, isBlocked ? 1 : 0);
        return sendJson(res, 200, { ok: true });
      }

      // Earnings & reports
      if (method === 'GET' && sub === 'earnings') {
        const summary = db.prepare(`
          SELECT
            COUNT(*) AS totalBookings,
            SUM(CASE WHEN status != 'CANCELLED' THEN 1 ELSE 0 END) AS activeBookings,
            COALESCE(SUM(CASE WHEN status != 'CANCELLED' THEN total_amount ELSE 0 END), 0) AS grossRevenue,
            COALESCE(SUM(CASE WHEN status != 'CANCELLED' THEN commission_amount ELSE 0 END), 0) AS totalCommission,
            COALESCE(SUM(CASE WHEN status != 'CANCELLED' THEN owner_earnings ELSE 0 END), 0) AS netEarnings
          FROM bookings WHERE property_id = ?
        `).get(propertyId);
        return sendJson(res, 200, { summary });
      }
    }

    /* -------------------- PUBLIC PROPERTIES & BOOKINGS -------------------- */
    if (method === 'GET' && pathname === '/api/public/properties') {
      const city = (urlObj.searchParams.get('city') || '').trim().toLowerCase();
      const rows = db.prepare("SELECT id FROM properties WHERE status = 'APPROVED' ORDER BY approved_at DESC").all();
      let list = rows.map(r => hydratePropertyFull(r.id, { includePrivate: false })).filter(Boolean);
      if (city) {
        list = list.filter(p =>
          (p.address?.city || '').toLowerCase().includes(city) ||
          (p.name || '').toLowerCase().includes(city) ||
          (p.city_slug || '').includes(slugify(city))
        );
      }
      return sendJson(res, 200, { properties: list });
    }

    const pubPropMatch = pathname.match(/^\/api\/public\/property\/([^/]+)\/([^/]+)$/);
    if (method === 'GET' && pubPropMatch) {
      const citySlug = slugify(pubPropMatch[1]);
      const slug = slugify(pubPropMatch[2]);
      const row = db.prepare("SELECT id FROM properties WHERE city_slug = ? AND slug = ? AND status = 'APPROVED'").get(citySlug, slug);
      if (!row) return sendJson(res, 404, { error: 'Published property not found.' });
      return sendJson(res, 200, { property: hydratePropertyFull(row.id, { includePrivate: false }) });
    }

    if (method === 'POST' && pathname === '/api/public/bookings') {
      if (!checkRateLimit(`book:${ip}`, 20, 60_000)) return sendJson(res, 429, { error: 'Too many booking attempts.' });
      const sessionUser = getSessionUser(req);
      if (!sessionUser) {
        return sendJson(res, 401, { error: 'Please sign in or create a customer account before booking.', authRequired: true });
      }
      const b = await readJson(req);
      const idemKey = String(req.headers['x-idempotency-key'] || b.idempotencyKey || '').trim();
      if (idemKey) {
        const cached = getIdempotentResponse(idemKey, null, 'create-booking');
        if (cached) return sendJson(res, 200, { ...cached, duplicatePrevented: true });
      }

      const propertyId = String(b.propertyId || '').trim();
      const roomId = b.roomId ? String(b.roomId).trim() : null;
      let guestFirstName = String(b.firstName || '').trim();
      let guestLastName = String(b.lastName || '').trim();
      if (!guestFirstName && b.fullName) {
        const parts = String(b.fullName).trim().split(/\s+/);
        guestFirstName = parts.shift() || '';
        guestLastName = parts.join(' ') || '';
      }
      const guestEmail = String(b.email || '').trim().toLowerCase();
      const guestCity = String(b.city || '').trim();
      const guestCountry = String(b.country || 'India').trim();
      const phoneNorm = normalizePhone(b.phone, b.phoneCode || '+91');
      const checkIn = String(b.checkIn || '').trim();
      const checkOut = String(b.checkOut || '').trim();
      const roomsCount = Math.max(1, Math.min(20, Math.floor(Number(b.roomsCount) || 1)));
      const adults = Math.max(1, Math.min(40, Math.floor(Number(b.adults) || 1)));
      const children = Math.max(0, Math.min(20, Math.floor(Number(b.children) || 0)));
      const specialRequests = String(b.specialRequests || '').trim().slice(0, 500);

      if (!guestFirstName) return sendJson(res, 400, { error: 'Main guest full name is required.' });
      if (!phoneNorm.valid) return sendJson(res, 400, { error: 'A valid phone number with country code is required.' });
      if (guestEmail && !isValidEmail(guestEmail)) return sendJson(res, 400, { error: 'Please enter a valid email address (or leave it blank).' });
      if (!guestCity) return sendJson(res, 400, { error: 'City is required.' });
      if (!guestCountry) return sendJson(res, 400, { error: 'Country is required.' });

      const stayDates = datesBetween(checkIn, checkOut);
      if (!stayDates.length) return sendJson(res, 400, { error: 'Please select valid check-in and check-out dates.' });

      const nowIso = new Date().toISOString();
      const nowIst = formatIST(nowIso);

      const result = withTransaction(() => {
        const prop = db.prepare("SELECT * FROM properties WHERE id = ? AND status = 'APPROVED'").get(propertyId);
        if (!prop) throw Object.assign(new Error('Property is not available for booking.'), { status: 404 });
        if (Number(prop.is_available) === 0) {
          throw Object.assign(new Error('This property is currently NOT AVAILABLE for new bookings.'), { status: 409 });
        }
        const addr = db.prepare('SELECT * FROM property_addresses WHERE property_id = ?').get(propertyId);
        const ver = db.prepare('SELECT customer_care_phone, public_business_email FROM owner_verifications WHERE property_id = ?').get(propertyId);
        const coverRow = db.prepare('SELECT file_path FROM property_photos WHERE property_id = ? ORDER BY is_cover DESC, sort_order ASC LIMIT 1').get(propertyId);
        const pricing = db.prepare('SELECT * FROM property_pricing WHERE property_id = ?').get(propertyId);
        const room = roomId
          ? db.prepare('SELECT * FROM property_rooms WHERE id = ? AND property_id = ?').get(roomId, propertyId)
          : db.prepare('SELECT * FROM property_rooms WHERE property_id = ? ORDER BY sort_order ASC LIMIT 1').get(propertyId);
        if (!room) throw Object.assign(new Error('Selected room is not available.'), { status: 404 });

        // Capacity validation
        const roomMaxGuests = Math.max(1, Number(room.max_guests) || 2);
        if (adults + children > roomMaxGuests * roomsCount) {
          throw Object.assign(new Error(`Selected ${roomsCount} room(s) support up to ${roomMaxGuests * roomsCount} guests (${roomMaxGuests} per room). Please increase rooms or reduce guests.`), { status: 400 });
        }

        // Overbooking protection across every night inside atomic transaction
        const maxQty = Number(room.quantity) || 1;
        for (const dt of stayDates) {
          const av = db.prepare('SELECT * FROM room_availability WHERE room_id = ? AND date = ?').get(room.id, dt);
          if (av && av.is_blocked) {
            throw Object.assign(new Error(`Selected dates include blocked date ${dt}.`), { status: 409 });
          }
          const capacity = av ? Number(av.available_rooms) : maxQty;
          const booked = db.prepare(`
            SELECT COALESCE(SUM(rooms_count), 0) AS c FROM bookings
            WHERE room_id = ? AND status IN ('PENDING','CONFIRMED','CHECKED_IN')
              AND check_in <= ? AND check_out > ?
          `).get(room.id, dt, dt).c;
          if (booked + roomsCount > capacity) {
            throw Object.assign(new Error(`Not enough rooms available on ${dt}. Please choose different dates or fewer rooms.`), { status: 409 });
          }
        }

        const nights = stayDates.length;
        const totalDays = nights + 1;
        const unitNight = (room.base_price && Number(room.base_price) > 0) ? Number(room.base_price) : Number(pricing?.base_price || 0);
        const baseAmount = Math.round(unitNight * nights * roomsCount * 100) / 100;
        const promoActive = isPromoActive(pricing);
        const discountAmount = promoActive ? Math.round(baseAmount * ((pricing.promo_discount_pct || 20) / 100) * 100) / 100 : 0;
        const taxable = baseAmount - discountAmount;
        const taxRate = Number(pricing?.tax_rate ?? getSetting('default_tax_rate', 12));
        const taxAmount = Math.round(taxable * (taxRate / 100) * 100) / 100;
        const totalAmount = Math.round((taxable + taxAmount) * 100) / 100;
        const commRate = getEffectiveCommission(prop);
        const commAmount = Math.round(taxable * (commRate / 100) * 100) / 100;
        const ownerEarnings = Math.round((taxable - commAmount) * 100) / 100;

        const bookingId = `KAY-${Math.floor(100000 + Math.random() * 900000)}`;
        const pinCode = String(Math.floor(1000 + Math.random() * 9000));
        const guestFullName = `${guestFirstName} ${guestLastName}`.trim();

        db.prepare(`
          INSERT INTO bookings (
            id, property_id, owner_user_id, room_id, customer_user_id, guest_first_name, guest_last_name,
            guest_email, guest_phone, guest_city, guest_country, check_in, check_out, total_days, nights,
            rooms_count, adults, children, price_per_night, base_amount, discount_amount, tax_amount,
            commission_rate, commission_amount, owner_earnings, total_amount, status, payment_status,
            special_requests, pin_code, promo_applied, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'CONFIRMED', 'PAY_AT_PROPERTY', ?, ?, ?, ?, ?)
        `).run(
          bookingId, propertyId, prop.owner_user_id, room.id, sessionUser ? sessionUser.id : null,
          guestFirstName, guestLastName, guestEmail, phoneNorm.e164, guestCity, guestCountry,
          checkIn, checkOut, totalDays, nights, roomsCount, adults, children,
          unitNight, baseAmount, discountAmount, taxAmount, commRate, commAmount,
          ownerEarnings, totalAmount, specialRequests, pinCode, promoActive ? 1 : 0, nowIso, nowIso
        );

        recordBookingStatusHistory({
          bookingId, oldStatus: null, newStatus: 'CONFIRMED',
          actorUserId: sessionUser?.id || null, actorRole: sessionUser?.role || 'GUEST',
          note: `Booking created online (${nowIst})`,
        });

        if (promoActive) {
          db.prepare('UPDATE property_pricing SET promo_used_bookings = promo_used_bookings + 1 WHERE property_id = ?').run(propertyId);
        }

        const notifText = `Hotel: ${prop.name} | Guest: ${guestFullName} | Check-in: ${checkIn} | Check-out: ${checkOut} | Amount: ₹${totalAmount.toLocaleString('en-IN')} | Time: ${nowIst} | Ref: ${bookingId}`;
        // Notify relevant Hotel Owner
        addNotification(prop.owner_user_id, 'New Booking Received!', notifText, { type: 'NEW_BOOKING', propertyId, bookingId, linkTab: 'bookings' });
        // Notify Customer
        addNotification(sessionUser.id, 'Booking Confirmed!', `Your stay at ${prop.name} (${checkIn} to ${checkOut}) is confirmed. Ref: ${bookingId}.`, { type: 'BOOKING_CONFIRMED', propertyId, bookingId });
        // Notify EVERY Super Admin
        const admins = db.prepare("SELECT id FROM users WHERE role = 'SUPER_ADMIN'").all();
        for (const a of admins) {
          addNotification(a.id, 'New Booking Received!', notifText, { type: 'NEW_BOOKING', propertyId, bookingId, linkTab: 'bookings' });
        }

        if (guestEmail) {
          upsertCentralEmail({
            email: guestEmail, fullName: guestFullName, phone: phoneNorm.e164,
            userType: 'Customer', source: 'Hotel Booking', marketingConsent: 0,
          });
        }
        logAudit({ actorUserId: sessionUser?.id || null, actorRole: sessionUser?.role || 'GUEST', action: 'BOOKING_CREATED', entityType: 'booking', entityId: bookingId, details: { propertyId, ownerUserId: prop.owner_user_id, totalAmount, roomsCount, adults, children }, ip });

        const hotelAddress = addr ? `${addr.full_address}, ${addr.city}, ${addr.state} – ${addr.pincode}` : '';
        return {
          bookingId, pinCode, propertyId, propertyName: prop.name, hotelName: prop.name,
          hotelAddress, coverPhoto: coverRow?.file_path || '/assets/hotel.jpg',
          mapsUrl: addr?.maps_url || '',
          customerCarePhone: ver?.customer_care_phone || '',
          publicBusinessEmail: ver?.public_business_email || '',
          roomName: room.space_name, guestName: guestFullName,
          firstName: guestFirstName, lastName: guestLastName,
          email: guestEmail, phone: phoneNorm.e164,
          city: guestCity, country: guestCountry, specialRequests,
          checkIn, checkOut, totalDays, nights, adults, children, roomsCount,
          pricePerNight: unitNight, baseAmount, discountAmount, taxRate, taxAmount,
          totalAmount, promoApplied: promoActive,
          status: 'CONFIRMED', paymentStatus: 'PAY_AT_PROPERTY',
          createdAtUtc: nowIso, createdAtIst: nowIst,
        };
      });

      const resp = { ok: true, booking: result };
      if (idemKey) saveIdempotentResponse(idemKey, null, 'create-booking', resp);

      // Fire-and-forget confirmation & hotel alert emails (if provider configured)
      if (result.email) {
        sendEmailMessage(
          result.email,
          `Your stay is confirmed — ${result.hotelName} (${result.bookingId})`,
          `<div style="font-family:sans-serif;max-width:600px;margin:auto;"><h2>Your stay is confirmed!</h2><p>Booking Ref: <strong>${escapeHtml(result.bookingId)}</strong></p><p>Hotel: <strong>${escapeHtml(result.hotelName)}</strong><br/>${escapeHtml(result.hotelAddress)}</p><p>Guest: ${escapeHtml(result.guestName)}<br/>Check-in: ${escapeHtml(result.checkIn)} · Check-out: ${escapeHtml(result.checkOut)} (${result.totalDays} days / ${result.nights} nights)<br/>Guests: ${result.adults} adult(s), ${result.children} child(ren), ${result.roomsCount} room(s)</p><p>Total Amount: <strong>₹${result.totalAmount.toLocaleString('en-IN')}</strong> (${escapeHtml(result.paymentStatus)})</p><p>Booked on: ${escapeHtml(result.createdAtIst)}</p></div>`
        ).catch(() => {});
      }
      if (result.publicBusinessEmail) {
        sendEmailMessage(
          result.publicBusinessEmail,
          `New Booking Received — ${result.hotelName} (${result.bookingId})`,
          `<div style="font-family:sans-serif;max-width:600px;margin:auto;"><h2>New Booking Received!</h2><p>Hotel: ${escapeHtml(result.hotelName)}<br/>Guest: ${escapeHtml(result.guestName)} (${escapeHtml(result.phone)})<br/>Check-in: ${escapeHtml(result.checkIn)} | Check-out: ${escapeHtml(result.checkOut)}<br/>Amount: ₹${result.totalAmount.toLocaleString('en-IN')}<br/>Time: ${escapeHtml(result.createdAtIst)}</p></div>`
        ).catch(() => {});
      }

      return sendJson(res, 201, resp);
    }

    const pubBkMatch = pathname.match(/^\/api\/public\/bookings\/([^/]+)$/);
    if (method === 'GET' && pubBkMatch) {
      const bookingId = decodeURIComponent(pubBkMatch[1]);
      const pin = String(urlObj.searchParams.get('pin') || '').trim();
      const row = db.prepare(`
        SELECT b.*, p.name AS property_name, r.space_name AS room_name,
               pa.full_address, pa.city AS prop_city, pa.state AS prop_state, pa.pincode AS prop_pincode, pa.maps_url,
               ov.customer_care_phone, ov.public_business_email
        FROM bookings b
        JOIN properties p ON p.id = b.property_id
        LEFT JOIN property_rooms r ON r.id = b.room_id
        LEFT JOIN property_addresses pa ON pa.property_id = b.property_id
        LEFT JOIN owner_verifications ov ON ov.property_id = b.property_id
        WHERE b.id = ?
      `).get(bookingId);
      if (!row || (pin && row.pin_code !== pin)) {
        return sendJson(res, 404, { error: 'Booking not found or invalid confirmation PIN.' });
      }
      if (!pin) return sendJson(res, 401, { error: 'Confirmation PIN is required.' });
      const coverRow = db.prepare('SELECT file_path FROM property_photos WHERE property_id = ? ORDER BY is_cover DESC, sort_order ASC LIMIT 1').get(row.property_id);
      return sendJson(res, 200, {
        booking: {
          bookingId: row.id, pinCode: row.pin_code, propertyId: row.property_id,
          hotelName: row.property_name,
          hotelAddress: `${row.full_address || ''}, ${row.prop_city || ''}, ${row.prop_state || ''} – ${row.prop_pincode || ''}`,
          coverPhoto: coverRow?.file_path || '/assets/hotel.jpg',
          mapsUrl: row.maps_url || '',
          customerCarePhone: row.customer_care_phone || '',
          publicBusinessEmail: row.public_business_email || '',
          roomName: row.room_name || '',
          guestName: `${row.guest_first_name} ${row.guest_last_name}`.trim(),
          email: row.guest_email, phone: row.guest_phone,
          city: row.guest_city, country: row.guest_country,
          specialRequests: row.special_requests,
          checkIn: row.check_in, checkOut: row.check_out,
          totalDays: row.total_days || (row.nights + 1), nights: row.nights,
          adults: row.adults, children: row.children, roomsCount: row.rooms_count,
          pricePerNight: row.price_per_night, baseAmount: row.base_amount,
          discountAmount: row.discount_amount, taxAmount: row.tax_amount,
          totalAmount: row.total_amount, status: row.status, paymentStatus: row.payment_status,
          createdAtUtc: row.created_at, createdAtIst: formatIST(row.created_at),
        },
      });
    }

    /* -------------------- PUBLIC: NEWSLETTER SUBSCRIPTION -------------------- */
    if (method === 'POST' && pathname === '/api/public/newsletter/subscribe') {
      if (!checkRateLimit(`newsletter:${ip}`, 20, 60_000)) {
        return sendJson(res, 429, { error: 'Too many requests. Please wait a minute.' });
      }
      const b = await readJson(req);
      const email = String(b.email || '').trim().toLowerCase();
      if (!isValidEmail(email)) {
        return sendJson(res, 400, { error: 'Please enter a valid email address.' });
      }
      const nowStr = new Date().toISOString();
      const existing = db.prepare('SELECT * FROM newsletter_subscribers WHERE email = ?').get(email);
      let statusMsg = 'Thank you for subscribing to KAYSTA.com!';
      let alreadySubscribed = false;

      if (existing) {
        if (existing.status === 'ACTIVE') {
          alreadySubscribed = true;
          statusMsg = 'Thank you for subscribing to KAYSTA.com!';
        } else {
          db.prepare("UPDATE newsletter_subscribers SET status = 'ACTIVE', subscribed_at = ?, unsubscribed_at = NULL WHERE id = ?").run(nowStr, existing.id);
        }
      } else {
        const subId = generateId('SUB');
        const unsubToken = generateId('UNS') + '-' + Math.random().toString(36).slice(2, 10).toUpperCase();
        db.prepare(`
          INSERT INTO newsletter_subscribers (id, email, status, unsubscribe_token, subscribed_at)
          VALUES (?, ?, 'ACTIVE', ?, ?)
        `).run(subId, email, unsubToken, nowStr);
      }

      upsertCentralEmail({
        email,
        userType: 'Subscriber',
        source: 'Newsletter',
        marketingConsent: 1,
      });
      logAudit({ actorRole: 'GUEST', action: 'NEWSLETTER_SUBSCRIBED', entityType: 'subscriber', details: { email, alreadySubscribed }, ip });
      return sendJson(res, alreadySubscribed ? 200 : 201, { ok: true, alreadySubscribed, message: statusMsg });
    }

    /* -------------------- PUBLIC: CONTACT & ENQUIRY FORM -------------------- */
    if (method === 'POST' && pathname === '/api/public/contact') {
      if (!checkRateLimit(`contact:${ip}`, 10, 60_000)) {
        return sendJson(res, 429, { error: 'Too many requests. Please try again shortly.' });
      }
      const b = await readJson(req);
      const fullName = String(b.name || b.fullName || '').trim();
      const email = String(b.email || '').trim().toLowerCase();
      const phone = String(b.phone || '').trim();
      const subject = String(b.subject || 'General Enquiry').trim().slice(0, 160) || 'General Enquiry';
      const message = String(b.message || '').trim().slice(0, 2000);
      if (!fullName || !isValidEmail(email) || !message) {
        return sendJson(res, 400, { error: 'Full name, valid email address, and message are required.' });
      }

      // Duplicate submission protection (same email + message within 5 minutes)
      const fiveMinAgo = new Date(Date.now() - 5 * 60_000).toISOString();
      const dup = db.prepare('SELECT id FROM contact_enquiries WHERE email = ? AND message = ? AND created_at >= ?').get(email, message, fiveMinAgo);
      if (dup) {
        return sendJson(res, 200, { ok: true, enquiryId: dup.id, duplicatePrevented: true, message: 'Thank you for contacting KAYSTA.com. Our team will get back to you shortly.' });
      }

      const enqId = `ENQ-${Math.floor(100000 + Math.random() * 900000)}`;
      const nowIso = new Date().toISOString();
      withTransaction(() => {
        db.prepare(`
          INSERT INTO contact_enquiries (id, full_name, email, phone, subject, message, status, is_read, created_at, updated_at)
          VALUES (?, ?, ?, ?, ?, ?, 'NEW', 0, ?, ?)
        `).run(enqId, fullName, email, phone, subject, message, nowIso, nowIso);
        upsertCentralEmail({
          email, fullName, phone, userType: 'Customer', source: 'Contact Form',
          marketingConsent: b.marketingConsent ? 1 : 0,
        });
        const admins = db.prepare("SELECT id FROM users WHERE role = 'SUPER_ADMIN'").all();
        for (const a of admins) {
          addNotification(a.id, 'New Contact Us Enquiry', `${fullName} (${email}) — "${subject}" [Ref ${enqId}] (${formatIST(nowIso)})`, { type: 'CONTACT_ENQUIRY', linkTab: 'enquiries' });
        }
        logAudit({ actorRole: 'GUEST', action: 'CONTACT_ENQUIRY', entityType: 'enquiry', entityId: enqId, details: { email, fullName, subject }, ip });
      });
      return sendJson(res, 201, { ok: true, enquiryId: enqId, message: 'Thank you for contacting KAYSTA.com. Our team will get back to you shortly.' });
    }

    /* -------------------- PUBLIC: CUSTOMER ACCOUNT CAPTURE -------------------- */
    if (method === 'POST' && pathname === '/api/public/customers') {
      const b = await readJson(req);
      const email = String(b.email || '').trim().toLowerCase();
      const fullName = String(b.name || '').trim();
      const phone = String(b.phone || '').trim();
      if (!isValidEmail(email)) return sendJson(res, 400, { error: 'Valid email address required.' });
      upsertCentralEmail({
        email,
        fullName,
        phone,
        userType: 'Customer',
        source: 'Customer Registration',
        marketingConsent: b.marketingConsent ? 1 : 0,
      });
      logAudit({ actorRole: 'CUSTOMER', action: 'CUSTOMER_EMAIL_CAPTURED', entityType: 'email', details: { email }, ip });
      return sendJson(res, 200, { ok: true });
    }

    /* -------------------- SUPER ADMIN: ISOLATED SESSION CONTROL -------------------- */
    if (method === 'GET' && pathname === '/api/admin/session') {
      const admin = getAdminSessionUser(req);
      if (!admin) return sendJson(res, 200, { authenticated: false, user: null });
      return sendJson(res, 200, { authenticated: true, user: sanitizeUser(admin) });
    }

    if (method === 'POST' && pathname === '/api/admin/heartbeat') {
      const admin = requireSuperAdmin(req, res);
      if (!admin) return;
      const newExp = new Date(Date.now() + ADMIN_HEARTBEAT_TTL_SECONDS * 1000).toISOString();
      db.prepare('UPDATE sessions SET expires_at = ? WHERE token_hash = ?').run(newExp, admin._tokenHash);
      return sendJson(res, 200, { ok: true, expiresAt: newExp });
    }

    if (method === 'POST' && pathname === '/api/admin/logout') {
      const admin = getAdminSessionUser(req);
      if (admin) {
        db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(admin._tokenHash);
        logAudit({ actorUserId: admin.id, actorRole: 'SUPER_ADMIN', action: 'ADMIN_AUTO_OR_MANUAL_LOGOUT', entityType: 'user', entityId: admin.id, ip });
      } else {
        // Best-effort token cleanup even if already expired
        const cookies = parseCookies(req.headers.cookie || '');
        if (cookies[ADMIN_SESSION_COOKIE]) {
          db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(hashToken(cookies[ADMIN_SESSION_COOKIE]));
        }
      }
      return sendJson(res, 200, { ok: true }, { 'Set-Cookie': clearAdminSessionCookie() });
    }

    /* -------------------- SUPER ADMIN ROUTES -------------------- */
    if (pathname.startsWith('/api/admin/')) {
      const admin = requireSuperAdmin(req, res);
      if (!admin) return;
      const now = new Date().toISOString();

      if (method === 'GET' && pathname === '/api/admin/overview') {
        const stats = {
          totalProperties: db.prepare('SELECT COUNT(*) AS c FROM properties').get().c,
          totalOwners: db.prepare("SELECT COUNT(*) AS c FROM users WHERE role = 'HOTEL_OWNER'").get().c,
          activeProperties: db.prepare("SELECT COUNT(*) AS c FROM properties WHERE status = 'APPROVED'").get().c,
          pendingApprovals: db.prepare("SELECT COUNT(*) AS c FROM properties WHERE status = 'PENDING_APPROVAL'").get().c,
          rejectedProperties: db.prepare("SELECT COUNT(*) AS c FROM properties WHERE status = 'REJECTED'").get().c,
          totalBookings: db.prepare('SELECT COUNT(*) AS c FROM bookings').get().c,
          confirmedBookings: db.prepare("SELECT COUNT(*) AS c FROM bookings WHERE status = 'CONFIRMED'").get().c,
          cancelledBookings: db.prepare("SELECT COUNT(*) AS c FROM bookings WHERE status = 'CANCELLED'").get().c,
          completedBookings: db.prepare("SELECT COUNT(*) AS c FROM bookings WHERE status = 'COMPLETED'").get().c,
          pendingRefunds: db.prepare("SELECT COUNT(*) AS c FROM bookings WHERE refund_status = 'PENDING'").get().c,
          completedRefunds: db.prepare("SELECT COUNT(*) AS c FROM bookings WHERE refund_status = 'COMPLETED'").get().c,
          totalRevenue: db.prepare("SELECT COALESCE(SUM(total_amount), 0) AS s FROM bookings WHERE status NOT IN ('CANCELLED','NO_SHOW')").get().s,
          commissionEarnings: db.prepare("SELECT COALESCE(SUM(commission_amount), 0) AS s FROM bookings WHERE status NOT IN ('CANCELLED','NO_SHOW')").get().s,
          unreadNotifications: db.prepare('SELECT COUNT(*) AS c FROM notifications WHERE user_id = ? AND is_read = 0').get(admin.id).c,
          unreadEnquiries: db.prepare('SELECT COUNT(*) AS c FROM contact_enquiries WHERE is_read = 0').get().c,
          defaultCommissionRate: Number(getSetting('default_commission_rate', 15)),
          defaultTaxRate: Number(getSetting('default_tax_rate', 12)),
        };
        return sendJson(res, 200, { stats });
      }

      if (method === 'GET' && pathname === '/api/admin/notifications') {
        const notifications = db.prepare('SELECT * FROM notifications WHERE user_id = ? ORDER BY created_at DESC LIMIT 30').all(admin.id)
          .map(n => ({ ...n, created_at_ist: formatIST(n.created_at) }));
        const unreadCount = db.prepare('SELECT COUNT(*) AS c FROM notifications WHERE user_id = ? AND is_read = 0').get(admin.id).c;
        return sendJson(res, 200, { notifications, unreadCount });
      }

      if (method === 'POST' && pathname === '/api/admin/notifications/read') {
        db.prepare('UPDATE notifications SET is_read = 1 WHERE user_id = ?').run(admin.id);
        return sendJson(res, 200, { ok: true });
      }

      if (method === 'GET' && pathname === '/api/admin/properties') {
        const statusFilter = urlObj.searchParams.get('status') || '';
        const q = (urlObj.searchParams.get('q') || '').trim().toLowerCase();
        const rows = statusFilter
          ? db.prepare('SELECT id FROM properties WHERE status = ? ORDER BY updated_at DESC').all(statusFilter)
          : db.prepare('SELECT id FROM properties ORDER BY updated_at DESC').all();
        let props = rows.map(r => {
          const full = hydratePropertyFull(r.id, { includePrivate: true });
          const owner = db.prepare('SELECT id, owner_id, first_name, last_name, email, phone, status FROM users WHERE id = ?').get(full.owner_user_id);
          return { ...full, owner: owner || null };
        });
        if (q) {
          props = props.filter(p =>
            p.id.toLowerCase().includes(q) ||
            (p.name || '').toLowerCase().includes(q) ||
            (p.address?.city || '').toLowerCase().includes(q) ||
            (p.owner?.email || '').toLowerCase().includes(q)
          );
        }
        return sendJson(res, 200, { properties: props });
      }

      const admPropAction = pathname.match(/^\/api\/admin\/properties\/([^/]+)\/(approve|reject|suspend|unpublish|commission)$/);
      if (method === 'PUT' && admPropAction) {
        const pid = decodeURIComponent(admPropAction[1]);
        const action = admPropAction[2];
        const prop = db.prepare('SELECT * FROM properties WHERE id = ?').get(pid);
        if (!prop) return sendJson(res, 404, { error: 'Property not found.' });
        const b = await readJson(req);

        if (action === 'approve') {
          db.prepare("UPDATE properties SET status = 'APPROVED', rejection_reason = NULL, approved_at = ?, updated_at = ? WHERE id = ?").run(now, now, pid);
          db.prepare("UPDATE owner_verifications SET verified_status = 'VERIFIED' WHERE property_id = ?").run(pid);
          addNotification(prop.owner_user_id, 'Property Approved & Live!', `Congratulations! ${prop.name} is now live at /${prop.city_slug}/${prop.slug}`);
        } else if (action === 'reject') {
          db.prepare("UPDATE properties SET status = 'REJECTED', rejection_reason = ?, updated_at = ? WHERE id = ?").run(String(b.reason || 'Please review property details and resubmit.'), now, pid);
          addNotification(prop.owner_user_id, 'Property Needs Updates', `${prop.name} was rejected: ${b.reason || 'Incomplete details.'}`);
        } else if (action === 'suspend') {
          db.prepare("UPDATE properties SET status = 'SUSPENDED', updated_at = ? WHERE id = ?").run(now, pid);
          addNotification(prop.owner_user_id, 'Property Suspended', `${prop.name} has been temporarily suspended by KAYSTA Super Admin.`);
        } else if (action === 'unpublish') {
          db.prepare("UPDATE properties SET status = 'DRAFT', updated_at = ? WHERE id = ?").run(now, pid);
        } else if (action === 'commission') {
          const rate = b.commissionRate === '' || b.commissionRate === null ? null : Math.max(0, Math.min(50, Number(b.commissionRate)));
          db.prepare('UPDATE properties SET commission_rate_override = ?, updated_at = ? WHERE id = ?').run(rate, now, pid);
        }
        logAudit({ actorUserId: admin.id, actorRole: 'SUPER_ADMIN', action: `PROPERTY_${action.toUpperCase()}`, entityType: 'property', entityId: pid, details: b, ip });
        return sendJson(res, 200, { ok: true, property: hydratePropertyFull(pid, { includePrivate: true }) });
      }

      if (method === 'GET' && pathname === '/api/admin/owners') {
        const q = (urlObj.searchParams.get('q') || '').trim().toLowerCase();
        const cityFilter = (urlObj.searchParams.get('city') || '').trim().toLowerCase();
        const stateFilter = (urlObj.searchParams.get('state') || '').trim().toLowerCase();
        const statusFilter = (urlObj.searchParams.get('status') || '').trim().toUpperCase();

        const rawOwners = db.prepare(`
          SELECT id, owner_id, first_name, last_name, email, phone_code, phone,
                 email_verified, phone_verified, village, city, state, country, pincode,
                 status, created_at, updated_at
          FROM users WHERE role = 'HOTEL_OWNER' ORDER BY created_at DESC
        `).all().map(o => {
          const props = db.prepare(`
            SELECT p.id, p.name, p.status, p.city_slug, p.slug, pa.city AS prop_city, pa.state AS prop_state, pa.pincode AS prop_pin, pa.country AS prop_country
            FROM properties p
            LEFT JOIN property_addresses pa ON pa.property_id = p.id
            WHERE p.owner_user_id = ?
            ORDER BY p.created_at DESC
          `).all(o.id);
          const latestVer = db.prepare(`
            SELECT village, city, state FROM owner_verifications WHERE owner_user_id = ? ORDER BY submitted_at DESC LIMIT 1
          `).get(o.id);
          const bCount = db.prepare(`
            SELECT COUNT(*) AS c FROM bookings b JOIN properties p ON p.id = b.property_id WHERE p.owner_user_id = ?
          `).get(o.id).c;
          const effVillage = o.village || latestVer?.village || '';
          const effCity = o.city || latestVer?.city || props.find(x => x.prop_city)?.prop_city || '';
          const effState = o.state || latestVer?.state || props.find(x => x.prop_state)?.prop_state || '';
          const effCountry = o.country || props.find(x => x.prop_country)?.prop_country || 'India';
          const effPin = o.pincode || props.find(x => x.prop_pin)?.prop_pin || '';
          return {
            ...o,
            full_name: `${o.first_name} ${o.last_name}`.trim(),
            village: effVillage,
            city: effCity,
            state: effState,
            country: effCountry,
            pincode: effPin,
            created_at_ist: formatIST(o.created_at),
            properties_count: props.length,
            property_names: props.map(p => p.name || p.id).filter(Boolean),
            listed_properties: props.map(p => ({
              id: p.id,
              name: p.name || 'Untitled Property',
              status: p.status,
              city: p.prop_city || '',
              public_url: (p.city_slug && p.slug) ? `/${p.city_slug}/${p.slug}` : '',
            })),
            bookings_count: bCount,
          };
        });

        const cities = [...new Set(rawOwners.map(o => o.city).filter(Boolean))].sort();
        const states = [...new Set(rawOwners.map(o => o.state).filter(Boolean))].sort();
        let owners = rawOwners;
        if (cityFilter) owners = owners.filter(o => (o.city || '').toLowerCase() === cityFilter);
        if (stateFilter) owners = owners.filter(o => (o.state || '').toLowerCase() === stateFilter);
        if (statusFilter) owners = owners.filter(o => o.status === statusFilter);
        if (q) {
          owners = owners.filter(o =>
            (o.full_name || '').toLowerCase().includes(q) ||
            (o.email || '').toLowerCase().includes(q) ||
            (o.phone || '').toLowerCase().includes(q) ||
            (o.owner_id || '').toLowerCase().includes(q) ||
            (o.property_names || []).some(n => n.toLowerCase().includes(q))
          );
        }
        return sendJson(res, 200, {
          owners,
          cities,
          states,
          summary: {
            total: rawOwners.length,
            active: rawOwners.filter(o => o.status === 'ACTIVE').length,
            suspended: rawOwners.filter(o => o.status === 'SUSPENDED').length,
            withProperties: rawOwners.filter(o => o.properties_count > 0).length,
          },
        });
      }

      if (method === 'GET' && pathname === '/api/admin/owners/export') {
        const fmt = (urlObj.searchParams.get('format') || 'csv').toLowerCase();
        const rows = db.prepare(`
          SELECT id, owner_id, first_name, last_name, email, phone_code, phone,
                 email_verified, phone_verified, village, city, state, country, pincode,
                 status, created_at
          FROM users WHERE role = 'HOTEL_OWNER' ORDER BY created_at DESC
        `).all().map(o => {
          const props = db.prepare('SELECT name FROM properties WHERE owner_user_id = ?').all(o.id);
          const lv = db.prepare('SELECT village, city, state FROM owner_verifications WHERE owner_user_id = ? ORDER BY submitted_at DESC LIMIT 1').get(o.id);
          return [
            o.owner_id || o.id,
            o.first_name,
            o.last_name,
            `${o.first_name} ${o.last_name}`.trim(),
            `${o.phone_code || '+91'} ${o.phone}`.trim(),
            o.email,
            o.village || lv?.village || '',
            o.city || lv?.city || '',
            o.state || lv?.state || '',
            o.country || 'India',
            o.pincode || '',
            formatIST(o.created_at),
            o.email_verified ? 'Verified' : 'Unverified',
            o.phone_verified ? 'Verified' : 'Unverified',
            o.status,
            props.map(p => p.name || 'Untitled').join('; '),
            props.length,
          ];
        });
        const headers = ['Owner ID', 'First Name', 'Last Name', 'Full Name', 'Mobile Number', 'Email Address', 'Village / Town', 'City', 'State', 'Country', 'PIN Code', 'Registered At (IST)', 'Email Status', 'Phone Status', 'Account Status', 'Registered Properties', 'Total Listed Properties'];
        if (fmt === 'excel' || fmt === 'xls') {
          const xmlRows = [headers, ...rows].map(cols => `<Row>${cols.map(c => `<Cell><Data ss:Type="String">${escapeHtml(c)}</Data></Cell>`).join('')}</Row>`).join('');
          const xml = `<?xml version="1.0"?><Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet" xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet"><Worksheet ss:Name="Hotel Owners"><Table>${xmlRows}</Table></Worksheet></Workbook>`;
          res.writeHead(200, { 'Content-Type': 'application/vnd.ms-excel; charset=utf-8', 'Content-Disposition': `attachment; filename="kaysta-hotel-owners-${now.slice(0, 10)}.xls"` });
          res.end(xml);
          return;
        }
        const csv = [headers.map(csvCell).join(','), ...rows.map(cols => cols.map(csvCell).join(','))].join('\r\n');
        res.writeHead(200, { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="kaysta-hotel-owners-${now.slice(0, 10)}.csv"` });
        res.end(csv);
        return;
      }

      const admOwnerMatch = pathname.match(/^\/api\/admin\/owners\/([^/]+)\/status$/);
      if (method === 'PUT' && admOwnerMatch) {
        const uid = decodeURIComponent(admOwnerMatch[1]);
        const { status } = await readJson(req);
        if (!['ACTIVE', 'SUSPENDED'].includes(status)) return sendJson(res, 400, { error: 'Invalid status.' });
        db.prepare('UPDATE users SET status = ?, updated_at = ? WHERE id = ?').run(status, now, uid);
        if (status === 'SUSPENDED') db.prepare('DELETE FROM sessions WHERE user_id = ?').run(uid);
        logAudit({ actorUserId: admin.id, actorRole: 'SUPER_ADMIN', action: `OWNER_${status}`, entityType: 'user', entityId: uid, ip });
        return sendJson(res, 200, { ok: true });
      }

      if (method === 'GET' && pathname === '/api/admin/bookings') {
        const q = (urlObj.searchParams.get('q') || '').trim().toLowerCase();
        const propertyFilter = urlObj.searchParams.get('propertyId') || '';
        const statusFilter = urlObj.searchParams.get('status') || '';
        const dateFilter = urlObj.searchParams.get('date') || '';
        const histStmt = db.prepare('SELECT * FROM booking_status_history WHERE booking_id = ? ORDER BY created_at DESC');

        let bookings = db.prepare(`
          SELECT b.*, p.name AS property_name, p.city_slug,
                 u.owner_id AS owner_code, u.first_name AS owner_first, u.last_name AS owner_last,
                 r.space_name AS room_name
          FROM bookings b
          JOIN properties p ON p.id = b.property_id
          LEFT JOIN users u ON u.id = COALESCE(b.owner_user_id, p.owner_user_id)
          LEFT JOIN property_rooms r ON r.id = b.room_id
          ORDER BY b.created_at DESC LIMIT 500
        `).all().map(row => ({
          ...row,
          created_at_ist: formatIST(row.created_at),
          updated_at_ist: formatIST(row.updated_at || row.created_at),
          status_history: histStmt.all(row.id).map(h => ({ ...h, created_at_ist: formatIST(h.created_at) })),
        }));

        if (propertyFilter) bookings = bookings.filter(b => b.property_id === propertyFilter);
        if (statusFilter) bookings = bookings.filter(b => b.status === statusFilter);
        if (dateFilter) bookings = bookings.filter(b => (b.created_at || '').slice(0, 10) === dateFilter || b.check_in === dateFilter || b.check_out === dateFilter);
        if (q) {
          bookings = bookings.filter(b =>
            b.id.toLowerCase().includes(q) ||
            (b.property_name || '').toLowerCase().includes(q) ||
            `${b.guest_first_name} ${b.guest_last_name}`.toLowerCase().includes(q) ||
            (b.guest_phone || '').toLowerCase().includes(q) ||
            (b.guest_email || '').toLowerCase().includes(q) ||
            (b.property_id || '').toLowerCase().includes(q)
          );
        }
        const props = db.prepare('SELECT id, name FROM properties ORDER BY name ASC').all();
        return sendJson(res, 200, { bookings, properties: props });
      }

      if (method === 'GET' && pathname === '/api/admin/bookings/export') {
        const fmt = (urlObj.searchParams.get('format') || 'csv').toLowerCase();
        const rows = db.prepare(`
          SELECT b.*, p.name AS property_name, u.owner_id AS owner_code, r.space_name AS room_name
          FROM bookings b
          JOIN properties p ON p.id = b.property_id
          LEFT JOIN users u ON u.id = COALESCE(b.owner_user_id, p.owner_user_id)
          LEFT JOIN property_rooms r ON r.id = b.room_id
          ORDER BY b.created_at DESC
        `).all();
        const headers = ['Booking ID', 'Hotel Name', 'Property ID', 'Owner ID', 'Booked At (IST)', 'Guest Name', 'Phone', 'Email', 'City', 'Country', 'Check-in', 'Check-out', 'Total Days', 'Nights', 'Adults', 'Children', 'Rooms', 'Room Type', 'Price/Night', 'Total Amount', 'Commission', 'Message', 'Payment Status', 'Booking Status'];
        const toCols = (r) => [
          r.id, r.property_name, r.property_id, r.owner_code || r.owner_user_id || '', formatIST(r.created_at),
          `${r.guest_first_name} ${r.guest_last_name}`.trim(), r.guest_phone, r.guest_email || '',
          r.guest_city || '', r.guest_country || '', r.check_in, r.check_out, r.total_days || (r.nights + 1), r.nights,
          r.adults, r.children, r.rooms_count, r.room_name || '', r.price_per_night || 0, r.total_amount, r.commission_amount,
          r.special_requests || '', r.payment_status, r.status,
        ];
        const csvCell = (v) => {
          let s = String(v ?? '');
          if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;
          return `"${s.replace(/"/g, '""')}"`;
        };
        if (fmt === 'excel' || fmt === 'xls') {
          const xmlRows = [headers, ...rows.map(toCols)]
            .map(cols => `<Row>${cols.map(c => `<Cell><Data ss:Type="String">${escapeHtml(c)}</Data></Cell>`).join('')}</Row>`).join('');
          const xml = `<?xml version="1.0"?><Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet" xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet"><Worksheet ss:Name="Hotel Bookings"><Table>${xmlRows}</Table></Worksheet></Workbook>`;
          res.writeHead(200, {
            'Content-Type': 'application/vnd.ms-excel; charset=utf-8',
            'Content-Disposition': `attachment; filename="kaysta-hotel-bookings-${now.slice(0, 10)}.xls"`,
          });
          res.end(xml);
          return;
        }
        const csv = [headers.map(csvCell).join(','), ...rows.map(r => toCols(r).map(csvCell).join(','))].join('\r\n');
        res.writeHead(200, {
          'Content-Type': 'text/csv; charset=utf-8',
          'Content-Disposition': `attachment; filename="kaysta-hotel-bookings-${now.slice(0, 10)}.csv"`,
        });
        res.end(csv);
        return;
      }

      const admBkMatch = pathname.match(/^\/api\/admin\/bookings\/([^/]+)\/status$/);
      if (method === 'PUT' && admBkMatch) {
        const bid = decodeURIComponent(admBkMatch[1]);
        const { status, paymentStatus, note } = await readJson(req);
        const bk = db.prepare('SELECT b.*, p.owner_user_id AS prop_owner_id, p.name AS property_name FROM bookings b JOIN properties p ON p.id = b.property_id WHERE b.id = ?').get(bid);
        if (!bk) return sendJson(res, 404, { error: 'Booking not found.' });
        if (status && !BOOKING_STATUSES.includes(status)) {
          return sendJson(res, 400, { error: `Invalid booking status. Allowed: ${BOOKING_STATUSES.join(', ')}` });
        }
        const nextStatus = status || bk.status;
        let nextPay = bk.payment_status;
        if (paymentStatus && ['PAY_AT_PROPERTY', 'PAID', 'REFUNDED'].includes(paymentStatus)) {
          if (nextStatus === 'CANCELLED' && paymentStatus === 'PAID' && bk.payment_status !== 'PAID') {
            return sendJson(res, 400, { error: 'Cannot mark a cancelled unpaid booking as paid.' });
          }
          nextPay = paymentStatus;
        }
        withTransaction(() => {
          db.prepare('UPDATE bookings SET status = ?, payment_status = ?, updated_at = ? WHERE id = ?').run(nextStatus, nextPay, now, bid);
          if (nextStatus !== bk.status || note) {
            recordBookingStatusHistory({ bookingId: bid, oldStatus: bk.status, newStatus: nextStatus, actorUserId: admin.id, actorRole: 'SUPER_ADMIN', note: note || 'Updated by Super Admin' });
          }
          addNotification(bk.prop_owner_id, `Booking ${nextStatus}`, `${bk.property_name} · Ref ${bid} updated by Super Admin to ${nextStatus} (${formatIST(now)}).`);
          logAudit({ actorUserId: admin.id, actorRole: 'SUPER_ADMIN', action: 'ADMIN_BOOKING_UPDATED', entityType: 'booking', entityId: bid, details: { oldStatus: bk.status, nextStatus, nextPay }, ip });
        });
        return sendJson(res, 200, { ok: true, status: nextStatus, paymentStatus: nextPay, updatedAtIst: formatIST(now) });
      }

      /* ---- SUPER ADMIN: CANCELLED BOOKINGS ---- */
      if (method === 'GET' && pathname === '/api/admin/cancelled-bookings') {
        const q = (urlObj.searchParams.get('q') || '').trim().toLowerCase();
        const propFilter = urlObj.searchParams.get('propertyId') || '';
        const dateFilter = urlObj.searchParams.get('date') || '';
        const refFilter = urlObj.searchParams.get('refundStatus') || '';

        let bookings = db.prepare(`
          SELECT b.*, p.name AS property_name, u.owner_id AS owner_code, r.space_name AS room_name
          FROM bookings b
          JOIN properties p ON p.id = b.property_id
          LEFT JOIN users u ON u.id = COALESCE(b.owner_user_id, p.owner_user_id)
          LEFT JOIN property_rooms r ON r.id = b.room_id
          WHERE b.status = 'CANCELLED'
          ORDER BY COALESCE(b.cancelled_at, b.updated_at, b.created_at) DESC
        `).all().map(row => ({
          ...row,
          created_at_ist: formatIST(row.created_at),
          cancelled_at_ist: formatIST(row.cancelled_at || row.updated_at || row.created_at),
        }));

        if (propFilter) bookings = bookings.filter(b => b.property_id === propFilter);
        if (refFilter) bookings = bookings.filter(b => (b.refund_status || 'NONE') === refFilter);
        if (dateFilter) bookings = bookings.filter(b => ((b.cancelled_at || b.updated_at || '').slice(0, 10) === dateFilter));
        if (q) {
          bookings = bookings.filter(b =>
            b.id.toLowerCase().includes(q) ||
            `${b.guest_first_name} ${b.guest_last_name}`.toLowerCase().includes(q) ||
            (b.property_name || '').toLowerCase().includes(q) ||
            (b.guest_phone || '').toLowerCase().includes(q)
          );
        }
        const props = db.prepare('SELECT id, name FROM properties ORDER BY name ASC').all();
        return sendJson(res, 200, { bookings, properties: props });
      }

      if (method === 'GET' && pathname === '/api/admin/cancelled-bookings/export') {
        const fmt = (urlObj.searchParams.get('format') || 'csv').toLowerCase();
        const rows = db.prepare(`
          SELECT b.*, p.name AS property_name, r.space_name AS room_name
          FROM bookings b JOIN properties p ON p.id = b.property_id
          LEFT JOIN property_rooms r ON r.id = b.room_id
          WHERE b.status = 'CANCELLED' ORDER BY COALESCE(b.cancelled_at, b.updated_at) DESC
        `).all();
        const headers = ['Booking ID', 'Hotel Name', 'Guest Name', 'Phone', 'Email', 'Booked At (IST)', 'Cancelled At (IST)', 'Check-in', 'Check-out', 'Nights', 'Rooms', 'Total Amount', 'Cancellation Charge', 'Refund Amount', 'Refund Status', 'Cancelled By', 'Reason'];
        const toCols = (r) => [
          r.id, r.property_name, `${r.guest_first_name} ${r.guest_last_name}`.trim(), r.guest_phone, r.guest_email || '',
          formatIST(r.created_at), formatIST(r.cancelled_at || r.updated_at || r.created_at),
          r.check_in, r.check_out, r.nights, r.rooms_count, r.total_amount, r.cancellation_charge || 0, r.refund_amount || 0,
          r.refund_status || 'NONE', r.cancelled_by || 'ADMIN', r.cancellation_reason || '',
        ];
        if (fmt === 'excel' || fmt === 'xls') {
          const xmlRows = [headers, ...rows.map(toCols)].map(cols => `<Row>${cols.map(c => `<Cell><Data ss:Type="String">${escapeHtml(c)}</Data></Cell>`).join('')}</Row>`).join('');
          const xml = `<?xml version="1.0"?><Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet" xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet"><Worksheet ss:Name="Cancelled Bookings"><Table>${xmlRows}</Table></Worksheet></Workbook>`;
          res.writeHead(200, { 'Content-Type': 'application/vnd.ms-excel; charset=utf-8', 'Content-Disposition': `attachment; filename="kaysta-cancelled-bookings-${now.slice(0, 10)}.xls"` });
          res.end(xml);
          return;
        }
        const csv = [headers.map(csvCell).join(','), ...rows.map(r => toCols(r).map(csvCell).join(','))].join('\r\n');
        res.writeHead(200, { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="kaysta-cancelled-bookings-${now.slice(0, 10)}.csv"` });
        res.end(csv);
        return;
      }

      const refundMatch = pathname.match(/^\/api\/admin\/cancelled-bookings\/([^/]+)\/refund$/);
      if (method === 'PUT' && refundMatch) {
        const bid = decodeURIComponent(refundMatch[1]);
        const { refundStatus } = await readJson(req);
        if (!REFUND_STATUSES.includes(refundStatus)) return sendJson(res, 400, { error: 'Invalid refund status.' });
        const bk = db.prepare('SELECT b.*, p.name AS hotel_name, p.owner_user_id AS prop_owner_id FROM bookings b JOIN properties p ON p.id = b.property_id WHERE b.id = ?').get(bid);
        if (!bk) return sendJson(res, 404, { error: 'Booking not found.' });
        withTransaction(() => {
          const paySt = refundStatus === 'COMPLETED' ? 'REFUNDED' : bk.payment_status;
          db.prepare('UPDATE bookings SET refund_status = ?, payment_status = ?, updated_at = ? WHERE id = ?').run(refundStatus, paySt, now, bid);
          addNotification(bk.prop_owner_id, 'Refund Status Updated', `${bk.hotel_name} · Ref ${bid} refund marked ${refundStatus}.`, { type: 'REFUND_UPDATE', propertyId: bk.property_id, bookingId: bid, linkTab: 'cancelled' });
          if (bk.customer_user_id) {
            addNotification(bk.customer_user_id, 'Refund Status Updated', `Your refund for booking ${bid} at ${bk.hotel_name} is now ${refundStatus}.`, { type: 'REFUND_UPDATE', propertyId: bk.property_id, bookingId: bid });
          }
          logAudit({ actorUserId: admin.id, actorRole: 'SUPER_ADMIN', action: 'REFUND_STATUS_UPDATED', entityType: 'booking', entityId: bid, details: { refundStatus }, ip });
        });
        return sendJson(res, 200, { ok: true, refundStatus });
      }

      /* ---- SUPER ADMIN: CONTACT US ENQUIRIES ---- */
      if (method === 'GET' && pathname === '/api/admin/enquiries') {
        const q = (urlObj.searchParams.get('q') || '').trim().toLowerCase();
        const st = urlObj.searchParams.get('status') || '';
        let rows = db.prepare('SELECT * FROM contact_enquiries ORDER BY created_at DESC').all()
          .map(e => ({ ...e, created_at_ist: formatIST(e.created_at) }));
        const all = db.prepare('SELECT status, is_read FROM contact_enquiries').all();
        if (st) rows = rows.filter(r => r.status === st);
        if (q) {
          rows = rows.filter(r =>
            r.id.toLowerCase().includes(q) ||
            (r.full_name || '').toLowerCase().includes(q) ||
            (r.email || '').toLowerCase().includes(q) ||
            (r.subject || '').toLowerCase().includes(q) ||
            (r.message || '').toLowerCase().includes(q)
          );
        }
        return sendJson(res, 200, {
          enquiries: rows,
          summary: {
            total: all.length,
            unread: all.filter(x => !x.is_read).length,
            newCount: all.filter(x => x.status === 'NEW').length,
            resolved: all.filter(x => x.status === 'RESOLVED').length,
          },
        });
      }

      if (method === 'GET' && pathname === '/api/admin/enquiries/export') {
        const fmt = (urlObj.searchParams.get('format') || 'csv').toLowerCase();
        const rows = db.prepare('SELECT * FROM contact_enquiries ORDER BY created_at DESC').all();
        const headers = ['Enquiry ID', 'Full Name', 'Email', 'Phone', 'Subject', 'Message', 'Status', 'Submitted At (IST)'];
        const toCols = (r) => [r.id, r.full_name, r.email, r.phone || '', r.subject || '', r.message, r.status, formatIST(r.created_at)];
        if (fmt === 'excel' || fmt === 'xls') {
          const xmlRows = [headers, ...rows.map(toCols)].map(cols => `<Row>${cols.map(c => `<Cell><Data ss:Type="String">${escapeHtml(c)}</Data></Cell>`).join('')}</Row>`).join('');
          const xml = `<?xml version="1.0"?><Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet" xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet"><Worksheet ss:Name="Contact Enquiries"><Table>${xmlRows}</Table></Worksheet></Workbook>`;
          res.writeHead(200, { 'Content-Type': 'application/vnd.ms-excel; charset=utf-8', 'Content-Disposition': `attachment; filename="kaysta-enquiries-${now.slice(0, 10)}.xls"` });
          res.end(xml);
          return;
        }
        const csv = [headers.map(csvCell).join(','), ...rows.map(r => toCols(r).map(csvCell).join(','))].join('\r\n');
        res.writeHead(200, { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="kaysta-enquiries-${now.slice(0, 10)}.csv"` });
        res.end(csv);
        return;
      }

      const enqStatusMatch = pathname.match(/^\/api\/admin\/enquiries\/([^/]+)\/status$/);
      if (method === 'PUT' && enqStatusMatch) {
        const eid = decodeURIComponent(enqStatusMatch[1]);
        const { status } = await readJson(req);
        if (!ENQUIRY_STATUSES.includes(status)) return sendJson(res, 400, { error: 'Invalid enquiry status.' });
        const exists = db.prepare('SELECT id FROM contact_enquiries WHERE id = ?').get(eid);
        if (!exists) return sendJson(res, 404, { error: 'Enquiry not found.' });
        db.prepare('UPDATE contact_enquiries SET status = ?, is_read = 1, updated_at = ? WHERE id = ?').run(status, now, eid);
        logAudit({ actorUserId: admin.id, actorRole: 'SUPER_ADMIN', action: `ENQUIRY_${status}`, entityType: 'enquiry', entityId: eid, ip });
        return sendJson(res, 200, { ok: true, status });
      }

      const enqDelMatch = pathname.match(/^\/api\/admin\/enquiries\/([^/]+)$/);
      if (method === 'DELETE' && enqDelMatch) {
        const eid = decodeURIComponent(enqDelMatch[1]);
        db.prepare('DELETE FROM contact_enquiries WHERE id = ?').run(eid);
        logAudit({ actorUserId: admin.id, actorRole: 'SUPER_ADMIN', action: 'ENQUIRY_DELETED', entityType: 'enquiry', entityId: eid, ip });
        return sendJson(res, 200, { ok: true });
      }

      if (method === 'PUT' && pathname === '/api/admin/settings') {
        const b = await readJson(req);
        if (b.defaultCommissionRate !== undefined) {
          setSetting('default_commission_rate', Math.max(0, Math.min(50, Number(b.defaultCommissionRate) || 15)));
        }
        if (b.defaultTaxRate !== undefined) {
          setSetting('default_tax_rate', Math.max(0, Math.min(30, Number(b.defaultTaxRate) || 12)));
        }
        logAudit({ actorUserId: admin.id, actorRole: 'SUPER_ADMIN', action: 'SETTINGS_UPDATED', entityType: 'settings', details: b, ip });
        return sendJson(res, 200, {
          ok: true,
          defaultCommissionRate: Number(getSetting('default_commission_rate', 15)),
          defaultTaxRate: Number(getSetting('default_tax_rate', 12)),
        });
      }

      if (method === 'GET' && pathname === '/api/admin/audit-logs') {
        const logs = db.prepare('SELECT * FROM audit_logs ORDER BY created_at DESC LIMIT 150').all();
        return sendJson(res, 200, { logs });
      }

      /* ---- SUPER ADMIN: ALL EMAIL ADDRESSES ---- */
      if (method === 'GET' && pathname === '/api/admin/emails') {
        const q = (urlObj.searchParams.get('q') || '').trim().toLowerCase();
        const typeFilter = urlObj.searchParams.get('type') || '';
        const consentFilter = urlObj.searchParams.get('consent') || '';
        let rows = db.prepare('SELECT * FROM emails ORDER BY updated_at DESC').all();
        if (typeFilter) rows = rows.filter(r => r.user_type === typeFilter);
        if (consentFilter === 'opted_in') rows = rows.filter(r => r.marketing_consent === 1 && r.unsubscribed === 0);
        if (consentFilter === 'unsubscribed') rows = rows.filter(r => r.unsubscribed === 1);
        if (consentFilter === 'no_consent') rows = rows.filter(r => r.marketing_consent === 0 && r.unsubscribed === 0);
        if (q) {
          rows = rows.filter(r =>
            r.email.toLowerCase().includes(q) ||
            (r.full_name || '').toLowerCase().includes(q) ||
            (r.phone || '').toLowerCase().includes(q) ||
            (r.source || '').toLowerCase().includes(q)
          );
        }
        const allRows = db.prepare('SELECT user_type, marketing_consent, unsubscribed FROM emails').all();
        const summary = {
          total: allRows.length,
          optedIn: allRows.filter(r => r.marketing_consent === 1 && r.unsubscribed === 0).length,
          unsubscribed: allRows.filter(r => r.unsubscribed === 1).length,
          owners: allRows.filter(r => r.user_type === 'Hotel Owner').length,
          customers: allRows.filter(r => r.user_type === 'Customer').length,
          subscribers: allRows.filter(r => r.user_type === 'Subscriber').length,
        };
        return sendJson(res, 200, { emails: rows, summary });
      }

      const emailConsentMatch = pathname.match(/^\/api\/admin\/emails\/([^/]+)\/consent$/);
      if (method === 'PUT' && emailConsentMatch) {
        const eid = decodeURIComponent(emailConsentMatch[1]);
        const b = await readJson(req);
        const row = db.prepare('SELECT * FROM emails WHERE id = ?').get(eid);
        if (!row) return sendJson(res, 404, { error: 'Email record not found.' });
        const unsub = b.unsubscribed ? 1 : 0;
        const consent = unsub ? 0 : (b.marketingConsent ? 1 : 0);
        db.prepare('UPDATE emails SET marketing_consent = ?, unsubscribed = ?, updated_at = ? WHERE id = ?').run(consent, unsub, now, eid);
        if (unsub) {
          db.prepare("UPDATE newsletter_subscribers SET status = 'UNSUBSCRIBED', unsubscribed_at = ? WHERE email = ?").run(now, row.email);
        }
        logAudit({ actorUserId: admin.id, actorRole: 'SUPER_ADMIN', action: 'EMAIL_CONSENT_UPDATED', entityType: 'email', entityId: eid, details: { consent, unsub }, ip });
        return sendJson(res, 200, { ok: true });
      }

      const emailDelMatch = pathname.match(/^\/api\/admin\/emails\/([^/]+)$/);
      if (method === 'DELETE' && emailDelMatch) {
        const eid = decodeURIComponent(emailDelMatch[1]);
        db.prepare('DELETE FROM emails WHERE id = ?').run(eid);
        logAudit({ actorUserId: admin.id, actorRole: 'SUPER_ADMIN', action: 'EMAIL_DELETED', entityType: 'email', entityId: eid, ip });
        return sendJson(res, 200, { ok: true });
      }

      if (method === 'GET' && pathname === '/api/admin/emails/export') {
        const fmt = (urlObj.searchParams.get('format') || 'csv').toLowerCase();
        const rows = db.prepare('SELECT id, full_name, email, phone, user_type, source, marketing_consent, unsubscribed, created_at FROM emails ORDER BY created_at DESC').all();
        const csvCell = (v) => {
          let s = String(v ?? '');
          if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;
          return `"${s.replace(/"/g, '""')}"`;
        };
        if (fmt === 'excel' || fmt === 'xls') {
          const header = ['ID', 'Full Name', 'Email', 'Phone', 'User Type', 'Source', 'Marketing Consent', 'Status', 'Created At'];
          const xmlRows = [header, ...rows.map(r => [r.id, r.full_name, r.email, r.phone, r.user_type, r.source, r.marketing_consent ? 'Opted In' : 'No', r.unsubscribed ? 'Unsubscribed' : 'Active', r.created_at])]
            .map(cols => `<Row>${cols.map(c => `<Cell><Data ss:Type="String">${escapeHtml(c)}</Data></Cell>`).join('')}</Row>`).join('');
          const xml = `<?xml version="1.0"?><Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet" xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet"><Worksheet ss:Name="All Emails"><Table>${xmlRows}</Table></Worksheet></Workbook>`;
          res.writeHead(200, {
            'Content-Type': 'application/vnd.ms-excel; charset=utf-8',
            'Content-Disposition': `attachment; filename="kaysta-all-emails-${now.slice(0, 10)}.xls"`,
          });
          res.end(xml);
          return;
        }
        const csv = [
          ['ID', 'Full Name', 'Email', 'Phone', 'User Type', 'Source', 'Marketing Consent', 'Status', 'Created At'].map(csvCell).join(','),
          ...rows.map(r => [r.id, r.full_name, r.email, r.phone, r.user_type, r.source, r.marketing_consent ? 'Opted In' : 'No', r.unsubscribed ? 'Unsubscribed' : 'Active', r.created_at].map(csvCell).join(',')),
        ].join('\r\n');
        res.writeHead(200, {
          'Content-Type': 'text/csv; charset=utf-8',
          'Content-Disposition': `attachment; filename="kaysta-all-emails-${now.slice(0, 10)}.csv"`,
        });
        res.end(csv);
        return;
      }

      /* ---- SUPER ADMIN: EMAIL SUBSCRIBERS ---- */
      if (method === 'GET' && pathname === '/api/admin/subscribers') {
        const q = (urlObj.searchParams.get('q') || '').trim().toLowerCase();
        const statusFilter = urlObj.searchParams.get('status') || '';
        let rows = db.prepare('SELECT * FROM newsletter_subscribers ORDER BY subscribed_at DESC').all();
        if (statusFilter) rows = rows.filter(r => r.status === statusFilter);
        if (q) rows = rows.filter(r => r.email.toLowerCase().includes(q) || r.id.toLowerCase().includes(q));
        const all = db.prepare('SELECT status FROM newsletter_subscribers').all();
        return sendJson(res, 200, {
          subscribers: rows,
          summary: {
            total: all.length,
            active: all.filter(r => r.status === 'ACTIVE').length,
            unsubscribed: all.filter(r => r.status === 'UNSUBSCRIBED').length,
          },
        });
      }

      const subStatusMatch = pathname.match(/^\/api\/admin\/subscribers\/([^/]+)\/status$/);
      if (method === 'PUT' && subStatusMatch) {
        const sid = decodeURIComponent(subStatusMatch[1]);
        const { status } = await readJson(req);
        if (!['ACTIVE', 'UNSUBSCRIBED'].includes(status)) return sendJson(res, 400, { error: 'Invalid status.' });
        const row = db.prepare('SELECT * FROM newsletter_subscribers WHERE id = ?').get(sid);
        if (!row) return sendJson(res, 404, { error: 'Subscriber not found.' });
        db.prepare('UPDATE newsletter_subscribers SET status = ?, unsubscribed_at = ? WHERE id = ?').run(status, status === 'UNSUBSCRIBED' ? now : null, sid);
        db.prepare('UPDATE emails SET unsubscribed = ?, marketing_consent = ?, updated_at = ? WHERE email = ?').run(status === 'UNSUBSCRIBED' ? 1 : 0, status === 'ACTIVE' ? 1 : 0, now, row.email);
        logAudit({ actorUserId: admin.id, actorRole: 'SUPER_ADMIN', action: `SUBSCRIBER_${status}`, entityType: 'subscriber', entityId: sid, ip });
        return sendJson(res, 200, { ok: true });
      }

      const subDelMatch = pathname.match(/^\/api\/admin\/subscribers\/([^/]+)$/);
      if (method === 'DELETE' && subDelMatch) {
        const sid = decodeURIComponent(subDelMatch[1]);
        db.prepare('DELETE FROM newsletter_subscribers WHERE id = ?').run(sid);
        logAudit({ actorUserId: admin.id, actorRole: 'SUPER_ADMIN', action: 'SUBSCRIBER_DELETED', entityType: 'subscriber', entityId: sid, ip });
        return sendJson(res, 200, { ok: true });
      }

      if (method === 'GET' && pathname === '/api/admin/subscribers/export') {
        const fmt = (urlObj.searchParams.get('format') || 'csv').toLowerCase();
        const rows = db.prepare('SELECT id, email, status, subscribed_at, unsubscribed_at FROM newsletter_subscribers ORDER BY subscribed_at DESC').all();
        const csvCell = (v) => {
          let s = String(v ?? '');
          if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;
          return `"${s.replace(/"/g, '""')}"`;
        };
        if (fmt === 'excel' || fmt === 'xls') {
          const header = ['Subscriber ID', 'Email Address', 'Status', 'Subscribed At', 'Unsubscribed At'];
          const xmlRows = [header, ...rows.map(r => [r.id, r.email, r.status, r.subscribed_at, r.unsubscribed_at || ''])]
            .map(cols => `<Row>${cols.map(c => `<Cell><Data ss:Type="String">${escapeHtml(c)}</Data></Cell>`).join('')}</Row>`).join('');
          const xml = `<?xml version="1.0"?><Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet" xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet"><Worksheet ss:Name="Subscribers"><Table>${xmlRows}</Table></Worksheet></Workbook>`;
          res.writeHead(200, {
            'Content-Type': 'application/vnd.ms-excel; charset=utf-8',
            'Content-Disposition': `attachment; filename="kaysta-subscribers-${now.slice(0, 10)}.xls"`,
          });
          res.end(xml);
          return;
        }
        const csv = [
          ['Subscriber ID', 'Email Address', 'Status', 'Subscribed At', 'Unsubscribed At'].map(csvCell).join(','),
          ...rows.map(r => [r.id, r.email, r.status, r.subscribed_at, r.unsubscribed_at || ''].map(csvCell).join(',')),
        ].join('\r\n');
        res.writeHead(200, {
          'Content-Type': 'text/csv; charset=utf-8',
          'Content-Disposition': `attachment; filename="kaysta-subscribers-${now.slice(0, 10)}.csv"`,
        });
        res.end(csv);
        return;
      }

      /* ---- SUPER ADMIN: PROMOTIONAL / NEWSLETTER CAMPAIGNS ---- */
      if (method === 'GET' && pathname === '/api/admin/campaigns') {
        const campaigns = db.prepare('SELECT * FROM email_campaigns ORDER BY created_at DESC LIMIT 50').all();
        return sendJson(res, 200, { campaigns });
      }

      if (method === 'POST' && pathname === '/api/admin/campaigns/send') {
        const b = await readJson(req);
        const subject = String(b.subject || '').trim();
        const bodyText = String(b.body || '').trim();
        const scope = b.targetScope === 'SUBSCRIBERS' ? 'SUBSCRIBERS' : 'ALL_OPTED_IN';
        if (!subject || !bodyText) return sendJson(res, 400, { error: 'Subject and message body are required.' });

        const recipients = scope === 'SUBSCRIBERS'
          ? db.prepare("SELECT email, unsubscribe_token FROM newsletter_subscribers WHERE status = 'ACTIVE'").all()
          : db.prepare("SELECT email, unsubscribe_token FROM emails WHERE marketing_consent = 1 AND unsubscribed = 0").all();

        const provider = (process.env.EMAIL_PROVIDER || 'console').toLowerCase();
        const fromAddr = process.env.EMAIL_FROM || 'KAYSTA.com <deals@kaysta.com>';
        let deliveredCount = 0;

        for (const rcp of recipients) {
          const unsubUrl = `${SITE_URL}/unsubscribe?token=${encodeURIComponent(rcp.unsubscribe_token)}`;
          const htmlBody = `<div style="font-family:sans-serif;max-width:600px;margin:auto;"><h2>${escapeHtml(subject)}</h2><p style="white-space:pre-line;">${escapeHtml(bodyText)}</p><hr/><p style="font-size:12px;color:#666;">You received this promotional email from KAYSTA.com because you opted in. <a href="${unsubUrl}">Unsubscribe here</a>.</p></div>`;
          if (provider === 'resend' && process.env.RESEND_API_KEY) {
            try {
              const mailRes = await fetch('https://api.resend.com/emails', {
                method: 'POST',
                headers: { Authorization: `Bearer ${process.env.RESEND_API_KEY}`, 'Content-Type': 'application/json' },
                body: JSON.stringify({ from: fromAddr, to: [rcp.email], subject, html: htmlBody }),
              });
              if (mailRes.ok) deliveredCount++;
            } catch {}
          } else {
            console.log(`[KAYSTA EMAIL:${provider}] To=${rcp.email} Subject="${subject}" Unsub=${unsubUrl}`);
            deliveredCount++;
          }
        }

        const campId = generateId('CMP');
        db.prepare(`
          INSERT INTO email_campaigns (id, subject, body, target_scope, recipients_count, provider, sent_by, created_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        `).run(campId, subject, bodyText, scope, deliveredCount, provider, admin.email, now);
        logAudit({ actorUserId: admin.id, actorRole: 'SUPER_ADMIN', action: 'EMAIL_CAMPAIGN_SENT', entityType: 'campaign', entityId: campId, details: { scope, recipients: deliveredCount, provider }, ip });
        return sendJson(res, 200, { ok: true, campaignId: campId, recipientsCount: deliveredCount, provider });
      }

      if (method === 'GET' && pathname === '/api/admin/backup') {
        const tables = ['users', 'properties', 'property_addresses', 'property_rooms', 'property_facilities', 'property_services', 'property_house_rules', 'property_photos', 'property_pricing', 'bookings', 'owner_verifications', 'url_redirects', 'platform_settings', 'audit_logs'];
        const dump = { exportedAt: now };
        for (const t of tables) {
          dump[t] = db.prepare(`SELECT * FROM ${t}`).all().map(row => {
            if (t === 'users') { const { password_hash, ...safe } = row; return safe; }
            return row;
          });
        }
        logAudit({ actorUserId: admin.id, actorRole: 'SUPER_ADMIN', action: 'DATABASE_BACKUP_EXPORTED', entityType: 'system', ip });
        res.writeHead(200, {
          'Content-Type': 'application/json; charset=utf-8',
          'Content-Disposition': `attachment; filename="kaysta-backup-${now.slice(0, 10)}.json"`,
        });
        res.end(JSON.stringify(dump, null, 2));
        return;
      }
    }

    return sendJson(res, 404, { error: 'API endpoint not found.' });
  } catch (err) {
    console.error('[API ERROR]', method, pathname, err);
    return sendJson(res, err.status || 500, { error: err.message || 'Internal server error.' });
  }
}

/* --------------------------------------------------------------------------
   SSR SEO Injection for Dynamic Public Property Pages (/:citySlug/:slug)
   -------------------------------------------------------------------------- */
function servePublicPropertyPage(res, citySlug, slug) {
  const cleanCity = slugify(citySlug);
  const cleanSlug = slugify(slug);

  // Check 301 permanent redirect for old URLs first
  const redirect = db.prepare('SELECT new_city_slug, new_slug FROM url_redirects WHERE old_city_slug = ? AND old_slug = ?').get(cleanCity, cleanSlug);
  if (redirect) {
    res.writeHead(301, { Location: `/${redirect.new_city_slug}/${redirect.new_slug}` });
    res.end();
    return;
  }

  const row = db.prepare("SELECT id FROM properties WHERE city_slug = ? AND slug = ? AND status = 'APPROVED'").get(cleanCity, cleanSlug);
  const htmlPath = path.join(ROOT_DIR, 'property.html');
  if (!fs.existsSync(htmlPath)) return sendText(res, 500, 'property.html template missing');
  let html = fs.readFileSync(htmlPath, 'utf8');

  if (!row) {
    res.writeHead(404, { 'Content-Type': 'text/html; charset=utf-8' });
    html = html.replace('<title>Property | KAYSTA.com</title>', '<title>Property Not Found | KAYSTA.com</title>');
    res.end(html);
    return;
  }

  const prop = hydratePropertyFull(row.id, { includePrivate: false });
  const title = `${prop.name} in ${prop.address?.city || cleanCity} | KAYSTA.com`;
  const desc = (prop.description || `Book ${prop.name} on KAYSTA.com at best prices with instant confirmation.`).slice(0, 160);
  const canonical = `${SITE_URL}/${prop.city_slug}/${prop.slug}`;
  const ogImage = prop.cover_photo ? `${SITE_URL}${prop.cover_photo}` : '';

  html = html
    .replace('<title>Property | KAYSTA.com</title>', `<title>${escapeHtml(title)}</title>`)
    .replace('<!--SEO_META-->', `
      <meta name="description" content="${escapeHtml(desc)}" />
      <link rel="canonical" href="${escapeHtml(canonical)}" />
      <meta property="og:title" content="${escapeHtml(title)}" />
      <meta property="og:description" content="${escapeHtml(desc)}" />
      <meta property="og:url" content="${escapeHtml(canonical)}" />
      ${ogImage ? `<meta property="og:image" content="${escapeHtml(ogImage)}" />` : ''}
    `);

  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
  res.end(html);
}

/* --------------------------------------------------------------------------
   Main HTTP Router
   -------------------------------------------------------------------------- */
const server = http.createServer(async (req, res) => {
  const urlObj = new URL(req.url, `http://${req.headers.host || `${HOST}:${PORT}`}`);
  const pathname = decodeURIComponent(urlObj.pathname);

  // API endpoints
  if (pathname.startsWith('/api/')) {
    return handleApi(req, res, pathname, urlObj);
  }

  // One-click Public Unsubscribe Endpoint (updates both tables!)
  if (pathname === '/unsubscribe') {
    const token = String(urlObj.searchParams.get('token') || '').trim();
    const nowStr = new Date().toISOString();
    let unsubEmail = null;
    const sub = db.prepare('SELECT * FROM newsletter_subscribers WHERE unsubscribe_token = ?').get(token);
    if (sub) {
      unsubEmail = sub.email;
      db.prepare("UPDATE newsletter_subscribers SET status = 'UNSUBSCRIBED', unsubscribed_at = ? WHERE id = ?").run(nowStr, sub.id);
    }
    const eml = db.prepare('SELECT * FROM emails WHERE unsubscribe_token = ? OR email = ?').get(token, unsubEmail || '');
    if (eml) {
      unsubEmail = eml.email;
      db.prepare('UPDATE emails SET unsubscribed = 1, marketing_consent = 0, updated_at = ? WHERE id = ?').run(nowStr, eml.id);
    }
    const msg = unsubEmail
      ? `<strong>${escapeHtml(unsubEmail)}</strong> has been unsubscribed from KAYSTA.com promotional emails and newsletters.`
      : 'Invalid or expired unsubscribe link.';
    return sendText(res, unsubEmail ? 200 : 404, `<!DOCTYPE html><html><head><title>Unsubscribe | KAYSTA.com</title><meta name="viewport" content="width=device-width,initial-scale=1"/></head><body style="margin:0;background:#050505;color:#fff;font-family:-apple-system,Segoe UI,Roboto,sans-serif;display:flex;min-height:100vh;align-items:center;justify-content:center;padding:20px;"><div style="background:#111;border:1px solid #ffc400;border-radius:12px;max-width:460px;padding:32px;text-align:center;"><h1 style="color:#ffc400;margin-top:0;">KAYSTA.com</h1><p style="line-height:1.6;color:#e5e5e5;">${msg}</p><a href="/" style="display:inline-block;margin-top:16px;padding:10px 22px;background:#ffc400;color:#050505;border-radius:6px;font-weight:700;text-decoration:none;">Return to KAYSTA.com</a></div></body></html>`, 'text/html; charset=utf-8');
  }

  // XML Sitemap
  if (pathname === '/sitemap.xml') {
    const props = db.prepare("SELECT city_slug, slug, updated_at FROM properties WHERE status = 'APPROVED' AND city_slug IS NOT NULL AND slug IS NOT NULL").all();
    const urls = [
      { loc: `${SITE_URL}/`, lastmod: new Date().toISOString().slice(0, 10) },
      { loc: `${SITE_URL}/list-your-property`, lastmod: new Date().toISOString().slice(0, 10) },
      ...props.map(p => ({ loc: `${SITE_URL}/${p.city_slug}/${p.slug}`, lastmod: (p.updated_at || new Date().toISOString()).slice(0, 10) })),
    ];
    const xml = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.map(u => `  <url><loc>${escapeHtml(u.loc)}</loc><lastmod>${u.lastmod}</lastmod></url>`).join('\n')}\n</urlset>`;
    return sendText(res, 200, xml, 'application/xml; charset=utf-8');
  }

  // robots.txt
  if (pathname === '/robots.txt') {
    return sendText(res, 200, `User-agent: *\nAllow: /\nDisallow: /hotel-admin/\nDisallow: /super-admin\nDisallow: /api/\nSitemap: ${SITE_URL}/sitemap.xml\n`);
  }

  // Uploaded photos (safe traversal protection)
  if (pathname.startsWith('/uploads/')) {
    const safeRel = pathname.replace(/^\/uploads\//, '').replace(/\.\./g, '');
    const target = path.join(UPLOADS_DIR, safeRel);
    if (!target.startsWith(UPLOADS_DIR)) return sendText(res, 403, 'Forbidden');
    return sendFile(res, target);
  }

  // Shared Partner / Owner Portal SPA routes (ONE shared login + ONE shared dashboard!)
  if (
    pathname === '/list-your-property' ||
    pathname === '/hotel-admin' ||
    pathname === '/hotel-admin/' ||
    pathname === '/hotel-admin/register' ||
    pathname === '/hotel-admin/login' ||
    pathname === '/hotel-admin/forgot-password' ||
    pathname === '/hotel-admin/dashboard' ||
    pathname === '/hotel-admin/properties'
  ) {
    return sendFile(res, path.join(ROOT_DIR, 'partner.html'));
  }

  // Super Admin Portal (strict no-cache headers prevent Back/history exposure)
  if (pathname === '/super-admin' || pathname === '/super-admin/') {
    const htmlPath = path.join(ROOT_DIR, 'super-admin.html');
    if (!fs.existsSync(htmlPath)) return sendText(res, 404, 'Not found');
    res.writeHead(200, {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-store, no-cache, must-revalidate, proxy-revalidate, max-age=0',
      'Pragma': 'no-cache',
      'Expires': '0',
      'X-Frame-Options': 'DENY',
    });
    fs.createReadStream(htmlPath).pipe(res);
    return;
  }

  // Root storefront (existing KAYSTA.com Booking.com clone preserved!)
  if (pathname === '/' || pathname === '/index.html') {
    return sendFile(res, path.join(ROOT_DIR, 'index.html'));
  }

  // Static files in project root (`styles.css`, `app.js`, `data.js`, `assets/*`, etc.)
  const cleanRel = pathname.replace(/^\/+/, '').replace(/\.\./g, '');
  const staticPath = path.join(ROOT_DIR, cleanRel);
  if (staticPath.startsWith(ROOT_DIR) && fs.existsSync(staticPath) && fs.statSync(staticPath).isFile() && !cleanRel.startsWith('server/') && cleanRel !== 'server' && !cleanRel.startsWith('data/') && cleanRel !== 'data' && !cleanRel.startsWith('.env')) {
    return sendFile(res, staticPath);
  }

  // Dynamic Public Property URL: /:citySlug/:propertySlug
  const dynMatch = pathname.match(/^\/([a-zA-Z0-9-]+)\/([a-zA-Z0-9-]+)\/?$/);
  if (dynMatch && !RESERVED_SLUGS.has(dynMatch[1].toLowerCase())) {
    return servePublicPropertyPage(res, dynMatch[1], dynMatch[2]);
  }

  return sendText(res, 404, 'Page not found');
});

server.listen(PORT, HOST, () => {
  console.log(`KAYSTA.com full-stack server running on ${SITE_URL}`);
  console.log(`  Storefront:          ${SITE_URL}/`);
  console.log(`  List Your Property:  ${SITE_URL}/list-your-property`);
  console.log(`  Shared Owner Login:  ${SITE_URL}/hotel-admin/login`);
  console.log(`  Shared Owner Portal: ${SITE_URL}/hotel-admin/dashboard`);
  console.log(`  Super Admin Panel:   ${SITE_URL}/super-admin`);
  console.log(`  Sample Live URL:     ${SITE_URL}/udaipur/meera-palace`);
});
