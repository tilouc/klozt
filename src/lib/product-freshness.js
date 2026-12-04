// pure SPA freshness & visible-DOM product scoring helpers.
// Prevents Next.js / React SPA stale SSR metadata (JSON-LD, og:image,
// meta[name="description"], __NEXT_DATA__) from returning product n-1
// after client-side navigation to product n.

const ROUTE_NOISE_TOKENS = new Set([
  "en",
  "fr",
  "es",
  "de",
  "it",
  "us",
  "uk",
  "eu",
  "shop",
  "store",
  "product",
  "products",
  "item",
  "items",
  "sneaker",
  "sneakers",
  "shoe",
  "shoes",
  "apparel",
  "clothing",
  "catalog",
  "collection",
  "collections",
  "detail",
  "details",
  "buy",
  "p",
  "pd",
  "dp",
  "html",
  "htm",
]);

const TEXT_STOPWORDS = new Set([
  "the",
  "and",
  "for",
  "with",
  "from",
  "this",
  "that",
  "your",
  "our",
  "shop",
  "buy",
  "other",
  "curated",
  "styles",
  "style",
  "on",
  "at",
  "in",
  "of",
  "to",
  "by",
  "de",
  "la",
  "le",
  "les",
  "des",
  "du",
  "et",
  "sur",
  "avec",
  "pour",
  "autres",
  "decouvrez",
  "selections",
  "goat",
  "stockx",
  "zara",
  "vinted",
  "farfetch",
  "ssense",
]);

function stripDiacritics(value) {
  return String(value || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "");
}

export function tokenizeProductText(text) {
  const normalized = stripDiacritics(text)
    .toLowerCase()
    .replace(/['’"`]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
  if (!normalized) return [];
  const seen = new Set();
  const out = [];
  for (const token of normalized.split(/\s+/)) {
    if (!token || token.length < 2) continue;
    if (TEXT_STOPWORDS.has(token)) continue;
    if (seen.has(token)) continue;
    seen.add(token);
    out.push(token);
  }
  return out;
}

export function extractUrlSlugTokens(url) {
  if (!url || typeof url !== "string") return [];
  let pathname = "";
  try {
    pathname = decodeURIComponent(new URL(url, "https://example.invalid").pathname || "");
  } catch {
    pathname = url;
  }

  const segments = pathname
    .split("/")
    .map((s) => s.trim())
    .filter(Boolean);
  if (!segments.length) return [];

  // pick the richest descriptive path segment (typically the product slug)
  const slugSegments = segments.slice(-2);
  const rawTokens = slugSegments
    .join(" ")
    .replace(/\.(html?|php|aspx?)$/i, "");

  return tokenizeProductText(rawTokens).filter((token) => !ROUTE_NOISE_TOKENS.has(token));
}

export function computeTokenOverlap(tokensA, tokensB) {
  if (!tokensA.length || !tokensB.length) return { matches: 0, ratio: 0 };
  const setB = new Set(tokensB);
  let matches = 0;
  for (const token of tokensA) {
    if (setB.has(token)) matches += 1;
  }
  const denom = Math.min(tokensA.length, tokensB.length);
  return { matches, ratio: denom > 0 ? matches / denom : 0 };
}

function normalizePathname(rawUrl) {
  if (!rawUrl || typeof rawUrl !== "string") return "";
  try {
    const u = new URL(rawUrl, "https://example.invalid");
    return decodeURIComponent(u.pathname || "")
      .toLowerCase()
      .replace(/\/+$/, "")
      .replace(/^\/(?:[a-z]{2}(?:-[a-z]{2})?)\//, "/");
  } catch {
    return "";
  }
}

export function pathnamesMatch(urlA, urlB) {
  const pathA = normalizePathname(urlA);
  const pathB = normalizePathname(urlB);
  if (!pathA || !pathB || pathA === "/" || pathB === "/") return null;
  if (pathA === pathB) return true;
  // allow last-segment slug match across regional prefixes (e.g. /en-fr/sneakers/slug vs /sneakers/slug)
  const lastA = pathA.split("/").filter(Boolean).pop() || "";
  const lastB = pathB.split("/").filter(Boolean).pop() || "";
  if (lastA.length >= 6 && lastB.length >= 6 && lastA === lastB) return true;
  return false;
}

/**
 * determines whether an SSR metadata candidate (JSON-LD, og:*, meta description)
 * actually describes the CURRENT page (n) rather than a previous SPA route (n-1).
 */
export function isMetadataFreshForPage({
  candidateTitle = "",
  candidateUrl = "",
  candidateDescription = "",
  liveTitle = "",
  currentUrl = "",
} = {}) {
  // 1. hard URL mismatch -> definitely stale (n-1)
  if (candidateUrl && currentUrl) {
    const urlMatch = pathnamesMatch(candidateUrl, currentUrl);
    if (urlMatch === false) return false;
  }

  const candidateTokens = tokenizeProductText(`${candidateTitle} ${candidateDescription}`);
  const liveTokens = tokenizeProductText(liveTitle);
  const slugTokens = extractUrlSlugTokens(currentUrl);

  // 2. if we have a live visible <h1> title, candidate metadata must agree with it
  if (liveTokens.length >= 2 && candidateTokens.length >= 2) {
    const { matches, ratio } = computeTokenOverlap(liveTokens, candidateTokens);
    return matches > 0 && ratio >= 0.34;
  }

  // 3. when no live visible <h1> exists yet, cross-check against descriptive URL slug tokens
  if (slugTokens.length >= 2 && candidateTokens.length >= 2) {
    const { matches } = computeTokenOverlap(slugTokens, candidateTokens);
    if (matches === 0) return false;
  }

  return true;
}

/**
 * checks whether Next.js #__NEXT_DATA__ still matches the current SPA route.
 * Next.js does NOT rewrite #__NEXT_DATA__ after client-side navigation, so its
 * query slug / pageProps stay pinned to the initial route (or n-1).
 */
export function isNextDataFreshForPage(nextData, { liveTitle = "", currentUrl = "" } = {}) {
  if (!nextData || typeof nextData !== "object") return false;

  const currentPath = normalizePathname(currentUrl);
  const slugTokens = extractUrlSlugTokens(currentUrl);

  // check nextData.query slug/id parameters against current pathname
  if (nextData.query && typeof nextData.query === "object" && currentPath) {
    for (const [key, value] of Object.entries(nextData.query)) {
      if (typeof value !== "string") continue;
      if (!/(slug|id|handle|sku|product|item|name)/i.test(key)) continue;
      const cleanVal = value.trim().toLowerCase();
      if (cleanVal.length >= 4 && !currentPath.includes(cleanVal)) {
        return false;
      }
    }
  }

  // check nextData.asPath / resolvedUrl if present
  const storedPath = nextData.asPath || nextData.props?.pageProps?.canonicalUrl || nextData.props?.pageProps?.url;
  if (typeof storedPath === "string" && currentUrl) {
    const match = pathnamesMatch(storedPath, currentUrl);
    if (match === false) return false;
  }

  // check embedded product title if trivially reachable
  const pageProps = nextData.props?.pageProps;
  const embeddedTitle =
    pageProps?.product?.name
    || pageProps?.product?.title
    || pageProps?.productTemplate?.name
    || pageProps?.item?.title
    || "";

  if (embeddedTitle) {
    if (!isMetadataFreshForPage({ candidateTitle: embeddedTitle, liveTitle, currentUrl })) {
      return false;
    }
  }

  return true;
}

/**
 * scores a visible DOM <img> candidate to pick the current product's hero photo
 * while rejecting icons, related-item carousel thumbnails, and stale off-product images.
 */
export function scoreVisibleProductImage(
  candidate,
  { liveTitle = "", urlSlugTokens = [], viewportWidth = 1280, viewportHeight = 800 } = {},
) {
  if (!candidate || !candidate.src) return 0;
  const width = Math.max(candidate.rectWidth || 0, candidate.naturalWidth || 0);
  const height = Math.max(candidate.rectHeight || 0, candidate.naturalHeight || 0);

  if (width < 90 || height < 90) return 0;
  if (candidate.looksLikeIcon) return 0;

  const aspect = width / Math.max(1, height);
  if (aspect > 4.2 || aspect < 0.22) return 0; // banner strips / skinny dividers

  let score = 0;

  // rendered size score (favor primary hero images over tiny thumbnails)
  const visWidth = candidate.rectWidth || 0;
  const visHeight = candidate.rectHeight || 0;
  const visArea = visWidth * visHeight;
  if (visArea >= 40_000) score += 0.32;
  else if (visArea >= 18_000) score += 0.22;
  else if (visArea >= 8_000) score += 0.1;

  // above-the-fold / upper-page position boost
  if (typeof candidate.rectTop === "number" && candidate.rectTop >= -80 && candidate.rectTop < viewportHeight * 0.9) {
    score += 0.18;
  }
  if (typeof candidate.rectLeft === "number" && candidate.rectLeft < viewportWidth) {
    score += 0.04;
  }

  // semantic container boosts / penalties
  if (candidate.inMain) score += 0.14;
  if (candidate.inProductGallery) score += 0.18;
  if (candidate.inRelatedSection) score -= 0.42;
  if (candidate.inHeaderOrFooter) score -= 0.5;

  // strongest SPA freshness signal: alt / title / filename matches current live <h1> or URL slug
  const imgTokens = tokenizeProductText(`${candidate.alt || ""} ${candidate.title || ""} ${candidate.src || ""}`);
  const liveTokens = tokenizeProductText(liveTitle);
  if (liveTokens.length >= 1 && imgTokens.length >= 1) {
    const { matches, ratio } = computeTokenOverlap(liveTokens, imgTokens);
    if (matches > 0) score += 0.35 + ratio * 0.35;
  }
  if (urlSlugTokens.length >= 1 && imgTokens.length >= 1) {
    const { matches, ratio } = computeTokenOverlap(urlSlugTokens, imgTokens);
    if (matches > 0) score += 0.2 + ratio * 0.2;
  }

  return Math.max(0, score);
}
