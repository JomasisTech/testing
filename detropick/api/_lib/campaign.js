// api/_lib/campaign.js
//
// Shared campaign/source-name normalization, used by both api/track.js
// (when writing new events) and api/stats.js (when reading them back for
// the dashboard). Keeping this in one place guarantees the write side and
// the read side always agree on what counts as "the same" campaign.
//
// Goal: "tiktok-v12", "TikTok-V12", "tiktok_v12" and "tiktok v12" should
// all resolve to one canonical key. We do that by lowercasing, treating
// underscores/whitespace as word separators alongside hyphens, and
// collapsing any run of separators down to a single hyphen.
//
// This does NOT rewrite or delete anything already stored under an older,
// less-normalized key (e.g. a key saved before this normalization existed).
// Instead, api/stats.js re-canonicalizes every stored key at read time and
// merges any that collide, so historical data folds into the same row
// without touching the underlying counters.

function canonicalCampaignKey(rawKey) {
  if (typeof rawKey !== "string") return "";
  return rawKey
    .trim()
    .toLowerCase()
    .replace(/[\s_]+/g, "-") // spaces and underscores -> hyphen
    .replace(/-+/g, "-") // collapse repeated hyphens
    .replace(/^-+|-+$/g, ""); // trim leading/trailing hyphens
}

// Produces a clean, readable label for display (e.g. "tiktok-v12" -> "Tiktok V12").
// Only used as a fallback when no human-entered label was ever stored.
function displayLabelFromKey(key) {
  if (!key) return "";
  return key
    .split("-")
    .filter(Boolean)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(" ");
}

module.exports = { canonicalCampaignKey, displayLabelFromKey };
