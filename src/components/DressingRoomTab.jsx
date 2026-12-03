import { ArrowCounterClockwise, ArrowsClockwise, SpinnerGap, Stack } from "@phosphor-icons/react";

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
    <section className="panel-card" aria-label="dressing room">
      <div className="panel-card__header">
        <div className="scanner-panel__top">
          <h2 className="panel-card__title">dressing room</h2>
          <span className="cache-badge">
            {appliedLayers.length === 0
              ? "base avatar"
              : `${appliedLayers.length} ${appliedLayers.length === 1 ? "layer" : "layers"}`}
          </span>
        </div>
        <p className="panel-card__subtitle">
          each new garment layers onto your current look so you can build full outfits step by step.
        </p>
      </div>

      {!hasBaseAvatar ? (
        <div className="dressing-empty">
          <p className="panel-empty">
            add a base avatar photo in your profile to start layering outfits in the dressing room.
          </p>
          <button type="button" className="scan-page-button" onClick={onOpenProfile}>
            set up profile photo
          </button>
        </div>
      ) : (
        <>
          <div className="dressing-canvas">
            <img
              className={`dressing-canvas__image${layering ? " is-loading" : ""}`}
              src={currentAvatarState}
              alt={latestLayer ? `layered look with ${latestLayer.label}` : "base avatar"}
            />

            {layering && (
              <div className="dressing-canvas__overlay" role="status">
                <SpinnerGap size={18} className="scanner-spinner" aria-hidden="true" />
                <span>layering {layeringLabel || "garment"}...</span>
              </div>
            )}

            {latestLayer?.cached && !layering && (
              <span className="cache-badge dressing-canvas__badge">cached</span>
            )}
          </div>

          <div className="dressing-controls">
            <button
              type="button"
              className="secondary-action-button"
              disabled={!canUndo}
              onClick={onUndo}
            >
              <ArrowCounterClockwise size={14} aria-hidden="true" /> undo
            </button>
            <button
              type="button"
              className="secondary-action-button"
              disabled={!canReset}
              onClick={onReset}
            >
              <ArrowsClockwise size={14} aria-hidden="true" /> reset
            </button>
          </div>

          {appliedLayers.length > 0 && (
            <ol className="layer-stack" aria-label="applied clothing layers">
              <li className="layer-chip">base</li>
              {appliedLayers.map((layer, index) => (
                <li className="layer-chip is-active" key={`${layer.appliedAt}-${index}`}>
                  {index + 1}. {layer.label}
                </li>
              ))}
            </ol>
          )}

          {layerError && <p className="page-scanner__error" role="alert">{layerError}</p>}

          {scrapedData?.imageUrl && (
            <div className="dressing-section">
              <h3 className="scanner-panel__heading">current page item</h3>
              <button
                type="button"
                className="layer-picker-row"
                disabled={layering}
                onClick={() => onApplyGarment({
                  imageUrl: scrapedData.imageUrl,
                  title: scrapedData.title || "scanned garment",
                  description: scrapedData.description || scrapedData.title || "clothing garment",
                  source: scrapedData.source || "scanner",
                })}
              >
                <img
                  className="layer-picker-row__thumb"
                  src={scrapedData.imageUrl}
                  alt={scrapedData.title || "scanned garment"}
                />
                <span className="layer-picker-row__title">
                  {scrapedData.title || "scanned garment"}
                </span>
                <span className="layer-picker-row__cta">layer</span>
              </button>
            </div>
          )}

          <div className="dressing-section">
            <div className="scanner-panel__top">
              <h3 className="scanner-panel__heading">layer from vault</h3>
              {!vaultItems.length && !vaultLoading && (
                <button type="button" className="ghost-action-button" onClick={onOpenScanner}>
                  scan item
                </button>
              )}
            </div>

            {vaultLoading ? (
              <p className="scanner-panel__loading">
                <SpinnerGap size={14} className="scanner-spinner" aria-hidden="true" /> loading vault items...
              </p>
            ) : !vaultItems.length ? (
              <p className="panel-empty">
                no saved vault items yet. scan a product page and save it to layer items here.
              </p>
            ) : (
              <div className="layer-vault-grid">
                {vaultItems.map((item) => {
                  const garmentSrc = item.garmentImageUrl || item.tryOnImageUrl;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      className="layer-vault-tile"
                      disabled={layering || !garmentSrc}
                      onClick={() => onApplyGarment({
                        imageUrl: garmentSrc,
                        title: item.title || "vault item",
                        description: item.title || "clothing garment",
                        source: "vault",
                      })}
                    >
                      {garmentSrc ? (
                        <img
                          className="layer-vault-tile__image"
                          src={garmentSrc}
                          alt={item.title || "vault item"}
                        />
                      ) : (
                        <div className="vault-card__placeholder">no image</div>
                      )}
                      <span className="layer-vault-tile__label">
                        <Stack size={11} aria-hidden="true" /> {item.title || "untitled"}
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
