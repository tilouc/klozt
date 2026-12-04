import { useEffect, useState } from "react";
import {
  ArrowSquareOut,
  MagnifyingGlass,
  Microphone,
  Plus,
  Stack,
  Stop,
  X,
} from "@phosphor-icons/react";
import { useVoiceInput } from "../hooks/useVoiceInput.js";
import {
  DEFAULT_STORES,
  normalizeCustomStore,
  parseSearchQuery,
  QUICK_ADD_STORES,
} from "../lib/hunter.js";
import { CURRENCY_SYMBOLS, t } from "../lib/settings.js";

const ADDED_STORES_KEY = "klozt:added-stores";
const DEFAULT_STORE_IDS = new Set(DEFAULT_STORES.map((s) => s.id));
const EXTRA_PRESETS = QUICK_ADD_STORES;

function readAddedStores() {
  try {
    const raw = localStorage.getItem(ADDED_STORES_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed)
      ? parsed.filter((s) => s && typeof s.id === "string" && typeof s.label === "string" && !DEFAULT_STORE_IDS.has(s.id))
      : [];
  } catch {
    return [];
  }
}

function writeAddedStores(stores) {
  try {
    localStorage.setItem(ADDED_STORES_KEY, JSON.stringify(stores));
  } catch {
    // ignore storage errors
  }
}

export function HuntTab({ language = "en", currency = "eur", onTryOnItem }) {
  const currencySymbol = CURRENCY_SYMBOLS[currency] || "€";
  const [queryInput, setQueryInput] = useState("");
  const [addedStores, setAddedStores] = useState(() => readAddedStores());
  const availableStores = [...DEFAULT_STORES, ...addedStores];
  const [selectedStores, setSelectedStores] = useState(() => DEFAULT_STORES.map((s) => s.id));
  const [addStoreOpen, setAddStoreOpen] = useState(false);
  const [customStoreInput, setCustomStoreInput] = useState("");
  const [customStoreError, setCustomStoreError] = useState("");
  const [maxPriceInput, setMaxPriceInput] = useState("");
  const [hunting, setHunting] = useState(false);
  const [huntStatus, setHuntStatus] = useState("");
  const [huntError, setHuntError] = useState("");
  const [results, setResults] = useState([]);
  const [storeStats, setStoreStats] = useState([]);

  const voice = useVoiceInput({
    onTranscript: (text) => setQueryInput(text),
    onFinal: (text) => setQueryInput(text),
  });

  useEffect(() => {
    if (typeof chrome === "undefined" || !chrome.runtime?.onMessage) return undefined;
    const onMessage = (message) => {
      if (message?.action !== "hunt_progress") return;
      setHuntStatus(message.message || "");
      if (message.phase === "cancelled") {
        setHunting(false);
      }
    };
    chrome.runtime.onMessage.addListener(onMessage);
    return () => chrome.runtime.onMessage.removeListener(onMessage);
  }, []);

  const toggleStore = (storeId) => {
    setSelectedStores((current) => {
      if (current.includes(storeId)) {
        return current.length > 1 ? current.filter((id) => id !== storeId) : current;
      }
      return [...current, storeId];
    });
  };

  const addStoreEntry = (entry) => {
    if (!entry) return;
    setCustomStoreError("");
    if (!DEFAULT_STORE_IDS.has(entry.id) && !addedStores.some((s) => s.id === entry.id)) {
      const nextAdded = [...addedStores, entry];
      setAddedStores(nextAdded);
      writeAddedStores(nextAdded);
    }
    setSelectedStores((current) => (current.includes(entry.id) ? current : [...current, entry.id]));
  };

  const removeAddedStore = (storeId) => {
    if (DEFAULT_STORE_IDS.has(storeId)) return;
    const nextAdded = addedStores.filter((s) => s.id !== storeId);
    setAddedStores(nextAdded);
    writeAddedStores(nextAdded);
    setSelectedStores((current) => {
      const filtered = current.filter((id) => id !== storeId);
      return filtered.length ? filtered : [DEFAULT_STORES[0].id];
    });
  };

  const handleAddCustomStore = () => {
    const normalized = normalizeCustomStore(customStoreInput);
    if (!normalized) {
      setCustomStoreError("invalid store (e.g. vinted.com).");
      return;
    }
    addStoreEntry(normalized);
    setCustomStoreInput("");
    setCustomStoreError("");
  };

  const resolveStorePayloads = (ids) => {
    const byId = new Map(availableStores.map((s) => [s.id, s]));
    return ids.map((id) => {
      const match = byId.get(id);
      if (match?.searchUrlTemplate) return match;
      return id;
    });
  };

  const executeHunt = async ({ query, stores, maxPrice, size }) => {
    const cleanQuery = String(query || "").trim();
    if (!cleanQuery) {
      setHuntError("enter a search.");
      return;
    }
    if (typeof chrome === "undefined" || !chrome.runtime?.sendMessage) {
      setHuntError("requires chrome extension.");
      return;
    }

    setHunting(true);
    setHuntError("");
    setHuntStatus("searching...");
    setResults([]);
    setStoreStats([]);

    try {
      const reply = await chrome.runtime.sendMessage({
        action: "hunt_stores",
        query: cleanQuery,
        stores,
        maxPrice,
        size,
      });

      if (reply?.cancelled) {
        setHuntStatus("stopped.");
        return;
      }
      if (!reply?.ok) {
        setHuntError(reply?.error || "search failed.");
        return;
      }

      setResults(reply.items || []);
      setStoreStats(reply.storeStats || []);
      if (!(reply.items || []).length) {
        setHuntStatus("no results found.");
      } else {
        setHuntStatus(`${reply.items.length} results.`);
      }
    } catch (err) {
      setHuntError(err?.message || "search failed.");
    } finally {
      setHunting(false);
    }
  };

  const handleHuntSubmit = async (event) => {
    event.preventDefault();
    const parsed = parseSearchQuery(queryInput);
    const explicitMax = Number.parseFloat(maxPriceInput);
    const maxPrice = Number.isFinite(explicitMax) && explicitMax > 0 ? explicitMax : parsed.maxPrice;
    await executeHunt({
      query: parsed.query || queryInput,
      stores: resolveStorePayloads(selectedStores),
      maxPrice,
      size: parsed.size,
    });
  };

  const handleStopHunt = async () => {
    if (typeof chrome === "undefined" || !chrome.runtime?.sendMessage) return;
    await chrome.runtime.sendMessage({ action: "stop_hunt" }).catch(() => {});
    setHunting(false);
    setHuntStatus("stopped.");
  };

  return (
    <section aria-label="multi-store search" className="space-y-5">
      <form className="space-y-4" onSubmit={handleHuntSubmit}>
        <div className="flex items-end gap-2.5">
          <input
            type="text"
            value={queryInput}
            onChange={(event) => setQueryInput(event.target.value)}
            placeholder={`${t(language, "search.placeholder")}${currencySymbol}`}
            disabled={hunting}
            className="flex-1 min-w-0 h-10 bg-transparent border-b border-border px-0.5 text-[14px] text-foreground placeholder:text-muted focus:outline-none focus:border-foreground"
          />
          {voice.supported && (
            <button
              type="button"
              disabled={hunting}
              onPointerDown={() => voice.start()}
              onPointerUp={() => voice.stop()}
              onPointerLeave={() => {
                if (voice.listening) voice.stop();
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  voice.toggle();
                }
              }}
              aria-pressed={voice.listening}
              title="hold to speak query"
              className={`inline-flex items-center justify-center h-10 w-10 shrink-0 border transition-colors cursor-pointer ${
                voice.listening
                  ? "bg-destructive/15 border-destructive text-destructive"
                  : "archive-btn bg-transparent border-border text-foreground"
              }`}
            >
              <Microphone size={17} weight={voice.listening ? "fill" : "regular"} aria-hidden="true" />
            </button>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2" role="group" aria-label="stores to search">
          {availableStores.map((store) => {
            const active = selectedStores.includes(store.id);
            const removable = !DEFAULT_STORE_IDS.has(store.id);
            return (
              <span key={store.id} className="inline-flex items-stretch">
                <button
                  type="button"
                  disabled={hunting}
                  aria-pressed={active}
                  onClick={() => toggleStore(store.id)}
                  className={`inline-flex items-center justify-center h-9 border px-3.5 font-mono text-[12.5px] leading-none transition-colors cursor-pointer ${
                    active
                      ? "bg-primary text-primary-foreground border-primary"
                      : "archive-btn bg-transparent text-muted border-border/80 hover:text-foreground"
                  }`}
                >
                  {store.label}
                </button>
                {removable && (
                  <button
                    type="button"
                    disabled={hunting}
                    onClick={() => removeAddedStore(store.id)}
                    aria-label={`remove ${store.label}`}
                    title={`remove ${store.label}`}
                    className={`h-9 border border-l-0 px-2 inline-flex items-center justify-center transition-colors cursor-pointer ${
                      active
                        ? "bg-primary text-primary-foreground/75 border-primary hover:text-primary-foreground"
                        : "bg-transparent text-muted border-border/80 hover:text-destructive"
                    }`}
                  >
                    <X size={11} aria-hidden="true" />
                  </button>
                )}
              </span>
            );
          })}
          <button
            type="button"
            disabled={hunting}
            aria-expanded={addStoreOpen}
            aria-label="add store"
            title="add store"
            onClick={() => {
              setAddStoreOpen((open) => !open);
              setCustomStoreError("");
            }}
            className={`inline-flex items-center justify-center h-9 w-9 border font-mono text-[12.5px] transition-colors cursor-pointer ${
              addStoreOpen
                ? "bg-primary text-primary-foreground border-primary"
                : "archive-btn bg-transparent text-muted border-border/80 hover:text-foreground"
            }`}
          >
            <Plus size={15} aria-hidden="true" />
          </button>
        </div>

        {addStoreOpen && (
          <div className="pt-3.5 border-t border-border/60 space-y-3.5">
            <div className="flex flex-wrap items-center gap-2">
              {EXTRA_PRESETS.map((preset) => {
                const isAdded = addedStores.some((s) => s.id === preset.id);
                return (
                  <button
                    key={preset.id}
                    type="button"
                    onClick={() => (isAdded ? removeAddedStore(preset.id) : addStoreEntry(preset))}
                    className={`inline-flex items-center justify-center h-8 border px-3 font-mono text-[12px] leading-none transition-colors cursor-pointer ${
                      isAdded
                        ? "border-foreground text-foreground"
                        : "archive-btn border-border/80 text-muted hover:text-foreground"
                    }`}
                  >
                    {isAdded ? `− ${preset.label}` : `+ ${preset.label}`}
                  </button>
                );
              })}
            </div>
            <div className="flex items-end gap-2.5">
              <input
                type="text"
                value={customStoreInput}
                onChange={(event) => {
                  setCustomStoreInput(event.target.value);
                  if (customStoreError) setCustomStoreError("");
                }}
                onKeyDown={(event) => {
                  if (event.key === "Enter") {
                    event.preventDefault();
                    handleAddCustomStore();
                  }
                }}
                placeholder={t(language, "search.addStorePlaceholder")}
                className="flex-1 min-w-0 h-9 bg-transparent border-b border-border px-0.5 text-[13px] text-foreground placeholder:text-muted focus:outline-none focus:border-foreground"
              />
              <button
                type="button"
                disabled={!customStoreInput.trim()}
                onClick={handleAddCustomStore}
                className="archive-btn inline-flex items-center justify-center h-9 border border-border px-3.5 font-mono text-[12px] text-foreground disabled:opacity-35 cursor-pointer"
              >
                {t(language, "search.add")}
              </button>
            </div>
            {customStoreError && (
              <p className="m-0 font-mono text-[12px] text-destructive" role="alert">
                {customStoreError}
              </p>
            )}
          </div>
        )}

        <div className="flex items-end gap-3 pt-1">
          <input
            type="number"
            min="1"
            step="5"
            value={maxPriceInput}
            onChange={(event) => setMaxPriceInput(event.target.value)}
            placeholder={`${t(language, "search.max")} ${currencySymbol}`}
            disabled={hunting}
            aria-label="maximum price"
            className="font-mono w-28 h-11 bg-transparent border-b border-border px-0.5 text-[13.5px] text-foreground placeholder:text-muted focus:outline-none focus:border-foreground"
          />

          {hunting ? (
            <button
              type="button"
              onClick={handleStopHunt}
              className="flex-1 inline-flex items-center justify-center gap-2 h-11 bg-destructive/15 text-destructive border border-destructive px-4 text-[13.5px] font-medium cursor-pointer"
            >
              <Stop size={16} weight="fill" aria-hidden="true" /> {t(language, "search.stop")}
            </button>
          ) : (
            <button
              type="submit"
              disabled={!queryInput.trim()}
              className="flex-1 inline-flex items-center justify-center gap-2 h-11 bg-primary text-primary-foreground border border-primary px-4 text-[13.5px] font-medium transition-opacity hover:opacity-88 disabled:opacity-35 cursor-pointer"
            >
              <MagnifyingGlass size={16} aria-hidden="true" /> {t(language, "search.search")}
            </button>
          )}
        </div>
      </form>

      {voice.error && (
        <p className="font-mono text-[11px] text-destructive" role="alert">
          {voice.error}
        </p>
      )}

      {huntStatus && (
        <p className="font-mono text-[11px] text-muted" role="status">
          {huntStatus}
        </p>
      )}

      {storeStats.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {storeStats.map((stat) => (
            <span
              key={stat.store}
              className="font-mono rounded-sm bg-surface-subtle border border-border px-2 py-0.5 text-[10px] text-muted"
            >
              {stat.store}: {stat.count}
            </span>
          ))}
        </div>
      )}

      {huntError && (
        <p className="font-mono text-xs text-destructive" role="alert">
          {huntError}
        </p>
      )}

      {results.length > 0 && (
        <div className="grid grid-cols-2 gap-3 pt-2 border-t border-border">
          {results.map((item) => (
            <article
              key={item.url}
              className="flex flex-col rounded-sm bg-surface-subtle border border-border overflow-hidden"
            >
              <div className="relative aspect-[3/4] w-full bg-background overflow-hidden">
                <img
                  src={item.imageUrl}
                  alt={item.title}
                  className="w-full h-full object-cover"
                />
                <span className="font-mono absolute top-1.5 left-1.5 bg-surface-subtle/90 border border-border px-1.5 py-0.5 text-[9.5px] text-foreground">
                  {item.store}
                </span>
                {item.priceText && (
                  <span className="font-mono absolute bottom-1.5 right-1.5 bg-primary text-primary-foreground px-1.5 py-0.5 text-[10px] font-bold">
                    {item.priceText}
                  </span>
                )}
              </div>

              <div className="p-2 flex-1 flex flex-col justify-between gap-2">
                <h3 className="m-0 font-sans text-[11px] font-medium leading-snug text-foreground line-clamp-2">
                  {item.title}
                </h3>
                <div className="flex items-center gap-1">
                  {onTryOnItem && (
                    <button
                      type="button"
                      onClick={() => onTryOnItem({
                        imageUrl: item.imageUrl,
                        title: item.title,
                        description: item.title,
                        source: item.store,
                        url: item.url,
                      })}
                      className="flex-1 inline-flex items-center justify-center gap-1 rounded-sm bg-primary text-primary-foreground border border-primary px-2 py-1 font-mono text-[10px] font-semibold hover:bg-surface-elevated hover:text-foreground hover:border-border cursor-pointer"
                    >
                      <Stack size={10} aria-hidden="true" /> {t(language, "search.tryOn")}
                    </button>
                  )}
                  <a
                    href={item.url}
                    target="_blank"
                    rel="noreferrer"
                    title="open store page"
                    className="inline-flex items-center justify-center rounded-sm bg-surface border border-border px-2 py-1 font-mono text-[10px] text-foreground hover:border-foreground"
                  >
                    <ArrowSquareOut size={11} aria-hidden="true" />
                  </a>
                </div>
              </div>
            </article>
          ))}
        </div>
      )}
    </section>
  );
}
