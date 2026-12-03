import { useEffect, useState } from "react";
import { useVault } from "../hooks/useSupabaseData.js";

function deriveBrand(item) {
  if (item?.brand && typeof item.brand === "string" && item.brand.trim()) {
    return item.brand.trim().toLowerCase();
  }
  if (item?.url) {
    try {
      const host = new URL(item.url).hostname.replace(/^www\./i, "");
      const root = host.split(".")[0];
      if (root) return root.toLowerCase();
    } catch {
      // ignore malformed urls
    }
  }
  return "klozt";
}

function LookbookCard({ item, deleting, onLayerItem, onRemove }) {
  const brand = deriveBrand(item);
  const size = (item.recommendedSize || "—").toLowerCase();
  const garmentSrc = item.garmentImageUrl || item.tryOnImageUrl;

  return (
    <article className="group flex flex-col rounded-none">
      <div className="aspect-square w-full rounded-none bg-surface-subtle border border-border p-3 flex items-center justify-center overflow-hidden">
        {item.tryOnImageUrl ? (
          <img
            src={item.tryOnImageUrl}
            alt={item.title || "saved garment"}
            className="w-full h-full object-contain transition-transform duration-300 ease-in-out group-hover:scale-[1.03]"
          />
        ) : (
          <span className="font-mono text-[11px] text-muted">no image</span>
        )}
      </div>

      <div className="mt-2.5 pt-2 border-t border-border space-y-1">
        <div className="flex items-baseline justify-between gap-2 font-mono text-xs tracking-tight leading-none">
          <span className="text-muted truncate">{brand}</span>
          <span className="shrink-0 text-foreground">{size}</span>
        </div>

        {item.url ? (
          <a
            href={item.url}
            target="_blank"
            rel="noreferrer"
            title={item.title}
            className="block font-sans text-xs font-medium tracking-tight leading-snug text-foreground truncate hover:underline underline-offset-4 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-foreground"
          >
            {item.title || "untitled piece"}
          </a>
        ) : (
          <h3 className="m-0 font-sans text-xs font-medium tracking-tight leading-snug text-foreground truncate">
            {item.title || "untitled piece"}
          </h3>
        )}

        <div className="pt-1 flex items-center gap-3 font-mono text-[10px] tracking-tight text-muted opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 transition-opacity duration-200">
          {onLayerItem && garmentSrc && (
            <button
              type="button"
              onClick={() => onLayerItem(item)}
              aria-label={`try on ${item.title || "item"} in dressing room`}
              className="hover:text-foreground transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-foreground cursor-pointer"
            >
              try on
            </button>
          )}
          <button
            type="button"
            disabled={deleting}
            onClick={() => onRemove(item.id)}
            aria-label={`remove ${item.title || "item"} from vault`}
            className="hover:text-destructive transition-colors disabled:opacity-40 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-foreground cursor-pointer"
          >
            {deleting ? "removing..." : "remove"}
          </button>
        </div>
      </div>
    </article>
  );
}

export function VaultView({ userId, onOpenScanner, onLayerItem, onCountChange }) {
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
      setActionError(deleteError?.message || "could not remove piece.");
    } finally {
      setDeletingId(null);
    }
  };

  const displayError = actionError || vaultError;

  return (
    <section
      aria-label="wardrobe archive"
      className="p-5 space-y-6 bg-background text-foreground"
    >
      <header className="flex items-baseline justify-between pb-3 border-b border-border">
        <h2 className="m-0 font-sans text-sm font-medium tracking-tight text-foreground">
          vault
        </h2>
        <span className="font-mono text-xs tracking-tight text-muted">
          {loading ? "—" : `${items.length} ${items.length === 1 ? "piece" : "pieces"}`}
        </span>
      </header>

      {displayError && (
        <p className="font-mono text-xs text-destructive" role="alert">
          {displayError}
        </p>
      )}

      {loading ? (
        <div className="grid grid-cols-2 gap-x-4 gap-y-7" aria-busy="true">
          {[0, 1, 2, 3].map((slot) => (
            <div key={slot} className="flex flex-col rounded-none">
              <div className="aspect-square w-full rounded-none bg-surface-subtle border border-border animate-pulse" />
              <div className="mt-2.5 pt-2 border-t border-border space-y-1.5">
                <div className="flex justify-between gap-2">
                  <div className="h-3 w-12 bg-surface animate-pulse" />
                  <div className="h-3 w-6 bg-surface animate-pulse" />
                </div>
                <div className="h-3 w-4/5 bg-surface animate-pulse" />
              </div>
            </div>
          ))}
          <p className="sr-only">loading wardrobe archive</p>
        </div>
      ) : !items.length ? (
        <div className="py-12 px-4 border border-border bg-surface-subtle flex flex-col items-start gap-4 rounded-none">
          <div className="space-y-1.5">
            <p className="font-sans text-sm font-medium tracking-tight text-foreground">
              nothing in your vault yet
            </p>
            <p className="font-mono text-xs leading-relaxed text-muted">
              scan a piece while browsing to start curating your archive.
            </p>
          </div>
          {onOpenScanner && (
            <button
              type="button"
              onClick={onOpenScanner}
              className="rounded-none px-4 py-2 bg-primary text-primary-foreground border border-primary font-sans text-xs font-medium tracking-tight transition-colors duration-200 hover:bg-surface hover:text-foreground hover:border-border focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-foreground cursor-pointer"
            >
              scan a piece
            </button>
          )}
        </div>
      ) : (
        <div className="grid grid-cols-2 gap-x-4 gap-y-7">
          {items.map((item) => (
            <LookbookCard
              key={item.id}
              item={item}
              deleting={deletingId === item.id}
              onLayerItem={onLayerItem}
              onRemove={handleRemove}
            />
          ))}
        </div>
      )}
    </section>
  );
}
