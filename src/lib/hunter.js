// pure multi-store search URL builders, custom store normalization, price parsing,
// search query parsing, and result ranking/filtering for klozt.
// zero DOM or chrome API dependencies so every rule is unit-tested directly.

import { isPrivateOrBlockedHost, safeExternalHttpUrl, safePublicHttpsUrl } from "./url-safety.js";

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
export const MAX_PARALLEL_STORE_TABS = 4;
export const MAX_PARALLEL_FAST_FETCHES = 6;
export const MAX_SWEEP_STORES = 12;
export const VALID_STORE_IDS = new Set(PRESET_STORES.map((s) => s.id));
export const RESULTS_PER_PAGE_OPTIONS = [6, 12, 24, 48];
export const DEFAULT_RESULTS_PER_PAGE = 12;

const PRESET_BY_ID = new Map(PRESET_STORES.map((s) => [s.id, s]));

export function sanitizeResultsPerPage(raw, fallback = DEFAULT_RESULTS_PER_PAGE) {
  const num = Number(raw);
  return RESULTS_PER_PAGE_OPTIONS.includes(num) ? num : fallback;
}

export function sanitizeStoreEntry(entry) {
  if (typeof entry === "string") {
    const id = entry.trim().toLowerCase();
    const preset = PRESET_BY_ID.get(id);
    return preset ? { ...preset } : null;
  }
  if (!entry || typeof entry !== "object") return null;
  const id = String(entry.id || "").trim().toLowerCase();
  const preset = PRESET_BY_ID.get(id);
  if (preset) return { ...preset };
  if (typeof entry.searchUrlTemplate === "string" && isSafeCustomStoreTemplate(entry.searchUrlTemplate)) {
    const label = String(entry.label || id.replace(/^custom:/, "")).trim().toLowerCase().slice(0, 20);
    if (!id || !label) return null;
    return {
      id,
      label,
      searchUrlTemplate: entry.searchUrlTemplate.trim(),
      custom: true,
    };
  }
  return null;
}

/**
 * resolves the exact store payloads to sweep for a search.
 * when `selectedIds` is empty (e.g. user removed or deselected stockx & goat),
 * falls back to searching ALL built-in preset stores plus any custom saved stores.
 */
export function resolveSearchStores(selectedIds, availableStores = []) {
  const availableList = (Array.isArray(availableStores) ? availableStores : [])
    .map((entry) => sanitizeStoreEntry(entry))
    .filter(Boolean);
  const byId = new Map(availableList.map((s) => [s.id, s]));
  for (const preset of PRESET_STORES) {
    if (!byId.has(preset.id)) byId.set(preset.id, { ...preset });
  }

  const wantedIds = Array.isArray(selectedIds)
    ? [...new Set(selectedIds.map((id) => String(id || "").trim().toLowerCase()).filter(Boolean))]
    : [];

  if (wantedIds.length > 0) {
    const picked = [];
    for (const id of wantedIds) {
      const store = byId.get(id);
      if (store) picked.push(store);
      if (picked.length >= MAX_SWEEP_STORES) break;
    }
    if (picked.length > 0) return picked;
  }

  // zero stores selected => search across all built-in stores + any custom added sites
  const all = [];
  const seen = new Set();
  for (const store of [...availableList.filter((s) => s.custom), ...PRESET_STORES]) {
    if (seen.has(store.id)) continue;
    seen.add(store.id);
    all.push({ ...store });
    if (all.length >= MAX_SWEEP_STORES) break;
  }
  return all;
}

/**
 * slices a ranked result array into a safe 1-indexed page window.
 */
export function paginateHuntResults(items, page = 1, perPage = DEFAULT_RESULTS_PER_PAGE) {
  const list = Array.isArray(items) ? items : [];
  const pageSize = sanitizeResultsPerPage(perPage);
  const totalItems = list.length;
  const totalPages = Math.max(1, Math.ceil(totalItems / pageSize));
  const rawPage = Number.isFinite(Number(page)) ? Math.floor(Number(page)) : 1;
  const currentPage = Math.max(1, Math.min(totalPages, rawPage));
  const startIdx = (currentPage - 1) * pageSize;
  const sliced = list.slice(startIdx, startIdx + pageSize);
  return {
    items: sliced,
    page: currentPage,
    perPage: pageSize,
    totalItems,
    totalPages,
    start: totalItems > 0 ? startIdx + 1 : 0,
    end: totalItems > 0 ? startIdx + sliced.length : 0,
  };
}

export function isSafeCustomStoreTemplate(rawTemplate) {
  if (typeof rawTemplate !== "string") return false;
  const trimmed = rawTemplate.trim();
  if (!trimmed || trimmed.length > 2048) return false;
  const probe = trimmed.replace(/\{query\}/g, "test");
  return Boolean(safePublicHttpsUrl(probe));
}

/**
 * normalizes a user-supplied store name, domain (e.g. "uniqlo.com"), or search
 * URL template (e.g. "https://shop.com/search?q={query}") into a safe public HTTPS store entry.
 */
export function normalizeCustomStore(rawInput) {
  const trimmed = String(rawInput || "").trim();
  if (!trimmed) return null;

  // 1. match a known built-in preset by name/id (e.g. "zara", "ssense", "goat")
  const simpleKey = trimmed.toLowerCase().replace(/^www\./, "").replace(/\.[a-z]{2,}$/i, "");
  if (PRESET_BY_ID.has(simpleKey) && !trimmed.includes("/")) {
    return { ...PRESET_BY_ID.get(simpleKey) };
  }

  // 2. parse custom domain or URL (strictly public HTTPS only — blocks http, localhost, private IPs, metadata)
  if (/^[a-z][a-z0-9+.-]*:/i.test(trimmed) && !/^https:\/\//i.test(trimmed)) {
    return null;
  }
  const withScheme = /^https:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  let parsed;
  try {
    parsed = new URL(withScheme.replace(/\{query\}/g, "test"));
  } catch {
    return null;
  }

  if (parsed.protocol !== "https:") return null;
  if (parsed.username || parsed.password) return null;
  const host = parsed.hostname.toLowerCase();
  if (!host || /\s/.test(host) || isPrivateOrBlockedHost(host)) return null;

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

  if (!isSafeCustomStoreTemplate(searchUrlTemplate)) return null;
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

  if (customTemplate && isSafeCustomStoreTemplate(customTemplate)) {
    const built = customTemplate.includes("{query}")
      ? customTemplate.replace(/\{query\}/g, encoded)
      : `${customTemplate}${customTemplate.includes("?") ? "&" : "?"}q=${encoded}`;
    return safePublicHttpsUrl(built) || null;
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

// ---------------------------------------------------------------------------
// multi-currency normalization
// ---------------------------------------------------------------------------

// approximate reference rates (1 unit -> eur). only used to rank and compare
// listings across stores; the original store price text is always kept for display.
export const FX_TO_EUR = {
  eur: 1,
  usd: 0.92,
  gbp: 1.17,
};

export function normalizeCurrency(raw, fallback = "eur") {
  const value = String(raw || "").trim().toLowerCase();
  if (value === "€" || value === "eur") return "eur";
  if (value === "$" || value === "usd") return "usd";
  if (value === "£" || value === "gbp") return "gbp";
  return fallback;
}

/**
 * converts an amount between eur / usd / gbp. returns null for unknown input.
 */
export function convertPrice(amount, fromCurrency, toCurrency = "eur") {
  if (typeof amount !== "number" || !Number.isFinite(amount)) return null;
  const from = normalizeCurrency(fromCurrency, "");
  const to = normalizeCurrency(toCurrency, "");
  if (!from || !to || !FX_TO_EUR[from] || !FX_TO_EUR[to]) return null;
  if (from === to) return Number(amount.toFixed(2));
  return Number(((amount * FX_TO_EUR[from]) / FX_TO_EUR[to]).toFixed(2));
}

/**
 * formats a normalized amount with its currency symbol (e.g. "385€", "$420", "£75").
 */
export function formatMoney(amount, currency = "eur") {
  if (typeof amount !== "number" || !Number.isFinite(amount)) return "";
  const rounded = Math.round(amount);
  const cur = normalizeCurrency(currency);
  if (cur === "usd") return `$${rounded}`;
  if (cur === "gbp") return `£${rounded}`;
  return `${rounded}€`;
}

/**
 * finds the first schema.org offer price inside a parsed JSON-LD value
 * (Product.offers, AggregateOffer.lowPrice, @graph arrays).
 */
export function extractOfferPrice(node, depth = 0) {
  if (!node || depth > 6) return null;
  if (Array.isArray(node)) {
    for (const entry of node) {
      const found = extractOfferPrice(entry, depth + 1);
      if (found) return found;
    }
    return null;
  }
  if (typeof node !== "object") return null;
  const rawAmount = node.price ?? node.lowPrice ?? null;
  if (rawAmount != null && (node.priceCurrency || node["@type"] === "Offer" || node["@type"] === "AggregateOffer")) {
    const amount = Number.parseFloat(String(rawAmount).replace(",", "."));
    if (Number.isFinite(amount) && amount > 0 && amount <= 50000) {
      return { amount: Number(amount.toFixed(2)), currency: normalizeCurrency(node.priceCurrency, "eur") };
    }
  }
  for (const key of ["offers", "@graph", "mainEntity", "itemOffered"]) {
    if (node[key]) {
      const found = extractOfferPrice(node[key], depth + 1);
      if (found) return found;
    }
  }
  return null;
}

// ---------------------------------------------------------------------------
// per-store listing extractors (selectors consumed by content.js)
// ---------------------------------------------------------------------------

const GENERIC_EXTRACTOR = {
  cards: [
    '[data-testid="ProductTile"]',
    '[data-testid="product-tile"]',
    '[data-testid="grid-item"]',
    'article[class*="product" i]',
    'li[class*="product" i]',
    'div[class*="product-card" i]',
    "a[href]",
  ],
  title: ['h2', 'h3', 'h4', '[data-testid*="title" i]', '[data-testid*="name" i]', '[class*="name" i]', '[class*="title" i]'],
  price: ['[data-testid*="price" i]', '[class*="price" i]', '[class*="amount" i]'],
  size: ['[data-testid*="size" i]', '[class*="size" i]'],
  condition: ['[data-testid*="condition" i]', '[class*="condition" i]'],
};

export const STORE_EXTRACTORS = {
  stockx: {
    cards: ['[data-testid="productTile"]', '[data-testid="product-tile"]'],
    title: ['[data-testid="product-tile-title"]', "p.chakra-text"],
    price: ['[data-testid="product-tile-lowest-ask-amount"]', '[data-testid*="price" i]'],
    defaultCondition: "new",
  },
  goat: {
    cards: ['[data-qa="grid_cell_product"]', '[data-qa^="grid_cell_product"]', '[data-testid="grid-cell"]'],
    title: ['[data-qa="grid_cell_product_name"]'],
    price: ['[data-qa="grid_cell_product_price"]'],
    defaultCondition: "new",
  },
  grailed: {
    cards: ['[class*="UserItemForFeed" i]', ".feed-item", '[class*="FeedItem" i]'],
    title: ['[class*="ListingMetadata-title" i]', ".listing-title", '[class*="title" i]'],
    price: ['[data-testid="Current"]', '[class*="Price-current" i]', ".listing-price", '[class*="price" i]'],
    size: ['[class*="ListingMetadata-size" i]', ".listing-size", '[class*="size" i]'],
    condition: ['[class*="condition" i]'],
  },
  depop: {
    cards: ['[data-testid="product__item"]', 'li[class*="listItem" i]', 'li[class*="productCard" i]'],
    title: ['[data-testid="product__title"]', '[class*="brand" i]'],
    price: ['[aria-label="Price"]', '[data-testid="product__price"]', 'p[class*="price" i]'],
    size: ['[data-testid="product__size"]', 'p[class*="size" i]'],
    defaultCondition: "used",
  },
  vinted: {
    cards: ['[data-testid="grid-item"]', ".feed-grid__item", 'div[class*="new-item-box" i]'],
    title: ['[data-testid$="--description-title"]', '[class*="description-title" i]'],
    price: ['[data-testid$="--price-text"]', '[class*="price" i]'],
    size: ['[data-testid$="--description-subtitle"]', '[class*="description-subtitle" i]'],
    condition: ['[data-testid$="--description-subtitle"]'],
    defaultCondition: "used",
  },
  farfetch: {
    cards: ['[data-testid="productCard"]', 'li[data-testid="productCard"]', '[data-component="ProductCard"]'],
    title: ['[data-component="ProductCardDescription"]', '[data-testid="productDescription"]', '[data-component="ProductCardBrandName"]'],
    price: ['[data-component="PriceFinal"]', '[data-component="Price"]', '[data-testid="price"]'],
    defaultCondition: "new",
  },
  nike: {
    cards: ['[data-testid="product-card"]', ".product-card"],
    title: [".product-card__title", '[data-testid="product-card__title"]'],
    price: ['[data-testid="product-price"]', ".product-price"],
    defaultCondition: "new",
  },
  zara: {
    cards: ["li.product-grid-product"],
    title: [".product-grid-product-info__name", "h2", "h3"],
    price: [".money-amount__main", '[class*="price" i]'],
    defaultCondition: "new",
  },
  ssense: {
    cards: ['[data-testid="product-tile"]', ".plp-products__product-tile"],
    title: ['[data-testid="product-name"]', '[class*="name" i]'],
    price: ['[data-testid="product-price"]', '[class*="price" i]'],
    defaultCondition: "new",
  },
};

/**
 * maps a hostname (e.g. "www.grailed.com", "vinted.fr") to a preset store id or a short label.
 */
export function detectStoreFromHost(hostname) {
  const host = String(hostname || "").toLowerCase().replace(/^www\./, "");
  if (!host) return "store";
  const preset = PRESET_STORES.find((s) => host === `${s.id}.com` || host.startsWith(`${s.id}.`) || host.includes(`.${s.id}.`));
  if (preset) return preset.id;
  return host.split(".")[0] || "store";
}

/**
 * returns merged card/title/price/size/condition selectors for a store, store-specific first.
 */
export function getStoreExtractor(storeId) {
  const specific = STORE_EXTRACTORS[String(storeId || "").toLowerCase()] || {};
  const merge = (key) => [...new Set([...(specific[key] || []), ...GENERIC_EXTRACTOR[key]])];
  return {
    cards: merge("cards"),
    title: merge("title"),
    price: merge("price"),
    size: merge("size"),
    condition: merge("condition"),
    defaultCondition: specific.defaultCondition || "",
  };
}

// ---------------------------------------------------------------------------
// listing facts: size label, condition, page gates
// ---------------------------------------------------------------------------

const CONDITION_RULES = [
  { value: "new", re: /\b(deadstock|ds|brand\s+new|new\s+with\s+tags|nwt|bnwt|neuf\s+avec\s+(?:étiquette|etiquette)|neuf)\b/i },
  { value: "like new", re: /\b(like\s+new|comme\s+neuf|très\s+bon\s+état|tres\s+bon\s+etat|excellent|mint|vnds)\b/i },
  { value: "used", re: /\b(used|gently\s+used|worn|bon\s+état|bon\s+etat|satisfaisant|good|fair)\b/i },
];

export function parseCondition(rawText) {
  const text = String(rawText || "").replace(/\s+/g, " ").trim();
  if (!text) return "";
  const rule = CONDITION_RULES.find((r) => r.re.test(text));
  return rule ? rule.value : "";
}

const SIZE_LABEL_RE = /\b(?:size|taille|sz)\s*[:.]?\s*((?:eu|us|uk|fr|it|w)?\s*(?:xxs|xs|s|m|l|xl|xxl|xxxl|2xl|3xl|\d{1,2}(?:[.,]5)?))\b/i;
const SIZE_STANDALONE_RE = /(?:^|[\s·|/,])((?:eu|us|uk|fr|it)\s*\d{1,2}(?:[.,]5)?|xxs|xs|s|m|l|xl|xxl|xxxl|2xl|3xl|w\d{2})(?=$|[\s·|/,])/i;

export function parseSizeLabel(rawText) {
  const text = String(rawText || "").replace(/\s+/g, " ").trim();
  if (!text) return "";
  const m = SIZE_LABEL_RE.exec(text) || SIZE_STANDALONE_RE.exec(text);
  return m ? m[1].replace(/\s+/g, " ").replace(",", ".").trim().toLowerCase() : "";
}

function stripSizeSystem(size) {
  return String(size || "").toLowerCase().replace(/^(?:eu|us|uk|fr|it|size|taille)\s*/, "").replace(",", ".").trim();
}

/**
 * compares two size labels loosely ("eu 44" ~ "44", "L" ~ "l"). mismatched explicit systems never match.
 */
export function sizesMatch(a, b) {
  const left = String(a || "").trim().toLowerCase();
  const right = String(b || "").trim().toLowerCase();
  if (!left || !right) return false;
  if (left === right) return true;
  const sysA = /^(eu|us|uk|fr|it)\b/.exec(left)?.[1];
  const sysB = /^(eu|us|uk|fr|it)\b/.exec(right)?.[1];
  if (sysA && sysB && sysA !== sysB) return false;
  return stripSizeSystem(left) === stripSizeSystem(right);
}

const CAPTCHA_RE = /(verify\s+you\s+are\s+(?:a\s+)?human|are\s+you\s+a\s+robot|captcha|press\s*&\s*hold|unusual\s+traffic|just\s+a\s+moment|access\s+denied|vérifiez\s+que\s+vous\s+êtes|verifiez\s+que\s+vous\s+etes|pardon\s+our\s+interruption)/i;
const LOGIN_TEXT_RE = /(log\s*in\s+to\s+(?:continue|see|view)|sign\s*in\s+to\s+(?:continue|see|view)|connecte[-\s]toi|connectez[-\s]vous\s+pour)/i;
const LOGIN_URL_RE = /\/(login|signin|sign-in|log-in|account\/login|auth)\b/i;

/**
 * classifies a storefront page as gated (`captcha` / `login`) from honest page signals.
 * klozt never bypasses a gate: callers surface `needs_action` with a link instead.
 */
export function detectPageGate({ url = "", title = "", text = "", hasPasswordField = false, hasCaptchaFrame = false, itemCount = 0 } = {}) {
  const head = `${title} ${String(text || "").slice(0, 4000)}`;
  if (hasCaptchaFrame || (itemCount === 0 && CAPTCHA_RE.test(head))) return "captcha";
  if (itemCount > 0) return null;
  if (LOGIN_URL_RE.test(String(url || ""))) return "login";
  if (hasPasswordField || LOGIN_TEXT_RE.test(head)) return "login";
  return null;
}

/**
 * builds a short storefront query from a scanned product title (drops colors-in-parens, store noise, gender words).
 */
export function buildCompareQuery(title, brandHint = "") {
  const cleaned = String(title || "")
    .toLowerCase()
    .replace(/\([^)]*\)|\[[^\]]*\]/g, " ")
    .replace(/\s[|–—-]\s.*$/, " ")
    .replace(/\b(men'?s|women'?s|homme|femme|unisex|mens|womens|kids|size|taille|new|neuf|authentic)\b/g, " ")
    .replace(/[^\p{L}\p{N}\s'&.-]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
  const words = cleaned.split(" ").filter(Boolean).slice(0, 7);
  const brand = String(brandHint || "").toLowerCase().trim();
  if (brand && !cleaned.includes(brand)) words.unshift(brand);
  return words.join(" ").trim();
}

// ---------------------------------------------------------------------------
// fast SSR / Shopify / JSON-LD / __NEXT_DATA__ extractors (tier-1 0-tab search)
// ---------------------------------------------------------------------------

const HTML_ENTITY_MAP = {
  "&amp;": "&",
  "&lt;": "<",
  "&gt;": ">",
  "&quot;": '"',
  "&#39;": "'",
  "&apos;": "'",
  "&nbsp;": " ",
  "&#x27;": "'",
  "&#x2F;": "/",
  "&euro;": "€",
  "&pound;": "£",
};

function decodeHtmlEntities(raw) {
  return String(raw || "")
    .replace(/&(?:amp|lt|gt|quot|#39|apos|nbsp|#x27|#x2F|euro|pound);/gi, (m) => HTML_ENTITY_MAP[m.toLowerCase()] ?? m)
    .replace(/&#(\d+);/g, (_, code) => {
      const n = Number.parseInt(code, 10);
      return Number.isFinite(n) && n >= 32 && n <= 126 ? String.fromCharCode(n) : " ";
    });
}

function resolveCandidateUrl(rawUrl, baseUrl) {
  const value = String(rawUrl || "").trim();
  if (!value || value.startsWith("data:") || value.startsWith("javascript:")) return "";
  try {
    const resolved = new URL(value, baseUrl).href;
    return safeExternalHttpUrl(resolved) || "";
  } catch {
    return "";
  }
}

function firstValidImage(candidate, baseUrl) {
  if (!candidate) return "";
  if (typeof candidate === "string") return resolveCandidateUrl(candidate, baseUrl);
  if (Array.isArray(candidate)) {
    for (const entry of candidate) {
      const found = firstValidImage(entry, baseUrl);
      if (found) return found;
    }
    return "";
  }
  if (typeof candidate === "object") {
    return (
      firstValidImage(candidate.url, baseUrl)
      || firstValidImage(candidate.src, baseUrl)
      || firstValidImage(candidate.image, baseUrl)
      || firstValidImage(candidate.imageUrl, baseUrl)
      || firstValidImage(candidate.thumbnail, baseUrl)
      || firstValidImage(candidate.featured_image, baseUrl)
    );
  }
  return "";
}

function collectJsonLdProducts(node, baseUrl, storeLabel, out, seen, limit, depth = 0) {
  if (!node || depth > 8 || out.length >= limit) return;
  if (Array.isArray(node)) {
    for (const entry of node) {
      collectJsonLdProducts(entry, baseUrl, storeLabel, out, seen, limit, depth + 1);
      if (out.length >= limit) return;
    }
    return;
  }
  if (typeof node !== "object") return;

  const typeRaw = Array.isArray(node["@type"]) ? node["@type"].join(" ") : String(node["@type"] || "");
  if (/\bProduct\b/i.test(typeRaw)) {
    const url = resolveCandidateUrl(node.url || node.offers?.url || node["@id"], baseUrl);
    const title = decodeHtmlEntities(String(node.name || "").replace(/\s+/g, " ").trim());
    const imageUrl = firstValidImage(node.image, baseUrl);
    if (url && title.length >= 3 && imageUrl) {
      const key = url.split("#")[0];
      if (!seen.has(key)) {
        seen.add(key);
        const offer = extractOfferPrice(node);
        out.push({
          title,
          url,
          imageUrl,
          store: storeLabel,
          priceText: offer ? formatMoney(offer.amount, offer.currency) : "",
          priceValue: offer?.amount ?? null,
          currency: offer?.currency ?? null,
          sizeLabel: parseSizeLabel(title),
          condition: parseCondition(`${title} ${node.offers?.itemCondition || ""}`),
        });
      }
    }
    return;
  }

  for (const key of ["itemListElement", "item", "@graph", "mainEntity", "hasPart"]) {
    if (node[key]) {
      collectJsonLdProducts(node[key], baseUrl, storeLabel, out, seen, limit, depth + 1);
      if (out.length >= limit) return;
    }
  }
}

function collectHydratedProducts(node, baseUrl, storeLabel, out, seen, limit, depth = 0, visited = { count: 0 }) {
  if (!node || depth > 9 || out.length >= limit || visited.count > 2500) return;
  visited.count += 1;
  if (Array.isArray(node)) {
    const cap = Math.min(node.length, 80);
    for (let i = 0; i < cap; i += 1) {
      collectHydratedProducts(node[i], baseUrl, storeLabel, out, seen, limit, depth + 1, visited);
      if (out.length >= limit) return;
    }
    return;
  }
  if (typeof node !== "object") return;

  const rawTitle = node.title || node.name || node.productName || node.localizedTitle;
  const rawLink = node.url || node.href || node.pdpUrl || node.slug || node.urlKey;
  const rawImg =
    node.imageUrl
    || node.image
    || node.thumbnail
    || node.thumbUrl
    || node.grid_picture_url
    || node.main_picture_url
    || node.media?.thumbUrl
    || node.media?.smallImageUrl
    || node.media?.imageUrl
    || node.featured_image;

  if (typeof rawTitle === "string" && rawTitle.trim().length >= 3 && typeof rawLink === "string" && rawImg) {
    const candidateHref = rawLink.startsWith("http") || rawLink.startsWith("/")
      ? rawLink
      : `/${rawLink}`;
    const url = resolveCandidateUrl(candidateHref, baseUrl);
    const imageUrl = firstValidImage(rawImg, baseUrl);
    if (url && imageUrl && !/\/(cart|checkout|login|signin|account|privacy|terms)\b/i.test(url)) {
      const key = url.split("#")[0];
      if (!seen.has(key)) {
        seen.add(key);
        const rawPrice =
          node.lowestAsk
          ?? node.lowest_price_cents
          ?? node.retail_price_cents
          ?? node.price
          ?? node.priceFormatted
          ?? node.market?.lowestAsk
          ?? node.priceRange?.minPrice;
        let parsedPrice = null;
        if (typeof rawPrice === "number" && Number.isFinite(rawPrice) && rawPrice > 0) {
          const looksCents = node.lowest_price_cents != null || node.retail_price_cents != null;
          const amount = looksCents && rawPrice >= 1000 ? rawPrice / 100 : rawPrice;
          if (amount > 0 && amount <= 50000) {
            parsedPrice = { amount: Number(amount.toFixed(2)), currency: normalizeCurrency(node.currency, "usd") };
          }
        } else if (typeof rawPrice === "string") {
          parsedPrice = parsePrice(rawPrice);
        } else if (rawPrice && typeof rawPrice === "object") {
          parsedPrice = extractOfferPrice(rawPrice) || parsePrice(String(rawPrice.formatted || rawPrice.amount || ""));
        }

        const cleanTitle = decodeHtmlEntities(rawTitle.replace(/\s+/g, " ").trim());
        out.push({
          title: cleanTitle,
          url,
          imageUrl,
          store: storeLabel,
          priceText: parsedPrice ? formatMoney(parsedPrice.amount, parsedPrice.currency) : "",
          priceValue: parsedPrice?.amount ?? null,
          currency: parsedPrice?.currency ?? null,
          sizeLabel: parseSizeLabel(String(node.size || cleanTitle)),
          condition: parseCondition(String(node.condition || cleanTitle)),
        });
        if (out.length >= limit) return;
      }
    }
  }

  for (const key of Object.keys(node)) {
    const val = node[key];
    if (val && typeof val === "object") {
      collectHydratedProducts(val, baseUrl, storeLabel, out, seen, limit, depth + 1, visited);
      if (out.length >= limit) return;
    }
  }
}

/**
 * extracts product listings from Shopify's instant `/search/suggest.json` payload.
 */
export function extractShopifySuggestItems(payload, originUrl, storeLabel = "store", limit = 20) {
  const products = payload?.resources?.results?.products;
  if (!Array.isArray(products) || !products.length) return [];
  const results = [];
  const seen = new Set();
  for (const item of products) {
    if (results.length >= limit) break;
    const title = decodeHtmlEntities(String(item?.title || "").replace(/\s+/g, " ").trim());
    const url = resolveCandidateUrl(item?.url || (item?.handle ? `/products/${item.handle}` : ""), originUrl);
    const imageUrl = firstValidImage(item?.featured_image?.url || item?.image, originUrl);
    if (!title || title.length < 3 || !url || !imageUrl) continue;
    const key = url.split("#")[0];
    if (seen.has(key)) continue;
    seen.add(key);

    const parsedPrice = typeof item?.price === "string"
      ? parsePrice(item.price)
      : (typeof item?.price === "number" && item.price > 0 ? { amount: Number(item.price.toFixed(2)), currency: "eur" } : null);
    results.push({
      title,
      url,
      imageUrl,
      store: String(storeLabel || "store").toLowerCase(),
      priceText: parsedPrice ? formatMoney(parsedPrice.amount, parsedPrice.currency) : "",
      priceValue: parsedPrice?.amount ?? null,
      currency: parsedPrice?.currency ?? null,
      sizeLabel: parseSizeLabel(title),
      condition: "new",
    });
  }
  return results;
}

const HTML_TITLE_TAG_RE = /<title[^>]*>([\s\S]*?)<\/title>/i;
const HTML_JSONLD_RE = /<script[^>]+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
const HTML_NEXT_DATA_RE = /<script[^>]+id=["']__NEXT_DATA__["'][^>]*>([\s\S]*?)<\/script>/i;
const HTML_ANCHOR_CARD_RE = /<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]{15,1800}?)<\/a>/gi;
const HTML_IMG_SRC_RE = /<img\b[^>]+(?:src|data-src)=["']([^"']+)["'][^>]*>/i;
const HTML_IMG_ALT_RE = /<img\b[^>]+alt=["']([^"']{3,140})["'][^>]*>/i;
const HTML_PRICE_INLINE_RE = /(?:€|\$|£)\s?\d{1,5}(?:[.,]\d{1,2})?|\d{1,5}(?:[.,]\d{1,2})?\s?(?:€|\$|£|eur|usd|gbp)\b/i;

/**
 * pure zero-DOM SSR HTML search listing extractor (JSON-LD -> __NEXT_DATA__ -> anchor cards)
 * with honest CAPTCHA/login gate detection for tier-1 direct fetch speed.
 */
export function extractSearchListingsFromHtml(html, baseUrl, storeLabel = "store", limit = 20) {
  const source = String(html || "");
  if (!source) return { items: [], gate: null };

  const store = String(storeLabel || detectStoreFromHost(baseUrl)).toLowerCase();
  const titleMatch = HTML_TITLE_TAG_RE.exec(source.slice(0, 12000));
  const pageTitle = titleMatch ? decodeHtmlEntities(titleMatch[1].replace(/\s+/g, " ").trim()) : "";

  const items = [];
  const seen = new Set();

  // 1. Structured JSON-LD Product / ItemList
  HTML_JSONLD_RE.lastIndex = 0;
  let match;
  while ((match = HTML_JSONLD_RE.exec(source)) !== null && items.length < limit) {
    try {
      const parsed = JSON.parse(match[1].trim());
      collectJsonLdProducts(parsed, baseUrl, store, items, seen, limit);
    } catch {
      // ignore malformed json-ld blocks
    }
  }

  // 2. Next.js SSR hydrated payload (#__NEXT_DATA__)
  if (items.length < Math.min(limit, 4)) {
    const nextMatch = HTML_NEXT_DATA_RE.exec(source);
    if (nextMatch?.[1]) {
      try {
        const parsed = JSON.parse(nextMatch[1]);
        collectHydratedProducts(parsed?.props || parsed, baseUrl, store, items, seen, limit);
      } catch {
        // ignore invalid __NEXT_DATA__
      }
    }
  }

  // 3. Lightweight SSR anchor product cards (requires product image + title + price)
  if (items.length < Math.min(limit, 4)) {
    const scanSlice = source.slice(0, 350_000);
    HTML_ANCHOR_CARD_RE.lastIndex = 0;
    while ((match = HTML_ANCHOR_CARD_RE.exec(scanSlice)) !== null && items.length < limit) {
      const href = resolveCandidateUrl(match[1], baseUrl);
      if (!href || /\/(cart|checkout|login|signin|account|help|privacy|terms)\b/i.test(href)) continue;
      const body = match[2];
      const imgMatch = HTML_IMG_SRC_RE.exec(body);
      if (!imgMatch) continue;
      const imageUrl = resolveCandidateUrl(imgMatch[1], baseUrl);
      if (!imageUrl || /(?:logo|icon|sprite|avatar|badge|pixel|1x1)/i.test(imageUrl)) continue;

      const textOnly = decodeHtmlEntities(body.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim());
      const priceMatch = HTML_PRICE_INLINE_RE.exec(textOnly);
      if (!priceMatch) continue;
      const parsedPrice = parsePrice(priceMatch[0]);
      if (!parsedPrice) continue;

      const altMatch = HTML_IMG_ALT_RE.exec(body);
      const rawTitle = decodeHtmlEntities((altMatch?.[1] || textOnly.replace(priceMatch[0], "")).replace(/\s+/g, " ").trim());
      if (rawTitle.length < 3 || rawTitle.length > 150) continue;

      const key = href.split("#")[0];
      if (seen.has(key)) continue;
      seen.add(key);

      items.push({
        title: rawTitle,
        url: href,
        imageUrl,
        store,
        priceText: formatMoney(parsedPrice.amount, parsedPrice.currency),
        priceValue: parsedPrice.amount,
        currency: parsedPrice.currency,
        sizeLabel: parseSizeLabel(textOnly),
        condition: parseCondition(textOnly),
      });
    }
  }

  const textSample = source
    .slice(0, 24_000)
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .slice(0, 4000);
  const hasCaptchaFrame = /challenges\.cloudflare\.com|cf-turnstile|g-recaptcha|hcaptcha\.com|px-captcha/i.test(source.slice(0, 40_000));
  const hasPasswordField = /<input[^>]+type=["']password["']/i.test(source.slice(0, 40_000));

  const gate = detectPageGate({
    url: baseUrl,
    title: pageTitle,
    text: textSample,
    hasPasswordField,
    hasCaptchaFrame,
    itemCount: items.length,
  });

  return { items, gate };
}

// ---------------------------------------------------------------------------
// BM25 + diacritic/stem normalization + bigram fuzzy fashion ranking
// ---------------------------------------------------------------------------

const SEARCH_STOPWORDS = new Set(["the", "and", "for", "with", "les", "des", "une", "pour", "avec"]);

function foldDiacritics(raw) {
  return String(raw || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();
}

function stemToken(token) {
  if (token.length > 4 && token.endsWith("ies")) return `${token.slice(0, -3)}y`;
  if (token.length > 4 && token.endsWith("es") && /(sh|ch|x|z|s)es$/.test(token)) return token.slice(0, -2);
  if (token.length > 3 && token.endsWith("s") && !token.endsWith("ss") && !token.endsWith("us")) return token.slice(0, -1);
  return token;
}

export function normalizeSearchTokens(raw) {
  const folded = foldDiacritics(raw)
    .replace(/t[\s-]+shirts?/g, "tshirt")
    .replace(/long[\s-]+sleeves?/g, "longsleeve")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
  if (!folded) return [];
  return folded
    .split(/\s+/)
    .map(stemToken)
    .filter((token) => token.length >= 2 && !SEARCH_STOPWORDS.has(token));
}

export function bigramDiceSimilarity(a, b) {
  const left = foldDiacritics(a).replace(/[^a-z0-9]/g, "");
  const right = foldDiacritics(b).replace(/[^a-z0-9]/g, "");
  if (!left || !right) return 0;
  if (left === right) return 1;
  if (left.length < 2 || right.length < 2) return 0;
  const counts = new Map();
  for (let i = 0; i < left.length - 1; i += 1) {
    const bg = left.slice(i, i + 2);
    counts.set(bg, (counts.get(bg) || 0) + 1);
  }
  let matches = 0;
  for (let i = 0; i < right.length - 1; i += 1) {
    const bg = right.slice(i, i + 2);
    const rem = counts.get(bg) || 0;
    if (rem > 0) {
      counts.set(bg, rem - 1);
      matches += 1;
    }
  }
  return (2 * matches) / (left.length - 1 + (right.length - 1));
}

/**
 * deduplicates, budget-filters, and ranks scraped multi-store results using
 * BM25 IDF-weighted token matching + exact-phrase boost + bigram typo tolerance.
 * prices are normalized into `options.currency` so `$420` vs `385€` compare honestly,
 * and the cheapest priced listing is tagged `isLowest`.
 */
export function filterAndRankHuntResults(items, options = {}) {
  const targetCurrency = normalizeCurrency(options.currency, "eur");
  const maxPrice = typeof options.maxPrice === "number" && Number.isFinite(options.maxPrice) && options.maxPrice > 0
    ? options.maxPrice
    : null;
  const referencePrice = typeof options.referencePrice === "number" && Number.isFinite(options.referencePrice) && options.referencePrice > 0
    ? options.referencePrice
    : null;
  const wantedSize = String(options.size || "").trim().toLowerCase();
  const limit = Number.isInteger(options.limit) && options.limit > 0 ? options.limit : 18;
  const queryFolded = foldDiacritics(options.query || "").replace(/\s+/g, " ").trim();
  const queryTokens = normalizeSearchTokens(options.query || "");

  const seenUrls = new Set();
  const normalized = [];

  for (const raw of Array.isArray(items) ? items : []) {
    const url = safeExternalHttpUrl(String(raw?.url || "").trim());
    const title = String(raw?.title || "").replace(/\s+/g, " ").trim().toLowerCase();
    const imageUrl = safeExternalHttpUrl(String(raw?.imageUrl || "").trim());
    if (!url || !title || !imageUrl) continue;

    const dedupeKey = url.split("#")[0];
    if (seenUrls.has(dedupeKey)) continue;
    seenUrls.add(dedupeKey);

    const parsedPrice = typeof raw.priceValue === "number" && Number.isFinite(raw.priceValue)
      ? { amount: raw.priceValue, currency: normalizeCurrency(raw.currency) }
      : parsePrice(raw.priceText || "");
    const normalizedPrice = parsedPrice ? convertPrice(parsedPrice.amount, parsedPrice.currency, targetCurrency) : null;

    if (maxPrice && normalizedPrice != null && normalizedPrice > maxPrice) continue;

    const sizeLabel = String(raw.sizeLabel || "").trim().toLowerCase();
    const sizeMatches = Boolean(wantedSize && sizeLabel && sizesMatch(wantedSize, sizeLabel));
    if (options.strictSize && wantedSize && sizeLabel && !sizeMatches) continue;

    const titleFolded = foldDiacritics(title);
    const titleTokens = normalizeSearchTokens(title);

    normalized.push({
      title,
      url,
      imageUrl,
      store: String(raw.store || "store").toLowerCase(),
      priceText: raw.priceText ? String(raw.priceText).trim().toLowerCase() : (parsedPrice ? formatMoney(parsedPrice.amount, parsedPrice.currency) : ""),
      priceValue: parsedPrice?.amount ?? null,
      currency: parsedPrice?.currency ?? null,
      normalizedPrice,
      normalizedCurrency: targetCurrency,
      sizeLabel,
      condition: String(raw.condition || "").trim().toLowerCase(),
      savings: referencePrice != null && normalizedPrice != null ? Number((referencePrice - normalizedPrice).toFixed(2)) : null,
      isLowest: false,
      relevance: 0,
      _titleFolded: titleFolded,
      _titleTokens: titleTokens,
      _sizeMatches: sizeMatches,
    });
  }

  // Compute corpus-level BM25 IDF weights across all candidate listings
  const docCount = normalized.length;
  const avgDocLen = docCount > 0
    ? normalized.reduce((sum, doc) => sum + Math.max(1, doc._titleTokens.length), 0) / docCount
    : 1;
  const docFreq = new Map();
  for (const qToken of queryTokens) {
    let df = 0;
    for (const doc of normalized) {
      if (doc._titleTokens.some((t) => t === qToken || t.startsWith(qToken) || (qToken.length >= 4 && bigramDiceSimilarity(t, qToken) >= 0.72))) {
        df += 1;
      }
    }
    docFreq.set(qToken, df);
  }

  const K1 = 1.2;
  const B = 0.6;
  for (const doc of normalized) {
    let score = 0;
    const dl = Math.max(1, doc._titleTokens.length);
    for (const qToken of queryTokens) {
      let tf = 0;
      for (const dToken of doc._titleTokens) {
        if (dToken === qToken) {
          tf += 1;
        } else if (dToken.startsWith(qToken) || qToken.startsWith(dToken)) {
          tf += 0.85;
        } else if (qToken.length >= 4 && dToken.length >= 4) {
          const sim = bigramDiceSimilarity(dToken, qToken);
          if (sim >= 0.72) tf += sim * 0.75;
        }
      }
      if (tf > 0) {
        const df = docFreq.get(qToken) || 0;
        const idf = Math.log(1 + (docCount - df + 0.5) / (df + 0.5));
        score += idf * ((tf * (K1 + 1)) / (tf + K1 * (1 - B + B * (dl / avgDocLen))));
      }
    }
    if (queryFolded.length >= 4 && doc._titleFolded.includes(queryFolded)) {
      score += 1.5;
    }
    if (doc._sizeMatches) {
      score += 0.9;
    }
    doc.relevance = Number(score.toFixed(4));
  }

  normalized.sort((a, b) => {
    // Treat near-identical relevance (within 0.05) as a tie so cheaper listing wins cleanly
    if (Math.abs(b.relevance - a.relevance) > 0.05) return b.relevance - a.relevance;
    if (a.normalizedPrice != null && b.normalizedPrice != null) return a.normalizedPrice - b.normalizedPrice;
    if (a.normalizedPrice != null) return -1;
    if (b.normalizedPrice != null) return 1;
    return 0;
  });

  const ranked = normalized.slice(0, limit).map(({ _titleFolded, _titleTokens, _sizeMatches, ...clean }) => clean);
  const priced = ranked.filter((item) => item.normalizedPrice != null);
  if (priced.length >= 2) {
    const cheapest = priced.reduce((best, item) => (item.normalizedPrice < best.normalizedPrice ? item : best));
    cheapest.isLowest = true;
  }
  return ranked;
}
