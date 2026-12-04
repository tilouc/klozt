import { supabase } from "./supabase.js";

const PROXY_FUNCTION = "klozt-proxy";

/**
 * unwraps Supabase's opaque FunctionsHttpError ("Edge Function returned a non-2xx status code")
 * so callers always see the real HTTP status and error message returned by klozt-proxy.
 */
async function unwrapInvokeError(error, fallback) {
  const response = error?.context;
  if (response && typeof response.text === "function") {
    const status = typeof response.status === "number" ? response.status : null;
    try {
      const raw = await response.clone().text();
      if (raw) {
        try {
          const parsed = JSON.parse(raw);
          const msg = parsed?.error || parsed?.message || parsed?.msg;
          if (typeof msg === "string" && msg.trim()) {
            return status ? `${msg.trim().toLowerCase()} (http ${status})` : msg.trim().toLowerCase();
          }
        } catch {
          return status
            ? `${raw.trim().slice(0, 180).toLowerCase()} (http ${status})`
            : raw.trim().slice(0, 180).toLowerCase();
        }
      }
    } catch {
      // fall through to error.message
    }
    if (status) return `${(error?.message || fallback).toLowerCase()} (http ${status})`;
  }
  return (error?.message || fallback).toLowerCase();
}

export async function invokeKloztProxy(action, payload) {
  if (!supabase) {
    throw new Error("supabase is not configured. add VITE_SUPABASE_URL and VITE_SUPABASE_PUBLISHABLE_KEY to .env.");
  }

  const { data, error } = await supabase.functions.invoke(PROXY_FUNCTION, {
    body: { action, payload },
  });

  if (error) {
    throw new Error(await unwrapInvokeError(error, `${action} proxy request failed.`));
  }
  if (data?.error) {
    throw new Error(String(data.error).toLowerCase());
  }
  return data;
}
