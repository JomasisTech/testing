// api/_lib/activityLog.js
//
// Server-only helper for the Admin Dashboard's Activity Log. Every write
// endpoint in this project (products, categories, settings, newsletter,
// auth) calls logActivity() after a successful change so there's a single
// audit trail of "who did what, when" — see api/activitylog.js for the
// admin-facing read/delete/export endpoint.
//
// Storage shape: one KV key holding a single JSON array, newest entry
// first — same pattern as api/newsletter.js. At a 2,000-entry cap this is
// at most a couple hundred KB, so a full read-modify-write per admin
// action (add/edit/delete/etc. — never per pageview) is simple, safe, and
// plenty fast; it deliberately avoids anything fancier than what the rest
// of this codebase already does for products/categories/newsletter.
//
// Each entry:
//   {
//     id,          // unique, server-generated
//     date,        // "YYYY-MM-DD", server clock (UTC)
//     time,        // "HH:MM:SS", server clock (UTC)
//     timestamp,   // full ISO 8601 timestamp, server clock
//     module,      // e.g. "Products", "Newsletter", "Authentication"
//     actionType,  // e.g. "Product Created", "Admin Login" (doubles as
//                  // the auth system's "Event Type" column)
//     description  // human-readable, e.g. 'Created product "CeraVe Foaming Cleanser"'
//   }
//
// Authentication entries (module === "Authentication") additionally carry
// a fixed set of optional audit fields, all filled in by api/auth.js via
// api/_lib/deviceInfo.js. They're just plain top-level properties (not a
// nested object) so existing consumers that only know date/time/module/
// actionType/description keep working untouched; any entry that isn't an
// auth event simply omits them:
//   {
//     status,       // "Success" | "Failed"
//     ip,           // full IP address (never masked in storage/exports)
//     country, region, city,   // "Unknown" when geolocation isn't available
//     browser, os, deviceType, // parsed from the User-Agent
//     userAgent,    // raw User-Agent string
//     deviceStatus  // "New Device" | "Known Device"
//   }

const crypto = require("crypto");
const { kv } = require("@vercel/kv");

const KV_KEY = "detropick:activitylog:entries";
const RETENTION_LIMIT = 2000;
const DESCRIPTION_MAX_LEN = 500;

// Guards against the same action being logged twice in quick succession
// (e.g. a retried request, or a code path that could double-fire) rather
// than being a general "no repeats ever" rule — the same action performed
// again minutes later should still show up.
const DEDUPE_WINDOW_MS = 4000;

// Auth-audit fields are only ever attached by api/auth.js, but they're
// whitelisted here (rather than blindly spread) so a typo'd or unexpected
// key can never leak an unintended field into a permanent, exported log.
const AUTH_FIELDS = [
  "status", "ip", "country", "region", "city",
  "browser", "os", "deviceType", "userAgent", "deviceStatus"
];

// logActivity({ module, actionType, description, ...authFields }) —
// best-effort, never throws. A logging failure (or a KV hiccup) must
// never break the actual admin action it's describing.
async function logActivity({ module: mod, actionType, description, ...rest } = {}) {
  if (!mod || !actionType) return;
  const cleanDescription = String(description || "").slice(0, DESCRIPTION_MAX_LEN);

  try {
    const entries = (await kv.get(KV_KEY)) || [];

    const last = entries[0];
    if (
      last &&
      last.module === mod &&
      last.actionType === actionType &&
      last.description === cleanDescription
    ) {
      const lastTime = Date.parse(last.timestamp);
      if (!Number.isNaN(lastTime) && Date.now() - lastTime < DEDUPE_WINDOW_MS) {
        return; // duplicate of the immediately-preceding entry — skip
      }
    }

    const now = new Date();
    const entry = {
      id: crypto.randomUUID(),
      date: now.toISOString().slice(0, 10),
      time: now.toISOString().slice(11, 19),
      timestamp: now.toISOString(),
      module: mod,
      actionType,
      description: cleanDescription
    };

    AUTH_FIELDS.forEach((field) => {
      if (rest[field] !== undefined && rest[field] !== null) {
        entry[field] = String(rest[field]).slice(0, 200);
      }
    });

    entries.unshift(entry);
    if (entries.length > RETENTION_LIMIT) entries.length = RETENTION_LIMIT;

    await kv.set(KV_KEY, entries);
  } catch (err) {
    console.error("activity log write failed:", err && err.message);
  }
}

// Reads optional per-request activity metadata off X-Activity-* headers so
// write endpoints (products/categories/settings) can log a precise,
// admin-authored description without changing their existing request body
// contract (which stays a plain array/object, exactly as before). Falls
// back to a generic description when the header isn't sent, so logging
// never blocks on the frontend being updated everywhere at once.
function activityFromHeaders(req, fallback) {
  const headers = req.headers || {};
  const actionType = headers["x-activity-action"];
  const rawDescription = headers["x-activity-description"];
  const mod = headers["x-activity-module"];

  let description = fallback ? fallback.description : "";
  if (typeof rawDescription === "string" && rawDescription) {
    try {
      description = decodeURIComponent(rawDescription);
    } catch (err) {
      description = rawDescription;
    }
  }

  return {
    module: (typeof mod === "string" && mod) || (fallback && fallback.module),
    actionType: (typeof actionType === "string" && actionType) || (fallback && fallback.actionType),
    description
  };
}

module.exports = { logActivity, activityFromHeaders, KV_KEY, RETENTION_LIMIT };
