// api/stats.js
//
// Admin-only endpoint that reads back everything api/track.js has written
// and returns it as one aggregated object for the dashboard's Analytics
// tab. Requires a valid session (same as /api/products, /api/settings).
//
// Query param: ?range= one of "today" | "7d" | "30d" | "90d" | "all"
// (defaults to "30d"). Controls the window every number in the response
// is computed over. For anything but "all", a "previous" object is also
// returned for the immediately preceding period of equal length, so the
// dashboard can show growth/trend without a second round trip.

const { kv } = require("@vercel/kv");
const { requireAuth } = require("./_lib/auth");
const { canonicalCampaignKey, displayLabelFromKey } = require("./_lib/campaign");

const TREND_CAP_DAYS = 90; // even for "all", chart at most the last 90 days — keeps this endpoint fast regardless of site age
const RANGE_DAYS = { today: 1, "7d": 7, "30d": 30, "90d": 90 };

function dateKeysForLastNDays(n, offsetDays) {
  const keys = [];
  for (let i = n - 1; i >= 0; i--) {
    const d = new Date();
    d.setUTCDate(d.getUTCDate() - i - (offsetDays || 0));
    keys.push(d.toISOString().slice(0, 10));
  }
  return keys;
}

// Returns { dates, previousDates } for a given range key. previousDates is
// null for "all" (no fixed window to compare against) — "today" still gets
// a same-length previous window (yesterday) so day-over-day growth works.
function resolveRange(range) {
  const days = RANGE_DAYS[range] || RANGE_DAYS["30d"];
  const dates = dateKeysForLastNDays(days, 0);
  const previousDates = range === "all" ? null : dateKeysForLastNDays(days, days);
  return { days, dates, previousDates };
}

async function mgetNumbers(keys) {
  if (!keys.length) return [];
  try {
    const values = await kv.mget(...keys);
    return values.map((v) => (typeof v === "number" ? v : 0));
  } catch (err) {
    try {
      const values = await Promise.all(keys.map((k) => kv.get(k).catch(() => 0)));
      return values.map((v) => (typeof v === "number" ? v : 0));
    } catch (err2) {
      return keys.map(() => 0);
    }
  }
}

async function sumKeys(keys) {
  const values = await mgetNumbers(keys);
  return values.reduce((a, b) => a + b, 0);
}

async function getCount(key) {
  try {
    const value = await kv.get(key);
    return typeof value === "number" ? value : 0;
  } catch (err) {
    return 0;
  }
}

// Fetches a metric for every productId across every date in `dates` with a
// single batched MGET, then unzips the flat result back into a per-product
// sum. Keeps this O(1) network round trips regardless of catalogue size.
async function sumPerProductAcrossDates(keyFn, productIds, dates) {
  if (!productIds.length || !dates.length) return {};
  const keys = [];
  const owner = [];
  productIds.forEach((id) => dates.forEach((date) => { keys.push(keyFn(id, date)); owner.push(id); }));
  const values = await mgetNumbers(keys);
  const sums = {};
  productIds.forEach((id) => { sums[id] = 0; });
  values.forEach((v, i) => { sums[owner[i]] += v; });
  return sums;
}

// Same shape as sumPerProductAcrossDates but for source keys — one batched
// MGET across every (source, date) pair, unzipped back into per-source sums.
async function sumPerSourceAcrossDates(keyFn, sourceKeys, dates) {
  if (!sourceKeys.length || !dates.length) return {};
  const keys = [];
  const owner = [];
  sourceKeys.forEach((key) => dates.forEach((date) => { keys.push(keyFn(key, date)); owner.push(key); }));
  const values = await mgetNumbers(keys);
  const sums = {};
  sourceKeys.forEach((key) => { sums[key] = 0; });
  values.forEach((v, i) => { sums[owner[i]] += v; });
  return sums;
}

async function getTrafficSources(dates, isAllTime) {
  let sourceKeys = [];
  try {
    sourceKeys = (await kv.smembers("detropick:stats:sources")) || [];
  } catch (err) {
    sourceKeys = [];
  }
  if (!sourceKeys.length) return [];

  let visitorsByKey, clicksByKey;
  if (isAllTime) {
    const [visitorValues, clickValues] = await Promise.all([
      mgetNumbers(sourceKeys.map((key) => `detropick:stats:source-visitors:${key}:alltime`)),
      mgetNumbers(sourceKeys.map((key) => `detropick:stats:source-clicks:${key}:alltime`))
    ]);
    visitorsByKey = {}; clicksByKey = {};
    sourceKeys.forEach((key, i) => { visitorsByKey[key] = visitorValues[i]; clicksByKey[key] = clickValues[i]; });
  } else {
    [visitorsByKey, clicksByKey] = await Promise.all([
      sumPerSourceAcrossDates((key, date) => `detropick:stats:source-visitors:${key}:daily:${date}`, sourceKeys, dates),
      sumPerSourceAcrossDates((key, date) => `detropick:stats:source-clicks:${key}:daily:${date}`, sourceKeys, dates)
    ]);
  }

  const labels = await mgetLabels(sourceKeys);

  // Older data may have been stored under raw, un-normalized keys (mixed
  // case, underscores, extra hyphens, etc.) written before campaign-key
  // normalization existed. Re-canonicalize every stored key here and merge
  // any that collide, so e.g. "tiktok_v12" and "tiktok-v12" show up as one
  // "Top Campaigns" row instead of two — without rewriting anything in KV.
  const grouped = new Map(); // canonicalKey -> { visitors, amazonClicks, label }
  sourceKeys.forEach((key, i) => {
    const canonicalKey = canonicalCampaignKey(key) || key;
    const visitors = visitorsByKey[key] || 0;
    const clicks = clicksByKey[key] || 0;
    const rawLabel = labels[i];

    const existing = grouped.get(canonicalKey);
    if (!existing) {
      grouped.set(canonicalKey, {
        visitors,
        amazonClicks: clicks,
        // Prefer a real stored label; a raw key whose stored label matches
        // its own canonical form (i.e. it was already clean) wins over a
        // messier variant, so the display label looks intentional.
        label: rawLabel || null,
        labelIsClean: key === canonicalKey
      });
    } else {
      existing.visitors += visitors;
      existing.amazonClicks += clicks;
      if (rawLabel && (!existing.label || (key === canonicalKey && !existing.labelIsClean))) {
        existing.label = rawLabel;
        existing.labelIsClean = key === canonicalKey;
      }
    }
  });

  return Array.from(grouped.entries())
    .map(([canonicalKey, data]) => ({
      source: data.label || displayLabelFromKey(canonicalKey) || canonicalKey,
      visitors: data.visitors,
      amazonClicks: data.amazonClicks,
      ctr: data.visitors > 0 ? data.amazonClicks / data.visitors : null
    }))
    .filter((s) => s.visitors > 0 || s.amazonClicks > 0)
    .sort((a, b) => b.visitors - a.visitors);
}

async function mgetLabels(sourceKeys) {
  try {
    const values = await kv.mget(...sourceKeys.map((key) => `detropick:stats:source-label:${key}`));
    return values.map((v) => (typeof v === "string" && v ? v : null));
  } catch (err) {
    return sourceKeys.map(() => null);
  }
}

async function getProductSiteWideSummary(dates, previousDates) {
  const [pageviews, visitors, prevPageviews, prevVisitors] = await Promise.all([
    sumKeys(dates.map((d) => `detropick:stats:pageviews:daily:${d}`)),
    sumKeys(dates.map((d) => `detropick:stats:visitors:daily:${d}`)),
    previousDates ? sumKeys(previousDates.map((d) => `detropick:stats:pageviews:daily:${d}`)) : Promise.resolve(null),
    previousDates ? sumKeys(previousDates.map((d) => `detropick:stats:visitors:daily:${d}`)) : Promise.resolve(null)
  ]);
  return { pageviews, visitors, prevPageviews, prevVisitors };
}

module.exports = async function handler(req, res) {
  if (req.method !== "GET") {
    res.setHeader("Allow", ["GET"]);
    return res.status(405).json({ error: `Method ${req.method} not allowed.` });
  }

  const auth = requireAuth(req);
  if (!auth.ok) {
    return res.status(auth.status).json({ error: auth.error });
  }

  try {
    const range = ["today", "7d", "30d", "90d", "all"].includes(req.query?.range) ? req.query.range : "30d";
    const isAllTime = range === "all";
    const { dates, previousDates } = resolveRange(range);

    // Has the site recorded *anything*, ever? Used for the top-level empty state.
    const totalPageviewsEver = await getCount("detropick:stats:pageviews:total");

    let site;
    if (isAllTime) {
      const [pageviews, visitors] = await Promise.all([
        getCount("detropick:stats:pageviews:total"),
        getCount("detropick:stats:visitors:total")
      ]);
      site = { pageviews, visitors, prevPageviews: null, prevVisitors: null };
    } else {
      site = await getProductSiteWideSummary(dates, previousDates);
    }

    // Trend chart: last N days of the selected range, capped at 90 for "all".
    const trendDates = isAllTime ? dateKeysForLastNDays(TREND_CAP_DAYS, 0) : dates;
    const [trendPageviews, trendVisitors] = await Promise.all([
      mgetNumbers(trendDates.map((d) => `detropick:stats:pageviews:daily:${d}`)),
      mgetNumbers(trendDates.map((d) => `detropick:stats:visitors:daily:${d}`))
    ]);
    const trend = trendDates.map((date, i) => ({ date, pageviews: trendPageviews[i], visitors: trendVisitors[i] }));

    // Every product with any view or click, ever — the union of both event
    // types, so a product with views but zero clicks still shows up.
    let productIds = [];
    try {
      const [viewed, clicked] = await Promise.all([
        kv.smembers("detropick:stats:tracked-products"),
        kv.smembers("detropick:stats:clicked-products")
      ]);
      productIds = Array.from(new Set([...(viewed || []), ...(clicked || [])]));
    } catch (err) {
      productIds = [];
    }

    let productStats = [];
    if (productIds.length) {
      let viewsById, clicksById, prevViewsById, prevClicksById;

      if (isAllTime) {
        const [viewValues, clickValues] = await Promise.all([
          mgetNumbers(productIds.map((id) => `detropick:stats:product-views:${id}:alltime`)),
          mgetNumbers(productIds.map((id) => `detropick:stats:clicks:${id}:total`))
        ]);
        viewsById = {}; clicksById = {};
        productIds.forEach((id, i) => { viewsById[id] = viewValues[i]; clicksById[id] = clickValues[i]; });
        prevViewsById = null; prevClicksById = null;
      } else {
        [viewsById, clicksById] = await Promise.all([
          sumPerProductAcrossDates((id, date) => `detropick:stats:product-views:${id}:daily:${date}`, productIds, dates),
          sumPerProductAcrossDates((id, date) => `detropick:stats:product-clicks:${id}:daily:${date}`, productIds, dates)
        ]);
        [prevViewsById, prevClicksById] = await Promise.all([
          sumPerProductAcrossDates((id, date) => `detropick:stats:product-views:${id}:daily:${date}`, productIds, previousDates),
          sumPerProductAcrossDates((id, date) => `detropick:stats:product-clicks:${id}:daily:${date}`, productIds, previousDates)
        ]);
      }

      // Placement breakdown is tracked all-time only (not date-scoped) —
      // a secondary, lower-cardinality detail shown alongside the main numbers.
      const [cardV, topV, midV, bottomV] = await Promise.all([
        mgetNumbers(productIds.map((id) => `detropick:stats:clicks:${id}:card`)),
        mgetNumbers(productIds.map((id) => `detropick:stats:clicks:${id}:top`)),
        mgetNumbers(productIds.map((id) => `detropick:stats:clicks:${id}:middle`)),
        mgetNumbers(productIds.map((id) => `detropick:stats:clicks:${id}:bottom`))
      ]);

      productStats = productIds.map((id, i) => ({
        productId: id,
        views: viewsById[id] || 0,
        clicks: clicksById[id] || 0,
        previousViews: prevViewsById ? (prevViewsById[id] || 0) : null,
        previousClicks: prevClicksById ? (prevClicksById[id] || 0) : null,
        card: cardV[i] || 0,
        top: topV[i] || 0,
        middle: midV[i] || 0,
        bottom: bottomV[i] || 0
      }));
    }

    const amazonClicks = productStats.reduce((sum, p) => sum + p.clicks, 0);
    const totalViews = productStats.reduce((sum, p) => sum + p.views, 0);
    const prevAmazonClicks = isAllTime ? null : productStats.reduce((sum, p) => sum + (p.previousClicks || 0), 0);

    const trafficSources = await getTrafficSources(dates, isAllTime);

    // "Top Campaigns" is the same underlying per-campaign data as Traffic
    // Sources, just re-sorted by Amazon clicks (highest first) to answer a
    // different question: not "where do visitors come from" but "which
    // campaign actually drives Amazon clicks".
    const topCampaigns = [...trafficSources].sort((a, b) => b.amazonClicks - a.amazonClicks);

    // Campaign Performance Overview: every value here is derived directly
    // from trafficSources above — nothing here is invented when there's no
    // data (campaignOverview is simply null, handled by the empty state).
    let campaignOverview = null;
    if (trafficSources.length) {
      const bestByVisitors = trafficSources.reduce((a, b) => (b.visitors > a.visitors ? b : a));
      const bestByClicks = trafficSources.reduce((a, b) => (b.amazonClicks > a.amazonClicks ? b : a));
      const withCtr = trafficSources.filter((s) => s.ctr !== null);
      const bestByCtr = withCtr.length ? withCtr.reduce((a, b) => (b.ctr > a.ctr ? b : a)) : null;
      // "Best performing" = highest Amazon clicks, since that's the metric
      // that maps directly to affiliate revenue rather than raw traffic.
      campaignOverview = {
        totalCampaigns: trafficSources.length,
        bestPerforming: bestByClicks.source,
        highestCtr: bestByCtr ? bestByCtr.source : null,
        mostAmazonClicks: bestByClicks.source,
        mostVisitors: bestByVisitors.source
      };
    }

    res.setHeader("Cache-Control", "no-store");
    return res.status(200).json({
      range,
      hasAnyData: totalPageviewsEver > 0,
      summary: {
        pageviews: site.pageviews,
        visitors: site.visitors,
        amazonClicks,
        productViews: totalViews,
        ctr: totalViews > 0 ? amazonClicks / totalViews : null
      },
      previousSummary: isAllTime
        ? null
        : { pageviews: site.prevPageviews, visitors: site.prevVisitors, amazonClicks: prevAmazonClicks },
      trend,
      trendIsCapped: isAllTime,
      products: productStats,
      trafficSources,
      topCampaigns,
      campaignOverview
    });
  } catch (err) {
    return res.status(500).json({ error: "Could not read stats from storage." });
  }
};
