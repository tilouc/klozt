import { useEffect, useState } from "react";
import { ArrowSquareOut, SpinnerGap, Stack, Trash } from "@phosphor-icons/react";
import { useVault } from "../hooks/useSupabaseData.js";

export function VaultTab({ userId, onOpenScanner, onLayerItem, onCountChange }) {
  const { items, loading, error: vaultError, removeItem } = useVault(userId);
  const [deletingId, setDeletingId] = useState(null);
  const [actionError, setActionError] = useState("");

  useEffect(() => {
    if (!loading) onCountChange?.(items.length);
  }, [items.length, loading, onCountChange]);

  const handleRemove = async (itemId) => {
    setDeletingId(itemId);
    setActionError("");
    try {
      await removeItem(itemId);
    } catch (deleteError) {
      setActionError(deleteError?.message || "could not delete item from vault.");
    } finally {
      setDeletingId(null);
    }
  };

  if (loading) {
    return (
      <section className="panel-card" aria-label="saved wardrobe vault">
        <p className="scanner-panel__loading">
          <SpinnerGap size={14} className="scanner-spinner" aria-hidden="true" /> loading vault from cloud...
        </p>
      </section>
    );
  }

  const displayError = actionError || vaultError;

  if (displayError && !items.length) {
    return (
      <section className="panel-card" aria-label="saved wardrobe vault">
        <p className="page-scanner__error" role="alert">{displayError}</p>
      </section>
    );
  }

  if (!items.length) {
    return (
      <section className="panel-card panel-card--empty" aria-label="saved wardrobe vault">
        <h2 className="panel-card__title">your vault is empty</h2>
        <p className="panel-card__subtitle">
          scan a clothing product page, generate a virtual try-on, and save items here to sync your wardrobe.
        </p>
        <button type="button" className="scan-page-button" onClick={onOpenScanner}>
          go to scanner
        </button>
      </section>
    );
  }

  return (
    <section className="panel-card" aria-label="saved wardrobe vault">
      <div className="panel-card__header">
        <h2 className="panel-card__title">saved vault</h2>
        <p className="panel-card__subtitle">
          {items.length} {items.length === 1 ? "saved item" : "saved items"}
        </p>
      </div>

      {displayError && <p className="page-scanner__error" role="alert">{displayError}</p>}

      <div className="vault-grid">
        {items.map((item) => (
          <article className="vault-card" key={item.id}>
            <div className="vault-card__media">
              {item.tryOnImageUrl ? (
                <img
                  className="vault-card__image"
                  src={item.tryOnImageUrl}
                  alt={item.title || "saved try-on item"}
                />
              ) : (
                <div className="vault-card__placeholder">no image</div>
              )}
              <span className="size-badge vault-card__badge" title="recommended size">
                {item.recommendedSize || "n/a"}
              </span>
            </div>

            <div className="vault-card__body">
              {item.url ? (
                <a
                  className="vault-card__title"
                  href={item.url}
                  target="_blank"
                  rel="noreferrer"
                  title={item.title}
                >
                  <span>{item.title || "untitled product"}</span>
                  <ArrowSquareOut size={13} aria-hidden="true" />
                </a>
              ) : (
                <h3 className="vault-card__title">{item.title || "untitled product"}</h3>
              )}

              <div className="vault-card__footer">
                <span className="vault-card__meta">size {item.recommendedSize || "n/a"}</span>
                <div className="vault-card__actions">
                  {onLayerItem && (item.garmentImageUrl || item.tryOnImageUrl) && (
                    <button
                      type="button"
                      className="vault-card__layer"
                      onClick={() => onLayerItem(item)}
                      aria-label={`layer ${item.title || "item"} in dressing room`}
                    >
                      <Stack size={12} aria-hidden="true" /> layer
                    </button>
                  )}
                  <button
                    type="button"
                    className="vault-card__remove"
                    disabled={deletingId === item.id}
                    onClick={() => handleRemove(item.id)}
                    aria-label={`remove ${item.title || "item"} from vault`}
                  >
                    <Trash size={14} aria-hidden="true" />
                  </button>
                </div>
              </div>
            </div>
          </article>
        ))}
      </div>
    </section>
  );
}
