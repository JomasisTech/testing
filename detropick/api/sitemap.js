// api/sitemap.js
//
// Serves /sitemap.xml (routed here via vercel.json) generated from the live
// catalogue, so newly added/removed products show up for crawlers without a
// redeploy. Same read pattern as api/products.js: live data from Vercel KV,
// falling back to just the static pages if KV is empty/unreachable — never
// a hard error, since a sitemap missing product URLs is far better than a
// sitemap endpoint that's down.
//
// GET only. No auth — sitemaps are public by nature.

const { kv } = require("@vercel/kv");

const SITE_URL = "https://detropick.com";
const PRODUCTS_KV_KEY = "pickify:products"; // matches api/products.js
const CATEGORIES_KV_KEY = "pickify:categories"; // matches api/categories.js

const STATIC_PAGES = [
  { path: "/", changefreq: "daily", priority: "1.0" },
  { path: "/categories.html", changefreq: "daily", priority: "0.8" },
  { path: "/about.html", changefreq: "monthly", priority: "0.4" },
  { path: "/contact.html", changefreq: "monthly", priority: "0.4" }
];

function xmlEscape(str) {
  return String(str || "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

module.exports = async function handler(req, res) {
  if (req.method !== "GET") {
    res.setHeader("Allow", ["GET"]);
    return res.status(405).json({ error: `Method ${req.method} not allowed.` });
  }

  let products = [];
  let categories = [];
  try {
    products = (await kv.get(PRODUCTS_KV_KEY)) || [];
  } catch (err) { /* fall back to static pages only */ }
  try {
    categories = (await kv.get(CATEGORIES_KV_KEY)) || [];
  } catch (err) { /* fall back to static pages only */ }

  const today = new Date().toISOString().slice(0, 10);

  const staticUrls = STATIC_PAGES.map(
    (p) => `  <url>
    <loc>${xmlEscape(SITE_URL + p.path)}</loc>
    <lastmod>${today}</lastmod>
    <changefreq>${p.changefreq}</changefreq>
    <priority>${p.priority}</priority>
  </url>`
  );

  const categoryUrls = (Array.isArray(categories) ? categories : [])
    .filter((c) => c && c.name && c.enabled !== false)
    .map(
      (c) => `  <url>
    <loc>${xmlEscape(`${SITE_URL}/categories.html?cat=${encodeURIComponent(c.name)}`)}</loc>
    <lastmod>${today}</lastmod>
    <changefreq>weekly</changefreq>
    <priority>0.6</priority>
  </url>`
    );

  const productUrls = (Array.isArray(products) ? products : [])
    .filter((p) => p && p.slug)
    .map(
      (p) => `  <url>
    <loc>${xmlEscape(`${SITE_URL}/product.html?slug=${encodeURIComponent(p.slug)}`)}</loc>
    <lastmod>${today}</lastmod>
    <changefreq>weekly</changefreq>
    <priority>0.7</priority>
  </url>`
    );

  const body = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${[...staticUrls, ...categoryUrls, ...productUrls].join("\n")}
</urlset>
`;

  res.setHeader("Content-Type", "application/xml; charset=utf-8");
  // Sitemaps don't need to be instant-fresh; a short edge cache means a
  // crawler storm doesn't hammer KV on every single hit.
  res.setHeader("Cache-Control", "public, max-age=0, s-maxage=3600, stale-while-revalidate=86400");
  return res.status(200).send(body);
};
