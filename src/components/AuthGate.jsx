import { useState } from "react";
import { useAnonymousAuth } from "../hooks/useSupabaseData.js";
import { GOOGLE_AUTH_ENABLED, signInWithGoogle } from "../lib/google-auth.js";
import { loadSettings, t } from "../lib/settings.js";
import { isSupabaseConfigured } from "../lib/supabase.js";

export function AuthGate({ children }) {
  const lang = loadSettings().language;
  const { session, userId, loading, error, retry } = useAnonymousAuth();
  const [googleBusy, setGoogleBusy] = useState(false);
  const [googleError, setGoogleError] = useState("");

  const handleGoogleSignIn = async () => {
    setGoogleBusy(true);
    setGoogleError("");
    try {
      await signInWithGoogle({ linkAnonymous: false });
    } catch (err) {
      setGoogleError(err?.message || t(lang, "settings.googleError"));
    } finally {
      setGoogleBusy(false);
    }
  };

  if (!isSupabaseConfigured) {
    return (
      <div className="min-h-screen bg-transparent text-foreground flex flex-col">
        <main className="flex-1 p-4">
          <section
            aria-label="supabase configuration required"
            className="space-y-3"
          >
            <div className="flex items-center justify-between border-b border-border pb-2">
              <h2 className="text-xs font-bold tracking-tight text-foreground">
                {t(lang, "auth.setupTitle")}
              </h2>
              <span className="font-mono text-[10px] text-muted">err::env</span>
            </div>
            <p className="text-xs leading-relaxed text-foreground">
              add{" "}
              <code className="font-mono px-1.5 py-0.5 rounded-none bg-surface-subtle border border-border text-foreground">
                VITE_SUPABASE_URL
              </code>{" "}
              and{" "}
              <code className="font-mono px-1.5 py-0.5 rounded-none bg-surface-subtle border border-border text-foreground">
                VITE_SUPABASE_PUBLISHABLE_KEY
              </code>{" "}
              to your{" "}
              <code className="font-mono px-1.5 py-0.5 rounded-none bg-surface-subtle border border-border text-foreground">
                .env
              </code>{" "}
              file, rebuild, and reload the extension.
            </p>
          </section>
        </main>
      </div>
    );
  }

  if (loading) {
    return (
      <div className="min-h-screen bg-transparent text-foreground flex flex-col" aria-busy="true" aria-live="polite">
        <main className="flex-1 p-4">
          <div className="space-y-3">
            <div className="h-3 w-28 bg-surface-subtle animate-pulse" />
            <div className="h-8 w-full bg-surface-subtle animate-pulse" />
            <div className="grid grid-cols-3 gap-1.5">
              <div className="h-8 bg-surface-subtle animate-pulse" />
              <div className="h-8 bg-surface-subtle animate-pulse" />
              <div className="h-8 bg-surface-subtle animate-pulse" />
            </div>
            <p className="sr-only">{t(lang, "auth.connecting")}</p>
          </div>
        </main>
      </div>
    );
  }

  if (error || !session || !userId) {
    return (
      <div className="min-h-screen bg-transparent text-foreground flex flex-col">
        <main className="flex-1 p-4">
          <section
            aria-label="session connection error"
            className="space-y-4"
          >
            <div className="space-y-1.5">
              <h2 className="text-xs font-bold tracking-tight text-foreground">{t(lang, "auth.connectErrorTitle")}</h2>
              <p className="font-mono text-xs leading-relaxed text-destructive" role="alert">
                {googleError || error || t(lang, "auth.sessionError")}
              </p>
            </div>
            <div className="flex flex-col gap-2">
              {GOOGLE_AUTH_ENABLED && (
                <button
                  type="button"
                  disabled={googleBusy}
                  onClick={() => void handleGoogleSignIn()}
                  className="inline-flex items-center justify-center rounded-none bg-primary text-primary-foreground border border-primary px-4 py-2 text-xs font-semibold hover:opacity-88 disabled:opacity-45 cursor-pointer"
                >
                  {googleBusy ? t(lang, "auth.connecting") : t(lang, "settings.continueGoogle")}
                </button>
              )}
              <button
                type="button"
                onClick={retry}
                className="inline-flex items-center justify-center rounded-none bg-primary text-primary-foreground border border-primary px-4 py-2 text-xs font-semibold transition-colors duration-150 hover:bg-surface-elevated hover:text-foreground hover:border-border focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-foreground cursor-pointer"
              >
                {t(lang, "auth.retry")}
              </button>
            </div>
          </section>
        </main>
      </div>
    );
  }

  return children({ session, userId });
}
