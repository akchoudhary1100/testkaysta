/* ==========================================================================
   KAYSTA.com — Security, Password Hashing, Rate Limiting & Validation
   Zero-dependency cryptographic helpers using Node.js built-in `crypto`.
   ========================================================================== */

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

function loadEnvFile(envPath) {
  if (!fs.existsSync(envPath)) return;
  const lines = fs.readFileSync(envPath, 'utf8').split(/\r?\n/);
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eqIdx = trimmed.indexOf('=');
    if (eqIdx === -1) continue;
    const key = trimmed.slice(0, eqIdx).trim();
    let val = trimmed.slice(eqIdx + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    if (process.env[key] === undefined) {
      process.env[key] = val;
    }
  }
}

loadEnvFile(path.join(__dirname, '..', '.env'));

/* Password Hashing — scrypt with unique 16-byte random salt */
function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(String(password), salt, 64).toString('hex');
  return `${salt}:${hash}`;
}

function verifyPassword(password, stored) {
  if (!stored || !stored.includes(':')) return false;
  const [salt, keyHex] = stored.split(':');
  const keyBuf = Buffer.from(keyHex, 'hex');
  const derived = crypto.scryptSync(String(password), salt, 64);
  if (keyBuf.length !== derived.length) return false;
  return crypto.timingSafeEqual(keyBuf, derived);
}

/* Password Policy: min 10 chars, uppercase, lowercase, number */
function validatePassword(password) {
  const p = String(password || '');
  const errors = [];
  if (p.length < 10) errors.push('Minimum 10 characters required');
  if (!/[A-Z]/.test(p)) errors.push('At least one uppercase letter required');
  if (!/[a-z]/.test(p)) errors.push('At least one lowercase letter required');
  if (!/[0-9]/.test(p)) errors.push('At least one number required');
  let score = 0;
  if (p.length >= 10) score++;
  if (p.length >= 14) score++;
  if (/[A-Z]/.test(p) && /[a-z]/.test(p)) score++;
  if (/[0-9]/.test(p)) score++;
  if (/[^A-Za-z0-9]/.test(p)) score++;
  const strength = score >= 4 ? 'Strong' : score >= 3 ? 'Good' : score >= 2 ? 'Fair' : 'Weak';
  return { valid: errors.length === 0, errors, strength, score };
}

/* Tokens & Unique IDs */
function generateToken(bytes = 32) {
  return crypto.randomBytes(bytes).toString('hex');
}

function hashToken(val) {
  return crypto.createHash('sha256').update(String(val)).digest('hex');
}

function generateId(prefix = 'ID') {
  const rand = crypto.randomBytes(4).toString('hex').toUpperCase();
  return `${prefix}-${rand}`;
}

/* Slugification & Reserved Routes */
const RESERVED_SLUGS = new Set([
  'api', 'assets', 'uploads', 'data', 'server',
  'list-your-property', 'hotel-admin', 'super-admin', 'admin',
  'login', 'register', 'dashboard', 'search', 'bookings',
  'account', 'profile', 'settings', 'about', 'contact',
  'privacy', 'terms', 'help', 'support', 'sitemap', 'sitemap.xml',
  'robots.txt', 'favicon.ico', 'flights', 'cars', 'attractions', 'taxis',
  'packages', 'stays', 'properties', 'property', 'owner', 'partner',
]);

function slugify(input) {
  return String(input || '')
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9\s-]/g, '')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-+|-+$/g, '');
}

function isValidSlug(slug) {
  return /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug) && slug.length >= 2 && slug.length <= 80;
}

function isValidEmail(email) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(String(email || '').trim());
}

function normalizePhone(phone, code = '+91') {
  const digits = String(phone || '').replace(/\D/g, '');
  const cleanCode = String(code || '+91').trim().startsWith('+') ? String(code).trim() : `+${String(code).replace(/\D/g, '')}`;
  return { code: cleanCode, digits, e164: `${cleanCode}${digits}`, valid: digits.length >= 7 && digits.length <= 15 };
}

function isValidPinCode(pin) {
  return /^[1-9][0-9]{5}$/.test(String(pin || '').trim());
}

function isValidMapsUrl(url) {
  if (!url) return false;
  try {
    const parsed = new URL(String(url).trim());
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return false;
    return /google\.|goo\.gl|maps\.app\.goo\.gl/i.test(parsed.hostname);
  } catch {
    return false;
  }
}

/* Cookie Parsing */
function parseCookies(header) {
  const out = {};
  if (!header) return out;
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    const val = decodeURIComponent(part.slice(idx + 1).trim());
    out[key] = val;
  }
  return out;
}

/* Sliding-Window Rate Limiter (in-memory per IP + bucket) */
const rateBuckets = new Map();
function checkRateLimit(key, maxRequests = 20, windowMs = 60_000) {
  const now = Date.now();
  let bucket = rateBuckets.get(key);
  if (!bucket) {
    bucket = [];
    rateBuckets.set(key, bucket);
  }
  while (bucket.length && now - bucket[0] > windowMs) {
    bucket.shift();
  }
  if (bucket.length >= maxRequests) {
    return false;
  }
  bucket.push(now);
  return true;
}

/* Periodic cleanup of expired rate-limit entries */
setInterval(() => {
  const now = Date.now();
  for (const [k, arr] of rateBuckets.entries()) {
    while (arr.length && now - arr[0] > 300_000) arr.shift();
    if (!arr.length) rateBuckets.delete(k);
  }
}, 60_000).unref();

/* Escape HTML for SEO SSR templates */
function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

module.exports = {
  hashPassword,
  verifyPassword,
  validatePassword,
  generateToken,
  hashToken,
  generateId,
  RESERVED_SLUGS,
  slugify,
  isValidSlug,
  isValidEmail,
  normalizePhone,
  isValidPinCode,
  isValidMapsUrl,
  parseCookies,
  checkRateLimit,
  escapeHtml,
};
