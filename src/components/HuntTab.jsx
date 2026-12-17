import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowLeft,
  ArrowRight,
  ArrowSquareOut,
  Bell,
  BookmarkSimple,
  CaretDown,
  CaretUp,
  Check,
  MagnifyingGlass,
  Microphone,
  Pause,
  Play,
  Plus,
  SlidersHorizontal,
  Stack,
  Stop,
  Trash,
  WarningCircle,
  X,
} from "@phosphor-icons/react";
import { useVoiceInput } from "../hooks/useVoiceInput.js";
import {
  loadSearchPrefsAsync,
  readSearchPrefs,
  writeSearchPrefs,
} from "../lib/chrome-bridge.js";
import {
  formatMoney,
  normalizeCustomStore,
  paginateHuntResults,
  parseSearchQuery,
  PRESET_STORES,
  resolveSearchStores,
  RESULTS_PER_PAGE_OPTIONS,
  sanitizeResultsPerPage,
} from "../lib/hunter.js";
import { CURRENCY_SYMBOLS, t } from "../lib/settings.js";
import { safeExternalHttpUrl } from "../lib/url-safety.js";
import {
  createWatch,
  getTotalUnreadDrops,
  readWatches,
  VALID_WATCH_INTERVALS,
  writeWatches,
} from "../lib/watches.js";

function formatIntervalLabel(minutes) {
  if (minutes < 60) return `${minutes}m`;
  return `${Math.round(minutes / 60)}h`;
}

function nextInterval(minutes) {
  const idx = VALID_WATCH_INTERVALS.indexOf(Number(minutes));
  return VALID_WATCH_INTERVALS[(idx + 1) % VALID_WATCH_INTERVALS.length];
}

function displayListingPrice(item, currency) {
  if (item?.normalizedPrice != null) {
    return formatMoney(item.normalizedPrice, item.normalizedCurrency || currency);
  }
  return item?.priceText || "";
}

export function HuntTab({
  language = "en",
  currency = "eur",
  defaultSize = "",
  onTryOnItem,
  onSaveItem,
  savedUrls = [],
}) {
  const currencySymbol = CURRENCY_SYMBOLS[currency] || "€";
  const [queryInput, setQueryInput] = useState("");
  const [sizeInput, setSizeInput] = useState(() => defaultSize || "");
  const [sizeTouched, setSizeTouched] = useState(false);
  const [searchPrefs, setSearchPrefs] = useState(() => readSearchPrefs());
  const prefsDirtyRef = useRef(false);
  const resultsTopRef = useRef(null);
  const [addStoreOpen, setAddStoreOpen] = useState(false);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [customStoreInput, setCustomStoreInput] = useState("");
  const [customStoreError, setCustomStoreError] = useState("");
  const [maxPriceInput, setMaxPriceInput] = useState("");
  const [hunting, setHunting] = useState(false);
  const [huntStatus, setHuntStatus] = useState("");
  const [huntError, setHuntError] = useState("");
  const [results, setResults] = useState([]);
  const [currentPage, setCurrentPage] = useState(1);
  const [storeStats, setStoreStats] = useState([]);
  const [watches, setWatches] = useState([]);
  const [runningWatchId, setRunningWatchId] = useState(null);
  const [localSavedUrls, setLocalSavedUrls] = useState(() => new Set());

  const pinnedStores = searchPrefs.pinnedStores;
  const selectedStores = searchPrefs.selectedStoreIds;
  const resultsPerPage = searchPrefs.resultsPerPage;
  const isAllStoresMode = selectedStores.length === 0;
  const allStoresList = useMemo(() => resolveSearchStores([], pinnedStores), [pinnedStores]);

  const updateSearchPrefs = useCallback((updater) => {
    prefsDirtyRef.current = true;
    setSearchPrefs((current) => {
      const next = typeof updater === "function" ? updater(current) : { ...current, ...updater };
      return writeSearchPrefs(next);
    });
  }, []);

  // Hydrate persisted search preferences (pinned custom websites, active stores, results per page)
  // from chrome.storage.local so they persist reliably across panel reopens and restarts.
  useEffect(() => {
    let alive = true;
    void loadSearchPrefsAsync().then((loaded) => {
      if (alive && !prefsDirtyRef.current) {
        setSearchPrefs(loaded);
      }
    });
    return () => {
      alive = false;
    };
  }, []);

  const savedUrlSet = useMemo(() => {
    const next = new Set(savedUrls || []);
    for (const u of localSavedUrls) next.add(u);
    return next;
  }, [savedUrls, localSavedUrls]);

  // auto-prefill size from profile/fit unless user manually edited it
  useEffect(() => {
    if (!sizeTouched && defaultSize && !sizeInput) {
      setSizeInput(defaultSize);
    }
  }, [defaultSize, sizeInput, sizeTouched]);

  const voice = useVoiceInput({
    onTranscript: (text) => setQueryInput(text),
    onFinal: (text) => setQueryInput(text),
  });

  const loadWatches = useCallback(async () => {
    if (typeof chrome !== "undefined" && chrome.runtime?.sendMessage) {
      const reply = await chrome.runtime.sendMessage({ action: "get_watches" }).catch(() => null);
      if (reply?.ok && Array.isArray(reply.watches)) {
        setWatches(reply.watches);
        return;
      }
    }
    const local = await readWatches();
    setWatches(local);
  }, []);

  useEffect(() => {
    void loadWatches();
    if (typeof chrome === "undefined" || !chrome.runtime?.onMessage) return undefined;
    const onMessage = (message) => {
      if (message?.action === "hunt_progress") {
        setHuntStatus(message.message || "");
        if (message.phase === "partial") {
          if (Array.isArray(message.items) && message.items.length > 0) {
            setResults(message.items);
          }
          if (Array.isArray(message.storeStats)) {
            setStoreStats(message.storeStats);
          }
        }
        if (message.phase === "cancelled") {
          setHunting(false);
        }
      } else if (message?.action === "watches_updated" && Array.isArray(message.watches)) {
        setWatches(message.watches);
      }
    };
    chrome.runtime.onMessage.addListener(onMessage);
    return () => chrome.runtime.onMessage.removeListener(onMessage);
  }, [loadWatches]);

  const toggleStore = (storeId) => {
    updateSearchPrefs((current) => {
      const exists = current.selectedStoreIds.includes(storeId);
      const selectedStoreIds = exists
        ? current.selectedStoreIds.filter((id) => id !== storeId)
        : [...current.selectedStoreIds, storeId];
      return { ...current, selectedStoreIds };
    });
  };

  const addStoreEntry = (entry) => {
    if (!entry) return;
    setCustomStoreError("");
    updateSearchPrefs((current) => {
      const pinnedStoresNext = current.pinnedStores.some((s) => s.id === entry.id)
        ? current.pinnedStores
        : [...current.pinnedStores, entry];
      const selectedStoreIds = current.selectedStoreIds.includes(entry.id)
        ? current.selectedStoreIds
        : [...current.selectedStoreIds, entry.id];
      return {
        ...current,
        pinnedStores: pinnedStoresNext,
        selectedStoreIds,
      };
    });
  };

  const removePinnedStore = (storeId) => {
    updateSearchPrefs((current) => ({
      ...current,
      pinnedStores: current.pinnedStores.filter((s) => s.id !== storeId),
      selectedStoreIds: current.selectedStoreIds.filter((id) => id !== storeId),
    }));
  };

  const handleChangePerPage = (nextPerPage) => {
    const clean = sanitizeResultsPerPage(nextPerPage);
    updateSearchPrefs((current) => ({ ...current, resultsPerPage: clean }));
    setCurrentPage(1);
  };

  const handleAddCustomStore = () => {
    const normalized = normalizeCustomStore(customStoreInput);
    if (!normalized) {
      setCustomStoreError(t(language, "search.invalidStore"));
      return null;
    }
    addStoreEntry(normalized);
    setCustomStoreInput("");
    setCustomStoreError("");
    return normalized;
  };

  const executeHunt = async ({ query, stores, maxPrice, size, limit }) => {
    const cleanQuery = String(query || "").trim();
    if (!cleanQuery) {
      setHuntError(t(language, "search.emptyQuery"));
      return;
    }
    if (typeof chrome === "undefined" || !chrome.runtime?.sendMessage) {
      setHuntError(t(language, "search.needsExtension"));
      return;
    }

    setHunting(true);
    setHuntError("");
    setHuntStatus(t(language, "search.searching"));
    setResults([]);
    setCurrentPage(1);
    setStoreStats([]);

    try {
      const reply = await chrome.runtime.sendMessage({
        action: "hunt_stores",
        query: cleanQuery,
        stores,
        maxPrice,
        size,
        currency,
        limit,
      });

      if (reply?.cancelled) {
        setHuntStatus(t(language, "search.stopped"));
        return;
      }
      if (!reply?.ok) {
        setHuntError(reply?.error || t(language, "search.failed"));
        return;
      }

      const items = reply.items || [];
      setResults(items);
      setCurrentPage(1);
      setStoreStats(reply.storeStats || []);
      if (!items.length) {
        setHuntStatus(t(language, "search.noResults"));
      } else {
        setHuntStatus(t(language, "search.resultsCount", { count: items.length }));
      }
    } catch (err) {
      setHuntError(err?.message || t(language, "search.failed"));
    } finally {
      setHunting(false);
    }
  };

  const resolveFormCriteria = () => {
    let effectivePinned = pinnedStores;
    let effectiveSelected = selectedStores;

    // If the user typed a website in the add-store input and hit Search directly,
    // commit & persist it right away so it stays on the search bar for future searches.
    if (customStoreInput.trim()) {
      const autoAdded = normalizeCustomStore(customStoreInput);
      if (autoAdded) {
        addStoreEntry(autoAdded);
        setCustomStoreInput("");
        setCustomStoreError("");
        effectivePinned = effectivePinned.some((s) => s.id === autoAdded.id)
          ? effectivePinned
          : [...effectivePinned, autoAdded];
        effectiveSelected = effectiveSelected.includes(autoAdded.id)
          ? effectiveSelected
          : [...effectiveSelected, autoAdded.id];
      }
    }

    const parsed = parseSearchQuery(queryInput);
    const explicitMax = Number.parseFloat(maxPriceInput);
    const maxPrice = Number.isFinite(explicitMax) && explicitMax > 0 ? explicitMax : parsed.maxPrice;
    const effectiveSize = String(sizeInput || parsed.size || "").trim();
    const resolvedStores = resolveSearchStores(effectiveSelected, effectivePinned);
    return {
      query: parsed.query || queryInput.trim(),
      stores: resolvedStores.map((s) => (s.searchUrlTemplate ? s : s.id)),
      maxPrice,
      size: effectiveSize,
      limit: Math.min(120, Math.max(48, resultsPerPage * 2)),
    };
  };

  const handleHuntSubmit = async (event) => {
    event.preventDefault();
    await executeHunt(resolveFormCriteria());
  };

  const handleStopHunt = async () => {
    if (typeof chrome === "undefined" || !chrome.runtime?.sendMessage) return;
    await chrome.runtime.sendMessage({ action: "stop_hunt" }).catch(() => {});
    setHunting(false);
    setHuntStatus(t(language, "search.stopped"));
  };

  const handleCreateWatch = async () => {
    const { query, stores, maxPrice, size } = resolveFormCriteria();
    if (!query) {
      setHuntError(t(language, "search.emptyQuery"));
      return;
    }
    setHuntError("");
    const payload = {
      query,
      size,
      maxPrice,
      currency,
      stores,
      intervalMinutes: 120,
    };

    if (typeof chrome !== "undefined" && chrome.runtime?.sendMessage) {
      const reply = await chrome.runtime.sendMessage({ action: "save_watch", watch: payload }).catch(() => null);
      if (reply?.ok && Array.isArray(reply.watches)) {
        setWatches(reply.watches);
        setHuntStatus(`${t(language, "scan.watching")}: ${query}`);
        return;
      }
    }

    const created = createWatch(payload);
    if (!created) return;
    const next = await writeWatches([created, ...watches.filter((w) => w.query !== created.query || w.size !== created.size)]);
    setWatches(next);
    setHuntStatus(`${t(language, "scan.watching")}: ${query}`);
  };

  const handleRunWatch = async (watchId) => {
    if (runningWatchId || typeof chrome === "undefined" || !chrome.runtime?.sendMessage) return;
    setRunningWatchId(watchId);
    setHuntError("");
    try {
      const reply = await chrome.runtime.sendMessage({ action: "run_watch_now", watchId }).catch(() => null);
      if (reply?.watches) setWatches(reply.watches);
      if (reply?.error && !reply?.ok) setHuntError(reply.error);
    } finally {
      setRunningWatchId(null);
    }
  };

  const handleToggleWatch = async (watchId) => {
    if (typeof chrome !== "undefined" && chrome.runtime?.sendMessage) {
      const reply = await chrome.runtime.sendMessage({ action: "toggle_watch", watchId }).catch(() => null);
      if (reply?.watches) {
        setWatches(reply.watches);
        return;
      }
    }
    const next = await writeWatches(watches.map((w) => (w.id === watchId ? { ...w, active: !w.active } : w)));
    setWatches(next);
  };

  const handleCycleInterval = async (watch) => {
    const intervalMinutes = nextInterval(watch.intervalMinutes);
    if (typeof chrome !== "undefined" && chrome.runtime?.sendMessage) {
      const reply = await chrome.runtime.sendMessage({
        action: "update_watch_interval",
        watchId: watch.id,
        intervalMinutes,
      }).catch(() => null);
      if (reply?.watches) {
        setWatches(reply.watches);
        return;
      }
    }
    const next = await writeWatches(watches.map((w) => (w.id === watch.id ? { ...w, intervalMinutes } : w)));
    setWatches(next);
  };

  const handleDeleteWatch = async (watchId) => {
    if (typeof chrome !== "undefined" && chrome.runtime?.sendMessage) {
      const reply = await chrome.runtime.sendMessage({ action: "delete_watch", watchId }).catch(() => null);
      if (reply?.watches) {
        setWatches(reply.watches);
        return;
      }
    }
    const next = await writeWatches(watches.filter((w) => w.id !== watchId));
    setWatches(next);
  };

  const handleMarkDropsRead = async () => {
    if (typeof chrome !== "undefined" && chrome.runtime?.sendMessage) {
      const reply = await chrome.runtime.sendMessage({ action: "mark_watch_read" }).catch(() => null);
      if (reply?.watches) {
        setWatches(reply.watches);
        return;
      }
    }
    const next = await writeWatches(watches.map((w) => ({ ...w, unreadCount: 0 })));
    setWatches(next);
  };

  const handleSaveListing = async (item) => {
    if (!onSaveItem || !item?.url || savedUrlSet.has(item.url)) return;
    setHuntError("");
    try {
      await onSaveItem({
        title: item.title,
        url: item.url,
        garmentImageUrl: item.imageUrl,
        tryOnImageUrl: "",
        recommendedSize: item.sizeLabel || sizeInput || "",
        store: item.store || "search",
        isSuggestion: false,
      });
      setLocalSavedUrls((current) => new Set([...current, item.url]));
    } catch (err) {
      setHuntError(err?.message || t(language, "search.onlyFashion"));
    }
  };

  const pagination = useMemo(
    () => paginateHuntResults(results, currentPage, resultsPerPage),
    [results, currentPage, resultsPerPage],
  );

  const goToPage = (nextPage) => {
    const bounded = Math.max(1, Math.min(pagination.totalPages, nextPage));
    setCurrentPage(bounded);
    resultsTopRef.current?.scrollIntoView?.({ behavior: "smooth", block: "start" });
  };

  const allDrops = useMemo(() => {
    const merged = [];
    for (const watch of watches) {
      for (const drop of watch.drops || []) {
        merged.push(drop);
      }
    }
    return merged.sort((a, b) => (b.foundAt || 0) - (a.foundAt || 0)).slice(0, 12);
  }, [watches]);

  const unreadDrops = getTotalUnreadDrops(watches);
  const activeFilterSummary = [
    sizeInput.trim(),
    maxPriceInput.trim() ? `≤${maxPriceInput.trim()}${currencySymbol}` : "",
  ].filter(Boolean).join(" · ");

  return (
    <section aria-label="multi-store search" className="space-y-4">
      <form className="space-y-3" onSubmit={handleHuntSubmit}>
        <div className="flex items-stretch border border-border bg-surface/75 focus-within:border-foreground transition-colors">
          <input
            type="text"
            value={queryInput}
            onChange={(event) => setQueryInput(event.target.value)}
            placeholder={`${t(language, "search.placeholder")}${currencySymbol}`}
            disabled={hunting}
            className="flex-1 min-w-0 h-10 bg-transparent px-3 text-[13.5px] text-foreground placeholder:text-muted focus:outline-none"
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
              title={t(language, "search.voiceHint")}
              className={`inline-flex items-center justify-center h-10 w-9 shrink-0 border-l border-border/70 transition-colors cursor-pointer ${
                voice.listening
                  ? "bg-destructive/15 text-destructive"
                  : "bg-transparent text-muted hover:text-foreground"
              }`}
            >
              <Microphone size={16} weight={voice.listening ? "fill" : "regular"} aria-hidden="true" />
            </button>
          )}
          {hunting ? (
            <button
              type="button"
              onClick={handleStopHunt}
              aria-label={t(language, "search.stop")}
              title={t(language, "search.stop")}
              className="archive-cta shrink-0 inline-flex items-center justify-center gap-1.5 h-10 px-3 bg-destructive/15 text-destructive border-l border-destructive text-[12px] font-medium cursor-pointer"
            >
              <Stop size={14} weight="fill" aria-hidden="true" />
              <span>{t(language, "search.stop")}</span>
            </button>
          ) : (
            <button
              type="submit"
              disabled={!queryInput.trim()}
              aria-label={t(language, "search.search")}
              title={t(language, "search.search")}
              className="archive-cta shrink-0 inline-flex items-center justify-center gap-1.5 h-10 px-3.5 bg-primary text-primary-foreground text-[12.5px] font-medium hover:opacity-88 disabled:opacity-35 cursor-pointer"
            >
              <MagnifyingGlass size={14} aria-hidden="true" />
              <span>{t(language, "search.search")}</span>
            </button>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2" role="group" aria-label="stores to search">
          {pinnedStores.map((store) => {
            const active = selectedStores.includes(store.id);
            return (
              <span key={store.id} data-store-chip={store.id} className="inline-flex items-stretch">
                <button
                  type="button"
                  disabled={hunting}
                  aria-pressed={active}
                  onClick={() => toggleStore(store.id)}
                  className={`inline-flex items-center justify-center gap-1.5 h-8 border px-2.5 font-mono text-[11.5px] leading-none transition-colors cursor-pointer ${
                    active
                      ? "bg-foreground/[0.075] text-foreground border-foreground font-semibold"
                      : "archive-btn bg-surface/60 text-muted border-border/80 hover:text-foreground"
                  }`}
                >
                  {active && <span className="h-1.5 w-1.5 bg-foreground shrink-0" aria-hidden="true" />}
                  <span>{store.label}</span>
                </button>
                <button
                  type="button"
                  disabled={hunting}
                  onClick={() => removePinnedStore(store.id)}
                  aria-label={`remove ${store.label}`}
                  title={`remove ${store.label}`}
                  className={`h-8 border border-l-0 px-1.5 inline-flex items-center justify-center transition-colors cursor-pointer ${
                    active
                      ? "bg-foreground/[0.045] text-muted border-foreground hover:text-destructive"
                      : "bg-surface/60 text-muted border-border/80 hover:text-destructive"
                  }`}
                >
                  <X size={10} aria-hidden="true" />
                </button>
              </span>
            );
          })}
          {isAllStoresMode && (
            <span
              data-all-stores-badge="true"
              className="inline-flex items-center justify-center gap-1.5 h-8 border border-foreground bg-foreground/[0.075] text-foreground px-2.5 font-mono text-[11px] font-semibold leading-none"
            >
              <span className="h-1.5 w-1.5 bg-stamp shrink-0" aria-hidden="true" />
              {t(language, "search.allStores")} ({allStoresList.length})
            </span>
          )}
          <button
            type="button"
            disabled={hunting}
            aria-expanded={addStoreOpen}
            aria-label={t(language, "search.addStore")}
            title={t(language, "search.addStore")}
            onClick={() => {
              setAddStoreOpen((open) => !open);
              setCustomStoreError("");
            }}
            className={`inline-flex items-center justify-center h-8 w-8 border font-mono text-[12px] transition-colors cursor-pointer ${
              addStoreOpen
                ? "bg-foreground/[0.08] text-foreground border-foreground"
                : "archive-btn bg-surface/60 text-muted border-border/80 hover:text-foreground"
            }`}
          >
            <Plus size={14} aria-hidden="true" />
          </button>
        </div>

        {addStoreOpen && (
          <div className="pt-3 border-t border-border/60 space-y-3">
            <div className="flex flex-wrap items-center gap-2">
              {PRESET_STORES.map((preset) => {
                const isPinned = pinnedStores.some((s) => s.id === preset.id);
                return (
                  <button
                    key={preset.id}
                    type="button"
                    data-preset-store={preset.id}
                    onClick={() => (isPinned ? removePinnedStore(preset.id) : addStoreEntry(preset))}
                    className={`inline-flex items-center justify-center h-8 border px-3 font-mono text-[12px] leading-none transition-colors cursor-pointer ${
                      isPinned
                        ? "border-foreground text-foreground"
                        : "archive-btn border-border/80 text-muted hover:text-foreground"
                    }`}
                  >
                    {isPinned ? `− ${preset.label}` : `+ ${preset.label}`}
                  </button>
                );
              })}
            </div>
            <div className="flex items-end gap-2.5">
              <input
                type="text"
                data-custom-store-input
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
                data-add-store-submit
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

        <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              data-search-filters-toggle
              aria-expanded={filtersOpen}
              onClick={() => setFiltersOpen((open) => !open)}
              className={`inline-flex items-center gap-1.5 h-7 border px-2 font-mono text-[11px] leading-none transition-colors cursor-pointer ${
                filtersOpen || activeFilterSummary
                  ? "bg-foreground/[0.06] border-foreground text-foreground"
                  : "archive-btn bg-surface/60 border-border/80 text-muted hover:text-foreground"
              }`}
            >
              <SlidersHorizontal size={12} aria-hidden="true" />
              <span className="max-w-[120px] truncate">{activeFilterSummary || t(language, "search.filters")}</span>
              {filtersOpen ? (
                <CaretUp size={10} aria-hidden="true" />
              ) : (
                <CaretDown size={10} aria-hidden="true" />
              )}
            </button>
            <button
              type="button"
              disabled={hunting || !queryInput.trim()}
              onClick={() => void handleCreateWatch()}
              title={t(language, "search.watch")}
              className="archive-btn inline-flex items-center gap-1 h-7 border border-border/80 bg-surface/60 px-2 font-mono text-[11px] leading-none text-muted hover:text-foreground disabled:opacity-35 cursor-pointer"
            >
              <Bell size={12} aria-hidden="true" />
              <span>{t(language, "search.watch")}</span>
            </button>
          </div>

          <div
            className="archive-rail"
            data-per-page-control
            role="group"
            aria-label={t(language, "search.perPage")}
            title={t(language, "search.perPage")}
          >
            {RESULTS_PER_PAGE_OPTIONS.map((option) => {
              const active = resultsPerPage === option;
              return (
                <button
                  key={option}
                  type="button"
                  data-per-page={option}
                  aria-pressed={active}
                  disabled={hunting}
                  onClick={() => handleChangePerPage(option)}
                  title={`${option} ${t(language, "search.perPage")}`}
                  className="archive-rail-btn h-7 min-w-7 px-1.5 font-mono text-[10.5px] leading-none disabled:opacity-45"
                >
                  {option}
                </button>
              );
            })}
          </div>
        </div>

        {filtersOpen && (
          <div
            data-search-filters-panel
            className="grid grid-cols-2 gap-3 border border-border/75 bg-surface/60 px-3 py-2.5"
          >
            <input
              type="text"
              value={sizeInput}
              onChange={(event) => {
                setSizeTouched(true);
                setSizeInput(event.target.value);
              }}
              placeholder={t(language, "search.size")}
              disabled={hunting}
              aria-label={t(language, "search.size")}
              className="font-mono min-w-0 h-8 bg-transparent border-b border-border px-0.5 text-[12.5px] text-foreground placeholder:text-muted focus:outline-none focus:border-foreground"
            />
            <input
              type="number"
              min="1"
              step="5"
              value={maxPriceInput}
              onChange={(event) => setMaxPriceInput(event.target.value)}
              placeholder={`${t(language, "search.max")} ${currencySymbol}`}
              disabled={hunting}
              aria-label="maximum price"
              className="font-mono min-w-0 h-8 bg-transparent border-b border-border px-0.5 text-[12.5px] text-foreground placeholder:text-muted focus:outline-none focus:border-foreground"
            />
          </div>
        )}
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
          {storeStats.map((stat) => {
            const safeStatUrl = safeExternalHttpUrl(stat.url);
            if (stat.status === "needs_action" && safeStatUrl) {
              const label = stat.gate === "captcha"
                ? t(language, "search.needsCaptcha")
                : t(language, "search.needsAction");
              return (
                <a
                  key={stat.store}
                  href={safeStatUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 font-mono bg-destructive/10 border border-destructive/40 px-2 py-0.5 text-[10px] text-destructive hover:border-destructive"
                >
                  <WarningCircle size={11} aria-hidden="true" />
                  <span>{stat.store}: {label}</span>
                  <ArrowSquareOut size={10} aria-hidden="true" />
                </a>
              );
            }
            return (
              <span
                key={stat.store}
                className="font-mono bg-surface-subtle border border-border px-2 py-0.5 text-[10px] text-muted"
              >
                {stat.store}: {stat.count}
              </span>
            );
          })}
        </div>
      )}

      {huntError && (
        <p className="font-mono text-xs text-destructive" role="alert">
          {huntError}
        </p>
      )}

      {results.length > 0 && (
        <div ref={resultsTopRef} className="space-y-3 pt-2 border-t border-border">
          <div className="flex items-center justify-between gap-2 font-mono text-[10.5px] text-muted">
            <span>
              {pagination.start}–{pagination.end} / {pagination.totalItems}
            </span>
            {pagination.totalPages > 1 && (
              <span>
                {t(language, "search.page")} {pagination.page} / {pagination.totalPages}
              </span>
            )}
          </div>

          <div className="grid grid-cols-2 gap-3" data-search-results-grid>
            {pagination.items.map((item) => {
            const isSaved = savedUrlSet.has(item.url);
            const priceLabel = displayListingPrice(item, currency);
            return (
              <article
                key={item.url}
                className="group flex flex-col bg-surface border border-border/85 hover:border-foreground/55 transition-colors overflow-hidden"
              >
                <div className="relative aspect-[3/4] w-full bg-surface overflow-hidden border-b border-border/60">
                  <img
                    src={item.imageUrl}
                    alt={item.title}
                    className="w-full h-full object-cover transition-transform duration-300 ease-out group-hover:scale-[1.03]"
                  />
                  <span className="font-mono absolute top-1.5 left-1.5 bg-surface/92 border border-border/80 px-1.5 py-0.5 text-[9.5px] text-foreground">
                    {item.store}
                  </span>
                  {item.isLowest && (
                    <span className="font-mono absolute top-1.5 right-1.5 bg-stamp text-stamp-foreground px-1.5 py-0.5 text-[9px] font-bold">
                      {t(language, "search.lowest")}
                    </span>
                  )}
                  {priceLabel && (
                    <span className="font-mono absolute bottom-1.5 right-1.5 bg-primary text-primary-foreground px-1.5 py-0.5 text-[10px] font-bold">
                      {priceLabel}
                    </span>
                  )}
                </div>

                <div className="p-2 flex-1 flex flex-col justify-between gap-1.5">
                  <div className="space-y-0.5">
                    <h3 className="m-0 font-sans text-[11px] font-medium leading-snug text-foreground line-clamp-2">
                      {item.title}
                    </h3>
                    {(item.sizeLabel || item.condition) && (
                      <p className="m-0 font-mono text-[9.5px] text-muted truncate">
                        {[item.sizeLabel, item.condition].filter(Boolean).join(" · ")}
                      </p>
                    )}
                  </div>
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
                        className="flex-1 min-w-0 inline-flex items-center justify-center gap-1 bg-primary text-primary-foreground border border-primary px-1.5 py-1 font-mono text-[10px] font-semibold hover:opacity-88 cursor-pointer"
                      >
                        <Stack size={10} className="shrink-0" aria-hidden="true" />
                        <span className="truncate">{t(language, "search.tryOn")}</span>
                      </button>
                    )}
                    {onSaveItem && (
                      <button
                        type="button"
                        disabled={isSaved}
                        onClick={() => void handleSaveListing(item)}
                        aria-label={isSaved ? t(language, "search.saved") : t(language, "search.save")}
                        title={isSaved ? t(language, "search.saved") : t(language, "search.save")}
                        className="inline-flex items-center justify-center bg-surface border border-border px-1.5 py-1 font-mono text-[10px] text-foreground hover:border-foreground disabled:opacity-45 cursor-pointer"
                      >
                        {isSaved ? <Check size={11} aria-hidden="true" /> : <BookmarkSimple size={11} aria-hidden="true" />}
                      </button>
                    )}
                    {safeExternalHttpUrl(item.url) && (
                      <a
                        href={safeExternalHttpUrl(item.url)}
                        target="_blank"
                        rel="noopener noreferrer"
                        title={t(language, "search.openStore")}
                        className="inline-flex items-center justify-center bg-surface border border-border px-1.5 py-1 font-mono text-[10px] text-foreground hover:border-foreground"
                      >
                        <ArrowSquareOut size={11} aria-hidden="true" />
                      </a>
                    )}
                  </div>
                </div>
              </article>
            );
          })}
          </div>

          {pagination.totalPages > 1 && (
            <nav
              aria-label="search results pagination"
              data-search-pagination
              className="flex items-center justify-between gap-2 pt-2 border-t border-border/60"
            >
              <button
                type="button"
                disabled={pagination.page <= 1}
                onClick={() => goToPage(pagination.page - 1)}
                className="archive-btn inline-flex items-center gap-1 h-8 border border-border px-2.5 font-mono text-[11px] text-foreground disabled:opacity-35 cursor-pointer disabled:cursor-default"
              >
                <ArrowLeft size={12} aria-hidden="true" />
                <span>{t(language, "search.prev")}</span>
              </button>
              <span className="font-mono text-[11px] text-muted">
                {pagination.page} / {pagination.totalPages}
              </span>
              <button
                type="button"
                disabled={pagination.page >= pagination.totalPages}
                onClick={() => goToPage(pagination.page + 1)}
                className="archive-btn inline-flex items-center gap-1 h-8 border border-border px-2.5 font-mono text-[11px] text-foreground disabled:opacity-35 cursor-pointer disabled:cursor-default"
              >
                <span>{t(language, "search.next")}</span>
                <ArrowRight size={12} aria-hidden="true" />
              </button>
            </nav>
          )}
        </div>
      )}

      {watches.length > 0 && (
        <div className="space-y-2.5 pt-4 border-t border-border/70">
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 font-mono text-[11px] text-muted">
              <Bell size={12} aria-hidden="true" />
              {t(language, "search.watches")} ({watches.length})
            </span>
            {unreadDrops > 0 && (
              <span className="font-mono bg-primary text-primary-foreground px-1.5 py-0.5 text-[10px] font-bold">
                +{unreadDrops}
              </span>
            )}
          </div>

          <div className="space-y-2">
            {watches.map((watch) => {
              const isRunning = runningWatchId === watch.id;
              return (
                <div
                  key={watch.id}
                  className={`border px-2.5 py-2 space-y-1.5 ${
                    watch.active ? "border-border bg-surface/60" : "border-border/50 opacity-60"
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="m-0 text-[12px] font-medium text-foreground truncate">{watch.query}</p>
                      <p className="m-0 font-mono text-[10px] text-muted truncate">
                        {[
                          watch.size,
                          watch.maxPrice ? `≤${formatMoney(watch.maxPrice, watch.currency)}` : "",
                          watch.lowestPrice != null ? `min ${formatMoney(watch.lowestPrice, watch.currency)}` : "",
                        ].filter(Boolean).join(" · ") || t(language, "search.storesCount", { count: watch.stores.length })}
                      </p>
                    </div>
                    {watch.unreadCount > 0 && (
                      <span className="shrink-0 font-mono bg-primary text-primary-foreground px-1.5 py-0.5 text-[9.5px] font-bold">
                        +{watch.unreadCount}
                      </span>
                    )}
                  </div>

                  <div className="flex items-center justify-between gap-1.5">
                    <button
                      type="button"
                      onClick={() => void handleCycleInterval(watch)}
                      className="font-mono text-[10px] text-muted border border-border/70 px-1.5 py-0.5 hover:text-foreground hover:border-foreground cursor-pointer"
                    >
                      {formatIntervalLabel(watch.intervalMinutes)}
                    </button>

                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        disabled={Boolean(runningWatchId)}
                        onClick={() => void handleRunWatch(watch.id)}
                        className="archive-btn font-mono text-[10px] border border-border px-2 py-0.5 text-foreground disabled:opacity-40 cursor-pointer"
                      >
                        {isRunning ? t(language, "search.running") : t(language, "search.runNow")}
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleToggleWatch(watch.id)}
                        aria-label={watch.active ? t(language, "search.pauseWatch") : t(language, "search.resumeWatch")}
                        className="archive-btn inline-flex items-center justify-center border border-border p-1 text-muted hover:text-foreground cursor-pointer"
                      >
                        {watch.active ? <Pause size={11} aria-hidden="true" /> : <Play size={11} aria-hidden="true" />}
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleDeleteWatch(watch.id)}
                        aria-label={t(language, "search.deleteWatch")}
                        className="archive-btn inline-flex items-center justify-center border border-border p-1 text-muted hover:text-destructive cursor-pointer"
                      >
                        <Trash size={11} aria-hidden="true" />
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {allDrops.length > 0 && (
        <div className="space-y-2.5 pt-4 border-t border-border/70">
          <div className="flex items-center justify-between gap-2">
            <span className="font-mono text-[11px] text-muted">
              {t(language, "search.drops")} ({allDrops.length})
            </span>
            {unreadDrops > 0 && (
              <button
                type="button"
                onClick={() => void handleMarkDropsRead()}
                className="font-mono text-[10.5px] text-muted hover:text-foreground cursor-pointer"
              >
                {t(language, "search.markRead")}
              </button>
            )}
          </div>

          <div className="space-y-2">
            {allDrops.map((drop) => {
              const isSaved = savedUrlSet.has(drop.url);
              const priceLabel = displayListingPrice(drop, currency);
              return (
                <article
                  key={drop.id || drop.url}
                  className="flex items-center gap-2.5 border border-border bg-surface-subtle p-1.5"
                >
                  {drop.imageUrl && (
                    <img
                      src={drop.imageUrl}
                      alt={drop.title}
                      className="w-12 h-14 object-cover shrink-0 bg-background border border-border/60"
                    />
                  )}
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex items-center gap-1.5">
                      <span className="font-mono text-[9.5px] bg-primary text-primary-foreground px-1 py-0.2">
                        {drop.kind === "price_drop" && drop.priceDrop
                          ? `−${formatMoney(drop.priceDrop, drop.normalizedCurrency || currency)}`
                          : t(language, "search.newDrop")}
                      </span>
                      <span className="font-mono text-[9.5px] text-muted truncate">
                        {drop.store}{priceLabel ? ` · ${priceLabel}` : ""}
                      </span>
                    </div>
                    <p className="m-0 text-[11px] font-medium text-foreground truncate">{drop.title}</p>
                    <div className="flex items-center gap-1">
                      {onTryOnItem && drop.imageUrl && (
                        <button
                          type="button"
                          onClick={() => onTryOnItem({
                            imageUrl: drop.imageUrl,
                            title: drop.title,
                            description: drop.title,
                            source: drop.store,
                            url: drop.url,
                          })}
                          className="font-mono text-[9.5px] bg-primary text-primary-foreground px-1.5 py-0.5 cursor-pointer"
                        >
                          {t(language, "search.tryOn")}
                        </button>
                      )}
                      {onSaveItem && (
                        <button
                          type="button"
                          disabled={isSaved}
                          onClick={() => void handleSaveListing(drop)}
                          className="font-mono text-[9.5px] border border-border px-1.5 py-0.5 text-foreground disabled:opacity-45 cursor-pointer"
                        >
                          {isSaved ? t(language, "search.saved") : t(language, "search.save")}
                        </button>
                      )}
                      {safeExternalHttpUrl(drop.url) && (
                        <a
                          href={safeExternalHttpUrl(drop.url)}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="font-mono text-[9.5px] border border-border px-1.5 py-0.5 text-foreground inline-flex items-center"
                          title={t(language, "search.openStore")}
                        >
                          <ArrowSquareOut size={10} aria-hidden="true" />
                        </a>
                      )}
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        </div>
      )}
    </section>
  );
}
