// api/activitylog.js
//
// Admin-only API for the Activity Log tab. All methods require a valid
// session — there is no public write path here (unlike api/newsletter.js),
// since every entry either comes from another authenticated write endpoint
// calling logActivity() directly (see api/_lib/activityLog.js) or from the
// dashboard itself reporting a client-only event (export/import completed).
//
// GET    -> returns every log entry, newest first.
// POST   -> body: { module, actionType, description }. Records one entry.
//           Used by the dashboard for events that don't already go through
//           a KV write endpoint — e.g. "Export Completed" for a CSV/PDF
//           download, which happens entirely in the browser.
// DELETE -> body: { id } | { ids: [...] } | { all: true }.
//
// Storage + retention: see api/_lib/activityLog.js (single KV array,
// capped at the latest 2,000 entries, oldest trimmed automatically).

const { kv } = require("@vercel/kv");
const { requireAuth } = require("./_lib/auth");
const { logActivity, KV_KEY } = require("./_lib/activityLog");

const ALLOWED_MODULES = [
  "Products", "Categories", "Specifications", "Settings", "Newsletter",
  "Authentication", "Analytics", "Import / Export", "Backups"
];

async function handleGet(req, res) {
  const auth = requireAuth(req);
  if (!auth.ok) return res.status(auth.status).json({ error: auth.error });
  try {
    const entries = (await kv.get(KV_KEY)) || [];
    res.setHeader("Cache-Control", "no-store");
    return res.status(200).json(entries);
  } catch (err) {
    return res.status(500).json({ error: "Could not read the activity log from storage." });
  }
}

async function handlePost(req, res) {
  const auth = requireAuth(req);
  if (!auth.ok) return res.status(auth.status).json({ error: auth.error });

  const { module: mod, actionType, description } = req.body || {};
  if (typeof mod !== "string" || !ALLOWED_MODULES.includes(mod)) {
    return res.status(400).json({ error: "Invalid or missing module." });
  }
  if (typeof actionType !== "string" || !actionType.trim()) {
    return res.status(400).json({ error: "Missing action type." });
  }

  await logActivity({ module: mod, actionType: actionType.trim(), description: description || "" });
  return res.status(201).json({ ok: true });
}

async function handleDelete(req, res) {
  const auth = requireAuth(req);
  if (!auth.ok) return res.status(auth.status).json({ error: auth.error });

  let entries;
  try {
    entries = (await kv.get(KV_KEY)) || [];
  } catch (err) {
    return res.status(500).json({ error: "Could not read the activity log from storage." });
  }

  const body = req.body || {};

  if (body.all === true) {
    try {
      await kv.set(KV_KEY, []);
    } catch (err) {
      return res.status(500).json({ error: "Could not clear the activity log." });
    }
    return res.status(200).json({ ok: true, removed: entries.length });
  }

  let ids = [];
  if (Array.isArray(body.ids)) {
    ids = body.ids.map(String);
  } else if (body.id !== undefined && body.id !== null) {
    ids = [String(body.id)];
  }

  if (!ids.length) {
    return res.status(400).json({ error: "No log entry id(s) provided." });
  }

  const idSet = new Set(ids);
  const before = entries.length;
  const remaining = entries.filter((e) => !idSet.has(String(e.id)));
  const removed = before - remaining.length;

  try {
    await kv.set(KV_KEY, remaining);
  } catch (err) {
    return res.status(500).json({ error: "Could not delete the selected log entry(ies)." });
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
