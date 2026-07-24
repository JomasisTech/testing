/* ==========================================================================
   DetroPick — Admin Dashboard
   Live backend (Vercel Function + Vercel KV) is the source of truth for
   products, categories, and settings. localStorage is only a same-browser
   cache so the dashboard still opens (read-only feeling) if the backend is
   briefly unreachable. See PERSISTENCE below.
   ========================================================================== */

(function () {
  "use strict";

  const qs = (sel, ctx) => (ctx || document).querySelector(sel);
  const qsa = (sel, ctx) => Array.from((ctx || document).querySelectorAll(sel));

  const PRODUCTS_KEY = window.DETROPICK_STORAGE_KEY || "detropick-admin-products";
  const SETTINGS_KEY = window.DETROPICK_SETTINGS_STORAGE_KEY || "detropick-admin-settings";
  const CATEGORIES_KEY = "detropick-admin-categories";
  const ADS_KEY = "detropick-admin-ads";

  const AD_POSITIONS = [
    { id: "hero", label: "Homepage Hero" },
    { id: "belowHero", label: "Below Hero" },
    { id: "betweenProducts", label: "Between Product Listings" },
    { id: "sidebar", label: "Sidebar" },
    { id: "productDetail", label: "Product Detail Page" },
    { id: "footer", label: "Footer" }
  ];
  const AD_TYPE_LABELS = {
    html: "Custom HTML",
    javascript: "JavaScript",
    image: "Image",
    url: "Direct URL",
    embed: "Custom Embed"
  };
  const AD_TYPE_ICONS = {
    html: "fa-code",
    javascript: "fa-js",
    image: "fa-image",
    url: "fa-link",
    embed: "fa-window-maximize"
  };
  const EXPIRED_ADS_LOGGED_KEY = "detropick-admin-expired-ads-logged";

  const BADGE_OPTIONS = ["Best Seller", "Editor's Choice", "Trending", "Dermatologist Recommended", "Budget Pick", "New Review"];

  // Common specification labels offered in the searchable combobox. This list
  // is a starting point, not a restriction — picking "Other…" always lets an
  // admin type any custom label a future product category might need.
  const SPEC_LABEL_OPTIONS = [
    "Skin Type", "Skin Concern", "SPF", "Finish", "Texture", "Size", "Volume",
    "Weight", "Ingredients", "Active Ingredient", "Fragrance", "Coverage",
    "Finish Type", "Water Resistant", "Broad Spectrum", "Suitable For",
    "Country of Origin", "Material", "Battery Life", "Power Source",
    "Warranty", "Compatibility", "Dimensions", "Color", "Capacity", "Model",
    "Features"
  ];
  const SPEC_OTHER_VALUE = "__other__";

  let workingProducts = [];
  let workingSettings = {};
  let workingCategories = [];
  let workingAds = [];
  let adPositionSettings = {};
  let editingProductId = null;
  let editingCategoryId = null;
  let editingAdId = null;
  let currentAdminUsername = "";
  let tableSort = { key: "order", dir: "asc" };
  let tableQuery = "";

  let workingSubscribers = [];
  let newsletterQuery = "";
  let newsletterSort = { key: "date", dir: "desc" };
  let newsletterSelectedIds = new Set();
  let newsletterLoaded = false;

  let workingActivityLog = [];
  let activityLogQuery = "";
  let activityLogModuleFilter = "";
  let activityLogActionFilter = "";
  let activityLogSort = { key: "date", dir: "desc" };
  let activityLogSelectedIds = new Set();
  let activityLogLoaded = false;
  let activityLogPage = 1;
  const ACTIVITY_LOG_PAGE_SIZE = 50;


  /* ==========================================================================
     UTIL
     ========================================================================== */
  function slugify(str) {
    return (str || "").toLowerCase().trim().replace(/[^a-z0-9]+/g, "-").replace(/(^-|-$)/g, "");
  }

  function uniqueSlug(base, excludeId) {
    let slug = base || "product";
    let n = 2;
    while (workingProducts.some((p) => p.slug === slug && p.id !== excludeId)) {
      slug = `${base}-${n}`;
      n++;
    }
    return slug;
  }

  function nextId() {
    return workingProducts.length ? Math.max(...workingProducts.map((p) => p.id)) + 1 : 1;
  }

  function nextOrder() {
    return workingProducts.length ? Math.max(...workingProducts.map((p) => p.order ?? p.id)) + 1 : 1;
  }

  function linesToArray(text) {
    return (text || "")
      .split("\n")
      .map((s) => s.trim())
      .filter(Boolean);
  }

  function arrayToLines(arr) {
    return (arr || []).join("\n");
  }

  function iconForCategory(categoryName) {
    const cat = workingCategories.find((c) => c.name === categoryName);
    return cat ? cat.icon : "fa-flask";
  }

  function normalizeCategoryName(name) {
    return (name || "").trim().replace(/\s+/g, " ");
  }

  function nextCategoryId() {
    return workingCategories.length ? Math.max(...workingCategories.map((c) => c.id || 0)) + 1 : 1;
  }

  function nextCategoryOrder() {
    return workingCategories.length ? Math.max(...workingCategories.map((c) => c.order ?? 0)) + 1 : 1;
  }

  function nextAdId() {
    return workingAds.length ? Math.max(...workingAds.map((a) => a.id || 0)) + 1 : 1;
  }

  function nextAdOrder() {
    return workingAds.length ? Math.max(...workingAds.map((a) => a.order ?? 0)) + 1 : 1;
  }

  // Traffic source labels can come straight from a visitor-supplied ?src=
  // query param (unlike product names, which are admin-authored), so they
  // must be escaped before going into innerHTML.
  function escapeHtml(str) {
    return String(str).replace(/[&<>"']/g, (ch) => ({
      "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
    }[ch]));
  }

  // On-screen-only IP masking for the Activity Log table — the full IP is
  // always what's stored server-side and what CSV/PDF exports include;
  // this just avoids showing a complete address on a shared screen.
  function maskIpForDisplay(ip) {
    if (!ip || ip === "Unknown") return "—";
    if (ip.indexOf(":") !== -1) {
      const parts = ip.split(":");
      return parts.length > 2 ? `${parts[0]}:${parts[1]}:xxxx:xxxx` : ip;
    }
    const parts = ip.split(".");
    return parts.length === 4 ? `${parts[0]}.${parts[1]}.xxx.xxx` : ip;
  }

  /* ==========================================================================
     TOASTS
     ========================================================================== */
  function toast(message, type) {
    const wrap = qs("#toast-stack");
    if (!wrap) return;
    const el = document.createElement("div");
    el.className = `toast toast--${type || "success"}`;
    el.innerHTML = `<i class="fa-solid ${type === "error" ? "fa-circle-exclamation" : "fa-circle-check"}" aria-hidden="true"></i><span>${message}</span>`;
    wrap.appendChild(el);
    requestAnimationFrame(() => el.classList.add("is-visible"));
    setTimeout(() => {
      el.classList.remove("is-visible");
      setTimeout(() => el.remove(), 250);
    }, 3400);
  }

  /* ==========================================================================
     CONFIRM MODAL
     ========================================================================== */
  function confirmAction({ title, message, confirmLabel, danger }) {
    return new Promise((resolve) => {
      const overlay = qs("#confirm-overlay");
      qs("#confirm-title").textContent = title || "Are you sure?";
      qs("#confirm-message").textContent = message || "";
      const confirmBtn = qs("#confirm-ok");
      confirmBtn.textContent = confirmLabel || "Confirm";
      confirmBtn.className = `btn btn--small ${danger ? "btn--danger" : "btn--primary"}`;
      overlay.classList.add("is-open");

      function cleanup(result) {
        overlay.classList.remove("is-open");
        confirmBtn.removeEventListener("click", onConfirm);
        qs("#confirm-cancel").removeEventListener("click", onCancel);
        resolve(result);
      }
      function onConfirm() { cleanup(true); }
      function onCancel() { cleanup(false); }

      confirmBtn.addEventListener("click", onConfirm);
      qs("#confirm-cancel").addEventListener("click", onCancel);
    });
  }

  /* ==========================================================================
     API HELPERS
     ========================================================================== */
  function handleAuthExpiry() {
    // Server says our session is gone (expired, revoked, or never existed).
    // Never trust a cached "logged in" UI state — bounce back to login.
    showLoginScreen("Your session expired. Please log in again.");
  }

  async function apiGet(path) {
    const res = await fetch(path, { cache: "no-store", credentials: "same-origin" });
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      throw new Error(data.error || `Request failed (${res.status})`);
    }
    return res.json();
  }

  async function apiPut(path, body, activity) {
    const headers = { "Content-Type": "application/json" };
    if (activity && activity.actionType) {
      headers["X-Activity-Action"] = activity.actionType;
      if (activity.module) headers["X-Activity-Module"] = activity.module;
      if (activity.description) headers["X-Activity-Description"] = encodeURIComponent(activity.description);
    }
    const res = await fetch(path, {
      method: "PUT",
      credentials: "same-origin",
      headers,
      body: JSON.stringify(body)
    });
    if (res.status === 401) {
      handleAuthExpiry();
      throw new Error("Session expired. Please log in again.");
    }
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      throw new Error(data.error || `Save failed (${res.status})`);
    }
    return res.json();
  }

  async function apiDelete(path, body) {
    const res = await fetch(path, {
      method: "DELETE",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body || {})
    });
    if (res.status === 401) {
      handleAuthExpiry();
      throw new Error("Session expired. Please log in again.");
    }
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      throw new Error(data.error || `Delete failed (${res.status})`);
    }
    return res.json();
  }

  // Records a client-only event (a CSV/PDF export, a file import) that has
  // no corresponding KV write endpoint of its own. Best-effort and
  // non-blocking — a failure here should never interrupt the export/import
  // the admin actually asked for.
  function logActivityEvent(mod, actionType, description) {
    fetch("/api/activitylog", {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ module: mod, actionType, description })
    }).catch(() => { /* best-effort only */ });
  }

  /* ==========================================================================
     PERSISTENCE
     Live backend (Vercel Function + Vercel KV) is the source of truth.
     localStorage is only a same-browser cache so the dashboard still opens
     (read-only feeling, but functional) if the backend is briefly unreachable.
     ========================================================================== */
  function setBackendStatus(state, detail) {
    const el = qs("#preview-status");
    if (!el) return;
    if (state === "live") {
      el.classList.remove("is-dirty");
      el.textContent = "● Live — changes publish instantly";
    } else if (state === "saving") {
      el.textContent = "Saving…";
    } else if (state === "connecting") {
      el.textContent = "Connecting…";
    } else {
      el.classList.add("is-dirty");
      el.textContent = detail ? `⚠ Not connected: ${detail}` : "⚠ Working locally only — backend not connected";
    }
  }

  async function loadProducts() {
    try {
      const data = await apiGet("/api/products");
      if (Array.isArray(data) && data.length) {
        localStorage.setItem(PRODUCTS_KEY, JSON.stringify(data));
        setBackendStatus("live");
        return data;
      }
      // Backend reachable but empty — first run. Seed it with the baked-in catalogue.
      const defaults = JSON.parse(JSON.stringify(window.DETROPICK_PRODUCTS_DEFAULT || []));
      setBackendStatus("live");
      try {
        await apiPut("/api/products", defaults);
        toast("Connected to the live backend for the first time — seeded it with the default catalogue.", "success");
      } catch (err) {
        toast(`Connected, but couldn't seed the live catalogue: ${err.message}`, "error");
      }
      return defaults;
    } catch (err) {
      setBackendStatus("offline", err.message);
    }
    try {
      const raw = localStorage.getItem(PRODUCTS_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed) && parsed.length) return parsed;
      }
    } catch (err) { /* fall through to defaults */ }
    return JSON.parse(JSON.stringify(window.DETROPICK_PRODUCTS_DEFAULT || window.DETROPICK_PRODUCTS || []));
  }

  function saveProducts(activity) {
    localStorage.setItem(PRODUCTS_KEY, JSON.stringify(workingProducts));
    setBackendStatus("saving");
    apiPut("/api/products", workingProducts, activity)
      .then(() => setBackendStatus("live"))
      .catch((err) => {
        setBackendStatus("offline", err.message);
        toast(`Saved in this browser, but couldn't publish live: ${err.message}`, "error");
      });
  }

  async function loadSettings() {
    try {
      const data = await apiGet("/api/settings");
      if (data && typeof data === "object") {
        const merged = { ...window.DETROPICK_SETTINGS_DEFAULT, ...data, social: { ...window.DETROPICK_SETTINGS_DEFAULT.social, ...(data.social || {}) } };
        localStorage.setItem(SETTINGS_KEY, JSON.stringify(merged));
        return merged;
      }
      // Backend reachable but no settings saved yet — seed with defaults
      const defaults = JSON.parse(JSON.stringify(window.DETROPICK_SETTINGS_DEFAULT || {}));
      try {
        await apiPut("/api/settings", defaults);
      } catch (err) { /* non-fatal — will retry on next explicit save */ }
      return defaults;
    } catch (err) { /* fall through to local cache/defaults; loadProducts already reports status */ }
    try {
      const raw = localStorage.getItem(SETTINGS_KEY);
      if (raw) return { ...window.DETROPICK_SETTINGS_DEFAULT, ...JSON.parse(raw) };
    } catch (err) { /* fall through */ }
    return JSON.parse(JSON.stringify(window.DETROPICK_SETTINGS_DEFAULT || window.DETROPICK_SETTINGS || {}));
  }

  function saveSettings(activity) {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(workingSettings));
    setBackendStatus("saving");
    apiPut("/api/settings", workingSettings, activity)
      .then(() => setBackendStatus("live"))
      .catch((err) => {
        setBackendStatus("offline", err.message);
        toast(`Saved in this browser, but couldn't publish live: ${err.message}`, "error");
      });
  }

  // First-run migration: turns the old baked-in DETROPICK_CATEGORIES array
  // (js/products.js) into the new dynamic shape — id, order, and enabled —
  // and seeds the live backend with it. Runs at most once per project (as
  // soon as one save happens, /api/categories stops being empty).
  function migrateDefaultCategories() {
    const defaults = window.DETROPICK_CATEGORIES_DEFAULT || window.DETROPICK_CATEGORIES || [];
    return defaults.map((c, i) => ({
      id: i + 1,
      name: normalizeCategoryName(c.name),
      icon: c.icon || "fa-flask",
      description: c.description || "",
      enabled: true,
      order: i + 1
    }));
  }

  async function loadCategories() {
    try {
      const data = await apiGet("/api/categories");
      if (Array.isArray(data) && data.length) {
        localStorage.setItem(CATEGORIES_KEY, JSON.stringify(data));
        return data;
      }
      // Backend reachable but empty — first run. Migrate the old hardcoded list.
      const defaults = migrateDefaultCategories();
      try {
        await apiPut("/api/categories", defaults);
        toast("Migrated your existing categories into the new manageable system.", "success");
      } catch (err) {
        toast(`Connected, but couldn't seed live categories: ${err.message}`, "error");
      }
      return defaults;
    } catch (err) { /* fall through to local cache/defaults; loadProducts already reports status */ }
    try {
      const raw = localStorage.getItem(CATEGORIES_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed) && parsed.length) return parsed;
      }
    } catch (err) { /* fall through to defaults */ }
    return migrateDefaultCategories();
  }

  function saveCategories(activity) {
    localStorage.setItem(CATEGORIES_KEY, JSON.stringify(workingCategories));
    setBackendStatus("saving");
    apiPut("/api/categories", workingCategories, activity)
      .then(() => {
        setBackendStatus("live");
        window.DETROPICK_CATEGORIES = workingCategories;
      })
      .catch((err) => {
        setBackendStatus("offline", err.message);
        toast(`Saved in this browser, but couldn't publish live: ${err.message}`, "error");
      });
  }

  /* ==========================================================================
     ADVERTISEMENTS
     Same live-backend-is-source-of-truth pattern as products/categories/
     settings, except storage is one object ({ ads, positions }) rather than
     a bare array — see api/ads.js.
     ========================================================================== */
  function defaultAdPositions() {
    const obj = {};
    AD_POSITIONS.forEach((p) => { obj[p.id] = true; });
    return obj;
  }

  async function loadAds() {
    try {
      const data = await apiGet("/api/ads");
      if (data && Array.isArray(data.ads)) {
        const config = { ads: data.ads, positions: { ...defaultAdPositions(), ...(data.positions || {}) } };
        localStorage.setItem(ADS_KEY, JSON.stringify(config));
        return config;
      }
    } catch (err) { /* fall through to local cache/defaults */ }
    try {
      const raw = localStorage.getItem(ADS_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && Array.isArray(parsed.ads)) {
          return { ads: parsed.ads, positions: { ...defaultAdPositions(), ...(parsed.positions || {}) } };
        }
      }
    } catch (err) { /* fall through to defaults */ }
    return { ads: [], positions: defaultAdPositions() };
  }

  function saveAds(activity) {
    const payload = { ads: workingAds, positions: adPositionSettings };
    localStorage.setItem(ADS_KEY, JSON.stringify(payload));
    setBackendStatus("saving");
    apiPut("/api/ads", payload, activity)
      .then(() => setBackendStatus("live"))
      .catch((err) => {
        setBackendStatus("offline", err.message);
        toast(`Saved in this browser, but couldn't publish live: ${err.message}`, "error");
      });
  }

  /* ==========================================================================
     AUTH
     Every check is server-verified: on load we ask /api/auth (GET) whether
     our HttpOnly session cookie is currently valid — the client never
     decides this on its own. Login posts credentials to the server, which
     is the only place they're ever compared.
     ========================================================================== */
  function showLoginScreen(message) {
    const loginScreen = qs("#login-screen");
    const dashboard = qs("#admin-dashboard");
    if (dashboard) dashboard.classList.add("is-hidden");
    if (loginScreen) loginScreen.classList.remove("is-hidden");
    const errorEl = qs("#login-error");
    if (errorEl) errorEl.textContent = message || "";
  }

  async function initAuth() {
    const loginScreen = qs("#login-screen");
    const dashboard = qs("#admin-dashboard");

    function showOnly(el) {
      [loginScreen, dashboard].forEach((s) => s && s.classList.add("is-hidden"));
      el && el.classList.remove("is-hidden");
    }

    showOnly(null); // keep both hidden while we check

    let authenticated = false;
    try {
      const status = await apiGet("/api/auth");
      authenticated = !!status.authenticated;
      if (authenticated) currentAdminUsername = status.user || "";
    } catch (err) {
      authenticated = false;
    }

    if (authenticated) {
      showOnly(dashboard);
      bootDashboard();
    } else {
      showOnly(loginScreen);
    }

    const loginForm = qs("#login-form");
    if (loginForm) {
      loginForm.addEventListener("submit", async (e) => {
        e.preventDefault();
        const username = qs("#login-username").value.trim();
        const password = qs("#login-password").value;
        const submitBtn = loginForm.querySelector('button[type="submit"]');
        qs("#login-error").textContent = "";
        if (submitBtn) submitBtn.disabled = true;
        try {
          const res = await fetch("/api/auth", {
            method: "POST",
            credentials: "same-origin",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ username, password })
          });
          const data = await res.json().catch(() => ({}));
          if (!res.ok) {
            qs("#login-error").textContent = data.error || "Invalid username or password.";
            return;
          }
          currentAdminUsername = username;
          loginForm.reset();
          showOnly(dashboard);
          bootDashboard();
        } catch (err) {
          qs("#login-error").textContent = "Couldn't reach the server. Please try again.";
        } finally {
          if (submitBtn) submitBtn.disabled = false;
        }
      });
    }

    qsa("[data-logout]").forEach((btn) =>
      btn.addEventListener("click", async () => {
        try {
          await fetch("/api/auth", { method: "DELETE", credentials: "same-origin" });
        } catch (err) { /* clear the UI regardless */ }
        window.location.reload();
      })
    );
  }

  /* ==========================================================================
     NAVIGATION (Dashboard / Products / Categories / Settings)
     ========================================================================== */
  function initAdminNav() {
    qsa("[data-admin-nav]").forEach((link) => {
      link.addEventListener("click", (e) => {
        e.preventDefault();
        const target = link.dataset.adminNav;
        qsa("[data-admin-nav]").forEach((l) => l.classList.remove("is-active"));
        link.classList.add("is-active");
        qsa("[data-admin-view]").forEach((view) => view.classList.toggle("is-hidden", view.dataset.adminView !== target));
        qs("#admin-view-title").textContent = link.textContent.trim();
        qs(".admin-sidebar").classList.remove("is-open");
        if (target === "analytics") loadAndRenderAnalytics();
        if (target === "categories") renderCategoriesView();
        if (target === "ads") { renderAdPositionsGrid(); renderAdsOverview(); }
        if (target === "newsletter") loadAndRenderNewsletter();
        if (target === "activitylog") loadAndRenderActivityLog();
      });
    });

    const menuToggle = qs("#admin-menu-toggle");
    if (menuToggle) {
      menuToggle.addEventListener("click", () => qs(".admin-sidebar").classList.toggle("is-open"));
    }
  }

  /* ==========================================================================
     DASHBOARD VIEW
     ========================================================================== */
  function renderDashboard() {
    qs("#stat-total").textContent = workingProducts.length;
    qs("#stat-featured").textContent = workingProducts.filter((p) => p.featured).length;
    qs("#stat-trending").textContent = workingProducts.filter((p) => p.trending).length;
    qs("#stat-bestseller").textContent = workingProducts.filter((p) => p.bestSeller).length;
    qs("#stat-recent").textContent = workingProducts.filter((p) => p.recentlyAdded).length;

    const byCategory = {};
    workingProducts.forEach((p) => { byCategory[p.category] = (byCategory[p.category] || 0) + 1; });
    const catList = qs("#dashboard-category-breakdown");
    if (catList) {
      catList.innerHTML = [...workingCategories]
        .sort((a, b) => (a.order ?? 0) - (b.order ?? 0))
        .map((c) => `<li><i class="fa-solid ${c.icon}" aria-hidden="true"></i><span>${c.name}${c.enabled === false ? " (disabled)" : ""}</span><strong>${byCategory[c.name] || 0}</strong></li>`)
        .join("");
    }
  }

  /* ==========================================================================
     ANALYTICS VIEW
     Visitor/pageview/product-view/CTA-click data, read from /api/stats
     (which reads what the public site has been sending to /api/track).
     Refetched fresh every time the tab is opened or the date range changes.
     ========================================================================== */
  let analyticsRange = "30d";
  let latestAnalyticsJoined = [];
  const ANALYTICS_RANGE_LABELS = { today: "Today", "7d": "Last 7 Days", "30d": "Last 30 Days", "90d": "Last 90 Days", all: "All Time" };

  function formatPct(ratio) {
    return ratio == null ? "—" : `${(ratio * 100).toFixed(1)}%`;
  }

  function productThumbMarkup(product) {
    if (!product) return `<div class="product-thumb-cell"><i class="fa-solid fa-image" aria-hidden="true"></i></div>`;
    return `<div class="product-thumb-cell">${product.image ? `<img src="${product.image}" alt="" />` : `<i class="fa-solid ${product.icon || iconForCategory(product.category)}" aria-hidden="true"></i>`}</div>`;
  }

  // Merges the raw per-product numbers from the API with the current
  // product catalogue (for name/brand/category/image), and adds in every
  // catalogue product that has zero recorded activity so "zero clicks"
  // insights and the full table are complete, not just the tracked ones.
  function joinProductStats(rawProducts) {
    const byId = new Map(rawProducts.map((r) => [String(r.productId), r]));
    const joined = workingProducts.map((p) => {
      const raw = byId.get(String(p.id));
      const views = raw ? raw.views : 0;
      const clicks = raw ? raw.clicks : 0;
      return {
        product: p,
        name: `${p.brand} ${p.name}`,
        category: p.category || "",
        views,
        clicks,
        ctr: views > 0 ? clicks / views : null,
        previousViews: raw ? raw.previousViews : null,
        previousClicks: raw ? raw.previousClicks : null,
        card: raw ? raw.card : 0,
        top: raw ? raw.top : 0,
        middle: raw ? raw.middle : 0,
        bottom: raw ? raw.bottom : 0
      };
    });
    // Include activity for products that were since deleted, so historical
    // clicks/views aren't silently dropped from the table.
    rawProducts.forEach((raw) => {
      if (!workingProducts.some((p) => String(p.id) === String(raw.productId))) {
        joined.push({
          product: null,
          name: `Deleted product (#${raw.productId})`,
          category: "",
          views: raw.views,
          clicks: raw.clicks,
          ctr: raw.views > 0 ? raw.clicks / raw.views : null,
          previousViews: raw.previousViews,
          previousClicks: raw.previousClicks,
          card: raw.card, top: raw.top, middle: raw.middle, bottom: raw.bottom
        });
      }
    });
    return joined;
  }

  function computeInsights(range, summary, previousSummary, joined) {
    const insights = [];
    const withViews = joined.filter((j) => j.views > 0);

    const bestCtr = withViews.filter((j) => j.clicks > 0).sort((a, b) => b.ctr - a.ctr)[0];
    if (bestCtr) {
      insights.push({
        icon: "fa-trophy",
        text: `<strong>${bestCtr.name}</strong> is your highest-converting product — ${formatPct(bestCtr.ctr)} CTR (${bestCtr.clicks.toLocaleString()} clicks from ${bestCtr.views.toLocaleString()} views).`
      });
    }

    const mostViewed = [...withViews].sort((a, b) => b.views - a.views)[0];
    if (mostViewed) {
      insights.push({
        icon: "fa-eye",
        text: `<strong>${mostViewed.name}</strong> is your most-viewed product${range === "all" ? "" : " in this period"}, with ${mostViewed.views.toLocaleString()} views.`
      });
    }

    if (previousSummary) {
      const growers = joined
        .filter((j) => j.previousViews > 0)
        .map((j) => ({ ...j, growth: (j.views - j.previousViews) / j.previousViews }))
        .filter((j) => j.growth > 0)
        .sort((a, b) => b.growth - a.growth);
      if (growers.length) {
        const top = growers[0];
        insights.push({
          icon: "fa-arrow-trend-up",
          text: `<strong>${top.name}</strong> is growing fastest — views up ${Math.round(top.growth * 100)}% vs. the previous period.`
        });
      }
    }

    const needsAttention = withViews
      .filter((j) => j.views >= 5)
      .sort((a, b) => (a.ctr ?? 0) - (b.ctr ?? 0))[0];
    if (needsAttention && needsAttention !== bestCtr) {
      insights.push({
        icon: "fa-magnifying-glass-chart",
        text: `<strong>${needsAttention.name}</strong> has ${needsAttention.views.toLocaleString()} views but only ${needsAttention.clicks.toLocaleString()} click${needsAttention.clicks === 1 ? "" : "s"} (${formatPct(needsAttention.ctr)} CTR) — worth a closer look.`
      });
    }

    const zeroClickCount = joined.filter((j) => j.clicks === 0).length;
    if (joined.length) {
      insights.push({
        icon: "fa-circle-exclamation",
        text: `${zeroClickCount.toLocaleString()} of ${joined.length.toLocaleString()} products got zero Amazon clicks${range === "all" ? "" : " in this period"}.`
      });
    }

    return insights;
  }

  function renderInsights(insights) {
    const list = qs("#analytics-insights");
    if (!list) return;
    list.innerHTML = insights.length
      ? insights.map((i) => `<li><i class="fa-solid ${i.icon}" aria-hidden="true"></i><span>${i.text}</span></li>`).join("")
      : `<li class="insights-empty">Not enough data yet to generate insights.</li>`;
  }

  function renderTrend(data, range) {
    const trendWrap = qs("#analytics-trend");
    const trendCard = qs("#analytics-trend-card");
    const sub = qs("#analytics-trend-sub");
    if (!trendWrap) return;

    if (range === "today") {
      trendCard.style.display = "none";
      return;
    }
    trendCard.style.display = "";
    sub.textContent = data.trendIsCapped
      ? "Unique visitors per day, last 90 days shown (page views on hover)."
      : "Unique visitors per day (page views shown on hover).";

    const trend = data.trend || [];
    if (!trend.some((d) => d.visitors > 0 || d.pageviews > 0)) {
      trendWrap.innerHTML = `<p class="trend-chart__empty">No traffic recorded in this period yet.</p>`;
      return;
    }
    const maxVisitors = Math.max(1, ...trend.map((d) => d.visitors));
    trendWrap.innerHTML = trend
      .map((d) => {
        const heightPct = Math.round((d.visitors / maxVisitors) * 100);
        const label = new Date(`${d.date}T00:00:00Z`).toLocaleDateString(undefined, { day: "numeric", month: "short", timeZone: "UTC" });
        return `
        <div class="trend-chart__col" title="${label}: ${d.visitors} visitor${d.visitors === 1 ? "" : "s"}, ${d.pageviews} page view${d.pageviews === 1 ? "" : "s"}">
          <div class="trend-chart__bar" style="height:${Math.max(heightPct, 2)}%"></div>
          <span class="trend-chart__label">${label}</span>
        </div>`;
      })
      .join("");
  }

  function renderTop5(joined) {
    const body = qs("#analytics-top5-body");
    if (!body) return;
    const medals = ["🥇", "🥈", "🥉"];
    const top5 = joined.filter((j) => j.clicks > 0).sort((a, b) => b.clicks - a.clicks).slice(0, 5);
    body.innerHTML = top5.length
      ? top5
          .map(
            (j, i) => `
        <tr>
          <td>${medals[i] ? `<span class="rank-medal">${medals[i]}</span>` : `#${i + 1}`}</td>
          <td>${productThumbMarkup(j.product)}</td>
          <td>${j.name}</td>
          <td>${j.category || "—"}</td>
          <td>${j.views.toLocaleString()}</td>
          <td><strong>${j.clicks.toLocaleString()}</strong></td>
          <td>${formatPct(j.ctr)}</td>
        </tr>`
          )
          .join("")
      : `<tr><td colspan="7" class="table-empty">No Amazon clicks recorded in this period yet.</td></tr>`;
  }

  function renderBottom5(joined) {
    const body = qs("#analytics-bottom5-body");
    if (!body) return;
    const bottom5 = joined
      .filter((j) => j.views >= 5)
      .sort((a, b) => (a.ctr ?? 0) - (b.ctr ?? 0) || b.views - a.views)
      .slice(0, 5);
    body.innerHTML = bottom5.length
      ? bottom5
          .map(
            (j) => `
        <tr>
          <td>${j.name}</td>
          <td>${j.views.toLocaleString()}</td>
          <td>${j.clicks.toLocaleString()}</td>
          <td><span class="ctr-pill ${j.ctr < 0.02 ? "ctr-pill--low" : ""}">${formatPct(j.ctr)}</span></td>
        </tr>`
          )
          .join("")
      : `<tr><td colspan="4" class="table-empty">Not enough traffic yet to flag any product.</td></tr>`;
  }

  function renderProductTable(joined) {
    const body = qs("#analytics-clicks-body");
    if (!body) return;
    const rows = [...joined].filter((j) => j.views > 0 || j.clicks > 0).sort((a, b) => b.clicks - a.clicks);
    body.innerHTML = rows.length
      ? rows
          .map(
            (j) => `
        <tr>
          <td>${j.name}</td>
          <td>${j.views.toLocaleString()}</td>
          <td><strong>${j.clicks.toLocaleString()}</strong></td>
          <td>${formatPct(j.ctr)}</td>
          <td>${j.card}</td>
          <td>${j.top}</td>
          <td>${j.middle}</td>
          <td>${j.bottom}</td>
        </tr>`
          )
          .join("")
      : `<tr><td colspan="8" class="table-empty">No activity recorded in this period yet.</td></tr>`;
  }

  function renderTrafficSources(trafficSources) {
    const body = qs("#analytics-sources-body");
    if (!body) return;
    const rows = trafficSources || [];
    body.innerHTML = rows.length
      ? rows
          .map(
            (s) => `
        <tr>
          <td>${escapeHtml(s.source)}</td>
          <td>${s.visitors.toLocaleString()}</td>
          <td><strong>${s.amazonClicks.toLocaleString()}</strong></td>
          <td>${formatPct(s.ctr)}</td>
        </tr>`
          )
          .join("")
      : `<tr><td colspan="4" class="table-empty">No tagged or referred traffic recorded in this period yet.</td></tr>`;
  }

  function renderTopCampaigns(topCampaigns) {
    const body = qs("#analytics-top-campaigns-body");
    if (!body) return;
    const rows = topCampaigns || [];
    body.innerHTML = rows.length
      ? rows
          .map(
            (s) => `
        <tr>
          <td>${escapeHtml(s.source)}</td>
          <td>${s.visitors.toLocaleString()}</td>
          <td><strong>${s.amazonClicks.toLocaleString()}</strong></td>
          <td>${formatPct(s.ctr)}</td>
        </tr>`
          )
          .join("")
      : `<tr><td colspan="4" class="table-empty">No campaign data available for the selected period.</td></tr>`;
  }

  function renderCampaignOverview(campaignOverview) {
    const cards = qs("#campaign-overview-cards");
    const empty = qs("#campaign-overview-empty");
    if (!cards || !empty) return;

    if (!campaignOverview) {
      cards.classList.add("is-hidden");
      empty.classList.remove("is-hidden");
      return;
    }
    cards.classList.remove("is-hidden");
    empty.classList.add("is-hidden");

    qs("#campaign-overview-total").textContent = campaignOverview.totalCampaigns.toLocaleString();
    qs("#campaign-overview-best").textContent = campaignOverview.bestPerforming;
    qs("#campaign-overview-ctr").textContent = campaignOverview.highestCtr || "—";
    qs("#campaign-overview-clicks").textContent = campaignOverview.mostAmazonClicks;
    qs("#campaign-overview-visitors").textContent = campaignOverview.mostVisitors;
  }

  function exportAnalyticsCsv() {
    if (!latestAnalyticsJoined.length) {
      toast("Nothing to export yet.", "error");
      return;
    }
    const today = new Date().toISOString().slice(0, 10);
    const escapeCsv = (val) => `"${String(val).replace(/"/g, '""')}"`;
    const header = ["Product Name", "Product Views", "Amazon Clicks", "CTR", "Date"];
    const rows = latestAnalyticsJoined
      .filter((j) => j.views > 0 || j.clicks > 0)
      .map((j) => [j.name, j.views, j.clicks, j.ctr == null ? "" : (j.ctr * 100).toFixed(1) + "%", today].map(escapeCsv).join(","));
    const csv = [header.map(escapeCsv).join(","), ...rows].join("\n");
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `detropick-analytics-${ANALYTICS_RANGE_LABELS[analyticsRange].toLowerCase().replace(/\s+/g, "-")}-${today}.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    logActivityEvent("Import / Export", "Export Completed", "Exported analytics CSV");
  }

  async function loadAndRenderAnalytics() {
    const content = qs("#analytics-content");
    const emptyState = qs("#analytics-empty-state");
    const trendWrap = qs("#analytics-trend");
    const clicksBody = qs("#analytics-clicks-body");
    const sourcesBody = qs("#analytics-sources-body");
    const topCampaignsBody = qs("#analytics-top-campaigns-body");
    const spin = window.DetroPickLoaders.spinnerMarkup({ size: "sm", label: "Loading analytics" });
    if (trendWrap) trendWrap.innerHTML = `<p class="trend-chart__empty"><span class="inline-loading">${spin} Loading…</span></p>`;
    if (clicksBody) clicksBody.innerHTML = `<tr><td colspan="8" class="table-empty"><span class="inline-loading">${spin} Loading…</span></td></tr>`;
    if (sourcesBody) sourcesBody.innerHTML = `<tr><td colspan="4" class="table-empty"><span class="inline-loading">${spin} Loading…</span></td></tr>`;
    if (topCampaignsBody) topCampaignsBody.innerHTML = `<tr><td colspan="4" class="table-empty"><span class="inline-loading">${spin} Loading…</span></td></tr>`;

    let data;
    try {
      data = await apiGet(`/api/stats?range=${analyticsRange}`);
    } catch (err) {
      if (trendWrap) trendWrap.innerHTML = `<p class="trend-chart__empty">Couldn't load analytics. Try reopening this tab.</p>`;
      if (clicksBody) clicksBody.innerHTML = `<tr><td colspan="8" class="table-empty">Couldn't load analytics.</td></tr>`;
      if (sourcesBody) sourcesBody.innerHTML = `<tr><td colspan="4" class="table-empty">Couldn't load analytics.</td></tr>`;
      if (topCampaignsBody) topCampaignsBody.innerHTML = `<tr><td colspan="4" class="table-empty">Couldn't load analytics.</td></tr>`;
      return;
    }

    if (!data.hasAnyData) {
      content.classList.add("is-hidden");
      emptyState.classList.remove("is-hidden");
      return;
    }
    content.classList.remove("is-hidden");
    emptyState.classList.add("is-hidden");

    qs("#analytics-visitors").textContent = (data.summary.visitors || 0).toLocaleString();
    qs("#analytics-pageviews").textContent = (data.summary.pageviews || 0).toLocaleString();
    qs("#analytics-clicks").textContent = (data.summary.amazonClicks || 0).toLocaleString();
    qs("#analytics-ctr").textContent = formatPct(data.summary.ctr);

    const joined = joinProductStats(data.products || []);
    latestAnalyticsJoined = joined;

    renderInsights(computeInsights(analyticsRange, data.summary, data.previousSummary, joined));
    renderTrend(data, analyticsRange);
    renderTop5(joined);
    renderBottom5(joined);
    renderProductTable(joined);
    renderTrafficSources(data.trafficSources || []);
    renderTopCampaigns(data.topCampaigns || []);
    renderCampaignOverview(data.campaignOverview || null);
  }

  function initAnalyticsRangeControl() {
    const wrap = qs("#analytics-range");
    if (!wrap) return;
    wrap.querySelectorAll("[data-range]").forEach((btn) => {
      btn.addEventListener("click", () => {
        if (btn.dataset.range === analyticsRange) return;
        analyticsRange = btn.dataset.range;
        wrap.querySelectorAll("[data-range]").forEach((b) => b.classList.toggle("is-active", b === btn));
        loadAndRenderAnalytics();
      });
    });
    const exportBtn = qs("#export-analytics-btn");
    if (exportBtn) exportBtn.addEventListener("click", exportAnalyticsCsv);
  }

  /* ==========================================================================
     PDF EXPORT (shared helper — Newsletter + Activity Log)
     Lazily loads jsPDF + its autotable plugin from CDN on first use, so the
     dashboard doesn't pay for a PDF library on every page load — only when
     an admin actually clicks an "Export PDF" button.
     ========================================================================== */
  let pdfLibsPromise = null;
  function loadPdfLibs() {
    if (window.jspdf && window.jspdf.jsPDF) return Promise.resolve();
    if (pdfLibsPromise) return pdfLibsPromise;
    function loadScript(src) {
      return new Promise((resolve, reject) => {
        const script = document.createElement("script");
        script.src = src;
        script.onload = () => resolve();
        script.onerror = () => reject(new Error(`Couldn't load ${src}`));
        document.head.appendChild(script);
      });
    }
    pdfLibsPromise = loadScript("https://cdnjs.cloudflare.com/ajax/libs/jspdf/2.5.1/jspdf.umd.min.js")
      .then(() => loadScript("https://cdnjs.cloudflare.com/ajax/libs/jspdf-autotable/3.8.2/jspdf.plugin.autotable.min.js"));
    return pdfLibsPromise;
  }

  async function exportRowsAsPdf({ title, head, rows, filename }) {
    try {
      await loadPdfLibs();
    } catch (err) {
      toast("Couldn't load the PDF export library. Check your connection and try again.", "error");
      return false;
    }
    const { jsPDF } = window.jspdf;
    const doc = new jsPDF({ orientation: rows.length && head.length > 4 ? "landscape" : "portrait" });
    doc.setFontSize(14);
    doc.text(title, 14, 16);
    doc.setFontSize(9);
    doc.setTextColor(120);
    doc.text(`Exported ${new Date().toLocaleString()}`, 14, 22);
    doc.autoTable({
      head: [head],
      body: rows,
      startY: 27,
      styles: { fontSize: 8, cellPadding: 2 },
      headStyles: { fillColor: [0, 86, 253] },
      margin: { left: 14, right: 14 }
    });
    doc.save(filename);
    return true;
  }

  /* ==========================================================================
     NEWSLETTER VIEW
     ========================================================================== */


  function subscriberTimestamp(s) {
    const t = s.timestamp ? Date.parse(s.timestamp) : NaN;
    if (!Number.isNaN(t)) return t;
    const d = s.subscriptionDate ? Date.parse(s.subscriptionDate) : NaN;
    return Number.isNaN(d) ? 0 : d;
  }

  function renderNewsletterStats() {
    const now = new Date();
    const startOfToday = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
    const startOfWeek = startOfToday - 6 * 24 * 60 * 60 * 1000;
    const startOfMonth = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1);

    let today = 0, week = 0, month = 0;
    workingSubscribers.forEach((s) => {
      const t = subscriberTimestamp(s);
      if (t >= startOfToday) today++;
      if (t >= startOfWeek) week++;
      if (t >= startOfMonth) month++;
    });

    qs("#newsletter-stat-total").textContent = workingSubscribers.length.toLocaleString();
    qs("#newsletter-stat-today").textContent = today.toLocaleString();
    qs("#newsletter-stat-week").textContent = week.toLocaleString();
    qs("#newsletter-stat-month").textContent = month.toLocaleString();
  }

  function getFilteredSortedSubscribers() {
    let list = [...workingSubscribers];
    if (newsletterQuery.trim()) {
      const q = newsletterQuery.trim().toLowerCase();
      list = list.filter((s) => (s.email || "").toLowerCase().includes(q));
    }
    const { key, dir } = newsletterSort;
    list.sort((a, b) => {
      let av, bv;
      if (key === "date") {
        av = subscriberTimestamp(a);
        bv = subscriberTimestamp(b);
      } else {
        av = (a.email || "").toLowerCase();
        bv = (b.email || "").toLowerCase();
      }
      if (av < bv) return dir === "asc" ? -1 : 1;
      if (av > bv) return dir === "asc" ? 1 : -1;
      return 0;
    });
    return list;
  }

  function updateNewsletterBulkButton() {
    const btn = qs("#newsletter-delete-selected-btn");
    if (!btn) return;
    btn.disabled = newsletterSelectedIds.size === 0;
    btn.innerHTML = newsletterSelectedIds.size
      ? `<i class="fa-solid fa-trash" aria-hidden="true"></i> Delete selected (${newsletterSelectedIds.size})`
      : `<i class="fa-solid fa-trash" aria-hidden="true"></i> Delete selected`;
  }

  function renderNewsletterTable() {
    const tbody = qs("#newsletter-table-body");
    if (!tbody) return;
    const list = getFilteredSortedSubscribers();
    const countLabel = qs("#newsletter-count-label");
    if (countLabel) {
      countLabel.textContent = `${list.length} of ${workingSubscribers.length} subscriber${workingSubscribers.length === 1 ? "" : "s"}`;
    }

    // Drop selections for subscribers no longer present (e.g. after a delete).
    const presentIds = new Set(workingSubscribers.map((s) => String(s.id)));
    newsletterSelectedIds.forEach((id) => { if (!presentIds.has(id)) newsletterSelectedIds.delete(id); });

    if (!list.length) {
      tbody.innerHTML = `<tr><td colspan="6" class="table-empty">${workingSubscribers.length ? "No subscribers match your search." : "No subscribers yet."}</td></tr>`;
    } else {
      tbody.innerHTML = list
        .map((s) => {
          const id = String(s.id);
          const checked = newsletterSelectedIds.has(id) ? "checked" : "";
          const status = s.status || "active";
          return `
        <tr data-id="${id}">
          <td><input type="checkbox" class="newsletter-row-check" data-id="${id}" ${checked} aria-label="Select subscriber" /></td>
          <td>${escapeHtml(s.email || "")}</td>
          <td>${escapeHtml(s.subscriptionDate || "—")}</td>
          <td>${escapeHtml(s.subscriptionTime || "—")}</td>
          <td><span class="badge badge--${slugify(status)}">${escapeHtml(status)}</span></td>
          <td class="col-actions">
            <button type="button" class="icon-btn icon-btn--danger" data-delete-subscriber="${id}" aria-label="Delete subscriber"><i class="fa-solid fa-trash"></i></button>
          </td>
        </tr>`;
        })
        .join("");
    }

    const selectAll = qs("#newsletter-select-all");
    if (selectAll) {
      selectAll.checked = list.length > 0 && list.every((s) => newsletterSelectedIds.has(String(s.id)));
      selectAll.indeterminate = !selectAll.checked && list.some((s) => newsletterSelectedIds.has(String(s.id)));
    }
    updateNewsletterBulkButton();
  }

  async function loadAndRenderNewsletter() {
    const tbody = qs("#newsletter-table-body");
    if (tbody && !newsletterLoaded) tbody.innerHTML = `<tr><td colspan="6" class="table-empty"><span class="inline-loading">${window.DetroPickLoaders.spinnerMarkup({ size: "sm", label: "Loading subscribers" })} Loading…</span></td></tr>`;
    try {
      workingSubscribers = await apiGet("/api/newsletter");
      newsletterLoaded = true;
    } catch (err) {
      if (tbody) tbody.innerHTML = `<tr><td colspan="6" class="table-empty">Couldn't load subscribers: ${escapeHtml(err.message)}</td></tr>`;
      return;
    }
    renderNewsletterStats();
    renderNewsletterTable();
  }

  function exportNewsletterCsv() {
    if (!workingSubscribers.length) {
      toast("Nothing to export yet.", "error");
      return;
    }
    const escapeCsv = (val) => `"${String(val == null ? "" : val).replace(/"/g, '""')}"`;
    // "Email" (rather than "Email Address") is what Brevo, Mailchimp,
    // ConvertKit/Kit, and Beehiiv all auto-detect as the address column on
    // import, so the file drops straight in without manual field mapping.
    const header = ["Email", "Subscription Date", "Subscription Time", "Timestamp", "Status"];
    const list = getFilteredSortedSubscribers();
    const rows = list.map((s) =>
      [s.email, s.subscriptionDate, s.subscriptionTime, s.timestamp, s.status || "active"].map(escapeCsv).join(",")
    );
    const csv = [header.map(escapeCsv).join(","), ...rows].join("\n");
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const today = new Date().toISOString().slice(0, 10);
    const a = document.createElement("a");
    a.href = url;
    a.download = `detropick-newsletter-subscribers-${today}.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    logActivityEvent("Import / Export", "Export Completed", `Exported newsletter CSV (${list.length} subscribers)`);
  }

  async function exportNewsletterPdf() {
    if (!workingSubscribers.length) {
      toast("Nothing to export yet.", "error");
      return;
    }
    const list = getFilteredSortedSubscribers();
    const rows = list.map((s) => [s.email, s.subscriptionDate || "—", s.subscriptionTime || "—", s.status || "active"]);
    const today = new Date().toISOString().slice(0, 10);
    const ok = await exportRowsAsPdf({
      title: "DetroPick — Newsletter Subscribers",
      head: ["Email", "Subscription Date", "Subscription Time", "Status"],
      rows,
      filename: `detropick-newsletter-subscribers-${today}.pdf`
    });
    if (ok) logActivityEvent("Import / Export", "Export Completed", `Exported newsletter PDF (${list.length} subscribers)`);
  }

  async function deleteSubscribers(ids) {
    try {
      const result = await apiDelete("/api/newsletter", { ids });
      workingSubscribers = workingSubscribers.filter((s) => !ids.includes(String(s.id)));
      ids.forEach((id) => newsletterSelectedIds.delete(id));
      renderNewsletterStats();
      renderNewsletterTable();
      toast(`Deleted ${result.removed} subscriber${result.removed === 1 ? "" : "s"}.`, "success");
    } catch (err) {
      toast(`Couldn't delete: ${err.message}`, "error");
    }
  }

  async function deleteAllSubscribers() {
    try {
      const result = await apiDelete("/api/newsletter", { all: true });
      workingSubscribers = [];
      newsletterSelectedIds.clear();
      renderNewsletterStats();
      renderNewsletterTable();
      toast(`Deleted ${result.removed} subscriber${result.removed === 1 ? "" : "s"}.`, "success");
    } catch (err) {
      toast(`Couldn't delete: ${err.message}`, "error");
    }
  }

  function initNewsletterView() {
    const searchInput = qs("#newsletter-search");
    if (searchInput) {
      searchInput.addEventListener("input", () => {
        newsletterQuery = searchInput.value;
        renderNewsletterTable();
      });
    }

    const sortSelect = qs("#newsletter-sort");
    if (sortSelect) {
      sortSelect.addEventListener("change", () => {
        const [key, dir] = sortSelect.value.split(":");
        newsletterSort = { key, dir };
        renderNewsletterTable();
      });
    }

    const refreshBtn = qs("#newsletter-refresh-btn");
    if (refreshBtn) refreshBtn.addEventListener("click", () => loadAndRenderNewsletter());

    const exportBtn = qs("#newsletter-export-btn");
    if (exportBtn) exportBtn.addEventListener("click", exportNewsletterCsv);

    const exportPdfBtn = qs("#newsletter-export-pdf-btn");
    if (exportPdfBtn) exportPdfBtn.addEventListener("click", exportNewsletterPdf);

    const selectAll = qs("#newsletter-select-all");
    if (selectAll) {
      selectAll.addEventListener("change", () => {
        const visible = getFilteredSortedSubscribers();
        if (selectAll.checked) {
          visible.forEach((s) => newsletterSelectedIds.add(String(s.id)));
        } else {
          visible.forEach((s) => newsletterSelectedIds.delete(String(s.id)));
        }
        renderNewsletterTable();
      });
    }

    const deleteSelectedBtn = qs("#newsletter-delete-selected-btn");
    if (deleteSelectedBtn) {
      deleteSelectedBtn.addEventListener("click", async () => {
        const ids = Array.from(newsletterSelectedIds);
        if (!ids.length) return;
        const ok = await confirmAction({
          title: "Delete selected subscribers?",
          message: `${ids.length} subscriber${ids.length === 1 ? "" : "s"} will be permanently removed. This can't be undone.`,
          confirmLabel: "Delete",
          danger: true
        });
        if (!ok) return;
        await deleteSubscribers(ids);
      });
    }

    const deleteAllBtn = qs("#newsletter-delete-all-btn");
    if (deleteAllBtn) {
      deleteAllBtn.addEventListener("click", async () => {
        if (!workingSubscribers.length) {
          toast("There are no subscribers to delete.", "error");
          return;
        }
        const ok = await confirmAction({
          title: "Delete all subscribers?",
          message: `All ${workingSubscribers.length} subscriber${workingSubscribers.length === 1 ? "" : "s"} will be permanently removed. This can't be undone.`,
          confirmLabel: "Delete all",
          danger: true
        });
        if (!ok) return;
        await deleteAllSubscribers();
      });
    }

    const tbody = qs("#newsletter-table-body");
    if (tbody) {
      tbody.addEventListener("change", (e) => {
        const check = e.target.closest(".newsletter-row-check");
        if (!check) return;
        const id = check.dataset.id;
        if (check.checked) newsletterSelectedIds.add(id);
        else newsletterSelectedIds.delete(id);
        updateNewsletterBulkButton();
        const selectAllBox = qs("#newsletter-select-all");
        if (selectAllBox) {
          const visible = getFilteredSortedSubscribers();
          selectAllBox.checked = visible.length > 0 && visible.every((s) => newsletterSelectedIds.has(String(s.id)));
          selectAllBox.indeterminate = !selectAllBox.checked && visible.some((s) => newsletterSelectedIds.has(String(s.id)));
        }
      });

      tbody.addEventListener("click", async (e) => {
        const delBtn = e.target.closest("[data-delete-subscriber]");
        if (!delBtn) return;
        const id = delBtn.dataset.deleteSubscriber;
        const subscriber = workingSubscribers.find((s) => String(s.id) === id);
        const ok = await confirmAction({
          title: "Delete this subscriber?",
          message: `${subscriber ? subscriber.email : "This subscriber"} will be permanently removed. This can't be undone.`,
          confirmLabel: "Delete",
          danger: true
        });
        if (!ok) return;
        await deleteSubscribers([id]);
      });
    }
  }

  /* ==========================================================================
     ACTIVITY LOG VIEW
     ========================================================================== */
  function activityLogTimestamp(entry) {
    const t = entry.timestamp ? Date.parse(entry.timestamp) : NaN;
    return Number.isNaN(t) ? 0 : t;
  }

  function renderActivityLogStats() {
    const now = new Date();
    const startOfToday = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
    const startOfWeek = startOfToday - 6 * 24 * 60 * 60 * 1000;
    const startOfMonth = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1);

    let today = 0, week = 0, month = 0;
    workingActivityLog.forEach((e) => {
      const t = activityLogTimestamp(e);
      if (t >= startOfToday) today++;
      if (t >= startOfWeek) week++;
      if (t >= startOfMonth) month++;
    });

    qs("#activitylog-stat-total").textContent = workingActivityLog.length.toLocaleString();
    qs("#activitylog-stat-today").textContent = today.toLocaleString();
    qs("#activitylog-stat-week").textContent = week.toLocaleString();
    qs("#activitylog-stat-month").textContent = month.toLocaleString();
  }

  // Filter dropdown options are derived from whatever's actually in the
  // log, so they always reflect real data instead of a hardcoded list that
  // could drift from what different endpoints actually log.
  function populateActivityLogFilters() {
    const moduleSelect = qs("#activitylog-module-filter");
    const actionSelect = qs("#activitylog-action-filter");
    if (!moduleSelect || !actionSelect) return;

    const modules = Array.from(new Set(workingActivityLog.map((e) => e.module).filter(Boolean))).sort();
    const actions = Array.from(new Set(workingActivityLog.map((e) => e.actionType).filter(Boolean))).sort();

    const currentModule = moduleSelect.value;
    moduleSelect.innerHTML = `<option value="">All modules</option>` +
      modules.map((m) => `<option value="${escapeHtml(m)}">${escapeHtml(m)}</option>`).join("");
    if (modules.includes(currentModule)) moduleSelect.value = currentModule;

    const currentAction = actionSelect.value;
    actionSelect.innerHTML = `<option value="">All action types</option>` +
      actions.map((a) => `<option value="${escapeHtml(a)}">${escapeHtml(a)}</option>`).join("");
    if (actions.includes(currentAction)) actionSelect.value = currentAction;
  }

  function getFilteredSortedActivityLog() {
    let list = [...workingActivityLog];
    if (activityLogModuleFilter) list = list.filter((e) => e.module === activityLogModuleFilter);
    if (activityLogActionFilter) list = list.filter((e) => e.actionType === activityLogActionFilter);
    if (activityLogQuery.trim()) {
      const q = activityLogQuery.trim().toLowerCase();
      list = list.filter((e) =>
        (e.description || "").toLowerCase().includes(q) ||
        (e.module || "").toLowerCase().includes(q) ||
        (e.actionType || "").toLowerCase().includes(q)
      );
    }
    const dir = activityLogSort.dir === "asc" ? 1 : -1;
    list.sort((a, b) => (activityLogTimestamp(a) - activityLogTimestamp(b)) * dir);
    return list;
  }

  function updateActivityLogBulkButton() {
    const btn = qs("#activitylog-delete-selected-btn");
    if (!btn) return;
    btn.disabled = activityLogSelectedIds.size === 0;
    btn.innerHTML = activityLogSelectedIds.size
      ? `<i class="fa-solid fa-trash" aria-hidden="true"></i> Delete selected (${activityLogSelectedIds.size})`
      : `<i class="fa-solid fa-trash" aria-hidden="true"></i> Delete selected`;
  }

  function renderActivityLogPagination(totalItems, totalPages) {
    const wrap = qs("#activitylog-pagination");
    if (!wrap) return;
    if (totalPages <= 1) {
      wrap.innerHTML = "";
      return;
    }
    wrap.innerHTML = `
      <button type="button" class="btn btn--ghost btn--small" id="activitylog-prev-page" ${activityLogPage <= 1 ? "disabled" : ""}><i class="fa-solid fa-chevron-left" aria-hidden="true"></i> Prev</button>
      <span>Page ${activityLogPage} of ${totalPages}</span>
      <button type="button" class="btn btn--ghost btn--small" id="activitylog-next-page" ${activityLogPage >= totalPages ? "disabled" : ""}>Next <i class="fa-solid fa-chevron-right" aria-hidden="true"></i></button>
    `;
    const prevBtn = qs("#activitylog-prev-page");
    const nextBtn = qs("#activitylog-next-page");
    if (prevBtn) prevBtn.addEventListener("click", () => { activityLogPage = Math.max(1, activityLogPage - 1); renderActivityLogTable(); });
    if (nextBtn) nextBtn.addEventListener("click", () => { activityLogPage = Math.min(totalPages, activityLogPage + 1); renderActivityLogTable(); });
  }

  function renderActivityLogTable() {
    const tbody = qs("#activitylog-table-body");
    if (!tbody) return;
    const filtered = getFilteredSortedActivityLog();
    const countLabel = qs("#activitylog-count-label");
    if (countLabel) {
      countLabel.textContent = `${filtered.length} of ${workingActivityLog.length} activit${workingActivityLog.length === 1 ? "y" : "ies"}`;
    }

    const presentIds = new Set(workingActivityLog.map((e) => String(e.id)));
    activityLogSelectedIds.forEach((id) => { if (!presentIds.has(id)) activityLogSelectedIds.delete(id); });

    const totalPages = Math.max(1, Math.ceil(filtered.length / ACTIVITY_LOG_PAGE_SIZE));
    if (activityLogPage > totalPages) activityLogPage = totalPages;
    const start = (activityLogPage - 1) * ACTIVITY_LOG_PAGE_SIZE;
    const pageItems = filtered.slice(start, start + ACTIVITY_LOG_PAGE_SIZE);

    if (!pageItems.length) {
      tbody.innerHTML = `<tr><td colspan="11" class="table-empty">${workingActivityLog.length ? "No activity matches your search/filters." : "No activity logged yet."}</td></tr>`;
    } else {
      tbody.innerHTML = pageItems
        .map((e) => {
          const id = String(e.id);
          const checked = activityLogSelectedIds.has(id) ? "checked" : "";
          const isAuth = e.module === "Authentication";

          let statusCell = "—";
          if (e.status === "Success") statusCell = `<span class="status-pill status-pill--success">Success</span>`;
          else if (e.status === "Failed") statusCell = `<span class="status-pill status-pill--fail">Failed</span>`;

          const locationParts = [e.city, e.region, e.country].filter((v) => v && v !== "Unknown");
          const locationCell = isAuth ? escapeHtml(locationParts.length ? locationParts.join(", ") : (e.country || "—")) : "—";

          let deviceCell = "—";
          if (isAuth) {
            const deviceLine = [e.browser, e.os, e.deviceType].filter(Boolean).join(" · ");
            const statusBadge = e.deviceStatus === "New Device"
              ? `<span class="status-pill status-pill--new">New Device</span>`
              : e.deviceStatus === "Known Device"
                ? `<span class="status-pill status-pill--known">Known Device</span>`
                : "";
            deviceCell = `${escapeHtml(deviceLine || "—")}${statusBadge ? ` ${statusBadge}` : ""}`;
          }

          const ipCell = isAuth ? escapeHtml(maskIpForDisplay(e.ip)) : "—";

          return `
        <tr data-id="${id}">
          <td><input type="checkbox" class="activitylog-row-check" data-id="${id}" ${checked} aria-label="Select log entry" /></td>
          <td>${escapeHtml(e.date || "—")}</td>
          <td>${escapeHtml(e.time || "—")}</td>
          <td><span class="badge">${escapeHtml(e.module || "—")}</span></td>
          <td>${escapeHtml(e.actionType || "—")}</td>
          <td>${statusCell}</td>
          <td>${escapeHtml(e.description || "")}</td>
          <td>${ipCell}</td>
          <td>${locationCell}</td>
          <td>${deviceCell}</td>
          <td class="col-actions">
            <button type="button" class="icon-btn icon-btn--danger" data-delete-log="${id}" aria-label="Delete log entry"><i class="fa-solid fa-trash"></i></button>
          </td>
        </tr>`;
        })
        .join("");
    }

    const selectAll = qs("#activitylog-select-all");
    if (selectAll) {
      selectAll.checked = pageItems.length > 0 && pageItems.every((e) => activityLogSelectedIds.has(String(e.id)));
      selectAll.indeterminate = !selectAll.checked && pageItems.some((e) => activityLogSelectedIds.has(String(e.id)));
    }
    updateActivityLogBulkButton();
    renderActivityLogPagination(filtered.length, totalPages);
  }

  async function loadAndRenderActivityLog() {
    const tbody = qs("#activitylog-table-body");
    if (tbody && !activityLogLoaded) tbody.innerHTML = `<tr><td colspan="11" class="table-empty"><span class="inline-loading">${window.DetroPickLoaders.spinnerMarkup({ size: "sm", label: "Loading activity log" })} Loading…</span></td></tr>`;
    try {
      workingActivityLog = await apiGet("/api/activitylog");
      activityLogLoaded = true;
    } catch (err) {
      if (tbody) tbody.innerHTML = `<tr><td colspan="11" class="table-empty">Couldn't load the activity log: ${escapeHtml(err.message)}</td></tr>`;
      return;
    }
    renderActivityLogStats();
    populateActivityLogFilters();
    renderActivityLogTable();
  }

  function exportActivityLogCsv() {
    if (!workingActivityLog.length) {
      toast("Nothing to export yet.", "error");
      return;
    }
    const escapeCsv = (val) => `"${String(val == null ? "" : val).replace(/"/g, '""')}"`;
    const header = [
      "Date", "Time", "Timestamp", "Module", "Action Type", "Status", "Description",
      "IP Address", "Country", "Region/State", "City",
      "Browser", "Operating System", "Device Type", "User Agent", "Device Status"
    ];
    const list = getFilteredSortedActivityLog();
    const rows = list.map((e) =>
      [
        e.date, e.time, e.timestamp, e.module, e.actionType, e.status || "", e.description,
        e.ip || "", e.country || "", e.region || "", e.city || "",
        e.browser || "", e.os || "", e.deviceType || "", e.userAgent || "", e.deviceStatus || ""
      ].map(escapeCsv).join(",")
    );
    const csv = [header.map(escapeCsv).join(","), ...rows].join("\n");
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const today = new Date().toISOString().slice(0, 10);
    const a = document.createElement("a");
    a.href = url;
    a.download = `detropick-activity-log-${today}.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    logActivityEvent("Import / Export", "Export Completed", `Exported activity log CSV (${list.length} entries)`);
  }

  async function exportActivityLogPdf() {
    if (!workingActivityLog.length) {
      toast("Nothing to export yet.", "error");
      return;
    }
    const list = getFilteredSortedActivityLog();
    const hasAuthEntries = list.some((e) => e.module === "Authentication");
    const rows = list.map((e) => {
      const base = [e.date || "—", e.time || "—", e.module || "—", e.actionType || "—", e.status || "—", e.description || ""];
      if (!hasAuthEntries) return base;
      return base.concat([
        e.ip || "—", [e.city, e.region, e.country].filter((v) => v && v !== "Unknown").join(", ") || e.country || "—",
        e.browser || "—", e.os || "—", e.deviceType || "—", e.deviceStatus || "—"
      ]);
    });
    const head = ["Date", "Time", "Module", "Action", "Status", "Description"]
      .concat(hasAuthEntries ? ["IP Address", "Location", "Browser", "OS", "Device Type", "Device Status"] : []);
    const today = new Date().toISOString().slice(0, 10);
    const ok = await exportRowsAsPdf({
      title: "DetroPick — Activity Log",
      head,
      rows,
      filename: `detropick-activity-log-${today}.pdf`
    });
    if (ok) logActivityEvent("Import / Export", "Export Completed", `Exported activity log PDF (${list.length} entries)`);
  }

  async function deleteActivityLogEntries(ids) {
    try {
      const result = await apiDelete("/api/activitylog", { ids });
      workingActivityLog = workingActivityLog.filter((e) => !ids.includes(String(e.id)));
      ids.forEach((id) => activityLogSelectedIds.delete(id));
      renderActivityLogStats();
      populateActivityLogFilters();
      renderActivityLogTable();
      toast(`Deleted ${result.removed} log entr${result.removed === 1 ? "y" : "ies"}.`, "success");
    } catch (err) {
      toast(`Couldn't delete: ${err.message}`, "error");
    }
  }

  async function clearActivityLog() {
    try {
      const result = await apiDelete("/api/activitylog", { all: true });
      workingActivityLog = [];
      activityLogSelectedIds.clear();
      renderActivityLogStats();
      populateActivityLogFilters();
      renderActivityLogTable();
      toast(`Cleared ${result.removed} log entr${result.removed === 1 ? "y" : "ies"}.`, "success");
    } catch (err) {
      toast(`Couldn't clear the activity log: ${err.message}`, "error");
    }
  }

  function initActivityLogView() {
    const searchInput = qs("#activitylog-search");
    if (searchInput) {
      searchInput.addEventListener("input", () => {
        activityLogQuery = searchInput.value;
        activityLogPage = 1;
        renderActivityLogTable();
      });
    }

    const moduleFilter = qs("#activitylog-module-filter");
    if (moduleFilter) {
      moduleFilter.addEventListener("change", () => {
        activityLogModuleFilter = moduleFilter.value;
        activityLogPage = 1;
        renderActivityLogTable();
      });
    }

    const actionFilter = qs("#activitylog-action-filter");
    if (actionFilter) {
      actionFilter.addEventListener("change", () => {
        activityLogActionFilter = actionFilter.value;
        activityLogPage = 1;
        renderActivityLogTable();
      });
    }

    const sortSelect = qs("#activitylog-sort");
    if (sortSelect) {
      sortSelect.addEventListener("change", () => {
        const [key, dir] = sortSelect.value.split(":");
        activityLogSort = { key, dir };
        renderActivityLogTable();
      });
    }

    const refreshBtn = qs("#activitylog-refresh-btn");
    if (refreshBtn) refreshBtn.addEventListener("click", () => loadAndRenderActivityLog());

    const exportCsvBtn = qs("#activitylog-export-csv-btn");
    if (exportCsvBtn) exportCsvBtn.addEventListener("click", exportActivityLogCsv);

    const exportPdfBtn = qs("#activitylog-export-pdf-btn");
    if (exportPdfBtn) exportPdfBtn.addEventListener("click", exportActivityLogPdf);

    const selectAll = qs("#activitylog-select-all");
    if (selectAll) {
      selectAll.addEventListener("change", () => {
        const start = (activityLogPage - 1) * ACTIVITY_LOG_PAGE_SIZE;
        const pageItems = getFilteredSortedActivityLog().slice(start, start + ACTIVITY_LOG_PAGE_SIZE);
        if (selectAll.checked) {
          pageItems.forEach((e) => activityLogSelectedIds.add(String(e.id)));
        } else {
          pageItems.forEach((e) => activityLogSelectedIds.delete(String(e.id)));
        }
        renderActivityLogTable();
      });
    }

    const deleteSelectedBtn = qs("#activitylog-delete-selected-btn");
    if (deleteSelectedBtn) {
      deleteSelectedBtn.addEventListener("click", async () => {
        const ids = Array.from(activityLogSelectedIds);
        if (!ids.length) return;
        const ok = await confirmAction({
          title: "Delete selected log entries?",
          message: `${ids.length} log entr${ids.length === 1 ? "y" : "ies"} will be permanently removed. This can't be undone.`,
          confirmLabel: "Delete",
          danger: true
        });
        if (!ok) return;
        await deleteActivityLogEntries(ids);
      });
    }

    const clearAllBtn = qs("#activitylog-clear-all-btn");
    if (clearAllBtn) {
      clearAllBtn.addEventListener("click", async () => {
        if (!workingActivityLog.length) {
          toast("There's no activity to clear.", "error");
          return;
        }
        const ok = await confirmAction({
          title: "Clear the activity log?",
          message: `All ${workingActivityLog.length} log entries will be permanently removed. This can't be undone.`,
          confirmLabel: "Clear all",
          danger: true
        });
        if (!ok) return;
        await clearActivityLog();
      });
    }

    const tbody = qs("#activitylog-table-body");
    if (tbody) {
      tbody.addEventListener("change", (e) => {
        const check = e.target.closest(".activitylog-row-check");
        if (!check) return;
        const id = check.dataset.id;
        if (check.checked) activityLogSelectedIds.add(id);
        else activityLogSelectedIds.delete(id);
        updateActivityLogBulkButton();
        const selectAllBox = qs("#activitylog-select-all");
        if (selectAllBox) {
          const start = (activityLogPage - 1) * ACTIVITY_LOG_PAGE_SIZE;
          const pageItems = getFilteredSortedActivityLog().slice(start, start + ACTIVITY_LOG_PAGE_SIZE);
          selectAllBox.checked = pageItems.length > 0 && pageItems.every((e) => activityLogSelectedIds.has(String(e.id)));
          selectAllBox.indeterminate = !selectAllBox.checked && pageItems.some((e) => activityLogSelectedIds.has(String(e.id)));
        }
      });

      tbody.addEventListener("click", async (e) => {
        const delBtn = e.target.closest("[data-delete-log]");
        if (!delBtn) return;
        const id = delBtn.dataset.deleteLog;
        const ok = await confirmAction({
          title: "Delete this log entry?",
          message: "This can't be undone.",
          confirmLabel: "Delete",
          danger: true
        });
        if (!ok) return;
        await deleteActivityLogEntries([id]);
      });
    }
  }

  /* ==========================================================================
     PRODUCTS VIEW — table
     ========================================================================== */
  function getFilteredSortedProducts() {
    let list = [...workingProducts];
    if (tableQuery.trim()) {
      const q = tableQuery.trim().toLowerCase();
      list = list.filter((p) => `${p.brand} ${p.name} ${p.category}`.toLowerCase().includes(q));
    }
    const { key, dir } = tableSort;
    list.sort((a, b) => {
      let av = a[key];
      let bv = b[key];
      if (typeof av === "string") { av = av.toLowerCase(); bv = (bv || "").toLowerCase(); }
      if (av < bv) return dir === "asc" ? -1 : 1;
      if (av > bv) return dir === "asc" ? 1 : -1;
      return 0;
    });
    return list;
  }

  function flagIcons(p) {
    const flags = [
      { on: p.featured, label: "Featured", icon: "fa-star" },
      { on: p.trending, label: "Trending", icon: "fa-arrow-trend-up" },
      { on: p.bestSeller, label: "Best Seller", icon: "fa-trophy" },
      { on: p.recentlyAdded, label: "Recently Added", icon: "fa-sparkles" }
    ];
    return flags
      .map((f) => `<span class="flag-dot ${f.on ? "is-on" : ""}" title="${f.label}${f.on ? "" : " — off"}"><i class="fa-solid ${f.icon}" aria-hidden="true"></i></span>`)
      .join("");
  }

  function renderProductsTable() {
    const tbody = qs("#products-table-body");
    if (!tbody) return;
    const list = getFilteredSortedProducts();
    qs("#products-count-label").textContent = `${list.length} of ${workingProducts.length} product${workingProducts.length === 1 ? "" : "s"}`;

    if (!list.length) {
      tbody.innerHTML = `<tr><td colspan="8" class="table-empty">No products match your search.</td></tr>`;
      return;
    }

    const orderedIds = [...workingProducts].sort((a, b) => (a.order ?? a.id) - (b.order ?? b.id)).map((p) => p.id);

    tbody.innerHTML = list
      .map((p) => {
        const posIndex = orderedIds.indexOf(p.id);
        return `
        <tr data-id="${p.id}">
          <td class="col-reorder">
            <button type="button" class="icon-btn icon-btn--tiny" data-move="up" data-id="${p.id}" ${posIndex === 0 ? "disabled" : ""} aria-label="Move up"><i class="fa-solid fa-caret-up"></i></button>
            <button type="button" class="icon-btn icon-btn--tiny" data-move="down" data-id="${p.id}" ${posIndex === orderedIds.length - 1 ? "disabled" : ""} aria-label="Move down"><i class="fa-solid fa-caret-down"></i></button>
          </td>
          <td class="col-media">
            <div class="table-thumb product-media--${slugify(p.category)}">
              ${p.image ? `<img src="${p.image}" alt="" />` : `<i class="fa-solid ${p.icon || iconForCategory(p.category)}"></i>`}
            </div>
          </td>
          <td>
            <div class="table-name">${p.name}</div>
            <div class="table-sub">${p.brand}</div>
          </td>
          <td>${p.category || "—"}</td>
          <td>${(p.rating ?? 0).toFixed(1)} <span class="table-sub">(${(p.reviewCount || 0).toLocaleString()})</span></td>
          <td>${p.badge ? `<span class="badge badge--${slugify(p.badge)}">${p.badge}</span>` : `<span class="table-sub">—</span>`}</td>
          <td class="col-flags">${flagIcons(p)}</td>
          <td class="col-actions">
            <button type="button" class="icon-btn" data-edit="${p.id}" aria-label="Edit"><i class="fa-solid fa-pen"></i></button>
            <button type="button" class="icon-btn" data-duplicate="${p.id}" aria-label="Duplicate"><i class="fa-solid fa-copy"></i></button>
            <button type="button" class="icon-btn icon-btn--danger" data-delete="${p.id}" aria-label="Delete"><i class="fa-solid fa-trash"></i></button>
          </td>
        </tr>`;
      })
      .join("");
  }

  function moveProduct(id, direction) {
    const ordered = [...workingProducts].sort((a, b) => (a.order ?? a.id) - (b.order ?? b.id));
    const idx = ordered.findIndex((p) => p.id === id);
    const swapIdx = direction === "up" ? idx - 1 : idx + 1;
    if (swapIdx < 0 || swapIdx >= ordered.length) return;

    const a = ordered[idx];
    const b = ordered[swapIdx];
    const tmp = a.order ?? a.id;
    a.order = b.order ?? b.id;
    b.order = tmp;

    saveProducts({ module: "Products", actionType: "Product Reordered", description: `Reordered product "${a.name}"` });
    renderProductsTable();
    toast("Order updated.", "success");
  }

  /* ==========================================================================
     PRODUCT FORM (Add / Edit)
     ========================================================================== */
  function openProductForm(product) {
    editingProductId = product ? product.id : null;
    qs("#product-form-title").textContent = product ? "Edit product" : "Add product";
    const form = qs("#product-form");
    form.reset();
    clearFormErrors(form);

    const categorySelect = qs("#field-category");
    const customCategoryInput = qs("#field-category-custom");
    const orderedCategories = [...workingCategories].sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
    let selectableCategories = orderedCategories.filter((c) => c.enabled !== false);
    // Always keep the product's current category selectable, even if it's
    // since been disabled or renamed away — never silently drop it from the
    // dropdown out from under an existing product.
    if (product && product.category && !selectableCategories.some((c) => c.name === product.category)) {
      const stillExists = orderedCategories.find((c) => c.name === product.category);
      if (stillExists) selectableCategories = [...selectableCategories, stillExists];
    }
    const predefinedCategories = selectableCategories.map((c) => c.name);
    categorySelect.innerHTML =
      `<option value="">No category</option>` +
      predefinedCategories.map((name) => `<option value="${name}">${name}</option>`).join("") +
      `<option value="__custom__">Custom…</option>`;

    function syncCustomCategoryVisibility() {
      customCategoryInput.style.display = categorySelect.value === "__custom__" ? "" : "none";
    }
    categorySelect.onchange = syncCustomCategoryVisibility;

    const badgeSelect = qs("#field-badge");
    badgeSelect.innerHTML = `<option value="">No badge</option>` + BADGE_OPTIONS.map((b) => `<option value="${b}">${b}</option>`).join("");

    if (product) {
      qs("#field-name").value = product.name || "";
      qs("#field-brand").value = product.brand || "";
      if (product.category && !predefinedCategories.includes(product.category)) {
        categorySelect.value = "__custom__";
        customCategoryInput.value = product.category;
      } else {
        categorySelect.value = product.category || "";
        customCategoryInput.value = "";
      }
      syncCustomCategoryVisibility();
      qs("#field-amazon-link").value = product.amazonLink || "";
      qs("#field-rating").value = product.rating ?? 4.5;
      qs("#field-review-count").value = product.reviewCount ?? 0;
      qs("#field-match-score").value = product.matchScore ?? 90;
      badgeSelect.value = product.badge || "";
      qs("#field-short-review").value = product.shortReview || "";
      qs("#field-featured").checked = Boolean(product.featured);
      qs("#field-trending").checked = Boolean(product.trending);
      qs("#field-bestseller").checked = Boolean(product.bestSeller);
      qs("#field-recent").checked = Boolean(product.recentlyAdded);
      qs("#field-image-url").value = product.image || "";
      updateImagePreview(product.image || "");

      qs("#field-overview").value = product.overview || "";
      qs("#field-review").value = product.review || "";
      qs("#field-how-to-use").value = product.howToUse || "";
      qs("#field-notes").value = product.notes || "";
      qs("#field-cta-text").value = product.ctaText || "";
      qs("#field-who-for").value = product.whoFor || "";
      qs("#field-who-avoid").value = product.whoAvoid || "";
      qs("#field-pros").value = arrayToLines(product.pros);
      qs("#field-cons").value = arrayToLines(product.cons);
      qs("#field-ingredients").value = arrayToLines(product.ingredients);
      qs("#field-keywords").value = arrayToLines(product.keywords);
      renderSpecsEditor(Array.isArray(product.specs) ? product.specs : []);
    } else {
      categorySelect.value = "";
      customCategoryInput.value = "";
      syncCustomCategoryVisibility();
      badgeSelect.value = "";
      qs("#field-rating").value = 4.5;
      qs("#field-review-count").value = 0;
      qs("#field-match-score").value = 90;
      updateImagePreview("");
      renderSpecsEditor([]);
    }

    qs("#product-form-overlay").classList.add("is-open");
    qs("#field-name").focus();
  }

  function closeProductForm() {
    qs("#product-form-overlay").classList.remove("is-open");
    editingProductId = null;
  }

  function updateImagePreview(src) {
    const preview = qs("#image-preview");
    if (!preview) return;
    if (src) {
      preview.innerHTML = `<img src="${src}" alt="Preview" />`;
      preview.classList.add("has-image");
    } else {
      preview.innerHTML = `<i class="fa-solid fa-image" aria-hidden="true"></i><span>No image — icon placeholder will be used</span>`;
      preview.classList.remove("has-image");
    }
  }

  /* ==========================================================================
     PRODUCT FORM — SPECIFICATIONS EDITOR
     Fully dynamic label/value pairs (e.g. Skin Type, SPF, Finish, Size) that
     replace the old fixed Category/Price/Skin Type/Skin Concern fields.
     Reads and writes straight off the DOM rows so add/edit/delete/reorder
     all funnel through the same render. The label field is a searchable
     combobox seeded from SPEC_LABEL_OPTIONS, with an "Other…" option that
     reveals a free-text input for anything not on the preset list — so any
     label already saved on a product (old or new) keeps working without
     migration: a label matching a preset shows as that preset selected,
     anything else shows as "Other…" with the saved text in the custom field.
     ========================================================================== */

  function readSpecsFromEditor() {
    const wrap = qs("#specs-editor");
    if (!wrap) return [];
    return qsa(".spec-editor-row", wrap).map((row) => {
      const combo = qs(".spec-combo-input", row);
      const mode = combo.dataset.mode || "";
      const label = mode === "preset" ? combo.dataset.presetValue || "" : mode === "other" ? qs(".spec-label-custom", row).value : "";
      return { label, value: qs(".spec-value", row).value };
    });
  }

  function specRowMarkup(spec, i) {
    const label = (spec && spec.label) || "";
    const isPreset = SPEC_LABEL_OPTIONS.includes(label);
    const mode = label ? (isPreset ? "preset" : "other") : "";
    const comboDisplay = mode === "preset" ? label : mode === "other" ? "Other…" : "";
    const presetValue = mode === "preset" ? label : "";
    const customValue = mode === "other" ? label : "";

    return `
      <div class="spec-editor-row" data-spec-row="${i}">
        <span class="spec-drag-handle" aria-label="Drag to reorder specification" title="Drag to reorder"><i class="fa-solid fa-grip-vertical" aria-hidden="true"></i></span>
        <div class="spec-combo">
          <input type="text" class="spec-combo-input" autocomplete="off" placeholder="Select a specification…"
                 value="${escapeHtml(comboDisplay)}" data-mode="${mode}" data-preset-value="${escapeHtml(presetValue)}"
                 role="combobox" aria-expanded="false" aria-autocomplete="list" aria-haspopup="listbox" />
          <div class="spec-combo-list" role="listbox" hidden></div>
        </div>
        <input type="text" class="spec-label-custom" placeholder="Custom label…" value="${escapeHtml(customValue)}" style="display:${mode === "other" ? "" : "none"};" />
        <input type="text" class="spec-value" placeholder="Value (e.g. Oily)" value="${escapeHtml((spec && spec.value) || "")}" />
        <button type="button" class="icon-btn icon-btn--danger spec-remove-btn" data-remove-spec="${i}" aria-label="Delete specification"><i class="fa-solid fa-trash"></i></button>
      </div>`;
  }

  function renderSpecComboList(listEl, query) {
    const q = (query || "").trim().toLowerCase();
    const matches = SPEC_LABEL_OPTIONS.filter((opt) => opt.toLowerCase().includes(q));
    const items = matches.map((opt) => `<button type="button" class="spec-combo-option" data-value="${escapeHtml(opt)}">${escapeHtml(opt)}</button>`).join("");
    const empty = matches.length ? "" : `<div class="spec-combo-empty">No matches</div>`;
    listEl.innerHTML = `${items}${empty}<button type="button" class="spec-combo-option spec-combo-option--other" data-value="${SPEC_OTHER_VALUE}">Other…</button>`;
  }

  function attachSpecComboHandlers(wrap) {
    qsa(".spec-editor-row", wrap).forEach((row) => {
      const combo = qs(".spec-combo-input", row);
      const list = qs(".spec-combo-list", row);
      const customInput = qs(".spec-label-custom", row);

      const closeList = () => {
        list.hidden = true;
        combo.setAttribute("aria-expanded", "false");
      };
      const openList = () => {
        renderSpecComboList(list, "");
        list.hidden = false;
        combo.setAttribute("aria-expanded", "true");
      };
      // Reverts the visible text to whatever was actually committed (a
      // preset, "Other…", or nothing) — typing to search never becomes the
      // saved label unless an option is explicitly picked.
      const commitDisplay = () => {
        const mode = combo.dataset.mode || "";
        combo.value = mode === "preset" ? combo.dataset.presetValue || "" : mode === "other" ? "Other…" : "";
      };

      combo.addEventListener("focus", openList);
      combo.addEventListener("click", openList);
      combo.addEventListener("input", () => {
        renderSpecComboList(list, combo.value);
        list.hidden = false;
        combo.setAttribute("aria-expanded", "true");
      });
      combo.addEventListener("blur", () => {
        setTimeout(() => {
          closeList();
          commitDisplay();
        }, 150);
      });
      combo.addEventListener("keydown", (e) => {
        if (e.key === "Escape") {
          closeList();
          commitDisplay();
          combo.blur();
        }
      });

      list.addEventListener("mousedown", (e) => {
        const optBtn = e.target.closest(".spec-combo-option");
        if (!optBtn) return;
        e.preventDefault();
        const val = optBtn.dataset.value;
        if (val === SPEC_OTHER_VALUE) {
          combo.dataset.mode = "other";
          combo.dataset.presetValue = "";
          combo.value = "Other…";
          customInput.style.display = "";
          closeList();
          customInput.focus();
        } else {
          combo.dataset.mode = "preset";
          combo.dataset.presetValue = val;
          combo.value = val;
          customInput.style.display = "none";
          customInput.value = "";
          closeList();
        }
      });
    });
  }

  function attachSpecDragHandlers(wrap) {
    qsa(".spec-editor-row", wrap).forEach((row) => {
      const handle = qs(".spec-drag-handle", row);

      handle.addEventListener("pointerdown", (e) => {
        // Only left-click / primary touch/pen contact starts a drag.
        if (e.button !== undefined && e.button !== 0) return;
        e.preventDefault();
        row.classList.add("is-dragging");
        try { handle.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }

        const onMove = (ev) => {
          const siblings = qsa(".spec-editor-row", wrap).filter((r) => r !== row);
          const rowRect = row.getBoundingClientRect();
          const rowCenter = rowRect.top + rowRect.height / 2;
          for (const sib of siblings) {
            const sibRect = sib.getBoundingClientRect();
            const sibCenter = sibRect.top + sibRect.height / 2;
            if (ev.clientY < sibCenter && sibCenter < rowCenter) {
              wrap.insertBefore(row, sib);
              break;
            }
            if (ev.clientY > sibCenter && sibCenter > rowCenter) {
              wrap.insertBefore(row, sib.nextSibling);
              break;
            }
          }
        };

        const onUp = () => {
          row.classList.remove("is-dragging");
          handle.removeEventListener("pointermove", onMove);
          handle.removeEventListener("pointerup", onUp);
          handle.removeEventListener("pointercancel", onUp);
          // Commit whatever order the rows ended up in — this re-render also
          // refreshes each row's index and rebinds listeners cleanly.
          renderSpecsEditor(readSpecsFromEditor());
        };

        handle.addEventListener("pointermove", onMove);
        handle.addEventListener("pointerup", onUp);
        handle.addEventListener("pointercancel", onUp);
      });
    });
  }

  function renderSpecsEditor(specs) {
    const wrap = qs("#specs-editor");
    if (!wrap) return;
    const list = Array.isArray(specs) ? specs : [];

    if (!list.length) {
      wrap.innerHTML = `<p class="specs-editor-empty">No specifications yet — add whatever fields fit this product.</p>`;
      return;
    }

    wrap.innerHTML = list.map((s, i) => specRowMarkup(s, i)).join("");

    qsa("[data-remove-spec]", wrap).forEach((btn) => {
      btn.addEventListener("click", () => {
        const specs = readSpecsFromEditor();
        specs.splice(Number(btn.dataset.removeSpec), 1);
        renderSpecsEditor(specs);
      });
    });

    attachSpecComboHandlers(wrap);
    attachSpecDragHandlers(wrap);
  }

  function clearFormErrors(form) {
    qsa(".form-error", form).forEach((el) => (el.textContent = ""));
    qsa(".form-field", form).forEach((el) => el.classList.remove("has-error"));
  }

  function setFieldError(fieldEl, message) {
    const wrap = fieldEl.closest(".form-field");
    if (!wrap) return;
    wrap.classList.add("has-error");
    const err = qs(".form-error", wrap);
    if (err) err.textContent = message;
  }

  function validateProductForm() {
    const form = qs("#product-form");
    clearFormErrors(form);
    let valid = true;

    const name = qs("#field-name");
    const brand = qs("#field-brand");
    const link = qs("#field-amazon-link");
    const rating = qs("#field-rating");
    const shortReview = qs("#field-short-review");

    if (!name.value.trim()) { setFieldError(name, "Product name is required."); valid = false; }
    if (!brand.value.trim()) { setFieldError(brand, "Brand is required."); valid = false; }
    if (!link.value.trim()) { setFieldError(link, "Amazon affiliate link is required."); valid = false; }
    const ratingNum = parseFloat(rating.value);
    if (isNaN(ratingNum) || ratingNum < 0 || ratingNum > 5) { setFieldError(rating, "Rating must be between 0 and 5."); valid = false; }
    if (!shortReview.value.trim()) { setFieldError(shortReview, "A short description is required for the card."); valid = false; }

    return valid;
  }

  function buildProductFromForm() {
    const categorySelectValue = qs("#field-category").value;
    const category = categorySelectValue === "__custom__" ? qs("#field-category-custom").value.trim() : categorySelectValue;
    const name = qs("#field-name").value.trim();
    const brand = qs("#field-brand").value.trim();
    const base = editingProductId ? workingProducts.find((p) => p.id === editingProductId) : null;

    const product = {
      id: base ? base.id : nextId(),
      order: base ? (base.order ?? base.id) : nextOrder(),
      slug: base ? base.slug : uniqueSlug(slugify(`${brand}-${name}`)),
      name,
      brand,
      category,
      specs: readSpecsFromEditor()
        .map((s) => ({ label: s.label.trim(), value: s.value.trim() }))
        .filter((s) => s.label && s.value),
      keywords: linesToArray(qs("#field-keywords").value),
      rating: parseFloat(qs("#field-rating").value) || 0,
      reviewCount: parseInt(qs("#field-review-count").value, 10) || 0,
      matchScore: parseInt(qs("#field-match-score").value, 10) || 90,
      badge: qs("#field-badge").value || null,
      featured: qs("#field-featured").checked,
      trending: qs("#field-trending").checked,
      bestSeller: qs("#field-bestseller").checked,
      recentlyAdded: qs("#field-recent").checked,
      icon: category ? iconForCategory(category) : "fa-flask",
      image: qs("#field-image-url").value.trim(),
      shortReview: qs("#field-short-review").value.trim(),
      overview: qs("#field-overview").value.trim(),
      pros: linesToArray(qs("#field-pros").value),
      cons: linesToArray(qs("#field-cons").value),
      review: qs("#field-review").value.trim(),
      ingredients: linesToArray(qs("#field-ingredients").value),
      howToUse: qs("#field-how-to-use").value.trim(),
      notes: qs("#field-notes").value.trim(),
      ctaText: qs("#field-cta-text").value.trim(),
      whoFor: qs("#field-who-for").value.trim(),
      whoAvoid: qs("#field-who-avoid").value.trim(),
      faqs: base ? base.faqs || [] : [],
      amazonLink: qs("#field-amazon-link").value.trim()
    };
    return product;
  }

  function initProductForm() {
    qs("#product-form").addEventListener("submit", (e) => {
      e.preventDefault();
      if (!validateProductForm()) {
        toast("Please fix the highlighted fields.", "error");
        return;
      }
      const product = buildProductFromForm();
      let activity;
      if (editingProductId) {
        const idx = workingProducts.findIndex((p) => p.id === editingProductId);
        workingProducts[idx] = product;
        toast("Product updated. Preview refreshed in this browser.", "success");
        activity = { module: "Products", actionType: "Product Updated", description: `Updated product "${product.name}"` };
      } else {
        workingProducts.push(product);
        toast("Product added. Preview refreshed in this browser.", "success");
        activity = { module: "Products", actionType: "Product Created", description: `Created product "${product.name}"` };
      }
      saveProducts(activity);
      renderProductsTable();
      renderDashboard();
      closeProductForm();
    });

    qsa("[data-close-product-form]").forEach((btn) => btn.addEventListener("click", closeProductForm));

    qs("#add-spec-btn").addEventListener("click", () => {
      const specs = readSpecsFromEditor();
      specs.push({ label: "", value: "" });
      renderSpecsEditor(specs);
    });

    qs("#field-image-url").addEventListener("input", (e) => updateImagePreview(e.target.value.trim()));

    const uploadInput = qs("#field-image-upload");
    if (uploadInput) {
      uploadInput.addEventListener("change", (e) => {
        const file = e.target.files[0];
        if (!file) return;
        if (file.size > 1.5 * 1024 * 1024) {
          toast("Please choose an image under 1.5MB — large images bloat local storage and the exported file.", "error");
          uploadInput.value = "";
          return;
        }
        const reader = new FileReader();
        reader.onload = () => {
          qs("#field-image-url").value = reader.result;
          updateImagePreview(reader.result);
        };
        reader.readAsDataURL(file);
      });
    }
  }

  /* ==========================================================================
     PRODUCTS VIEW — toolbar (search, sort, add, import, export)
     ========================================================================== */
  function initProductsToolbar() {
    qs("#add-product-btn").addEventListener("click", () => openProductForm(null));

    qs("#products-search").addEventListener("input", (e) => {
      tableQuery = e.target.value;
      renderProductsTable();
    });

    qs("#products-sort").addEventListener("change", (e) => {
      const [key, dir] = e.target.value.split(":");
      tableSort = { key, dir };
      renderProductsTable();
    });

    qs("#products-table-body").addEventListener("click", async (e) => {
      const editBtn = e.target.closest("[data-edit]");
      const dupBtn = e.target.closest("[data-duplicate]");
      const delBtn = e.target.closest("[data-delete]");
      const moveBtn = e.target.closest("[data-move]");

      if (editBtn) {
        const product = workingProducts.find((p) => p.id === Number(editBtn.dataset.edit));
        if (product) openProductForm(product);
      }

      if (dupBtn) {
        const original = workingProducts.find((p) => p.id === Number(dupBtn.dataset.duplicate));
        if (!original) return;
        const copy = JSON.parse(JSON.stringify(original));
        copy.id = nextId();
        copy.order = nextOrder();
        copy.name = `${original.name} (Copy)`;
        copy.slug = uniqueSlug(slugify(`${copy.brand}-${copy.name}`));
        workingProducts.push(copy);
        saveProducts({ module: "Products", actionType: "Product Duplicated", description: `Duplicated product "${original.name}" as "${copy.name}"` });
        renderProductsTable();
        renderDashboard();
        toast("Product duplicated.", "success");
      }

      if (delBtn) {
        const product = workingProducts.find((p) => p.id === Number(delBtn.dataset.delete));
        if (!product) return;
        const ok = await confirmAction({
          title: "Delete this product?",
          message: `"${product.name}" will be removed from your local preview. This can't be undone here — but it's still safe in the last exported products.js until you export again.`,
          confirmLabel: "Delete",
          danger: true
        });
        if (!ok) return;
        workingProducts = workingProducts.filter((p) => p.id !== product.id);
        saveProducts({ module: "Products", actionType: "Product Deleted", description: `Deleted product "${product.name}"` });
        renderProductsTable();
        renderDashboard();
        toast("Product deleted.", "success");
      }

      if (moveBtn) {
        moveProduct(Number(moveBtn.dataset.id), moveBtn.dataset.move);
      }
    });
  }

  /* ==========================================================================
     IMPORT / EXPORT — Products
     ========================================================================== */
  function extractArrayLiteral(text, varName) {
    const marker = `const ${varName} = [`;
    const start = text.indexOf(marker);
    if (start === -1) return null;
    const openBracket = start + marker.length - 1;
    let depth = 0;
    for (let i = openBracket; i < text.length; i++) {
      if (text[i] === "[") depth++;
      if (text[i] === "]") {
        depth--;
        if (depth === 0) return text.slice(openBracket, i + 1);
      }
    }
    return null;
  }

  function initImportExport() {
    const importInput = qs("#import-products-input");
    importInput.addEventListener("change", async (e) => {
      const file = e.target.files[0];
      if (!file) return;
      const loadingToast = toast("Importing products.js…", "success");
      try {
        const text = await file.text();
        const literal = extractArrayLiteral(text, "DETROPICK_PRODUCTS");
        if (!literal) throw new Error("Couldn't find a DETROPICK_PRODUCTS array in that file.");
        // eslint-disable-next-line no-new-func
        const parsed = new Function(`"use strict"; return (${literal});`)();
        if (!Array.isArray(parsed) || !parsed.length) throw new Error("That file didn't contain any products.");

        parsed.forEach((p, i) => {
          if (typeof p.order !== "number") p.order = p.id ?? i + 1;
          if (!("badge" in p)) p.badge = Array.isArray(p.badges) ? p.badges[0] || null : null;
          if (typeof p.featured !== "boolean") p.featured = false;
          if (typeof p.trending !== "boolean") p.trending = false;
          if (typeof p.bestSeller !== "boolean") p.bestSeller = false;
          if (typeof p.recentlyAdded !== "boolean") p.recentlyAdded = false;
          if (!("image" in p)) p.image = "";
        });

        workingProducts = parsed;
        saveProducts({ module: "Import / Export", actionType: "Import Completed", description: `Imported ${parsed.length} products from file` });
        renderProductsTable();
        renderDashboard();
        toast(`Imported ${parsed.length} products. This is now your working set — edit freely, then export when ready.`, "success");
      } catch (err) {
        toast(`Import failed: ${err.message}`, "error");
      } finally {
        importInput.value = "";
      }
    });

    qs("#export-products-btn").addEventListener("click", () => {
      const fileText = buildProductsFileText(workingProducts);
      downloadFile("products.js", fileText);
      logActivityEvent("Import / Export", "Export Completed", `Exported products.js backup (${workingProducts.length} products)`);
      toast("products.js downloaded. Replace it in your project and redeploy to publish these changes.", "success");
    });

    qs("#discard-products-btn").addEventListener("click", async () => {
      const ok = await confirmAction({
        title: "Reload from the live site?",
        message: "This discards any unsaved changes in this browser and reloads whatever is currently live.",
        confirmLabel: "Reload",
        danger: true
      });
      if (!ok) return;
      workingProducts = await loadProducts();
      renderProductsTable();
      renderDashboard();
      toast("Reloaded from the live site.", "success");
    });
  }

  function buildProductsFileText(products) {
    const categories = workingCategories;
    return `/* ==========================================================================
   DetroPick — Product Data
   Exported from the admin dashboard on ${new Date().toLocaleString()}.
   Replace the deployed js/products.js with this file and redeploy to
   publish these changes to every visitor.
   ========================================================================== */

const DETROPICK_PRODUCTS = ${JSON.stringify(products, null, 2)};

const DETROPICK_CATEGORIES = ${JSON.stringify(categories, null, 2)};

if (typeof window !== "undefined") {
  window.DETROPICK_PRODUCTS = DETROPICK_PRODUCTS;
  window.DETROPICK_CATEGORIES = DETROPICK_CATEGORIES;
  window.DETROPICK_PRODUCTS_DEFAULT = DETROPICK_PRODUCTS;
  window.DETROPICK_STORAGE_KEY = "detropick-admin-products";

  try {
    const overlay = window.localStorage.getItem(window.DETROPICK_STORAGE_KEY);
    if (overlay) {
      const parsed = JSON.parse(overlay);
      if (Array.isArray(parsed) && parsed.length) {
        window.DETROPICK_PRODUCTS = parsed;
      }
    }
  } catch (err) {
    console.warn("DetroPick: ignoring corrupt local admin overlay.", err);
  }
}
`;
  }

  function downloadFile(filename, content) {
    const blob = new Blob([content], { type: "text/javascript" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  }

  /* ==========================================================================
     CATEGORIES VIEW — fully manageable from here, no code changes needed.
     Add / edit / delete / reorder / enable-disable, all published live the
     moment a change is saved (same publish-on-save pattern as products).
     ========================================================================== */
  function productCountForCategory(name) {
    return workingProducts.filter((p) => p.category === name).length;
  }

  function renderCategoriesView() {
    const wrap = qs("#categories-overview");
    if (!wrap) return;
    const ordered = [...workingCategories].sort((a, b) => (a.order ?? 0) - (b.order ?? 0));

    if (!ordered.length) {
      wrap.innerHTML = `<p class="table-empty">No categories yet — add your first one to get started.</p>`;
      return;
    }

    wrap.innerHTML = ordered
      .map((c, i) => {
        const count = productCountForCategory(c.name);
        return `
      <div class="category-overview-card${c.enabled === false ? " category-overview-card--disabled" : ""}">
        <div class="category-overview-card__reorder">
          <button type="button" class="icon-btn icon-btn--tiny" data-cat-move="up" data-cat-id="${c.id}" ${i === 0 ? "disabled" : ""} aria-label="Move up"><i class="fa-solid fa-caret-up"></i></button>
          <button type="button" class="icon-btn icon-btn--tiny" data-cat-move="down" data-cat-id="${c.id}" ${i === ordered.length - 1 ? "disabled" : ""} aria-label="Move down"><i class="fa-solid fa-caret-down"></i></button>
        </div>
        <div class="category-overview-card__icon"><i class="fa-solid ${c.icon || "fa-flask"}" aria-hidden="true"></i></div>
        <div class="category-overview-card__body">
          <h3>${escapeHtml(c.name)}${c.enabled === false ? ` <span class="status-pill status-pill--off">Disabled</span>` : ""}</h3>
          <p>${escapeHtml(c.description || "")}</p>
          <span class="category-overview-card__count">${count} product${count === 1 ? "" : "s"}</span>
        </div>
        <div class="category-overview-card__actions">
          <label class="checkbox-row" style="padding:0;">
            <input type="checkbox" data-cat-toggle="${c.id}" ${c.enabled !== false ? "checked" : ""} />
            <span class="hint">Enabled</span>
          </label>
          <button type="button" class="icon-btn" data-cat-edit="${c.id}" aria-label="Edit category"><i class="fa-solid fa-pen"></i></button>
          <button type="button" class="icon-btn icon-btn--danger" data-cat-delete="${c.id}" aria-label="Delete category"><i class="fa-solid fa-trash"></i></button>
        </div>
      </div>`;
      })
      .join("");
  }

  function moveCategory(id, direction) {
    const ordered = [...workingCategories].sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
    const idx = ordered.findIndex((c) => c.id === id);
    const swapIdx = direction === "up" ? idx - 1 : idx + 1;
    if (idx === -1 || swapIdx < 0 || swapIdx >= ordered.length) return;

    const a = ordered[idx];
    const b = ordered[swapIdx];
    const tmp = a.order ?? 0;
    a.order = b.order ?? 0;
    b.order = tmp;

    saveCategories({ module: "Categories", actionType: "Category Reordered", description: `Reordered category "${a.name}"` });
    renderCategoriesView();
    refreshCategoryDependents();
    toast("Category order updated.", "success");
  }

  function toggleCategoryEnabled(id, enabled) {
    const cat = workingCategories.find((c) => c.id === id);
    if (!cat) return;
    cat.enabled = enabled;
    saveCategories({ module: "Categories", actionType: "Category Updated", description: `${enabled ? "Enabled" : "Disabled"} category "${cat.name}"` });
    renderCategoriesView();
    refreshCategoryDependents();
    toast(enabled ? "Category enabled." : "Category disabled — hidden from homepage and category filters.", "success");
  }

  // Anything elsewhere in the dashboard that renders category names/icons
  // needs a refresh after a category add/edit/delete/reorder/toggle.
  function refreshCategoryDependents() {
    renderDashboard();
    renderProductsTable();
  }

  function openCategoryForm(category) {
    editingCategoryId = category ? category.id : null;
    qs("#category-form-title").textContent = category ? "Edit category" : "Add category";
    const form = qs("#category-form");
    form.reset();
    clearFormErrors(form);
    qs("#field-cat-name").value = category ? category.name : "";
    qs("#field-cat-icon").value = category ? category.icon || "" : "fa-flask";
    qs("#field-cat-description").value = category ? category.description || "" : "";
    qs("#field-cat-enabled").checked = category ? category.enabled !== false : true;
    qs("#category-form-overlay").classList.add("is-open");
    qs("#field-cat-name").focus();
  }

  function closeCategoryForm() {
    qs("#category-form-overlay").classList.remove("is-open");
    editingCategoryId = null;
  }

  function handleCategoryFormSubmit(e) {
    e.preventDefault();
    const form = qs("#category-form");
    clearFormErrors(form);

    const rawName = qs("#field-cat-name").value;
    const name = normalizeCategoryName(rawName);
    const icon = qs("#field-cat-icon").value.trim() || "fa-flask";
    const description = qs("#field-cat-description").value.trim();
    const enabled = qs("#field-cat-enabled").checked;

    if (!name) {
      setFieldError(qs("#field-cat-name"), "Category name is required.");
      return;
    }

    // Duplicate check: case-insensitive, trimmed — "Skincare", "skincare",
    // and "SKINCARE" are all the same category.
    const duplicate = workingCategories.some(
      (c) => c.id !== editingCategoryId && c.name.toLowerCase() === name.toLowerCase()
    );
    if (duplicate) {
      setFieldError(qs("#field-cat-name"), "A category with this name already exists.");
      return;
    }

    if (editingCategoryId) {
      const cat = workingCategories.find((c) => c.id === editingCategoryId);
      const oldName = cat.name;
      cat.name = name;
      cat.icon = icon;
      cat.description = description;
      cat.enabled = enabled;

      // Renaming a category must not orphan the products assigned to it —
      // cascade the new name onto every product that referenced the old one.
      // (Analytics is keyed by product ID, never by category name, so this
      // never affects click/view history — see api/stats.js.)
      if (oldName !== name) {
        workingProducts.forEach((p) => {
          if (p.category === oldName) p.category = name;
        });
        saveProducts(); // side-effect of the category rename below — no separate log entry
        renderProductsTable();
      }
      toast("Category updated.", "success");
    } else {
      workingCategories.push({
        id: nextCategoryId(),
        name,
        icon,
        description,
        enabled,
        order: nextCategoryOrder()
      });
      toast("Category added.", "success");
    }

    saveCategories({
      module: "Categories",
      actionType: editingCategoryId ? "Category Updated" : "Category Created",
      description: editingCategoryId ? `Updated category "${name}"` : `Created category "${name}"`
    });
    renderCategoriesView();
    refreshCategoryDependents();
    closeCategoryForm();
  }

  // Deleting a category that still has products assigned needs a decision
  // from the admin: reassign those products to another category first, or
  // cancel. We never leave a product pointing at a category that no longer
  // exists.
  function openCategoryDeleteFlow(category) {
    const count = productCountForCategory(category.name);
    if (!count) {
      confirmAction({
        title: `Delete "${category.name}"?`,
        message: "This category has no products assigned. This can't be undone.",
        confirmLabel: "Delete",
        danger: true
      }).then((ok) => {
        if (!ok) return;
        workingCategories = workingCategories.filter((c) => c.id !== category.id);
        saveCategories({ module: "Categories", actionType: "Category Deleted", description: `Deleted category "${category.name}"` });
        renderCategoriesView();
        refreshCategoryDependents();
        toast("Category deleted.", "success");
      });
      return;
    }

    const others = workingCategories.filter((c) => c.id !== category.id);
    const overlay = qs("#category-delete-overlay");
    qs("#category-delete-message").textContent =
      `"${category.name}" has ${count} product${count === 1 ? "" : "s"} assigned. Move ${count === 1 ? "it" : "them"} to another category before deleting, or cancel to keep this category.`;
    const select = qs("#category-delete-target");
    const confirmBtn = qs("#category-delete-confirm");

    if (!others.length) {
      // No other category exists to move products into — deletion must be
      // prevented until this is no longer the last category in use.
      select.innerHTML = "";
      select.disabled = true;
      confirmBtn.disabled = true;
      qs("#category-delete-message").textContent =
        `"${category.name}" has ${count} product${count === 1 ? "" : "s"} assigned, and it's the only category that exists. Add another category first, then move ${count === 1 ? "it" : "them"} over before deleting this one.`;
    } else {
      select.disabled = false;
      confirmBtn.disabled = false;
      select.innerHTML = others
        .sort((a, b) => (a.order ?? 0) - (b.order ?? 0))
        .map((c) => `<option value="${c.id}">${escapeHtml(c.name)}</option>`)
        .join("");
    }

    overlay.classList.add("is-open");

    function cleanup() {
      overlay.classList.remove("is-open");
      confirmBtn.removeEventListener("click", onConfirm);
      qs("#category-delete-cancel").removeEventListener("click", onCancel);
    }
    function onCancel() { cleanup(); }
    function onConfirm() {
      const targetId = Number(select.value);
      const target = workingCategories.find((c) => c.id === targetId);
      if (!target) return;

      workingProducts.forEach((p) => {
        if (p.category === category.name) p.category = target.name;
      });
      workingCategories = workingCategories.filter((c) => c.id !== category.id);

      saveProducts(); // side-effect of the category deletion below — no separate log entry
      saveCategories({ module: "Categories", actionType: "Category Deleted", description: `Deleted category "${category.name}" (moved ${count} product${count === 1 ? "" : "s"} to "${target.name}")` });
      renderProductsTable();
      renderCategoriesView();
      refreshCategoryDependents();
      cleanup();
      toast(`Moved ${count} product${count === 1 ? "" : "s"} to "${target.name}" and deleted "${category.name}".`, "success");
    }
    confirmBtn.addEventListener("click", onConfirm);
    qs("#category-delete-cancel").addEventListener("click", onCancel);
  }

  function initCategoriesManager() {
    qs("#add-category-btn").addEventListener("click", () => openCategoryForm(null));
    qs("#category-form").addEventListener("submit", handleCategoryFormSubmit);
    qsa("[data-close-category-form]").forEach((btn) => btn.addEventListener("click", closeCategoryForm));

    qs("#categories-overview").addEventListener("click", (e) => {
      const moveBtn = e.target.closest("[data-cat-move]");
      if (moveBtn) {
        moveCategory(Number(moveBtn.dataset.catId), moveBtn.dataset.catMove);
        return;
      }
      const editBtn = e.target.closest("[data-cat-edit]");
      if (editBtn) {
        const cat = workingCategories.find((c) => c.id === Number(editBtn.dataset.catEdit));
        if (cat) openCategoryForm(cat);
        return;
      }
      const deleteBtn = e.target.closest("[data-cat-delete]");
      if (deleteBtn) {
        const cat = workingCategories.find((c) => c.id === Number(deleteBtn.dataset.catDelete));
        if (cat) openCategoryDeleteFlow(cat);
      }
    });

    qs("#categories-overview").addEventListener("change", (e) => {
      const toggle = e.target.closest("[data-cat-toggle]");
      if (toggle) toggleCategoryEnabled(Number(toggle.dataset.catToggle), toggle.checked);
    });
  }

  /* ==========================================================================
     ADVERTISEMENTS VIEW
     ========================================================================== */
  function renderAdPositionsGrid() {
    const wrap = qs("#ad-positions-grid");
    if (!wrap) return;
    wrap.innerHTML = AD_POSITIONS.map((p) => {
      const on = adPositionSettings[p.id] !== false;
      const count = workingAds.filter((a) => a.position === p.id).length;
      return `
        <div class="ad-position-card">
          <div class="ad-position-card__label">
            <strong>${escapeHtml(p.label)}</strong>
            <small>${count} advertisement${count === 1 ? "" : "s"} assigned</small>
          </div>
          <label class="checkbox-row" style="padding:0;">
            <input type="checkbox" data-ad-position-toggle="${p.id}" ${on ? "checked" : ""} />
            <span class="hint">${on ? "Enabled" : "Disabled"}</span>
          </label>
        </div>`;
    }).join("");
  }

  function toggleAdPosition(positionId, enabled) {
    adPositionSettings[positionId] = enabled;
    const label = (AD_POSITIONS.find((p) => p.id === positionId) || {}).label || positionId;
    saveAds({
      module: "Advertisements",
      actionType: enabled ? "Advertisement Enabled" : "Advertisement Disabled",
      description: `${enabled ? "Enabled" : "Disabled"} the "${label}" ad position (site-wide).`
    });
    renderAdPositionsGrid();
    renderAdsOverview();
    toast(enabled ? "Position enabled." : "Position disabled — every ad assigned to it is hidden site-wide.", "success");
  }

  // Ad status shown to the admin — purely informational, computed from the
  // same enabled/position/schedule rules the public renderer (js/ads.js)
  // uses, so what's shown here always matches what visitors would see.
  function computeAdStatus(ad) {
    if (ad.enabled === false) return { text: "Disabled", cls: "status-pill--off" };
    if (adPositionSettings[ad.position] === false) return { text: "Position off", cls: "status-pill--off" };
    const now = new Date();
    if (ad.startDate && now < new Date(ad.startDate + "T00:00:00")) return { text: "Scheduled", cls: "status-pill--new" };
    if (ad.endDate && now > new Date(ad.endDate + "T23:59:59")) return { text: "Expired", cls: "status-pill--fail" };
    return { text: "Active", cls: "status-pill--success" };
  }

  function positionLabel(id) {
    return (AD_POSITIONS.find((p) => p.id === id) || {}).label || id;
  }

  function formatAdDate(d) {
    if (!d) return "";
    const parsed = new Date(d + "T00:00:00");
    return Number.isNaN(parsed.getTime()) ? d : parsed.toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" });
  }

  function renderAdsOverview() {
    const wrap = qs("#ads-overview");
    const countLabel = qs("#ads-count-label");
    if (!wrap) return;
    const ordered = [...workingAds].sort((a, b) => (a.order ?? 0) - (b.order ?? 0));

    if (countLabel) countLabel.textContent = `${ordered.length} advertisement${ordered.length === 1 ? "" : "s"}`;

    if (!ordered.length) {
      wrap.innerHTML = `<p class="table-empty">No advertisements yet — add your first one to get started.</p>`;
      return;
    }

    wrap.innerHTML = ordered.map((ad) => {
      const status = computeAdStatus(ad);
      let schedule = "Always on";
      if (ad.startDate || ad.endDate) {
        schedule = `${ad.startDate ? formatAdDate(ad.startDate) : "Now"} → ${ad.endDate ? formatAdDate(ad.endDate) : "No end date"}`;
      }
      return `
      <div class="ad-overview-card${ad.enabled === false ? " ad-overview-card--disabled" : ""}">
        <div class="ad-overview-card__top">
          <h3 class="ad-overview-card__title">${escapeHtml(ad.name)}</h3>
          <span class="status-pill ${status.cls}">${status.text}</span>
        </div>
        <div class="ad-overview-card__meta">
          <span class="ad-type-chip"><i class="fa-solid ${AD_TYPE_ICONS[ad.type] || "fa-rectangle-ad"}" aria-hidden="true"></i> ${escapeHtml(AD_TYPE_LABELS[ad.type] || ad.type)}</span>
          <span class="ad-position-chip"><i class="fa-solid fa-map-pin" aria-hidden="true"></i> ${escapeHtml(positionLabel(ad.position))}</span>
        </div>
        <div class="ad-overview-card__schedule"><i class="fa-regular fa-calendar" aria-hidden="true"></i> ${escapeHtml(schedule)}</div>
        <div class="ad-overview-card__actions">
          <label class="checkbox-row" style="padding:0;">
            <input type="checkbox" data-ad-toggle="${ad.id}" ${ad.enabled !== false ? "checked" : ""} />
            <span class="hint">Enabled</span>
          </label>
          <div>
            <button type="button" class="icon-btn" data-ad-edit="${ad.id}" aria-label="Edit advertisement"><i class="fa-solid fa-pen"></i></button>
            <button type="button" class="icon-btn icon-btn--danger" data-ad-delete="${ad.id}" aria-label="Delete advertisement"><i class="fa-solid fa-trash"></i></button>
          </div>
        </div>
      </div>`;
    }).join("");
  }

  function toggleAdEnabled(id, enabled) {
    const ad = workingAds.find((a) => a.id === id);
    if (!ad) return;
    ad.enabled = enabled;
    ad.updatedAt = new Date().toISOString();
    saveAds({
      module: "Advertisements",
      actionType: enabled ? "Advertisement Enabled" : "Advertisement Disabled",
      description: `${enabled ? "Enabled" : "Disabled"} advertisement "${ad.name}"`
    });
    renderAdsOverview();
    renderAdPositionsGrid();
    toast(enabled ? "Advertisement enabled." : "Advertisement disabled.", "success");
  }

  function deleteAd(ad) {
    confirmAction({
      title: `Delete "${ad.name}"?`,
      message: "This can't be undone. The advertisement will stop showing immediately.",
      confirmLabel: "Delete",
      danger: true
    }).then((ok) => {
      if (!ok) return;
      workingAds = workingAds.filter((a) => a.id !== ad.id);
      saveAds({ module: "Advertisements", actionType: "Advertisement Deleted", description: `Deleted advertisement "${ad.name}"` });
      renderAdsOverview();
      renderAdPositionsGrid();
      toast("Advertisement deleted.", "success");
    });
  }

  /* ---- Ad form: type switching, image upload, open/close, validate/save ---- */
  function switchAdTypeSection(type) {
    qsa("[data-ad-type-section]").forEach((section) => {
      section.classList.toggle("is-active", section.dataset.adTypeSection === type);
    });
  }

  function updateAdImagePreview(elId, src) {
    const el = qs(`#${elId}`);
    if (!el) return;
    el.innerHTML = src ? `<img src="${src}" alt="" />` : "";
  }

  function wireAdImageUpload(uploadId, srcFieldId, previewId) {
    const input = qs(`#${uploadId}`);
    if (!input) return;
    input.addEventListener("change", (e) => {
      const file = e.target.files[0];
      if (!file) return;
      if (file.size > 1.5 * 1024 * 1024) {
        toast("Please choose an image under 1.5MB.", "error");
        input.value = "";
        return;
      }
      const reader = new FileReader();
      reader.onload = () => {
        qs(`#${srcFieldId}`).value = reader.result;
        updateAdImagePreview(previewId, reader.result);
      };
      reader.readAsDataURL(file);
    });
  }

  function openAdForm(ad) {
    editingAdId = ad ? ad.id : null;
    qs("#ad-form-title").textContent = ad ? "Edit advertisement" : "Add advertisement";
    const form = qs("#ad-form");
    form.reset();
    clearFormErrors(form);

    qs("#field-ad-name").value = ad ? ad.name : "";
    const type = ad ? ad.type : "html";
    qsa('input[name="ad-type"]').forEach((r) => { r.checked = r.value === type; });
    switchAdTypeSection(type);

    qs("#field-ad-html").value = (ad && ad.html) || "";
    qs("#field-ad-script").value = (ad && ad.script) || "";
    qs("#field-ad-embed").value = (ad && ad.embedCode) || "";

    const image = (ad && ad.image) || {};
    qs("#field-ad-image-src").value = image.src || "";
    qs("#field-ad-image-url").value = image.url || "";
    qs("#field-ad-image-alt").value = image.alt || "";
    updateAdImagePreview("ad-image-preview", image.src || "");
    qs("#field-ad-image-upload").value = "";

    const urlAd = (ad && ad.urlAd) || {};
    qs("#field-ad-url-title").value = urlAd.title || "";
    qs("#field-ad-url-dest").value = urlAd.url || "";
    qs("#field-ad-url-desc").value = urlAd.description || "";
    qs("#field-ad-url-btn").value = urlAd.buttonText || "";
    qs("#field-ad-url-logo").value = urlAd.logo || "";
    updateAdImagePreview("ad-url-logo-preview", urlAd.logo || "");
    qs("#field-ad-url-logo-upload").value = "";

    qs("#field-ad-position").value = ad ? ad.position : "hero";
    qs("#field-ad-start").value = (ad && ad.startDate) || "";
    qs("#field-ad-end").value = (ad && ad.endDate) || "";
    qs("#field-ad-sponsored-label").value = ad && typeof ad.sponsoredLabel === "string" ? ad.sponsoredLabel : "";
    qs("#field-ad-newtab").checked = ad ? ad.openInNewTab !== false : true;
    qs("#field-ad-enabled").checked = ad ? ad.enabled !== false : true;

    qs("#ad-form-overlay").classList.add("is-open");
    qs("#field-ad-name").focus();
  }

  function closeAdForm() {
    qs("#ad-form-overlay").classList.remove("is-open");
    editingAdId = null;
  }

  function validateAdForm(type) {
    let ok = true;
    const name = qs("#field-ad-name");
    if (!name.value.trim()) { setFieldError(name, "Advertisement name is required."); ok = false; }

    if (!type) {
      qs("#ad-type-error").textContent = "Choose an advertisement type.";
      ok = false;
    }

    if (type === "html" && !qs("#field-ad-html").value.trim()) {
      setFieldError(qs("#field-ad-html"), "HTML code is required.");
      ok = false;
    }
    if (type === "javascript" && !qs("#field-ad-script").value.trim()) {
      setFieldError(qs("#field-ad-script"), "JavaScript code is required.");
      ok = false;
    }
    if (type === "embed" && !qs("#field-ad-embed").value.trim()) {
      setFieldError(qs("#field-ad-embed"), "Embed code is required.");
      ok = false;
    }
    if (type === "image") {
      if (!qs("#field-ad-image-src").value) { setFieldError(qs("#field-ad-image-upload"), "Please upload an image."); ok = false; }
      if (!qs("#field-ad-image-url").value.trim()) { setFieldError(qs("#field-ad-image-url"), "Destination URL is required."); ok = false; }
    }
    if (type === "url") {
      if (!qs("#field-ad-url-title").value.trim()) { setFieldError(qs("#field-ad-url-title"), "Title is required."); ok = false; }
      if (!qs("#field-ad-url-dest").value.trim()) { setFieldError(qs("#field-ad-url-dest"), "Destination URL is required."); ok = false; }
    }

    const start = qs("#field-ad-start").value;
    const end = qs("#field-ad-end").value;
    if (start && end && new Date(end) < new Date(start)) {
      setFieldError(qs("#field-ad-end"), "End date can't be before the start date.");
      ok = false;
    }
    return ok;
  }

  function buildAdFromForm(type) {
    return {
      id: editingAdId || nextAdId(),
      name: qs("#field-ad-name").value.trim(),
      type,
      position: qs("#field-ad-position").value,
      enabled: qs("#field-ad-enabled").checked,
      startDate: qs("#field-ad-start").value || "",
      endDate: qs("#field-ad-end").value || "",
      openInNewTab: qs("#field-ad-newtab").checked,
      sponsoredLabel: qs("#field-ad-sponsored-label").value.trim(),
      order: editingAdId ? (workingAds.find((a) => a.id === editingAdId) || {}).order ?? nextAdOrder() : nextAdOrder(),
      html: qs("#field-ad-html").value,
      script: qs("#field-ad-script").value,
      embedCode: qs("#field-ad-embed").value,
      image: {
        src: qs("#field-ad-image-src").value,
        url: qs("#field-ad-image-url").value.trim(),
        alt: qs("#field-ad-image-alt").value.trim()
      },
      urlAd: {
        title: qs("#field-ad-url-title").value.trim(),
        url: qs("#field-ad-url-dest").value.trim(),
        description: qs("#field-ad-url-desc").value.trim(),
        buttonText: qs("#field-ad-url-btn").value.trim(),
        logo: qs("#field-ad-url-logo").value
      },
      createdAt: editingAdId ? (workingAds.find((a) => a.id === editingAdId) || {}).createdAt || new Date().toISOString() : new Date().toISOString(),
      updatedAt: new Date().toISOString()
    };
  }

  function handleAdFormSubmit(e) {
    e.preventDefault();
    const form = qs("#ad-form");
    clearFormErrors(form);
    qs("#ad-type-error").textContent = "";

    const typeInput = qsa('input[name="ad-type"]').find((r) => r.checked);
    const type = typeInput ? typeInput.value : "";
    if (!validateAdForm(type)) return;

    const ad = buildAdFromForm(type);
    const isScheduledForFuture = !!ad.startDate && new Date(ad.startDate + "T00:00:00") > new Date();

    if (editingAdId) {
      const idx = workingAds.findIndex((a) => a.id === editingAdId);
      if (idx !== -1) workingAds[idx] = ad;
      toast("Advertisement updated.", "success");
    } else {
      workingAds.push(ad);
      toast(isScheduledForFuture ? "Advertisement scheduled." : "Advertisement added.", "success");
    }

    const actionType = isScheduledForFuture
      ? "Advertisement Scheduled"
      : (editingAdId ? "Advertisement Updated" : "Advertisement Created");
    const description = isScheduledForFuture
      ? `Scheduled advertisement "${ad.name}" to start ${formatAdDate(ad.startDate)}`
      : `${editingAdId ? "Updated" : "Created"} advertisement "${ad.name}"`;

    saveAds({ module: "Advertisements", actionType, description });
    renderAdsOverview();
    renderAdPositionsGrid();
    closeAdForm();
  }

  // Best-effort client-side sweep so an ad whose end date has quietly
  // passed shows up in the Activity Log as "Advertisement Expired" without
  // needing a server-side cron job. Each ad is only ever logged once per
  // browser (tracked in localStorage) so re-opening the dashboard doesn't
  // spam duplicate entries.
  function sweepExpiredAds() {
    let logged = [];
    try { logged = JSON.parse(localStorage.getItem(EXPIRED_ADS_LOGGED_KEY) || "[]"); } catch (err) { logged = []; }
    const loggedSet = new Set(logged);
    const now = new Date();
    let changed = false;

    workingAds.forEach((ad) => {
      if (!ad.endDate) return;
      const isExpired = now > new Date(ad.endDate + "T23:59:59");
      if (isExpired && !loggedSet.has(ad.id)) {
        logActivityEvent("Advertisements", "Advertisement Expired", `Advertisement "${ad.name}" passed its scheduled end date (${formatAdDate(ad.endDate)}).`);
        loggedSet.add(ad.id);
        changed = true;
      } else if (!isExpired && loggedSet.has(ad.id)) {
        // End date was pushed back out again — allow it to be logged as
        // expired again if it lapses a second time.
        loggedSet.delete(ad.id);
        changed = true;
      }
    });

    if (changed) localStorage.setItem(EXPIRED_ADS_LOGGED_KEY, JSON.stringify(Array.from(loggedSet)));
  }

  function initAdsManager() {
    qs("#add-ad-btn").addEventListener("click", () => openAdForm(null));
    qs("#ad-form").addEventListener("submit", handleAdFormSubmit);
    qsa("[data-close-ad-form]").forEach((btn) => btn.addEventListener("click", closeAdForm));

    qsa('input[name="ad-type"]').forEach((radio) => {
      radio.addEventListener("change", () => switchAdTypeSection(radio.value));
    });

    wireAdImageUpload("field-ad-image-upload", "field-ad-image-src", "ad-image-preview");
    wireAdImageUpload("field-ad-url-logo-upload", "field-ad-url-logo", "ad-url-logo-preview");

    qs("#ads-overview").addEventListener("click", (e) => {
      const editBtn = e.target.closest("[data-ad-edit]");
      if (editBtn) {
        const ad = workingAds.find((a) => a.id === Number(editBtn.dataset.adEdit));
        if (ad) openAdForm(ad);
        return;
      }
      const deleteBtn = e.target.closest("[data-ad-delete]");
      if (deleteBtn) {
        const ad = workingAds.find((a) => a.id === Number(deleteBtn.dataset.adDelete));
        if (ad) deleteAd(ad);
      }
    });

    qs("#ads-overview").addEventListener("change", (e) => {
      const toggle = e.target.closest("[data-ad-toggle]");
      if (toggle) toggleAdEnabled(Number(toggle.dataset.adToggle), toggle.checked);
    });

    qs("#ad-positions-grid").addEventListener("change", (e) => {
      const toggle = e.target.closest("[data-ad-position-toggle]");
      if (toggle) toggleAdPosition(toggle.dataset.adPositionToggle, toggle.checked);
    });

    sweepExpiredAds();
  }

  /* ==========================================================================
     SETTINGS VIEW
     ========================================================================== */
  function updateLogoPreview(elId, src) {
    const preview = qs(`#${elId}`);
    if (!preview) return;
    if (src) {
      preview.innerHTML = `<img src="${src}" alt="Logo preview" />`;
    } else {
      preview.innerHTML = `<i class="fa-solid fa-image" aria-hidden="true"></i><span>No logo — icon + wordmark will be used</span>`;
    }
  }

  function renderStatsEditor() {
    const wrap = qs("#stats-editor");
    if (!wrap) return;
    const stats = Array.isArray(workingSettings.stats) && workingSettings.stats.length
      ? workingSettings.stats
      : [{ value: "", label: "", hidden: false }, { value: "", label: "", hidden: false }, { value: "", label: "", hidden: false }];
    wrap.innerHTML = stats
      .map(
        (s, i) => `
      <div class="stat-editor-row" data-stat-row="${i}" style="display:flex; gap:8px; align-items:center; margin-bottom:8px; flex-wrap:wrap;">
        <input type="text" class="stat-value" placeholder="Value (e.g. 25+)" value="${(s.value || "").replace(/"/g, "&quot;")}" style="max-width:140px;" />
        <input type="text" class="stat-label" placeholder="Label (e.g. products reviewed)" value="${(s.label || "").replace(/"/g, "&quot;")}" style="flex:1; min-width:160px;" />
        <label style="display:flex; align-items:center; gap:6px; font-size:0.85rem; white-space:nowrap;"><input type="checkbox" class="stat-show" ${s.hidden ? "" : "checked"} /> Show</label>
        <button type="button" class="btn btn--ghost btn--small" data-remove-stat="${i}"><i class="fa-solid fa-xmark" aria-hidden="true"></i></button>
      </div>`
      )
      .join("");
    wrap.querySelectorAll("[data-remove-stat]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const i = Number(btn.dataset.removeStat);
        const current = readStatsFromEditor();
        current.splice(i, 1);
        workingSettings.stats = current;
        renderStatsEditor();
      });
    });
  }

  function readStatsFromEditor() {
    return qsa(".stat-editor-row", qs("#stats-editor")).map((row) => ({
      value: qs(".stat-value", row).value.trim(),
      label: qs(".stat-label", row).value.trim(),
      hidden: !qs(".stat-show", row).checked
    }));
  }

  function renderSettingsForm() {
    qs("#setting-site-name").value = workingSettings.siteName || "";
    qs("#setting-hero-title").value = workingSettings.heroTitle || "";
    qs("#setting-hero-subtitle").value = workingSettings.heroSubtitle || "";
    qs("#setting-footer-text").value = workingSettings.footerText || "";
    qs("#setting-stats-hidden").checked = !!workingSettings.statsHidden;
    renderStatsEditor();
    qs("#setting-email").value = workingSettings.businessEmail || "";
    qs("#setting-instagram").value = (workingSettings.social || {}).instagram || "";
    qs("#setting-tiktok").value = (workingSettings.social || {}).tiktok || "";
    qs("#setting-youtube").value = (workingSettings.social || {}).youtube || "";
    qs("#setting-facebook").value = (workingSettings.social || {}).facebook || "";
    qs("#setting-x").value = (workingSettings.social || {}).x || "";
    qs("#setting-disclosure").value = (workingSettings.disclosureText || "").replace(/^Affiliate disclosure:\s*/i, "");
    qs("#setting-vercel-analytics").checked = workingSettings.vercelAnalyticsEnabled !== false;
    qs("#setting-ga-id").value = workingSettings.googleAnalyticsId || "";
    qs("#setting-logo-light").value = workingSettings.logoUrl || "";
    qs("#setting-logo-dark").value = workingSettings.logoUrlDark || "";
    updateLogoPreview("logo-preview-light", workingSettings.logoUrl);
    updateLogoPreview("logo-preview-dark", workingSettings.logoUrlDark);
  }

  function initSettingsView() {
    renderSettingsForm();

    qs("#settings-form").addEventListener("submit", (e) => {
      e.preventDefault();

      const settingsForm = e.target;
      if (!settingsForm.checkValidity()) {
        const invalidField = settingsForm.querySelector(":invalid");
        if (invalidField) {
          invalidField.scrollIntoView({ behavior: "smooth", block: "center" });
          invalidField.focus();
        }
        toast("Please fix the highlighted field before saving.", "error");
        return;
      }

      workingSettings = {
        siteName: qs("#setting-site-name").value.trim(),
        businessEmail: qs("#setting-email").value.trim(),
        logoUrl: qs("#setting-logo-light").value.trim(),
        logoUrlDark: qs("#setting-logo-dark").value.trim(),
        heroTitle: qs("#setting-hero-title").value.trim(),
        heroSubtitle: qs("#setting-hero-subtitle").value.trim(),
        footerText: qs("#setting-footer-text").value.trim(),
        statsHidden: qs("#setting-stats-hidden").checked,
        stats: readStatsFromEditor().filter((s) => s.value || s.label),
        social: {
          instagram: qs("#setting-instagram").value.trim(),
          tiktok: qs("#setting-tiktok").value.trim(),
          youtube: qs("#setting-youtube").value.trim(),
          facebook: qs("#setting-facebook").value.trim(),
          x: qs("#setting-x").value.trim()
        },
        disclosureText: qs("#setting-disclosure").value.trim(),
        vercelAnalyticsEnabled: qs("#setting-vercel-analytics").checked,
        googleAnalyticsId: qs("#setting-ga-id").value.trim()
      };
      saveSettings({ module: "Settings", actionType: "Settings Updated", description: "Updated site settings" });
      toast("Settings saved. Preview refreshed in this browser.", "success");
    });

    qs("#add-stat-btn").addEventListener("click", () => {
      workingSettings.stats = readStatsFromEditor();
      workingSettings.stats.push({ value: "", label: "", hidden: false });
      renderStatsEditor();
    });

    qs("#delete-logo-light-btn").addEventListener("click", () => {
      qs("#setting-logo-light").value = "";
      qs("#setting-logo-light-upload").value = "";
      updateLogoPreview("logo-preview-light", "");
    });
    qs("#delete-logo-dark-btn").addEventListener("click", () => {
      qs("#setting-logo-dark").value = "";
      qs("#setting-logo-dark-upload").value = "";
      updateLogoPreview("logo-preview-dark", "");
    });

    // Live preview as a URL is typed
    qs("#setting-logo-light").addEventListener("input", (e) => updateLogoPreview("logo-preview-light", e.target.value.trim()));
    qs("#setting-logo-dark").addEventListener("input", (e) => updateLogoPreview("logo-preview-dark", e.target.value.trim()));

    // Upload-from-device: encode as base64 data URI and drop it into the URL field
    function wireLogoUpload(uploadId, urlFieldId, previewId) {
      const input = qs(`#${uploadId}`);
      if (!input) return;
      input.addEventListener("change", (e) => {
        const file = e.target.files[0];
        if (!file) return;
        if (file.size > 1.5 * 1024 * 1024) {
          toast("Please choose an image under 1.5MB — large logos bloat local storage and the exported file.", "error");
          input.value = "";
          return;
        }
        const reader = new FileReader();
        reader.onload = () => {
          qs(`#${urlFieldId}`).value = reader.result;
          updateLogoPreview(previewId, reader.result);
        };
        reader.readAsDataURL(file);
      });
    }
    wireLogoUpload("setting-logo-light-upload", "setting-logo-light", "logo-preview-light");
    wireLogoUpload("setting-logo-dark-upload", "setting-logo-dark", "logo-preview-dark");

    qs("#export-settings-btn").addEventListener("click", () => {
      const fileText = `/* ==========================================================================
   DetroPick — Settings
   Exported from the admin dashboard on ${new Date().toLocaleString()}.
   Replace the deployed js/settings.js with this file and redeploy to
   publish these changes to every visitor.
   ========================================================================== */

const DETROPICK_SETTINGS = ${JSON.stringify(workingSettings, null, 2)};

if (typeof window !== "undefined") {
  window.DETROPICK_SETTINGS = DETROPICK_SETTINGS;
  window.DETROPICK_SETTINGS_STORAGE_KEY = "detropick-admin-settings";
  window.DETROPICK_SETTINGS_DEFAULT = DETROPICK_SETTINGS;

  try {
    const overlay = window.localStorage.getItem(window.DETROPICK_SETTINGS_STORAGE_KEY);
    if (overlay) {
      const parsed = JSON.parse(overlay);
      if (parsed && typeof parsed === "object") {
        window.DETROPICK_SETTINGS = { ...DETROPICK_SETTINGS, ...parsed, social: { ...DETROPICK_SETTINGS.social, ...(parsed.social || {}) } };
      }
    }
  } catch (err) {
    console.warn("DetroPick: ignoring corrupt local settings overlay.", err);
  }
}
`;
      downloadFile("settings.js", fileText);
      toast("settings.js downloaded. Replace it in your project and redeploy to publish.", "success");
    });

    qs("#discard-settings-btn").addEventListener("click", async () => {
      const ok = await confirmAction({
        title: "Reload from the live site?",
        message: "This discards any unsaved changes in this browser and reloads whatever is currently live.",
        confirmLabel: "Reload",
        danger: true
      });
      if (!ok) return;
      workingSettings = await loadSettings();
      renderSettingsForm();
      toast("Reloaded from the live site.", "success");
    });

    const changePasswordForm = qs("#change-password-form");
    if (changePasswordForm) {
      qs("#change-username").value = currentAdminUsername || "";
      changePasswordForm.addEventListener("submit", async (e) => {
        e.preventDefault();
        const errorEl = qs("#change-password-error");
        errorEl.textContent = "";

        const usernameField = qs("#change-username").value.trim();
        const currentPassword = qs("#change-current-password").value;
        const newPassword = qs("#change-new-password").value;
        const confirmPassword = qs("#change-new-password-confirm").value;

        if (newPassword.length < 8) {
          errorEl.textContent = "New password must be at least 8 characters.";
          return;
        }
        if (newPassword !== confirmPassword) {
          errorEl.textContent = "New password and confirmation don't match.";
          return;
        }

        const submitBtn = changePasswordForm.querySelector('button[type="submit"]');
        if (submitBtn) submitBtn.disabled = true;
        try {
          const body = { currentPassword, newPassword };
          if (usernameField && usernameField !== currentAdminUsername) body.newUsername = usernameField;

          const res = await fetch("/api/auth", {
            method: "PATCH",
            credentials: "same-origin",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(body)
          });
          const data = await res.json().catch(() => ({}));
          if (res.status === 401 && data.error === "Not authenticated. Please log in again.") {
            handleAuthExpiry();
            return;
          }
          if (!res.ok) {
            errorEl.textContent = data.error || "Couldn't update your login credentials.";
            return;
          }
          currentAdminUsername = data.username || usernameField || currentAdminUsername;
          qs("#change-username").value = currentAdminUsername;
          changePasswordForm.reset();
          qs("#change-username").value = currentAdminUsername;
          toast("Login credentials updated.", "success");
        } catch (err) {
          errorEl.textContent = "Couldn't reach the server. Please try again.";
        } finally {
          if (submitBtn) submitBtn.disabled = false;
        }
      });
    }
  }

  /* ==========================================================================
     BOOT
     ========================================================================== */
  async function bootDashboard() {
    setBackendStatus("connecting");
    workingProducts = await loadProducts();
    workingCategories = await loadCategories();
    window.DETROPICK_CATEGORIES = workingCategories;
    workingSettings = await loadSettings();
    const adConfig = await loadAds();
    workingAds = adConfig.ads;
    adPositionSettings = adConfig.positions;

    initAdminNav();
    renderDashboard();
    renderProductsTable();
    renderCategoriesView();
    renderAdPositionsGrid();
    renderAdsOverview();
    initProductsToolbar();
    initProductForm();
    initCategoriesManager();
    initAdsManager();
    initImportExport();
    initSettingsView();
    initAnalyticsRangeControl();
    initNewsletterView();
    initActivityLogView();

    const bootLoader = qs("#admin-content-loader");
    if (bootLoader) bootLoader.classList.add("is-hidden");
  }

  document.addEventListener("DOMContentLoaded", initAuth);
})();
