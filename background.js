// MV3 service worker entry point: routes Chrome lifecycle events and messages
// to single-responsibility modules under src/background/.

import { TRYON_WATCHDOG_ALARM } from "./src/lib/tryon-jobs.js";
import { WATCH_ALARM_NAME } from "./src/lib/watches.js";
import {
  dispatchKloztCommand,
  ensureContentInjectedDetailed,
  injectIntoOpenTabs,
} from "./src/background/content-bridge.js";
import { runMultiStoreHunt, stopActiveHunt } from "./src/background/hunt-runner.js";
import { handleTryOnMessage, runTryOnWatchdog } from "./src/background/tryon-runner.js";
import {
  ensureWatchAlarm,
  handleWatchMessage,
  handleWatchNotificationClick,
  runDueWatches,
} from "./src/background/watch-scheduler.js";

const ALLOWED_COMMANDS = new Set(["scan-page", "pick-garment"]);
const ALLOWED_CROP_MODES = new Set(["size_guide", "pick_garment"]);

function isOwnExtensionSender(sender) {
  return Boolean(sender && sender.id && sender.id === chrome.runtime.id);
}

// Strictly matches our own extension side-panel / extension pages (never content scripts).
// Note: Chrome sets `sender.tab` when an extension page is opened in a tab, while side panels
// omit `sender.tab`, so identity is proven via `sender.id` + `chrome-extension://<id>/` URL/origin.
function isExtensionPageSender(sender) {
  if (!isOwnExtensionSender(sender)) return false;
  const extOrigin = `chrome-extension://${chrome.runtime.id}`;
  const senderUrl = String(sender.url || "");
  if (!senderUrl.startsWith(`${extOrigin}/`)) return false;
  if (sender.origin && sender.origin !== extOrigin) return false;
  if (typeof sender.frameId === "number" && sender.frameId !== 0) return false;
  return true;
}

// Strictly matches top-frame active content scripts running in our extension's isolated world.
function isActiveTopFrameContentSender(sender) {
  if (!isOwnExtensionSender(sender)) return false;
  if (isExtensionPageSender(sender)) return false;
  if (!sender.tab || typeof sender.tab.id !== "number") return false;
  if (typeof sender.frameId === "number" && sender.frameId !== 0) return false;
  if (!/^https?:\/\//i.test(String(sender.url || ""))) return false;
  return sender.tab.active !== false;
}

function isValidCropRect(rect) {
  if (!rect || typeof rect !== "object") return false;
  const x = Number(rect.x);
  const y = Number(rect.y);
  const width = Number(rect.width);
  const height = Number(rect.height);
  return (
    Number.isFinite(x)
    && Number.isFinite(y)
    && Number.isFinite(width)
    && Number.isFinite(height)
    && x >= 0
    && y >= 0
    && width >= 4
    && height >= 4
    && width <= 16000
    && height <= 16000
  );
}

chrome.sidePanel
  .setPanelBehavior({ openPanelOnActionClick: true })
  .catch((error) => console.error(error));

chrome.alarms?.onAlarm?.addListener((alarm) => {
  if (alarm?.name === WATCH_ALARM_NAME) {
    void runDueWatches();
  } else if (alarm?.name === TRYON_WATCHDOG_ALARM) {
    void runTryOnWatchdog();
  }
});

chrome.notifications?.onClicked?.addListener((notificationId) => {
  void handleWatchNotificationClick(notificationId);
});

chrome.runtime.onInstalled.addListener(() => {
  void ensureWatchAlarm();
  void runTryOnWatchdog();
  void injectIntoOpenTabs();
});

chrome.runtime.onStartup?.addListener(() => {
  void ensureWatchAlarm();
  void runTryOnWatchdog();
});

chrome.commands?.onCommand?.addListener((command, tab) => {
  if (!ALLOWED_COMMANDS.has(command)) return;
  void dispatchKloztCommand(command, tab);
});

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (!isOwnExtensionSender(sender)) {
    return false;
  }

  const fromExtensionPage = isExtensionPageSender(sender);
  const fromActiveTopContent = isActiveTopFrameContentSender(sender);

  // Content scripts may only dispatch allowlisted shortcut commands or report a user crop.
  if (message?.action === "trigger_command" && ALLOWED_COMMANDS.has(message.command)) {
    if (!fromExtensionPage && !fromActiveTopContent) {
      sendResponse({ ok: false, error: "unauthorized sender." });
      return false;
    }
    void dispatchKloztCommand(message.command, sender?.tab).then(() => sendResponse({ ok: true }));
    return true;
  }

  if (message?.action === "crop_selected" && isValidCropRect(message.rect)) {
    if (!fromActiveTopContent) {
      return false;
    }
    const windowId = sender?.tab?.windowId;
    const mode = ALLOWED_CROP_MODES.has(message.mode) ? message.mode : "size_guide";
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
        rect: {
          x: Number(message.rect.x),
          y: Number(message.rect.y),
          width: Number(message.rect.width),
          height: Number(message.rect.height),
        },
        meta: message.meta || null,
      }).catch(() => {});
    });
    return false;
  }

  // All privileged worker actions (network image proxy, try-on runner, multi-store hunts,
  // drop watches, script injection) are restricted strictly to our own extension side panel.
  if (!fromExtensionPage) {
    return false;
  }

  if (message?.action === "ensure_content") {
    void (async () => {
      const tab = typeof message.tabId === "number"
        ? await chrome.tabs.get(message.tabId).catch(() => null)
        : (await chrome.tabs.query({ active: true, currentWindow: true }))[0];
      const result = await ensureContentInjectedDetailed(tab);
      sendResponse({
        ok: result.ok,
        reason: result.reason || "",
        error: result.error || "",
        tabId: result.tabId ?? tab?.id ?? null,
        url: result.url ?? tab?.url ?? "",
      });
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

  if (handleWatchMessage(message, sendResponse)) return true;
  if (handleTryOnMessage(message, sendResponse)) return true;

  return false;
});
