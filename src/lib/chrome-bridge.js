// single owner of Chrome side-panel tab queries, content messaging, screenshot cropping,
// size-cell matching, and persisted custom store list.

import {
  DEFAULT_RESULTS_PER_PAGE,
  DEFAULT_STORES,
  sanitizeResultsPerPage,
  sanitizeStoreEntry,
} from "./hunter.js";
import { normalizeSizeToken } from "./spatial.js";

export const ADDED_STORES_KEY = "klozt:added-stores";
export const SEARCH_PREFS_KEY = "klozt:search-prefs";
const DEFAULT_STORE_IDS = new Set(DEFAULT_STORES.map((s) => s.id));
const INTERNAL_URL_RE = /^(chrome|chrome-extension|chrome-untrusted|devtools|edge|about|view-source):/i;
const EXTENSION_SELF_URL_RE = /^(chrome-extension|devtools):/i;

export function isRestrictedPageUrl(url) {
  if (!url || typeof url !== "string") return false;
  if (INTERNAL_URL_RE.test(url)) return true;
  if (
    url.startsWith("https://chromewebstore.google.com/")
    || url.startsWith("https://chrome.google.com/webstore")
  ) {
    return true;
  }
  return false;
}

export async function queryActiveTab() {
  if (typeof chrome === "undefined" || !chrome.tabs?.query) {
    throw new Error("chrome extension tabs api is unavailable in this environment.");
  }

  let [tab] = await chrome.tabs.query({ active: true, currentWindow: true });

  if (!tab?.id || EXTENSION_SELF_URL_RE.test(tab.url || "")) {
    const [lastFocused] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
    if (lastFocused?.id && !EXTENSION_SELF_URL_RE.test(lastFocused.url || "")) {
      tab = lastFocused;
    } else {
      const normalTabs = await chrome.tabs.query({ active: true, windowType: "normal" });
      const webTab = normalTabs.find((candidate) => {
        const u = candidate.pendingUrl || candidate.url || "";
        return /^https?:\/\//i.test(u) && !isRestrictedPageUrl(u);
      });
      if (webTab) tab = webTab;
    }
  }

  if (!tab?.id) throw new Error("no active tab found.");
  const effectiveUrl = tab.pendingUrl || tab.url || "";
  if (isRestrictedPageUrl(effectiveUrl)) {
    const err = new Error("open a store webpage first — browser internal pages cannot be scanned.");
    err.isInternalPage = true;
    throw err;
  }
  return tab;
}

const RECONNECTABLE_SEND_ERR_RE = /(receiving end does not exist|could not establish connection|message port closed)/i;

export async function sendToActiveTab(message) {
  const tab = await queryActiveTab();
  try {
    return { tab, response: await chrome.tabs.sendMessage(tab.id, message) };
  } catch (err) {
    if (!RECONNECTABLE_SEND_ERR_RE.test(String(err?.message || ""))) throw err;
    const ensured = await chrome.runtime
      .sendMessage({ action: "ensure_content", tabId: tab.id })
      .catch(() => ({ ok: false, reason: "runtime_error" }));
    if (!ensured?.ok) {
      if (ensured?.reason === "reload_extension") {
        throw new Error("reload klozt in chrome://extensions, then try again.");
      }
      if (ensured?.reason === "restricted") {
        const restrictedErr = new Error("open a store webpage first — browser internal pages cannot be scanned.");
        restrictedErr.isInternalPage = true;
        throw restrictedErr;
      }
      throw new Error(ensured?.error || "could not connect to this tab. refresh the page and try again.");
    }
    return { tab, response: await chrome.tabs.sendMessage(tab.id, message) };
  }
}

export function cropScreenshot(canvas, screenshotDataUrl, rect) {
  return new Promise((resolve, reject) => {
    if (!canvas) {
      reject(new Error("crop canvas is unavailable."));
      return;
    }
    const image = new Image();
    image.onerror = () => reject(new Error("could not decode captured tab screenshot."));
    image.onload = () => {
      const fallbackScale = rect.devicePixelRatio || 1;
      const scaleX = rect.viewportWidth ? image.naturalWidth / rect.viewportWidth : fallbackScale;
      const scaleY = rect.viewportHeight ? image.naturalHeight / rect.viewportHeight : fallbackScale;

      const sx = Math.max(0, Math.min(image.naturalWidth - 1, Math.round(rect.x * scaleX)));
      const sy = Math.max(0, Math.min(image.naturalHeight - 1, Math.round(rect.y * scaleY)));
      const sw = Math.max(1, Math.min(image.naturalWidth - sx, Math.round(rect.width * scaleX)));
      const sh = Math.max(1, Math.min(image.naturalHeight - sy, Math.round(rect.height * scaleY)));

      canvas.width = sw;
      canvas.height = sh;
      const ctx = canvas.getContext("2d");
      ctx.clearRect(0, 0, sw, sh);
      ctx.drawImage(image, sx, sy, sw, sh, 0, 0, sw, sh);
      resolve(canvas.toDataURL("image/png"));
    };
    image.src = screenshotDataUrl;
  });
}

export function readAddedStores() {
  try {
    const raw = localStorage.getItem(ADDED_STORES_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed)
      ? parsed
          .map((s) => sanitizeStoreEntry(s))
          .filter((s) => Boolean(s) && !DEFAULT_STORE_IDS.has(s.id))
      : [];
  } catch {
    return [];
  }
}

export function writeAddedStores(stores) {
  try {
    const clean = (Array.isArray(stores) ? stores : [])
      .map((s) => sanitizeStoreEntry(s))
      .filter((s) => Boolean(s) && !DEFAULT_STORE_IDS.has(s.id));
    localStorage.setItem(ADDED_STORES_KEY, JSON.stringify(clean));
  } catch {
    // ignore storage errors
  }
}

function dedupeStores(entries) {
  const seen = new Set();
  const list = [];
  for (const entry of Array.isArray(entries) ? entries : []) {
    const clean = sanitizeStoreEntry(entry);
    if (!clean || seen.has(clean.id)) continue;
    seen.add(clean.id);
    list.push(clean);
  }
  return list;
}

export function sanitizeSearchPrefs(raw, legacyAddedStores = []) {
  const hasSavedObject = Boolean(raw && typeof raw === "object");
  const hasPinnedArray = hasSavedObject && Array.isArray(raw.pinnedStores);
  const pinnedStores = hasPinnedArray
    ? dedupeStores(raw.pinnedStores)
    : dedupeStores([...DEFAULT_STORES, ...(Array.isArray(legacyAddedStores) ? legacyAddedStores : [])]);

  const pinnedIds = new Set(pinnedStores.map((s) => s.id));
  const hasSelectedArray = hasSavedObject && Array.isArray(raw.selectedStoreIds);
  const selectedStoreIds = hasSelectedArray
    ? [...new Set(raw.selectedStoreIds.map((id) => String(id || "").trim().toLowerCase()).filter((id) => pinnedIds.has(id)))]
    : pinnedStores.map((s) => s.id);

  const resultsPerPage = sanitizeResultsPerPage(
    hasSavedObject ? raw.resultsPerPage : DEFAULT_RESULTS_PER_PAGE,
  );

  return {
    pinnedStores,
    selectedStoreIds,
    resultsPerPage,
  };
}

export function readSearchPrefs() {
  const legacyAdded = readAddedStores();
  try {
    const raw = localStorage.getItem(SEARCH_PREFS_KEY);
    if (!raw) return sanitizeSearchPrefs(null, legacyAdded);
    return sanitizeSearchPrefs(JSON.parse(raw), legacyAdded);
  } catch {
    return sanitizeSearchPrefs(null, legacyAdded);
  }
}

export function writeSearchPrefs(prefs) {
  const clean = sanitizeSearchPrefs(prefs);
  try {
    localStorage.setItem(SEARCH_PREFS_KEY, JSON.stringify(clean));
  } catch {
    // ignore storage errors
  }
  writeAddedStores(clean.pinnedStores);
  try {
    if (typeof chrome !== "undefined" && chrome.storage?.local) {
      chrome.storage.local.set({ [SEARCH_PREFS_KEY]: clean });
    }
  } catch {
    // ignore extension storage errors
  }
  return clean;
}

export async function loadSearchPrefsAsync() {
  const localPrefs = readSearchPrefs();
  try {
    if (typeof chrome !== "undefined" && chrome.storage?.local?.get) {
      const stored = await chrome.storage.local.get(SEARCH_PREFS_KEY);
      if (stored && stored[SEARCH_PREFS_KEY] && typeof stored[SEARCH_PREFS_KEY] === "object") {
        const clean = sanitizeSearchPrefs(stored[SEARCH_PREFS_KEY]);
        try {
          localStorage.setItem(SEARCH_PREFS_KEY, JSON.stringify(clean));
        } catch {
          // ignore storage errors
        }
        writeAddedStores(clean.pinnedStores);
        return clean;
      }
    }
  } catch {
    // ignore extension storage errors
  }
  return localPrefs;
}

function extractSizeSystem(text) {
  const m = String(text || "").trim().toLowerCase().match(/\b(us|uk|eu|fr|it|jp|cm)\b/);
  return m ? m[1] : "";
}

export function cellMatchesRecommendedSize(cell, recommendedSize, columnHeader = "") {
  if (!cell || !recommendedSize) return false;
  const rawCell = String(cell).trim().toLowerCase();
  const rawTarget = String(recommendedSize).trim().toLowerCase();
  if (rawCell === rawTarget) return true;

  const targetSys = extractSizeSystem(rawTarget);
  const cellSys = extractSizeSystem(rawCell) || extractSizeSystem(columnHeader);
  if (targetSys && cellSys && targetSys !== cellSys) return false;

  const targetNorm = normalizeSizeToken(rawTarget);
  const cellNorm = normalizeSizeToken(rawCell);
  if (targetNorm && cellNorm && targetNorm === cellNorm) return true;

  const numTarget = rawTarget.replace(/^(?:eu|us|uk|fr|it|jp|cm)\s*/i, "");
  const numCell = rawCell.replace(/^(?:eu|us|uk|fr|it|jp|cm)\s*/i, "");
  return Boolean(numTarget && /^\d{1,2}(?:[.,]5)?$/.test(numTarget) && numCell === numTarget);
}
