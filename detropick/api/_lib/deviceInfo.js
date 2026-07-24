// api/_lib/deviceInfo.js
//
// Server-only, dependency-free helpers that turn a raw request into the
// human-readable auth-audit fields the Activity Log wants: location,
// browser/OS/device type, a masked IP for display, and a stable "device
// fingerprint" used for known/new-device detection.
//
// Deliberately no npm dependency (e.g. ua-parser-js / geoip-lite) — this
// stays a few small regexes so it's trivially compatible with Vercel's
// Node serverless runtime and adds ~0 cold-start cost, per the "keep it
// lightweight" requirement. It doesn't need to be exhaustive, just good
// enough for an audit trail a human admin is going to read.

const crypto = require("crypto");

// ------------------------------------------------------------------
// Geolocation — Vercel populates these request headers at the edge for
// every request that reaches a Function, no extra config or API call
// needed. If they're ever absent (local dev, some proxies, a provider
// hiccup) we fall back to "Unknown" rather than guessing or blocking
// the login.
// ------------------------------------------------------------------
function getGeo(req) {
  const headers = (req && req.headers) || {};
  const decode = (val) => {
    if (!val) return null;
    try {
      return decodeURIComponent(val);
    } catch (err) {
      return val;
    }
  };
  const country = headers["x-vercel-ip-country"] || null;
  const region = headers["x-vercel-ip-country-region"] || null;
  const city = decode(headers["x-vercel-ip-city"]);

  return {
    country: country || "Unknown",
    region: region || "Unknown",
    city: city || "Unknown"
  };
}

// ------------------------------------------------------------------
// User-Agent parsing — order matters, since several browsers borrow
// pieces of each other's UA string (Edge/Opera/Samsung Internet are all
// Chromium and include "Chrome/" too, so they must be checked first).
// ------------------------------------------------------------------
function parseBrowser(ua) {
  if (!ua) return "Unknown Browser";
  if (/EdgA?\//i.test(ua)) return "Edge";
  if (/OPR\/|Opera/i.test(ua)) return "Opera";
  if (/SamsungBrowser/i.test(ua)) return "Samsung Internet";
  if (/FxiOS/i.test(ua)) return "Firefox (iOS)";
  if (/CriOS/i.test(ua)) return "Chrome (iOS)";
  if (/Firefox\//i.test(ua)) return "Firefox";
  if (/Chrome\//i.test(ua) && !/Chromium/i.test(ua)) return "Chrome";
  if (/Chromium\//i.test(ua)) return "Chromium";
  if (/Version\/.*Safari\//i.test(ua) || (/Safari\//i.test(ua) && /Mac OS X|iPhone|iPad/i.test(ua))) return "Safari";
  if (/MSIE |Trident\//i.test(ua)) return "Internet Explorer";
  return "Unknown Browser";
}

function parseOS(ua) {
  if (!ua) return "Unknown OS";
  // Windows versions after Windows 10 (build 10.0.22000+) still identify
  // as "Windows NT 10.0" in the User-Agent string itself — the actual
  // 10 vs 11 distinction only shows up in Client Hints (Sec-CH-UA-*
  // headers), which most browsers don't send by default. Rather than
  // guess, we report the honest, verifiable label.
  if (/Windows NT 10\.0/i.test(ua)) return "Windows 10/11";
  if (/Windows NT 6\.3/i.test(ua)) return "Windows 8.1";
  if (/Windows NT 6\.2/i.test(ua)) return "Windows 8";
  if (/Windows NT 6\.1/i.test(ua)) return "Windows 7";
  if (/Windows NT/i.test(ua)) return "Windows";
  if (/CrOS/i.test(ua)) return "Chrome OS";
  if (/Android/i.test(ua)) {
    const m = ua.match(/Android\s([\d.]+)/i);
    return m ? `Android ${m[1]}` : "Android";
  }
  if (/iPad/i.test(ua)) return "iPadOS";
  if (/iPhone|iPod/i.test(ua)) return "iOS";
  if (/Mac OS X/i.test(ua)) {
    const m = ua.match(/Mac OS X\s([\d_]+)/i);
    return m ? `macOS ${m[1].replace(/_/g, ".")}` : "macOS";
  }
  if (/Linux/i.test(ua)) return "Linux";
  return "Unknown OS";
}

function parseDeviceType(ua) {
  if (!ua) return "Desktop";
  if (/iPad/i.test(ua) || (/Android/i.test(ua) && !/Mobile/i.test(ua))) return "Tablet";
  if (/Mobi|iPhone|iPod|Android.*Mobile|Windows Phone|BlackBerry/i.test(ua)) return "Mobile";
  return "Desktop";
}

function parseUserAgent(ua) {
  return {
    browser: parseBrowser(ua || ""),
    os: parseOS(ua || ""),
    deviceType: parseDeviceType(ua || "")
  };
}

// ------------------------------------------------------------------
// IP display masking. The full IP is always what's stored in KV and
// what exports include — this is only for the on-screen table, so a
// glance at the dashboard doesn't expose a complete IP to anyone who
// looks at an admin's screen.
// ------------------------------------------------------------------
function maskIp(ip) {
  if (!ip || ip === "unknown") return "Unknown";
  if (ip.indexOf(":") !== -1) {
    // IPv6 — keep the first two groups, mask the rest.
    const parts = ip.split(":");
    if (parts.length <= 2) return ip;
    return `${parts[0]}:${parts[1]}:xxxx:xxxx`;
  }
  const parts = ip.split(".");
  if (parts.length !== 4) return ip;
  return `${parts[0]}.${parts[1]}.xxx.xxx`;
}

// A stable, non-reversible fingerprint for "is this the same browser on
// the same network we've seen succeed before?" — hashed rather than
// stored as raw IP+UA so the known-device KV keys don't themselves read
// as a plaintext IP log.
function deviceFingerprint(ip, ua) {
  return crypto.createHash("sha256").update(`${ip || "unknown"}::${ua || "unknown"}`).digest("hex");
}

module.exports = { getGeo, parseUserAgent, maskIp, deviceFingerprint };
