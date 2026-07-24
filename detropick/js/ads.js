/* ==========================================================================
   DetroPick — Advertisement Manager (public renderer)

   Every ad slot on the site is an empty container that already exists in
   the page markup, e.g.:

     <div class="ad-slot" data-ad-slot="hero"></div>

   This file is the only thing that ever puts content into one. It:
     1. Fetches the live advertisement config from /api/ads.
     2. For each slot found on the current page, works out which enabled,
        in-schedule ads target that position (the position's own master
        switch has to be on too).
     3. Renders each ad type using the safest technique for that type.
     4. If a position has no active ad, the slot is left empty and hidden
        (zero height, no placeholder box) — never a blank reserved space.

   Nothing here is admin-authoring UI — that's js/admin.js. This file only
   ever *reads* /api/ads; it never writes to it.
   ========================================================================== */
(function () {
  "use strict";

  const qsa = (sel, ctx) => Array.from((ctx || document).querySelectorAll(sel));

  let adConfig = { ads: [], positions: {} };

  /* ==========================================================================
     DATE / SCHEDULE / ELIGIBILITY
     ========================================================================== */
  function isWithinSchedule(ad) {
    const now = new Date();
    if (ad.startDate) {
      const start = new Date(ad.startDate + "T00:00:00");
      if (!Number.isNaN(start.getTime()) && now < start) return false;
    }
    if (ad.endDate) {
      const end = new Date(ad.endDate + "T23:59:59");
      if (!Number.isNaN(end.getTime()) && now > end) return false;
    }
    return true;
  }

  function adsForPosition(position) {
    if (!adConfig.positions || adConfig.positions[position] === false) return [];
    return (adConfig.ads || [])
      .filter((ad) => ad && ad.position === position && ad.enabled !== false)
      .filter(isWithinSchedule)
      .sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
  }

  /* ==========================================================================
     SAFE HTML ESCAPING (for admin-authored text fields dropped into markup —
     title/description/button text/alt text are all plain text, never HTML)
     ========================================================================== */
  function escapeHtml(str) {
    return String(str || "").replace(/[&<>"']/g, (ch) => ({
      "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
    }[ch]));
  }

  function safeUrl(url) {
    const value = String(url || "").trim();
    // Block script-executing pseudo-protocols in admin-entered URLs
    // (defense in depth — the admin is trusted, but a compromised/careless
    // paste shouldn't be able to turn a link click into script execution).
    if (/^\s*(javascript|data|vbscript):/i.test(value)) return "#";
    return value;
  }

  function linkAttrs(ad) {
    return ad.openInNewTab === false ? "" : `target="_blank" rel="noopener noreferrer sponsored"`;
  }

  function sponsoredLabelMarkup(ad) {
    if (!ad.sponsoredLabel) return "";
    const label = typeof ad.sponsoredLabel === "string" && ad.sponsoredLabel.trim()
      ? ad.sponsoredLabel.trim()
      : "Sponsored";
    return `<span class="ad-slot__label">${escapeHtml(label)}</span>`;
  }

  /* ==========================================================================
     TYPE RENDERERS
     Each returns a DOM node (or null on failure — failures are swallowed so
     one broken ad never takes the rest of the page down with it).
     ========================================================================== */

  // Type 1 — Custom HTML: admin-pasted markup (banners, sponsored widgets).
  // Rendered directly via innerHTML. Browsers never execute <script> tags
  // inserted this way, so this type is inert for code — exactly what you
  // want for a plain HTML banner. Anything that needs to *run* code belongs
  // in the JavaScript or Custom Embed types below, which sandbox it.
  function renderHtmlAd(ad) {
    const wrap = document.createElement("div");
    wrap.className = "ad-slot__inner ad-slot__inner--html";
    wrap.innerHTML = sponsoredLabelMarkup(ad) + String(ad.html || "");
    return wrap;
  }

  // Type 2 — JavaScript ad code (AdSense, Media.net, Amazon Native Ads,
  // any network). Executable code from a third party is exactly the case a
  // single mis-behaving or malicious snippet could otherwise break the
  // whole page, so it's isolated inside a sandboxed <iframe> — its scripts
  // run in a separate document with its own window/DOM, and a crash or
  // infinite loop in there can't touch the host page. `allow-popups` lets
  // ad-network click-throughs still open a tab.
  function renderJavascriptAd(ad) {
    return renderSandboxedFrame(ad, ad.script);
  }

  // Type 5 — Custom Embed (iframe/script/widget code from anywhere). Same
  // sandboxing as JavaScript ads, since embed code is just as capable of
  // containing arbitrary script.
  function renderEmbedAd(ad) {
    return renderSandboxedFrame(ad, ad.embedCode);
  }

  function renderSandboxedFrame(ad, code) {
    if (!code || !String(code).trim()) return null;
    const wrap = document.createElement("div");
    wrap.className = "ad-slot__inner ad-slot__inner--frame";
    const label = sponsoredLabelMarkup(ad);
    if (label) wrap.insertAdjacentHTML("afterbegin", label);

    const iframe = document.createElement("iframe");
    iframe.className = "ad-slot__frame";
    iframe.setAttribute("scrolling", "no");
    iframe.setAttribute("loading", "lazy");
    iframe.setAttribute("title", ad.name || "Advertisement");
    // No allow-same-origin: the ad's document can never read/touch this
    // page's DOM, cookies, or storage — only render itself and navigate on
    // a genuine click.
    iframe.setAttribute("sandbox", "allow-scripts allow-popups allow-popups-to-escape-sandbox");
    iframe.srcdoc = `<!DOCTYPE html><html><head><base target="_blank"><meta charset="utf-8">
      <style>html,body{margin:0;padding:0;overflow:hidden;font-family:system-ui,sans-serif;}</style>
      </head><body>${code}
      <script>
        function reportSize(){try{parent.postMessage({__detropickAdHeight:document.documentElement.scrollHeight},"*");}catch(e){}}
        window.addEventListener("load",reportSize);
        new MutationObserver(reportSize).observe(document.documentElement,{childList:true,subtree:true,attributes:true});
        setTimeout(reportSize,300);
      <\/script></body></html>`;
    wrap.appendChild(iframe);
    return wrap;
  }

  // Type 3 — Image ad: upload + destination URL + alt text. Automatically
  // clickable.
  function renderImageAd(ad) {
    const img = ad.image || {};
    if (!img.src) return null;
    const wrap = document.createElement("div");
    wrap.className = "ad-slot__inner ad-slot__inner--image";
    wrap.innerHTML = `
      ${sponsoredLabelMarkup(ad)}
      <a class="ad-image-link" href="${escapeHtml(safeUrl(img.url))}" ${linkAttrs(ad)} aria-label="${escapeHtml(ad.name || "Advertisement")}">
        <img src="${escapeHtml(img.src)}" alt="${escapeHtml(img.alt || ad.name || "Advertisement")}" loading="lazy" />
      </a>`;
    return wrap;
  }

  // Type 4 — Direct URL ad: no code at all, just title/URL/description/
  // button text/logo — auto-generated into a clean card.
  function renderUrlAd(ad) {
    const data = ad.urlAd || {};
    if (!data.url) return null;
    const wrap = document.createElement("div");
    wrap.className = "ad-slot__inner ad-slot__inner--card";
    wrap.innerHTML = `
      <a class="ad-card" href="${escapeHtml(safeUrl(data.url))}" ${linkAttrs(ad)}>
        ${sponsoredLabelMarkup(ad)}
        ${data.logo ? `<img class="ad-card__logo" src="${escapeHtml(data.logo)}" alt="" loading="lazy" />` : ""}
        <div class="ad-card__body">
          <h3 class="ad-card__title">${escapeHtml(data.title || ad.name)}</h3>
          ${data.description ? `<p class="ad-card__desc">${escapeHtml(data.description)}</p>` : ""}
        </div>
        <span class="ad-card__btn">${escapeHtml(data.buttonText || "Learn more")} <i class="fa-solid fa-arrow-right" aria-hidden="true"></i></span>
      </a>`;
    return wrap;
  }

  const RENDERERS = {
    html: renderHtmlAd,
    javascript: renderJavascriptAd,
    image: renderImageAd,
    url: renderUrlAd,
    embed: renderEmbedAd
  };

  function renderAdIntoSlot(slot, ad) {
    try {
      const renderer = RENDERERS[ad.type];
      if (!renderer) return false;
      const node = renderer(ad);
      if (!node) return false;
      slot.appendChild(node);
      return true;
    } catch (err) {
      // A single malformed/invalid ad must never break the page — skip it
      // silently on the public site (the admin dashboard is where invalid
      // ad code gets surfaced, at save time).
      console.warn("DetroPick: skipped an advertisement that failed to render.", err);
      return false;
    }
  }

  /* ==========================================================================
     SLOT FILLING
     ========================================================================== */
  function fillSlot(slot) {
    const position = slot.dataset.adSlot;
    if (!position) return;
    slot.innerHTML = "";
    const candidates = adsForPosition(position);
    let rendered = 0;
    candidates.forEach((ad) => {
      if (renderAdIntoSlot(slot, ad)) rendered++;
    });
    // No active/renderable ad for this position: leave the slot with no
    // content and no reserved space — never an empty placeholder box.
    slot.classList.toggle("ad-slot--empty", rendered === 0);
    slot.classList.toggle("ad-slot--filled", rendered > 0);
  }

  function renderAllSlots() {
    qsa("[data-ad-slot]").forEach(fillSlot);
  }

  // Sandboxed ad iframes report their own content height via postMessage
  // (they can't be measured directly across the sandbox boundary) so the
  // frame can size to its content instead of using a fixed guess.
  window.addEventListener("message", (event) => {
    const data = event && event.data;
    if (!data || typeof data.__detropickAdHeight !== "number") return;
    qsa(".ad-slot__frame").forEach((frame) => {
      if (frame.contentWindow === event.source) {
        frame.style.height = Math.max(50, Math.min(data.__detropickAdHeight, 2000)) + "px";
      }
    });
  });

  /* ==========================================================================
     LOAD + BOOT
     Only fetches/loads ad config — never blocks page render. If /api/ads is
     unreachable (backend not set up yet) every slot just stays empty, same
     as if no ads were ever configured.
     ========================================================================== */
  async function loadAdConfig() {
    try {
      const res = await fetch("/api/ads", { cache: "no-store" });
      if (res.ok) {
        const data = await res.json();
        if (data && typeof data === "object" && Array.isArray(data.ads)) {
          adConfig = data;
        }
      }
    } catch (err) { /* backend not reachable — slots stay empty */ }
    renderAllSlots();
  }

  document.addEventListener("DOMContentLoaded", () => {
    // Slots that exist at first paint are hidden-by-default via CSS
    // (.ad-slot has no height until .ad-slot--filled is added), so there's
    // no flash of an empty box while the config loads.
    loadAdConfig();
  });

  // Exposed so js/admin.js (when the admin previews the live site in a new
  // tab, not the dashboard itself) never needs to know about this file, and
  // so a future page that injects slots after DOMContentLoaded can trigger
  // a re-render on demand.
  window.__detroPickRenderAds = renderAllSlots;
})();
