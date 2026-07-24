// api/auth.js
//
// Server-verified admin login for the DetroPick dashboard.
//
// POST   -> { username, password } in body. On success, sets an HttpOnly,
//           signed session cookie and returns { ok: true }. The password
//           is checked entirely on the server against a salted hash —
//           it is never compared or stored in browser JavaScript.
// GET    -> checks whether the request's session cookie is currently
//           valid. Used on page load to decide whether to show the
//           dashboard or the login screen (the cookie itself can't be
//           read by client JS, so this is the only way to ask).
// PATCH  -> { currentPassword, newPassword, newUsername? } in body.
//           Changes the admin password (and optionally the username).
//           Requires an active session AND the correct current password —
//           losing your session cookie is not enough to change it, and
//           neither is guessing; both are required. On success, saves the
//           new salted hash to KV and immediately re-issues a fresh
//           session cookie under the (possibly new) username.
// DELETE -> logs out by clearing the session cookie.
//
// Storage: Vercel KV holds the live admin credentials once they've ever
// been changed from the dashboard (see api/_lib/auth.js), plus best-effort
// login rate limiting. Nothing here is ever sent to or trusted from the
// browser except the signed session cookie.

const { kv } = require("@vercel/kv");
const {
  verifyCredentials,
  changePassword,
  createSessionToken,
  buildSessionCookie,
  buildClearCookie,
  requireAuth,
  checkRateLimit,
  recordFailedAttempt,
  clearFailedAttempts,
  isKnownDevice,
  markDeviceKnown,
  getClientIp
} = require("./_lib/auth");
const { logActivity } = require("./_lib/activityLog");
const { getGeo, parseUserAgent, deviceFingerprint } = require("./_lib/deviceInfo");

// Gathers everything the Activity Log's auth-audit columns need from one
// request. Best-effort by construction (every piece already falls back
// to "Unknown"/empty on its own) — this never throws and never blocks
// the actual authentication flow it's describing.
function authContext(req) {
  const ip = getClientIp(req);
  const userAgent = (req.headers && req.headers["user-agent"]) || "";
  const geo = getGeo(req);
  const device = parseUserAgent(userAgent);
  const fingerprint = deviceFingerprint(ip, userAgent);
  return { ip, userAgent, geo, device, fingerprint };
}

module.exports = async function handler(req, res) {
  if (req.method === "GET") {
    const auth = requireAuth(req);
    res.setHeader("Cache-Control", "no-store");
    return res.status(200).json({ authenticated: auth.ok, user: auth.ok ? auth.user : null });
  }

  if (req.method === "POST") {
    const ctx = authContext(req);
    const logFields = {
      ip: ctx.ip,
      country: ctx.geo.country,
      region: ctx.geo.region,
      city: ctx.geo.city,
      browser: ctx.device.browser,
      os: ctx.device.os,
      deviceType: ctx.device.deviceType,
      userAgent: ctx.userAgent
    };

    const rate = await checkRateLimit(kv, ctx.ip);
    if (!rate.allowed) {
      // Already locked out from an earlier attempt in this window — the
      // lockout itself was logged once, when it was first triggered
      // below, so we don't log again for every retry while it's active.
      return res.status(429).json({ error: "Too many failed login attempts. Please try again in a few minutes." });
    }

    const { username, password } = req.body || {};
    const valid = await verifyCredentials(kv, username, password);
    if (!valid) {
      const known = await isKnownDevice(kv, ctx.fingerprint);
      const { lockedOut } = await recordFailedAttempt(kv, rate);
      await logActivity({
        module: "Authentication",
        actionType: "Failed Login Attempt",
        description: `Failed login attempt for username "${String(username || "").slice(0, 100)}".`,
        status: "Failed",
        deviceStatus: known ? "Known Device" : "New Device",
        ...logFields
      });

      if (lockedOut) {
        await logActivity({
          module: "Authentication",
          actionType: "Temporary IP Lockout",
          description: "IP temporarily blocked after repeated failed logins.",
          status: "Failed",
          deviceStatus: known ? "Known Device" : "New Device",
          ...logFields
        });
        return res.status(429).json({ error: "Too many failed login attempts. This IP is temporarily locked out — please try again in 15 minutes." });
      }

      return res.status(401).json({ error: "Invalid username or password." });
    }

    const known = await isKnownDevice(kv, ctx.fingerprint);
    await markDeviceKnown(kv, ctx.fingerprint);
    await clearFailedAttempts(kv, rate);
    const token = createSessionToken(username);
    res.setHeader("Set-Cookie", buildSessionCookie(req, token));
    await logActivity({
      module: "Authentication",
      actionType: "Admin Login",
      description: known ? "Admin Login from a known device." : "Admin Login from a new device.",
      status: "Success",
      deviceStatus: known ? "Known Device" : "New Device",
      ...logFields
    });
    return res.status(200).json({ ok: true });
  }

  if (req.method === "PATCH") {
    const auth = requireAuth(req);
    if (!auth.ok) {
      return res.status(auth.status).json({ error: auth.error });
    }

    const { currentPassword, newPassword, newUsername } = req.body || {};
    if (!currentPassword || !newPassword) {
      return res.status(400).json({ error: "Current password and new password are both required." });
    }

    const result = await changePassword(kv, auth.user, currentPassword, newPassword, newUsername);
    if (!result.ok) {
      return res.status(result.status).json({ error: result.error });
    }

    // Re-issue the session under the (possibly new) username so the
    // dashboard stays logged in without a manual re-login.
    const token = createSessionToken(result.username);
    res.setHeader("Set-Cookie", buildSessionCookie(req, token));
    return res.status(200).json({ ok: true, username: result.username });
  }

  if (req.method === "DELETE") {
    const auth = requireAuth(req);
    res.setHeader("Set-Cookie", buildClearCookie(req));
    if (auth.ok) {
      const ctx = authContext(req);
      const known = await isKnownDevice(kv, ctx.fingerprint);
      await logActivity({
        module: "Authentication",
        actionType: "Admin Logout",
        description: `Admin logout: ${auth.user}`,
        status: "Success",
        deviceStatus: known ? "Known Device" : "New Device",
        ip: ctx.ip,
        country: ctx.geo.country,
        region: ctx.geo.region,
        city: ctx.geo.city,
        browser: ctx.device.browser,
        os: ctx.device.os,
        deviceType: ctx.device.deviceType,
        userAgent: ctx.userAgent
      });
    }
    return res.status(200).json({ ok: true });
  }

  res.setHeader("Allow", ["GET", "POST", "PATCH", "DELETE"]);
  return res.status(405).json({ error: `Method ${req.method} not allowed.` });
};
