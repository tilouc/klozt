// Google OAuth integration for Chrome MV3 side panel + Supabase Auth.
// Dormant by default until VITE_ENABLE_GOOGLE_AUTH=true is explicitly set in .env.

import { clearLocalUserCaches, supabase } from "./supabase.js";
import { safePublicHttpsUrl } from "./url-safety.js";

export function isGoogleAuthEnabled(env) {
  const source = env ?? (typeof import.meta !== "undefined" ? import.meta.env : undefined);
  return String(source?.VITE_ENABLE_GOOGLE_AUTH || "").trim().toLowerCase() === "true";
}

export const GOOGLE_AUTH_ENABLED = isGoogleAuthEnabled();

export function getExtensionRedirectUrl() {
  if (typeof chrome !== "undefined" && chrome.identity?.getRedirectURL) {
    return chrome.identity.getRedirectURL("supabase-auth");
  }
  if (typeof window !== "undefined" && window.location?.origin) {
    return `${window.location.origin}/supabase-auth`;
  }
  return "";
}

/**
 * extracts PKCE `code`, implicit session tokens, or OAuth errors from a Chrome
 * `launchWebAuthFlow` redirect URL. When `expectedRedirectUrl` is passed,
 * enforces exact origin + pathname match to prevent callback spoofing.
 */
export function parseOAuthCallbackUrl(rawUrl, expectedRedirectUrl = "") {
  if (!rawUrl || typeof rawUrl !== "string") {
    return { ok: false, error: "empty oauth callback url." };
  }
  let parsed;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return { ok: false, error: "invalid oauth callback url." };
  }

  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    return { ok: false, error: "unsupported oauth callback protocol." };
  }

  if (expectedRedirectUrl) {
    let expected;
    try {
      expected = new URL(expectedRedirectUrl);
    } catch {
      return { ok: false, error: "invalid expected oauth redirect url." };
    }
    if (parsed.origin !== expected.origin || parsed.pathname !== expected.pathname) {
      return { ok: false, error: "oauth callback url mismatch." };
    }
  }

  const hashParams = new URLSearchParams(parsed.hash.replace(/^#/, ""));
  const queryParams = parsed.searchParams;

  const errorCode = queryParams.get("error") || hashParams.get("error");
  if (errorCode) {
    const desc = queryParams.get("error_description") || hashParams.get("error_description") || errorCode;
    return { ok: false, error: String(desc).replace(/\+/g, " ").trim().toLowerCase() };
  }

  const code = queryParams.get("code") || hashParams.get("code") || "";
  if (code) {
    return { ok: true, mode: "pkce", code };
  }

  const accessToken = hashParams.get("access_token") || queryParams.get("access_token") || "";
  const refreshToken = hashParams.get("refresh_token") || queryParams.get("refresh_token") || "";
  if (accessToken && refreshToken) {
    return { ok: true, mode: "tokens", accessToken, refreshToken };
  }

  return { ok: false, error: "oauth callback did not include a code or session tokens." };
}

function launchChromeWebAuthFlow(authUrl) {
  return new Promise((resolve, reject) => {
    if (typeof chrome === "undefined" || !chrome.identity?.launchWebAuthFlow) {
      reject(new Error("chrome identity api is unavailable."));
      return;
    }
    chrome.identity.launchWebAuthFlow({ url: authUrl, interactive: true }, (redirectedTo) => {
      if (chrome.runtime?.lastError || !redirectedTo) {
        reject(new Error(chrome.runtime?.lastError?.message || "google sign-in cancelled."));
        return;
      }
      resolve(redirectedTo);
    });
  });
}

export function getGoogleAccountInfo(session) {
  const user = session?.user || null;
  if (!user) {
    return { signedIn: false, isAnonymous: false, email: "", name: "", avatarUrl: "" };
  }
  const isAnonymous = Boolean(user.is_anonymous);
  const meta = user.user_metadata || {};
  return {
    signedIn: !isAnonymous && Boolean(user.email),
    isAnonymous,
    email: String(user.email || "").toLowerCase(),
    name: String(meta.full_name || meta.name || "").trim(),
    avatarUrl: String(meta.avatar_url || meta.picture || "").trim(),
  };
}

/**
 * signs in with Google (or upgrades an existing anonymous session via linkIdentity so
 * the user keeps their saved wardrobe and profile). stays fail-closed while disabled.
 */
export async function signInWithGoogle({ linkAnonymous = true } = {}) {
  if (!GOOGLE_AUTH_ENABLED) {
    throw new Error("google auth is currently disabled.");
  }
  if (!supabase) {
    throw new Error("supabase is not configured.");
  }

  const redirectTo = getExtensionRedirectUrl();
  if (!redirectTo) {
    throw new Error("oauth redirect url is unavailable.");
  }

  const { data: sessionData } = await supabase.auth.getSession().catch(() => ({ data: null }));
  const currentUser = sessionData?.session?.user || null;
  let authUrl = "";

  if (linkAnonymous && currentUser?.is_anonymous && typeof supabase.auth.linkIdentity === "function") {
    const linked = await supabase.auth.linkIdentity({
      provider: "google",
      options: { redirectTo, skipBrowserRedirect: true, queryParams: { prompt: "select_account" } },
    });
    if (!linked.error && linked.data?.url) {
      authUrl = linked.data.url;
    }
  }

  if (!authUrl) {
    const { data, error } = await supabase.auth.signInWithOAuth({
      provider: "google",
      options: {
        redirectTo,
        skipBrowserRedirect: true,
        queryParams: { access_type: "offline", prompt: "select_account" },
      },
    });
    if (error || !data?.url) {
      throw new Error(error?.message || "could not start google sign-in.");
    }
    authUrl = data.url;
  }

  const safeAuthUrl = safePublicHttpsUrl(authUrl);
  if (!safeAuthUrl) {
    throw new Error("oauth provider returned an unsafe authorization url.");
  }

  const callbackUrl = await launchChromeWebAuthFlow(safeAuthUrl);
  const parsed = parseOAuthCallbackUrl(callbackUrl, redirectTo);
  if (!parsed.ok) {
    throw new Error(parsed.error);
  }

  if (parsed.mode === "pkce") {
    const { data, error } = await supabase.auth.exchangeCodeForSession(parsed.code);
    if (error || !data?.session) {
      throw new Error(error?.message || "could not exchange google auth code.");
    }
    return data.session;
  }

  const { data, error } = await supabase.auth.setSession({
    access_token: parsed.accessToken,
    refresh_token: parsed.refreshToken,
  });
  if (error || !data?.session) {
    throw new Error(error?.message || "could not store google session.");
  }
  return data.session;
}

export async function signOutAccount() {
  if (!supabase) return;
  const { data: sessionData } = await supabase.auth.getSession().catch(() => ({ data: null }));
  const previousUserId = sessionData?.session?.user?.id || null;
  const { error } = await supabase.auth.signOut();
  if (error) throw new Error(error.message);
  if (previousUserId) {
    clearLocalUserCaches(previousUserId);
  }
}
