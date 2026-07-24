// api/categories.js
//
// Same pattern as api/products.js — see that file for the general notes.
//
// GET    -> returns the live category list (or an empty array if never seeded)
// PUT    -> replaces the entire category list. Requires a valid, signed
//           admin session cookie (see /api/auth and api/_lib/auth.js) —
//           logging in through the dashboard is the only way to get one.
//
// Each category is stored as:
//   { id, name, icon, description, enabled, order }
//
// Storage: Vercel KV — same store everything else in this project uses.

const { kv } = require("@vercel/kv");
const { requireAuth } = require("./_lib/auth");
const { logActivity, activityFromHeaders } = require("./_lib/activityLog");

const KV_KEY = "pickify:categories";

module.exports = async function handler(req, res) {
  if (req.method === "GET") {
    try {
      const categories = (await kv.get(KV_KEY)) || [];
      res.setHeader("Cache-Control", "no-store");
      return res.status(200).json(categories);
    } catch (err) {
      return res.status(500).json({ error: "Could not read categories from storage." });
    }
  }

  if (req.method === "PUT") {
    const auth = requireAuth(req);
    if (!auth.ok) {
      return res.status(auth.status).json({ error: auth.error });
    }

    const categories = req.body;
    if (!Array.isArray(categories)) {
      return res.status(400).json({ error: "Request body must be an array of categories." });
    }

    // Server-side guardrails, independent of whatever the admin UI already
    // enforces — never trust the client alone for data integrity.
    const seen = new Set();
    for (const c of categories) {
      if (!c || typeof c !== "object" || typeof c.name !== "string" || !c.name.trim()) {
        return res.status(400).json({ error: "Every category needs a non-empty name." });
      }
      const key = c.name.trim().toLowerCase();
      if (seen.has(key)) {
        return res.status(400).json({ error: `Duplicate category name: "${c.name.trim()}".` });
      }
      seen.add(key);
    }

    try {
      await kv.set(KV_KEY, categories);
    } catch (err) {
      return res.status(500).json({ error: "Could not save categories to storage." });
    }

    const activity = activityFromHeaders(req, { module: "Categories", actionType: "Categories Updated", description: `Saved ${categories.length} categor${categories.length === 1 ? "y" : "ies"}.` });
    await logActivity(activity);

    return res.status(200).json({ ok: true, count: categories.length });
  }

  res.setHeader("Allow", ["GET", "PUT"]);
  return res.status(405).json({ error: `Method ${req.method} not allowed.` });
}
