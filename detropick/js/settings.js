/* ==========================================================================
   DetroPick — Settings
   Default/fallback values only. The admin dashboard edits the live copy in
   Vercel KV via /api/settings (server-verified session required); this
   baked-in object is what renders before that fetch resolves, and what
   seeds KV the first time the dashboard is used.
   ========================================================================== */

const DETROPICK_SETTINGS = {
  siteName: "DetroPick",
  businessEmail: "hello@detropick.com",
  logoUrl: "images/logo-full.png",
  logoUrlDark: "images/logo-full-white.png",
  heroTitle: "Find the product you just watched, in seconds.",
  heroSubtitle: "DetroPick turns short-form video into honest, research-based skincare reviews — so you can go from \"what was that?\" to \"add to cart\" without the guesswork.",
  footerText: "Independent skincare reviews for the videos you actually watch. We test, compare, and tell you the truth — good or bad.",
  statsHidden: false,
  stats: [
    { value: "25+", label: "products reviewed", hidden: false },
    { value: "12", label: "trusted brands", hidden: false },
    { value: "8", label: "categories covered", hidden: false }
  ],
  social: {
    instagram: "https://instagram.com/detropick",
    tiktok: "https://tiktok.com/@detropick",
    youtube: "https://youtube.com/@detropick",
    facebook: "https://facebook.com/detropick",
    x: "https://x.com/detropick"
  },
  disclosureText:
    "Affiliate disclosure: DetroPick is a participant in the Amazon Associates program. Some links on this site are affiliate links, meaning we may earn a small commission on qualifying purchases at no extra cost to you. This never influences which products we choose to review or how we rate them — our opinions remain independent.",
  vercelAnalyticsEnabled: true,
  googleAnalyticsId: ""
};

if (typeof window !== "undefined") {
  window.DETROPICK_SETTINGS = DETROPICK_SETTINGS;
  window.DETROPICK_SETTINGS_DEFAULT = DETROPICK_SETTINGS;
}
