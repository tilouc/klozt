// Shared URL, host, and image-input safety primitives for Klozt.
// Zero browser/Node-only dependencies so the same rules run in the MV3 service
// worker, React side panel, content script, and unit tests.

const MAX_DEFAULT_DATA_URL_CHARS = 12 * 1024 * 1024; // 12 MiB base64 payload ceiling
const RASTER_DATA_URL_RE = /^data:image\/(?:jpeg|jpg|png|webp|gif|avif|bmp);base64,[A-Za-z0-9+/=\s]+$/i;

const BLOCKED_EXACT_HOSTS = new Set([
  "localhost",
  "localhost.localdomain",
  "ip6-localhost",
  "ip6-loopback",
  "0.0.0.0",
  "::",
  "::1",
  "metadata",
  "metadata.google.internal",
  "metadata.goog",
  "instance-data",
  "instance-data.ec2.internal",
]);

const BLOCKED_HOST_SUFFIXES = [
  ".localhost",
  ".local",
  ".localdomain",
  ".internal",
  ".home.arpa",
  ".lan",
  ".corp",
];

// Paths that frequently carry GET-triggered state mutations or account actions.
// Blocked when auto-fetching a candidate size-guide link on the same origin.
const UNSAFE_SIZE_GUIDE_PATH_RE =
  /(?:^|\/)(?:log[-_]?out|sign[-_]?out|disconnect|revoke|delete|remove|destroy|cancel|close[-_]?account|deactivate|checkout|cart\/(?:add|remove|clear|update)|add[-_]?to[-_]?cart|pay|payment|order|orders\/cancel|unsubscribe|reset[-_]?password|oauth|auth\/callback|sso)(?:\/|$|\.)/i;

function normalizeHostname(rawHost) {
  let host = String(rawHost || "").trim().toLowerCase();
  if (host.startsWith("[") && host.endsWith("]")) {
    host = host.slice(1, -1);
  }
  // Strip trailing DNS root dot(s) so "localhost." cannot bypass checks.
  host = host.replace(/\.+$/, "");
  // Strip IPv6 zone identifier (%eth0) if present.
  const zoneIdx = host.indexOf("%");
  if (zoneIdx !== -1) host = host.slice(0, zoneIdx);
  return host;
}

function parseIpv4Octets(host) {
  if (!/^\d{1,3}(?:\.\d{1,3}){3}$/.test(host)) return null;
  const parts = host.split(".").map((n) => Number(n));
  if (parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return null;
  return parts;
}

function isPrivateIpv4Octets([a, b]) {
  if (a === 0) return true; // 0.0.0.0/8 ("this network")
  if (a === 10) return true; // 10.0.0.0/8 RFC1918
  if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 CGNAT
  if (a === 127) return true; // 127.0.0.0/8 loopback
  if (a === 169 && b === 254) return true; // 169.254.0.0/16 link-local & cloud IMDS
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12 RFC1918
  if (a === 192 && b === 0) return true; // 192.0.0.0/24 IETF protocol assignments
  if (a === 192 && b === 168) return true; // 192.168.0.0/16 RFC1918
  if (a === 198 && (b === 18 || b === 19)) return true; // 198.18.0.0/15 benchmark
  if (a >= 224) return true; // Multicast & reserved (224.0.0.0/4, 240.0.0.0/4)
  return false;
}

function isPrivateIpv6(host) {
  if (!host.includes(":")) return false;
  if (host === "::" || host === "::1" || /^0*:0*:0*:0*:0*:0*:0*:[01]$/.test(host)) {
    return true;
  }
  // IPv4-mapped IPv6 in dotted form (::ffff:127.0.0.1) or hex form (::ffff:7f00:1)
  const v4MappedDotted = host.match(/^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/);
  if (v4MappedDotted) {
    const octets = parseIpv4Octets(v4MappedDotted[1]);
    return !octets || isPrivateIpv4Octets(octets);
  }
  const v4MappedHex = host.match(/^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/);
  if (v4MappedHex) {
    const hi = parseInt(v4MappedHex[1], 16);
    const lo = parseInt(v4MappedHex[2], 16);
    const octets = [(hi >> 8) & 0xff, hi & 0xff, (lo >> 8) & 0xff, lo & 0xff];
    return isPrivateIpv4Octets(octets);
  }
  // Unique local addresses (fc00::/7 -> fc.. / fd..)
  if (/^f[cd][0-9a-f]{2}:/.test(host)) return true;
  // Link-local unicast (fe80::/10 -> fe80..febf)
  if (/^fe[89ab][0-9a-f]:/.test(host)) return true;
  // Site-local deprecated (fec0::/10)
  if (/^fe[cdef][0-9a-f]:/.test(host)) return true;
  // Multicast (ff00::/8)
  if (/^ff[0-9a-f]{2}:/.test(host)) return true;
  // Loopback / unspecified variants with leading zeroes
  if (/^(?:0+:)+0*1?$/.test(host)) return true;
  return false;
}

/**
 * Returns true if the hostname points to loopback, RFC1918 LAN, link-local /
 * cloud metadata, CGNAT, multicast, numeric-obfuscated IP, or internal TLD.
 */
export function isPrivateOrBlockedHost(rawHost) {
  const host = normalizeHostname(rawHost);
  if (!host) return true;
  if (BLOCKED_EXACT_HOSTS.has(host)) return true;
  if (BLOCKED_HOST_SUFFIXES.some((suffix) => host.endsWith(suffix))) return true;

  // Reject single-integer decimal, octal, or hex IP encodings (e.g. 2130706433, 0x7f000001, 0177.0.0.1)
  if (/^(?:0x[0-9a-f]+|\d+)$/i.test(host)) return true;
  if (/^0\d+\./.test(host)) return true;

  const ipv4 = parseIpv4Octets(host);
  if (ipv4) return isPrivateIpv4Octets(ipv4);

  if (host.includes(":")) return isPrivateIpv6(host);

  // Require at least one dot for public DNS hostnames (blocks bare intranet names like "intranet" or "redis")
  if (!host.includes(".")) return true;

  return false;
}

/**
 * Returns a safe external http(s) URL string (stripped of credentials), or "" if invalid/unsafe.
 * Intended for UI links (`<a href>`) where javascript:/data:/file:/chrome: must never be rendered.
 */
export function safeExternalHttpUrl(raw) {
  if (typeof raw !== "string") return "";
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 4096) return "";
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return "";
    if (parsed.username || parsed.password) return "";
    return parsed.toString();
  } catch {
    return "";
  }
}

/**
 * Strictly requires a public HTTPS URL with no embedded credentials and no
 * private/loopback/metadata/internal hostname.
 */
export function safePublicHttpsUrl(raw) {
  if (typeof raw !== "string") return "";
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 4096) return "";
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "https:") return "";
    if (parsed.username || parsed.password) return "";
    if (isPrivateOrBlockedHost(parsed.hostname)) return "";
    return parsed.toString();
  } catch {
    return "";
  }
}

/**
 * Public HTTP(S) URL suitable for image fetching in the service worker (blocks
 * private/loopback/metadata hosts and embedded credentials).
 */
export function safePublicImageFetchUrl(raw) {
  if (typeof raw !== "string") return "";
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 4096) return "";
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return "";
    if (parsed.username || parsed.password) return "";
    if (isPrivateOrBlockedHost(parsed.hostname)) return "";
    return parsed.toString();
  } catch {
    return "";
  }
}

/**
 * Validates a raster base64 data URL (JPEG/PNG/WebP/GIF/AVIF/BMP).
 * Explicitly rejects image/svg+xml and oversize payloads.
 */
export function safeRasterImageDataUrl(raw, maxChars = MAX_DEFAULT_DATA_URL_CHARS) {
  if (typeof raw !== "string") return "";
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > maxChars) return "";
  if (!RASTER_DATA_URL_RE.test(trimmed)) return "";
  return trimmed;
}

/**
 * Validates an image URL stored in profiles / vault_items: either a safe public
 * http(s) URL or a bounded raster data:image/* URL (never javascript: or SVG).
 */
export function safeStoredImageUrl(raw, maxDataChars = MAX_DEFAULT_DATA_URL_CHARS) {
  if (typeof raw !== "string") return "";
  const trimmed = raw.trim();
  if (!trimmed) return "";
  if (trimmed.toLowerCase().startsWith("data:")) {
    return safeRasterImageDataUrl(trimmed, maxDataChars);
  }
  return safePublicImageFetchUrl(trimmed);
}

/**
 * Returns false if a same-origin size-guide URL path looks like a state-changing
 * or authentication endpoint (e.g. /logout, /cart/add, /checkout, /delete).
 */
export function isSafeSizeGuidePath(pathname) {
  if (typeof pathname !== "string" || !pathname) return false;
  let decoded = pathname;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    // Keep raw pathname if percent-encoding is malformed.
  }
  if (UNSAFE_SIZE_GUIDE_PATH_RE.test(decoded)) return false;
  return true;
}

export const ALLOWED_RASTER_IMAGE_MIMES = new Set([
  "image/jpeg",
  "image/jpg",
  "image/png",
  "image/webp",
  "image/gif",
  "image/avif",
  "image/bmp",
]);
