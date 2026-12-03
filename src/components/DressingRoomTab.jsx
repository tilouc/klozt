import { ArrowCounterClockwise, ArrowsClockwise, Stack } from "@phosphor-icons/react";

export function DressingRoomTab({
  baseAvatarUrl,
  currentAvatarState,
  appliedLayers,
  layering,
  layeringLabel,
  layerError,
  scrapedData,
  vaultItems,
  vaultLoading,
  onApplyGarment,
  onUndo,
  onReset,
  onOpenProfile,
  onOpenScanner,
}) {
  const hasBaseAvatar = Boolean(baseAvatarUrl);
  const canUndo = appliedLayers.length > 0 && !layering;
  const canReset = appliedLayers.length > 0 && !layering;
  const latestLayer = appliedLayers[appliedLayers.length - 1] || null;

  return (
    <section
      aria-label="dressing room"
      className="rounded-sm bg-surface border border-border p-4 space-y-4"
    >
      <header className="space-y-1 border-b border-border pb-3">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-sm font-bold tracking-tight text-foreground">dressing room</h2>
          <span className="font-mono rounded-sm bg-surface-subtle border border-border px-2 py-0.5 text-[10px] text-muted">
            {appliedLayers.length === 0
              ? "base avatar"
              : `${appliedLayers.length} ${appliedLayers.length === 1 ? "layer" : "layers"}`}
          </span>
        </div>
        <p className="text-xs leading-relaxed text-muted">
          every garment layers onto your current look so you can style complete outfits.
        </p>
      </header>

      {!hasBaseAvatar ? (
        <div className="rounded-sm bg-surface-subtle border border-border p-4 flex flex-col items-start gap-3">
          <p className="text-xs leading-relaxed text-muted">
            add a base avatar photo in your profile to unlock layered virtual try-ons.
          </p>
          <button
            type="button"
            onClick={onOpenProfile}
            className="inline-flex items-center justify-center rounded-sm bg-primary text-primary-foreground border border-primary px-4 py-2 text-xs font-semibold transition-colors duration-150 hover:bg-surface-elevated hover:text-foreground hover:border-border focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-foreground cursor-pointer"
          >
            set up profile photo
          </button>
        </div>
      ) : (
        <>
          <div className="relative w-full aspect-[3/4] max-h-[390px] rounded-sm bg-surface-subtle border border-border overflow-hidden flex items-center justify-center">
            <img
              src={currentAvatarState}
              alt={latestLayer ? `layered look with ${latestLayer.label}` : "base avatar"}
              className="w-full h-full object-contain"
            />

            {layering && (
              <div
                role="status"
                aria-live="polite"
                className="absolute inset-0 flex flex-col items-center justify-center gap-3 p-5 bg-surface-subtle"
              >
                <div className="w-16 h-1 bg-surface overflow-hidden">
                  <div className="h-full w-1/2 bg-primary animate-pulse" />
                </div>
                <span className="font-mono text-xs text-foreground text-center">
                  layering {layeringLabel || "garment"}...
                </span>
              </div>
            )}

            {latestLayer?.cached && !layering && (
              <span className="font-mono absolute top-2 right-2 rounded-sm bg-surface-subtle border border-border px-2 py-0.5 text-[10px] text-muted">
                cached
              </span>
            )}
          </div>

          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              disabled={!canUndo}
              onClick={onUndo}
              className="inline-flex items-center justify-center gap-1.5 rounded-sm bg-surface-subtle border border-border px-3 py-2 text-xs font-medium text-foreground transition-colors duration-150 hover:bg-surface-elevated disabled:text-muted disabled:pointer-events-none focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-foreground cursor-pointer"
            >
              <ArrowCounterClockwise size={14} aria-hidden="true" /> undo
            </button>
            <button
              type="button"
              disabled={!canReset}
              onClick={onReset}
              className="inline-flex items-center justify-center gap-1.5 rounded-sm bg-surface-subtle border border-border px-3 py-2 text-xs font-medium text-foreground transition-colors duration-150 hover:bg-surface-elevated disabled:text-muted disabled:pointer-events-none focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-foreground cursor-pointer"
            >
              <ArrowsClockwise size={14} aria-hidden="true" /> reset
            </button>
          </div>

          {appliedLayers.length > 0 && (
            <ol aria-label="applied clothing layers" className="flex flex-wrap gap-1.5">
              <li className="font-mono rounded-sm bg-surface-subtle border border-border px-2 py-0.5 text-[10px] text-muted">
                base
              </li>
              {appliedLayers.map((layer, index) => (
                <li
                  key={`${layer.appliedAt}-${index}`}
                  className="font-mono max-w-full truncate rounded-sm bg-background border border-border px-2 py-0.5 text-[10px] text-foreground"
                >
                  {index + 1}. {layer.label}
                </li>
              ))}
            </ol>
          )}

          {layerError && (
            <p className="font-mono text-xs text-destructive" role="alert">
              {layerError}
            </p>
          )}

          {scrapedData?.imageUrl && (
            <div className="pt-4 border-t border-border space-y-2.5">
              <h3 className="font-mono text-[10px] text-muted">current page item</h3>
              <button
                type="button"
                disabled={layering}
                onClick={() => onApplyGarment({
                  imageUrl: scrapedData.imageUrl,
                  title: scrapedData.title || "scanned garment",
                  description: scrapedData.description || scrapedData.title || "clothing garment",
                  source: scrapedData.source || "scanner",
                })}
                className="w-full flex items-center gap-3 rounded-sm bg-surface-subtle border border-border p-2.5 text-left transition-colors duration-150 hover:border-foreground disabled:text-muted disabled:cursor-wait focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-foreground cursor-pointer"
              >
                <img
                  src={scrapedData.imageUrl}
                  alt={scrapedData.title || "scanned garment"}
                  className="w-10 h-10 rounded-sm object-cover shrink-0 border border-border bg-background"
                />
                <span className="flex-1 min-w-0 truncate text-xs font-medium text-foreground">
                  {scrapedData.title || "scanned garment"}
                </span>
                <span className="shrink-0 rounded-sm bg-primary text-primary-foreground px-2.5 py-1 text-[11px] font-semibold">
                  layer
                </span>
              </button>
            </div>
          )}

          <div className="pt-4 border-t border-border space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <h3 className="font-mono text-[10px] text-muted">layer from vault</h3>
              {!vaultItems.length && !vaultLoading && (
                <button
                  type="button"
                  onClick={onOpenScanner}
                  className="text-[11px] text-foreground underline underline-offset-4 hover:text-muted cursor-pointer"
                >
                  scan item
                </button>
              )}
            </div>

            {vaultLoading ? (
              <div className="grid grid-cols-3 gap-2" aria-busy="true">
                {[0, 1, 2].map((slot) => (
                  <div key={slot} className="aspect-[3/4] rounded-sm bg-surface-subtle border border-border animate-pulse" />
                ))}
              </div>
            ) : !vaultItems.length ? (
              <p className="text-xs leading-relaxed text-muted">
                no saved items yet. scan a product page and save it to layer pieces here.
              </p>
            ) : (
              <div className="grid grid-cols-3 gap-2">
                {vaultItems.map((item) => {
                  const garmentSrc = item.garmentImageUrl || item.tryOnImageUrl;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      disabled={layering || !garmentSrc}
                      onClick={() => onApplyGarment({
                        imageUrl: garmentSrc,
                        title: item.title || "vault item",
                        description: item.title || "clothing garment",
                        source: "vault",
                      })}
                      className="flex flex-col rounded-sm bg-surface-subtle border border-border overflow-hidden text-left transition-colors duration-150 hover:border-foreground disabled:text-muted disabled:cursor-wait focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-foreground cursor-pointer"
                    >
                      {garmentSrc ? (
                        <img
                          src={garmentSrc}
                          alt={item.title || "vault item"}
                          className="w-full aspect-[3/4] object-cover border-b border-border"
                        />
                      ) : (
                        <div className="w-full aspect-[3/4] flex items-center justify-center text-[10px] text-muted border-b border-border">
                          no image
                        </div>
                      )}
                      <span className="px-2 py-1.5 text-[10px] font-medium text-foreground flex items-center gap-1 truncate">
                        <Stack size={10} className="shrink-0 text-muted" aria-hidden="true" />
                        <span className="truncate">{item.title || "untitled"}</span>
                      </span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        </>
      )}
    </section>
  );
}
