import { SpinnerGap } from "@phosphor-icons/react";
import { useAnonymousAuth } from "../hooks/useSupabaseData.js";
import { isSupabaseConfigured } from "../lib/supabase.js";

export function AuthGate({ children }) {
  const { session, userId, loading, error, retry } = useAnonymousAuth();

  if (!isSupabaseConfigured) {
    return (
      <div className="sidepanel-shell">
        <header className="sidepanel-header">
          <div className="sidepanel-brand">
            <h1 className="sidepanel-title">klozt</h1>
          </div>
        </header>
        <main className="sidepanel-content">
          <section className="panel-card" aria-label="supabase configuration required">
            <h2 className="panel-card__title">supabase setup required</h2>
            <p className="panel-card__subtitle">
              add <code>VITE_SUPABASE_URL</code> and <code>VITE_SUPABASE_ANON_KEY</code> to your <code>.env</code> file, rebuild, and reload the extension.
            </p>
          </section>
        </main>
      </div>
    );
  }

  if (loading) {
    return (
      <div className="sidepanel-shell">
        <header className="sidepanel-header">
          <div className="sidepanel-brand">
            <h1 className="sidepanel-title">klozt</h1>
          </div>
        </header>
        <main className="sidepanel-content">
          <section className="panel-card">
            <p className="scanner-panel__loading">
              <SpinnerGap size={14} className="scanner-spinner" aria-hidden="true" /> initializing cloud session...
            </p>
          </section>
        </main>
      </div>
    );
  }

  if (error || !session || !userId) {
    return (
      <div className="sidepanel-shell">
        <header className="sidepanel-header">
          <div className="sidepanel-brand">
            <h1 className="sidepanel-title">klozt</h1>
          </div>
        </header>
        <main className="sidepanel-content">
          <section className="panel-card" aria-label="session connection error">
            <h2 className="panel-card__title">could not connect session</h2>
            <p className="page-scanner__error" role="alert">
              {error || "anonymous sign-in failed."}
            </p>
            <button type="button" className="scan-page-button" onClick={retry}>
              retry connection
            </button>
          </section>
        </main>
      </div>
    );
  }

  return children({ session, userId });
}
