import { lazy, Suspense, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowCounterClockwise,
  ArrowsClockwise,
  ArrowSquareOut,
  Check,
  Crosshair,
  Cube,
  Image as ImageIcon,
  ShareNetwork,
  Stack,
  UserPlus,
  X,
} from "@phosphor-icons/react";
import { shareOrCopyImage } from "../lib/image-prep.js";
import { classifyWardrobeCategory, WARDROBE_CATEGORIES } from "../lib/garment-guard.js";
import { t } from "../lib/settings.js";
import { MAX_OUTFIT_PIECES } from "../lib/tryon-jobs.js";
import { safeExternalHttpUrl } from "../lib/url-safety.js";
import { generate3DModel } from "../services/fal.js";

const Viewer3D = lazy(() =>
  import("./Viewer3D.jsx").then((mod) => ({ default: mod.Viewer3D })),
);

function WardrobeTile({ item, category, language = "en", deleting, disabled, selectIndex = -1, multiMode = false, onSelect, onRemove }) {
  const displaySrc = item.garmentImageUrl || item.tryOnImageUrl;
  const safeItemUrl = safeExternalHttpUrl(item.url);
  const isSelected = selectIndex >= 0;

  return (
    <article
      className={`group relative aspect-square w-full bg-surface border overflow-hidden transition-colors duration-200 ${
        isSelected
          ? "border-foreground ring-1 ring-foreground"
          : multiMode
            ? "border-dashed border-foreground/45 hover:border-foreground"
            : "border-border/75 hover:border-foreground/55"
      }`}
      title={item.title || ""}
    >
      <button
        type="button"
        disabled={disabled}
        aria-pressed={multiMode ? isSelected : undefined}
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

      {isSelected && (
        <span
          aria-hidden="true"
          className="absolute top-1 left-1 h-5 min-w-5 px-1 inline-flex items-center justify-center bg-primary text-primary-foreground font-mono text-[10px] font-bold"
        >
          {selectIndex + 1}
        </span>
      )}

      {!multiMode && (
        <div className="absolute top-1 right-1 flex items-center gap-0.5 opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 transition-opacity duration-150">
          {safeItemUrl && (
            <a
              href={safeItemUrl}
              target="_blank"
              rel="noopener noreferrer"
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
      )}

      {category && (
        <span
          aria-hidden="true"
          className="pointer-events-none absolute bottom-1 left-1 px-1.5 py-0.5 bg-surface/92 border border-border/70 font-mono text-[8.5px] leading-none text-muted opacity-0 group-hover:opacity-100 transition-opacity duration-150"
        >
          {t(language, `cat.${category}`)}
        </span>
      )}
    </article>
  );
}

export function DressingRoomTab({
  language = "en",
  baseAvatarUrl,
  currentAvatarState,
  appliedLayers = [],
  layering = false,
  layerProgressText = "",
  layerError = "",
  vaultItems = [],
  vaultLoading = false,
  vaultError = "",
  pickingGarment = false,
  onApplyGarment,
  onApplyMultiGarments,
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

  // multi-piece outfit selection (1-3 pieces), category filter & 1-click sharing
  const [activeCategory, setActiveCategory] = useState("all");
  const [multiMode, setMultiMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState([]);
  const [shareFeedback, setShareFeedback] = useState("");
  const shareTimerRef = useRef(null);

  const categorizedItems = useMemo(
    () =>
      vaultItems.map((item) => ({
        item,
        category: classifyWardrobeCategory(item, "tops"),
      })),
    [vaultItems],
  );

  const categoryCounts = useMemo(() => {
    const counts = { all: categorizedItems.length, tops: 0, bottoms: 0, shoes: 0, accessories: 0 };
    for (const entry of categorizedItems) {
      if (counts[entry.category] !== undefined) counts[entry.category] += 1;
    }
    return counts;
  }, [categorizedItems]);

  const visibleItems = useMemo(
    () =>
      activeCategory === "all"
        ? categorizedItems
        : categorizedItems.filter((entry) => entry.category === activeCategory),
    [activeCategory, categorizedItems],
  );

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

  useEffect(
    () => () => {
      abort3dRef.current?.abort();
      if (shareTimerRef.current) clearTimeout(shareTimerRef.current);
    },
    [],
  );

  // prune deleted items from multi selection
  useEffect(() => {
    const valid = new Set(vaultItems.map((v) => v.id));
    setSelectedIds((current) => {
      const next = current.filter((id) => valid.has(id));
      return next.length === current.length ? current : next;
    });
  }, [vaultItems]);

  const handleOpen3D = async () => {
    if (!currentAvatarState || layering) return;
    setViewMode("3d");
    if (glbByImage[currentAvatarState]) return;

    abort3dRef.current?.abort();
    const controller = new AbortController();
    abort3dRef.current = controller;

    setGenerating3d(true);
    setError3d("");
    setStatus3d(t(language, "klozt.building3d"));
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
        setError3d(err?.message || t(language, "klozt.error3d"));
      }
    } finally {
      if (abort3dRef.current === controller) {
        abort3dRef.current = null;
        setGenerating3d(false);
        setStatus3d("");
      }
    }
  };

  const handleShareLook = async () => {
    if (!currentAvatarState || layering) return;
    setActionError("");
    try {
      const res = await shareOrCopyImage(currentAvatarState, latestLayer?.label || "klozt look");
      if (res.method === "cancelled") return;
      setShareFeedback(res.method === "share" ? t(language, "klozt.shared") : t(language, "klozt.copied"));
      if (shareTimerRef.current) clearTimeout(shareTimerRef.current);
      shareTimerRef.current = window.setTimeout(() => setShareFeedback(""), 1800);
    } catch (err) {
      setActionError(err?.message || t(language, "klozt.shareError"));
    }
  };

  const handleSelectTile = (item) => {
    const garmentSrc = item.garmentImageUrl || item.tryOnImageUrl;
    if (!hasBaseAvatar) {
      onOpenSettings?.();
      return;
    }
    if (!garmentSrc) return;

    if (multiMode) {
      setSelectedIds((current) => {
        if (current.includes(item.id)) return current.filter((id) => id !== item.id);
        if (current.length >= MAX_OUTFIT_PIECES) return [...current.slice(1), item.id];
        return [...current, item.id];
      });
      return;
    }

    if (!onApplyGarment) return;
    onApplyGarment({
      imageUrl: garmentSrc,
      title: item.title || "piece",
      description: item.title || "clothing garment",
      source: "klozt",
    });
  };

  const handleRunMultiOutfit = () => {
    if (!selectedIds.length || layering) return;
    const byId = new Map(vaultItems.map((v) => [v.id, v]));
    const pieces = selectedIds
      .map((id) => byId.get(id))
      .filter(Boolean)
      .map((item) => ({
        imageUrl: item.garmentImageUrl || item.tryOnImageUrl,
        title: item.title || "piece",
        description: item.title || "clothing garment",
        source: "klozt",
      }))
      .filter((p) => p.imageUrl);

    if (!pieces.length) return;
    setMultiMode(false);
    setSelectedIds([]);
    if (onApplyMultiGarments) {
      onApplyMultiGarments(pieces);
    } else if (onApplyGarment) {
      onApplyGarment(pieces[0]);
    }
  };

  const handleRemove = async (itemId) => {
    if (!onRemoveItem) return;
    setBusyId(itemId);
    setActionError("");
    try {
      await onRemoveItem(itemId);
    } catch (err) {
      setActionError(err?.message || t(language, "klozt.removeError"));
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
            className="archive-frame w-full h-[42vh] max-h-[340px] min-h-[200px] hover:border-foreground transition-colors flex flex-col items-center justify-center gap-2 text-muted hover:text-foreground cursor-pointer"
          >
            <UserPlus size={26} weight="light" aria-hidden="true" />
            <span className="font-mono text-[11px]">{t(language, "scan.addAvatarInProfile")}</span>
          </button>
        ) : (
          <div className="archive-frame w-full h-[46vh] max-h-[380px] min-h-[210px] overflow-hidden flex items-center justify-center">
            {currentAvatarState && viewMode === "2d" && (
              <button
                type="button"
                disabled={layering}
                onClick={() => void handleShareLook()}
                aria-label={t(language, "klozt.share")}
                title={t(language, "klozt.share")}
                className="absolute top-2 left-2 z-10 inline-flex items-center gap-1 h-7 px-2 bg-surface/92 border border-border/80 backdrop-blur-sm font-mono text-[10.5px] text-muted hover:text-foreground hover:border-foreground transition-colors disabled:opacity-40 cursor-pointer"
              >
                {shareFeedback ? (
                  <>
                    <Check size={12} weight="bold" aria-hidden="true" />
                    <span>{shareFeedback}</span>
                  </>
                ) : (
                  <ShareNetwork size={12} aria-hidden="true" />
                )}
              </button>
            )}

            <div
              className="archive-rail absolute top-2 right-2 z-10 backdrop-blur-sm"
              role="group"
              aria-label="viewport mode"
            >
              <button
                type="button"
                aria-pressed={viewMode === "2d"}
                onClick={() => setViewMode("2d")}
                className="archive-rail-btn gap-1 h-7 px-2.5 font-mono text-[10.5px]"
              >
                <ImageIcon size={12} aria-hidden="true" /> 2d
              </button>
              <button
                type="button"
                disabled={layering}
                aria-pressed={viewMode === "3d"}
                onClick={() => void handleOpen3D()}
                className="archive-rail-btn gap-1 h-7 px-2.5 font-mono text-[10.5px] disabled:opacity-40"
              >
                <Cube size={12} aria-hidden="true" /> 3d
              </button>
            </div>

            {viewMode === "3d" ? (
              current3dEntry?.url ? (
                <Suspense
                  fallback={
                    <div className="flex flex-col items-center justify-center gap-2.5 p-5">
                      <div className="w-16 h-[2px] archive-scanline" />
                      <span className="font-mono text-[11px] text-muted">{t(language, "klozt.loading3d")}</span>
                    </div>
                  }
                >
                  <Viewer3D glbUrl={current3dEntry.url} cached={current3dEntry.cached} language={language} />
                </Suspense>
              ) : generating3d ? (
                <div role="status" aria-live="polite" className="flex flex-col items-center justify-center gap-3 p-5 text-center">
                  <div className="w-16 h-[2px] archive-scanline" />
                  <span className="font-mono text-[11px] text-foreground">{status3d || t(language, "klozt.building3d")}</span>
                  <button
                    type="button"
                    onClick={() => {
                      abort3dRef.current?.abort();
                      setViewMode("2d");
                    }}
                    className="font-mono text-[10.5px] text-muted underline underline-offset-4 hover:text-foreground cursor-pointer"
                  >
                    {t(language, "klozt.cancel")}
                  </button>
                </div>
              ) : (
                <div className="flex flex-col items-center justify-center gap-3 p-5 text-center">
                  <p className="m-0 font-mono text-[11px] text-destructive" role="alert">
                    {error3d || t(language, "klozt.error3d")}
                  </p>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => void handleOpen3D()}
                      className="archive-cta bg-primary text-primary-foreground border border-primary px-3 py-1.5 font-mono text-[11px] cursor-pointer"
                    >
                      {t(language, "klozt.retry")}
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
                    className="absolute inset-0 flex flex-col items-center justify-center gap-2.5 bg-surface/82"
                  >
                    <div className="w-16 h-[2px] archive-scanline" />
                    <span className="font-mono text-[11px] text-foreground">
                      {layerProgressText || t(language, "klozt.tryingOn")}
                    </span>
                  </div>
                )}
              </>
            )}
          </div>
        )}

        <div className="flex items-center gap-1.5" data-klozt-actions>
          {onPickGarment && (
            <button
              type="button"
              disabled={layering}
              onClick={onPickGarment}
              className={`flex-1 min-w-0 inline-flex items-center justify-center gap-1.5 whitespace-nowrap border h-9 px-2.5 text-[12px] font-medium cursor-pointer ${
                pickingGarment
                  ? "bg-primary text-primary-foreground border-primary"
                  : "archive-btn bg-surface/70 text-foreground border-border"
              }`}
            >
              <Crosshair size={14} className="shrink-0" aria-hidden="true" />
              <span className="truncate">{pickingGarment ? t(language, "klozt.cancel") : t(language, "klozt.pick")}</span>
            </button>
          )}
          {vaultItems.length >= 2 && (
            <button
              type="button"
              disabled={layering}
              aria-pressed={multiMode}
              onClick={() => {
                setMultiMode((on) => {
                  if (on) setSelectedIds([]);
                  return !on;
                });
              }}
              className={`flex-1 min-w-0 inline-flex items-center justify-center gap-1.5 whitespace-nowrap border h-9 px-2.5 text-[12px] font-medium disabled:opacity-40 disabled:pointer-events-none cursor-pointer ${
                multiMode
                  ? "bg-primary text-primary-foreground border-primary"
                  : "archive-btn bg-surface/70 text-foreground border-border"
              }`}
            >
              <Stack size={14} className="shrink-0" aria-hidden="true" />
              <span className="truncate">{t(language, "klozt.multi")}</span>
            </button>
          )}
          {(canUndo || canReset) && (
            <>
              <button
                type="button"
                disabled={!canUndo}
                onClick={onUndo}
                aria-label={t(language, "klozt.undo")}
                title={t(language, "klozt.undo")}
                className="archive-btn shrink-0 inline-flex items-center justify-center bg-surface/70 border border-border h-9 w-9 text-foreground disabled:opacity-40 disabled:pointer-events-none cursor-pointer"
              >
                <ArrowCounterClockwise size={14} aria-hidden="true" />
              </button>
              <button
                type="button"
                disabled={!canReset}
                onClick={onReset}
                aria-label={t(language, "klozt.reset")}
                title={t(language, "klozt.reset")}
                className="archive-btn shrink-0 inline-flex items-center justify-center bg-surface/70 border border-border h-9 w-9 text-foreground disabled:opacity-40 disabled:pointer-events-none cursor-pointer"
              >
                <ArrowsClockwise size={14} aria-hidden="true" />
              </button>
            </>
          )}
        </div>

        {multiMode && selectedIds.length > 0 && (
          <button
            type="button"
            disabled={layering}
            onClick={handleRunMultiOutfit}
            className="w-full inline-flex items-center justify-center gap-1.5 bg-primary text-primary-foreground border border-primary h-9 px-3 text-[12px] font-medium hover:opacity-88 disabled:opacity-45 cursor-pointer"
          >
            <Stack size={13} aria-hidden="true" />
            <span>
              {t(language, "klozt.tryOutfit")} ({selectedIds.length}/{MAX_OUTFIT_PIECES})
            </span>
          </button>
        )}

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
          <div className="space-y-3">
            <div
              role="tablist"
              aria-label="wardrobe categories"
              className="archive-rail max-w-full overflow-x-auto"
            >
              {["all", ...WARDROBE_CATEGORIES].map((cat) => {
                const selected = activeCategory === cat;
                const count = categoryCounts[cat] || 0;
                return (
                  <button
                    key={cat}
                    type="button"
                    role="tab"
                    aria-selected={selected}
                    onClick={() => setActiveCategory(cat)}
                    className="archive-rail-btn shrink-0 gap-1 px-2.5 h-7 font-mono text-[10px] leading-none"
                  >
                    <span>{t(language, `cat.${cat}`)}</span>
                    {count > 0 && (
                      <span className="opacity-55 text-[9.5px]">{count}</span>
                    )}
                  </button>
                );
              })}
            </div>

            {!visibleItems.length ? (
              <p className="m-0 pt-1 font-mono text-[11px] text-muted">
                {t(language, "vault.emptyCategory")}
              </p>
            ) : (
              <div className="grid grid-cols-3 gap-2.5">
                {visibleItems.map(({ item, category }) => (
                  <WardrobeTile
                    key={item.id}
                    item={item}
                    category={category}
                    language={language}
                    deleting={busyId === item.id}
                    disabled={layering}
                    multiMode={multiMode}
                    selectIndex={selectedIds.indexOf(item.id)}
                    onSelect={handleSelectTile}
                    onRemove={handleRemove}
                  />
                ))}
              </div>
            )}
          </div>
        )}
      </div>
    </section>
  );
}
