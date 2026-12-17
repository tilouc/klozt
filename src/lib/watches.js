// autonomous drop-watch model, diff engine, and storage helpers for klozt.
// pure logic stays DOM- and chrome-free so every rule is unit-tested directly.

import {
  convertPrice,
  DEFAULT_STORES,
  isSafeCustomStoreTemplate,
  normalizeCurrency,
  sizesMatch,
  VALID_STORE_IDS,
} from "./hunter.js";
import { safeExternalHttpUrl } from "./url-safety.js";

export const WATCHES_STORAGE_KEY = "klozt:watches";
export const WATCH_ALARM_NAME = "klozt-watch-tick";
export const VALID_WATCH_INTERVALS = [30, 120, 360];
export const DEFAULT_WATCH_INTERVAL = 120;
export const MAX_WATCHES = 12;
export const MAX_DROPS_PER_WATCH = 20;
export const MAX_SEEN_URLS = 120;
export const MIN_WATCH_COOLDOWN_MS = 60 * 1000;

function generateWatchId() {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return `w_${crypto.randomUUID().slice(0, 12)}`;
  }
  return `w_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

function sanitizeStoreEntry(entry) {
  if (typeof entry === "string") {
    const id = entry.trim().toLowerCase();
    return VALID_STORE_IDS.has(id) ? id : null;
  }
  if (entry && typeof entry === "object") {
    const id = String(entry.id || "").trim().toLowerCase();
    const label = String(entry.label || id).trim().toLowerCase();
    if (VALID_STORE_IDS.has(id)) return id;
    if (typeof entry.searchUrlTemplate === "string" && isSafeCustomStoreTemplate(entry.searchUrlTemplate)) {
      return { id: id || `custom:${label}`, label: label || "store", searchUrlTemplate: entry.searchUrlTemplate.trim(), custom: true };
    }
  }
  return null;
}

export function sanitizeWatchStores(stores) {
  const list = Array.isArray(stores) ? stores : [];
  const seen = new Set();
  const clean = [];
  for (const entry of list) {
    const normalized = sanitizeStoreEntry(entry);
    if (!normalized) continue;
    const key = typeof normalized === "string" ? normalized : normalized.id;
    if (seen.has(key)) continue;
    seen.add(key);
    clean.push(normalized);
    if (clean.length >= 6) break;
  }
  return clean.length ? clean : DEFAULT_STORES.map((s) => s.id);
}

export function normalizeWatchInterval(minutes) {
  const num = Number(minutes);
  return VALID_WATCH_INTERVALS.includes(num) ? num : DEFAULT_WATCH_INTERVAL;
}

export function createWatch(input = {}, now = Date.now()) {
  const query = String(input.query || "").replace(/\s+/g, " ").trim().toLowerCase();
  if (!query) return null;

  const rawMax = input.maxPrice === "" || input.maxPrice == null ? null : Number(input.maxPrice);
  const maxPrice = Number.isFinite(rawMax) && rawMax > 0 ? Number(rawMax.toFixed(2)) : null;

  return {
    id: String(input.id || generateWatchId()),
    query,
    size: String(input.size || "").replace(/\s+/g, " ").trim().toLowerCase(),
    maxPrice,
    currency: normalizeCurrency(input.currency, "eur"),
    stores: sanitizeWatchStores(input.stores),
    intervalMinutes: normalizeWatchInterval(input.intervalMinutes),
    active: input.active !== false,
    createdAt: Number.isFinite(input.createdAt) ? input.createdAt : now,
    lastRunAt: Number.isFinite(input.lastRunAt) ? input.lastRunAt : null,
    seenUrls: Array.isArray(input.seenUrls) ? input.seenUrls.slice(0, MAX_SEEN_URLS) : [],
    seenPrices: input.seenPrices && typeof input.seenPrices === "object" ? { ...input.seenPrices } : {},
    drops: Array.isArray(input.drops) ? input.drops.slice(0, MAX_DROPS_PER_WATCH) : [],
    unreadCount: Number.isInteger(input.unreadCount) && input.unreadCount > 0 ? input.unreadCount : 0,
    lowestPrice: typeof input.lowestPrice === "number" && Number.isFinite(input.lowestPrice) ? input.lowestPrice : null,
    lastStoreStats: Array.isArray(input.lastStoreStats) ? input.lastStoreStats : [],
  };
}

export function sanitizeWatch(raw) {
  if (!raw || typeof raw !== "object") return null;
  return createWatch(raw, Number.isFinite(raw.createdAt) ? raw.createdAt : Date.now());
}

export function isWatchDue(watch, now = Date.now()) {
  if (!watch || !watch.active) return false;
  if (!watch.lastRunAt) return true;
  const elapsed = now - watch.lastRunAt;
  if (elapsed < MIN_WATCH_COOLDOWN_MS) return false;
  return elapsed >= normalizeWatchInterval(watch.intervalMinutes) * 60 * 1000;
}

function canonicalListingUrl(url) {
  const safe = safeExternalHttpUrl(String(url || "").trim());
  return safe ? safe.split("#")[0] : "";
}

/**
 * diffs newly scraped listings against a watch's previously seen listings and prices.
 * only surfaces genuinely new items (within budget/size) or real price drops (>= 1 unit),
 * preventing duplicate alert spam across runs.
 */
export function diffWatchFindings(watch, items, now = Date.now()) {
  const targetCurrency = normalizeCurrency(watch?.currency, "eur");
  const maxPrice = typeof watch?.maxPrice === "number" && Number.isFinite(watch.maxPrice) && watch.maxPrice > 0
    ? watch.maxPrice
    : null;
  const wantedSize = String(watch?.size || "").trim().toLowerCase();

  const seenOrder = Array.isArray(watch?.seenUrls) ? [...watch.seenUrls] : [];
  const seenSet = new Set(seenOrder);
  const nextSeenPrices = { ...(watch?.seenPrices || {}) };
  const newDrops = [];

  let lowestPrice = typeof watch?.lowestPrice === "number" && Number.isFinite(watch.lowestPrice)
    ? watch.lowestPrice
    : null;

  for (const raw of Array.isArray(items) ? items : []) {
    const url = canonicalListingUrl(raw?.url);
    if (!url) continue;

    const normalizedPrice = typeof raw.normalizedPrice === "number" && Number.isFinite(raw.normalizedPrice)
      ? raw.normalizedPrice
      : (typeof raw.priceValue === "number" && Number.isFinite(raw.priceValue)
          ? convertPrice(raw.priceValue, raw.currency || targetCurrency, targetCurrency)
          : null);

    if (maxPrice != null && normalizedPrice != null && normalizedPrice > maxPrice) {
      continue;
    }

    const sizeLabel = String(raw.sizeLabel || "").trim().toLowerCase();
    if (wantedSize && sizeLabel && !sizesMatch(wantedSize, sizeLabel)) {
      continue;
    }

    if (normalizedPrice != null && (lowestPrice == null || normalizedPrice < lowestPrice)) {
      lowestPrice = normalizedPrice;
    }

    const wasSeen = seenSet.has(url);
    const prevPrice = typeof nextSeenPrices[url] === "number" && Number.isFinite(nextSeenPrices[url])
      ? nextSeenPrices[url]
      : null;

    if (!wasSeen) {
      seenSet.add(url);
      seenOrder.unshift(url);
      if (normalizedPrice != null) nextSeenPrices[url] = normalizedPrice;

      newDrops.push({
        id: `${watch.id}:${url}`,
        watchId: watch.id,
        watchQuery: watch.query,
        kind: "new",
        title: String(raw.title || "").trim().toLowerCase(),
        url,
        imageUrl: String(raw.imageUrl || "").trim(),
        store: String(raw.store || "store").toLowerCase(),
        priceText: String(raw.priceText || "").trim().toLowerCase(),
        priceValue: typeof raw.priceValue === "number" ? raw.priceValue : null,
        currency: raw.currency ? normalizeCurrency(raw.currency) : null,
        normalizedPrice,
        normalizedCurrency: targetCurrency,
        sizeLabel,
        condition: String(raw.condition || "").trim().toLowerCase(),
        previousPrice: null,
        priceDrop: null,
        foundAt: now,
      });
    } else if (prevPrice != null && normalizedPrice != null && prevPrice - normalizedPrice >= 1) {
      const priceDrop = Number((prevPrice - normalizedPrice).toFixed(2));
      nextSeenPrices[url] = normalizedPrice;
      newDrops.push({
        id: `${watch.id}:${url}`,
        watchId: watch.id,
        watchQuery: watch.query,
        kind: "price_drop",
        title: String(raw.title || "").trim().toLowerCase(),
        url,
        imageUrl: String(raw.imageUrl || "").trim(),
        store: String(raw.store || "store").toLowerCase(),
        priceText: String(raw.priceText || "").trim().toLowerCase(),
        priceValue: typeof raw.priceValue === "number" ? raw.priceValue : null,
        currency: raw.currency ? normalizeCurrency(raw.currency) : null,
        normalizedPrice,
        normalizedCurrency: targetCurrency,
        sizeLabel,
        condition: String(raw.condition || "").trim().toLowerCase(),
        previousPrice: prevPrice,
        priceDrop,
        foundAt: now,
      });
    } else if (normalizedPrice != null && prevPrice == null) {
      nextSeenPrices[url] = normalizedPrice;
    }
  }

  const nextSeenUrls = seenOrder.slice(0, MAX_SEEN_URLS);
  const keepSet = new Set(nextSeenUrls);
  for (const key of Object.keys(nextSeenPrices)) {
    if (!keepSet.has(key)) delete nextSeenPrices[key];
  }

  return {
    newDrops,
    nextSeenUrls,
    nextSeenPrices,
    lowestPrice,
  };
}

/**
 * applies a completed watch run to a watch record, merging new drops without duplicates.
 */
export function applyWatchRunResult(watch, { items = [], storeStats = [], now = Date.now() } = {}) {
  const { newDrops, nextSeenUrls, nextSeenPrices, lowestPrice } = diffWatchFindings(watch, items, now);

  const byUrl = new Map();
  for (const drop of newDrops) {
    byUrl.set(drop.url, drop);
  }
  for (const existing of Array.isArray(watch.drops) ? watch.drops : []) {
    if (!byUrl.has(existing.url)) {
      byUrl.set(existing.url, existing);
    }
  }

  const drops = [...byUrl.values()]
    .sort((a, b) => (b.foundAt || 0) - (a.foundAt || 0))
    .slice(0, MAX_DROPS_PER_WATCH);

  const updated = {
    ...watch,
    lastRunAt: now,
    seenUrls: nextSeenUrls,
    seenPrices: nextSeenPrices,
    drops,
    unreadCount: (watch.unreadCount || 0) + newDrops.length,
    lowestPrice,
    lastStoreStats: Array.isArray(storeStats) ? storeStats : [],
  };

  return { watch: updated, newDrops };
}

export function markWatchRead(watch) {
  if (!watch) return watch;
  return { ...watch, unreadCount: 0 };
}

export function getTotalUnreadDrops(watches) {
  return (Array.isArray(watches) ? watches : []).reduce(
    (sum, watch) => sum + (Number.isInteger(watch?.unreadCount) && watch.unreadCount > 0 ? watch.unreadCount : 0),
    0,
  );
}

export async function readWatches(storageArea = null) {
  const area = storageArea || (typeof chrome !== "undefined" ? chrome.storage?.local : null);
  if (area && typeof area.get === "function") {
    const res = await area.get(WATCHES_STORAGE_KEY).catch(() => ({}));
    const raw = res?.[WATCHES_STORAGE_KEY];
    return Array.isArray(raw) ? raw.map(sanitizeWatch).filter(Boolean).slice(0, MAX_WATCHES) : [];
  }
  try {
    const raw = localStorage.getItem(WATCHES_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.map(sanitizeWatch).filter(Boolean).slice(0, MAX_WATCHES) : [];
  } catch {
    return [];
  }
}

export async function writeWatches(watches, storageArea = null) {
  const clean = (Array.isArray(watches) ? watches : []).map(sanitizeWatch).filter(Boolean).slice(0, MAX_WATCHES);
  const area = storageArea || (typeof chrome !== "undefined" ? chrome.storage?.local : null);
  if (area && typeof area.set === "function") {
    await area.set({ [WATCHES_STORAGE_KEY]: clean }).catch(() => {});
  }
  try {
    if (typeof localStorage !== "undefined") {
      localStorage.setItem(WATCHES_STORAGE_KEY, JSON.stringify(clean));
    }
  } catch {
    // ignore in service worker
  }
  return clean;
}
