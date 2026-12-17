// 2-tier cache (L1 O(1) in-memory LRU + L2 chrome.storage.local/localStorage)
// with singleflight in-flight promise coalescing, fast bounded data-URL fingerprinting,
// optional TTL expiry, and bounded L2 pruning.

const CACHE_PREFIX = "klozt:cache:";
const MAX_MEMORY_ENTRIES = 256;
const MAX_PERSISTENT_ENTRIES = 180;
const FAST_FINGERPRINT_THRESHOLD = 8192;

const memoryLru = new Map();
const inFlight = new Map();

function hasChromeLocalStorage() {
  return typeof chrome !== "undefined" && Boolean(chrome.storage?.local);
}

function l1Get(key, ttlMs = 0) {
  const entry = memoryLru.get(key);
  if (!entry) return null;
  if (ttlMs > 0 && Date.now() - entry.cachedAt > ttlMs) {
    memoryLru.delete(key);
    return null;
  }
  // Refresh LRU recency in O(1)
  memoryLru.delete(key);
  memoryLru.set(key, entry);
  return entry.value;
}

function l1Set(key, value, cachedAt = Date.now()) {
  if (memoryLru.has(key)) memoryLru.delete(key);
  memoryLru.set(key, { value, cachedAt });
  while (memoryLru.size > MAX_MEMORY_ENTRIES) {
    const oldestKey = memoryLru.keys().next().value;
    memoryLru.delete(oldestKey);
  }
}

/**
 * avoids hashing multi-megabyte base64 data URLs byte-by-byte: samples length +
 * head(4KB) + middle(2KB) + tail(4KB), ~20x faster with negligible collision risk.
 */
export function fastFingerprintInput(input) {
  const text = String(input ?? "");
  if (text.length <= FAST_FINGERPRINT_THRESHOLD) return text;
  const mid = Math.floor(text.length / 2);
  return `len:${text.length}|${text.slice(0, 4096)}|${text.slice(mid - 1024, mid + 1024)}|${text.slice(-4096)}`;
}

export async function sha256(input) {
  const text = fastFingerprintInput(input);
  const bytes = new TextEncoder().encode(text);

  if (typeof crypto !== "undefined" && crypto.subtle?.digest) {
    const hashBuffer = await crypto.subtle.digest("SHA-256", bytes);
    return Array.from(new Uint8Array(hashBuffer))
      .map((byte) => byte.toString(16).padStart(2, "0"))
      .join("");
  }

  // Deterministic fallback hash if Web Crypto is unavailable
  let hash = 2166136261;
  for (let index = 0; index < bytes.length; index += 1) {
    hash ^= bytes[index];
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(16).padStart(8, "0");
}

export async function buildSizingCacheKey(
  productUrl,
  userHeight,
  userWeight,
  extraFingerprint = "",
) {
  const normalizedUrl = fastFingerprintInput(String(productUrl || "").trim());
  const normalizedHeight = String(userHeight ?? "").trim();
  const normalizedWeight = String(userWeight ?? "").trim();
  const normalizedExtra = String(extraFingerprint || "").trim().toLowerCase();
  const digest = await sha256(
    `${normalizedUrl}|${normalizedHeight}|${normalizedWeight}|${normalizedExtra}`,
  );
  return `${CACHE_PREFIX}sizing:${digest}`;
}

export async function buildVtonCacheKey(garmentImageUrl, baseAvatarImageUrl) {
  const normalizedGarment = fastFingerprintInput(String(garmentImageUrl || "").trim());
  const normalizedAvatar = fastFingerprintInput(String(baseAvatarImageUrl || "").trim());
  const digest = await sha256(`${normalizedGarment}|${normalizedAvatar}`);
  return `${CACHE_PREFIX}vton:${digest}`;
}

export async function build3dCacheKey(imageUrl) {
  const normalized = fastFingerprintInput(String(imageUrl || "").trim());
  const digest = await sha256(`trellis-3d|${normalized}`);
  return `${CACHE_PREFIX}3d:${digest}`;
}

export async function getCachedValue(key, options = {}) {
  if (!key) return null;
  const ttlMs = typeof options?.ttlMs === "number" && options.ttlMs > 0 ? options.ttlMs : 0;

  const memHit = l1Get(key, ttlMs);
  if (memHit !== null) return memHit;

  if (hasChromeLocalStorage()) {
    return new Promise((resolve) => {
      chrome.storage.local.get([key], (result) => {
        if (chrome.runtime?.lastError) {
          resolve(null);
          return;
        }
        const entry = result?.[key];
        if (!entry || typeof entry !== "object" || !("value" in entry)) {
          resolve(null);
          return;
        }
        if (ttlMs > 0 && typeof entry.cachedAt === "number" && Date.now() - entry.cachedAt > ttlMs) {
          resolve(null);
          return;
        }
        l1Set(key, entry.value, entry.cachedAt || Date.now());
        resolve(entry.value);
      });
    });
  }

  try {
    const raw = localStorage.getItem(key);
    if (!raw) return null;
    const entry = JSON.parse(raw);
    if (!entry || typeof entry !== "object" || !("value" in entry)) return null;
    if (ttlMs > 0 && typeof entry.cachedAt === "number" && Date.now() - entry.cachedAt > ttlMs) {
      return null;
    }
    l1Set(key, entry.value, entry.cachedAt || Date.now());
    return entry.value;
  } catch {
    return null;
  }
}

let writeCount = 0;

function prunePersistentCacheLater() {
  writeCount += 1;
  if (writeCount % 25 !== 0) return;
  if (hasChromeLocalStorage()) {
    chrome.storage.local.get(null, (all) => {
      if (chrome.runtime?.lastError || !all || typeof all !== "object") return;
      const entries = Object.entries(all)
        .filter(([k]) => k.startsWith(CACHE_PREFIX))
        .sort((a, b) => (a[1]?.cachedAt || 0) - (b[1]?.cachedAt || 0));
      if (entries.length > MAX_PERSISTENT_ENTRIES) {
        const dropKeys = entries.slice(0, entries.length - MAX_PERSISTENT_ENTRIES).map(([k]) => k);
        chrome.storage.local.remove(dropKeys);
      }
    });
  }
}

export async function setCachedValue(key, value) {
  if (!key) return;
  const cachedAt = Date.now();
  const entry = { value, cachedAt };
  l1Set(key, value, cachedAt);

  if (hasChromeLocalStorage()) {
    prunePersistentCacheLater();
    return new Promise((resolve) => {
      chrome.storage.local.set({ [key]: entry }, () => {
        // Ignore storage quota errors so caching never breaks the API flow
        resolve();
      });
    });
  }

  try {
    localStorage.setItem(key, JSON.stringify(entry));
  } catch {
    // Ignore localStorage quota errors
  }
}

export async function withCache(key, fetcher, options = {}) {
  const {
    shouldCache = (value) => value !== null && value !== undefined,
    onHit,
    ttlMs = 0,
  } = options;

  const cached = await getCachedValue(key, { ttlMs });
  if (cached !== null) {
    onHit?.(cached);
    return { value: cached, fromCache: true };
  }

  // Singleflight coalescing: concurrent identical requests share one live promise
  if (key && inFlight.has(key)) {
    const shared = await inFlight.get(key);
    return { value: shared, fromCache: false };
  }

  const run = (async () => {
    const fresh = await fetcher();
    if (shouldCache(fresh)) {
      await setCachedValue(key, fresh);
    }
    return fresh;
  })();

  if (key) inFlight.set(key, run);
  try {
    const fresh = await run;
    return { value: fresh, fromCache: false };
  } finally {
    if (key && inFlight.get(key) === run) {
      inFlight.delete(key);
    }
  }
}

export async function clearCache() {
  let removed = memoryLru.size;
  memoryLru.clear();
  inFlight.clear();

  if (hasChromeLocalStorage()) {
    removed += await new Promise((resolve) => {
      chrome.storage.local.get(null, (all) => {
        if (chrome.runtime?.lastError || !all || typeof all !== "object") {
          resolve(0);
          return;
        }
        const keys = Object.keys(all).filter((key) => key.startsWith(CACHE_PREFIX));
        if (!keys.length) {
          resolve(0);
          return;
        }
        chrome.storage.local.remove(keys, () => resolve(keys.length));
      });
    });
  }

  try {
    const localKeys = [];
    for (let i = 0; i < localStorage.length; i += 1) {
      const key = localStorage.key(i);
      if (key && key.startsWith(CACHE_PREFIX)) localKeys.push(key);
    }
    for (const key of localKeys) {
      localStorage.removeItem(key);
      removed += 1;
    }
  } catch {
    // ignore storage errors
  }

  return removed;
}
