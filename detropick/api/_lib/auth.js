// api/_lib/auth.js
//
// Server-only authentication helpers for the DetroPick admin dashboard.
// This file is never sent to the browser — everything here runs inside
// Vercel serverless functions. (Files/folders prefixed with "_" are not
// deployed as routable functions by Vercel, only as importable modules.)
//
// Design:
//  - There is exactly one administrator account. The username is a plain
//    constant; the password is never stored as plaintext anywhere in this
//    codebase — only a salted scrypt hash of it is. The real password is
//    checked by re-hashing the login attempt with the same salt and doing
//    a constant-time comparison.
//  - A successful login gets a signed, expiring session token delivered
//    as an HttpOnly cookie. The browser can never read the token (so it
//    can't be stolen via XSS), and every protected API route verifies the
//    signature + expiry on every request — nothing is "trusted" just
//    because a request came from a browser that has visited /admin before.
//
// Overriding the built-in account:
//   The password can now be changed from the dashboard itself (Settings ->
//   Change password) — that's the normal way to do it day to day. Once
//   changed, the new salted hash lives in Vercel KV, not in this file.
//   The constants below are only the *first-run default*, used until a
//   password change has ever been saved. You can also set these in Vercel
//   Project Settings -> Environment Variables to change the starting
//   defaults (has no effect after the first in-dashboard password change):
//     ADMIN_USERNAME        e.g. Jomasis
//     ADMIN_PASSWORD_HASH   scrypt hash (hex) — see scryptSync below
//     ADMIN_PASSWORD_SALT   the salt (hex) used to produce that hash
//     SESSION_SECRET        any long random string, used to sign sessions
//   Setting your own SESSION_SECRET is the single most important one —
//   it's what actually protects session tokens from being forged.

const crypto = require("crypto");

const DEFAULT_USERNAME = "Jomasis";
// This default was rotated on 2026-07-24 because the previous default
// password had been written in plaintext in a comment here, meaning it
// must be treated as compromised. Do not put the plaintext password in a
// comment (or anywhere else in source control) ever again — only the
// scrypt hash belongs here. This is only the first-run default; after
// any in-dashboard password change, the live credentials come from KV
// instead (see getCredentials below). Change this default immediately
// via Settings -> Change password, or by setting ADMIN_PASSWORD_HASH /
// ADMIN_PASSWORD_SALT in Vercel env vars.
const DEFAULT_SALT = "863f501119413c3c593aee2de28e314b";
const DEFAULT_HASH =
  "267ae42be6b381dcc8b8d8d47cec49e79dc7e4f9f17855818fedc3fe5462e10098a36c4c8f17e063fce2b6f18dc640d5e88d6ec8596215adc2c71a58b475b26d";

// Insecure only in the sense that it's public (it's in this file) — used
// solely as a last-resort fallback so the dashboard isn't dead on arrival
// before a real SESSION_SECRET is configured. Set SESSION_SECRET in your
// Vercel project as soon as possible; sessions signed with the fallback
// are forgeable by anyone who has read this source file.
const FALLBACK_SESSION_SECRET = "detropick-fallback-session-secret-please-override-in-vercel-env";

const SESSION_COOKIE = "detropick_session";
const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days
const MAX_LOGIN_ATTEMPTS = 5;
const LOGIN_WINDOW_SECONDS = 15 * 60; // 15 minutes
const LOCKOUT_SECONDS = 15 * 60; // 15 minutes
const CREDENTIALS_KV_KEY = "detropick:admin-credentials";
const MIN_PASSWORD_LENGTH = 8;
// How long a successful IP+User-Agent combination is remembered as a
// "known device" before it would need to prove itself again. Refreshed
// on every successful login, so an admin who logs in regularly never
// sees it expire in practice.
const KNOWN_DEVICE_TTL_SECONDS = 180 * 24 * 60 * 60; // ~180 days

function getSessionSecret() {
  return process.env.SESSION_SECRET || process.env.ADMIN_SECRET || FALLBACK_SESSION_SECRET;
}

function defaultCredentials() {
  return {
    username: process.env.ADMIN_USERNAME || DEFAULT_USERNAME,
    salt: process.env.ADMIN_PASSWORD_SALT || DEFAULT_SALT,
    hash: process.env.ADMIN_PASSWORD_HASH || DEFAULT_HASH
  };
}

// Reads the live admin username/salt/hash from KV, falling back to the
// code/env defaults if a password has never been changed from the
// dashboard yet (or if KV is briefly unreachable).
async function getCredentials(kv) {
  try {
    const stored = await kv.get(CREDENTIALS_KV_KEY);
    if (stored && stored.username && stored.salt && stored.hash) return stored;
  } catch (err) { /* fall through to defaults */ }
  return defaultCredentials();
}

function timingSafeEqual(a, b) {
  const bufA = Buffer.from(String(a || ""));
  const bufB = Buffer.from(String(b || ""));
  if (bufA.length !== bufB.length) {
    // Still run a comparison so failure timing doesn't leak length.
    crypto.timingSafeEqual(bufA, bufA);
    return false;
  }
  return crypto.timingSafeEqual(bufA, bufB);
}

function hashPassword(password, salt) {
  return crypto.scryptSync(password, salt, 64).toString("hex");
}

async function verifyCredentials(kv, username, password) {
  if (typeof username !== "string" || typeof password !== "string" || !username || !password) {
    return false;
  }
  const creds = await getCredentials(kv);
  if (!timingSafeEqual(username, creds.username)) {
    // Still hash the password so a wrong username doesn't return faster
    // than a wrong password (avoids leaking username validity via timing).
    hashPassword(password, creds.salt);
    return false;
  }
  const candidateHash = hashPassword(password, creds.salt);
  return timingSafeEqual(candidateHash, creds.hash);
}

// changePassword(kv, username, currentPassword, newPassword)
// Re-verifies the current password server-side (never trust the client's
// say-so that it already checked), then writes a freshly salted hash of
// the new password to KV. Keeps the same username unless a new one is
// also provided.
async function changePassword(kv, username, currentPassword, newPassword, newUsername) {
  if (typeof newPassword !== "string" || newPassword.length < MIN_PASSWORD_LENGTH) {
    return { ok: false, status: 400, error: `New password must be at least ${MIN_PASSWORD_LENGTH} characters.` };
  }
  const validCurrent = await verifyCredentials(kv, username, currentPassword);
  if (!validCurrent) {
    return { ok: false, status: 401, error: "Current password is incorrect." };
  }
  const salt = crypto.randomBytes(16).toString("hex");
  const hash = hashPassword(newPassword, salt);
  const nextUsername = (typeof newUsername === "string" && newUsername.trim()) ? newUsername.trim() : username;
  try {
    await kv.set(CREDENTIALS_KV_KEY, { username: nextUsername, salt, hash });
  } catch (err) {
    return { ok: false, status: 500, error: "Could not save the new password. Please try again." };
  }
  return { ok: true, username: nextUsername };
}

function base64url(input) {
  return Buffer.from(input).toString("base64url");
}

function fromBase64url(input) {
  return Buffer.from(input, "base64url").toString("utf8");
}

function sign(payloadStr) {
  return crypto.createHmac("sha256", getSessionSecret()).update(payloadStr).digest("base64url");
}

function createSessionToken(username) {
  const payload = { u: username, iat: Date.now(), exp: Date.now() + SESSION_TTL_MS };
  const payloadStr = base64url(JSON.stringify(payload));
  const signature = sign(payloadStr);
  return `${payloadStr}.${signature}`;
}

function verifySessionToken(token) {
  if (!token || typeof token !== "string" || token.indexOf(".") === -1) return null;
  const [payloadStr, signature] = token.split(".");
  const expectedSignature = sign(payloadStr);
  if (!timingSafeEqual(signature, expectedSignature)) return null;
  let payload;
  try {
    payload = JSON.parse(fromBase64url(payloadStr));
  } catch (err) {
    return null;
  }
  if (!payload || typeof payload.exp !== "number" || Date.now() > payload.exp) return null;
  return payload;
}

function parseCookies(req) {
  const header = (req.headers && req.headers.cookie) || "";
  const out = {};
  header.split(";").forEach((part) => {
    const idx = part.indexOf("=");
    if (idx === -1) return;
    const key = part.slice(0, idx).trim();
    const value = part.slice(idx + 1).trim();
    if (key) out[key] = decodeURIComponent(value);
  });
  return out;
}

function isSecureRequest(req) {
  // Vercel terminates TLS in front of the function, so req itself is
  // always plain HTTP; the forwarded-proto header tells us the real
  // scheme the visitor used. Falls back to true (safer default).
  const proto = req.headers && req.headers["x-forwarded-proto"];
  if (!proto) return true;
  return proto.split(",")[0].trim() === "https";
}

function buildSessionCookie(req, token) {
  const secure = isSecureRequest(req) ? " Secure;" : "";
  return `${SESSION_COOKIE}=${encodeURIComponent(token)}; Path=/; HttpOnly;${secure} SameSite=Strict; Max-Age=${Math.floor(SESSION_TTL_MS / 1000)}`;
}

function buildClearCookie(req) {
  const secure = isSecureRequest(req) ? " Secure;" : "";
  return `${SESSION_COOKIE}=; Path=/; HttpOnly;${secure} SameSite=Strict; Max-Age=0`;
}

// requireAuth(req) -> { ok: true, user } | { ok: false, status, error }
// Session-cookie auth is the only accepted method for protected writes —
// there is no header-based shared-secret bypass anymore.
function requireAuth(req) {
  const cookies = parseCookies(req);
  const token = cookies[SESSION_COOKIE];
  const payload = token ? verifySessionToken(token) : null;
  if (!payload) {
    return { ok: false, status: 401, error: "Not authenticated. Please log in again." };
  }
  return { ok: true, user: payload.u };
}

// ------------------------------------------------------------------
// Brute-force protection, backed by Vercel KV. Two keys per IP:
//   - an "attempts" counter with a rolling 15-minute TTL
//   - a "lockout" flag, set only once the counter hits the threshold,
//     with its own fixed 15-minute TTL
// Keeping them separate (rather than one counter you compare to a
// threshold every time) means the lockout doesn't reset or extend itself
// if more requests keep arriving while it's active, and it lets the
// caller tell a *brand-new* lockout apart from "still locked from
// before" so the Activity Log gets exactly one lockout entry per
// incident instead of one per blocked retry.
//
// Best-effort throughout: if KV isn't reachable, login still works,
// just without the extra protection — logging in should never be
// hard-broken by the rate limiter's own storage.
// ------------------------------------------------------------------
function rateLimitKeys(ip) {
  const safeIp = ip || "unknown";
  return {
    attemptsKey: `detropick:login-attempts:${safeIp}`,
    lockoutKey: `detropick:login-lockout:${safeIp}`
  };
}

async function checkRateLimit(kv, ip) {
  const keys = rateLimitKeys(ip);
  try {
    const locked = await kv.get(keys.lockoutKey);
    if (locked) {
      return { allowed: false, ...keys };
    }
    return { allowed: true, ...keys };
  } catch (err) {
    return { allowed: true, attemptsKey: null, lockoutKey: null };
  }
}

// Records one failed attempt and returns whether this call is the one
// that *just* crossed the threshold (i.e. a brand-new lockout, worth
// logging/announcing) as opposed to a failure that happened while
// already unlocked and still under the limit.
async function recordFailedAttempt(kv, keys) {
  if (!keys || !keys.attemptsKey) return { lockedOut: false };
  try {
    const attempts = ((await kv.get(keys.attemptsKey)) || 0) + 1;
    await kv.set(keys.attemptsKey, attempts, { ex: LOGIN_WINDOW_SECONDS });
    if (attempts >= MAX_LOGIN_ATTEMPTS) {
      await kv.set(keys.lockoutKey, true, { ex: LOCKOUT_SECONDS });
      return { lockedOut: true };
    }
    return { lockedOut: false };
  } catch (err) {
    return { lockedOut: false }; // best-effort only
  }
}

async function clearFailedAttempts(kv, keys) {
  if (!keys) return;
  try {
    if (keys.attemptsKey) await kv.del(keys.attemptsKey);
    if (keys.lockoutKey) await kv.del(keys.lockoutKey);
  } catch (err) { /* best-effort only */ }
}

// ------------------------------------------------------------------
// Known-device detection: a device is "known" once its IP+User-Agent
// combination has ever completed a successful login. The fingerprint is
// a hash (see deviceInfo.js), not the raw IP/UA, so the KV keys
// themselves don't double as a plaintext device log.
// ------------------------------------------------------------------
function knownDeviceKey(fingerprint) {
  return `detropick:known-device:${fingerprint}`;
}

async function isKnownDevice(kv, fingerprint) {
  try {
    return !!(await kv.get(knownDeviceKey(fingerprint)));
  } catch (err) {
    return false; // best-effort: an unreachable KV just means "treat as new"
  }
}

async function markDeviceKnown(kv, fingerprint) {
  try {
    await kv.set(knownDeviceKey(fingerprint), true, { ex: KNOWN_DEVICE_TTL_SECONDS });
  } catch (err) { /* best-effort only */ }
}

function getClientIp(req) {
  const fwd = req.headers && req.headers["x-forwarded-for"];
  if (fwd) return fwd.split(",")[0].trim();
  return (req.socket && req.socket.remoteAddress) || "unknown";
}

module.exports = {
  verifyCredentials,
  changePassword,
  createSessionToken,
  verifySessionToken,
  parseCookies,
  buildSessionCookie,
  buildClearCookie,
  requireAuth,
  checkRateLimit,
  recordFailedAttempt,
  clearFailedAttempts,
  isKnownDevice,
  markDeviceKnown,
  getClientIp,
  SESSION_COOKIE
};
