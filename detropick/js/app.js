/* ==========================================================================
   DetroPick — App
   Shared behaviour across every page: navigation, theme, card rendering,
   section population, and form handling.
   ========================================================================== */

(function () {
  "use strict";

  /* ---------- tiny helpers ---------- */
  const qs = (sel, ctx) => (ctx || document).querySelector(sel);
  const qsa = (sel, ctx) => Array.from((ctx || document).querySelectorAll(sel));
  const escapeHtml = (str) =>
    String(str || "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  // Only allow http(s)/mailto/relative URLs through to an href/src. Blocks
  // javascript:, data:, vbscript:, etc. from admin-authored fields (product
  // links, images) that ultimately get interpolated into innerHTML.
  const safeUrl = (str) => {
    const value = String(str || "").trim();
    if (!value) return "#";
    if (/^(https?:|mailto:)/i.test(value)) return escapeHtml(value);
    if (/^[/.]/.test(value)) return escapeHtml(value); // relative paths
    return "#";
  };
  const params = new URLSearchParams(window.location.search);

  /* ==========================================================================
     THEME (light / dark)
     ========================================================================== */
  function initTheme() {
    const stored = localStorage.getItem("detropick-theme");
    const theme = stored === "dark" ? "dark" : "light";
    document.documentElement.setAttribute("data-theme", theme);
    updateThemeToggleIcon(theme);
  }

  function toggleTheme() {
    const current = document.documentElement.getAttribute("data-theme");
    const next = current === "dark" ? "light" : "dark";
    document.documentElement.setAttribute("data-theme", next);
    localStorage.setItem("detropick-theme", next);
    updateThemeToggleIcon(next);
  }

  function updateThemeToggleIcon(theme) {
    qsa("[data-theme-toggle] i").forEach((icon) => {
      icon.className = theme === "dark" ? "fa-solid fa-sun" : "fa-solid fa-moon";
    });
  }

  /* ==========================================================================
     NAVIGATION
     ========================================================================== */
  function initNav() {
    const toggle = qs("[data-nav-toggle]");
    const menu = qs("[data-nav-menu]");
    const header = qs("[data-site-header]");

    if (toggle && menu) {
      toggle.addEventListener("click", () => {
        const isOpen = menu.classList.toggle("is-open");
        toggle.setAttribute("aria-expanded", String(isOpen));
        toggle.classList.toggle("is-active", isOpen);
        document.body.classList.toggle("nav-open", isOpen);
      });

      qsa("a", menu).forEach((link) =>
        link.addEventListener("click", () => {
          menu.classList.remove("is-open");
          toggle.setAttribute("aria-expanded", "false");
          toggle.classList.remove("is-active");
          document.body.classList.remove("nav-open");
        })
      );
    }

    if (header) {
      const onScroll = () => header.classList.toggle("is-scrolled", window.scrollY > 8);
      onScroll();
      window.addEventListener("scroll", onScroll, { passive: true });
    }

    // Active link state
    const currentPage = window.location.pathname.split("/").pop() || "index.html";
    qsa("[data-nav-menu] a[data-page]").forEach((link) => {
      if (link.dataset.page === currentPage) link.classList.add("is-active");
    });
  }

  /* ==========================================================================
     SCROLL TO TOP
     ========================================================================== */
  function initScrollTop() {
    const btn = qs("[data-scroll-top]");
    if (!btn) return;
    const onScroll = () => btn.classList.toggle("is-visible", window.scrollY > 640);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    btn.addEventListener("click", () => window.scrollTo({ top: 0, behavior: "smooth" }));
  }

  /* ==========================================================================
     SMOOTH SCROLL for in-page anchors
     ========================================================================== */
  function initSmoothScroll() {
    qsa('a[href^="#"]').forEach((link) => {
      link.addEventListener("click", (e) => {
        const id = link.getAttribute("href");
        if (id.length < 2) return;
        const target = qs(id);
        if (!target) return;
        e.preventDefault();
        target.scrollIntoView({ behavior: "smooth", block: "start" });
      });
    });
  }

  /* ==========================================================================
     CARD / RATING / BADGE RENDERING
     ========================================================================== */
  // 24800 -> "24.8K"; 1000000 -> "1M"; under 1000 -> the plain number.
  function formatCount(n) {
    const num = typeof n === "number" ? n : Number(n) || 0;
    if (num >= 1000000) return `${(num / 1000000).toFixed(1).replace(/\.0$/, "")}M`;
    if (num >= 1000) return `${(num / 1000).toFixed(1).replace(/\.0$/, "")}K`;
    return String(num);
  }

  function starsMarkup(rating) {
    const full = Math.floor(rating);
    const half = rating - full >= 0.5;
    let html = "";
    for (let i = 0; i < 5; i++) {
      if (i < full) html += '<i class="fa-solid fa-star" aria-hidden="true"></i>';
      else if (i === full && half) html += '<i class="fa-solid fa-star-half-stroke" aria-hidden="true"></i>';
      else html += '<i class="fa-regular fa-star" aria-hidden="true"></i>';
    }
    return html;
  }

  // Signature element: the "match ring" — a small radial indicator that
  // encodes how closely a product matches DetroPick's review criteria.
  function matchRingMarkup(matchScore) {
    const deg = Math.round((matchScore / 100) * 360);
    return `
      <div class="match-ring" style="--ring-deg:${deg}deg" aria-hidden="true">
        <span>${matchScore}%</span>
      </div>`;
  }

  function badgesMarkup(badge) {
    if (!badge) return "";
    return `<div class="card-badges"><span class="badge badge--${slugify(badge)}">${escapeHtml(badge)}</span></div>`;
  }

  function slugify(str) {
    return str.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/(^-|-$)/g, "");
  }

  function sortByOrder(products) {
    return [...products].sort((a, b) => (a.order ?? a.id) - (b.order ?? b.id));
  }

  // isMain: the single hero image on the Product Details page — this is
  // typically the page's Largest Contentful Paint element, so it must load
  // eagerly and at high priority. Everywhere else this same markup is used
  // for grid thumbnails (many offscreen cards at once), where lazy-loading
  // is the correct choice. Same function, different context — don't lazy
  // the one image that's supposed to appear immediately.
  function placeholderMarkup(product, isMain) {
    const altText = `${escapeHtml(product.brand)} ${escapeHtml(product.name)}`;
    if (product.image) {
      const loadingAttr = isMain ? `loading="eager" fetchpriority="high"` : `loading="lazy"`;
      return `
        <div class="product-media product-media--${slugify(product.category)}">
          <img src="${safeUrl(product.image)}" alt="${altText}" width="480" height="480" ${loadingAttr} decoding="async" />
        </div>`;
    }
    return `
      <div class="product-media product-media--${slugify(product.category)}" role="img" aria-label="${altText}">
        <i class="fa-solid ${escapeHtml(product.icon)}" aria-hidden="true"></i>
      </div>`;
  }

  function productCardMarkup(product) {
    const rating = typeof product.rating === "number" ? product.rating : 0;
    const reviewCount = typeof product.reviewCount === "number" ? product.reviewCount : 0;
    const ctaText = escapeHtml(product.ctaText || "View on Amazon");
    const slugParam = encodeURIComponent(product.slug || "");
    return `
      <article class="product-card" data-category="${escapeHtml(product.category || '')}">
        <a class="product-card__media-link" href="product.html?slug=${slugParam}" aria-label="View ${escapeHtml(product.brand)} ${escapeHtml(product.name)}">
          ${placeholderMarkup(product)}
        </a>
        ${badgesMarkup(product.badge)}
        <div class="product-card__body">
          ${product.category ? `<p class="product-card__category">${escapeHtml(product.category)}</p>` : ""}
          <p class="product-card__brand">${escapeHtml(product.brand)}</p>
          <h3 class="product-card__name"><a href="product.html?slug=${slugParam}">${escapeHtml(product.name)}</a></h3>
          <div class="product-card__rating">
            <span class="stars" aria-hidden="true">${starsMarkup(rating)}</span>
            <span class="rating-value">${rating.toFixed(1)}</span>
            <span class="rating-count">${formatCount(reviewCount)} &middot; Based on Amazon reviews</span>
          </div>
          <p class="product-card__review">${escapeHtml(product.shortReview || "")}</p>
          <div class="product-card__actions">
            <a class="btn btn--ghost btn--small" href="product.html?slug=${slugParam}">View Details</a>
            <a class="btn btn--primary btn--small" href="${safeUrl(product.amazonLink)}" target="_blank" rel="nofollow sponsored noopener" data-cta-track="${encodeURIComponent(product.id)}:card">
              ${ctaText} <i class="fa-solid fa-arrow-up-right-from-square" aria-hidden="true"></i>
            </a>
          </div>
        </div>
      </article>`;
  }

  function mountGrid(container, products, emptyMessage) {
    if (!container) return;
    if (!products.length) {
      container.innerHTML = `<p class="empty-state">${emptyMessage || "No products matched. Try a different search."}</p>`;
      return;
    }
    container.innerHTML = products.map(productCardMarkup).join("");
  }

  /* ==========================================================================
     CATEGORY HELPERS
     Categories are fully dynamic (see /api/categories, managed from the Admin
     Dashboard's Categories tab). Every surface below reads window
     .DETROPICK_CATEGORIES fresh each render and respects: (1) the saved
     display order, and (2) the enable/disable flag — a disabled category
     never shows in a filter or nav list, with no code change required.
     ========================================================================== */
  function orderedEnabledCategories() {
    return [...(window.DETROPICK_CATEGORIES || [])]
      .filter((c) => c.enabled !== false)
      .sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
  }

  /* ==========================================================================
     HOMEPAGE SECTIONS
     ========================================================================== */
  function renderCategoryPreview(products) {
    const wrap = qs("#category-preview-grid");
    const section = qs("#shop-by-category");
    if (!wrap) return;

    const namesWithProducts = new Set(products.map((p) => p.category).filter(Boolean));
    const activeCategories = orderedEnabledCategories().filter((c) => namesWithProducts.has(c.name));

    // A category only ever shows here if at least one live product currently
    // references it — deleting the last product in a category removes it
    // from the homepage automatically, no manual cleanup needed.
    if (!activeCategories.length) {
      if (section) section.hidden = true;
      return;
    }
    if (section) section.hidden = false;

    wrap.innerHTML = activeCategories
      .map(
        (c) => `
      <a class="category-card" href="categories.html?cat=${encodeURIComponent(c.name)}">
        <span class="category-card__icon category-card__icon--${slugify(c.name)}"><i class="fa-solid ${escapeHtml(c.icon)}" aria-hidden="true"></i></span>
        <span class="category-card__name">${escapeHtml(c.name)}</span>
        <span class="category-card__desc">${escapeHtml(c.description || "")}</span>
      </a>`
      )
      .join("");
  }

  function renderFooterCategories(products) {
    const list = qs("[data-footer-categories]");
    if (!list) return;
    const namesWithProducts = new Set((products || window.DETROPICK_PRODUCTS || []).map((p) => p.category).filter(Boolean));
    const active = orderedEnabledCategories().filter((c) => namesWithProducts.has(c.name)).slice(0, 6);
    const col = list.closest(".footer-col");
    if (!active.length) {
      if (col) col.hidden = true;
      return;
    }
    if (col) col.hidden = false;
    list.innerHTML = active
      .map((c) => `<li><a href="categories.html?cat=${encodeURIComponent(c.name)}">${escapeHtml(c.name)}</a></li>`)
      .join("");
  }

  function initHomeSections() {
    const products = window.DETROPICK_PRODUCTS || [];
    renderFooterCategories(products);
    if (!products.length || !qs("[data-home]")) return;

    const ordered = sortByOrder(products);
    const byFlag = (flag) => ordered.filter((p) => p[flag]);

    mountGrid(qs("#featured-grid"), byFlag("featured").slice(0, 4));
    mountGrid(qs("#trending-grid"), byFlag("trending").slice(0, 4));
    mountGrid(qs("#bestsellers-grid"), byFlag("bestSeller").slice(0, 8));
    mountGrid(qs("#recent-grid"), byFlag("recentlyAdded").slice(0, 4));
    renderCategoryPreview(ordered);
  }

  /* ==========================================================================
     CATEGORIES PAGE
     ========================================================================== */
  function initCategoriesPage() {
    const grid = qs("#categories-grid");
    const tabsWrap = qs("[data-category-tabs]");
    if (!grid || !tabsWrap) return;

    const searchInput = qs("#categories-search");
    const initialSearch = params.get("search") || "";
    if (searchInput && initialSearch && !searchInput.value) searchInput.value = initialSearch;

    function applyFilters() {
      const products = window.DETROPICK_PRODUCTS || [];
      const activeCat = qs(".tab.is-active", tabsWrap)?.dataset.cat || "All";
      const query = searchInput ? searchInput.value : "";
      let list = window.DetroPickSearch.filterByCategory(activeCat, products);
      if (query.trim()) {
        const searched = window.DetroPickSearch.search(query, products);
        list = list.filter((p) => searched.includes(p));
      } else {
        list = sortByOrder(list);
      }
      qs("#results-count") && (qs("#results-count").textContent = `${list.length} product${list.length === 1 ? "" : "s"}`);
      mountGrid(grid, list);
    }

    // Rebuilds the category tab list from whatever's currently live (fresh
    // categories and/or fresh products can both add or remove tabs), keeping
    // the visitor's active tab selected if it still exists.
    function renderTabs() {
      const products = window.DETROPICK_PRODUCTS || [];
      const namesWithProducts = new Set(products.map((p) => p.category).filter(Boolean));
      const categories = orderedEnabledCategories().filter((c) => namesWithProducts.has(c.name));
      const currentlyActive = qs(".tab.is-active", tabsWrap)?.dataset.cat;
      const desiredCat = currentlyActive || params.get("cat") || "All";

      tabsWrap.innerHTML =
        `<button type="button" class="tab" data-cat="All">All</button>` +
        categories.map((c) => `<button type="button" class="tab" data-cat="${escapeHtml(c.name)}"><i class="fa-solid ${escapeHtml(c.icon)}" aria-hidden="true"></i> ${escapeHtml(c.name)}</button>`).join("");

      const tabs = qsa(".tab", tabsWrap);
      const matched = tabs.find((t) => t.dataset.cat === desiredCat) || tabs[0];
      if (matched) matched.classList.add("is-active");

      tabs.forEach((tab) => {
        tab.addEventListener("click", () => {
          qsa(".tab", tabsWrap).forEach((t) => t.classList.remove("is-active"));
          tab.classList.add("is-active");
          applyFilters();
        });
      });

      applyFilters();
    }

    window.__detroPickRerenderCategories = renderTabs;

    if (searchInput) {
      searchInput.addEventListener("input", applyFilters);
    }

    renderTabs();
  }

  /* ==========================================================================
     PRODUCT DETAILS PAGE
     ========================================================================== */
  function initProductPage() {
    const root = qs("[data-product-page]");
    if (!root) return;

    const products = window.DETROPICK_PRODUCTS || [];
    const slug = params.get("slug");
    const product = products.find((p) => p.slug === slug) || products[0];

    if (!product) {
      root.innerHTML = `<div class="empty-state">Product not found. <a href="index.html">Return home</a>.</div>`;
      hidePageLoader();
      return;
    }

    document.title = `${product.brand} ${product.name} Review | DetroPick`;
    const metaDesc = qs('meta[name="description"]');
    if (metaDesc) metaDesc.setAttribute("content", `${product.shortReview} Read our full independent review of ${product.brand} ${product.name}.`);
    const canonicalUrl = `https://detropick.com/product.html?slug=${encodeURIComponent(product.slug)}`;
    const canonicalLink = qs("#canonical-link");
    if (canonicalLink) canonicalLink.setAttribute("href", canonicalUrl);
    const ogUrl = qs("#og-url");
    if (ogUrl) ogUrl.setAttribute("content", canonicalUrl);
    const ogTitle = qs("#og-title");
    if (ogTitle) ogTitle.setAttribute("content", `${product.brand} ${product.name} Review | DetroPick`);
    currentTrackedProductId = product.id;

    qs("#breadcrumb-category").textContent = product.category;
    qs("#breadcrumb-category").href = `categories.html?cat=${encodeURIComponent(product.category)}`;
    qs("#breadcrumb-name").textContent = product.name;

    qs("#product-media").innerHTML = placeholderMarkup(product, true);
    qs("#product-badges").innerHTML = badgesMarkup(product.badge);
    if (product.category) {
      qs("#product-category-chip").textContent = product.category;
      qs("#product-category-row").hidden = false;
    } else {
      qs("#product-category-row").hidden = true;
    }
    qs("#product-brand").textContent = product.brand;
    qs("#product-name").textContent = product.name;
    qs("#product-stars").innerHTML = starsMarkup(product.rating);
    qs("#product-rating-value").textContent = product.rating.toFixed(1);
    qs("#product-review-count").textContent = `${formatCount(product.reviewCount)} · Based on Amazon reviews`;
    qs("#product-match-ring").innerHTML = matchRingMarkup(product.matchScore || 90);
    qs("#product-overview").textContent = product.overview || product.shortReview || "";

    // Specifications are fully dynamic — a product can have any number of
    // label/value pairs (or none). Only well-formed entries render, and the
    // whole section hides itself when there's nothing to show.
    const specs = (Array.isArray(product.specs) ? product.specs : [])
      .filter((s) => s && String(s.label || "").trim() && String(s.value || "").trim());
    const specsSection = qs("#specs-section");
    const specsList = qs("#product-specs");
    if (specs.length) {
      specsList.innerHTML = specs
        .map((s) => `<div><dt>${escapeHtml(String(s.label).trim())}</dt><dd>${escapeHtml(String(s.value).trim())}</dd></div>`)
        .join("");
      specsSection.hidden = false;
    } else {
      specsList.innerHTML = "";
      specsSection.hidden = true;
    }
    const ctaText = product.ctaText || "View on Amazon";
    const ctaButtons = [
      { el: qs("#product-amazon-btn"), placement: "top" },
      { el: qs("#product-amazon-btn-mid"), placement: "middle" },
      { el: qs("#product-amazon-btn-2"), placement: "bottom" }
    ];
    ctaButtons.forEach(({ el: btn, placement }) => {
      if (!btn) return;
      btn.href = safeUrl(product.amazonLink);
      btn.textContent = "";
      btn.append(document.createTextNode(`${ctaText} `));
      const icon = document.createElement("i");
      icon.className = "fa-solid fa-arrow-up-right-from-square";
      icon.setAttribute("aria-hidden", "true");
      btn.appendChild(icon);
      btn.dataset.ctaTrack = `${product.id}:${placement}`;
    });

    qs("#product-pros").innerHTML = (product.pros || []).map((p) => `<li><i class="fa-solid fa-circle-check" aria-hidden="true"></i>${escapeHtml(p)}</li>`).join("") || `<li>No details added yet.</li>`;
    qs("#product-cons").innerHTML = (product.cons || []).map((c) => `<li><i class="fa-solid fa-circle-minus" aria-hidden="true"></i>${escapeHtml(c)}</li>`).join("") || `<li>No details added yet.</li>`;
    qs("#product-review-text").textContent = product.review || product.overview || product.shortReview || "";

    if (product.ingredients && product.ingredients.length) {
      qs("#product-ingredients").innerHTML = product.ingredients.map((i) => `<li>${escapeHtml(i)}</li>`).join("");
      qs("#ingredients-section").hidden = false;
    } else {
      qs("#ingredients-section").hidden = true;
    }

    if (product.howToUse) {
      qs("#product-how-to-use").textContent = product.howToUse;
      qs("#how-to-use-section").hidden = false;
    } else {
      qs("#how-to-use-section").hidden = true;
    }

    if (product.notes) {
      qs("#product-notes").textContent = product.notes;
      qs("#notes-section").hidden = false;
    } else {
      qs("#notes-section").hidden = true;
    }

    qs("#product-who-for").textContent = product.whoFor || "See the overview above.";
    qs("#product-who-avoid").textContent = product.whoAvoid || "See the overview above.";

    const faqWrap = qs("#product-faqs");
    if (product.faqs && product.faqs.length) {
      faqWrap.innerHTML = product.faqs
        .map(
          (f, i) => `
        <details class="faq-item" ${i === 0 ? "open" : ""}>
          <summary>${escapeHtml(f.q)}</summary>
          <p>${escapeHtml(f.a)}</p>
        </details>`
        )
        .join("");
      qs("#faq-section").hidden = false;
    } else {
      qs("#faq-section").hidden = true;
    }

    const related = products.filter((p) => p.category === product.category && p.id !== product.id).slice(0, 4);
    mountGrid(qs("#related-grid"), related, "No related products yet.");

    // Structured data (JSON-LD) for SEO — remove any previous tag first so a
    // live-data refresh doesn't duplicate it.
    const existingLd = document.getElementById("product-jsonld");
    if (existingLd) existingLd.remove();
    const ld = document.createElement("script");
    ld.id = "product-jsonld";
    ld.type = "application/ld+json";
    ld.textContent = JSON.stringify({
      "@context": "https://schema.org/",
      "@type": "Product",
      name: `${product.brand} ${product.name}`,
      brand: { "@type": "Brand", name: product.brand },
      description: product.overview,
      aggregateRating: {
        "@type": "AggregateRating",
        ratingValue: product.rating,
        reviewCount: product.reviewCount
      }
    });
    document.head.appendChild(ld);

    hidePageLoader();
  }
  window.__detroPickRerenderProduct = initProductPage;

  // Fades out the branded "Loading product…" overlay (see product.html)
  // now that the real product has been rendered underneath it. No-op on
  // pages that don't have the overlay in their markup.
  function hidePageLoader() {
    const loader = qs("[data-page-loader]");
    if (!loader) return;
    loader.classList.add("is-hidden");
    loader.addEventListener(
      "transitionend",
      () => { loader.hidden = true; },
      { once: true }
    );
  }

  /* ==========================================================================
     SEARCH — header overlay + hero search
     ========================================================================== */
  function initHeaderSearch() {
    const openBtn = qs("[data-search-open]");
    const overlay = qs("[data-search-overlay]");
    const closeBtn = qs("[data-search-close]");
    const input = qs("[data-search-input]");
    const resultsWrap = qs("[data-search-results]");

    if (!overlay || !input) return;

    function openOverlay() {
      overlay.classList.add("is-open");
      document.body.classList.add("search-open");
      setTimeout(() => input.focus(), 50);
    }
    function closeOverlay() {
      overlay.classList.remove("is-open");
      document.body.classList.remove("search-open");
    }

    openBtn && openBtn.addEventListener("click", openOverlay);
    closeBtn && closeBtn.addEventListener("click", closeOverlay);
    overlay.addEventListener("click", (e) => {
      if (e.target === overlay) closeOverlay();
    });
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && overlay.classList.contains("is-open")) closeOverlay();
    });

    input.addEventListener("input", () => {
      const query = input.value;
      if (!query.trim()) {
        resultsWrap.innerHTML = `<p class="search-hint">Start typing a product or brand — like "Cera" or "La Roche".</p>`;
        return;
      }
      const results = window.DetroPickSearch.search(query).slice(0, 6);
      if (!results.length) {
        resultsWrap.innerHTML = `<p class="search-hint">No matches yet. Try a brand name or ingredient.</p>`;
        return;
      }
      resultsWrap.innerHTML = results
        .map(
          (p) => `
        <a class="search-result" href="product.html?slug=${encodeURIComponent(p.slug)}">
          <span class="search-result__icon"><i class="fa-solid ${escapeHtml(p.icon)}" aria-hidden="true"></i></span>
          <span class="search-result__text">
            <strong>${escapeHtml(p.brand)} ${escapeHtml(p.name)}</strong>
            <small>${escapeHtml(p.category)} · ${starsMarkup(p.rating)} ${p.rating.toFixed(1)}</small>
          </span>
        </a>`
        )
        .join("");
    });

    input.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        window.location.href = `categories.html?search=${encodeURIComponent(input.value)}`;
      }
    });
  }

  function initHeroSearch() {
    const form = qs("[data-hero-search-form]");
    const input = qs("[data-hero-search-input]");
    const suggestions = qs("[data-hero-search-suggestions]");
    if (!form || !input) return;

    form.addEventListener("submit", (e) => {
      e.preventDefault();
      window.location.href = `categories.html?search=${encodeURIComponent(input.value)}`;
    });

    if (suggestions) {
      input.addEventListener("input", () => {
        const q = input.value;
        if (!q.trim()) {
          suggestions.innerHTML = "";
          suggestions.hidden = true;
          return;
        }
        const results = window.DetroPickSearch.search(q).slice(0, 5);
        suggestions.hidden = results.length === 0;
        suggestions.innerHTML = results
          .map((p) => `<a href="product.html?slug=${encodeURIComponent(p.slug)}">${escapeHtml(p.brand)} ${escapeHtml(p.name)}</a>`)
          .join("");
      });
    }
  }

  /* ==========================================================================
     FORMS
     ========================================================================== */
  function showFieldError(field, message) {
    const wrap = field.closest(".form-field");
    if (!wrap) return;
    wrap.classList.toggle("has-error", Boolean(message));
    const errorEl = qs(".form-error", wrap);
    if (errorEl) errorEl.textContent = message || "";
  }

  function isValidEmail(value) {
    return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.trim());
  }

  function initContactForm() {
    const form = qs("#contact-form");
    if (!form) return;
    const status = qs("#contact-form-status");

    form.addEventListener("submit", (e) => {
      e.preventDefault();
      const name = qs("#contact-name");
      const email = qs("#contact-email");
      const message = qs("#contact-message");
      let valid = true;

      if (!name.value.trim()) {
        showFieldError(name, "Please enter your name.");
        valid = false;
      } else showFieldError(name, "");

      if (!isValidEmail(email.value)) {
        showFieldError(email, "Please enter a valid email address.");
        valid = false;
      } else showFieldError(email, "");

      if (!message.value.trim() || message.value.trim().length < 10) {
        showFieldError(message, "Message should be at least 10 characters.");
        valid = false;
      } else showFieldError(message, "");

      if (!valid) {
        status.textContent = "Please fix the highlighted fields.";
        status.className = "form-status form-status--error";
        return;
      }

      status.textContent = "Thanks — your message has been sent. We'll reply within 2 business days.";
      status.className = "form-status form-status--success";
      form.reset();
    });
  }

  function initNewsletterForms() {
    qsa("[data-newsletter-form]").forEach((form) => {
      const status = qs("[data-newsletter-status]", form);
      const emailField = qs('input[type="email"]', form);
      const submitBtn = qs('button[type="submit"]', form);

      form.addEventListener("submit", (e) => {
        e.preventDefault();

        const email = emailField.value;
        if (!isValidEmail(email)) {
          status.textContent = "Please enter a valid email address.";
          status.className = "form-status form-status--error";
          return;
        }

        const originalLabel = submitBtn ? submitBtn.textContent : "";
        if (submitBtn) {
          submitBtn.disabled = true;
          submitBtn.textContent = "Subscribing…";
        }
        status.textContent = "";
        status.className = "form-status";

        fetch("/api/newsletter", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ email: email.trim() })
        })
          .then((res) => res.json().then((data) => ({ ok: res.ok, status: res.status, data })))
          .then(({ ok, status: httpStatus, data }) => {
            if (ok) {
              status.textContent = "Thank you for subscribing!";
              status.className = "form-status form-status--success";
              form.reset();
              return;
            }
            if (httpStatus === 409) {
              status.textContent = "You're already subscribed — thanks for sticking around!";
            } else {
              status.textContent = (data && data.error) || "Please enter a valid email address.";
            }
            status.className = "form-status form-status--error";
          })
          .catch(() => {
            status.textContent = "Something went wrong. Please try again in a moment.";
            status.className = "form-status form-status--error";
          })
          .finally(() => {
            if (submitBtn) {
              submitBtn.disabled = false;
              submitBtn.textContent = originalLabel;
            }
          });
      });
    });
  }

  /* ==========================================================================
     LAZY LOAD (fade-in reveal for media placeholders)
     ========================================================================== */
  function initRevealOnScroll() {
    const targets = qsa("[data-reveal], .product-card, .category-card");
    if (!("IntersectionObserver" in window) || !targets.length) return;
    const observer = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          if (entry.isIntersecting) {
            entry.target.classList.add("is-visible");
            observer.unobserve(entry.target);
          }
        });
      },
      { threshold: 0.1 }
    );
    targets.forEach((t) => observer.observe(t));
  }

  /* ==========================================================================
     SETTINGS — single source of truth once loaded from the backend.
     Every field below is a full two-way sync: a value present renders it,
     a value intentionally cleared actively removes/hides it. Nothing here
     falls through to leave stale baked-in defaults visible, matching how
     Products are always fully re-rendered from the backend.
     ========================================================================== */
  /* ==========================================================================
     HERO STATS
     The three built-in stats (products reviewed / trusted brands / categories
     covered) are gated behind milestones so a brand-new catalogue doesn't
     flex numbers it doesn't have yet, and — once shown — always display the
     real live count rather than whatever text was last typed in admin:
       - "products reviewed" appears once there are >= 10 live products, and
         shows the exact live product count.
       - "trusted brands" appears once there are >= 25 live products (the
         milestone is total catalogue size, not distinct brand count), and
         shows the live distinct-brand count.
       - "categories covered" appears once there are >= 8 distinct categories
         represented in the live catalogue, and shows that live count.
     Any other, custom stat an admin adds keeps the old manual value/label/
     hidden behavior untouched.
     ========================================================================== */
  const HERO_STAT_MILESTONES = { productsReviewed: 10, trustedBrandsRequiresProducts: 25, categoriesCovered: 8 };

  function liveHeroMetrics() {
    const products = window.DETROPICK_PRODUCTS || [];
    return {
      productCount: products.length,
      brandCount: new Set(products.map((p) => p.brand).filter(Boolean)).size,
      categoryCount: new Set(products.map((p) => p.category).filter(Boolean)).size
    };
  }

  function renderHeroStats() {
    const settings = window.DETROPICK_SETTINGS;
    qsa("[data-hero-stats]").forEach((wrap) => {
      if (!settings || settings.statsHidden) {
        wrap.style.display = "none";
        return;
      }
      wrap.style.display = "";

      const { productCount, brandCount, categoryCount } = liveHeroMetrics();
      const stats = Array.isArray(settings.stats) ? settings.stats : [];

      const resolved = stats
        .map((s) => {
          if (!s || s.hidden) return null;
          const label = (s.label || "").toLowerCase();

          if (label.includes("product") && label.includes("review")) {
            return productCount >= HERO_STAT_MILESTONES.productsReviewed
              ? { value: String(productCount), label: s.label }
              : null;
          }
          if (label.includes("brand")) {
            return productCount >= HERO_STAT_MILESTONES.trustedBrandsRequiresProducts
              ? { value: String(brandCount), label: s.label }
              : null;
          }
          if (label.includes("categor")) {
            return categoryCount >= HERO_STAT_MILESTONES.categoriesCovered
              ? { value: String(categoryCount), label: s.label }
              : null;
          }
          // Custom, non-standard stat: leave the admin's manual text alone.
          return s.value || s.label ? { value: s.value || "", label: s.label || "" } : null;
        })
        .filter(Boolean);

      wrap.innerHTML = resolved
        .map((s) => `<div data-stat><strong>${escapeHtml(s.value)}</strong> <span>${escapeHtml(s.label)}</span></div>`)
        .join("");
    });
  }

  function initSettings() {
    const settings = window.DETROPICK_SETTINGS;
    if (!settings) return;

    // Social links: show + link when a URL exists, otherwise remove the
    // href and hide the icon completely.
    qsa("[data-social]").forEach((link) => {
      const url = settings.social && settings.social[link.dataset.social];
      if (url) {
        link.href = url;
        link.hidden = false;
        link.style.display = "";
      } else {
        link.removeAttribute("href");
        link.hidden = true;
        link.style.display = "none";
      }
    });

    // Business email: show + link the mailto when present, otherwise clear
    // the link and hide its containing element (the label text next to it,
    // e.g. "Business inquiries:", shouldn't survive on its own either).
    qsa("[data-business-email]").forEach((link) => {
      const email = settings.businessEmail;
      const wrap = link.closest(".info-card") || link.closest("p") || link;
      if (email) {
        link.href = `mailto:${email}`;
        link.textContent = email;
        wrap.style.display = "";
      } else {
        link.removeAttribute("href");
        link.textContent = "";
        wrap.style.display = "none";
      }
    });

    // Affiliate disclosure: remove the entire section when cleared — never
    // leave the default disclosure text visible.
    qsa("[data-disclosure-text]").forEach((el) => {
      if (settings.disclosureText) {
        el.innerHTML = `<strong>Affiliate disclosure:</strong> ${settings.disclosureText.replace(/^Affiliate disclosure:\s*/i, "")}`;
        el.style.display = "";
      } else {
        el.innerHTML = "";
        el.style.display = "none";
      }
    });

    qsa("[data-footer-text]").forEach((el) => {
      el.textContent = settings.footerText || "";
    });

    qsa("[data-site-name]").forEach((el) => {
      el.textContent = settings.siteName || "";
    });

    qsa("[data-hero-title]").forEach((el) => { el.textContent = settings.heroTitle || ""; });
    qsa("[data-hero-subtitle]").forEach((el) => { el.textContent = settings.heroSubtitle || ""; });

    renderHeroStats();

    qsa("[data-logo-context]").forEach((brandEl) => {
      const context = brandEl.dataset.logoContext;
      const logoUrl = context === "dark" ? settings.logoUrlDark : settings.logoUrl;
      const fallback = qs(".brand__fallback", brandEl);
      let img = qs(".brand__logo-img", brandEl);

      if (!logoUrl) {
        if (img) img.remove();
        if (fallback) fallback.style.display = "";
        return;
      }

      if (!img) {
        img = document.createElement("img");
        img.className = "brand__logo-img";
        img.alt = settings.siteName || "DetroPick";
        img.onerror = () => { img.remove(); if (fallback) fallback.style.display = ""; };
        brandEl.insertBefore(img, fallback);
      }
      img.src = logoUrl;
      if (fallback) fallback.style.display = "none";
    });
  }

  /* ==========================================================================
     ANALYTICS (lightweight, first-party, no third-party service)
     Fires two kinds of beacon at /api/track: one pageview per page load,
     and one event whenever a "View on Amazon" CTA is clicked (delegated,
     so it works for cards mounted after this runs). "visitorId" is a
     random ID kept in localStorage purely to avoid double-counting the
     same browser as a new visitor across visits — never used for
     anything else, never sent anywhere but this endpoint.

     TRAFFIC SOURCE ATTRIBUTION
     Each beacon also carries a "source" label — either a tagged campaign
     name from a `?src=` query param (e.g. ?src=tiktok-v12), or, when
     that's absent, a label worked out automatically from document.referrer
     (TikTok, Facebook, Instagram, YouTube, Google, X (Twitter), Other; or
     "Direct" when there's no referrer at all). It's resolved once, on the
     first pageview of the browser session, and cached in sessionStorage —
     that way a click on a product page a few navigations later still gets
     attributed to whatever brought the visitor in, instead of showing up
     as "Direct" just because the referrer on that later page is the site
     itself.
     ========================================================================== */
  function labelFromReferrer(referrer) {
    if (!referrer) return "Direct";
    let host;
    try {
      host = new URL(referrer).hostname.toLowerCase().replace(/^www\./, "");
    } catch (err) {
      return "Other";
    }
    if (!host || host === location.hostname) return "Direct"; // internal navigation, not an external entry point
    if (host.includes("tiktok.com")) return "TikTok";
    if (host.includes("facebook.com") || host.includes("fb.com")) return "Facebook";
    if (host.includes("instagram.com")) return "Instagram";
    if (host.includes("youtube.com") || host.includes("youtu.be")) return "YouTube";
    if (host.includes("google.")) return "Google";
    if (host.includes("x.com") || host.includes("twitter.com") || host === "t.co") return "X (Twitter)";
    return "Other";
  }

  function detectTrafficSource() {
    try {
      const params = new URLSearchParams(location.search);
      const srcParam = (params.get("src") || "").trim().slice(0, 100);
      if (srcParam) {
        try { sessionStorage.setItem("detropick-traffic-source", srcParam); } catch (err) {}
        return srcParam;
      }

      try {
        const stored = sessionStorage.getItem("detropick-traffic-source");
        if (stored) return stored;
      } catch (err) {}

      const label = labelFromReferrer(document.referrer);
      try { sessionStorage.setItem("detropick-traffic-source", label); } catch (err) {}
      return label;
    } catch (err) {
      return "Direct";
    }
  }

  function getVisitorId() {
    try {
      let id = localStorage.getItem("detropick-visitor-id");
      if (!id) {
        id = (window.crypto && window.crypto.randomUUID) ? window.crypto.randomUUID() : `v-${Date.now()}-${Math.random().toString(36).slice(2)}`;
        localStorage.setItem("detropick-visitor-id", id);
      }
      return id;
    } catch (err) {
      return null; // localStorage unavailable (private browsing, etc.) — pageview still counts, just not as a dedup'd visitor
    }
  }

  function sendBeacon(payload) {
    try {
      const body = JSON.stringify(payload);
      if (navigator.sendBeacon) {
        navigator.sendBeacon("/api/track", new Blob([body], { type: "application/json" }));
      } else {
        fetch("/api/track", { method: "POST", headers: { "Content-Type": "application/json" }, body, keepalive: true }).catch(() => {});
      }
    } catch (err) { /* analytics must never break the page */ }
  }

  let currentTrackedProductId = null;

  function initAnalytics() {
    document.addEventListener("click", (e) => {
      const el = e.target.closest("[data-cta-track]");
      if (!el) return;
      const [productId, placement] = (el.dataset.ctaTrack || "").split(":");
      if (!productId) return;
      sendBeacon({ type: "cta-click", productId, placement: placement || "card", visitorId: getVisitorId(), source: detectTrafficSource() });
    });
  }

  // Fired once per page load, after product resolution (initProductPage)
  // has had a chance to set currentTrackedProductId — that's what lets a
  // product detail page's pageview also count as a "view" for that
  // specific product in the Analytics tab, not just a site-wide pageview.
  function sendPageviewBeacon() {
    sendBeacon({ type: "pageview", page: location.pathname, productId: currentTrackedProductId, visitorId: getVisitorId(), source: detectTrafficSource() });
  }

  /* ==========================================================================
     THIRD-PARTY ANALYTICS (Vercel Web Analytics + Google Analytics)
     These are the "how people browse the site" picture — page views,
     sessions, referrers, devices — that complements the "which products
     get clicked" picture from initAnalytics()/api/track.js above. Both are
     controlled from Site Settings, so turning GA on/off or changing the
     measurement ID takes effect for visitors immediately, no redeploy.
     ========================================================================== */
  function injectVercelAnalytics() {
    if (document.querySelector("script[data-vercel-insights]")) return;
    const script = document.createElement("script");
    script.defer = true;
    script.src = "/_vercel/insights/script.js";
    script.dataset.vercelInsights = "true";
    document.head.appendChild(script);
  }

  function removeVercelAnalytics() {
    const script = document.querySelector("script[data-vercel-insights]");
    if (script) script.remove();
  }

  function injectGoogleAnalytics(measurementId) {
    if (!measurementId) return;
    if (document.querySelector(`script[data-ga-id="${measurementId}"]`)) return; // already loaded with this exact ID

    // A different ID was previously injected (rare — admin just changed it
    // mid-session) — clear it out first so both don't run at once.
    qsa("[data-ga-managed]").forEach((el) => el.remove());

    const loader = document.createElement("script");
    loader.async = true;
    loader.src = `https://www.googletagmanager.com/gtag/js?id=${encodeURIComponent(measurementId)}`;
    loader.dataset.gaManaged = "true";
    loader.dataset.gaId = measurementId;
    document.head.appendChild(loader);

    const inline = document.createElement("script");
    inline.dataset.gaManaged = "true";
    inline.textContent =
      `window.dataLayer=window.dataLayer||[];function gtag(){dataLayer.push(arguments);}` +
      `gtag('js', new Date());gtag('config', ${JSON.stringify(measurementId)});`;
    document.head.appendChild(inline);
  }

  function removeGoogleAnalytics() {
    qsa("[data-ga-managed]").forEach((el) => el.remove());
  }

  function initThirdPartyAnalytics() {
    const settings = window.DETROPICK_SETTINGS || {};
    if (settings.vercelAnalyticsEnabled === false) removeVercelAnalytics();
    else injectVercelAnalytics();

    if (settings.googleAnalyticsId) injectGoogleAnalytics(settings.googleAnalyticsId.trim());
    else removeGoogleAnalytics();
  }

  /* ==========================================================================
     FOOTER YEAR
     ========================================================================== */
  function initFooterYear() {
    qsa("[data-current-year]").forEach((el) => (el.textContent = new Date().getFullYear()));
  }

  /* ==========================================================================
     LIVE DATA — fetch-first loading architecture
     Nothing that depends on product data (homepage rails, category grid,
     search results, the product details page) renders until its own data
     is ready. Callers show a loading state (skeleton cards / branded
     spinner) first, then render once real data resolves. That guarantees
     visitors only ever see:
       Loading State -> Live Data
     and never a flash of the old baked-in fallback/demo catalogue before
     the real one arrives. If the backend isn't reachable — e.g. Vercel KV
     hasn't been set up yet, or the request fails — this fails silently per
     endpoint and the baked-in catalogue (products.js / settings.js) is used
     instead, exactly as if it were the live data.

     Products, categories, and settings are fetched in PARALLEL (not
     chained) — each is independent data, so there's no reason to pay three
     stacked round trips. Each fetch's promise is cached so multiple callers
     (init + rerender hooks) share the same in-flight request and only one
     network round trip per endpoint ever happens per page load.

     Callers await only what they actually need instead of one combined
     promise: the Product Details page only needs `products` (a product's
     category name and everything else it shows comes from the product
     record itself), so it renders as soon as that one resolves rather than
     waiting on categories/settings too.
     ========================================================================== */
  const WARM_CACHE_KEY = "dp_products_cache_v1";
  const WARM_CACHE_TTL_MS = 30000;

  // Short-lived handoff cache: when the catalogue is loaded on one page
  // (e.g. the homepage), it's stashed here so that navigating into
  // product.html — a full page load, not a SPA route change — can render
  // instantly from this instead of waiting on a fresh network round trip.
  // Deliberately short-lived (sessionStorage + TTL) so it never serves data
  // that's meaningfully stale; a background fetch always still runs to
  // reconcile with the live source.
  function readWarmCatalogueCache() {
    try {
      const raw = sessionStorage.getItem(WARM_CACHE_KEY);
      if (!raw) return null;
      const { data, ts } = JSON.parse(raw);
      if (!Array.isArray(data) || !data.length) return null;
      if (Date.now() - ts > WARM_CACHE_TTL_MS) return null;
      return data;
    } catch (err) { return null; }
  }
  function writeWarmCatalogueCache(data) {
    try {
      sessionStorage.setItem(WARM_CACHE_KEY, JSON.stringify({ data, ts: Date.now() }));
    } catch (err) { /* storage unavailable/full — not critical */ }
  }

  let productsRequest = null;
  function fetchProducts() {
    if (productsRequest) return productsRequest;
    productsRequest = (async () => {
      let productsLive = false;
      const warm = readWarmCatalogueCache();
      if (warm) {
        // Render immediately from the handoff cache; the fetch below still
        // runs so the page reconciles with live data moments later.
        window.DETROPICK_PRODUCTS = warm;
        productsLive = true;
      }
      try {
        const res = await fetch("/api/products", { cache: "no-store" });
        if (res.ok) {
          const data = await res.json();
          if (Array.isArray(data) && data.length) {
            window.DETROPICK_PRODUCTS = data;
            productsLive = true;
            writeWarmCatalogueCache(data);
            // If a caller already rendered from the warm cache before this
            // network fetch finished (see fetchProductsFast below), re-run
            // the product-page render once live data lands so the page
            // reconciles instead of staying on a potentially-stale catalogue.
            if (warm && typeof window.__detroPickRerenderProduct === "function") {
              window.__detroPickRerenderProduct();
            }
          }
        }
      } catch (err) { /* backend not reachable — keep baked-in/warm catalogue */ }
      return productsLive;
    })();
    return productsRequest;
  }

  // Resolves IMMEDIATELY with warm-cache data when available, instead of
  // waiting on the network round trip — this is what lets the Product
  // Details page render instantly for a visitor who just came from Home/
  // Categories (where the catalogue was already loaded and stashed). The
  // live fetch still runs in the background via fetchProducts() so the
  // page reconciles moments later if anything changed. Falls back to the
  // normal (network-gated) fetchProducts() when there's no warm cache.
  function fetchProductsFast() {
    const warm = readWarmCatalogueCache();
    if (warm) {
      window.DETROPICK_PRODUCTS = warm;
      fetchProducts(); // join/kick off the background reconciliation fetch
      return Promise.resolve(true);
    }
    return fetchProducts();
  }

  let categoriesRequest = null;
  function fetchCategories() {
    if (categoriesRequest) return categoriesRequest;
    categoriesRequest = (async () => {
      try {
        const res = await fetch("/api/categories", { cache: "no-store" });
        if (res.ok) {
          const data = await res.json();
          if (Array.isArray(data) && data.length) {
            window.DETROPICK_CATEGORIES = data;
            return true;
          }
        }
      } catch (err) { /* backend not reachable — keep baked-in categories */ }
      return false;
    })();
    return categoriesRequest;
  }

  let settingsRequest = null;
  function fetchSettings() {
    if (settingsRequest) return settingsRequest;
    settingsRequest = (async () => {
      try {
        const res = await fetch("/api/settings", { cache: "no-store" });
        if (res.ok) {
          const data = await res.json();
          if (data && typeof data === "object") {
            window.DETROPICK_SETTINGS = {
              ...window.DETROPICK_SETTINGS,
              ...data,
              social: { ...window.DETROPICK_SETTINGS.social, ...(data.social || {}) }
            };
            return true;
          }
        }
      } catch (err) { /* backend not reachable — keep baked-in settings */ }
      return false;
    })();
    return settingsRequest;
  }

  // Kept for any caller that genuinely needs all three (e.g. a full
  // rerender hook) — still runs the three fetches in parallel under the hood.
  function loadLiveCatalogue() {
    return Promise.all([fetchProducts(), fetchCategories(), fetchSettings()]).then(
      ([productsLive, categoriesLive, settingsLive]) => ({ productsLive, categoriesLive, settingsLive })
    );
  }

  /* ==========================================================================
     PRODUCT LINK PREFETCHING
     When a visitor shows intent to open a product (hover, pointerdown,
     touchstart), warm the destination ahead of the click:
       1. <link rel="prefetch"> the product.html document itself, so the
          browser has it fetched (and parsed sooner) by the time navigation
          starts.
       2. Make sure the catalogue is in the handoff cache (see above) so
          product.html's own fetchProducts() can render instantly instead
          of waiting on a fresh network round trip.
     Safe to call repeatedly — every step is idempotent/deduped.
     ========================================================================== */
  const prefetchedHrefs = new Set();
  function primeProductPrefetch(anchor) {
    if (!anchor || !anchor.href) return;
    // Make sure the catalogue is loaded so it's ready to hand off.
    fetchProducts();
    if (prefetchedHrefs.has(anchor.href)) return;
    prefetchedHrefs.add(anchor.href);
    const link = document.createElement("link");
    link.rel = "prefetch";
    link.href = anchor.href;
    document.head.appendChild(link);
  }
  function initProductPrefetching() {
    const isProductLink = (el) => el && el.tagName === "A" && el.getAttribute("href") && el.getAttribute("href").startsWith("product.html");
    const handler = (e) => {
      const el = e.target.closest("a");
      if (isProductLink(el)) primeProductPrefetch(el);
    };
    document.addEventListener("pointerenter", handler, { capture: true, passive: true });
    document.addEventListener("pointerdown", handler, { capture: true, passive: true });
    document.addEventListener("touchstart", handler, { capture: true, passive: true });
  }

  // Drops a skeleton card grid into every product grid present on the
  // current page, immediately, before any network request has resolved.
  function showGridSkeletons() {
    if (!window.DetroPickLoaders) return;
    const grids = { "#featured-grid": 4, "#trending-grid": 4, "#bestsellers-grid": 8, "#recent-grid": 4, "#categories-grid": 8 };
    Object.keys(grids).forEach((sel) => {
      const el = qs(sel);
      if (el) el.innerHTML = window.DetroPickLoaders.skeletonGridMarkup(grids[sel]);
    });
  }

  /* ==========================================================================
     BOOT
     ========================================================================== */
  document.addEventListener("DOMContentLoaded", () => {
    initThirdPartyAnalytics();
    initTheme();
    initNav();
    initScrollTop();
    initSmoothScroll();
    initFooterYear();
    // Site chrome (nav/footer copy, social links, disclosure) is safe to
    // render immediately from baked-in defaults — it's identical to the
    // live copy in the overwhelming majority of cases and isn't the
    // fallback/demo *product* data this loading architecture guards
    // against. It's refreshed below if the live settings differ.
    initSettings();
    initContactForm();
    initNewsletterForms();
    initHeaderSearch();
    initHeroSearch();
    initAnalytics();
    qsa("[data-theme-toggle]").forEach((btn) => btn.addEventListener("click", toggleTheme));

    // Loading state first — product card skeletons on the homepage/
    // categories/search grid, a branded spinner overlay on the product
    // page (already painted in the page's HTML, see product.html).
    showGridSkeletons();
    initProductPrefetching();

    // Kick off all three endpoints in parallel immediately, then let each
    // page section render as soon as the data IT needs is ready — instead
    // of every page waiting on a single combined promise for data some
    // pages don't even use.
    const productsReady = fetchProductsFast();
    const categoriesReady = fetchCategories();
    const settingsReady = fetchSettings();

    // Product Details page: the product record itself has everything it
    // needs (category name, specs, FAQs, etc.) — render the moment the
    // catalogue is ready rather than also waiting on categories/settings.
    productsReady.then(() => {
      initProductPage();
      sendPageviewBeacon();
    });

    // Home + Categories pages: category tabs/filters/preview need the live
    // category list too.
    Promise.all([productsReady, categoriesReady]).then(() => {
      initHomeSections();
      initCategoriesPage();
      setTimeout(initRevealOnScroll, 50);
    });

    Promise.all([productsReady, settingsReady]).then(([productsLive, settingsLive]) => {
      if (settingsLive) {
        initSettings();
        initThirdPartyAnalytics();
      } else if (productsLive) {
        // Settings didn't change, but the live product count did — the hero
        // stats' milestone gating and live counts need to reflect it.
        renderHeroStats();
      }
    });
  });
})();
