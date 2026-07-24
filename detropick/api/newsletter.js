// api/newsletter.js
//
// Newsletter subscription API. Same general pattern as api/products.js /
// api/categories.js (Vercel KV as the single store), but unlike those two
// this endpoint has a public write path — real visitors subscribe from
// the live site with no session — so writes are validated and rate
// limited the same way api/track.js protects its public POST.
//
// GET    -> admin-only. Returns every subscriber (see shape below).
// POST   -> public. Body: { email }. Subscribes an email address.
// DELETE -> admin-only. Body: { id } | { ids: [...] } | { all: true }.
//
// Each subscriber is stored as:
//   {
//     id,                 // unique, server-generated
//     email,              // trimmed, as submitted (dedup is case-insensitive)
//     subscriptionDate,   // "YYYY-MM-DD", server clock (UTC)
//     subscriptionTime,   // "HH:MM:SS", server clock (UTC)
//     timestamp,          // full ISO 8601 timestamp, server clock
//     status              // "active" by default
//   }
//
// Storage: Vercel KV. The full subscriber list lives under one key —
// simplest possible shape, consistent with how products/categories are
// stored, and plenty fast for a mailing list at this scale.

const crypto = require("crypto");
const { kv } = require("@vercel/kv");
const { requireAuth, getClientIp } = require("./_lib/auth");
const { logActivity } = require("./_lib/activityLog");

const KV_KEY = "detropick:newsletter:subscribers";

const EMAIL_MAX_LEN = 254;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// Generous enough for a real visitor (who subscribes once), tight enough
// to blunt a script hammering the endpoint with junk addresses.
const RATE_LIMIT_MAX = 8;
const RATE_LIMIT_WINDOW_SECONDS = 10 * 60;

// Hard floor between any two submissions from the same IP, regardless of
// the 8/10min cap above. Catches burst/rapid-fire spam (e.g. a script
// firing submissions back-to-back) that a wider window alone wouldn't
// stop until several requests had already gone through.
const MIN_SECONDS_BETWEEN_SUBMISSIONS = 3;

async function withinRateLimit(ip) {
  const key = `detropick:newsletter:rate:${ip || "unknown"}`;
  try {
    const count = await kv.incr(key);
    if (count === 1) await kv.expire(key, RATE_LIMIT_WINDOW_SECONDS);
    return count <= RATE_LIMIT_MAX;
  } catch (err) {
    return true; // best-effort — never block a real subscriber because KV hiccuped
  }
}

// Returns true if this IP submitted within the last MIN_SECONDS_BETWEEN_SUBMISSIONS
// seconds, and records "now" as the latest attempt either way. Best-effort:
// if KV is briefly unreachable, we don't block a real subscriber over it.
async function submittedTooRecently(ip) {
  const key = `detropick:newsletter:last-attempt:${ip || "unknown"}`;
  const now = Date.now();
  try {
    const last = await kv.get(key);
    await kv.set(key, now, { ex: 60 });
    return typeof last === "number" && now - last < MIN_SECONDS_BETWEEN_SUBMISSIONS * 1000;
  } catch (err) {
    return false;
  }
}

function normalizeEmail(raw) {
  return typeof raw === "string" ? raw.trim() : "";
}

async function handleGet(req, res) {
  const auth = requireAuth(req);
  if (!auth.ok) {
    return res.status(auth.status).json({ error: auth.error });
  }
  try {
    const subscribers = (await kv.get(KV_KEY)) || [];
    res.setHeader("Cache-Control", "no-store");
    return res.status(200).json(subscribers);
  } catch (err) {
    return res.status(500).json({ error: "Could not read subscribers from storage." });
  }
}

async function handlePost(req, res) {
  const ip = getClientIp(req);

  const tooSoon = await submittedTooRecently(ip);
  if (tooSoon) {
    return res.status(429).json({ error: "You're submitting too quickly. Please wait a few seconds and try again." });
  }

  const allowed = await withinRateLimit(ip);
  if (!allowed) {
    return res.status(429).json({ error: "Too many attempts. Please try again in a few minutes." });
  }

  const email = normalizeEmail(req.body && req.body.email);
  if (!email) {
    return res.status(400).json({ error: "Please enter an email address." });
  }
  if (email.length > EMAIL_MAX_LEN || !EMAIL_RE.test(email)) {
    return res.status(400).json({ error: "Please enter a valid email address." });
  }

  let subscribers;
  try {
    subscribers = (await kv.get(KV_KEY)) || [];
  } catch (err) {
    return res.status(500).json({ error: "Could not reach storage. Please try again." });
  }

  const lower = email.toLowerCase();
  const alreadySubscribed = subscribers.some((s) => (s.email || "").toLowerCase() === lower);
  if (alreadySubscribed) {
    return res.status(409).json({ error: "This email is already subscribed." });
  }

  const now = new Date();
  const record = {
    id: crypto.randomUUID(),
    email,
    subscriptionDate: now.toISOString().slice(0, 10),
    subscriptionTime: now.toISOString().slice(11, 19),
    timestamp: now.toISOString(),
    status: "active"
  };

  subscribers.push(record);

  try {
    await kv.set(KV_KEY, subscribers);
  } catch (err) {
    return res.status(500).json({ error: "Could not save your subscription. Please try again." });
  }

  await logActivity({ module: "Newsletter", actionType: "Subscriber Added", description: `Subscriber added: ${email}` });

  return res.status(201).json({ ok: true, subscriber: record });
}

async function handleDelete(req, res) {
  const auth = requireAuth(req);
  if (!auth.ok) {
    return res.status(auth.status).json({ error: auth.error });
  }

  let subscribers;
  try {
    subscribers = (await kv.get(KV_KEY)) || [];
  } catch (err) {
    return res.status(500).json({ error: "Could not read subscribers from storage." });
  }

  const body = req.body || {};

  if (body.all === true) {
    try {
      await kv.set(KV_KEY, []);
    } catch (err) {
      return res.status(500).json({ error: "Could not clear subscribers." });
    }
    await logActivity({ module: "Newsletter", actionType: "Newsletter Cleared", description: `Cleared all ${subscribers.length} subscriber(s).` });
    return res.status(200).json({ ok: true, removed: subscribers.length });
  }

  let ids = [];
  if (Array.isArray(body.ids)) {
    ids = body.ids.map(String);
  } else if (body.id !== undefined && body.id !== null) {
    ids = [String(body.id)];
  }

  if (!ids.length) {
    return res.status(400).json({ error: "No subscriber id(s) provided." });
  }

  const idSet = new Set(ids);
  const before = subscribers.length;
  const removedSubscribers = subscribers.filter((s) => idSet.has(String(s.id)));
  const remaining = subscribers.filter((s) => !idSet.has(String(s.id)));
  const removed = before - remaining.length;

  try {
    await kv.set(KV_KEY, remaining);
  } catch (err) {
    return res.status(500).json({ error: "Could not delete the selected subscriber(s)." });
  }

  if (removed === 1) {
    await logActivity({ module: "Newsletter", actionType: "Subscriber Deleted", description: `Deleted subscriber ${removedSubscribers[0].email}` });
  } else if (removed > 1) {
    await logActivity({ module: "Newsletter", actionType: "Subscriber Deleted", description: `Deleted ${removed} subscribers.` });
  }

  return res.status(200).json({ ok: true, removed });
}

module.exports = async function handler(req, res) {
  if (req.method === "GET") return handleGet(req, res);
  if (req.method === "POST") return handlePost(req, res);
  if (req.method === "DELETE") return handleDelete(req, res);

  res.setHeader("Allow", ["GET", "POST", "DELETE"]);
  return res.status(405).json({ error: `Method ${req.method} not allowed.` });
};
