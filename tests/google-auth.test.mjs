import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  getGoogleAccountInfo,
  GOOGLE_AUTH_ENABLED,
  isGoogleAuthEnabled,
  parseOAuthCallbackUrl,
  signInWithGoogle,
} from "../src/lib/google-auth.js";

test("Google Auth is implemented, fail-closed, and disabled by default", async () => {
  assert.equal(GOOGLE_AUTH_ENABLED, false);
  assert.equal(isGoogleAuthEnabled({}), false);
  assert.equal(isGoogleAuthEnabled({ VITE_ENABLE_GOOGLE_AUTH: "false" }), false);
  assert.equal(isGoogleAuthEnabled({ VITE_ENABLE_GOOGLE_AUTH: "true" }), true);
  await assert.rejects(() => signInWithGoogle(), /disabled/);
});

test("parseOAuthCallbackUrl parses PKCE codes, implicit tokens, and OAuth errors", () => {
  assert.deepEqual(
    parseOAuthCallbackUrl("https://ext.chromiumapp.org/supabase-auth?code=abc123"),
    { ok: true, mode: "pkce", code: "abc123" },
  );
  assert.deepEqual(
    parseOAuthCallbackUrl("https://ext.chromiumapp.org/supabase-auth#access_token=at&refresh_token=rt"),
    { ok: true, mode: "tokens", accessToken: "at", refreshToken: "rt" },
  );
  const err = parseOAuthCallbackUrl("https://ext.chromiumapp.org/supabase-auth?error=access_denied&error_description=User+cancelled");
  assert.equal(err.ok, false);
  assert.equal(err.error, "user cancelled");
  assert.equal(parseOAuthCallbackUrl("not-a-url").ok, false);
});

test("getGoogleAccountInfo distinguishes anonymous sessions from signed-in Google accounts", () => {
  assert.deepEqual(getGoogleAccountInfo(null), {
    signedIn: false,
    isAnonymous: false,
    email: "",
    name: "",
    avatarUrl: "",
  });
  const anon = getGoogleAccountInfo({ user: { is_anonymous: true, email: "" } });
  assert.equal(anon.signedIn, false);
  assert.equal(anon.isAnonymous, true);

  const google = getGoogleAccountInfo({
    user: {
      is_anonymous: false,
      email: "Tilou@Example.com",
      user_metadata: { full_name: "Tilou", picture: "https://img/p.png" },
    },
  });
  assert.equal(google.signedIn, true);
  assert.equal(google.email, "tilou@example.com");
  assert.equal(google.name, "Tilou");
});

test("manifest.json declares identity permission for Google OAuth web auth flow", () => {
  const manifest = JSON.parse(readFileSync(new URL("../manifest.json", import.meta.url), "utf8"));
  assert.equal(manifest.permissions.includes("identity"), true);
});
