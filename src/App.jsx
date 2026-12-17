import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { CoatHanger, GearSix, MagnifyingGlass, Scan } from "@phosphor-icons/react";
import { AuthGate } from "./components/AuthGate.jsx";
import { DressingRoomTab } from "./components/DressingRoomTab.jsx";
import { HuntTab } from "./components/HuntTab.jsx";
import { ScanTab } from "./components/ScanTab.jsx";
import { SettingsTab } from "./components/SettingsTab.jsx";
import { useProfile, useVault } from "./hooks/useSupabaseData.js";
import {
  cropScreenshot,
  readAddedStores,
  sendToActiveTab,
} from "./lib/chrome-bridge.js";
import { matchWithWardrobe } from "./lib/fit-engine.js";
import {
  buildCompareQuery,
  convertPrice,
  DEFAULT_STORES,
  detectStoreFromHost,
} from "./lib/hunter.js";
import {
  loadSettings,
  matchesShortcutEvent,
  persistSettings,
  sanitizeSettings,
  SETTINGS_STORAGE_KEY,
  t,
} from "./lib/settings.js";
import { footLengthCmToEu, recommendSizeLocally } from "./lib/size-chart.js";
import { fetchUserProfile } from "./lib/supabase.js";
import { createWatch, getTotalUnreadDrops, readWatches, writeWatches } from "./lib/watches.js";
import { analyzeSizeGuideImage, analyzeSizing, verifyGarmentItem } from "./services/anthropic.js";
import { generateMultiTryOn, generateTryOn } from "./services/fal.js";

const TABS = [
  { id: "scanner", labelKey: "nav.scan", icon: Scan },
  { id: "room", labelKey: "nav.klozt", icon: CoatHanger },
  { id: "hunt", labelKey: "nav.search", icon: MagnifyingGlass },
  { id: "settings", labelKey: "nav.settings", icon: GearSix },
];

let latestScanTriggerId = 0;
let latestScanRequestId = 0;
let latestLayerRequestId = 0;

function KloztWorkspace({ userId, session }) {
  const [activeTab, setActiveTab] = useState("scanner");

  // Single source of truth for profile & wardrobe (shared cleanly across all 4 tabs)
  const profileState = useProfile(userId);
  const { profile: userProfile, setProfile: setUserProfile, loading: profileLoading } = profileState;
  const {
    items: vaultItems,
    savedItems,
    stylistPicks,
    loading: vaultLoading,
    error: vaultLoadError,
    addItem: addVaultItem,
    removeItem: removeVaultItem,
  } = useVault(userId);

  // Dressing room (klozt) layering state
  const [appliedLayers, setAppliedLayers] = useState([]);
  const [layering, setLayering] = useState(false);
  const [layerProgressText, setLayerProgressText] = useState("");
  const [layerError, setLayerError] = useState("");

  const baseAvatarUrl = userProfile.referenceImage?.trim() || "";
  const currentAvatarState = appliedLayers.length
    ? appliedLayers[appliedLayers.length - 1].imageUrl
    : baseAvatarUrl;

  const currentAvatarRef = useRef(currentAvatarState);
  useEffect(() => {
    currentAvatarRef.current = currentAvatarState;
  }, [currentAvatarState]);

  const userProfileRef = useRef(userProfile);
  useEffect(() => {
    userProfileRef.current = userProfile;
  }, [userProfile]);

  // Settings & i18n
  const [settings, setSettings] = useState(() => loadSettings());
  const autoScanEnabled = settings.autoScan;
  const lang = settings.language;

  const settingsRef = useRef(settings);
  useEffect(() => {
    settingsRef.current = settings;
  }, [settings]);

  useEffect(() => {
    persistSettings(settingsRef.current);
  }, []);

  // Keep settings synced across multiple open side-panel instances
  useEffect(() => {
    if (typeof chrome === "undefined" || !chrome.storage?.onChanged) return undefined;
    const onStorageChange = (changes, area) => {
      if (area !== "local" || !changes[SETTINGS_STORAGE_KEY]?.newValue) return;
      const incoming = sanitizeSettings(changes[SETTINGS_STORAGE_KEY].newValue);
      setSettings((current) =>
        JSON.stringify(current) === JSON.stringify(incoming) ? current : incoming,
      );
    };
    chrome.storage.onChanged.addListener(onStorageChange);
    return () => chrome.storage.onChanged.removeListener(onStorageChange);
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

  // Scan tab state
  const [scrapedData, setScrapedData] = useState(null);
  const [scanning, setScanning] = useState(false);
  const [scanError, setScanError] = useState("");
  const [sizingResult, setSizingResult] = useState(null);
  const [sizingLoading, setSizingLoading] = useState(false);
  const [sizingError, setSizingError] = useState("");
  const [tryOnImageUrl, setTryOnImageUrl] = useState(null);
  const [tryOnLoading, setTryOnLoading] = useState(false);
  const [savingToVault, setSavingToVault] = useState(false);
  const [savedCurrentScan, setSavedCurrentScan] = useState(false);
  const [vaultError, setVaultError] = useState("");
  const [overlayMode, setOverlayMode] = useState(null); // null | "size_guide" | "pick_garment"
  const [sizeGuideImage, setSizeGuideImage] = useState(null);
  const [captureError, setCaptureError] = useState("");
  const [chartExpanded, setChartExpanded] = useState(false);
  const [garmentVerdict, setGarmentVerdict] = useState(null); // null | { status: "verifying"|"allowed"|"rejected", category, message, source }

  // Agentic compare & drop-watch state
  const [unreadDrops, setUnreadDrops] = useState(0);
  const [comparing, setComparing] = useState(false);
  const [compareRan, setCompareRan] = useState(false);
  const [compareResults, setCompareResults] = useState([]);
  const [compareStats, setCompareStats] = useState([]);
  const [compareError, setCompareError] = useState("");
  const [watchedCurrentScan, setWatchedCurrentScan] = useState(false);

  const cropCanvasRef = useRef(null);
  const scrapedDataRef = useRef(null);

  useEffect(() => {
    scrapedDataRef.current = scrapedData;
  }, [scrapedData]);

  // Live watch unread count sync
  useEffect(() => {
    const syncUnread = async () => {
      if (typeof chrome !== "undefined" && chrome.runtime?.sendMessage) {
        const reply = await chrome.runtime.sendMessage({ action: "get_watches" }).catch(() => null);
        if (reply?.ok && Array.isArray(reply.watches)) {
          setUnreadDrops(getTotalUnreadDrops(reply.watches));
          return;
        }
      }
      const local = await readWatches();
      setUnreadDrops(getTotalUnreadDrops(local));
    };
    void syncUnread();
    if (typeof chrome === "undefined" || !chrome.runtime?.onMessage) return undefined;
    const onWatchUpdate = (message) => {
      if (message?.action === "watches_updated" && Array.isArray(message.watches)) {
        setUnreadDrops(getTotalUnreadDrops(message.watches));
      }
    };
    chrome.runtime.onMessage.addListener(onWatchUpdate);
    return () => chrome.runtime.onMessage.removeListener(onWatchUpdate);
  }, []);

  // Resume or settle persistent background try-on jobs if side panel was closed/reopened
  useEffect(() => {
    if (typeof chrome === "undefined" || !chrome.runtime?.sendMessage) return undefined;
    const applyJobSnapshot = (job) => {
      if (!job) return;
      const isScanOrigin = job.origin === "scan";
      if (job.status === "running" || job.status === "queued") {
        if (isScanOrigin) {
          setTryOnLoading(true);
        } else {
          setLayering(true);
          const step = Math.min(job.totalSteps || 1, (job.completedSteps || 0) + 1);
          const currentLang = settingsRef.current.language;
          setLayerProgressText(
            (job.totalSteps || 1) > 1
              ? t(currentLang, "klozt.tryingOnStep", { step, total: job.totalSteps })
              : t(currentLang, "klozt.tryingOn"),
          );
        }
      } else if (job.status === "completed" && job.resultUrl) {
        if (isScanOrigin) {
          setTryOnLoading(false);
          setTryOnImageUrl(job.resultUrl);
        } else {
          setLayering(false);
          setLayerProgressText("");
        }
        setAppliedLayers((current) => {
          if (current.some((layer) => layer.imageUrl === job.resultUrl)) return current;
          const label = (job.items || []).map((i) => i.title).filter(Boolean).join(" + ") || "outfit";
          return [
            ...current,
            {
              imageUrl: job.resultUrl,
              label,
              source: isScanOrigin ? "scanner" : "klozt",
              cached: false,
              appliedAt: job.updatedAt || Date.now(),
            },
          ];
        });
      } else if (job.status === "failed") {
        if (isScanOrigin) {
          setTryOnLoading(false);
        } else {
          setLayering(false);
          setLayerProgressText("");
          if (job.error) setLayerError(job.error);
        }
      }
    };

    void chrome.runtime.sendMessage({ action: "get_tryon_jobs" }).then((reply) => {
      const latest = (reply?.jobs || [])[0];
      if (!latest) return;
      const recent = Date.now() - (latest.updatedAt || latest.createdAt || 0) < 10 * 60 * 1000;
      if (latest.status === "running" || latest.status === "queued" || (latest.status === "completed" && recent)) {
        applyJobSnapshot(latest);
      }
    }).catch(() => {});

    const onJobMessage = (message) => {
      if (message?.action === "tryon_job_updated" && message.job) {
        applyJobSnapshot(message.job);
      }
    };
    chrome.runtime.onMessage.addListener(onJobMessage);
    return () => chrome.runtime.onMessage.removeListener(onJobMessage);
  }, []);

  const resetCompareAndWatchState = () => {
    setComparing(false);
    setCompareRan(false);
    setCompareResults([]);
    setCompareStats([]);
    setCompareError("");
    setWatchedCurrentScan(false);
  };

  const handleResetScan = useCallback(async () => {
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
    setTryOnLoading(false);
    setScanError("");
    setCaptureError("");
    setSavedCurrentScan(false);
    setVaultError("");
    setChartExpanded(false);
    setGarmentVerdict(null);
    resetCompareAndWatchState();
  }, [overlayMode]);

  const runProductPipeline = useCallback(async (normalizedScraped) => {
    const requestId = ++latestScanRequestId;
    setScrapedData(normalizedScraped);
    setSizeGuideImage(null);
    setScanError("");
    setCaptureError("");
    setSavedCurrentScan(false);
    setVaultError("");
    setChartExpanded(false);
    setGarmentVerdict({ status: "verifying", category: null, message: "", source: "" });
    resetCompareAndWatchState();
    setSizingResult(null);
    setSizingError("");
    setSizingLoading(true);
    setTryOnImageUrl(null);
    setTryOnLoading(false);

    // Run fashion-only verification in parallel with cached profile lookup so
    // approved garments never block on a redundant sequential Supabase roundtrip.
    const [verdict, latestProfile] = await Promise.all([
      verifyGarmentItem(normalizedScraped, {
        language: settingsRef.current.language,
      }),
      fetchUserProfile(userId).catch(() => userProfileRef.current),
    ]);
    if (latestScanRequestId !== requestId) return;

    if (!verdict.allowed) {
      setGarmentVerdict({
        status: "rejected",
        category: null,
        message: verdict.message,
        source: verdict.source,
      });
      setSizingLoading(false);
      setTryOnLoading(false);
      return;
    }

    const verifiedScraped = {
      ...normalizedScraped,
      wardrobeCategory: verdict.category,
    };
    setScrapedData(verifiedScraped);
    setGarmentVerdict({
      status: "allowed",
      category: verdict.category,
      message: "",
      source: verdict.source,
    });
    setUserProfile(latestProfile);

    // Instant optimistic local sizing (< 1 ms) so the recommended size badge renders
    // immediately while Claude refines fit notes in the background.
    const optimisticSize = recommendSizeLocally(verifiedScraped, latestProfile, {
      language: settingsRef.current.language,
      sizeSystem: settingsRef.current.sizeSystem,
      fitPreference: latestProfile.fitPreference,
    });
    if (optimisticSize?.recommendedSize) {
      setSizingResult({ ...optimisticSize, cached: false, optimistic: true });
      setSizingLoading(false);
    }

    const activeAvatarUrl = currentAvatarRef.current || latestProfile.referenceImage;
    if (verifiedScraped.imageUrl && activeAvatarUrl) {
      setTryOnLoading(true);
    }

    const sizingTask = (async () => {
      try {
        const result = await analyzeSizing(verifiedScraped, latestProfile, {
          language: settingsRef.current.language,
          sizeSystem: settingsRef.current.sizeSystem,
          fitPreference: latestProfile.fitPreference,
        });
        if (latestScanRequestId === requestId && result) {
          setSizingResult(result);
        }
      } catch (err) {
        if (latestScanRequestId === requestId) {
          setSizingError(err?.message || t(settingsRef.current.language, "err.sizingFailed"));
        }
      } finally {
        if (latestScanRequestId === requestId) setSizingLoading(false);
      }
    })();

    const tryOnTask = (async () => {
      if (!verifiedScraped.imageUrl || !activeAvatarUrl) {
        if (latestScanRequestId === requestId) setTryOnLoading(false);
        return;
      }
      try {
        let hitCache = false;
        const generatedUrl = await generateTryOn(
          verifiedScraped.imageUrl,
          { ...latestProfile, referenceImage: activeAvatarUrl },
          {
            origin: "scan",
            title: verifiedScraped.title || "scanned garment",
            description: verifiedScraped.title || verifiedScraped.description || "clothing garment",
            category: verifiedScraped.category || verifiedScraped.wardrobeCategory || "",
            source: verifiedScraped.source || "scanner",
            onCacheHit: () => {
              hitCache = true;
            },
          },
        );
        if (latestScanRequestId === requestId) {
          setTryOnImageUrl(generatedUrl);
          setAppliedLayers((current) => {
            if (current.some((layer) => layer.imageUrl === generatedUrl)) return current;
            return [
              ...current,
              {
                imageUrl: generatedUrl,
                label: verifiedScraped.title || "scanned garment",
                source: verifiedScraped.source || "scanner",
                cached: hitCache,
                appliedAt: Date.now(),
              },
            ];
          });
        }
      } catch {
        // fail gracefully on scan hero — base avatar remains displayed cleanly
      } finally {
        if (latestScanRequestId === requestId) setTryOnLoading(false);
      }
    })();

    await Promise.allSettled([sizingTask, tryOnTask]);
  }, [setUserProfile, userId, userProfile.referenceImage]);

  const scanCurrentPage = useCallback(async ({ silentInternalPage = false } = {}) => {
    const triggerId = ++latestScanTriggerId;
    setScanning(true);
    setScanError("");
    setCaptureError("");

    try {
      const { tab, response } = await sendToActiveTab({ action: "GET_PRODUCT_INFO" });
      if (latestScanTriggerId !== triggerId) return;
      if (!response) {
        setScanError(t(settingsRef.current.language, "err.noProduct"));
        return;
      }

      const normalizedScraped = {
        ...response,
        imageUrl: response.imageUrl || response.image || null,
        url: response.url || tab.url || "",
      };

      setScanning(false);
      await runProductPipeline(normalizedScraped);
    } catch (requestError) {
      if (latestScanTriggerId === triggerId) {
        if (!(silentInternalPage && requestError?.isInternalPage)) {
          setScanError(requestError?.message || t(settingsRef.current.language, "err.scanFailed"));
        }
      }
    } finally {
      if (latestScanTriggerId === triggerId) setScanning(false);
    }
  }, [runProductPipeline]);

  // Clear stale tab errors on tab switch & trigger auto-scan when enabled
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
    return () => chrome.tabs.onActivated.removeListener(handleTabActivated);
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
      } else if (typeof changeInfo.url === "string" && tab.status === "complete") {
        // SPA client-side pushState navigation (Next.js/React) while document stays complete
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
      setCaptureError(requestError?.message || t(settingsRef.current.language, "err.overlayFailed"));
    }
  }, [overlayMode]);

  const handleApplyGarmentLayer = useCallback(async ({ imageUrl, title, description, url = "", source = "vault" }) => {
    const currentLang = settingsRef.current.language;
    if (!imageUrl) {
      setLayerError(t(currentLang, "err.noImage"));
      return;
    }

    const requestId = ++latestLayerRequestId;
    setLayering(true);
    setLayerProgressText(source === "klozt" ? t(currentLang, "klozt.tryingOn") : t(currentLang, "klozt.verifying"));
    setLayerError("");

    try {
      // Verify newly picked / external items in parallel with cached profile lookup
      const profilePromise = fetchUserProfile(userId).catch(() => userProfileRef.current);
      if (source !== "klozt") {
        const verdict = await verifyGarmentItem(
          { imageUrl, title, description, url, source },
          { language: currentLang },
        );
        if (latestLayerRequestId !== requestId) return;
        if (!verdict.allowed) {
          setLayerError(verdict.message || t(currentLang, "search.onlyFashion"));
          return;
        }
        setLayerProgressText(t(currentLang, "klozt.tryingOn"));
      }

      const latestProfile = await profilePromise;
      if (latestLayerRequestId !== requestId) return;
      setUserProfile(latestProfile);
      const activeAvatarUrl = currentAvatarRef.current || latestProfile.referenceImage;

      let hitCache = false;
      const compositeUrl = await generateTryOn(
        imageUrl,
        { ...latestProfile, referenceImage: activeAvatarUrl },
        {
          origin: "room",
          title: title || "garment",
          description: description || title || "clothing garment",
          source,
          onCacheHit: () => {
            hitCache = true;
          },
        },
      );

      if (latestLayerRequestId === requestId) {
        setAppliedLayers((current) => {
          if (current.some((layer) => layer.imageUrl === compositeUrl)) return current;
          return [
            ...current,
            {
              imageUrl: compositeUrl,
              label: title || "garment",
              source,
              cached: hitCache,
              appliedAt: Date.now(),
            },
          ];
        });
      }
    } catch (err) {
      if (latestLayerRequestId === requestId) {
        setLayerError(err?.message || t(currentLang, "err.tryOnFailed"));
      }
    } finally {
      if (latestLayerRequestId === requestId) {
        setLayering(false);
        setLayerProgressText("");
      }
    }
  }, [setUserProfile, userId]);

  const handleApplyMultiGarments = useCallback(async (pieces) => {
    const cleanPieces = (Array.isArray(pieces) ? pieces : []).filter((p) => p?.imageUrl).slice(0, 3);
    if (!cleanPieces.length) return;

    const requestId = ++latestLayerRequestId;
    const currentLang = settingsRef.current.language;
    setLayering(true);
    setLayerProgressText(
      cleanPieces.length > 1
        ? t(currentLang, "klozt.tryingOnStep", { step: 1, total: cleanPieces.length })
        : t(currentLang, "klozt.tryingOn"),
    );
    setLayerError("");

    try {
      const latestProfile = await fetchUserProfile(userId);
      setUserProfile(latestProfile);
      const activeAvatarUrl = currentAvatarRef.current || latestProfile.referenceImage;

      let hitCache = false;
      const compositeUrl = await generateMultiTryOn(cleanPieces, activeAvatarUrl, {
        origin: "room",
        onCacheHit: () => {
          hitCache = true;
        },
        onProgress: (job) => {
          if (latestLayerRequestId !== requestId) return;
          const step = Math.min(job.totalSteps || cleanPieces.length, (job.completedSteps || 0) + 1);
          setLayerProgressText(
            t(settingsRef.current.language, "klozt.tryingOnStep", {
              step,
              total: job.totalSteps || cleanPieces.length,
            }),
          );
        },
      });

      if (latestLayerRequestId === requestId) {
        setAppliedLayers((current) => {
          if (current.some((layer) => layer.imageUrl === compositeUrl)) return current;
          return [
            ...current,
            {
              imageUrl: compositeUrl,
              label: cleanPieces.map((p) => p.title).filter(Boolean).join(" + ") || "outfit",
              source: "klozt",
              cached: hitCache,
              appliedAt: Date.now(),
            },
          ];
        });
      }
    } catch (err) {
      if (latestLayerRequestId === requestId) {
        setLayerError(err?.message || t(currentLang, "err.outfitFailed"));
      }
    } finally {
      if (latestLayerRequestId === requestId) {
        setLayering(false);
        setLayerProgressText("");
      }
    }
  }, [setUserProfile, userId]);

  // Content-script / command message router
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
            url: message.garment.url || "",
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
        setCaptureError(message.error || t(settingsRef.current.language, "err.captureFailed"));
        return;
      }

      if (message?.action !== "crop_captured" || !message.screenshotDataUrl || !message.rect) return;

      const mode = message.mode || "size_guide";
      setOverlayMode(null);
      setCaptureError("");

      if (mode === "pick_garment") {
        void (async () => {
          try {
            const croppedGarment = await cropScreenshot(cropCanvasRef.current, message.screenshotDataUrl, message.rect);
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
              await handleApplyGarmentLayer(picked);
            } else {
              setActiveTab("scanner");
              await runProductPipeline(picked);
            }
          } catch (err) {
            setCaptureError(err?.message || t(settingsRef.current.language, "err.cropFailed"));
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
          const croppedBase64 = await cropScreenshot(cropCanvasRef.current, message.screenshotDataUrl, message.rect);
          if (latestScanRequestId !== requestId) return;
          setSizeGuideImage(croppedBase64);

          const latestProfile = await fetchUserProfile(userId);
          setUserProfile(latestProfile);
          const visionResult = await analyzeSizeGuideImage(
            croppedBase64,
            latestProfile,
            scrapedDataRef.current,
            { language: settingsRef.current.language },
          );
          if (latestScanRequestId === requestId) setSizingResult(visionResult);
        } catch (err) {
          if (latestScanRequestId === requestId) {
            setSizingError(err?.message || t(settingsRef.current.language, "err.sizeGuideFailed"));
          }
        } finally {
          if (latestScanRequestId === requestId) setSizingLoading(false);
        }
      })();
    };

    chrome.runtime.onMessage.addListener(handleRuntimeMessage);
    return () => chrome.runtime.onMessage.removeListener(handleRuntimeMessage);
  }, [activeTab, handleApplyGarmentLayer, runProductPipeline, scanCurrentPage, setUserProfile, userId]);

  const handleUndoLayer = useCallback(() => {
    setLayerError("");
    setAppliedLayers((current) => current.slice(0, -1));
  }, []);

  const handleResetLayers = useCallback(() => {
    setLayerError("");
    setAppliedLayers([]);
  }, []);

  // Derived scan/wardrobe state
  const alreadyInVault = Boolean(
    scrapedData
      && savedItems.some(
        (item) =>
          (scrapedData.url && item.url && item.url === scrapedData.url)
          || (scrapedData.imageUrl && item.garmentImageUrl && item.garmentImageUrl === scrapedData.imageUrl),
      ),
  );
  const canSaveToVault = Boolean(
    scrapedData
      && (scrapedData.imageUrl || tryOnImageUrl)
      && garmentVerdict?.status === "allowed",
  );
  const isInWardrobe = savedCurrentScan || alreadyInVault;

  const wardrobeMatch = useMemo(() => matchWithWardrobe(scrapedData, savedItems), [scrapedData, savedItems]);
  const similarDuplicates = useMemo(
    () => wardrobeMatch.duplicates.filter((d) => d.reason === "similar" || !alreadyInVault),
    [wardrobeMatch.duplicates, alreadyInVault],
  );

  const resolveCompareStores = useCallback(() => {
    const all = [...DEFAULT_STORES, ...readAddedStores()];
    const currentStore = detectStoreFromHost(scrapedData?.source || "");
    const filtered = all.filter((s) => s.id !== currentStore);
    const chosen = (filtered.length >= 2 ? filtered : all).slice(0, 4);
    return chosen.map((s) => (s.searchUrlTemplate ? s : s.id));
  }, [scrapedData?.source]);

  const handleCompareCurrentItem = async () => {
    if (!scrapedData?.title || comparing) return;
    if (typeof chrome === "undefined" || !chrome.runtime?.sendMessage) {
      setCompareError(t(settingsRef.current.language, "search.needsExtension"));
      return;
    }
    const query = buildCompareQuery(scrapedData.title, scrapedData.brandHint);
    if (!query) return;

    setComparing(true);
    setCompareRan(true);
    setCompareError("");
    setCompareResults([]);
    setCompareStats([]);

    const referencePrice = scrapedData.priceValue != null
      ? convertPrice(scrapedData.priceValue, scrapedData.currency || settings.currency, settings.currency)
      : null;

    try {
      const reply = await chrome.runtime.sendMessage({
        action: "hunt_stores",
        query,
        stores: resolveCompareStores(),
        size: sizingResult?.recommendedSize || "",
        currency: settings.currency,
        referencePrice,
      });
      if (!reply?.ok) {
        setCompareError(reply?.error || t(settingsRef.current.language, "err.compareFailed"));
        return;
      }
      setCompareResults((reply.items || []).slice(0, 4));
      setCompareStats(reply.storeStats || []);
    } catch (err) {
      setCompareError(err?.message || t(settingsRef.current.language, "err.compareFailed"));
    } finally {
      setComparing(false);
    }
  };

  const handleWatchCurrentItem = async () => {
    if (!scrapedData?.title || watchedCurrentScan) return;
    const query = buildCompareQuery(scrapedData.title, scrapedData.brandHint);
    if (!query) return;

    const maxPrice = scrapedData.priceValue != null
      ? convertPrice(scrapedData.priceValue, scrapedData.currency || settings.currency, settings.currency)
      : null;
    const payload = {
      query,
      size: sizingResult?.recommendedSize || "",
      maxPrice,
      currency: settings.currency,
      stores: resolveCompareStores(),
      intervalMinutes: 120,
    };

    if (typeof chrome !== "undefined" && chrome.runtime?.sendMessage) {
      const reply = await chrome.runtime.sendMessage({ action: "save_watch", watch: payload }).catch(() => null);
      if (reply?.ok) {
        setWatchedCurrentScan(true);
        return;
      }
    }
    const existing = await readWatches();
    const created = createWatch(payload);
    if (created) {
      await writeWatches([created, ...existing.filter((w) => w.query !== created.query || w.size !== created.size)]);
      setWatchedCurrentScan(true);
    }
  };

  const handleSaveToVault = async () => {
    if (!canSaveToVault || savingToVault || isInWardrobe) return;
    setSavingToVault(true);
    setVaultError("");
    try {
      let verifiedCategory = garmentVerdict?.category || scrapedData.wardrobeCategory || "";
      if (garmentVerdict?.status !== "allowed") {
        const recheck = await verifyGarmentItem(scrapedData, { language: settingsRef.current.language });
        if (!recheck.allowed) {
          setVaultError(recheck.message);
          return;
        }
        verifiedCategory = recheck.category;
      }
      await addVaultItem({
        title: scrapedData.title || "untitled product",
        url: scrapedData.url || "",
        garmentImageUrl: scrapedData.imageUrl || "",
        tryOnImageUrl: tryOnImageUrl || "",
        recommendedSize: sizingResult?.recommendedSize || "",
        category: verifiedCategory,
        isSuggestion: false,
      });
      setSavedCurrentScan(true);
    } catch (saveError) {
      setVaultError(saveError?.message || t(settingsRef.current.language, "err.saveFailed"));
    } finally {
      setSavingToVault(false);
    }
  };

  const handleSaveSearchItem = useCallback(async (item) => {
    const verdict = await verifyGarmentItem(
      {
        title: item.title,
        url: item.url,
        imageUrl: item.garmentImageUrl || item.imageUrl || "",
        source: item.store || "search",
      },
      { language: settingsRef.current.language },
    );
    if (!verdict.allowed) {
      throw new Error(verdict.message || t(settingsRef.current.language, "search.onlyFashion"));
    }
    return addVaultItem({
      ...item,
      category: verdict.category,
    });
  }, [addVaultItem]);

  const showResultsSection = Boolean(scrapedData || sizeGuideImage || sizingLoading || sizingResult || sizingError);
  const hasResettableState = Boolean(showResultsSection || scanError || captureError || overlayMode);

  // Sliding nav indicator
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

  // In-panel keyboard shortcuts + capture-phase Esc cancel
  useEffect(() => {
    const onKeyDown = (event) => {
      if (!event.isTrusted) return;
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
              {tab.id === "hunt" && unreadDrops > 0 && (
                <span className="shrink-0 font-mono text-[9.5px] leading-none bg-stamp text-stamp-foreground px-1 py-0.5">
                  {unreadDrops > 9 ? "9+" : unreadDrops}
                </span>
              )}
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
          <ScanTab
            lang={lang}
            currency={settings.currency}
            commands={settings.commands}
            stylistPicks={stylistPicks}
            scanning={scanning}
            autoScanEnabled={autoScanEnabled}
            overlayMode={overlayMode}
            hasResettableState={hasResettableState}
            scanError={scanError}
            captureError={captureError}
            showResultsSection={showResultsSection}
            scrapedData={scrapedData}
            baseAvatarUrl={baseAvatarUrl}
            tryOnLoading={tryOnLoading}
            tryOnImageUrl={tryOnImageUrl}
            sizeGuideImage={sizeGuideImage}
            sizingLoading={sizingLoading}
            sizingResult={sizingResult}
            chartExpanded={chartExpanded}
            similarDuplicates={similarDuplicates}
            wardrobeComplements={wardrobeMatch.complements}
            comparing={comparing}
            compareRan={compareRan}
            compareResults={compareResults}
            compareStats={compareStats}
            compareError={compareError}
            watchedCurrentScan={watchedCurrentScan}
            canSaveToVault={canSaveToVault}
            garmentVerdict={garmentVerdict}
            savingToVault={savingToVault}
            isInWardrobe={isInWardrobe}
            vaultError={vaultError}
            onScanPage={() => void scanCurrentPage()}
            onTogglePick={() => void toggleOverlayCapture("pick_garment")}
            onToggleAutoScan={(event) => updateSettings({ autoScan: event.target.checked })}
            onResetScan={() => void handleResetScan()}
            onToggleChartExpanded={() => setChartExpanded((open) => !open)}
            onClearSizeGuideImage={() => {
              setSizeGuideImage(null);
              setSizingError("");
            }}
            onCompare={() => void handleCompareCurrentItem()}
            onWatch={() => void handleWatchCurrentItem()}
            onSaveToVault={() => void handleSaveToVault()}
            onApplyComplement={({ imageUrl, title }) => {
              setActiveTab("room");
              void handleApplyGarmentLayer({ imageUrl, title, description: title, source: "klozt" });
            }}
            onOpenRoom={() => setActiveTab("room")}
            onOpenSettings={() => setActiveTab("settings")}
          />
        )}

        {activeTab === "room" && (
          <DressingRoomTab
            language={lang}
            baseAvatarUrl={baseAvatarUrl}
            currentAvatarState={currentAvatarState}
            appliedLayers={appliedLayers}
            layering={layering}
            layerProgressText={layerProgressText}
            layerError={layerError}
            vaultItems={vaultItems}
            vaultLoading={vaultLoading}
            vaultError={vaultLoadError}
            pickingGarment={overlayMode === "pick_garment"}
            onApplyGarment={handleApplyGarmentLayer}
            onApplyMultiGarments={handleApplyMultiGarments}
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
            defaultSize={
              sizingResult?.recommendedSize
              || (userProfile.footLengthCm ? String(footLengthCmToEu(userProfile.footLengthCm) || "") : "")
              || userProfile.shoeSizeEu
              || ""
            }
            savedUrls={savedItems.map((i) => i.url).filter(Boolean)}
            onSaveItem={handleSaveSearchItem}
            onTryOnItem={(item) => {
              setActiveTab("room");
              void handleApplyGarmentLayer({
                imageUrl: item.imageUrl,
                title: item.title,
                description: item.description || item.title,
                url: item.url || "",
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
            session={session}
            profileState={profileState}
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
      {({ userId, session }) => <KloztWorkspace userId={userId} session={session} />}
    </AuthGate>
  );
}
