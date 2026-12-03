import { useCallback, useEffect, useRef, useState } from "react";
import { BookmarkSimple, Check, Crop, SpinnerGap } from "@phosphor-icons/react";
import { AuthGate } from "./components/AuthGate.jsx";
import { DressingRoomTab } from "./components/DressingRoomTab.jsx";
import { ProfileTab } from "./components/ProfileTab.jsx";
import { VaultTab } from "./components/VaultTab.jsx";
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
      // Ignore local preference write failure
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
  }, [userId]);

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
  }, [userId]);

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
    <div className="sidepanel-shell">
      <canvas ref={cropCanvasRef} hidden />
      <header className="sidepanel-header">
        <div className="sidepanel-brand">
          <h1 className="sidepanel-title">klozt</h1>
          <span className="session-pill" title={`user ${userId}`}>cloud synced</span>
        </div>
        <nav className="sidepanel-tabs" aria-label="klozt views">
          {TABS.map((tab) => (
            <button
              key={tab.id}
              type="button"
              className={`sidepanel-tab${activeTab === tab.id ? " is-active" : ""}`}
              aria-current={activeTab === tab.id ? "page" : undefined}
              onClick={() => setActiveTab(tab.id)}
            >
              <span>{tab.label}</span>
              {tab.id === "room" && appliedLayers.length > 0 && (
                <span className="sidepanel-tab__count">{appliedLayers.length}</span>
              )}
              {tab.id === "vault" && vaultCount > 0 && (
                <span className="sidepanel-tab__count">{vaultCount}</span>
              )}
            </button>
          ))}
        </nav>
      </header>

      <main className="sidepanel-content">
        {activeTab === "scanner" && (
          <section className="panel-card" aria-label="page scanner">
            <div className="profile-banner">
              <div className="profile-banner__copy">
                <span className="profile-banner__label">active profile</span>
                <p className="profile-banner__value">
                  {profileLoading
                    ? "loading cloud profile..."
                    : `${profileSummary || "no metrics saved"}${hasReferencePhoto ? " · photo set" : " · no photo"}`}
                </p>
              </div>
              <button
                type="button"
                className="ghost-action-button"
                onClick={() => setActiveTab("profile")}
              >
                {hasReferencePhoto ? "edit" : "set up"}
              </button>
            </div>

            <div className="page-scanner__settings">
              <label className="autofill-toggle">
                <input
                  type="checkbox"
                  checked={autofillEnabled}
                  onChange={toggleAutofill}
                />
                <span>enable autofill mode</span>
              </label>
              <div className="scanner-action-row">
                <button
                  type="button"
                  className="scan-page-button"
                  onClick={scanCurrentPage}
                  disabled={scanning}
                >
                  {scanning ? "scanning..." : "scan current page"}
                </button>
                <button
                  type="button"
                  className={`secondary-action-button capture-guide-button${capturingGuide ? " is-active" : ""}`}
                  onClick={startSizeGuideCapture}
                >
                  <Crop size={14} aria-hidden="true" />
                  {capturingGuide ? "cancel capture" : "capture size guide"}
                </button>
              </div>
            </div>

            {capturingGuide && (
              <p className="capture-hint" role="status">
                drag a box around the size guide on the page (press esc to cancel).
              </p>
            )}
            {scanError && <p className="page-scanner__error" role="alert">{scanError}</p>}
            {captureError && <p className="page-scanner__error" role="alert">{captureError}</p>}

            {!showResultsSection && !scanError && !captureError && (
              <p className="panel-empty">
                open any product page and click <strong>scan current page</strong> or <strong>capture size guide</strong> to get sizing advice and a virtual try-on.
              </p>
            )}

            {scrapedData && (
              <article className="scraped-preview">
                {scrapedData.imageUrl && (
                  <img
                    className="scraped-preview__image"
                    src={scrapedData.imageUrl}
                    alt={scrapedData.title || "scraped product"}
                  />
                )}
                <div className="scraped-preview__body">
                  {scrapedData.source && (
                    <span className="profile-banner__label">{scrapedData.source}</span>
                  )}
                  <h2 className="scraped-preview__title">{scrapedData.title || "untitled page"}</h2>
                  {scrapedData.description && (
                    <p className="scraped-preview__description">{scrapedData.description}</p>
                  )}
                </div>
              </article>
            )}

            {showResultsSection && (
              <div className="scanner-results">
                <section className="scanner-panel" aria-label="sizing analysis">
                  <div className="scanner-panel__top">
                    <h3 className="scanner-panel__heading">sizing recommendation</h3>
                    <div className="scanner-panel__badges">
                      {!sizingLoading && sizingResult?.cached && (
                        <span className="cache-badge">cached</span>
                      )}
                      {!sizingLoading && sizingResult?.recommendedSize && (
                        <span className="size-badge">{sizingResult.recommendedSize}</span>
                      )}
                    </div>
                  </div>
                  {sizeGuideImage && (
                    <figure className="size-guide-preview">
                      <img
                        className="size-guide-preview__image"
                        src={sizeGuideImage}
                        alt="captured size guide crop"
                      />
                      <figcaption className="size-guide-preview__caption">
                        captured size guide
                      </figcaption>
                    </figure>
                  )}
                  {sizingLoading && (
                    <p className="scanner-panel__loading">
                      <SpinnerGap size={14} className="scanner-spinner" aria-hidden="true" /> analyzing sizing...
                    </p>
                  )}
                  {sizingError && <p className="page-scanner__error" role="alert">{sizingError}</p>}
                  {!sizingLoading && sizingResult && (
                    <p className="scanner-panel__copy">{sizingResult.summary}</p>
                  )}
                </section>

                {scrapedData && (
                  <section className="scanner-panel" aria-label="virtual try-on">
                    <div className="scanner-panel__top">
                      <h3 className="scanner-panel__heading">virtual try-on</h3>
                      {!tryOnLoading && tryOnImageUrl && tryOnCached && (
                        <span className="cache-badge">cached</span>
                      )}
                    </div>
                    {tryOnLoading && (
                      <p className="scanner-panel__loading">
                        <SpinnerGap size={14} className="scanner-spinner" aria-hidden="true" /> generating try-on image (5–10s)...
                      </p>
                    )}
                    {tryOnError && (
                      <div className="scanner-panel__error-block">
                        <p className="page-scanner__error" role="alert">{tryOnError}</p>
                        {!hasReferencePhoto && (
                          <button
                            type="button"
                            className="secondary-action-button"
                            onClick={() => setActiveTab("profile")}
                          >
                            open profile tab
                          </button>
                        )}
                      </div>
                    )}
                    {!tryOnLoading && tryOnImageUrl && (
                      <figure className="tryon-result">
                        <img
                          className="tryon-result__image"
                          src={tryOnImageUrl}
                          alt={`virtual try-on for ${scrapedData.title || "garment"}`}
                        />
                      </figure>
                    )}
                  </section>
                )}

                {canSaveToVault && (
                  <div className="save-vault-row">
                    <button
                      type="button"
                      className={`scan-page-button save-vault-button${savedCurrentScan ? " is-saved" : ""}`}
                      onClick={handleSaveToVault}
                      disabled={savingToVault || savedCurrentScan}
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
                        className="secondary-action-button"
                        onClick={() => setActiveTab("vault")}
                      >
                        view vault
                      </button>
                    )}
                  </div>
                )}

                {vaultError && <p className="page-scanner__error" role="alert">{vaultError}</p>}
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
          <VaultTab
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
