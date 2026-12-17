import { useEffect, useState } from "react";
import { ArrowCounterClockwise, ArrowSquareOut, Trash } from "@phosphor-icons/react";
import { clearCache } from "../lib/cache.js";
import {
  getGoogleAccountInfo,
  GOOGLE_AUTH_ENABLED,
  signInWithGoogle,
  signOutAccount,
} from "../lib/google-auth.js";
import {
  DEFAULT_COMMANDS,
  formatShortcutFromEvent,
  LANGUAGES,
  t,
} from "../lib/settings.js";
import { isSupabaseConfigured } from "../lib/supabase.js";
import { getProxyHealthState } from "../services/anthropic.js";
import { ProfileTab } from "./ProfileTab.jsx";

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

const SETTINGS_SECTIONS = [
  { id: "profile", labelKey: "settings.tabProfile" },
  { id: "preferences", labelKey: "settings.tabPreferences" },
];

export function SettingsTab({ settings, onUpdateSettings, userId, session = null, profileState = null, onProfileSync }) {
  const lang = settings.language;
  const [section, setSection] = useState("profile");
  const [recordingId, setRecordingId] = useState(null);
  const [commandHint, setCommandHint] = useState("");
  const [cacheStatus, setCacheStatus] = useState("");
  const [clearingCache, setClearingCache] = useState(false);
  const [authBusy, setAuthBusy] = useState(false);
  const [authError, setAuthError] = useState("");

  const account = getGoogleAccountInfo(session);

  const handleGoogleConnect = async () => {
    setAuthBusy(true);
    setAuthError("");
    try {
      await signInWithGoogle({ linkAnonymous: true });
    } catch (err) {
      setAuthError(err?.message || t(lang, "settings.googleError"));
    } finally {
      setAuthBusy(false);
    }
  };

  const handleSignOut = async () => {
    setAuthBusy(true);
    setAuthError("");
    try {
      await signOutAccount();
    } catch (err) {
      setAuthError(err?.message || t(lang, "settings.signOutError"));
    } finally {
      setAuthBusy(false);
    }
  };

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
    <section aria-label={t(lang, "nav.settings")} className="flex flex-col gap-5">
      <div
        data-settings-nav
        role="tablist"
        aria-label={t(lang, "nav.settings")}
        className="archive-rail-grid grid-cols-2"
      >
        {SETTINGS_SECTIONS.map((entry) => {
          const active = section === entry.id;
          return (
            <button
              key={entry.id}
              type="button"
              role="tab"
              aria-selected={active}
              aria-pressed={active}
              data-settings-tab={entry.id}
              onClick={() => {
                setRecordingId(null);
                setCommandHint("");
                setSection(entry.id);
              }}
              className="archive-rail-btn h-9 px-2 text-[12px] truncate"
            >
              {t(lang, entry.labelKey)}
            </button>
          );
        })}
      </div>

      {section === "profile" ? (
        <ProfileTab
          language={lang}
          sizeSystem={settings.sizeSystem}
          userId={userId}
          profileState={profileState}
          onProfileSync={onProfileSync}
        />
      ) : (
        <div className="flex flex-col gap-5">
          <div className="flex flex-col gap-2">
            <span className="font-mono text-[11.5px] text-muted">{t(lang, "settings.language")}</span>
            <div className="archive-rail-matrix grid-cols-3" role="group" aria-label={t(lang, "settings.language")}>
              {LANGUAGES.map((option) => {
                const active = settings.language === option.id;
                return (
                  <button
                    key={option.id}
                    type="button"
                    data-language={option.id}
                    aria-pressed={active}
                    onClick={() => onUpdateSettings({ language: option.id })}
                    className="archive-rail-btn h-8 px-2 text-[12px] truncate"
                  >
                    {option.label}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="grid grid-cols-2 gap-4 pt-4 border-t border-border/60">
            <div className="flex flex-col gap-2">
              <span className="font-mono text-[11.5px] text-muted">{t(lang, "settings.currency")}</span>
              <div className="archive-rail-grid grid-cols-3" role="group" aria-label={t(lang, "settings.currency")}>
                {CURRENCIES.map((option) => {
                  const active = settings.currency === option.id;
                  return (
                    <button
                      key={option.id}
                      type="button"
                      aria-pressed={active}
                      onClick={() => onUpdateSettings({ currency: option.id })}
                      className="archive-rail-btn h-8 font-mono text-[12px]"
                    >
                      {option.label.split(" ")[0]}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="flex flex-col gap-2">
              <span className="font-mono text-[11.5px] text-muted">{t(lang, "settings.sizeSystem")}</span>
              <div className="archive-rail-grid grid-cols-3" role="group" aria-label={t(lang, "settings.sizeSystem")}>
                {SIZE_SYSTEMS.map((option) => {
                  const active = settings.sizeSystem === option.id;
                  return (
                    <button
                      key={option.id}
                      type="button"
                      aria-pressed={active}
                      onClick={() => onUpdateSettings({ sizeSystem: option.id })}
                      className="archive-rail-btn h-8 font-mono text-[12px]"
                    >
                      {option.label}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          <div className="flex flex-col gap-2.5 pt-4 border-t border-dashed border-border/80">
            <span className="font-mono text-[11.5px] text-muted">{t(lang, "settings.behavior")}</span>
            <label className="flex items-center justify-between gap-3 text-[13px] text-foreground cursor-pointer select-none">
              <span>{t(lang, "scan.autoScan")}</span>
              <input
                type="checkbox"
                checked={settings.autoScan}
                onChange={(event) => onUpdateSettings({ autoScan: event.target.checked })}
                className="archive-check"
              />
            </label>
            <label className="flex items-center justify-between gap-3 text-[13px] text-foreground cursor-pointer select-none">
              <span>{t(lang, "settings.pageTrigger")}</span>
              <input
                type="checkbox"
                checked={Boolean(settings.pageTrigger)}
                onChange={(event) => onUpdateSettings({ pageTrigger: event.target.checked })}
                className="archive-check"
              />
            </label>
          </div>

          <div className="flex flex-col gap-2.5 pt-4 border-t border-dashed border-border/80">
            <div className="flex items-center justify-between gap-2">
              <span className="font-mono text-[11.5px] text-muted">{t(lang, "settings.commands")}</span>
              <div className="flex items-center gap-3">
                {commandsModified && (
                  <button
                    type="button"
                    onClick={() => {
                      setRecordingId(null);
                      setCommandHint("");
                      onUpdateSettings({ commands: { ...DEFAULT_COMMANDS } });
                    }}
                    className="inline-flex items-center gap-1 font-mono text-[11px] text-muted hover:text-foreground cursor-pointer"
                  >
                    <ArrowCounterClockwise size={11} aria-hidden="true" />
                    {t(lang, "settings.resetCommands")}
                  </button>
                )}
                <button
                  type="button"
                  onClick={handleOpenChromeShortcuts}
                  className="inline-flex items-center gap-1 font-mono text-[11px] text-muted hover:text-foreground underline underline-offset-4 decoration-border hover:decoration-foreground transition-colors cursor-pointer"
                >
                  <ArrowSquareOut size={11} aria-hidden="true" />
                  {t(lang, "settings.chromeShortcuts")}
                </button>
              </div>
            </div>

            <div className="flex flex-col gap-2">
              {COMMAND_ROWS.map((row) => {
                const isRecording = recordingId === row.id;
                const binding = settings.commands[row.id] || "off";
                const displayValue = binding === "off" ? t(lang, "settings.off") : binding;
                return (
                  <div key={row.id} className="flex items-center justify-between gap-3">
                    <span className="text-[13px] text-foreground">{t(lang, row.labelKey)}</span>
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
                      className={`inline-flex items-center justify-center min-w-[104px] h-8 px-2.5 border font-mono text-[11.5px] transition-colors cursor-pointer ${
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
              <p className="m-0 font-mono text-[11px] leading-relaxed text-muted">
                {commandHint}
              </p>
            )}
          </div>

          {GOOGLE_AUTH_ENABLED && (
            <div className="flex flex-col gap-2 pt-4 border-t border-border/60">
              <span className="font-mono text-[11.5px] text-muted">{t(lang, "settings.account")}</span>
              {account.signedIn ? (
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono text-[12px] text-foreground truncate">{account.email}</span>
                  <button
                    type="button"
                    disabled={authBusy}
                    onClick={() => void handleSignOut()}
                    className="archive-btn shrink-0 h-8 border border-border px-2.5 font-mono text-[11px] text-muted hover:text-foreground disabled:opacity-45 cursor-pointer"
                  >
                    {t(lang, "settings.signOut")}
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  disabled={authBusy}
                  onClick={() => void handleGoogleConnect()}
                  className="archive-btn w-full inline-flex items-center justify-center gap-2 h-9 border border-border px-3 text-[12.5px] font-medium text-foreground disabled:opacity-45 cursor-pointer"
                >
                  {t(lang, "settings.continueGoogle")}
                </button>
              )}
              {authError && (
                <p className="m-0 font-mono text-[11px] text-destructive" role="alert">
                  {authError}
                </p>
              )}
            </div>
          )}

          <div className="flex flex-col gap-1.5 pt-4 border-t border-border/60">
            {(() => {
              const health = getProxyHealthState();
              const hasVtonError = health.vton === "error";
              const isLocalSizing = health.sizing === "local_fallback";
              const statusLabel = !isSupabaseConfigured
                ? t(lang, "settings.statusOffline")
                : hasVtonError
                  ? t(lang, "settings.statusVtonError")
                  : isLocalSizing
                    ? t(lang, "settings.statusSizingLocal")
                    : t(lang, "settings.statusCloud");
              const dotClass = !isSupabaseConfigured || hasVtonError
                ? "bg-destructive"
                : isLocalSizing
                  ? "bg-muted"
                  : "bg-success";
              return (
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 font-mono text-[11px] text-muted">
                    <span className={`h-1.5 w-1.5 rounded-full ${dotClass}`} aria-hidden="true" />
                    <span>{statusLabel}</span>
                  </span>
                  <button
                    type="button"
                    disabled={clearingCache}
                    onClick={() => void handleClearCache()}
                    className="archive-btn inline-flex items-center gap-1.5 h-8 border border-border px-2.5 font-mono text-[11px] text-foreground disabled:opacity-45 cursor-pointer"
                  >
                    <Trash size={12} aria-hidden="true" />
                    <span>{t(lang, "settings.clearCache")}</span>
                  </button>
                </div>
              );
            })()}
            {cacheStatus && (
              <p className="m-0 font-mono text-[11px] text-muted" role="status">
                {cacheStatus}
              </p>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
