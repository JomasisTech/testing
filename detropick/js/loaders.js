/* ==========================================================================
   DetroPick — Loading Components
   Reusable, dependency-free markup generators for the loading UI used
   across the entire site: the brand spinner (product page overlay + admin
   dashboard) and the product card skeleton (homepage / categories /
   search). Loaded before app.js / admin.js on every page so both can call
   the same functions instead of duplicating loading markup.
   ========================================================================== */
(function () {
  "use strict";

  /**
   * A small circular brand spinner.
   * size: "sm" | "md" | "lg"
   */
  function spinnerMarkup(opts) {
    opts = opts || {};
    var size = opts.size || "md";
    var label = opts.label || "Loading";
    var sizeClass = size === "lg" ? " dp-spinner--lg" : size === "sm" ? " dp-spinner--sm" : "";
    return (
      '<span class="dp-spinner' + sizeClass + '" role="status" aria-live="polite" aria-label="' + label + '"></span>'
    );
  }

  /** A single product-card-shaped skeleton, matching the real card markup/size exactly. */
  function skeletonCardMarkup() {
    return (
      '<div class="product-card product-card--skeleton is-visible" aria-hidden="true">' +
        '<div class="skeleton skeleton-media"></div>' +
        '<div class="product-card__body">' +
          '<div class="skeleton skeleton-line skeleton-line--category"></div>' +
          '<div class="skeleton skeleton-line skeleton-line--brand"></div>' +
          '<div class="skeleton skeleton-line skeleton-line--name"></div>' +
          '<div class="skeleton skeleton-line skeleton-line--rating"></div>' +
          '<div class="skeleton skeleton-line skeleton-line--review"></div>' +
          '<div class="skeleton skeleton-line skeleton-line--review2"></div>' +
          '<div class="skeleton-actions">' +
            '<div class="skeleton skeleton-btn"></div>' +
            '<div class="skeleton skeleton-btn"></div>' +
          '</div>' +
        '</div>' +
      '</div>'
    );
  }

  /** `count` skeleton cards, ready to drop straight into any .product-grid. */
  function skeletonGridMarkup(count) {
    var n = count || 4;
    var out = "";
    for (var i = 0; i < n; i++) out += skeletonCardMarkup();
    return out;
  }

  window.DetroPickLoaders = {
    spinnerMarkup: spinnerMarkup,
    skeletonCardMarkup: skeletonCardMarkup,
    skeletonGridMarkup: skeletonGridMarkup
  };
})();
