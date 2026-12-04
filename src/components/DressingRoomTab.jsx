import { lazy, Suspense, useEffect, useRef, useState } from "react";
import {
  ArrowCounterClockwise,
  ArrowsClockwise,
  ArrowSquareOut,
  Crosshair,
  Cube,
  Image as ImageIcon,
  UserPlus,
  X,
} from "@phosphor-icons/react";
import { t } from "../lib/settings.js";
import { generate3DModel } from "../services/fal.js";

const Viewer3D = lazy(() =>
  import("./Viewer3D.jsx").then((mod) => ({ default: mod.Viewer3D })),
);

function WardrobeTile({ item, deleting, disabled, onSelect, onRemove }) {
  const displaySrc = item.garmentImageUrl || item.tryOnImageUrl;

  return (
    <article
      className="group relative aspect-square w-full bg-surface border border-border/70 overflow-hidden transition-colors duration-200 hover:border-foreground/50"
      title={item.title || ""}
    >
      <button
        type="button"
        disabled={disabled}
        onClick={() => onSelect(item)}
        aria-label={item.title || "wardrobe item"}
        className="w-full h-full p-2.5 flex items-center justify-center cursor-pointer disabled:opacity-50 disabled:cursor-wait focus-visible:outline-none"
      >
        {displaySrc && (
          <img
            src={displaySrc}
            alt={item.title || "wardrobe item"}
            className="max-w-full max-h-full object-contain mix-blend-multiply transition-transform duration-300 ease-out group-hover:scale-[1.06]"
          />
        )}
      </button>

      <div className="absolute top-1 right-1 flex items-center gap-0.5 opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 transition-opacity duration-150">
        {item.url && (
          <a
            href={item.url}
            target="_blank"
            rel="noreferrer"
            onClick={(e) => e.stopPropagation()}
            aria-label={item.title || "open"}
            title={item.title || ""}
            className="h-6 w-6 inline-flex items-center justify-center bg-surface/90 border border-border/80 text-muted hover:text-foreground hover:border-foreground transition-colors"
          >
            <ArrowSquareOut size={12} aria-hidden="true" />
          </a>
        )}
        {onRemove && (
          <button
            type="button"
            disabled={deleting}
            onClick={(e) => {
              e.stopPropagation();
              onRemove(item.id);
            }}
            aria-label={`remove ${item.title || "item"}`}
            className="h-6 w-6 inline-flex items-center justify-center bg-surface/90 border border-border/80 text-muted hover:text-destructive hover:border-destructive/60 transition-colors disabled:opacity-40 cursor-pointer"
          >
            <X size={12} aria-hidden="true" />
          </button>
        )}
      </div>
    </article>
  );
}

export function DressingRoomTab({
  language = "en",
  baseAvatarUrl,
  currentAvatarState,
  appliedLayers = [],
  layering = false,
  layerError = "",
  vaultItems = [],
  vaultLoading = false,
  vaultError = "",
  pickingGarment = false,
  onApplyGarment,
  onRemoveItem,
  onPickGarment,
  onUndo,
  onReset,
  onOpenSettings,
  onOpenScanner,
}) {
  const hasBaseAvatar = Boolean(baseAvatarUrl);
  const canUndo = appliedLayers.length > 0 && !layering;
  const canReset = appliedLayers.length > 0 && !layering;
  const latestLayer = appliedLayers[appliedLayers.length - 1] || null;

  // 360° 3D turntable state
  const [viewMode, setViewMode] = useState("2d");
  const [glbByImage, setGlbByImage] = useState({});
  const [generating3d, setGenerating3d] = useState(false);
  const [status3d, setStatus3d] = useState("");
  const [error3d, setError3d] = useState("");
  const abort3dRef = useRef(null);

  const [busyId, setBusyId] = useState(null);
  const [actionError, setActionError] = useState("");

  const current3dEntry = currentAvatarState ? glbByImage[currentAvatarState] || null : null;

  useEffect(() => {
    abort3dRef.current?.abort();
    abort3dRef.current = null;
    setGenerating3d(false);
    setStatus3d("");
    setError3d("");
    if (viewMode === "3d" && !glbByImage[currentAvatarState]) {
      setViewMode("2d");
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentAvatarState]);

  useEffect(() => () => abort3dRef.current?.abort(), []);

  const handleOpen3D = async () => {
    if (!currentAvatarState || layering) return;
    setViewMode("3d");
    if (glbByImage[currentAvatarState]) return;

    abort3dRef.current?.abort();
    const controller = new AbortController();
    abort3dRef.current = controller;

    setGenerating3d(true);
    setError3d("");
    setStatus3d("building 3d...");
    let hitCache = false;

    try {
      const glbUrl = await generate3DModel(currentAvatarState, {
        signal: controller.signal,
        onStatus: (msg) => setStatus3d(msg),
        onCacheHit: () => {
          hitCache = true;
        },
      });
      if (!controller.signal.aborted) {
        setGlbByImage((current) => ({
          ...current,
          [currentAvatarState]: { url: glbUrl, cached: hitCache },
        }));
      }
    } catch (err) {
      if (err?.name !== "AbortError") {
        setError3d(err?.message || "3d unavailable.");
      }
    } finally {
      if (abort3dRef.current === controller) {
        abort3dRef.current = null;
        setGenerating3d(false);
        setStatus3d("");
      }
    }
  };

  const handleSelectTile = (item) => {
    const garmentSrc = item.garmentImageUrl || item.tryOnImageUrl;
    if (!hasBaseAvatar) {
      onOpenSettings?.();
      return;
    }
    if (!garmentSrc || !onApplyGarment) return;
    onApplyGarment({
      imageUrl: garmentSrc,
      title: item.title || "piece",
      description: item.title || "clothing garment",
      source: "klozt",
    });
  };

  const handleRemove = async (itemId) => {
    if (!onRemoveItem) return;
    setBusyId(itemId);
    setActionError("");
    try {
      await onRemoveItem(itemId);
    } catch (err) {
      setActionError(err?.message || "could not remove piece.");
    } finally {
      setBusyId(null);
    }
  };

  const displayError = layerError || actionError || vaultError;

  return (
    <section aria-label="klozt" className="flex-1 min-h-0 flex flex-col overflow-hidden">
      {/* Locked top avatar viewport + controls (stays fixed while catalogue below scrolls) */}
      <div className="shrink-0 flex flex-col gap-2.5 pb-3.5">
        {!hasBaseAvatar ? (
          <button
            type="button"
            onClick={onOpenSettings}
            aria-label={t(language, "klozt.empty")}
            title={t(language, "klozt.empty")}
            className="w-full h-[42vh] max-h-[340px] min-h-[200px] border border-dashed border-border/90 bg-surface/60 hover:border-foreground transition-colors flex flex-col items-center justify-center gap-2 text-muted hover:text-foreground cursor-pointer"
          >
            <UserPlus size={28} weight="light" aria-hidden="true" />
            <span className="font-mono text-[11.5px]">{t(language, "scan.addAvatarInProfile")}</span>
          </button>
        ) : (
          <div className="relative w-full h-[46vh] max-h-[380px] min-h-[210px] bg-surface border border-border/80 overflow-hidden flex items-center justify-center">
            <div
              className="absolute top-2 right-2 z-10 inline-flex bg-surface/92 border border-border/80 backdrop-blur-sm"
              role="group"
              aria-label="viewport mode"
            >
              <button
                type="button"
                aria-pressed={viewMode === "2d"}
                onClick={() => setViewMode("2d")}
                className={`inline-flex items-center gap-1 h-7 px-2.5 font-mono text-[11px] transition-colors cursor-pointer ${
                  viewMode === "2d"
                    ? "bg-primary text-primary-foreground"
                    : "archive-btn text-muted hover:text-foreground"
                }`}
              >
                <ImageIcon size={12} aria-hidden="true" /> 2d
              </button>
              <button
                type="button"
                disabled={layering}
                aria-pressed={viewMode === "3d"}
                onClick={() => void handleOpen3D()}
                className={`inline-flex items-center gap-1 h-7 px-2.5 font-mono text-[11px] border-l border-border/80 transition-colors cursor-pointer ${
                  viewMode === "3d"
                    ? "bg-primary text-primary-foreground"
                    : "archive-btn text-muted hover:text-foreground"
                }`}
              >
                <Cube size={12} aria-hidden="true" /> 3d
              </button>
            </div>

            {viewMode === "3d" ? (
              current3dEntry?.url ? (
                <Suspense
                  fallback={
                    <div className="flex flex-col items-center justify-center gap-2.5 p-5">
                      <div className="w-14 h-0.5 bg-border overflow-hidden">
                        <div className="h-full w-1/2 bg-primary animate-pulse" />
                      </div>
                      <span className="font-mono text-[11px] text-muted">loading 3d...</span>
                    </div>
                  }
                >
                  <Viewer3D glbUrl={current3dEntry.url} cached={current3dEntry.cached} />
                </Suspense>
              ) : generating3d ? (
                <div role="status" aria-live="polite" className="flex flex-col items-center justify-center gap-3 p-5 text-center">
                  <div className="w-14 h-0.5 bg-border overflow-hidden">
                    <div className="h-full w-1/2 bg-primary animate-pulse" />
                  </div>
                  <span className="font-mono text-[11px] text-foreground">{status3d || "building 3d..."}</span>
                  <button
                    type="button"
                    onClick={() => {
                      abort3dRef.current?.abort();
                      setViewMode("2d");
                    }}
                    className="font-mono text-[10.5px] text-muted underline underline-offset-4 hover:text-foreground cursor-pointer"
                  >
                    cancel
                  </button>
                </div>
              ) : (
                <div className="flex flex-col items-center justify-center gap-3 p-5 text-center">
                  <p className="m-0 font-mono text-[11px] text-destructive" role="alert">
                    {error3d || "3d unavailable."}
                  </p>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => void handleOpen3D()}
                      className="bg-primary text-primary-foreground border border-primary px-3 py-1.5 font-mono text-[11px] cursor-pointer"
                    >
                      retry
                    </button>
                    <button
                      type="button"
                      onClick={() => setViewMode("2d")}
                      className="archive-btn bg-surface border border-border px-3 py-1.5 font-mono text-[11px] text-foreground cursor-pointer"
                    >
                      2d
                    </button>
                  </div>
                </div>
              )
            ) : (
              <>
                <img
                  src={currentAvatarState}
                  alt={latestLayer ? latestLayer.label : "avatar"}
                  className="w-full h-full object-contain"
                />
                {layering && (
                  <div
                    role="status"
                    aria-live="polite"
                    className="absolute inset-0 flex flex-col items-center justify-center gap-2.5 bg-surface/80"
                  >
                    <div className="w-14 h-0.5 bg-border overflow-hidden">
                      <div className="h-full w-1/2 bg-primary animate-pulse" />
                    </div>
                    <span className="font-mono text-[11px] text-foreground">trying on...</span>
                  </div>
                )}
              </>
            )}
          </div>
        )}

        <div className="grid grid-cols-3 gap-2">
          {onPickGarment && (
            <button
              type="button"
              disabled={layering}
              onClick={onPickGarment}
              className={`inline-flex items-center justify-center gap-1.5 whitespace-nowrap border h-9 px-2.5 text-[12.5px] font-medium cursor-pointer ${
                pickingGarment
                  ? "bg-primary text-primary-foreground border-primary"
                  : "archive-btn bg-transparent text-foreground border-border"
              }`}
            >
              <Crosshair size={14} aria-hidden="true" />
              {pickingGarment ? t(language, "klozt.cancel") : t(language, "klozt.pick")}
            </button>
          )}
          <button
            type="button"
            disabled={!canUndo}
            onClick={onUndo}
            className="archive-btn inline-flex items-center justify-center gap-1.5 whitespace-nowrap bg-transparent border border-border h-9 px-2.5 text-[12.5px] font-medium text-foreground disabled:opacity-40 disabled:pointer-events-none cursor-pointer"
          >
            <ArrowCounterClockwise size={14} aria-hidden="true" /> {t(language, "klozt.undo")}
          </button>
          <button
            type="button"
            disabled={!canReset}
            onClick={onReset}
            className="archive-btn inline-flex items-center justify-center gap-1.5 whitespace-nowrap bg-transparent border border-border h-9 px-2.5 text-[12.5px] font-medium text-foreground disabled:opacity-40 disabled:pointer-events-none cursor-pointer"
          >
            <ArrowsClockwise size={14} aria-hidden="true" /> {t(language, "klozt.reset")}
          </button>
        </div>

        {displayError && (
          <p className="m-0 font-mono text-[11.5px] text-destructive" role="alert">
            {displayError}
          </p>
        )}
      </div>

      {/* Independently scrollable GOAT-style pure-image wardrobe catalogue */}
      <div
        aria-label="wardrobe catalogue"
        className="flex-1 min-h-0 overflow-y-auto pt-3.5 pb-5 border-t border-border/70 pr-0.5"
      >
        {vaultLoading ? (
          <div className="grid grid-cols-3 gap-2.5" aria-busy="true">
            {[0, 1, 2, 3, 4, 5].map((slot) => (
              <div key={slot} className="aspect-square w-full bg-surface border border-border/70 animate-pulse" />
            ))}
          </div>
        ) : !vaultItems.length ? (
          <div className="flex flex-col gap-3 pt-1">
            <p className="m-0 text-[13.5px] leading-relaxed text-muted">
              {t(language, "vault.empty")}
            </p>
            {onOpenScanner && (
              <button
                type="button"
                onClick={onOpenScanner}
                className="archive-btn w-full inline-flex items-center justify-center border border-border h-10 px-4 text-[13px] font-medium text-foreground cursor-pointer"
              >
                {t(language, "vault.scanPiece")}
              </button>
            )}
          </div>
        ) : (
          <div className="grid grid-cols-3 gap-2.5">
            {vaultItems.map((item) => (
              <WardrobeTile
                key={item.id}
                item={item}
                deleting={busyId === item.id}
                disabled={layering}
                onSelect={handleSelectTile}
                onRemove={handleRemove}
              />
            ))}
          </div>
        )}
      </div>
    </section>
  );
}
