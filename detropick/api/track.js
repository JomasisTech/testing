// api/track.js
//
// Public, unauthenticated endpoint that records events sent by the live
// site (js/app.js):
//   { type: "pageview",  page, productId?, visitorId, source? }
//   { type: "cta-click", productId, placement, visitorId, source? }
//
// A pageview optionally carries a productId (set only on product.html,
// once the product has resolved) — that's what lets the Analytics tab
// show per-product "views", not just clicks.
//
// Both event types optionally carry "source" — the traffic source/campaign
// label the browser worked out for the current session (see
// detectTrafficSource() in js/app.js): either the `?src=` query param
// verbatim, or an automatic label derived from document.referrer
// (TikTok, Facebook, Instagram, YouTube, Google, X (Twitter), Direct,
// Other). It's computed once per browser session and reused across every
// pageview/click in that session, so a visit that lands via a tagged
// TikTok link still attributes its Amazon click to "tiktok-v12" even
// though the click happens on a product page with no referrer/query
// param of its own.
//
// This is intentionally lightweight — no third-party analytics service,
// no cookies, no fingerprinting. "visitorId" is just a random ID the
// browser generates once and keeps in localStorage; it's only ever used
// to avoid double-counting the same browser as a new visitor, never sent
// anywhere else or cross-referenced with anything.
//
// Because this endpoint is public (it has to be — real visitors call it,
// not logged-in admins), every write is a cheap counter increment and the
// endpoint is rate-limited per IP so it can't be used to inflate KV usage
// or corrupt the counters at scale.

const { kv } = require("@vercel/kv");
const { getClientIp } = require("./_lib/auth");
const { canonicalCampaignKey } = require("./_lib/campaign");

const RATE_LIMIT_MAX = 120; // events per IP per minute — generous for real browsing, tight enough to blunt abuse
const RATE_LIMIT_WINDOW_SECONDS = 60;
const ALLOWED_PLACEMENTS = new Set(["card", "top", "middle", "bottom"]);
const VISITOR_ID_MAX_LEN = 64;
const PAGE_MAX_LEN = 200;
const PRODUCT_ID_MAX_LEN = 64;
const SOURCE_MAX_LEN = 100;
const DAILY_KEY_TTL_SECONDS = 400 * 24 * 60 * 60; // ~400 days, keeps old daily counters from lingering forever

function todayKey() {
  return new Date().toISOString().slice(0, 10); // YYYY-MM-DD (UTC)
}

function safeProductId(productId) {
  if (typeof productId !== "string" && typeof productId !== "number") return null;
  const id = String(productId).slice(0, PRODUCT_ID_MAX_LEN);
  return id || null;
}

// Normalizes a traffic source/campaign label into a { key, label } pair.
// "key" is the canonical form counters group by, so "TikTok-V12",
// "tiktok_v12" and "tiktok v12" from different sessions all land in the
// same bucket regardless of case, underscores, spaces, or repeated
// hyphens; "label" preserves whatever casing/punctuation was first seen,
// for display in the dashboard.
function safeSource(source) {
  if (typeof source !== "string") return null;
  const label = source.trim().slice(0, SOURCE_MAX_LEN);
  if (!label) return null;
  const key = canonicalCampaignKey(label);
  if (!key) return null;
  return { key, label };
}

async function withinRateLimit(ip) {
  const key = `detropick:stats:rate:${ip || "unknown"}`;
  try {
    const count = await kv.incr(key);
    if (count === 1) await kv.expire(key, RATE_LIMIT_WINDOW_SECONDS);
    return count <= RATE_LIMIT_MAX;
  } catch (err) {
    return true; // best-effort — never block real traffic because KV hiccuped
  }
}

function isValidVisitorId(id) {
  return typeof id === "string" && id.length > 0 && id.length <= VISITOR_ID_MAX_LEN;
}

async function recordPageview(page, productId, visitorId, source) {
  const safePage = typeof page === "string" ? page.slice(0, PAGE_MAX_LEN) : "/";
  const date = todayKey();

  const ops = [
    kv.incr("detropick:stats:pageviews:total"),
    kv.incr(`detropick:stats:pageviews:daily:${date}`)
  ];

  if (isValidVisitorId(visitorId)) {
    const seenAllTimeKey = `detropick:stats:visitor-seen:${visitorId}`;
    const seenTodayKey = `detropick:stats:visitor-seen-daily:${date}:${visitorId}`;

    const seenBefore = await kv.get(seenAllTimeKey);
    if (!seenBefore) {
      await kv.set(seenAllTimeKey, 1);
      ops.push(kv.incr("detropick:stats:visitors:total"));
    }

    const seenToday = await kv.get(seenTodayKey);
    if (!seenToday) {
      await kv.set(seenTodayKey, 1, { ex: 2 * 24 * 60 * 60 });
      ops.push(kv.incr(`detropick:stats:visitors:daily:${date}`));
    }
  }

  const id = safeProductId(productId);
  if (id) {
    ops.push(kv.incr(`detropick:stats:product-views:${id}:daily:${date}`));
    ops.push(kv.incr(`detropick:stats:product-views:${id}:alltime`));
    ops.push(kv.sadd("detropick:stats:tracked-products", id));
  }

  const src = safeSource(source);
  if (src) {
    ops.push(kv.sadd("detropick:stats:sources", src.key));
    ops.push(kv.set(`detropick:stats:source-label:${src.key}`, src.label, { nx: true }));

    if (isValidVisitorId(visitorId)) {
      const sourceSeenAllTimeKey = `detropick:stats:source-visitor-seen:${src.key}:${visitorId}`;
      const sourceSeenTodayKey = `detropick:stats:source-visitor-seen-daily:${date}:${src.key}:${visitorId}`;

      const sourceSeenBefore = await kv.get(sourceSeenAllTimeKey);
      if (!sourceSeenBefore) {
        await kv.set(sourceSeenAllTimeKey, 1);
        ops.push(kv.incr(`detropick:stats:source-visitors:${src.key}:alltime`));
      }

      const sourceSeenToday = await kv.get(sourceSeenTodayKey);
      if (!sourceSeenToday) {
        await kv.set(sourceSeenTodayKey, 1, { ex: 2 * 24 * 60 * 60 });
        ops.push(kv.incr(`detropick:stats:source-visitors:${src.key}:daily:${date}`));
      }
    }
  }

  await Promise.all(ops);
  await kv.expire(`detropick:stats:pageviews:daily:${date}`, DAILY_KEY_TTL_SECONDS);
  if (id) await kv.expire(`detropick:stats:product-views:${id}:daily:${date}`, DAILY_KEY_TTL_SECONDS);
  if (src) await kv.expire(`detropick:stats:source-visitors:${src.key}:daily:${date}`, DAILY_KEY_TTL_SECONDS);
  const visitorsDailyKey = `detropick:stats:visitors:daily:${date}`;
  const hasVisitorsToday = await kv.get(visitorsDailyKey);
  if (hasVisitorsToday) await kv.expire(visitorsDailyKey, DAILY_KEY_TTL_SECONDS);
  void safePage; // reserved for a future per-page breakdown; not aggregated yet
}

async function recordCtaClick(productId, placement, source) {
  const id = safeProductId(productId);
  if (!id) return;
  const safePlacement = ALLOWED_PLACEMENTS.has(placement) ? placement : "card";
  const date = todayKey();

  const ops = [
    kv.incr(`detropick:stats:clicks:${id}:total`),
    kv.incr(`detropick:stats:clicks:${id}:${safePlacement}`),
    kv.incr(`detropick:stats:product-clicks:${id}:daily:${date}`),
    kv.sadd("detropick:stats:clicked-products", id),
    kv.sadd("detropick:stats:tracked-products", id)
  ];

  const src = safeSource(source);
  if (src) {
    ops.push(kv.sadd("detropick:stats:sources", src.key));
    ops.push(kv.set(`detropick:stats:source-label:${src.key}`, src.label, { nx: true }));
    ops.push(kv.incr(`detropick:stats:source-clicks:${src.key}:alltime`));
    ops.push(kv.incr(`detropick:stats:source-clicks:${src.key}:daily:${date}`));
  }

  await Promise.all(ops);
  await kv.expire(`detropick:stats:product-clicks:${id}:daily:${date}`, DAILY_KEY_TTL_SECONDS);
  if (src) await kv.expire(`detropick:stats:source-clicks:${src.key}:daily:${date}`, DAILY_KEY_TTL_SECONDS);
}

module.exports = async function handler(req, res) {
  if (req.method !== "POST") {
    res.setHeader("Allow", ["POST"]);
    return res.status(405).json({ error: `Method ${req.method} not allowed.` });
  }

  const ip = getClientIp(req);
  const allowed = await withinRateLimit(ip);
  if (!allowed) {
    // Beacons don't read the response — fail quietly, no need for a 429 body.
    return res.status(204).end();
  }

  try {
    const { type, page, productId, placement, visitorId, source } = req.body || {};

    if (type === "pageview") {
      await recordPageview(page, productId, visitorId, source);
    } else if (type === "cta-click") {
      await recordCtaClick(productId, placement, source);
    }
    // Unknown event types are silently ignored rather than erroring —
    // keeps this endpoint forward-compatible and never breaks the page.
  } catch (err) {
    // Analytics must never surface as a user-facing error.
  }

  return res.status(204).end();
};
