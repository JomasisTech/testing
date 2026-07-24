# DetroPick

A premium, static skincare affiliate review site built with plain HTML5, CSS3, and vanilla JavaScript (ES6). No frameworks, no build step. Ships with a full admin CMS backed by Vercel Functions + Vercel KV, protected by real server-verified login.

## Live user journey

1. Visitor watches a short-form video (TikTok / Reels / YouTube Shorts).
2. They tap the link in bio and land on DetroPick.
3. They search for the product they just saw (real-time, no page reload).
4. They read an honest, structured review.
5. They tap through to Amazon via the affiliate button (top, middle, and bottom of the page).

## Folder structure

```
detropick-lab/
├── index.html            Homepage — hero, real-time search, all product rails
├── about.html             Brand story, values, review process
├── categories.html        Full filterable + searchable product catalogue
├── contact.html           Validated contact form + social links
├── product.html           Data-driven product detail page (reads ?slug=)
├── dp-rldcii5q.html       Admin dashboard (CMS) — see "Admin URL" below
├── robots.txt             Blocks the admin route and /api/ from crawlers
├── api/
│   ├── auth.js            Serverless function: login / session check / logout / change password
│   ├── products.js        Serverless function: GET/PUT the live product list
│   ├── categories.js      Serverless function: GET/PUT the live category list
│   ├── settings.js        Serverless function: GET/PUT the live site settings
│   ├── ads.js             Serverless function: GET/PUT the live advertisement config (Advertisement Manager)
│   ├── track.js           Serverless function: public — records pageview/CTA-click beacons
│   ├── stats.js           Serverless function: admin-only — aggregated analytics for the dashboard
│   ├── newsletter.js      Serverless function: public POST (subscribe) + admin GET/DELETE (manage subscribers)
│   ├── activitylog.js     Serverless function: admin-only — read/write/delete the Activity Log
│   └── _lib/
│       ├── auth.js          Server-only auth helpers (never sent to the browser)
│       └── activityLog.js   Server-only helper: every write endpoint logs through this
├── package.json           Declares @vercel/kv so Vercel installs it for /api
├── css/
│   ├── style.css          Design tokens, components, mobile-first base
│   ├── responsive.css     Tablet / desktop breakpoint overrides
│   └── admin.css          Admin dashboard-only styles
├── js/
│   ├── products.js        Baked-in product catalogue (fallback + seed data)
│   ├── settings.js        Baked-in settings (fallback + seed data)
│   ├── search.js          Real-time search/scoring engine
│   ├── app.js              Nav, theme, card rendering, CMS rendering, live data sync
│   ├── ads.js               Advertisement Manager: public renderer — fills ad slots on every page
│   └── admin.js            Admin dashboard: login, CRUD, backend sync, toasts
├── images/                Add real product photography here
├── icons/                 Reserved for any custom SVG icons
└── README.md
```

## Admin URL

The dashboard is **not** at `/admin.html` anymore and is never linked from the public site. It lives at:

```
/dp-rldcii5q.html
```

Bookmark that URL — it's the only way in. The page is marked `noindex,nofollow,noarchive` and blocked in `robots.txt`, so it won't appear in search results or get crawled.

## Logging in

- **Username:** `Jomasis`
- **Password:** the one this project was set up with.

The password is never stored as plaintext anywhere in this codebase — only a salted hash is. Login is verified entirely on the server; a successful login sets an `HttpOnly` signed session cookie that JavaScript in the browser can never read, so it can't be stolen via a script-injection bug. Every write endpoint (`PUT /api/products`, `PUT /api/settings`, `PATCH /api/auth`) independently re-checks that cookie on every request — nothing is trusted just because the browser previously showed the dashboard. Sessions last 7 days or until you click **Log out**; if a session expires, the dashboard automatically bounces back to the login screen. Repeated failed logins from the same IP are rate-limited.

### Changing the password

The normal way to do this is from the dashboard itself: **Settings → Login credentials**. Enter your current password and a new one (8+ characters); you can optionally change the username at the same time. This requires your current password to confirm it's really you — an active session alone isn't enough. The new salted hash is saved to Vercel KV immediately and takes effect right away, no redeploy needed.

The `ADMIN_USERNAME` / `ADMIN_PASSWORD_HASH` / `ADMIN_PASSWORD_SALT` environment variables (see `api/_lib/auth.js`) are only the *first-run default* — they seed the account the very first time, but once you've changed the password from the dashboard, KV takes over and those env vars no longer have any effect. `SESSION_SECRET` is unrelated to the password and still matters:

| Variable | Purpose |
|---|---|
| `SESSION_SECRET` | **Set this.** Signs session cookies. Without it, sessions fall back to a secret that's visible in this source file — fine to get started, not fine to leave that way. |

## Admin dashboard (CMS)

Everything a visitor sees that might reasonably change is editable from the dashboard — nothing content-related is hardcoded:

- **Products:** full CRUD (add / edit / delete / duplicate / reorder / sort / search), including the product image, brand, name, optional category (pick from the predefined list or type a custom one — leave it blank and no category is shown), optional badge, rating (enter e.g. `4.8`, stars render automatically), review count (formats automatically, e.g. `24800` → `24.8K`, with "Based on Amazon reviews" underneath), short description (auto-truncated to a few lines on the card), full description, benefits, ingredients, how-to-use, notes, and a per-product CTA button label — all optional except name, brand, the Amazon link, rating, and the short description. Optional sections (badge, category, ingredients, notes, how-to-use) simply don't render when left empty.
- **Categories:** full CRUD from the dashboard — add, rename, delete, reorder (move up/down), and enable/disable, with changes publishing live instantly and no code change or redeploy ever required. Deleting a category that still has products assigned prompts you to move them to another category first (or cancel); duplicate names are blocked case-insensitively. Disabled categories disappear from the homepage and category filters immediately but stay assignable from the dashboard. The product editor's category dropdown always reflects the current live list.
- **Site settings:** website name, homepage hero title/subtitle, homepage statistics (each one editable with its own show/hide toggle, plus a switch to hide the whole row), footer text, analytics integrations (Vercel Web Analytics on/off, Google Analytics measurement ID), site logo (separate light/dark versions, each with upload, replace, and delete), business email, social links, and the affiliate disclosure text.
- **Analytics:** a date-filterable business dashboard (Today / Last 7, 30, 90 Days / All Time) covering traffic (visitors, page views, a trend chart), conversion (Amazon clicks, overall CTR), a Top 5 best-performing products table, a "Needs attention" list of high-traffic/low-CTR products, plain-data quick insights (highest converter, most viewed, fastest growing, biggest missed opportunity, how many products got zero clicks), a full per-product table with an all-time click-placement breakdown, and CSV export. Shows a clean empty state instead of zeros/blank charts until the site has real traffic.
- **Newsletter:** every subscriber (email, subscription date/time, full timestamp, status) is recorded server-side the moment someone subscribes from the public site — the browser never generates the date/time. The dashboard tab covers search, sort by email or date, single/bulk/delete-all, live stats (total / today / this week / this month), and CSV + PDF export. The CSV's first column is `Email` so it drops straight into Brevo, Mailchimp, ConvertKit/Kit, or Beehiiv without manual field mapping.
- **Advertisements:** a fully flexible ad system — Custom HTML, JavaScript/ad-network code, Image, Direct URL (no code needed), or Custom Embed — assignable to six positions (Homepage Hero, Below Hero, Between Product Listings, Sidebar, Product Detail Page, Footer), each individually schedulable and enable/disable-able, plus a master on/off switch per position. See "Advertisement Manager" below for the full picture.
- **Activity Log:** a running audit trail of admin actions — products, categories, settings, advertisements, newsletter, and login/logout events are all logged automatically by their respective API endpoints (see "How the Activity Log works" below). Search, filter by module or action type, sort, paginate, delete single/selected/clear-all, and export to CSV or PDF, all from the dashboard.

Changes publish live the moment you click Save — no export or redeploy needed.

### How the Activity Log works

Every write endpoint (`api/products.js`, `api/categories.js`, `api/settings.js`, `api/newsletter.js`, `api/auth.js`) calls a shared `logActivity()` helper (`api/_lib/activityLog.js`) right after a successful change, recording the module, action type, a human-readable description, and a server-generated date/time/timestamp — the same "never trust the browser's clock" approach used for newsletter subscriptions. Products, Categories, and Settings keep their existing PUT request body untouched (still a plain array/object) and instead pass what just happened via `X-Activity-*` request headers, so nothing about their existing contract changed.

Entries are capped at the latest 2,000 — once a new entry would push the count over that, the oldest entries are trimmed automatically in the same write, no manual cleanup needed. A short dedupe window (a few seconds) collapses an accidentally-repeated write into a single entry rather than logging it twice.

A few actions — exporting a CSV/PDF, importing `products.js` — happen entirely in the browser with no corresponding KV write of their own; for those, the dashboard calls `POST /api/activitylog` directly to record the event. All Activity Log endpoints require an active admin session, same as everything else in the dashboard.

### How the built-in click/visitor analytics work

The Analytics tab's own numbers don't depend on any third-party service (no cookies, nothing sent off-site by default). The public pages (`js/app.js`) send two kinds of tiny, fire-and-forget beacons to `api/track.js`, which just increments counters in the same Vercel KV store everything else uses:

- One **pageview** beacon per page load — on a product's own page, it also carries that product's ID, which is what powers "views" (as opposed to clicks) per product.
- One **cta-click** beacon whenever a "View on Amazon" button is clicked, anywhere on the site.

Both are recorded with daily granularity (not just an all-time total), which is what makes the Today / 7 / 30 / 90 days / All Time filter possible — changing it re-aggregates from the same underlying daily counters rather than calling a different endpoint.

"Unique visitors" are counted using a random ID the browser generates once and keeps in `localStorage` — it's only ever used to avoid counting the same browser twice, never linked to anything else or sent anywhere but this one endpoint. `api/stats.js` (admin-only, same session auth as everything else) reads the counters back and is what powers the Analytics tab. The tracking endpoint is public by necessity (real visitors call it) but is rate-limited per IP so it can't be abused to inflate the numbers or spam KV.

### Vercel Web Analytics & Google Analytics (optional, complementary)

These are separate, optional tools you can turn on from **Settings → Analytics integrations** — no code or redeploy needed either way. They answer a different question than the built-in tracker above: *how* people browse the site (sessions, referrers, devices, geography) rather than *which products* they click through to Amazon. Both together give a fuller picture for an affiliate site like this one.

- **Vercel Web Analytics:** toggle it on in the dashboard, then also turn it on for this project in the Vercel dashboard itself (Project → **Analytics** tab → Enable). Both switches need to be on — the dashboard toggle just controls whether the tracking script loads on the site at all.
- **Google Analytics (GA4):** paste your Measurement ID (looks like `G-XXXXXXXXXX`, found in your GA4 property under Admin → Data Streams → your web stream) into the field in Settings. Leave it blank to keep GA off. Changing or removing the ID takes effect for visitors on their next page load — no redeploy.

Both scripts are only ever injected on the public pages, never on the admin dashboard, so your own visits while managing the site don't pollute either data source.

### Advertisement Manager

A fully code-free, code-agnostic ad system, managed entirely from **Advertisements** in the dashboard — no site source changes needed to add, edit, enable, disable, schedule, or remove an ad.

**Five advertisement types**, each with its own form in the same "Add advertisement" modal:

- **Custom HTML** — paste markup for banners, sponsored widgets, or any promotional HTML. Rendered directly; any `<script>` tag inside is inert (browsers never execute script inserted via `innerHTML`) — for code that needs to *run*, use one of the two types below instead.
- **JavaScript** — paste any ad network's snippet (AdSense, Media.net, Amazon Native Ads, or anything else). Executes inside an isolated, sandboxed `<iframe>` with its own document — it can never read this site's cookies/DOM/storage, and a crash or bad script in the snippet can't take the rest of the page down with it. The frame auto-sizes to its content.
- **Image** — upload an image, set a destination URL and alt text; the image becomes automatically clickable.
- **Direct URL** — no code or upload required at all. Enter a title, destination URL, and optionally a description, button text, and a brand logo — a clean advertisement card is generated automatically.
- **Custom Embed** — paste any `<iframe>`, `<script>`, HTML, or widget embed code from anywhere. Same sandboxed-iframe rendering as the JavaScript type, so it renders safely without breaking the page.

**Positions:** Homepage Hero, Below Hero, Between Product Listings, Sidebar, Product Detail Page, and Footer — each with its own site-wide Enable/Disable toggle at the top of the Advertisements tab (separate from each individual ad's own toggle), so a whole placement can be switched off instantly without touching any ad's settings.

**Per-advertisement settings:** name, type, position, enable/disable, optional start date, optional end date, open-in-new-tab, and an optional sponsored-label text (shown as a small badge on the ad; leave blank to hide it).

**Display rules:** a disabled ad, an ad whose position is switched off, or an ad outside its scheduled date range renders nothing — the containing slot collapses to zero height rather than leaving an empty box or reserved blank space. Only enabled, in-schedule ads for positions that are switched on are ever fetched into the page.

**Safety:** saving an ad is validated server-side (`api/ads.js`) — a required field missing for the chosen type is rejected with a clear error message right in the dashboard, so nothing malformed ever reaches the live site. On the public side, a single ad that somehow fails to render is skipped silently (`js/ads.js`) rather than breaking the page, and JavaScript/Custom Embed code always runs sandboxed as described above.

**Activity Log:** every create, update, enable, disable, and delete is logged automatically under the "Advertisements" module, same as Products/Categories/Settings. Saving an ad with a future start date logs as "Advertisement Scheduled" instead of "Created"/"Updated". Because there's no server-side cron in this project, "Advertisement Expired" is logged by a best-effort client-side check the next time the dashboard is opened after an ad's end date has passed (deduplicated per browser so it's only logged once) — the ad itself stops displaying immediately once its end date passes regardless of when this log entry appears.

### One-time setup (do this once per Vercel project)

1. **Deploy this project to Vercel** (push to GitHub, import the repo). Vercel detects `package.json` and installs `@vercel/kv` automatically.
2. **Create a KV database:** Project → **Storage** → **Create Database** → **KV**, then connect it to this project. Vercel adds the `KV_REST_API_URL` / `KV_REST_API_TOKEN` env vars for you.
3. **Set `SESSION_SECRET`:** Project → **Settings** → **Environment Variables** → add `SESSION_SECRET` with any long random string.
4. **Redeploy** so the new environment variables take effect.
5. Open `/dp-rldcii5q.html` and log in with the credentials above.

### Local development

`/api` functions only run on Vercel's infrastructure (or via the Vercel CLI's `vercel dev`). Opening the project with a plain static server (e.g. `python -m http.server`) will show the public pages fine, but the dashboard's login and all publishing will fail since there's no backend to talk to — that's expected, not a bug. Use `vercel dev` for full local testing.

**Import / Export** in the Products tab are still there as backup/migration tools — Import reads an existing `products.js` file in as a starting point; Export downloads the current catalogue as a `.js` file for an offline snapshot. Neither is required for day-to-day use.

## Design system

- **Palette:** white background, light-gray alternate sections, blue (#0056FD) accent for interactive elements, brand-dark navy (#030C18) for headings and the footer — with a full dark-mode token set toggled via the moon/sun icon (persisted in `localStorage`).
- **Type:** Poppins for display/headings, Inter for body and UI text.
- **Signature element — the Match Ring:** a small radial indicator (a conic-gradient ring) on every card and product page showing how strongly a product matches DetroPick's review criteria — a quick-glance trust signal that goes beyond a plain star rating.
- **Category color system:** each category has a muted, packaging-inspired tint used only on product media placeholders, so browsing by category feels visually organized without the UI turning busy.

## Editing product data directly

All product content lives in `js/products.js` as a single array (`DETROPICK_PRODUCTS`) — this is the fallback/seed data used before the live `/api/products` fetch resolves, and the first-run seed for an empty KV store. The live catalogue itself is edited through the dashboard and stored in Vercel KV.

## Adding real photography

Product cards and detail pages render a real `<img>` when a product has an `image` value (a URL, or a base64 data URI from the admin's upload field), and fall back to an icon placeholder (`product.icon`, category-tinted) otherwise.

## Deployment

1. Push this folder to a GitHub repository (or drag-and-drop into Vercel).
2. In Vercel, import the repository as a project (the `/api` functions are auto-detected; no framework preset needed for the static pages).
3. Follow **"One-time setup"** above to connect Vercel KV and set `SESSION_SECRET`.
4. Deploy. `index.html` is served at the root automatically.

## Performance & SEO notes

- Semantic HTML5 landmarks (`header`, `main`, `footer`, `nav`, `article`) throughout.
- Meta title, description, canonical, Open Graph, and Twitter Card tags on every page.
- JSON-LD structured data: `Organization` sitewide, `Product` + `AggregateRating` injected per product page.
- Fonts and Font Awesome are loaded from CDN with `preconnect` hints; no unused JS frameworks are shipped.
- The admin dashboard is marked `noindex,nofollow,noarchive`, blocked in `robots.txt`, and never linked from any public page.
