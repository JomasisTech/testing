// api/ads.js
//
// Backend for the Advertisement Manager. Same pattern as api/categories.js /
// api/settings.js — see those files for the general notes on this project's
// KV + session-auth conventions.
//
// GET    -> returns the live advertisement config (or safe defaults if never
//           seeded). Public — the site itself needs this to render ads.
// PUT    -> replaces the entire advertisement config. Requires a valid,
//           signed admin session cookie (see /api/auth and api/_lib/auth.js).
//
// Storage shape (one KV key, one JSON object):
//   {
//     ads: [ { id, name, type, position, enabled, startDate, endDate,
//              openInNewTab, sponsoredLabel, order, createdAt, updatedAt,
//              html, script, embedCode,
//              image: { src, url, alt },
//              urlAd: { title, url, description, buttonText, logo } }, ... ],
//     positions: { hero, belowHero, betweenProducts, sidebar, productDetail,
//                  footer }   // master enable/disable switch per position
//   }
//
// Every ad type stores its own fields; only the fields relevant to its
// `type` are read by the frontend, but we don't strip the others on save —
// harmless, and it means switching an ad's type in the editor doesn't lose
// what was typed into the other tabs.
//
// This endpoint deliberately does very little "is this code safe" analysis
// beyond structural validation (right shape, required fields present). The
// public renderer (js/ads.js) is what actually contains untrusted-code
// injection inside a sandboxed <iframe> for the JavaScript/Custom Embed
// types — see that file for the security model. This endpoint's job is just
// to make sure nothing malformed gets saved that would crash the admin UI
// or the renderer.

const { kv } = require("@vercel/kv");
const { requireAuth } = require("./_lib/auth");
const { logActivity, activityFromHeaders } = require("./_lib/activityLog");

const KV_KEY = "detropick:ads";

const VALID_TYPES = ["html", "javascript", "image", "url", "embed"];
const VALID_POSITIONS = ["hero", "belowHero", "betweenProducts", "sidebar", "productDetail", "footer"];

function defaultPositions() {
  return {
    hero: true,
    belowHero: true,
    betweenProducts: true,
    sidebar: true,
    productDetail: true,
    footer: true
  };
}

function defaultConfig() {
  return { ads: [], positions: defaultPositions() };
}

function isNonEmptyString(v) {
  return typeof v === "string" && v.trim().length > 0;
}

// A best-effort "is this a plausible date string" check — we don't need
// anything fancier since the admin UI only ever sends values from a native
// <input type="date">, but a PUT could in principle come from anywhere.
function isValidDateOrEmpty(v) {
  if (v === undefined || v === null || v === "") return true;
  if (typeof v !== "string") return false;
  return !Number.isNaN(Date.parse(v));
}

function validateAd(ad, index) {
  const label = `Advertisement #${index + 1}`;
  if (!ad || typeof ad !== "object" || Array.isArray(ad)) {
    return `${label}: malformed entry.`;
  }
  if (!isNonEmptyString(ad.name)) {
    return `${label}: needs a name.`;
  }
  if (!VALID_TYPES.includes(ad.type)) {
    return `"${ad.name}": unknown advertisement type "${ad.type}".`;
  }
  if (!VALID_POSITIONS.includes(ad.position)) {
    return `"${ad.name}": unknown position "${ad.position}".`;
  }
  if (!isValidDateOrEmpty(ad.startDate) || !isValidDateOrEmpty(ad.endDate)) {
    return `"${ad.name}": start/end date is invalid.`;
  }
  if (isNonEmptyString(ad.startDate) && isNonEmptyString(ad.endDate)) {
    if (new Date(ad.endDate) < new Date(ad.startDate)) {
      return `"${ad.name}": end date can't be before the start date.`;
    }
  }

  switch (ad.type) {
    case "html":
      if (!isNonEmptyString(ad.html)) return `"${ad.name}": Custom HTML ads need HTML code.`;
      break;
    case "javascript":
      if (!isNonEmptyString(ad.script)) return `"${ad.name}": JavaScript ads need a code snippet.`;
      break;
    case "embed":
      if (!isNonEmptyString(ad.embedCode)) return `"${ad.name}": Custom Embed ads need embed code.`;
      break;
    case "image":
      if (!ad.image || !isNonEmptyString(ad.image.src)) return `"${ad.name}": Image ads need an uploaded image.`;
      if (!isNonEmptyString(ad.image.url)) return `"${ad.name}": Image ads need a destination URL.`;
      break;
    case "url":
      if (!ad.urlAd || !isNonEmptyString(ad.urlAd.title)) return `"${ad.name}": Direct URL ads need a title.`;
      if (!isNonEmptyString(ad.urlAd.url)) return `"${ad.name}": Direct URL ads need a destination URL.`;
      break;
    default:
      break;
  }
  return null;
}

module.exports = async function handler(req, res) {
  if (req.method === "GET") {
    try {
      const stored = await kv.get(KV_KEY);
      const config = stored && typeof stored === "object" ? stored : defaultConfig();
      if (!Array.isArray(config.ads)) config.ads = [];
      config.positions = { ...defaultPositions(), ...(config.positions || {}) };
      res.setHeader("Cache-Control", "no-store");
      return res.status(200).json(config);
    } catch (err) {
      return res.status(500).json({ error: "Could not read advertisements from storage." });
    }
  }

  if (req.method === "PUT") {
    const auth = requireAuth(req);
    if (!auth.ok) {
      return res.status(auth.status).json({ error: auth.error });
    }

    const body = req.body;
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      return res.status(400).json({ error: "Request body must be an advertisement config object." });
    }
    const { ads, positions } = body;
    if (!Array.isArray(ads)) {
      return res.status(400).json({ error: "Request body must include an \"ads\" array." });
    }
    if (!positions || typeof positions !== "object" || Array.isArray(positions)) {
      return res.status(400).json({ error: "Request body must include a \"positions\" object." });
    }

    const seenIds = new Set();
    for (let i = 0; i < ads.length; i++) {
      const err = validateAd(ads[i], i);
      if (err) return res.status(400).json({ error: err });
      if (seenIds.has(ads[i].id)) {
        return res.status(400).json({ error: `Duplicate advertisement id: ${ads[i].id}.` });
      }
      seenIds.add(ads[i].id);
    }

    const cleanPositions = { ...defaultPositions() };
    VALID_POSITIONS.forEach((p) => {
      if (typeof positions[p] === "boolean") cleanPositions[p] = positions[p];
    });

    const config = { ads, positions: cleanPositions };

    try {
      await kv.set(KV_KEY, config);
    } catch (err) {
      return res.status(500).json({ error: "Could not save advertisements to storage." });
    }

    const activity = activityFromHeaders(req, {
      module: "Advertisements",
      actionType: "Advertisement Updated",
      description: `Saved ${ads.length} advertisement${ads.length === 1 ? "" : "s"}.`
    });
    await logActivity(activity);

    return res.status(200).json({ ok: true, count: ads.length });
  }

  res.setHeader("Allow", ["GET", "PUT"]);
  return res.status(405).json({ error: `Method ${req.method} not allowed.` });
}
