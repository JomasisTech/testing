// api/products.js
//
// Minimal backend for DetroPick. Deployed automatically by Vercel as a
// serverless function at /api/products — no separate server to run or host.
//
// GET    -> returns the live product list (or an empty array if never seeded)
// PUT    -> replaces the entire product list. Requires a valid, signed
//           admin session cookie (see /api/auth and api/_lib/auth.js) —
//           logging in through the dashboard is the only way to get one.
//
// Storage: Vercel KV (a managed Redis-compatible key-value store). Enable it
// once in the Vercel dashboard (Storage tab -> Create Database -> KV) and
// connect it to this project; Vercel injects the KV_* env vars automatically.

const { kv } = require("@vercel/kv");
const { requireAuth } = require("./_lib/auth");
const { logActivity, activityFromHeaders } = require("./_lib/activityLog");

// Intentionally kept as the original "pickify:" prefix after the DetroPick
// rebrand — changing a KV key name would orphan any product data already
// saved in production under the old key. This is an internal storage
// identifier only; it is never shown to users.
const KV_KEY = "pickify:products";

module.exports = async function handler(req, res) {
  if (req.method === "GET") {
    try {
      const products = (await kv.get(KV_KEY)) || [];
      res.setHeader("Cache-Control", "no-store");
      return res.status(200).json(products);
    } catch (err) {
      return res.status(500).json({ error: "Could not read products from storage." });
    }
  }

  if (req.method === "PUT") {
    const auth = requireAuth(req);
    if (!auth.ok) {
      return res.status(auth.status).json({ error: auth.error });
    }

    const products = req.body;
    if (!Array.isArray(products)) {
      return res.status(400).json({ error: "Request body must be an array of products." });
    }

    try {
      await kv.set(KV_KEY, products);
    } catch (err) {
      return res.status(500).json({ error: "Could not save products to storage." });
    }

    // Best-effort audit entry. The dashboard sends X-Activity-* headers
    // describing exactly what the admin just did (add/edit/delete/
    // duplicate/reorder/import); if they're absent (e.g. an older client),
    // fall back to a generic "Products Updated" entry so nothing is lost.
    const activity = activityFromHeaders(req, { module: "Products", actionType: "Products Updated", description: `Saved ${products.length} product(s).` });
    await logActivity(activity);

    return res.status(200).json({ ok: true, count: products.length });
  }

  res.setHeader("Allow", ["GET", "PUT"]);
  return res.status(405).json({ error: `Method ${req.method} not allowed.` });
}
