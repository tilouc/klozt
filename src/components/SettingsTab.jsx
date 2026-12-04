import { useEffect, useState } from "react";
import { ArrowCounterClockwise, ArrowSquareOut, Trash } from "@phosphor-icons/react";
import { clearCache } from "../lib/cache.js";
import {
  DEFAULT_COMMANDS,
  formatShortcutFromEvent,
  t,
} from "../lib/settings.js";
import { ProfileTab } from "./ProfileTab.jsx";

const LANGUAGES = [
  { id: "en", label: "english" },
  { id: "fr", label: "français" },
];

const CURRENCIES = [
  { id: "eur", label: "€ eur" },
  { id: "usd", label: "$ usd" },
  { id: "gbp", label: "£ gbp" },
];

const SIZE_SYSTEMS = [
  { id: "eu", label: "eu" },
  { id: "us", label: "us" },
  { id: "uk", label: "uk" },
];

const COMMAND_ROWS = [
  { id: "scanPage", labelKey: "settings.cmdScanPage", requireModifier: true },
  { id: "pickGarment", labelKey: "settings.cmdPickGarment", requireModifier: true },
];

export function SettingsTab({ settings, onUpdateSettings, userId, onProfileSync }) {
  const lang = settings.language;
  const [recordingId, setRecordingId] = useState(null);
  const [commandHint, setCommandHint] = useState("");
  const [cacheStatus, setCacheStatus] = useState("");
  const [clearingCache, setClearingCache] = useState(false);

  useEffect(() => {
    if (!recordingId) return undefined;
    const row = COMMAND_ROWS.find((item) => item.id === recordingId);
    const requireModifier = row?.requireModifier ?? true;

    const onKeyDown = (event) => {
      event.preventDefault();
      event.stopPropagation();
      const parsed = formatShortcutFromEvent(event, { requireModifier });
      if (parsed.action === "cancel") {
        setRecordingId(null);
        setCommandHint("");
        return;
      }
      if (parsed.action === "ignore") {
        if (parsed.reason === "modifier_required") {
          setCommandHint(t(lang, "settings.modifierHint"));
        }
        return;
      }
      if (parsed.action === "clear" || parsed.action === "set") {
        onUpdateSettings({
          commands: {
            ...settings.commands,
            [recordingId]: parsed.value,
          },
        });
        setRecordingId(null);
        setCommandHint("");
      }
    };

    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [lang, onUpdateSettings, recordingId, settings.commands]);

  const commandsModified = COMMAND_ROWS.some(
    (row) => settings.commands[row.id] !== DEFAULT_COMMANDS[row.id],
  );

  const handleOpenChromeShortcuts = () => {
    if (typeof chrome !== "undefined" && chrome.tabs?.create) {
      chrome.tabs.create({ url: "chrome://extensions/shortcuts" }).catch(() => {});
    }
  };

  const handleClearCache = async () => {
    setClearingCache(true);
    setCacheStatus("");
    try {
      const removed = await clearCache();
      setCacheStatus(removed > 0 ? t(lang, "settings.cacheCleared") : t(lang, "settings.cacheEmpty"));
    } finally {
      setClearingCache(false);
    }
  };

  return (
    <section aria-label={t(lang, "nav.settings")} className="flex flex-col gap-6">
      <ProfileTab
        language={lang}
        sizeSystem={settings.sizeSystem}
        userId={userId}
        onProfileSync={onProfileSync}
      />

      <div className="flex flex-col gap-2.5 pt-5 border-t border-border/70">
        <span className="font-mono text-[12px] text-muted">{t(lang, "settings.language")}</span>
        <div className="grid grid-cols-2 gap-2.5" role="group" aria-label={t(lang, "settings.language")}>
          {LANGUAGES.map((option) => {
            const active = settings.language === option.id;
            return (
              <button
                key={option.id}
                type="button"
                aria-pressed={active}
                onClick={() => onUpdateSettings({ language: option.id })}
                className={`h-10 border px-3 text-[13.5px] font-medium transition-colors cursor-pointer ${
                  active
                    ? "bg-primary text-primary-foreground border-primary"
                    : "archive-btn bg-transparent text-foreground border-border"
                }`}
              >
                {option.label}
              </button>
            );
          })}
        </div>
      </div>

      <div className="grid grid-cols-2 gap-4 pt-4 border-t border-border/60">
        <div className="flex flex-col gap-2.5">
          <span className="font-mono text-[12px] text-muted">{t(lang, "settings.currency")}</span>
          <div className="grid grid-cols-3 gap-1.5" role="group" aria-label={t(lang, "settings.currency")}>
            {CURRENCIES.map((option) => {
              const active = settings.currency === option.id;
              return (
                <button
                  key={option.id}
                  type="button"
                  aria-pressed={active}
                  onClick={() => onUpdateSettings({ currency: option.id })}
                  className={`h-9 border font-mono text-[12px] transition-colors cursor-pointer ${
                    active
                      ? "bg-primary text-primary-foreground border-primary"
                      : "archive-btn bg-transparent text-muted border-border/80 hover:text-foreground"
                  }`}
                >
                  {option.label.split(" ")[0]}
                </button>
              );
            })}
          </div>
        </div>

        <div className="flex flex-col gap-2.5">
          <span className="font-mono text-[12px] text-muted">{t(lang, "settings.sizeSystem")}</span>
          <div className="grid grid-cols-3 gap-1.5" role="group" aria-label={t(lang, "settings.sizeSystem")}>
            {SIZE_SYSTEMS.map((option) => {
              const active = settings.sizeSystem === option.id;
              return (
                <button
                  key={option.id}
                  type="button"
                  aria-pressed={active}
                  onClick={() => onUpdateSettings({ sizeSystem: option.id })}
                  className={`h-9 border font-mono text-[12px] transition-colors cursor-pointer ${
                    active
                      ? "bg-primary text-primary-foreground border-primary"
                      : "archive-btn bg-transparent text-muted border-border/80 hover:text-foreground"
                  }`}
                >
                  {option.label}
                </button>
              );
            })}
          </div>
        </div>
      </div>

      <div className="flex flex-col gap-2.5 pt-4 border-t border-border/60">
        <span className="font-mono text-[12px] text-muted">{t(lang, "settings.behavior")}</span>
        <label className="flex items-center justify-between gap-3 text-[13.5px] text-foreground cursor-pointer select-none">
          <span>{t(lang, "scan.autoScan")}</span>
          <input
            type="checkbox"
            checked={settings.autoScan}
            onChange={(event) => onUpdateSettings({ autoScan: event.target.checked })}
            className="h-4 w-4 accent-primary cursor-pointer"
          />
        </label>
      </div>

      <div className="flex flex-col gap-3 pt-4 border-t border-border/60">
        <div className="flex items-center justify-between gap-2">
          <span className="font-mono text-[12px] text-muted">{t(lang, "settings.commands")}</span>
          {commandsModified && (
            <button
              type="button"
              onClick={() => {
                setRecordingId(null);
                setCommandHint("");
                onUpdateSettings({ commands: { ...DEFAULT_COMMANDS } });
              }}
              className="inline-flex items-center gap-1 font-mono text-[11.5px] text-muted hover:text-foreground cursor-pointer"
            >
              <ArrowCounterClockwise size={12} aria-hidden="true" />
              {t(lang, "settings.resetCommands")}
            </button>
          )}
        </div>

        <div className="flex flex-col gap-2.5">
          {COMMAND_ROWS.map((row) => {
            const isRecording = recordingId === row.id;
            const binding = settings.commands[row.id] || "off";
            const displayValue = binding === "off" ? t(lang, "settings.off") : binding;
            return (
              <div key={row.id} className="flex items-center justify-between gap-3">
                <span className="text-[13.5px] text-foreground">{t(lang, row.labelKey)}</span>
                <button
                  type="button"
                  onClick={() => {
                    if (isRecording) {
                      setRecordingId(null);
                      setCommandHint("");
                    } else {
                      setRecordingId(row.id);
                      setCommandHint(
                        t(lang, row.requireModifier ? "settings.modifierHint" : "settings.singleKeyHint"),
                      );
                    }
                  }}
                  className={`inline-flex items-center justify-center min-w-[108px] h-9 px-3 border font-mono text-[12px] transition-colors cursor-pointer ${
                    isRecording
                      ? "bg-primary text-primary-foreground border-primary"
                      : binding === "off"
                        ? "archive-btn bg-transparent text-muted border-border/70"
                        : "archive-btn bg-transparent text-foreground border-border"
                  }`}
                >
                  {isRecording ? t(lang, "settings.pressKeys") : displayValue}
                </button>
              </div>
            );
          })}
        </div>

        {commandHint && (
          <p className="font-mono text-[11.5px] leading-relaxed text-muted">
            {commandHint}
          </p>
        )}

        <button
          type="button"
          onClick={handleOpenChromeShortcuts}
          className="self-start inline-flex items-center gap-1.5 pt-0.5 font-mono text-[12px] text-muted hover:text-foreground underline underline-offset-4 decoration-border hover:decoration-foreground transition-colors cursor-pointer"
        >
          <ArrowSquareOut size={13} aria-hidden="true" />
          {t(lang, "settings.chromeShortcuts")}
        </button>
      </div>

      <div className="flex flex-col gap-2 pt-4 border-t border-border/60">
        <button
          type="button"
          disabled={clearingCache}
          onClick={() => void handleClearCache()}
          className="archive-btn w-full inline-flex items-center justify-center gap-2 h-11 border border-border px-4 text-[13.5px] font-medium text-foreground disabled:opacity-45 cursor-pointer"
        >
          <Trash size={16} aria-hidden="true" />
          {t(lang, "settings.clearCache")}
        </button>
        {cacheStatus && (
          <p className="font-mono text-[12px] text-muted" role="status">
            {cacheStatus}
          </p>
        )}
      </div>
    </section>
  );
}
