import { useCallback, useEffect, useRef, useState } from "react";
import { BookmarkSimple, Check, Crop, Scan } from "@phosphor-icons/react";
import { AuthGate } from "./components/AuthGate.jsx";
import { DressingRoomTab } from "./components/DressingRoomTab.jsx";
import { ProfileTab } from "./components/ProfileTab.jsx";
import { VaultView } from "./components/VaultView.jsx";
import { useProfile, useVault } from "./hooks/useSupabaseData.js";
import { fetchUserProfile } from "./lib/supabase.js";
import { analyzeSizeGuideImage, analyzeSizing } from "./services/anthropic.js";
import { generateTryOn } from "./services/fal.js";

const TABS = [
  { id: "scanner", label: "scanner" },
  { id: "room", label: "room" },
  { id: "vault", label: "vault" },
  { id: "profile", label: "profile" },
];

let latestScanRequestId = 0;
let latestLayerRequestId = 0;

function formatProfileSummary(profile) {
  const parts = [];
  if (profile.heightCm) parts.push(`${profile.heightCm} cm`);
  if (profile.weightKg) parts.push(`${profile.weightKg} kg`);
  if (profile.fitPreference) parts.push(`${profile.fitPreference} fit`);
  return parts.join(" · ");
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

function KloztWorkspace({ userId }) {
  const [activeTab, setActiveTab] = useState("scanner");
  const {
    profile: userProfile,
    setProfile: setUserProfile,
    loading: profileLoading,
  } = useProfile(userId);
  const {
    items: vaultItems,
    loading: vaultLoading,
    addItem: addVaultItem,
  } = useVault(userId);
  const [vaultCount, setVaultCount] = useState(0);

  const [appliedLayers, setAppliedLayers] = useState([]);
  const [layering, setLayering] = useState(false);
  const [layeringLabel, setLayeringLabel] = useState("");
  const [layerError, setLayerError] = useState("");

  useEffect(() => {
    setVaultCount(vaultItems.length);
  }, [vaultItems.length]);

  const baseAvatarUrl = userProfile.referenceImage?.trim() || "";
  const currentAvatarState = appliedLayers.length
    ? appliedLayers[appliedLayers.length - 1].imageUrl
    : baseAvatarUrl;

  const currentAvatarRef = useRef(currentAvatarState);
  useEffect(() => {
    currentAvatarRef.current = currentAvatarState;
  }, [currentAvatarState]);

  const [autofillEnabled, setAutofillEnabled] = useState(() => {
    try {
      return localStorage.getItem("klozt-autofill") === "true";
    } catch {
      return false;
    }
  });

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

  const [capturingGuide, setCapturingGuide] = useState(false);
  const [sizeGuideImage, setSizeGuideImage] = useState(null);
  const [captureError, setCaptureError] = useState("");

  const cropCanvasRef = useRef(null);
  const scrapedDataRef = useRef(null);

  useEffect(() => {
    scrapedDataRef.current = scrapedData;
  }, [scrapedData]);

  const toggleAutofill = (event) => {
    const nextValue = event.target.checked;
    setAutofillEnabled(nextValue);
    try {
      localStorage.setItem("klozt-autofill", String(nextValue));
    } catch {
      // ignore local preference write failure
    }
  };

  const scanCurrentPage = useCallback(async () => {
    if (typeof chrome === "undefined" || !chrome.tabs?.query) {
      setScanError("chrome extension tabs api is unavailable in this environment.");
      return;
    }

    setScanning(true);
    setScanError("");
    setVaultError("");
    setSavedCurrentScan(false);

    try {
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      if (!tab?.id) {
        setScanError("no active tab found.");
        return;
      }
      if (tab.url && /^(chrome|chrome-extension|edge|about):/i.test(tab.url)) {
        setScrapedData(null);
        setScanError("browser internal pages cannot be scanned. open a regular webpage.");
        return;
      }

      const response = await chrome.tabs.sendMessage(tab.id, { action: "GET_PRODUCT_INFO" });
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

      const latestProfile = await fetchUserProfile(userId);
      setUserProfile(latestProfile);
      setScrapedData(normalizedScraped);
      setScanning(false);

      const requestId = ++latestScanRequestId;
      setSizingResult(null);
      setSizingError("");
      setSizingLoading(true);
      setTryOnImageUrl(null);
      setTryOnCached(false);
      setTryOnError("");
      setTryOnLoading(Boolean(productImageUrl));

      const sizingTask = (async () => {
        try {
          const result = await analyzeSizing(normalizedScraped, latestProfile);
          if (latestScanRequestId === requestId) setSizingResult(result);
        } catch (err) {
          if (latestScanRequestId === requestId) {
            setSizingError(err?.message || "sizing analysis failed.");
          }
        } finally {
          if (latestScanRequestId === requestId) setSizingLoading(false);
        }
      })();

      const tryOnTask = (async () => {
        if (!productImageUrl) {
          if (latestScanRequestId === requestId) {
            setTryOnError("no product image found on this page to run virtual try-on.");
          }
          return;
        }
        try {
          let hitCache = false;
          const activeAvatarUrl = currentAvatarRef.current || latestProfile.referenceImage;
          const generatedUrl = await generateTryOn(
            productImageUrl,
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
    } catch (requestError) {
      setScanError(
        requestError?.message?.includes("Receiving end does not exist")
          ? "content script not active on this tab yet. refresh the page and try again."
          : (requestError?.message || "could not scan the current page."),
      );
    } finally {
      setScanning(false);
    }
  }, [setUserProfile, userId]);

  useEffect(() => {
    if (profileLoading || !autofillEnabled) return undefined;

    void scanCurrentPage();

    if (typeof chrome === "undefined" || !chrome.tabs?.onUpdated) return undefined;

    const handleTabUpdated = (_tabId, changeInfo, tab) => {
      if (changeInfo.status === "complete" && tab?.active) {
        void scanCurrentPage();
      }
    };

    chrome.tabs.onUpdated.addListener(handleTabUpdated);
    return () => {
      chrome.tabs.onUpdated.removeListener(handleTabUpdated);
    };
  }, [autofillEnabled, profileLoading, scanCurrentPage]);

  const startSizeGuideCapture = useCallback(async () => {
    if (typeof chrome === "undefined" || !chrome.tabs?.query) {
      setCaptureError("chrome extension tabs api is unavailable in this environment.");
      return;
    }

    setCaptureError("");
    try {
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      if (!tab?.id) {
        setCaptureError("no active tab found.");
        return;
      }

      if (capturingGuide) {
        await chrome.tabs.sendMessage(tab.id, { action: "cancel_crop" }).catch(() => {});
        setCapturingGuide(false);
        return;
      }

      if (tab.url && /^(chrome|chrome-extension|edge|about):/i.test(tab.url)) {
        setCaptureError("browser internal pages cannot be captured. open a regular webpage.");
        return;
      }

      await chrome.tabs.sendMessage(tab.id, { action: "start_crop" });
      setCapturingGuide(true);
    } catch (requestError) {
      setCapturingGuide(false);
      setCaptureError(
        requestError?.message?.includes("Receiving end does not exist")
          ? "content script not active on this tab yet. refresh the page and try again."
          : (requestError?.message || "could not start size guide capture."),
      );
    }
  }, [capturingGuide]);

  useEffect(() => {
    if (typeof chrome === "undefined" || !chrome.runtime?.onMessage) return undefined;

    const handleRuntimeMessage = (message) => {
      if (message?.action === "crop_cancelled") {
        setCapturingGuide(false);
        if (message.reason && message.reason !== "capture cancelled.") {
          setCaptureError(message.reason);
        }
        return;
      }

      if (message?.action === "crop_error") {
        setCapturingGuide(false);
        setCaptureError(message.error || "could not capture visible tab screenshot.");
        return;
      }

      if (message?.action !== "crop_captured" || !message.screenshotDataUrl || !message.rect) return;

      setCapturingGuide(false);
      setCaptureError("");
      setSizingError("");
      setSizingLoading(true);
      setSavedCurrentScan(false);

      const requestId = ++latestScanRequestId;

      (async () => {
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
  }, [setUserProfile, userId]);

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

  const handleUndoLayer = useCallback(() => {
    setLayerError("");
    setAppliedLayers((current) => current.slice(0, -1));
  }, []);

  const handleResetLayers = useCallback(() => {
    setLayerError("");
    setAppliedLayers([]);
  }, []);

  const handleLayerVaultItem = useCallback((item) => {
    setActiveTab("room");
    void handleApplyGarmentLayer({
      imageUrl: item.garmentImageUrl || item.tryOnImageUrl,
      title: item.title || "vault item",
      description: item.title || "clothing garment",
      source: "vault",
    });
  }, [handleApplyGarmentLayer]);

  const canSaveToVault = Boolean(
    scrapedData
      && !sizingLoading
      && !tryOnLoading
      && tryOnImageUrl
      && sizingResult?.recommendedSize,
  );

  const handleSaveToVault = async () => {
    if (!canSaveToVault || savingToVault || savedCurrentScan) return;
    setSavingToVault(true);
    setVaultError("");
    try {
      await addVaultItem({
        title: scrapedData.title || "untitled product",
        url: scrapedData.url || "",
        tryOnImageUrl,
        recommendedSize: sizingResult.recommendedSize,
      });
      setSavedCurrentScan(true);
    } catch (saveError) {
      setVaultError(saveError?.message || "could not save item to vault.");
    } finally {
      setSavingToVault(false);
    }
  };

  const hasReferencePhoto = Boolean(userProfile.referenceImage?.trim());
  const profileSummary = formatProfileSummary(userProfile);
  const showResultsSection = Boolean(
    scrapedData || sizeGuideImage || sizingLoading || sizingResult || sizingError,
  );

  return (
    <div className="min-h-screen bg-background text-foreground flex flex-col">
      <canvas ref={cropCanvasRef} hidden />

      <nav
        aria-label="klozt views"
        className="sticky top-0 z-20 grid grid-cols-4 divide-x divide-border border-b border-border bg-surface-subtle"
      >
        {TABS.map((tab) => {
          const active = activeTab === tab.id;
          const count = tab.id === "room"
            ? appliedLayers.length
            : tab.id === "vault"
              ? vaultCount
              : 0;
          return (
            <button
              key={tab.id}
              type="button"
              aria-current={active ? "page" : undefined}
              onClick={() => setActiveTab(tab.id)}
              className={`inline-flex items-center justify-center gap-1.5 rounded-none py-2.5 px-2 font-sans text-xs font-semibold tracking-tight transition-colors duration-150 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-foreground cursor-pointer ${
                active
                  ? "bg-primary text-primary-foreground"
                  : "bg-surface-subtle text-muted hover:text-foreground hover:bg-surface"
              }`}
            >
              <span>{tab.label}</span>
              {count > 0 && (
                <span
                  className={`font-mono text-[10px] font-bold leading-none ${
                    active ? "text-primary-foreground" : "text-foreground"
                  }`}
                >
                  {count}
                </span>
              )}
            </button>
          );
        })}
      </nav>

      <main className={activeTab === "vault" ? "flex-1" : "flex-1 p-4 space-y-4"}>
        {activeTab === "scanner" && (
          <section
            aria-label="page scanner"
            className="rounded-sm bg-surface border border-border p-4 space-y-4"
          >
            <div className="flex items-center justify-between gap-3 rounded-sm bg-surface-subtle border border-border px-3 py-2.5">
              <div className="min-w-0">
                <span className="font-mono block text-[10px] text-muted">active profile</span>
                <p className="font-mono truncate text-[11px] text-foreground mt-0.5">
                  {profileLoading
                    ? "loading cloud profile..."
                    : `${profileSummary || "no metrics saved"}${hasReferencePhoto ? " · photo set" : " · no photo"}`}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setActiveTab("profile")}
                className="shrink-0 rounded-sm bg-surface border border-border px-2.5 py-1 text-[11px] font-medium text-foreground transition-colors duration-150 hover:bg-primary hover:text-primary-foreground hover:border-primary focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-foreground cursor-pointer"
              >
                {hasReferencePhoto ? "edit" : "set up"}
              </button>
            </div>

            <div className="space-y-3">
              <label className="inline-flex items-center gap-2 text-xs text-muted hover:text-foreground transition-colors cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={autofillEnabled}
                  onChange={toggleAutofill}
                  className="h-3.5 w-3.5 accent-primary cursor-pointer"
                />
                <span>autofill on page load</span>
              </label>

              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={scanCurrentPage}
                  disabled={scanning}
                  className="inline-flex items-center justify-center gap-1.5 rounded-sm bg-primary text-primary-foreground border border-primary px-3 py-2.5 text-xs font-semibold transition-colors duration-150 hover:bg-surface-elevated hover:text-foreground hover:border-border disabled:bg-surface-subtle disabled:text-muted disabled:border-border disabled:cursor-wait focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-foreground cursor-pointer"
                >
                  <Scan size={14} aria-hidden="true" />
                  {scanning ? "scanning..." : "scan page"}
                </button>
                <button
                  type="button"
                  onClick={startSizeGuideCapture}
                  className={`inline-flex items-center justify-center gap-1.5 rounded-sm border px-3 py-2.5 text-xs font-semibold transition-colors duration-150 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-foreground cursor-pointer ${
                    capturingGuide
                      ? "bg-primary text-primary-foreground border-primary"
                      : "bg-surface-subtle text-foreground border-border hover:bg-surface-elevated"
                  }`}
                >
                  <Crop size={14} aria-hidden="true" />
                  {capturingGuide ? "cancel crop" : "size guide"}
                </button>
              </div>
            </div>

            {capturingGuide && (
              <p
                role="status"
                className="font-mono rounded-sm border border-dashed border-border bg-surface-subtle px-3 py-2 text-[11px] text-foreground"
              >
                drag a box around the size guide on the page (press esc to cancel).
              </p>
            )}
            {scanError && (
              <p className="font-mono text-xs text-destructive" role="alert">
                {scanError}
              </p>
            )}
            {captureError && (
              <p className="font-mono text-xs text-destructive" role="alert">
                {captureError}
              </p>
            )}

            {!showResultsSection && !scanError && !captureError && (
              <div className="rounded-sm bg-surface-subtle border border-border p-4 space-y-1.5">
                <p className="text-xs font-bold tracking-tight text-foreground">
                  try anything on before you buy
                </p>
                <p className="text-xs leading-relaxed text-muted">
                  open any item on zara, stockx, vinted, or your favorite store, then hit{" "}
                  <span className="text-foreground font-semibold">scan page</span> or crop a{" "}
                  <span className="text-foreground font-semibold">size guide</span>.
                </p>
              </div>
            )}

            {scrapedData && (
              <article className="flex items-start gap-3 pt-4 border-t border-border">
                {scrapedData.imageUrl && (
                  <img
                    src={scrapedData.imageUrl}
                    alt={scrapedData.title || "scraped product"}
                    className="w-16 h-20 rounded-sm object-cover shrink-0 border border-border bg-surface-subtle"
                  />
                )}
                <div className="min-w-0 flex-1 space-y-1">
                  {scrapedData.source && (
                    <span className="font-mono block text-[10px] text-muted">
                      {scrapedData.source}
                    </span>
                  )}
                  <h2 className="text-xs font-semibold leading-snug text-foreground line-clamp-2">
                    {scrapedData.title || "untitled page"}
                  </h2>
                  {scrapedData.description && (
                    <p className="text-[11px] leading-relaxed text-muted line-clamp-2">
                      {scrapedData.description}
                    </p>
                  )}
                </div>
              </article>
            )}

            {showResultsSection && (
              <div className="pt-4 border-t border-border space-y-4">
                <section aria-label="sizing analysis" className="space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="font-mono text-[10px] text-muted">sizing recommendation</h3>
                    <div className="inline-flex items-center gap-1.5">
                      {!sizingLoading && sizingResult?.cached && (
                        <span className="font-mono rounded-sm bg-surface-subtle border border-border px-2 py-0.5 text-[10px] text-muted">
                          cached
                        </span>
                      )}
                      {!sizingLoading && sizingResult?.recommendedSize && (
                        <span className="font-mono rounded-sm bg-primary text-primary-foreground px-2 py-0.5 text-[11px] font-bold">
                          {sizingResult.recommendedSize}
                        </span>
                      )}
                    </div>
                  </div>

                  {sizeGuideImage && (
                    <figure className="space-y-1">
                      <div className="overflow-hidden rounded-sm bg-surface-subtle border border-border">
                        <img
                          src={sizeGuideImage}
                          alt="captured size guide crop"
                          className="w-full max-h-40 object-contain"
                        />
                      </div>
                      <figcaption className="font-mono text-[10px] text-muted">captured size guide</figcaption>
                    </figure>
                  )}

                  {sizingLoading && (
                    <div className="space-y-2" aria-busy="true">
                      <div className="h-3 w-full rounded-sm bg-surface-subtle animate-pulse" />
                      <div className="h-3 w-3/4 rounded-sm bg-surface-subtle animate-pulse" />
                      <p className="sr-only">analyzing sizing</p>
                    </div>
                  )}
                  {sizingError && (
                    <p className="font-mono text-xs text-destructive" role="alert">
                      {sizingError}
                    </p>
                  )}
                  {!sizingLoading && sizingResult && (
                    <p className="text-xs leading-relaxed text-foreground">
                      {sizingResult.summary}
                    </p>
                  )}
                </section>

                {scrapedData && (
                  <section aria-label="virtual try-on" className="pt-4 border-t border-border space-y-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <h3 className="font-mono text-[10px] text-muted">virtual try-on</h3>
                      {!tryOnLoading && tryOnImageUrl && tryOnCached && (
                        <span className="font-mono rounded-sm bg-surface-subtle border border-border px-2 py-0.5 text-[10px] text-muted">
                          cached
                        </span>
                      )}
                    </div>

                    {tryOnLoading && (
                      <div
                        aria-busy="true"
                        aria-live="polite"
                        className="aspect-[3/4] max-h-80 w-full rounded-sm bg-surface-subtle border border-border flex flex-col items-center justify-center gap-2.5"
                      >
                        <div className="w-16 h-1 bg-surface overflow-hidden">
                          <div className="h-full w-1/2 bg-primary animate-pulse" />
                        </div>
                        <span className="font-mono text-[11px] text-muted">generating try-on (5–10s)...</span>
                      </div>
                    )}

                    {tryOnError && (
                      <div className="rounded-sm bg-surface-subtle border border-border p-3.5 space-y-2.5">
                        <p className="font-mono text-xs text-destructive" role="alert">
                          {tryOnError}
                        </p>
                        {!hasReferencePhoto && (
                          <button
                            type="button"
                            onClick={() => setActiveTab("profile")}
                            className="inline-flex items-center justify-center rounded-sm bg-primary text-primary-foreground border border-primary px-3 py-1.5 text-[11px] font-semibold transition-colors duration-150 hover:bg-surface-elevated hover:text-foreground hover:border-border focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-foreground cursor-pointer"
                          >
                            open profile tab
                          </button>
                        )}
                      </div>
                    )}

                    {!tryOnLoading && tryOnImageUrl && (
                      <figure>
                        <div className="overflow-hidden rounded-sm bg-surface-subtle border border-border">
                          <img
                            src={tryOnImageUrl}
                            alt={`virtual try-on for ${scrapedData.title || "garment"}`}
                            className="w-full max-h-96 object-contain"
                          />
                        </div>
                      </figure>
                    )}
                  </section>
                )}

                {canSaveToVault && (
                  <div className="flex items-center gap-2 pt-2">
                    <button
                      type="button"
                      onClick={handleSaveToVault}
                      disabled={savingToVault || savedCurrentScan}
                      className={`flex-1 inline-flex items-center justify-center gap-1.5 rounded-sm border px-4 py-2.5 text-xs font-semibold transition-colors duration-150 disabled:cursor-default focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-foreground cursor-pointer ${
                        savedCurrentScan
                          ? "bg-surface-subtle text-muted border-border"
                          : "bg-primary text-primary-foreground border-primary hover:bg-surface-elevated hover:text-foreground hover:border-border"
                      }`}
                    >
                      {savedCurrentScan ? (
                        <>
                          <Check size={14} weight="bold" aria-hidden="true" /> saved to vault
                        </>
                      ) : (
                        <>
                          <BookmarkSimple size={14} weight="bold" aria-hidden="true" />
                          {savingToVault ? "saving..." : "save to vault"}
                        </>
                      )}
                    </button>
                    {savedCurrentScan && (
                      <button
                        type="button"
                        onClick={() => setActiveTab("vault")}
                        className="rounded-sm bg-surface-subtle border border-border px-4 py-2.5 text-xs font-semibold text-foreground transition-colors duration-150 hover:bg-surface-elevated focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-foreground cursor-pointer"
                      >
                        view vault
                      </button>
                    )}
                  </div>
                )}

                {vaultError && (
                  <p className="font-mono text-xs text-destructive" role="alert">
                    {vaultError}
                  </p>
                )}
              </div>
            )}
          </section>
        )}

        {activeTab === "room" && (
          <DressingRoomTab
            baseAvatarUrl={baseAvatarUrl}
            currentAvatarState={currentAvatarState}
            appliedLayers={appliedLayers}
            layering={layering}
            layeringLabel={layeringLabel}
            layerError={layerError}
            scrapedData={scrapedData}
            vaultItems={vaultItems}
            vaultLoading={vaultLoading}
            onApplyGarment={handleApplyGarmentLayer}
            onUndo={handleUndoLayer}
            onReset={handleResetLayers}
            onOpenProfile={() => setActiveTab("profile")}
            onOpenScanner={() => setActiveTab("scanner")}
          />
        )}

        {activeTab === "vault" && (
          <VaultView
            userId={userId}
            onOpenScanner={() => setActiveTab("scanner")}
            onLayerItem={handleLayerVaultItem}
            onCountChange={setVaultCount}
          />
        )}

        {activeTab === "profile" && (
          <ProfileTab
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
