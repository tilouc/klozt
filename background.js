import { buildStoreSearchUrl, DEFAULT_STORES, filterAndRankHuntResults, VALID_STORE_IDS } from "./src/lib/hunter.js";

chrome.sidePanel
  .setPanelBehavior({ openPanelOnActionClick: true })
  .catch((error) => console.error(error));

function isInjectableUrl(url) {
  if (!url || typeof url !== "string") return false;
  if (/^(chrome|chrome-extension|chrome-untrusted|devtools|edge|about|view-source):/i.test(url)) {
    return false;
  }
  if (url.startsWith("https://chromewebstore.google.com/") || url.startsWith("https://chrome.google.com/webstore")) {
    return false;
  }
  return url.startsWith("http://") || url.startsWith("https://");
}

function getContentScriptFiles() {
  const manifest = chrome.runtime.getManifest();
  const files = manifest?.content_scripts?.[0]?.js;
  return Array.isArray(files) ? files : [];
}

async function ensureContentInjected(tab) {
  if (!tab?.id || !isInjectableUrl(tab.url)) return false;
  try {
    const pong = await chrome.tabs.sendMessage(tab.id, { action: "PING_KLOZT" }).catch(() => null);
    if (pong?.ok) return true;
  } catch {
    // not yet injected
  }

  const files = getContentScriptFiles();
  if (!files.length) return false;
  try {
    await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      files,
    });
    return true;
  } catch {
    return false;
  }
}

// ---------------------------------------------------------------------------
// isolated "blue tab group" multi-store hunter (read-only scraping + kill switch)
// ---------------------------------------------------------------------------

let activeHunt = null;

function waitForTabComplete(tabId, timeoutMs = 11000, isAborted = () => false) {
  return new Promise((resolve) => {
    let done = false;
    const finish = (ok) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      chrome.tabs.onUpdated.removeListener(onUpdated);
      chrome.tabs.onRemoved.removeListener(onRemoved);
      resolve(ok);
    };

    const onUpdated = (id, info) => {
      if (id === tabId && info.status === "complete") finish(true);
    };
    const onRemoved = (id) => {
      if (id === tabId) finish(false);
    };

    chrome.tabs.onUpdated.addListener(onUpdated);
    chrome.tabs.onRemoved.addListener(onRemoved);

    const timer = setTimeout(() => finish(true), timeoutMs);

    void chrome.tabs.get(tabId).then((t) => {
      if (isAborted()) finish(false);
      else if (t?.status === "complete") finish(true);
    }).catch(() => finish(false));
  });
}

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function cleanupHuntTabs(tabIds) {
  const list = [...tabIds];
  if (!list.length) return;
  await Promise.all(list.map((id) => chrome.tabs.remove(id).catch(() => {})));
}

async function stopActiveHunt() {
  if (!activeHunt) return;
  const current = activeHunt;
  current.aborted = true;
  activeHunt = null;
  await cleanupHuntTabs(current.tabIds);
  chrome.runtime.sendMessage({ action: "hunt_progress", phase: "cancelled", message: "search stopped and tabs closed." }).catch(() => {});
}

async function runMultiStoreHunt({ query, stores, maxPrice, size }) {
  await stopActiveHunt();

  const cleanQuery = String(query || "").trim();
  if (!cleanQuery) {
    return { ok: false, error: "enter a garment search query first.", items: [] };
  }

  const rawStores = Array.isArray(stores) && stores.length ? stores : DEFAULT_STORES;
  const targetStores = rawStores
    .map((entry) => {
      if (typeof entry === "string" && VALID_STORE_IDS.has(entry.toLowerCase())) {
        const id = entry.toLowerCase();
        return { id, label: id };
      }
      if (entry && typeof entry === "object") {
        const id = String(entry.id || "").toLowerCase();
        const label = String(entry.label || id).toLowerCase();
        if (VALID_STORE_IDS.has(id)) return { id, label };
        if (typeof entry.searchUrlTemplate === "string" && /^https?:\/\//i.test(entry.searchUrlTemplate)) {
          return { id, label, searchUrlTemplate: entry.searchUrlTemplate };
        }
      }
      return null;
    })
    .filter(Boolean)
    .slice(0, 6);

  if (!targetStores.length) {
    return { ok: false, error: "pick at least one store to search.", items: [] };
  }

  const hunt = { aborted: false, tabIds: new Set(), groupId: null };
  activeHunt = hunt;

  const broadcastProgress = (phase, message, extra = {}) => {
    chrome.runtime.sendMessage({ action: "hunt_progress", phase, message, ...extra }).catch(() => {});
  };

  try {
    broadcastProgress("opening", `opening ${targetStores.length} stores...`);

    const created = [];
    for (const storeEntry of targetStores) {
      if (hunt.aborted) return { ok: false, cancelled: true, items: [] };
      const url = buildStoreSearchUrl(storeEntry, cleanQuery, { maxPrice, size });
      if (!url) continue;
      const tab = await chrome.tabs.create({ url, active: false });
      if (tab?.id != null) {
        hunt.tabIds.add(tab.id);
        created.push({ storeId: storeEntry.label || storeEntry.id, tabId: tab.id, url });
      }
    }

    if (!created.length) {
      return { ok: false, error: "could not open store tabs.", items: [] };
    }

    // isolate temporary hunt tabs inside a labeled Blue Tab Group
    if (chrome.tabs.group) {
      try {
        const groupId = await chrome.tabs.group({ tabIds: created.map((c) => c.tabId) });
        hunt.groupId = groupId;
        if (chrome.tabGroups?.update) {
          await chrome.tabGroups.update(groupId, {
            title: "klozt search",
            color: "blue",
            collapsed: false,
          }).catch(() => {});
        }
      } catch {
        // tabGroups optional on non-tabbed windows
      }
    }

    const collected = [];
    const storeStats = [];

    await Promise.all(
      created.map(async ({ storeId, tabId }) => {
        if (hunt.aborted) return;
        const loaded = await waitForTabComplete(tabId, 11000, () => hunt.aborted);
        if (!loaded || hunt.aborted) {
          storeStats.push({ store: storeId, count: 0, status: "cancelled" });
          return;
        }

        // give client-rendered storefronts a brief settle window for product tiles
        await delay(950);
        if (hunt.aborted) return;

        const liveTab = await chrome.tabs.get(tabId).catch(() => null);
        if (!liveTab || hunt.aborted) return;

        const injected = await ensureContentInjected(liveTab);
        if (!injected || hunt.aborted) {
          storeStats.push({ store: storeId, count: 0, status: "blocked" });
          return;
        }

        broadcastProgress("scraping", `reading ${storeId} listings...`);
        const reply = await chrome.tabs
          .sendMessage(tabId, { action: "EXTRACT_SEARCH_RESULTS", store: storeId, limit: 8 })
          .catch(() => null);

        const found = Array.isArray(reply?.items) ? reply.items : [];
        collected.push(...found);
        storeStats.push({ store: storeId, count: found.length, status: found.length ? "ok" : "empty" });
      }),
    );

    if (hunt.aborted) {
      return { ok: false, cancelled: true, items: [] };
    }

    const ranked = filterAndRankHuntResults(collected, { query: cleanQuery, maxPrice });
    broadcastProgress("done", `found ${ranked.length} listings across ${targetStores.length} stores.`);

    return {
      ok: true,
      items: ranked,
      storeStats,
    };
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message.toLowerCase() : "multi-store search failed.",
      items: [],
    };
  } finally {
    await cleanupHuntTabs(hunt.tabIds);
    if (activeHunt === hunt) activeHunt = null;
  }
}

// ---------------------------------------------------------------------------
// lifecycle & message listeners
// ---------------------------------------------------------------------------

// proactively inject into already-open tabs after install or reload so scanning
// and garment picking work immediately without requiring a page refresh.
chrome.runtime.onInstalled.addListener(() => {
  void chrome.tabs
    .query({ url: ["http://*/*", "https://*/*"] })
    .then((tabs) => Promise.all(tabs.map((tab) => ensureContentInjected(tab))))
    .catch(() => {});
});

async function dispatchKloztCommand(command, tab) {
  if (command !== "scan-page" && command !== "pick-garment") return;

  const target = tab || (await chrome.tabs.query({ active: true, lastFocusedWindow: true }))[0];
  if (!target?.id) return;

  if (chrome.sidePanel?.open && target.windowId !== undefined) {
    await chrome.sidePanel.open({ windowId: target.windowId }).catch(() => {});
  }

  await ensureContentInjected(target);

  if (command === "pick-garment") {
    await chrome.tabs.sendMessage(target.id, { action: "start_crop", mode: "pick_garment" }).catch(() => {});
  }

  chrome.runtime.sendMessage({ action: "klozt_command", command }).catch(() => {});
}

chrome.commands?.onCommand?.addListener((command, tab) => {
  void dispatchKloztCommand(command, tab);
});

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message?.action === "trigger_command" && message.command) {
    void dispatchKloztCommand(message.command, sender?.tab).then(() => sendResponse({ ok: true }));
    return true;
  }

  if (message?.action === "ensure_content") {
    void (async () => {
      const tab = message.tabId
        ? await chrome.tabs.get(message.tabId).catch(() => null)
        : (await chrome.tabs.query({ active: true, currentWindow: true }))[0];
      const ok = await ensureContentInjected(tab);
      sendResponse({ ok, tabId: tab?.id ?? null, url: tab?.url ?? "" });
    })();
    return true;
  }

  if (message?.action === "hunt_stores") {
    void runMultiStoreHunt(message).then((result) => sendResponse(result));
    return true;
  }

  if (message?.action === "stop_hunt") {
    void stopActiveHunt().then(() => sendResponse({ ok: true }));
    return true;
  }

  if (message?.action === "crop_selected" && message.rect) {
    const windowId = sender?.tab?.windowId;
    const mode = message.mode || "size_guide";
    chrome.tabs.captureVisibleTab(windowId, { format: "png" }, (screenshotDataUrl) => {
      if (chrome.runtime.lastError || !screenshotDataUrl) {
        chrome.runtime.sendMessage({
          action: "crop_error",
          mode,
          error: chrome.runtime.lastError?.message || "could not capture visible tab screenshot.",
        }).catch(() => {});
        return;
      }

      chrome.runtime.sendMessage({
        action: "crop_captured",
        mode,
        screenshotDataUrl,
        rect: message.rect,
        meta: message.meta || null,
      }).catch(() => {});
    });
    return false;
  }

  return false;
});
