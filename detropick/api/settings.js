// api/settings.js
//
// Same pattern as api/products.js — see that file for the general notes.
//
// GET -> returns the live settings object (or null if never seeded)
// PUT -> replaces the settings object. Requires a valid, signed admin
//        session cookie (see /api/auth and api/_lib/auth.js).

const { kv } = require("@vercel/kv");
const { requireAuth } = require("./_lib/auth");
const { logActivity, activityFromHeaders } = require("./_lib/activityLog");

// Intentionally kept as the original "pickify:" prefix — see api/products.js
// for why (avoids orphaning data already saved under the old key).
const KV_KEY = "pickify:settings";

module.exports = async function handler(req, res) {
  if (req.method === "GET") {
    try {
      const settings = await kv.get(KV_KEY);
      res.setHeader("Cache-Control", "no-store");
      return res.status(200).json(settings || null);
    } catch (err) {
      return res.status(500).json({ error: "Could not read settings from storage." });
    }
  }

  if (req.method === "PUT") {
    const auth = requireAuth(req);
    if (!auth.ok) {
      return res.status(auth.status).json({ error: auth.error });
    }

    const settings = req.body;
    if (!settings || typeof settings !== "object" || Array.isArray(settings)) {
      return res.status(400).json({ error: "Request body must be a settings object." });
    }

    try {
      await kv.set(KV_KEY, settings);
    } catch (err) {
      return res.status(500).json({ error: "Could not save settings to storage." });
    }

    const activity = activityFromHeaders(req, { module: "Settings", actionType: "Settings Updated", description: "Updated site settings." });
    await logActivity(activity);

    return res.status(200).json({ ok: true });
  }

  res.setHeader("Allow", ["GET", "PUT"]);
  return res.status(405).json({ error: `Method ${req.method} not allowed.` });
}
