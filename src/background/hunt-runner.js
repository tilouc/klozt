// 2-tier hybrid multi-store search engine:
//  - tier 1: direct SSR HTML / JSON-LD / __NEXT_DATA__ / Shopify suggest.json fetch (0 tabs, ~150-450ms, up to 6 parallel)
//  - tier 2: adaptive background tab fallback (max 4 concurrent tabs, early DOM-ready injection, zero focus stealing)
//  - progressive partial streaming + 3-minute LRU search cache + fail-closed SSRF & gate enforcement

import {
  buildStoreSearchUrl,
  extractSearchListingsFromHtml,
  extractShopifySuggestItems,
  filterAndRankHuntResults,
  isSafeCustomStoreTemplate,
  MAX_PARALLEL_FAST_FETCHES,
  MAX_PARALLEL_STORE_TABS,
  MAX_SWEEP_STORES,
  normalizeCurrency,
  PRESET_STORES,
  VALID_STORE_IDS,
} from "../lib/hunter.js";
import { safePublicHttpsUrl } from "../lib/url-safety.js";
import { ensureContentInjected } from "./content-bridge.js";

let activeHunt = null;

const HUNT_CACHE_TTL_MS = 3 * 60 * 1000;
const MAX_HUNT_CACHE_ENTRIES = 24;
const FAST_FETCH_TIMEOUT_MS = 3200;
const TAB_INTERACTIVE_GRACE_MS = 1700;
const MAX_HTML_FETCH_BYTES = 1.5 * 1024 * 1024;
const huntResultCache = new Map();

export function isHuntActive() {
  return Boolean(activeHunt);
}

export function clearHuntCache() {
  huntResultCache.clear();
}

function buildHuntCacheKey({ query, stores, maxPrice, size, currency, limit, strictSize }) {
  const storeSig = stores.map((s) => `${s.id}:${s.searchUrlTemplate || ""}`).sort().join(",");
  return `${query.toLowerCase()}|${storeSig}|${maxPrice ?? ""}|${String(size || "").toLowerCase()}|${currency}|${limit}|${strictSize ? 1 : 0}`;
}

function getCachedHunt(key) {
  const entry = huntResultCache.get(key);
  if (!entry) return null;
  if (Date.now() - entry.at > HUNT_CACHE_TTL_MS) {
    huntResultCache.delete(key);
    return null;
  }
  // Refresh LRU order
  huntResultCache.delete(key);
  huntResultCache.set(key, entry);
  return entry.value;
}

function setCachedHunt(key, value) {
  if (!value?.ok || !Array.isArray(value.items) || !value.items.length) return;
  if (huntResultCache.has(key)) huntResultCache.delete(key);
  huntResultCache.set(key, { value, at: Date.now() });
  while (huntResultCache.size > MAX_HUNT_CACHE_ENTRIES) {
    const oldest = huntResultCache.keys().next().value;
    huntResultCache.delete(oldest);
  }
}

async function readBoundedText(response, maxBytes = MAX_HTML_FETCH_BYTES) {
  if (!response.body?.getReader) {
    const text = await response.text();
    return text.slice(0, maxBytes);
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder("utf-8", { fatal: false });
  let total = 0;
  let out = "";
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      total += value.byteLength;
      out += decoder.decode(value, { stream: true });
      if (total >= maxBytes) {
        await reader.cancel().catch(() => {});
        break;
      }
    }
    out += decoder.decode();
  } finally {
    reader.releaseLock();
  }
  return out;
}

async function tryShopifySuggestFetch(storeOrigin, cleanQuery, storeId, limit, abortSignal) {
  const suggestHref = safePublicHttpsUrl(
    `${storeOrigin}/search/suggest.json?q=${encodeURIComponent(cleanQuery)}&resources[type]=product&resources[limit]=${Math.min(limit, 20)}`,
  );
  if (!suggestHref) return [];
  try {
    const res = await fetch(suggestHref, {
      credentials: "omit",
      redirect: "follow",
      headers: { Accept: "application/json" },
      signal: abortSignal,
    });
    if (!res.ok) return [];
    if (res.url && !safePublicHttpsUrl(res.url)) return [];
    const ct = (res.headers.get("content-type") || "").toLowerCase();
    if (!ct.includes("json")) return [];
    const json = await res.json().catch(() => null);
    return extractShopifySuggestItems(json, storeOrigin, storeId, limit);
  } catch {
    return [];
  }
}

/**
 * Tier 1 fast-path: fetches search page HTML (and Shopify suggest.json for custom boutiques)
 * directly in the service worker with zero browser tab overhead (~150-450ms).
 * Returns `{ done, items, gate, url }` where `done: true` skips opening a tab.
 */
async function tryFastFetchStore(storeEntry, searchUrl, cleanQuery, perStoreLimit, isAborted) {
  const safeUrl = safePublicHttpsUrl(searchUrl);
  if (!safeUrl || isAborted()) return { done: false, items: [], gate: null, url: searchUrl };

  const storeId = storeEntry.label || storeEntry.id;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FAST_FETCH_TIMEOUT_MS);

  try {
    const parsedOrigin = new URL(safeUrl).origin;
    const shopifyPromise = storeEntry.searchUrlTemplate
      ? tryShopifySuggestFetch(parsedOrigin, cleanQuery, storeId, perStoreLimit, controller.signal)
      : Promise.resolve([]);

    const htmlPromise = (async () => {
      const res = await fetch(safeUrl, {
        credentials: "omit",
        redirect: "follow",
        headers: {
          Accept: "text/html,application/xhtml+xml;q=0.9,*/*;q=0.8",
        },
        signal: controller.signal,
      });
      if (isAborted()) return { items: [], gate: null, url: safeUrl, status: 0 };
      const finalUrl = res.url && safePublicHttpsUrl(res.url) ? res.url : safeUrl;
      if (res.url && !safePublicHttpsUrl(res.url)) {
        return { items: [], gate: "blocked", url: safeUrl, status: res.status };
      }
      const html = await readBoundedText(res, MAX_HTML_FETCH_BYTES);
      const extracted = extractSearchListingsFromHtml(html, finalUrl, storeId, perStoreLimit);
      return {
        items: extracted.items,
        gate: extracted.gate,
        url: finalUrl,
        status: res.status,
      };
    })().catch(() => ({ items: [], gate: null, url: safeUrl, status: 0 }));

    const [shopifyItems, htmlResult] = await Promise.all([shopifyPromise, htmlPromise]);
    if (isAborted()) return { done: false, items: [], gate: null, url: safeUrl };

    if (shopifyItems.length >= 2) {
      return { done: true, items: shopifyItems, gate: null, url: safeUrl };
    }
    if (htmlResult.items.length >= 2) {
      return { done: true, items: htmlResult.items, gate: null, url: htmlResult.url };
    }
    // Honest hard gate (CAPTCHA / login wall) on HTTP response: report without wasting a tab.
    // Note: some stores return 403 to credential-less fetch while working fine in user's Chrome session,
    // so only short-circuit on explicit login/captcha markers when status isn't a bare WAF 403.
    if (htmlResult.gate === "login") {
      return { done: true, items: [], gate: "login", url: htmlResult.url };
    }
    return {
      done: false,
      items: shopifyItems.length ? shopifyItems : htmlResult.items,
      gate: null,
      url: htmlResult.url,
    };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Waits for a background tab to either finish loading OR reach interactive readiness
 * (grace window after loading begins) so slow third-party ad trackers never block scraping.
 */
function waitForTabInteractive(tabId, timeoutMs = 8000, isAborted = () => false) {
  return new Promise((resolve) => {
    let done = false;
    let graceTimer = null;

    const finish = (ok) => {
      if (done) return;
      done = true;
      clearTimeout(hardTimer);
      if (graceTimer) clearTimeout(graceTimer);
      chrome.tabs.onUpdated.removeListener(onUpdated);
      chrome.tabs.onRemoved.removeListener(onRemoved);
      resolve(ok);
    };

    const scheduleEarlyGrace = () => {
      if (graceTimer || done) return;
      graceTimer = setTimeout(() => finish(true), TAB_INTERACTIVE_GRACE_MS);
    };

    const onUpdated = (id, info) => {
      if (id !== tabId) return;
      if (info.status === "complete") {
        finish(true);
      } else if (info.status === "loading" || info.title) {
        scheduleEarlyGrace();
      }
    };
    const onRemoved = (id) => {
      if (id === tabId) finish(false);
    };

    chrome.tabs.onUpdated.addListener(onUpdated);
    chrome.tabs.onRemoved.addListener(onRemoved);

    const hardTimer = setTimeout(() => finish(true), timeoutMs);

    void chrome.tabs.get(tabId).then((t) => {
      if (isAborted()) finish(false);
      else if (t?.status === "complete") finish(true);
      else if (t?.status === "loading") scheduleEarlyGrace();
    }).catch(() => finish(false));
  });
}

async function cleanupHuntTabs(tabIds) {
  const list = [...tabIds];
  if (!list.length) return;
  await Promise.all(list.map((id) => chrome.tabs.remove(id).catch(() => {})));
}

function normalizeTargetStores(stores) {
  // explicitly empty [] (or omitted) means "all stores"; a non-empty array with
  // only invalid/unsafe entries still fails closed with [] so SSRF tests reject it.
  const rawStores = Array.isArray(stores) && stores.length > 0 ? stores : PRESET_STORES;
  const seen = new Set();
  const normalized = [];
  for (const entry of rawStores) {
    let clean = null;
    if (typeof entry === "string" && VALID_STORE_IDS.has(entry.toLowerCase())) {
      const id = entry.toLowerCase();
      clean = { id, label: id };
    } else if (entry && typeof entry === "object") {
      const id = String(entry.id || "").toLowerCase();
      const label = String(entry.label || id).toLowerCase();
      if (VALID_STORE_IDS.has(id)) {
        clean = { id, label };
      } else if (typeof entry.searchUrlTemplate === "string" && isSafeCustomStoreTemplate(entry.searchUrlTemplate)) {
        clean = { id, label, searchUrlTemplate: entry.searchUrlTemplate.trim() };
      }
    }
    if (!clean || seen.has(clean.id)) continue;
    seen.add(clean.id);
    normalized.push(clean);
    if (normalized.length >= MAX_SWEEP_STORES) break;
  }
  return normalized;
}

function clampInt(value, fallback, min, max) {
  const num = Number(value);
  if (!Number.isFinite(num)) return fallback;
  return Math.max(min, Math.min(max, Math.round(num)));
}

export async function stopActiveHunt() {
  if (!activeHunt) return;
  const current = activeHunt;
  current.aborted = true;
  activeHunt = null;
  await cleanupHuntTabs(current.tabIds);
  chrome.runtime.sendMessage({
    action: "hunt_progress",
    phase: "cancelled",
    message: "search stopped and tabs closed.",
  }).catch(() => {});
}

export async function executeStoreSweep({
  query,
  stores,
  maxPrice,
  size,
  currency = "eur",
  limit = 18,
  referencePrice = null,
  strictSize = false,
  bypassCache = false,
  groupTitle = "klozt search",
  trackAsActiveHunt = true,
  broadcast = true,
}) {
  const cleanQuery = String(query || "").trim();
  if (!cleanQuery) {
    return { ok: false, error: "enter a garment search query first.", items: [], storeStats: [] };
  }

  const targetStores = normalizeTargetStores(stores);
  if (!targetStores.length) {
    return { ok: false, error: "pick at least one store to search.", items: [], storeStats: [] };
  }

  const resultLimit = clampInt(limit, 18, 6, 120);
  const perStoreLimit = clampInt(
    Math.ceil(resultLimit / Math.max(1, targetStores.length)) + 4,
    12,
    8,
    30,
  );
  const targetCurrency = normalizeCurrency(currency, "eur");

  const cacheKey = buildHuntCacheKey({
    query: cleanQuery,
    stores: targetStores,
    maxPrice,
    size,
    currency: targetCurrency,
    limit: resultLimit,
    strictSize,
  });

  if (!bypassCache && referencePrice == null) {
    const cached = getCachedHunt(cacheKey);
    if (cached) {
      if (broadcast) {
        chrome.runtime.sendMessage({
          action: "hunt_progress",
          phase: "done",
          message: `found ${cached.items.length} listings (cached).`,
          items: cached.items,
          storeStats: cached.storeStats,
        }).catch(() => {});
      }
      return { ...cached, cached: true };
    }
  }

  const hunt = { aborted: false, tabIds: new Set(), groupId: null };
  if (trackAsActiveHunt) {
    activeHunt = hunt;
  }

  const broadcastProgress = (phase, message, extra = {}) => {
    if (!broadcast) return;
    chrome.runtime.sendMessage({ action: "hunt_progress", phase, message, ...extra }).catch(() => {});
  };

  try {
    broadcastProgress("opening", `checking ${targetStores.length} stores...`);

    const collected = [];
    const storeStats = [];
    let completedCount = 0;

    const rankCollected = () =>
      filterAndRankHuntResults(collected, {
        query: cleanQuery,
        maxPrice,
        currency: targetCurrency,
        size,
        strictSize,
        referencePrice,
        limit: resultLimit,
      });

    const emitPartial = (latestStoreLabel) => {
      if (!broadcast || hunt.aborted) return;
      const partialItems = rankCollected();
      broadcastProgress(
        "partial",
        `${completedCount}/${targetStores.length} stores · ${partialItems.length} listings (${latestStoreLabel})...`,
        { items: partialItems, storeStats: [...storeStats] },
      );
    };

    // --- Tier 1: parallel lightweight direct fetch (0 tabs, ~150-450ms) ---
    const needsTabFallback = [];
    let fastCursor = 0;
    const fastWorkers = Math.min(MAX_PARALLEL_FAST_FETCHES, targetStores.length);

    await Promise.all(
      Array.from({ length: fastWorkers }, async () => {
        while (!hunt.aborted) {
          const index = fastCursor;
          fastCursor += 1;
          if (index >= targetStores.length) break;

          const storeEntry = targetStores[index];
          const storeId = storeEntry.label || storeEntry.id;
          const url = buildStoreSearchUrl(storeEntry, cleanQuery, { maxPrice, size });
          if (!url) continue;

          const fast = await tryFastFetchStore(
            storeEntry,
            url,
            cleanQuery,
            perStoreLimit,
            () => hunt.aborted,
          );
          if (hunt.aborted) return;

          if (fast.done) {
            completedCount += 1;
            if (fast.items.length > 0) {
              collected.push(...fast.items);
              storeStats.push({ store: storeId, count: fast.items.length, status: "ok", url: fast.url, fast: true });
            } else if (fast.gate) {
              storeStats.push({ store: storeId, count: 0, status: "needs_action", gate: fast.gate, url: fast.url });
            } else {
              storeStats.push({ store: storeId, count: 0, status: "empty", url: fast.url });
            }
            emitPartial(storeId);
          } else {
            if (fast.items.length > 0) {
              collected.push(...fast.items);
            }
            needsTabFallback.push({ storeEntry, storeId, url, seedCount: fast.items.length });
          }
        }
      }),
    );

    if (hunt.aborted) {
      return { ok: false, cancelled: true, items: [], storeStats };
    }

    // --- Tier 2: adaptive background tab fallback for JS-only SPAs ---
    if (needsTabFallback.length > 0) {
      const addTabToGroup = async (tabId) => {
        if (!chrome.tabs.group) return;
        try {
          if (hunt.groupId == null) {
            const groupId = await chrome.tabs.group({ tabIds: [tabId] });
            hunt.groupId = groupId;
            if (chrome.tabGroups?.update) {
              await chrome.tabGroups.update(groupId, {
                title: groupTitle,
                color: "blue",
                collapsed: !trackAsActiveHunt,
              }).catch(() => {});
            }
          } else {
            await chrome.tabs.group({ groupId: hunt.groupId, tabIds: [tabId] });
          }
        } catch {
          // tabGroups optional on non-tabbed windows
        }
      };

      const runStoreTab = async ({ storeId, url, seedCount }) => {
        if (hunt.aborted) return;
        let tabId = null;
        try {
          const tab = await chrome.tabs.create({ url, active: false });
          if (tab?.id == null) {
            completedCount += 1;
            storeStats.push({ store: storeId, count: seedCount, status: seedCount ? "ok" : "empty", url });
            emitPartial(storeId);
            return;
          }
          tabId = tab.id;
          hunt.tabIds.add(tabId);
          await addTabToGroup(tabId);

          const loaded = await waitForTabInteractive(tabId, 8000, () => hunt.aborted);
          if (!loaded || hunt.aborted) {
            completedCount += 1;
            storeStats.push({ store: storeId, count: seedCount, status: "cancelled", url });
            return;
          }

          const liveTab = await chrome.tabs.get(tabId).catch(() => null);
          if (!liveTab || hunt.aborted) return;
          const liveUrl = liveTab.url || url;

          const injected = await ensureContentInjected(liveTab);
          if (!injected || hunt.aborted) {
            completedCount += 1;
            storeStats.push({ store: storeId, count: seedCount, status: "needs_action", gate: "blocked", url: liveUrl });
            emitPartial(storeId);
            return;
          }

          broadcastProgress("scraping", `reading ${storeId}...`);
          const reply = await chrome.tabs
            .sendMessage(tabId, {
              action: "EXTRACT_SEARCH_RESULTS",
              store: storeId,
              limit: perStoreLimit,
              waitMs: 3600,
            })
            .catch(() => null);

          if (hunt.aborted) return;

          const found = Array.isArray(reply?.items) ? reply.items : [];
          const gate = reply?.gate || null;
          completedCount += 1;
          if (found.length > 0) {
            collected.push(...found);
            storeStats.push({ store: storeId, count: found.length, status: "ok", url: liveUrl });
          } else if (seedCount > 0) {
            storeStats.push({ store: storeId, count: seedCount, status: "ok", url: liveUrl });
          } else if (gate) {
            storeStats.push({ store: storeId, count: 0, status: "needs_action", gate, url: liveUrl });
          } else {
            storeStats.push({ store: storeId, count: 0, status: "empty", url: liveUrl });
          }
          emitPartial(storeId);
        } finally {
          if (tabId != null) {
            hunt.tabIds.delete(tabId);
            await chrome.tabs.remove(tabId).catch(() => {});
          }
        }
      };

      let tabCursor = 0;
      const workerCount = Math.min(MAX_PARALLEL_STORE_TABS, needsTabFallback.length);
      await Promise.all(
        Array.from({ length: workerCount }, async () => {
          while (!hunt.aborted) {
            const index = tabCursor;
            tabCursor += 1;
            if (index >= needsTabFallback.length) break;
            await runStoreTab(needsTabFallback[index]);
          }
        }),
      );
    }

    if (hunt.aborted) {
      return { ok: false, cancelled: true, items: [], storeStats };
    }

    const ranked = rankCollected();
    const finalResult = { ok: true, items: ranked, storeStats };
    if (referencePrice == null && ranked.length > 0) {
      setCachedHunt(cacheKey, finalResult);
    }
    broadcastProgress("done", `found ${ranked.length} listings across ${targetStores.length} stores.`, {
      items: ranked,
      storeStats,
    });

    return finalResult;
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message.toLowerCase() : "multi-store search failed.",
      items: [],
      storeStats: [],
    };
  } finally {
    await cleanupHuntTabs(hunt.tabIds);
    if (trackAsActiveHunt && activeHunt === hunt) activeHunt = null;
  }
}

export async function runMultiStoreHunt(params) {
  await stopActiveHunt();
  return executeStoreSweep({
    ...params,
    groupTitle: "klozt search",
    trackAsActiveHunt: true,
    broadcast: true,
  });
}
