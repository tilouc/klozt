// pure multi-store search URL builders, custom store normalization, price parsing,
// search query parsing, and result ranking/filtering for klozt.
// zero DOM or chrome API dependencies so every rule is unit-tested directly.

export const DEFAULT_STORES = [
  { id: "stockx", label: "stockx" },
  { id: "goat", label: "goat" },
];

export const PRESET_STORES = [
  { id: "stockx", label: "stockx" },
  { id: "goat", label: "goat" },
  { id: "grailed", label: "grailed" },
  { id: "farfetch", label: "farfetch" },
  { id: "depop", label: "depop" },
  { id: "nike", label: "nike" },
  { id: "vinted", label: "vinted" },
  { id: "zara", label: "zara" },
  { id: "ssense", label: "ssense" },
];

export const QUICK_ADD_STORES = [
  { id: "grailed", label: "grailed" },
  { id: "farfetch", label: "farfetch" },
  { id: "depop", label: "depop" },
  { id: "nike", label: "nike" },
];

export const HUNTER_STORES = DEFAULT_STORES;
export const VALID_STORE_IDS = new Set(PRESET_STORES.map((s) => s.id));

const PRESET_BY_ID = new Map(PRESET_STORES.map((s) => [s.id, s]));

/**
 * normalizes a user-supplied store name, domain (e.g. "uniqlo.com"), or search
 * URL template (e.g. "https://shop.com/search?q={query}") into a safe store entry.
 */
export function normalizeCustomStore(rawInput) {
  const trimmed = String(rawInput || "").trim();
  if (!trimmed) return null;

  // 1. match a known built-in preset by name/id (e.g. "zara", "ssense", "goat")
  const simpleKey = trimmed.toLowerCase().replace(/^www\./, "").replace(/\.[a-z]{2,}$/i, "");
  if (PRESET_BY_ID.has(simpleKey) && !trimmed.includes("/")) {
    return { ...PRESET_BY_ID.get(simpleKey) };
  }

  // 2. parse custom domain or URL (strictly http/https only)
  const withScheme = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  let parsed;
  try {
    parsed = new URL(withScheme);
  } catch {
    return null;
  }

  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return null;
  const host = parsed.hostname.toLowerCase();
  if (!host || !host.includes(".") || /\s/.test(host)) return null;

  const baseName = host.replace(/^www\./, "").split(".")[0] || host;
  const id = `custom:${host}`;
  const label = baseName.slice(0, 14);

  // if user pasted a template with {query}, keep it; if they pasted a search URL with
  // an existing query param, turn that param into {query}; otherwise default to /search?q={query}.
  let searchUrlTemplate;
  if (trimmed.includes("{query}")) {
    searchUrlTemplate = withScheme;
  } else if (parsed.pathname && parsed.pathname !== "/" && [...parsed.searchParams.keys()].length > 0) {
    const firstKey = [...parsed.searchParams.keys()][0];
    const templateUrl = new URL(parsed.href);
    templateUrl.searchParams.set(firstKey, "__KLOZT_QUERY__");
    searchUrlTemplate = templateUrl.href.replace("__KLOZT_QUERY__", "{query}");
  } else {
    searchUrlTemplate = `${parsed.origin}/search?q={query}`;
  }

  return { id, label, searchUrlTemplate, custom: true };
}

/**
 * builds a real storefront search URL for a built-in store ID or custom store object.
 */
export function buildStoreSearchUrl(storeOrId, query, options = {}) {
  const cleanQuery = String(query || "").replace(/\s+/g, " ").trim();
  const size = String(options.size || "").trim();
  const maxPrice = typeof options.maxPrice === "number" && Number.isFinite(options.maxPrice) && options.maxPrice > 0
    ? Math.round(options.maxPrice)
    : null;

  const isObj = Boolean(storeOrId && typeof storeOrId === "object");
  const storeId = isObj ? String(storeOrId.id || "").toLowerCase() : String(storeOrId || "").toLowerCase();
  const customTemplate = isObj && typeof storeOrId.searchUrlTemplate === "string"
    ? storeOrId.searchUrlTemplate.trim()
    : "";

  const fullQuery = [cleanQuery, size && (storeId === "stockx" || storeId === "goat") ? size : ""]
    .filter(Boolean)
    .join(" ")
    .trim();
  const encoded = encodeURIComponent(fullQuery || cleanQuery);

  if (customTemplate && /^https?:\/\//i.test(customTemplate)) {
    return customTemplate.includes("{query}")
      ? customTemplate.replace(/\{query\}/g, encoded)
      : `${customTemplate}${customTemplate.includes("?") ? "&" : "?"}q=${encoded}`;
  }

  switch (storeId) {
    case "stockx":
      return `https://stockx.com/search?s=${encoded}`;
    case "goat":
      return `https://www.goat.com/search?query=${encoded}`;
    case "zara":
      return `https://www.zara.com/fr/en/search?searchTerm=${encoded}&section=MAN`;
    case "vinted": {
      const params = new URLSearchParams({ search_text: cleanQuery });
      if (maxPrice) params.set("price_to", String(maxPrice));
      return `https://www.vinted.fr/catalog?${params.toString()}`;
    }
    case "ssense":
      return `https://www.ssense.com/en-fr/men?q=${encoded}`;
    case "farfetch":
      return `https://www.farfetch.com/fr/shopping/men/search/items.aspx?q=${encoded}`;
    case "grailed":
      return `https://www.grailed.com/shop?search=${encoded}`;
    case "nike":
      return `https://www.nike.com/fr/w?q=${encoded}`;
    case "depop":
      return `https://www.depop.com/search/?q=${encoded}`;
    default:
      return null;
  }
}

/**
 * parses a formatted storefront price string (e.g. "€89.95", "89,95 €", "$120", "110 EUR").
 */
export function parsePrice(rawText) {
  if (!rawText || typeof rawText !== "string") return null;
  const text = rawText.replace(/\u00a0/g, " ").trim();
  if (!text) return null;

  let currency = "eur";
  if (/\$|usd/i.test(text)) currency = "usd";
  else if (/£|gbp/i.test(text)) currency = "gbp";
  else if (/€|eur/i.test(text)) currency = "eur";

  const match = /(\d{1,5}(?:[.,\s]\d{3})*(?:[.,]\d{1,2})?)/.exec(text);
  if (!match) return null;

  let numStr = match[1].replace(/\s+/g, "");
  // distinguish thousand separator vs decimal comma/dot
  if (/,\d{1,2}$/.test(numStr) && !/\.\d{1,2}$/.test(numStr)) {
    numStr = numStr.replace(/\./g, "").replace(",", ".");
  } else {
    numStr = numStr.replace(/,/g, "");
  }

  const amount = Number.parseFloat(numStr);
  if (!Number.isFinite(amount) || amount <= 0 || amount > 50000) return null;
  return { amount: Number(amount.toFixed(2)), currency };
}

const ALL_PRESET_NAMES_RE_SRC = PRESET_STORES.map((s) => s.id).join("|");

/**
 * parses a natural-language search query such as:
 * "cropped work jacket size L under €120 on stockx and goat"
 */
export function parseSearchQuery(rawQuery) {
  const original = String(rawQuery || "").replace(/\s+/g, " ").trim();
  const lower = original.toLowerCase();

  // extract max budget ("under €120", "sous 120€", "< 150$", "max 90 eur")
  let maxPrice = null;
  let currency = "eur";
  const budgetMatch =
    /\b(?:under|below|max|less\s+than|sous|moins\s+de|<)\s*([€$£])?\s*(\d{1,5})\s*(€|\$|£|eur|usd|gbp)?/i.exec(lower)
    || /\b(\d{1,5})\s*(€|\$|£|eur|usd|gbp)\s*(?:max|or\s+less|maximum)\b/i.exec(lower);

  if (budgetMatch) {
    const digits = /^\d+$/.test(budgetMatch[2] || "") ? budgetMatch[2] : budgetMatch[1];
    const currRaw = [budgetMatch[1], budgetMatch[2], budgetMatch[3]].find((v) => v && /[€$£]|eur|usd|gbp/i.test(v)) || "";
    const parsed = Number.parseInt(digits, 10);
    if (Number.isFinite(parsed) && parsed > 0) maxPrice = parsed;
    if (/\$|usd/i.test(currRaw)) currency = "usd";
    else if (/£|gbp/i.test(currRaw)) currency = "gbp";
  }

  // extract preferred size ("size L", "taille 42", "size eu 43", "size m")
  let size = "";
  const sizeMatch = /\b(?:size|taille)\s+((?:eu|us|uk|fr|w)?\s*(?:xxs|xs|s|m|l|xl|xxl|2xl|3xl|\d{2}(?:[.,]\d)?))\b/i.exec(lower);
  if (sizeMatch) {
    size = sizeMatch[1].replace(/\s+/g, " ").trim().toLowerCase();
  }

  // extract explicitly mentioned stores (preserving prompt order), or default to stockx + goat
  const mentionedStores = PRESET_STORES
    .map((s) => {
      const match = new RegExp(`\\b${s.id}\\b`, "i").exec(lower);
      return match ? { id: s.id, index: match.index } : null;
    })
    .filter(Boolean)
    .sort((a, b) => a.index - b.index)
    .map((m) => m.id);
  const stores = mentionedStores.length ? mentionedStores : DEFAULT_STORES.map((s) => s.id);

  // clean residual query for storefront search boxes
  const cleanedQuery = lower
    .replace(/\b(find|search|hunt|look\s+for|cherche|trouve|moi)\s+(me\s+)?(a|an|un|une|des)?\b/gi, " ")
    .replace(/\b(?:under|below|max|less\s+than|sous|moins\s+de|<)\s*[€$£]?\s*\d{1,5}\s*(?:€|\$|£|eur|usd|gbp)?/gi, " ")
    .replace(/\b\d{1,5}\s*(?:€|\$|£|eur|usd|gbp)\s*(?:max|or\s+less|maximum)?\b/gi, " ")
    .replace(/\b(?:size|taille)\s+(?:(?:eu|us|uk|fr|w)\s*)?(?:xxs|xs|s|m|l|xl|xxl|2xl|3xl|\d{2}(?:[.,]\d)?)\b/gi, " ")
    .replace(new RegExp(`\\b(?:on|sur|at)\\s+(?:${ALL_PRESET_NAMES_RE_SRC})(?:\\s*(?:,|and|et|&)\\s*(?:${ALL_PRESET_NAMES_RE_SRC}))*\\b`, "gi"), " ")
    .replace(new RegExp(`\\b(${ALL_PRESET_NAMES_RE_SRC})\\b`, "gi"), " ")
    .replace(/[,;:]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();

  return {
    query: cleanedQuery || lower.slice(0, 80),
    size,
    maxPrice,
    currency,
    stores,
  };
}

/**
 * deduplicates, budget-filters, and ranks scraped multi-store results.
 */
export function filterAndRankHuntResults(items, options = {}) {
  const maxPrice = typeof options.maxPrice === "number" && Number.isFinite(options.maxPrice) && options.maxPrice > 0
    ? options.maxPrice
    : null;
  const queryTokens = String(options.query || "")
    .toLowerCase()
    .split(/\s+/)
    .filter((token) => token.length >= 2);

  const seenUrls = new Set();
  const normalized = [];

  for (const raw of Array.isArray(items) ? items : []) {
    const url = String(raw?.url || "").trim();
    const title = String(raw?.title || "").replace(/\s+/g, " ").trim().toLowerCase();
    const imageUrl = String(raw?.imageUrl || "").trim();
    if (!url || !title || !imageUrl) continue;

    const dedupeKey = url.split("#")[0];
    if (seenUrls.has(dedupeKey)) continue;
    seenUrls.add(dedupeKey);

    const parsedPrice = typeof raw.priceValue === "number" && Number.isFinite(raw.priceValue)
      ? { amount: raw.priceValue, currency: raw.currency || "eur" }
      : parsePrice(raw.priceText || "");

    if (maxPrice && parsedPrice && parsedPrice.amount > maxPrice) {
      continue;
    }

    let relevance = 0;
    for (const token of queryTokens) {
      if (title.includes(token)) relevance += 1;
    }

    normalized.push({
      title,
      url,
      imageUrl,
      store: String(raw.store || "store").toLowerCase(),
      priceText: raw.priceText ? String(raw.priceText).trim().toLowerCase() : (parsedPrice ? `${parsedPrice.amount}` : ""),
      priceValue: parsedPrice?.amount ?? null,
      currency: parsedPrice?.currency ?? null,
      relevance,
    });
  }

  normalized.sort((a, b) => {
    if (b.relevance !== a.relevance) return b.relevance - a.relevance;
    if (a.priceValue != null && b.priceValue != null) return a.priceValue - b.priceValue;
    if (a.priceValue != null) return -1;
    if (b.priceValue != null) return 1;
    return 0;
  });

  return normalized.slice(0, 18);
}
