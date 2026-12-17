// autonomous drop-watch scheduler (chrome.alarms, badge updates, native notifications).

import { formatMoney } from "../lib/hunter.js";
import { safeExternalHttpUrl } from "../lib/url-safety.js";
import {
  applyWatchRunResult,
  createWatch,
  getTotalUnreadDrops,
  isWatchDue,
  markWatchRead,
  MAX_WATCHES,
  readWatches,
  WATCH_ALARM_NAME,
  writeWatches,
} from "../lib/watches.js";
import { executeStoreSweep, isHuntActive } from "./hunt-runner.js";

let watchRunLock = false;
let watchStorageQueue = Promise.resolve();
const notificationUrlMap = new Map();

function withWatchStorageLock(fn) {
  const next = watchStorageQueue.then(fn, fn);
  watchStorageQueue = next.catch(() => {});
  return next;
}

export async function updateWatchBadge(watches) {
  if (!chrome.action?.setBadgeText) return;
  const total = getTotalUnreadDrops(watches);
  await chrome.action.setBadgeText({ text: total > 0 ? String(Math.min(total, 99)) : "" }).catch(() => {});
  if (total > 0 && chrome.action.setBadgeBackgroundColor) {
    await chrome.action.setBadgeBackgroundColor({ color: "#141413" }).catch(() => {});
  }
}

function broadcastWatches(watches) {
  chrome.runtime.sendMessage({ action: "watches_updated", watches }).catch(() => {});
}

export async function ensureWatchAlarm() {
  if (!chrome.alarms?.create) return;
  const watches = await readWatches();
  if (watches.some((w) => w.active)) {
    chrome.alarms.create(WATCH_ALARM_NAME, { periodInMinutes: 15 });
  } else {
    await chrome.alarms.clear(WATCH_ALARM_NAME).catch(() => {});
  }
  await updateWatchBadge(watches);
}

async function notifyNewDrops(watch, newDrops) {
  if (!newDrops.length || !chrome.notifications?.create) return;
  const top = newDrops[0];
  const priceLabel = top.normalizedPrice != null
    ? formatMoney(top.normalizedPrice, top.normalizedCurrency || watch.currency)
    : top.priceText || "";
  const title = newDrops.length === 1
    ? `klozt drop · ${top.store}${priceLabel ? ` · ${priceLabel}` : ""}`
    : `klozt · ${newDrops.length} new drops for ${watch.query}`;
  const message = top.kind === "price_drop" && top.priceDrop
    ? `${top.title} (−${formatMoney(top.priceDrop, top.normalizedCurrency || watch.currency)})`
    : top.title || watch.query;

  const notificationId = `klozt-drop:${Date.now()}:${Math.random().toString(36).slice(2, 7)}`;
  notificationUrlMap.set(notificationId, top.url);
  if (notificationUrlMap.size > 40) {
    const oldest = notificationUrlMap.keys().next().value;
    notificationUrlMap.delete(oldest);
  }
  if (chrome.storage?.session?.set) {
    await chrome.storage.session.set({ [`notif:${notificationId}`]: top.url }).catch(() => {});
  }

  chrome.notifications.create(notificationId, {
    type: "basic",
    iconUrl: chrome.runtime.getURL("icon-128.png"),
    title,
    message,
    priority: 1,
  });
}

export async function runSingleWatch(watchId, { force = false } = {}) {
  if (watchRunLock) {
    return { ok: false, busy: true, error: "another watch check is already running." };
  }
  if (!force && isHuntActive()) {
    return { ok: false, busy: true, error: "search in progress." };
  }

  const watches = await readWatches();
  const target = watches.find((w) => w.id === watchId);
  if (!target) {
    return { ok: false, error: "watch not found." };
  }
  if (!force && !isWatchDue(target)) {
    return { ok: true, skipped: true, watch: target, newDrops: [] };
  }

  watchRunLock = true;
  try {
    const result = await executeStoreSweep({
      query: target.query,
      stores: target.stores,
      maxPrice: target.maxPrice,
      size: target.size,
      currency: target.currency,
      groupTitle: "klozt watch",
      trackAsActiveHunt: false,
      broadcast: false,
    });

    const outcome = await withWatchStorageLock(async () => {
      const latestWatches = await readWatches();
      const liveIndex = latestWatches.findIndex((w) => w.id === watchId);
      if (liveIndex === -1) {
        return { ok: true, watch: null, newDrops: [], watches: latestWatches };
      }

      const { watch: updatedWatch, newDrops } = applyWatchRunResult(latestWatches[liveIndex], {
        items: result.ok ? result.items : [],
        storeStats: result.storeStats || [],
        now: Date.now(),
      });
      latestWatches[liveIndex] = updatedWatch;
      const persisted = await writeWatches(latestWatches);
      await updateWatchBadge(persisted);
      broadcastWatches(persisted);
      return { ok: true, watch: updatedWatch, newDrops, watches: persisted };
    });

    if (outcome.watch && outcome.newDrops.length > 0 && !force) {
      await notifyNewDrops(outcome.watch, outcome.newDrops);
    }
    return outcome;
  } finally {
    watchRunLock = false;
  }
}

export async function runDueWatches() {
  if (watchRunLock || isHuntActive()) return;
  const watches = await readWatches();
  const due = watches.filter((w) => isWatchDue(w));
  for (const watch of due) {
    if (isHuntActive()) break;
    await runSingleWatch(watch.id, { force: false });
  }
}

export async function handleWatchNotificationClick(notificationId) {
  let targetUrl = notificationUrlMap.get(notificationId) || "";
  if (!targetUrl && chrome.storage?.session?.get) {
    const stored = await chrome.storage.session.get(`notif:${notificationId}`).catch(() => ({}));
    targetUrl = stored?.[`notif:${notificationId}`] || "";
  }
  const safeUrl = safeExternalHttpUrl(targetUrl);
  if (safeUrl) {
    await chrome.tabs.create({ url: safeUrl, active: true }).catch(() => {});
  }
  chrome.notifications.clear(notificationId).catch(() => {});
}

export function handleWatchMessage(message, sendResponse) {
  if (message?.action === "get_watches") {
    void readWatches().then(async (watches) => {
      await updateWatchBadge(watches);
      sendResponse({ ok: true, watches });
    });
    return true;
  }

  if (message?.action === "save_watch") {
    void withWatchStorageLock(async () => {
      const created = createWatch(message.watch || message);
      if (!created) {
        sendResponse({ ok: false, error: "enter a search query to watch." });
        return;
      }
      const existing = await readWatches();
      const idx = existing.findIndex((w) => w.id === created.id || (w.query === created.query && w.size === created.size));
      let next;
      if (idx >= 0) {
        next = [...existing];
        next[idx] = { ...existing[idx], ...created, id: existing[idx].id };
      } else {
        next = [created, ...existing].slice(0, MAX_WATCHES);
      }
      const persisted = await writeWatches(next);
      await ensureWatchAlarm();
      broadcastWatches(persisted);
      const savedWatch = persisted.find((w) => w.query === created.query && w.size === created.size) || created;
      sendResponse({ ok: true, watch: savedWatch, watches: persisted });
    });
    return true;
  }

  if (message?.action === "toggle_watch" && message.watchId) {
    void withWatchStorageLock(async () => {
      const watches = await readWatches();
      const next = watches.map((w) => (w.id === message.watchId ? { ...w, active: !w.active } : w));
      const persisted = await writeWatches(next);
      await ensureWatchAlarm();
      broadcastWatches(persisted);
      sendResponse({ ok: true, watches: persisted });
    });
    return true;
  }

  if (message?.action === "update_watch_interval" && message.watchId) {
    void withWatchStorageLock(async () => {
      const watches = await readWatches();
      const next = watches
        .map((w) => (w.id === message.watchId ? createWatch({ ...w, intervalMinutes: message.intervalMinutes }, w.createdAt) : w))
        .filter(Boolean);
      const persisted = await writeWatches(next);
      await ensureWatchAlarm();
      broadcastWatches(persisted);
      sendResponse({ ok: true, watches: persisted });
    });
    return true;
  }

  if (message?.action === "delete_watch" && message.watchId) {
    void withWatchStorageLock(async () => {
      const watches = await readWatches();
      const next = watches.filter((w) => w.id !== message.watchId);
      const persisted = await writeWatches(next);
      await ensureWatchAlarm();
      broadcastWatches(persisted);
      sendResponse({ ok: true, watches: persisted });
    });
    return true;
  }

  if (message?.action === "mark_watch_read") {
    void withWatchStorageLock(async () => {
      const watches = await readWatches();
      const next = watches.map((w) => (!message.watchId || w.id === message.watchId ? markWatchRead(w) : w));
      const persisted = await writeWatches(next);
      await updateWatchBadge(persisted);
      broadcastWatches(persisted);
      sendResponse({ ok: true, watches: persisted });
    });
    return true;
  }

  if (message?.action === "run_watch_now" && message.watchId) {
    void runSingleWatch(message.watchId, { force: true }).then((result) => sendResponse(result));
    return true;
  }

  return false;
}
