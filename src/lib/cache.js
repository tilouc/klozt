const CACHE_PREFIX = "klozt:cache:";

function hasChromeLocalStorage() {
  return typeof chrome !== "undefined" && Boolean(chrome.storage?.local);
}

export async function sha256(input) {
  const text = String(input ?? "");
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
  const normalizedUrl = String(productUrl || "").trim();
  const normalizedHeight = String(userHeight ?? "").trim();
  const normalizedWeight = String(userWeight ?? "").trim();
  const normalizedExtra = String(extraFingerprint || "").trim().toLowerCase();
  const digest = await sha256(
    `${normalizedUrl}|${normalizedHeight}|${normalizedWeight}|${normalizedExtra}`,
  );
  return `${CACHE_PREFIX}sizing:${digest}`;
}

export async function buildVtonCacheKey(garmentImageUrl, baseAvatarImageUrl) {
  const normalizedGarment = String(garmentImageUrl || "").trim();
  const normalizedAvatar = String(baseAvatarImageUrl || "").trim();
  const digest = await sha256(`${normalizedGarment}|${normalizedAvatar}`);
  return `${CACHE_PREFIX}vton:${digest}`;
}

export async function build3dCacheKey(imageUrl) {
  const normalized = String(imageUrl || "").trim();
  const digest = await sha256(`trellis-3d|${normalized}`);
  return `${CACHE_PREFIX}3d:${digest}`;
}

export async function getCachedValue(key) {
  if (!key) return null;

  if (hasChromeLocalStorage()) {
    return new Promise((resolve) => {
      chrome.storage.local.get([key], (result) => {
        if (chrome.runtime?.lastError) {
          resolve(null);
          return;
        }
        const entry = result?.[key];
        resolve(entry && typeof entry === "object" && "value" in entry ? entry.value : null);
      });
    });
  }

  try {
    const raw = localStorage.getItem(key);
    if (!raw) return null;
    const entry = JSON.parse(raw);
    return entry && typeof entry === "object" && "value" in entry ? entry.value : null;
  } catch {
    return null;
  }
}

export async function setCachedValue(key, value) {
  if (!key) return;
  const entry = { value, cachedAt: Date.now() };

  if (hasChromeLocalStorage()) {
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
  const { shouldCache = (value) => value !== null && value !== undefined, onHit } = options;

  const cached = await getCachedValue(key);
  if (cached !== null) {
    onHit?.(cached);
    return { value: cached, fromCache: true };
  }

  const fresh = await fetcher();
  if (shouldCache(fresh)) {
    await setCachedValue(key, fresh);
  }
  return { value: fresh, fromCache: false };
}

export async function clearCache() {
  let removed = 0;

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
