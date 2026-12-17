// owns safe content-script injection, CRXJS async readiness checks, and command dispatch.

export function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function isInjectableUrl(url) {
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

async function pingContent(tabId) {
  try {
    const pong = await chrome.tabs.sendMessage(tabId, { action: "PING_KLOZT" }).catch(() => null);
    return Boolean(pong?.ok);
  } catch {
    return false;
  }
}

async function waitForContentReady(tabId, attempts = 12, intervalMs = 100) {
  for (let i = 0; i < attempts; i += 1) {
    if (await pingContent(tabId)) return true;
    await delay(intervalMs);
  }
  return false;
}

async function waitForTabCommit(tabId, timeoutMs = 4000) {
  const initial = await chrome.tabs.get(tabId).catch(() => null);
  if (!initial || initial.status === "complete") return initial;
  return new Promise((resolve) => {
    let settled = false;
    const finish = (tab) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      chrome.tabs.onUpdated.removeListener(onUpdated);
      chrome.tabs.onRemoved.removeListener(onRemoved);
      resolve(tab);
    };
    const onUpdated = (id, info, updatedTab) => {
      if (id === tabId && info.status === "complete") finish(updatedTab);
    };
    const onRemoved = (id) => {
      if (id === tabId) finish(null);
    };
    chrome.tabs.onUpdated.addListener(onUpdated);
    chrome.tabs.onRemoved.addListener(onRemoved);
    const timer = setTimeout(() => {
      void chrome.tabs.get(tabId).then(finish).catch(() => finish(null));
    }, timeoutMs);
  });
}

export async function ensureContentInjectedDetailed(tab) {
  if (!tab?.id) return { ok: false, reason: "no_tab", error: "no active tab found." };
  const initialUrl = tab.url || tab.pendingUrl || "";
  if (!isInjectableUrl(initialUrl)) {
    return { ok: false, reason: "restricted", error: "browser internal pages cannot be scanned." };
  }

  const liveTab = tab.status === "loading" ? await waitForTabCommit(tab.id, 4000) : tab;
  if (!liveTab?.id) return { ok: false, reason: "tab_closed", error: "tab closed while connecting." };
  const effectiveUrl = liveTab.url || liveTab.pendingUrl || "";
  if (!isInjectableUrl(effectiveUrl)) {
    return { ok: false, reason: "restricted", error: "browser internal pages cannot be scanned." };
  }

  // CRXJS manifest loader imports the content bundle asynchronously right after tab load;
  // check briefly before injecting a duplicate loader.
  if (await waitForContentReady(liveTab.id, 5, 80)) {
    return { ok: true, tabId: liveTab.id, url: effectiveUrl };
  }

  const files = getContentScriptFiles();
  if (!files.length) return { ok: false, reason: "no_files", error: "content script manifest entry missing." };
  try {
    await chrome.scripting.executeScript({
      target: { tabId: liveTab.id },
      files,
    });
    const ready = await waitForContentReady(liveTab.id, 15, 100);
    if (ready) return { ok: true, tabId: liveTab.id, url: effectiveUrl };
    return { ok: false, reason: "timeout", error: "page script did not respond in time." };
  } catch (err) {
    const rawMsg = err instanceof Error ? err.message : String(err || "");
    if (/could not load file|no such file|manifest/i.test(rawMsg)) {
      return {
        ok: false,
        reason: "reload_extension",
        error: "extension files updated — reload klozt in chrome://extensions.",
      };
    }
    return { ok: false, reason: "inject_failed", error: rawMsg.toLowerCase() || "could not inject script." };
  }
}

export async function ensureContentInjected(tab) {
  const result = await ensureContentInjectedDetailed(tab);
  return result.ok;
}

export async function injectIntoOpenTabs() {
  await chrome.tabs
    .query({ url: ["http://*/*", "https://*/*"] })
    .then((tabs) => Promise.all(tabs.map((tab) => ensureContentInjected(tab))))
    .catch(() => {});
}

export async function dispatchKloztCommand(command, tab) {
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
