import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  ArrowCounterClockwise,
  CaretDown,
  CaretUp,
  Check,
  CoatHanger,
  Crosshair,
  GearSix,
  MagnifyingGlass,
  Plus,
  Ruler,
  Scan,
  Sparkle,
  UserPlus,
  X,
} from "@phosphor-icons/react";
import { AuthGate } from "./components/AuthGate.jsx";
import { DressingRoomTab } from "./components/DressingRoomTab.jsx";
import { HuntTab } from "./components/HuntTab.jsx";
import { SettingsTab } from "./components/SettingsTab.jsx";
import { useProfile, useVault } from "./hooks/useSupabaseData.js";
import {
  loadSettings,
  matchesShortcutEvent,
  persistSettings,
  t,
} from "./lib/settings.js";
import { normalizeSizeToken } from "./lib/spatial.js";
import { fetchUserProfile } from "./lib/supabase.js";
import { analyzeSizeGuideImage, analyzeSizing } from "./services/anthropic.js";
import { generateTryOn } from "./services/fal.js";

const TABS = [
  { id: "scanner", labelKey: "nav.scan", icon: Scan },
  { id: "room", labelKey: "nav.klozt", icon: CoatHanger },
  { id: "hunt", labelKey: "nav.search", icon: MagnifyingGlass },
  { id: "settings", labelKey: "nav.settings", icon: GearSix },
];

let latestScanTriggerId = 0;
let latestScanRequestId = 0;
let latestLayerRequestId = 0;

function extractSizeSystem(text) {
  const m = String(text || "").trim().toLowerCase().match(/\b(us|uk|eu|fr|it|jp|cm)\b/);
  return m ? m[1] : "";
}

function cellMatchesRecommendedSize(cell, recommendedSize, columnHeader = "") {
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

function cropScreenshot(canvas, screenshotDataUrl, rect) {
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

const INTERNAL_URL_RE = /^(chrome|chrome-extension|chrome-untrusted|devtools|edge|about|view-source):/i;
const EXTENSION_SELF_URL_RE = /^(chrome-extension|devtools):/i;

function isRestrictedPageUrl(url) {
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

async function queryActiveTab() {
  if (typeof chrome === "undefined" || !chrome.tabs?.query) {
    throw new Error("chrome extension tabs api is unavailable in this environment.");
  }

  let [tab] = await chrome.tabs.query({ active: true, currentWindow: true });

  // if klozt itself (opened as a tab/window) or devtools is focused, look for the
  // active webpage in the last focused or normal browser window instead.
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

async function sendToActiveTab(message) {
  const tab = await queryActiveTab();
  try {
    return { tab, response: await chrome.tabs.sendMessage(tab.id, message) };
  } catch (err) {
    if (!err?.message?.includes("Receiving end does not exist")) throw err;
    // transparently inject content script via background worker so users never have to refresh tabs.
    const ensured = await chrome.runtime
      .sendMessage({ action: "ensure_content", tabId: tab.id })
      .catch(() => ({ ok: false }));
    if (!ensured?.ok) {
      throw new Error("could not connect to this tab. refresh the page and try again.");
    }
    return { tab, response: await chrome.tabs.sendMessage(tab.id, message) };
  }
}

function KloztWorkspace({ userId }) {
  const [activeTab, setActiveTab] = useState("scanner");
  const {
    profile: userProfile,
    setProfile: setUserProfile,
    loading: profileLoading,
  } = useProfile(userId);
  const {
    items: vaultItems,
    savedItems,
    stylistPicks,
    loading: vaultLoading,
    error: vaultLoadError,
    addItem: addVaultItem,
    removeItem: removeVaultItem,
  } = useVault(userId);

  const [appliedLayers, setAppliedLayers] = useState([]);
  const [layering, setLayering] = useState(false);
  const [layeringLabel, setLayeringLabel] = useState("");
  const [layerError, setLayerError] = useState("");

  const baseAvatarUrl = userProfile.referenceImage?.trim() || "";
  const currentAvatarState = appliedLayers.length
    ? appliedLayers[appliedLayers.length - 1].imageUrl
    : baseAvatarUrl;

  const currentAvatarRef = useRef(currentAvatarState);
  useEffect(() => {
    currentAvatarRef.current = currentAvatarState;
  }, [currentAvatarState]);

  const [settings, setSettings] = useState(() => loadSettings());
  const autoScanEnabled = settings.autoScan;
  const lang = settings.language;

  const settingsRef = useRef(settings);
  useEffect(() => {
    settingsRef.current = settings;
  }, [settings]);

  // Ensure chrome.storage.local is seeded on launch so content.js gets active commands immediately
  useEffect(() => {
    persistSettings(settingsRef.current);
  }, []);

  const updateSettings = useCallback((patch) => {
    setSettings((current) => {
      const merged = {
        ...current,
        ...patch,
        commands: patch?.commands
          ? { ...current.commands, ...patch.commands }
          : current.commands,
      };
      return persistSettings(merged);
    });
  }, []);

  const [scrapedData, setScrapedData] = useState(null);
  const [scanning, setScanning] = useState(false);
  const [scanError, setScanError] = useState("");

  const [sizingResult, setSizingResult] = useState(null);
  const [sizingLoading, setSizingLoading] = useState(false);
  const [sizingError, setSizingError] = useState("");

  const [tryOnImageUrl, setTryOnImageUrl] = useState(null);
  const [tryOnCached, setTryOnCached] = useState(false);
  const [tryOnLoading, setTryOnLoading] = useState(false);
  const [tryOnError, setTryOnError] = useState("");

  const [savingToVault, setSavingToVault] = useState(false);
  const [savedCurrentScan, setSavedCurrentScan] = useState(false);
  const [vaultError, setVaultError] = useState("");

  const [overlayMode, setOverlayMode] = useState(null); // null | "size_guide" | "pick_garment"
  const [sizeGuideImage, setSizeGuideImage] = useState(null);
  const [captureError, setCaptureError] = useState("");
  const [chartExpanded, setChartExpanded] = useState(true);

  const cropCanvasRef = useRef(null);
  const scrapedDataRef = useRef(null);

  useEffect(() => {
    scrapedDataRef.current = scrapedData;
  }, [scrapedData]);

  const toggleAutoScan = (event) => {
    updateSettings({ autoScan: event.target.checked });
  };

  const handleResetScan = useCallback(async () => {
    // invalidate any in-flight scan/sizing/try-on requests so stale results never overwrite reset
    latestScanTriggerId += 1;
    latestScanRequestId += 1;
    if (overlayMode) {
      await sendToActiveTab({ action: "cancel_crop", mode: overlayMode }).catch(() => {});
    }

    setScanning(false);
    setOverlayMode(null);
    setScrapedData(null);
    setSizeGuideImage(null);
    setSizingResult(null);
    setSizingLoading(false);
    setSizingError("");
    setTryOnImageUrl(null);
    setTryOnCached(false);
    setTryOnLoading(false);
    setTryOnError("");
    setScanError("");
    setCaptureError("");
    setSavedCurrentScan(false);
    setVaultError("");
    setChartExpanded(true);
  }, [overlayMode]);

  const runProductPipeline = useCallback(async (normalizedScraped) => {
    const requestId = ++latestScanRequestId;
    setScrapedData(normalizedScraped);
    // always clear any previous item's manual size-guide crop when switching items
    setSizeGuideImage(null);
    setScanError("");
    setCaptureError("");
    setSavedCurrentScan(false);
    setVaultError("");
    setChartExpanded(true);
    setSizingResult(null);
    setSizingError("");
    setSizingLoading(true);
    setTryOnImageUrl(null);
    setTryOnCached(false);
    setTryOnError("");
    setTryOnLoading(Boolean(normalizedScraped.imageUrl && (currentAvatarRef.current || userProfile.referenceImage)));

    const latestProfile = await fetchUserProfile(userId);
    if (latestScanRequestId !== requestId) return;
    setUserProfile(latestProfile);
    const activeAvatarUrl = currentAvatarRef.current || latestProfile.referenceImage;
    if (normalizedScraped.imageUrl && activeAvatarUrl) {
      setTryOnLoading(true);
    }

    const sizingTask = (async () => {
      try {
        const result = await analyzeSizing(normalizedScraped, latestProfile, {
          language: settingsRef.current.language,
          sizeSystem: settingsRef.current.sizeSystem,
        });
        if (latestScanRequestId === requestId) {
          setSizingResult(result);
        }
      } catch (err) {
        if (latestScanRequestId === requestId) {
          setSizingError(err?.message || "sizing analysis failed.");
        }
      } finally {
        if (latestScanRequestId === requestId) setSizingLoading(false);
      }
    })();

    const tryOnTask = (async () => {
      if (!normalizedScraped.imageUrl || !activeAvatarUrl) {
        if (latestScanRequestId === requestId) setTryOnLoading(false);
        return;
      }
      try {
        let hitCache = false;
        const generatedUrl = await generateTryOn(
          normalizedScraped.imageUrl,
          { ...latestProfile, referenceImage: activeAvatarUrl },
          {
            description: normalizedScraped.title || normalizedScraped.description || "clothing garment",
            onCacheHit: () => {
              hitCache = true;
            },
          },
        );
        if (latestScanRequestId === requestId) {
          setTryOnCached(hitCache);
          setTryOnImageUrl(generatedUrl);
          setAppliedLayers((current) => [
            ...current,
            {
              imageUrl: generatedUrl,
              label: normalizedScraped.title || "scanned garment",
              source: normalizedScraped.source || "scanner",
              cached: hitCache,
              appliedAt: Date.now(),
            },
          ]);
        }
      } catch (err) {
        if (latestScanRequestId === requestId) {
          setTryOnError(err?.message || "virtual try-on image generation failed.");
        }
      } finally {
        if (latestScanRequestId === requestId) setTryOnLoading(false);
      }
    })();

    await Promise.allSettled([sizingTask, tryOnTask]);
  }, [setUserProfile, userId]);

  const scanCurrentPage = useCallback(async ({ silentInternalPage = false } = {}) => {
    const triggerId = ++latestScanTriggerId;
    setScanning(true);
    setScanError("");
    setCaptureError("");

    try {
      const { tab, response } = await sendToActiveTab({ action: "GET_PRODUCT_INFO" });
      if (latestScanTriggerId !== triggerId) return;
      if (!response) {
        setScanError("no product data returned from this page.");
        return;
      }

      const productImageUrl = response.imageUrl || response.image || null;
      const normalizedScraped = {
        ...response,
        imageUrl: productImageUrl,
        url: response.url || tab.url || "",
      };

      setScanning(false);
      await runProductPipeline(normalizedScraped);
    } catch (requestError) {
      if (latestScanTriggerId === triggerId) {
        if (!(silentInternalPage && requestError?.isInternalPage)) {
          setScanError(requestError?.message || "could not scan the current page.");
        }
      }
    } finally {
      if (latestScanTriggerId === triggerId) {
        setScanning(false);
      }
    }
  }, [runProductPipeline]);

  // clear stale tab errors automatically when switching browser tabs
  useEffect(() => {
    if (typeof chrome === "undefined" || !chrome.tabs?.onActivated) return undefined;
    const handleTabActivated = () => {
      setScanError("");
      setCaptureError("");
      if (autoScanEnabled && !profileLoading) {
        void scanCurrentPage({ silentInternalPage: true });
      }
    };
    chrome.tabs.onActivated.addListener(handleTabActivated);
    return () => {
      chrome.tabs.onActivated.removeListener(handleTabActivated);
    };
  }, [autoScanEnabled, profileLoading, scanCurrentPage]);

  useEffect(() => {
    if (profileLoading || !autoScanEnabled) return undefined;

    void scanCurrentPage({ silentInternalPage: true });

    if (typeof chrome === "undefined" || !chrome.tabs?.onUpdated) return undefined;

    let spaTimer = null;
    const scheduleScan = (delayMs) => {
      if (spaTimer) clearTimeout(spaTimer);
      spaTimer = window.setTimeout(() => {
        spaTimer = null;
        void scanCurrentPage({ silentInternalPage: true });
      }, delayMs);
    };

    const handleTabUpdated = (_tabId, changeInfo, tab) => {
      if (!tab?.active) return;
      if (changeInfo.status === "complete") {
        scheduleScan(120);
      } else if (typeof changeInfo.url === "string") {
        // SPA client-side navigation (Next.js/React): give the new product DOM a beat to commit
        scheduleScan(500);
      }
    };

    chrome.tabs.onUpdated.addListener(handleTabUpdated);
    return () => {
      if (spaTimer) clearTimeout(spaTimer);
      chrome.tabs.onUpdated.removeListener(handleTabUpdated);
    };
  }, [autoScanEnabled, profileLoading, scanCurrentPage]);

  const toggleOverlayCapture = useCallback(async (mode) => {
    setScanError("");
    setCaptureError("");
    try {
      if (overlayMode === mode) {
        await sendToActiveTab({ action: "cancel_crop", mode }).catch(() => {});
        setOverlayMode(null);
        return;
      }
      await sendToActiveTab({ action: "start_crop", mode });
      setOverlayMode(mode);
    } catch (requestError) {
      setOverlayMode(null);
      setCaptureError(requestError?.message || "could not start page overlay.");
    }
  }, [overlayMode]);

  const handleApplyGarmentLayer = useCallback(async ({ imageUrl, title, description, source = "vault" }) => {
    if (!imageUrl) {
      setLayerError("selected item does not have a valid garment image.");
      return;
    }

    const requestId = ++latestLayerRequestId;
    setLayering(true);
    setLayeringLabel(title || "garment");
    setLayerError("");

    try {
      const latestProfile = await fetchUserProfile(userId);
      setUserProfile(latestProfile);
      const activeAvatarUrl = currentAvatarRef.current || latestProfile.referenceImage;

      let hitCache = false;
      const compositeUrl = await generateTryOn(
        imageUrl,
        { ...latestProfile, referenceImage: activeAvatarUrl },
        {
          description: description || title || "clothing garment",
          onCacheHit: () => {
            hitCache = true;
          },
        },
      );

      if (latestLayerRequestId === requestId) {
        setAppliedLayers((current) => [
          ...current,
          {
            imageUrl: compositeUrl,
            label: title || "garment",
            source,
            cached: hitCache,
            appliedAt: Date.now(),
          },
        ]);
      }
    } catch (err) {
      if (latestLayerRequestId === requestId) {
        setLayerError(err?.message || "could not layer this garment.");
      }
    } finally {
      if (latestLayerRequestId === requestId) {
        setLayering(false);
        setLayeringLabel("");
      }
    }
  }, [setUserProfile, userId]);

  useEffect(() => {
    if (typeof chrome === "undefined" || !chrome.runtime?.onMessage) return undefined;

    const handleRuntimeMessage = (message) => {
      if (message?.action === "klozt_command") {
        if (message.command === "scan-page") {
          setActiveTab("scanner");
          void scanCurrentPage();
        } else if (message.command === "pick-garment") {
          setOverlayMode("pick_garment");
        }
        return;
      }

      if (message?.action === "garment_picked" && message.garment?.imageUrl) {
        setOverlayMode(null);
        setCaptureError("");
        if (activeTab === "room") {
          void handleApplyGarmentLayer({
            imageUrl: message.garment.imageUrl,
            title: message.garment.title || "picked garment",
            description: message.garment.description || message.garment.title || "clothing garment",
            source: message.garment.source || "picker",
          });
        } else {
          setActiveTab("scanner");
          void runProductPipeline(message.garment);
        }
        return;
      }

      if (message?.action === "crop_cancelled") {
        setOverlayMode(null);
        if (message.reason && message.reason !== "capture cancelled.") {
          setCaptureError(message.reason);
        }
        return;
      }

      if (message?.action === "crop_error") {
        setOverlayMode(null);
        setCaptureError(message.error || "could not capture visible tab screenshot.");
        return;
      }

      if (message?.action !== "crop_captured" || !message.screenshotDataUrl || !message.rect) return;

      const mode = message.mode || "size_guide";
      setOverlayMode(null);
      setCaptureError("");

      if (mode === "pick_garment") {
        void (async () => {
          try {
            const croppedGarment = await cropScreenshot(
              cropCanvasRef.current,
              message.screenshotDataUrl,
              message.rect,
            );
            const meta = message.meta || {};
            const picked = {
              ...meta,
              title: meta.title || "cropped garment",
              description: meta.description || meta.title || "cropped garment",
              imageUrl: croppedGarment,
              source: meta.source || "crop",
              url: meta.url || "",
            };
            if (activeTab === "room") {
              await handleApplyGarmentLayer({
                imageUrl: picked.imageUrl,
                title: picked.title,
                description: picked.description,
                source: picked.source,
              });
            } else {
              setActiveTab("scanner");
              await runProductPipeline(picked);
            }
          } catch (err) {
            setCaptureError(err?.message || "could not crop selected garment.");
          }
        })();
        return;
      }

      // size_guide crop -> vision sizing analysis
      setSizingError("");
      setSizingLoading(true);
      setSavedCurrentScan(false);

      const requestId = ++latestScanRequestId;

      void (async () => {
        try {
          const croppedBase64 = await cropScreenshot(
            cropCanvasRef.current,
            message.screenshotDataUrl,
            message.rect,
          );

          if (latestScanRequestId !== requestId) return;
          setSizeGuideImage(croppedBase64);

          const latestProfile = await fetchUserProfile(userId);
          setUserProfile(latestProfile);

          const visionResult = await analyzeSizeGuideImage(
            croppedBase64,
            latestProfile,
            scrapedDataRef.current,
          );
          if (latestScanRequestId === requestId) {
            setSizingResult(visionResult);
          }
        } catch (err) {
          if (latestScanRequestId === requestId) {
            setSizingError(err?.message || "could not analyze captured size guide.");
          }
        } finally {
          if (latestScanRequestId === requestId) {
            setSizingLoading(false);
          }
        }
      })();
    };

    chrome.runtime.onMessage.addListener(handleRuntimeMessage);
    return () => {
      chrome.runtime.onMessage.removeListener(handleRuntimeMessage);
    };
  }, [
    activeTab,
    handleApplyGarmentLayer,
    runProductPipeline,
    scanCurrentPage,
    setUserProfile,
    userId,
  ]);

  const handleUndoLayer = useCallback(() => {
    setLayerError("");
    setAppliedLayers((current) => current.slice(0, -1));
  }, []);

  const handleResetLayers = useCallback(() => {
    setLayerError("");
    setAppliedLayers([]);
  }, []);

  const alreadyInVault = Boolean(
    scrapedData
      && savedItems.some(
        (item) =>
          (scrapedData.url && item.url && item.url === scrapedData.url)
          || (scrapedData.imageUrl && item.garmentImageUrl && item.garmentImageUrl === scrapedData.imageUrl),
      ),
  );

  const canSaveToVault = Boolean(scrapedData && (scrapedData.imageUrl || tryOnImageUrl));
  const isInWardrobe = savedCurrentScan || alreadyInVault;

  const handleSaveToVault = async () => {
    if (!canSaveToVault || savingToVault || isInWardrobe) return;
    setSavingToVault(true);
    setVaultError("");
    try {
      await addVaultItem({
        title: scrapedData.title || "untitled product",
        url: scrapedData.url || "",
        garmentImageUrl: scrapedData.imageUrl || "",
        tryOnImageUrl: tryOnImageUrl || "",
        recommendedSize: sizingResult?.recommendedSize || "",
        isSuggestion: false,
      });
      setSavedCurrentScan(true);
    } catch (saveError) {
      setVaultError(saveError?.message || "could not save item to wardrobe.");
    } finally {
      setSavingToVault(false);
    }
  };

  const hasReferencePhoto = Boolean(userProfile.referenceImage?.trim());
  const showResultsSection = Boolean(
    scrapedData || sizeGuideImage || sizingLoading || sizingResult || sizingError,
  );
  const hasResettableState = Boolean(
    showResultsSection || scanError || captureError || overlayMode,
  );

  const navRef = useRef(null);
  const tabRefs = useRef({});
  const [indicatorStyle, setIndicatorStyle] = useState({ left: 0, width: 0 });

  useLayoutEffect(() => {
    const measure = () => {
      const btn = tabRefs.current[activeTab];
      if (!btn) return;
      setIndicatorStyle({ left: btn.offsetLeft, width: btn.offsetWidth });
    };
    measure();
    if (typeof ResizeObserver === "undefined" || !navRef.current) return undefined;
    const ro = new ResizeObserver(measure);
    ro.observe(navRef.current);
    return () => ro.disconnect();
  }, [activeTab, lang]);

  // In-panel custom keyboard shortcuts + Esc cancellation while pick overlay is open
  useEffect(() => {
    const onKeyDown = (event) => {
      if (overlayMode && (event.key === "Escape" || event.code === "Escape")) {
        event.preventDefault();
        event.stopPropagation();
        const activeMode = overlayMode;
        setOverlayMode(null);
        void sendToActiveTab({ action: "cancel_crop", mode: activeMode }).catch(() => {});
        return;
      }
      if (activeTab === "settings") return;
      const el = document.activeElement;
      if (
        el instanceof HTMLInputElement
        || el instanceof HTMLTextAreaElement
        || el instanceof HTMLSelectElement
        || el?.isContentEditable
      ) {
        return;
      }
      if (matchesShortcutEvent(event, settings.commands.scanPage)) {
        event.preventDefault();
        setActiveTab("scanner");
        void scanCurrentPage();
      } else if (matchesShortcutEvent(event, settings.commands.pickGarment)) {
        event.preventDefault();
        setActiveTab("scanner");
        void toggleOverlayCapture("pick_garment");
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [activeTab, overlayMode, scanCurrentPage, settings.commands, toggleOverlayCapture]);

  const isLockedKloztView = activeTab === "room";

  return (
    <div
      className={
        isLockedKloztView
          ? "h-screen overflow-hidden bg-transparent text-foreground flex flex-col"
          : "min-h-screen bg-transparent text-foreground flex flex-col"
      }
    >
      <canvas ref={cropCanvasRef} hidden />

      <nav ref={navRef} aria-label="klozt views" className="archive-nav shrink-0">
        <div
          className="archive-nav-indicator"
          style={{
            width: `${indicatorStyle.width}px`,
            transform: `translateX(${indicatorStyle.left}px)`,
          }}
          aria-hidden="true"
        />
        {TABS.map((tab) => {
          const active = activeTab === tab.id;
          const label = t(lang, tab.labelKey);
          const TabIcon = tab.icon;
          return (
            <button
              key={tab.id}
              ref={(node) => {
                if (node) tabRefs.current[tab.id] = node;
              }}
              type="button"
              aria-current={active ? "page" : undefined}
              onClick={() => setActiveTab(tab.id)}
              className="archive-tab"
            >
              <TabIcon size={14} weight={active ? "bold" : "regular"} className="shrink-0" aria-hidden="true" />
              <span className="truncate">{label}</span>
            </button>
          );
        })}
      </nav>

      <main
        key={activeTab}
        className={
          isLockedKloztView
            ? "archive-panel flex-1 min-h-0 flex flex-col overflow-hidden px-5 pt-4 pb-0"
            : "archive-panel flex-1 px-5 py-5"
        }
      >
        {activeTab === "scanner" && (
          <section aria-label={t(lang, "nav.scan")} className="space-y-5">
            {stylistPicks.length > 0 && (
              <button
                type="button"
                onClick={() => setActiveTab("room")}
                className="archive-btn w-full flex items-center justify-between gap-2 border-b border-success/40 pb-2.5 text-left cursor-pointer"
              >
                <span className="inline-flex items-center gap-1.5 font-mono text-[11px] text-success">
                  <Sparkle size={12} weight="fill" aria-hidden="true" />
                  {stylistPicks.length} {t(lang, stylistPicks.length === 1 ? "scan.stylistPick" : "scan.stylistPicks")}
                </span>
                <span className="font-mono text-[11px] text-muted">{t(lang, "scan.view")}</span>
              </button>
            )}

            <div className="space-y-3">
              <div className="grid grid-cols-2 gap-2.5">
                <button
                  type="button"
                  onClick={() => void scanCurrentPage()}
                  disabled={scanning}
                  title={`${t(lang, "settings.cmdScanPage")} (${settings.commands.scanPage})`}
                  className="inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-none bg-primary text-primary-foreground border border-primary h-10 px-3 text-[12.5px] font-medium transition-opacity duration-200 hover:opacity-88 disabled:opacity-45 disabled:cursor-wait focus-visible:outline-none cursor-pointer"
                >
                  <Scan size={15} aria-hidden="true" />
                  <span>{scanning ? t(lang, "scan.scanning") : t(lang, "scan.scan")}</span>
                </button>
                <button
                  type="button"
                  onClick={() => void toggleOverlayCapture("pick_garment")}
                  title={`${t(lang, "settings.cmdPickGarment")} (${settings.commands.pickGarment})`}
                  className={`inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-none border h-10 px-3 text-[12.5px] font-medium focus-visible:outline-none focus-visible:border-foreground cursor-pointer ${
                    overlayMode === "pick_garment"
                      ? "bg-primary text-primary-foreground border-primary"
                      : "archive-btn bg-transparent text-foreground border-border"
                  }`}
                >
                  <Crosshair size={15} aria-hidden="true" />
                  <span>{overlayMode === "pick_garment" ? t(lang, "scan.cancel") : t(lang, "scan.pick")}</span>
                </button>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
                <label className="inline-flex items-center gap-2 text-[12px] text-muted hover:text-foreground transition-colors cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={autoScanEnabled}
                    onChange={toggleAutoScan}
                    className="h-3.5 w-3.5 accent-primary cursor-pointer"
                  />
                  <span>{t(lang, "scan.autoScan")}</span>
                </label>
                {hasResettableState && (
                  <button
                    type="button"
                    onClick={() => void handleResetScan()}
                    title={t(lang, "scan.reset")}
                    className="inline-flex items-center gap-1 font-mono text-[11px] text-muted hover:text-foreground transition-colors cursor-pointer"
                  >
                    <ArrowCounterClockwise size={12} aria-hidden="true" />
                    {t(lang, "scan.reset")}
                  </button>
                )}
              </div>
            </div>

            {overlayMode && (
              <p
                role="status"
                className="font-mono border-l-2 border-foreground pl-3 py-1 text-[11.5px] text-foreground"
              >
                {t(lang, "scan.pickHint")}
              </p>
            )}
            {scanError && (
              <p className="font-mono text-[12px] text-destructive" role="alert">
                {scanError}
              </p>
            )}
            {captureError && captureError !== scanError && (
              <p className="font-mono text-[12px] text-destructive" role="alert">
                {captureError}
              </p>
            )}

            {!showResultsSection && !scanError && !captureError && !overlayMode && (
              <p className="m-0 pt-3.5 border-t border-border/50 text-[12.5px] leading-relaxed text-muted">
                {t(lang, "scan.empty")}
              </p>
            )}

            {scrapedData && (
              <article className="pt-4 border-t border-border/70 flex flex-col gap-3.5">
                {tryOnLoading ? (
                  <div
                    aria-busy="true"
                    aria-live="polite"
                    className="relative w-full aspect-[3/4] border border-border/80 bg-surface overflow-hidden flex items-center justify-center"
                  >
                    {baseAvatarUrl && (
                      <img
                        src={baseAvatarUrl}
                        alt=""
                        aria-hidden="true"
                        className="w-full h-full object-contain opacity-35"
                      />
                    )}
                    <div className="absolute inset-x-6 bottom-5 h-0.5 bg-border overflow-hidden">
                      <div className="h-full w-1/2 bg-primary animate-pulse" />
                    </div>
                  </div>
                ) : tryOnImageUrl || baseAvatarUrl ? (
                  <div className="w-full aspect-[3/4] border border-border/80 bg-surface overflow-hidden flex items-center justify-center">
                    <img
                      src={tryOnImageUrl || baseAvatarUrl}
                      alt={scrapedData.title || "avatar preview"}
                      className="w-full h-full object-contain"
                    />
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => setActiveTab("settings")}
                    aria-label={t(lang, "scan.addAvatarInProfile")}
                    title={t(lang, "scan.addAvatarInProfile")}
                    className="w-full aspect-[3/4] border border-dashed border-border/90 bg-surface/60 hover:border-foreground transition-colors flex items-center justify-center text-muted hover:text-foreground cursor-pointer"
                  >
                    <UserPlus size={28} weight="light" aria-hidden="true" />
                  </button>
                )}

                {scrapedData.imageUrl && (
                  <div className="w-full aspect-[4/3] border border-border/80 bg-surface p-3 flex items-center justify-center overflow-hidden">
                    <img
                      src={scrapedData.imageUrl}
                      alt={scrapedData.title || "scraped product"}
                      className="max-w-full max-h-full object-contain mix-blend-multiply"
                    />
                  </div>
                )}

                <div className="flex flex-col gap-1">
                  <h2 className="text-[13.5px] font-semibold leading-snug tracking-tight text-foreground line-clamp-2">
                    {scrapedData.title || "untitled page"}
                  </h2>
                  {scrapedData.source && (
                    <span className="font-mono text-[10.5px] text-muted">
                      {scrapedData.source.replace(/^www\./i, "")}
                    </span>
                  )}
                </div>
              </article>
            )}

            {showResultsSection && (
              <div className="space-y-4">
                <section aria-label="sizing analysis" className="space-y-3">
                  {sizeGuideImage && (
                    <figure className="m-0 space-y-1">
                      <div className="overflow-hidden border border-border/80 archive-sheet">
                        <img
                          src={sizeGuideImage}
                          alt="captured size guide crop"
                          className="w-full max-h-40 object-contain"
                        />
                      </div>
                      <figcaption className="flex items-center justify-between gap-2 font-mono text-[10px] text-muted">
                        <span>cropped chart</span>
                        <button
                          type="button"
                          onClick={() => {
                            setSizeGuideImage(null);
                            setSizingError("");
                          }}
                          className="inline-flex items-center gap-0.5 text-muted hover:text-foreground cursor-pointer"
                        >
                          <X size={10} aria-hidden="true" /> clear
                        </button>
                      </figcaption>
                    </figure>
                  )}

                  {scrapedData && (scrapedData.sizeChart || scrapedData.sizeChartImageUrl || scrapedData.availableSizes?.length > 0) && (
                    <div className="border-t border-border/70 pt-3">
                      <button
                        type="button"
                        onClick={() => setChartExpanded((open) => !open)}
                        aria-expanded={chartExpanded}
                        className="w-full flex items-center justify-between gap-2 text-left cursor-pointer"
                      >
                        <span className="inline-flex items-center gap-2 min-w-0">
                          <Ruler size={13} className="shrink-0 text-muted" aria-hidden="true" />
                          <span className="font-mono text-[11px] text-foreground shrink-0">
                            {t(lang, "scan.sizeChart")}
                          </span>
                        </span>
                        <span className="inline-flex items-center gap-2 shrink-0">
                          {!sizingLoading && sizingResult?.recommendedSize && (
                            <span className="font-mono bg-primary text-primary-foreground px-2 py-0.5 text-[11px] font-bold">
                              {sizingResult.recommendedSize}
                            </span>
                          )}
                          {chartExpanded ? (
                            <CaretUp size={12} className="shrink-0 text-muted" aria-hidden="true" />
                          ) : (
                            <CaretDown size={12} className="shrink-0 text-muted" aria-hidden="true" />
                          )}
                        </span>
                      </button>

                      {chartExpanded && (
                        <div className="pt-2.5 space-y-2">
                          {scrapedData.availableSizes?.length > 0 && (
                            <div className="flex flex-wrap gap-1 max-h-28 overflow-y-auto pr-0.5">
                              {scrapedData.availableSizes.map((sz) => {
                                const isPick = cellMatchesRecommendedSize(sz, sizingResult?.recommendedSize);
                                return (
                                  <span
                                    key={sz}
                                    className={`font-mono border px-1.5 py-0.5 text-[10px] ${
                                      isPick
                                        ? "bg-primary text-primary-foreground border-primary font-bold"
                                        : "border-border/70 text-foreground"
                                    }`}
                                  >
                                    {sz}
                                  </span>
                                );
                              })}
                            </div>
                          )}

                          {scrapedData.sizeChartImageUrl && !sizeGuideImage && (
                            <div className="overflow-hidden border border-border/80 archive-sheet">
                              <img
                                src={scrapedData.sizeChartImageUrl}
                                alt="auto-detected size chart from page"
                                className="w-full max-h-40 object-contain"
                              />
                            </div>
                          )}

                          {scrapedData.sizeChart?.headers?.length > 0 && scrapedData.sizeChart?.rows?.length > 0 && (
                            <div className="max-h-56 overflow-auto border border-border/70 archive-sheet">
                              <table className="w-full border-collapse text-left font-mono text-[10px]">
                                <thead className="sticky top-0 bg-surface-subtle border-b border-border/70">
                                  <tr>
                                    {scrapedData.sizeChart.headers.map((header, idx) => (
                                      <th
                                        key={`${header}-${idx}`}
                                        className="px-2 py-1 font-semibold text-muted whitespace-nowrap"
                                      >
                                        {header}
                                      </th>
                                    ))}
                                  </tr>
                                </thead>
                                <tbody className="divide-y divide-border/50">
                                  {scrapedData.sizeChart.rows.map((row, rowIdx) => {
                                    const rowHighlighted = row.some((cell, cellIdx) =>
                                      cellMatchesRecommendedSize(
                                        cell,
                                        sizingResult?.recommendedSize,
                                        scrapedData.sizeChart.headers[cellIdx] || "",
                                      ),
                                    );
                                    return (
                                      <tr
                                        key={rowIdx}
                                        className={
                                          rowHighlighted
                                            ? "bg-primary/10 text-foreground font-bold"
                                            : "text-foreground/90"
                                        }
                                      >
                                        {row.map((cell, cellIdx) => (
                                          <td key={cellIdx} className="px-2 py-1 whitespace-nowrap">
                                            {cell}
                                          </td>
                                        ))}
                                      </tr>
                                    );
                                  })}
                                </tbody>
                              </table>
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  )}
                </section>

                {canSaveToVault && (
                  <div className="flex items-center gap-2.5 pt-1">
                    <button
                      type="button"
                      onClick={handleSaveToVault}
                      disabled={savingToVault || isInWardrobe}
                      className={`flex-1 inline-flex items-center justify-center gap-2 border h-11 px-4 text-[13px] font-medium transition-opacity disabled:cursor-default cursor-pointer ${
                        isInWardrobe
                          ? "border-border text-muted"
                          : "bg-primary text-primary-foreground border-primary hover:opacity-88"
                      }`}
                    >
                      {isInWardrobe ? (
                        <>
                          <Check size={15} weight="bold" aria-hidden="true" /> {t(lang, "scan.saved")}
                        </>
                      ) : (
                        <>
                          <Plus size={15} weight="bold" aria-hidden="true" />
                          {savingToVault ? t(lang, "scan.saving") : t(lang, "scan.saveToVault")}
                        </>
                      )}
                    </button>
                    {isInWardrobe && (
                      <button
                        type="button"
                        onClick={() => setActiveTab("room")}
                        className="archive-btn border border-border h-11 px-4 text-[13px] font-medium text-foreground cursor-pointer"
                      >
                        {t(lang, "nav.klozt")} →
                      </button>
                    )}
                  </div>
                )}

                {vaultError && (
                  <p className="m-0 font-mono text-[11px] text-destructive" role="alert">
                    {vaultError}
                  </p>
                )}
              </div>
            )}
          </section>
        )}

        {activeTab === "room" && (
          <DressingRoomTab
            language={lang}
            baseAvatarUrl={baseAvatarUrl}
            currentAvatarState={currentAvatarState}
            appliedLayers={appliedLayers}
            layering={layering}
            layerError={layerError}
            vaultItems={vaultItems}
            vaultLoading={vaultLoading}
            vaultError={vaultLoadError}
            pickingGarment={overlayMode === "pick_garment"}
            onApplyGarment={handleApplyGarmentLayer}
            onRemoveItem={removeVaultItem}
            onPickGarment={() => void toggleOverlayCapture("pick_garment")}
            onUndo={handleUndoLayer}
            onReset={handleResetLayers}
            onOpenSettings={() => setActiveTab("settings")}
            onOpenScanner={() => setActiveTab("scanner")}
          />
        )}

        {activeTab === "hunt" && (
          <HuntTab
            language={lang}
            currency={settings.currency}
            onTryOnItem={(item) => {
              setActiveTab("room");
              void handleApplyGarmentLayer({
                imageUrl: item.imageUrl,
                title: item.title,
                description: item.description || item.title,
                source: item.source || "search",
              });
            }}
          />
        )}

        {activeTab === "settings" && (
          <SettingsTab
            settings={settings}
            onUpdateSettings={updateSettings}
            userId={userId}
            onProfileSync={setUserProfile}
          />
        )}
      </main>
    </div>
  );
}

export function App() {
  return (
    <AuthGate>
      {({ userId }) => <KloztWorkspace userId={userId} />}
    </AuthGate>
  );
}
