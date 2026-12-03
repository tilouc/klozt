import { useAnonymousAuth } from "../hooks/useSupabaseData.js";
import { isSupabaseConfigured } from "../lib/supabase.js";

export function AuthGate({ children }) {
  const { session, userId, loading, error, retry } = useAnonymousAuth();

  if (!isSupabaseConfigured) {
    return (
      <div className="min-h-screen bg-background text-foreground flex flex-col">
        <main className="flex-1 p-4">
          <section
            aria-label="supabase configuration required"
            className="rounded-none bg-surface border border-border p-4 space-y-3"
          >
            <div className="flex items-center justify-between border-b border-border pb-2">
              <h2 className="text-xs font-bold tracking-tight text-foreground">
                supabase setup required
              </h2>
              <span className="font-mono text-[10px] text-muted">err::env</span>
            </div>
            <p className="text-xs leading-relaxed text-foreground">
              add{" "}
              <code className="font-mono px-1.5 py-0.5 rounded-none bg-surface-subtle border border-border text-foreground">
                vite_supabase_url
              </code>{" "}
              and{" "}
              <code className="font-mono px-1.5 py-0.5 rounded-none bg-surface-subtle border border-border text-foreground">
                vite_supabase_anon_key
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
      <div className="min-h-screen bg-background text-foreground flex flex-col" aria-busy="true" aria-live="polite">
        <main className="flex-1 p-4">
          <div className="rounded-none bg-surface border border-border p-4 space-y-3">
            <div className="h-3.5 w-32 bg-surface-subtle animate-pulse" />
            <div className="h-10 w-full bg-surface-subtle animate-pulse" />
            <div className="grid grid-cols-2 gap-2">
              <div className="h-9 bg-surface-subtle animate-pulse" />
              <div className="h-9 bg-surface-subtle animate-pulse" />
            </div>
            <p className="sr-only">initializing cloud session</p>
          </div>
        </main>
      </div>
    );
  }

  if (error || !session || !userId) {
    return (
      <div className="min-h-screen bg-background text-foreground flex flex-col">
        <main className="flex-1 p-4">
          <section
            aria-label="session connection error"
            className="rounded-none bg-surface border border-border p-4 space-y-4"
          >
            <div className="space-y-1.5">
              <h2 className="text-xs font-bold tracking-tight text-foreground">could not connect session</h2>
              <p className="font-mono text-xs leading-relaxed text-destructive" role="alert">
                {error || "anonymous sign-in failed."}
              </p>
            </div>
            <button
              type="button"
              onClick={retry}
              className="inline-flex items-center justify-center rounded-none bg-primary text-primary-foreground border border-primary px-4 py-2 text-xs font-semibold transition-colors duration-150 hover:bg-surface-elevated hover:text-foreground hover:border-border focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-foreground cursor-pointer"
            >
              retry connection
            </button>
          </section>
        </main>
      </div>
    );
  }

  return children({ session, userId });
}
