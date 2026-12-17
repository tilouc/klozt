import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  isPrivateOrBlockedHost,
  isSafeSizeGuidePath,
  safeExternalHttpUrl,
  safePublicHttpsUrl,
  safePublicImageFetchUrl,
  safeRasterImageDataUrl,
  safeStoredImageUrl,
} from "../src/lib/url-safety.js";
import {
  buildStoreSearchUrl,
  filterAndRankHuntResults,
  isSafeCustomStoreTemplate,
  normalizeCustomStore,
} from "../src/lib/hunter.js";
import { createWatch } from "../src/lib/watches.js";
import {
  GOOGLE_AUTH_ENABLED,
  parseOAuthCallbackUrl,
} from "../src/lib/google-auth.js";
import {
  assertTrustedProxyUrl,
  handleProxyFetchImage,
} from "../src/background/tryon-runner.js";
import { prepareUploadedPhoto, shareOrCopyImage } from "../src/lib/image-prep.js";
import { handleRequest as handleShopperRequest } from "../workers/personal-shopper.mjs";

const TINY_PNG_DATA_URL =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+X2dIAAAAASUVORK5CYII=";

test("url-safety blocks loopback, RFC1918, IMDS, CGNAT, IPv6 private, obfuscated IPs, and credentials", () => {
  const blockedHosts = [
    "localhost",
    "LOCALHOST.",
    "sub.localhost",
    "127.0.0.1",
    "127.255.255.254",
    "0.0.0.0",
    "10.0.0.1",
    "172.16.0.1",
    "172.31.255.255",
    "192.168.1.1",
    "169.254.169.254",
    "100.64.0.1",
    "100.127.255.254",
    "224.0.0.1",
    "::1",
    "::",
    "[::1]",
    "::ffff:127.0.0.1",
    "::ffff:7f00:1",
    "fe80::1",
    "fc00::1",
    "fd12:3456:789a::1",
    "metadata.google.internal",
    "metadata.goog",
    "router.local",
    "service.internal",
    "intranet",
    "2130706433",
    "0x7f000001",
    "0177.0.0.1",
  ];
  for (const host of blockedHosts) {
    assert.equal(isPrivateOrBlockedHost(host), true, `expected blocked host: ${host}`);
  }

  for (const okHost of ["stockx.com", "www.goat.com", "cdn.shopify.com", "1.1.1.1", "8.8.8.8"]) {
    assert.equal(isPrivateOrBlockedHost(okHost), false, `expected public host: ${okHost}`);
  }

  assert.equal(safePublicHttpsUrl("https://cdn.example.com/item.jpg"), "https://cdn.example.com/item.jpg");
  assert.equal(safePublicHttpsUrl("http://cdn.example.com/item.jpg"), "");
  assert.equal(safePublicHttpsUrl("https://user:pass@cdn.example.com/item.jpg"), "");
  assert.equal(safePublicHttpsUrl("https://169.254.169.254/latest/meta-data"), "");
  assert.equal(safePublicHttpsUrl("javascript:alert(1)"), "");

  assert.equal(safeExternalHttpUrl("https://vinted.fr/items/1"), "https://vinted.fr/items/1");
  assert.equal(safeExternalHttpUrl("javascript:alert(document.cookie)"), "");
  assert.equal(safeExternalHttpUrl("data:text/html,<script>alert(1)</script>"), "");
  assert.equal(safeExternalHttpUrl("chrome://extensions"), "");
  assert.equal(safeExternalHttpUrl("file:///etc/passwd"), "");
  assert.equal(safeExternalHttpUrl("https://user:secret@vinted.fr/items/1"), "");

  assert.equal(safePublicImageFetchUrl("https://cdn.example.com/a.jpg"), "https://cdn.example.com/a.jpg");
  assert.equal(safePublicImageFetchUrl("http://127.0.0.1:8080/secret.png"), "");
  assert.equal(safePublicImageFetchUrl("http://169.254.169.254/latest/meta-data/"), "");
  assert.equal(safePublicImageFetchUrl("https://[::ffff:127.0.0.1]/img.png"), "");
});

test("url-safety rejects SVG data URLs while accepting valid raster data URLs", () => {
  assert.equal(safeRasterImageDataUrl(TINY_PNG_DATA_URL), TINY_PNG_DATA_URL);
  assert.equal(
    safeRasterImageDataUrl("data:image/svg+xml;base64,PHN2ZyBvbmxvYWQ9YWxlcnQoMSk+PC9zdmc+"),
    "",
  );
  assert.equal(
    safeStoredImageUrl("data:image/svg+xml;base64,PHN2Zz48L3N2Zz4="),
    "",
  );
  assert.equal(safeStoredImageUrl("javascript:alert(1)"), "");
  assert.equal(safeStoredImageUrl(TINY_PNG_DATA_URL), TINY_PNG_DATA_URL);
  assert.equal(safeStoredImageUrl("https://cdn.example.com/look.jpg"), "https://cdn.example.com/look.jpg");
});

test("isSafeSizeGuidePath blocks GET-CSRF state-changing endpoints while allowing size chart pages", () => {
  const blocked = [
    "/logout",
    "/account/sign-out",
    "/api/cart/add",
    "/add-to-cart",
    "/checkout",
    "/account/delete",
    "/orders/cancel",
    "/oauth/callback",
    "/%6cogout",
  ];
  for (const path of blocked) {
    assert.equal(isSafeSizeGuidePath(path), false, `expected blocked path: ${path}`);
  }

  for (const allowed of ["/size-guide", "/pages/size-chart", "/en/help/sizing-fit", "/products/nike-dunk/size-table"]) {
    assert.equal(isSafeSizeGuidePath(allowed), true, `expected allowed path: ${allowed}`);
  }
});

test("custom store normalization, watch sanitization, and result ranking reject SSRF and dangerous URLs", () => {
  assert.equal(normalizeCustomStore("http://localhost:3000/search?q={query}"), null);
  assert.equal(normalizeCustomStore("https://127.0.0.1/search?q={query}"), null);
  assert.equal(normalizeCustomStore("https://169.254.169.254/latest/meta-data?q={query}"), null);
  assert.equal(normalizeCustomStore("http://insecure-shop.com/search?q={query}"), null);
  assert.equal(normalizeCustomStore("https://user:pass@shop.com/search?q={query}"), null);
  assert.equal(normalizeCustomStore("file:///etc/passwd"), null);
  assert.equal(isSafeCustomStoreTemplate("https://192.168.1.1/s?q={query}"), false);
  assert.equal(isSafeCustomStoreTemplate("https://uniqlo.com/search?q={query}"), true);

  assert.equal(
    buildStoreSearchUrl({ id: "custom:evil", searchUrlTemplate: "http://127.0.0.1:9000/?q={query}" }, "jacket"),
    null,
  );

  const watch = createWatch({
    query: "hoodie",
    stores: [
      { id: "custom:lan", label: "lan", searchUrlTemplate: "http://192.168.0.10/?q={query}" },
      { id: "custom:imds", label: "imds", searchUrlTemplate: "https://169.254.169.254/?q={query}" },
    ],
  });
  // All malicious custom stores are stripped and replaced by safe defaults.
  assert.deepEqual(watch.stores, ["stockx", "goat"]);

  const ranked = filterAndRankHuntResults(
    [
      { title: "XSS Jacket", url: "javascript:alert(1)", imageUrl: "https://cdn.example.com/1.jpg", store: "evil" },
      { title: "SVG Img Jacket", url: "https://vinted.fr/items/9", imageUrl: "javascript:alert(1)", store: "vinted" },
      { title: "Clean Jacket", url: "https://vinted.fr/items/10", imageUrl: "https://vinted.fr/10.jpg", store: "vinted", priceText: "80€" },
    ],
    { query: "jacket" },
  );
  assert.equal(ranked.length, 1);
  assert.equal(ranked[0].url, "https://vinted.fr/items/10");
});

test("parseOAuthCallbackUrl enforces exact origin & pathname match when expectedRedirectUrl is supplied", () => {
  assert.equal(GOOGLE_AUTH_ENABLED, false);

  const expected = "https://abcdefghijklmnopabcdefghijklmnop.chromiumapp.org/supabase-auth";
  const ok = parseOAuthCallbackUrl(`${expected}?code=pkce_valid_123`, expected);
  assert.deepEqual(ok, { ok: true, mode: "pkce", code: "pkce_valid_123" });

  const wrongOrigin = parseOAuthCallbackUrl("https://attacker.example/supabase-auth?code=stolen", expected);
  assert.equal(wrongOrigin.ok, false);
  assert.match(wrongOrigin.error, /mismatch/);

  const wrongPath = parseOAuthCallbackUrl(
    "https://abcdefghijklmnopabcdefghijklmnop.chromiumapp.org/other?code=stolen",
    expected,
  );
  assert.equal(wrongPath.ok, false);
  assert.match(wrongPath.error, /mismatch/);

  const badScheme = parseOAuthCallbackUrl("javascript://ext.chromiumapp.org/supabase-auth?code=x", expected);
  assert.equal(badScheme.ok, false);
});

test("service worker tryon-runner blocks untrusted proxy URLs and SSRF/SVG image proxy requests", async () => {
  assert.throws(() => assertTrustedProxyUrl("https://evil.example/functions/v1/klozt-proxy"), /not trusted|mismatch/);
  assert.throws(() => assertTrustedProxyUrl("http://abc.supabase.co/functions/v1/klozt-proxy"), /https/);
  assert.throws(() => assertTrustedProxyUrl("https://abc.supabase.co/functions/v1/other-fn"), /path/);
  assert.throws(() => assertTrustedProxyUrl("https://127.0.0.1/functions/v1/klozt-proxy"), /private/);
  assert.equal(
    assertTrustedProxyUrl("https://demo.supabase.co/functions/v1/klozt-proxy"),
    "https://demo.supabase.co/functions/v1/klozt-proxy",
  );

  const ssrfLoopback = await handleProxyFetchImage("http://127.0.0.1:8080/admin");
  assert.equal(ssrfLoopback.ok, false);

  const ssrfImds = await handleProxyFetchImage("http://169.254.169.254/latest/meta-data/");
  assert.equal(ssrfImds.ok, false);

  const svgData = await handleProxyFetchImage("data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=");
  assert.equal(svgData.ok, false);

  const validData = await handleProxyFetchImage(TINY_PNG_DATA_URL);
  assert.equal(validData.ok, true);
  assert.equal(validData.mimeType, "image/png");
});

test("image-prep rejects SVG uploads, >20MB files, and unsafe share URLs", async () => {
  await assert.rejects(
    () => prepareUploadedPhoto({ name: "xss.svg", type: "image/svg+xml", size: 120 }),
    /svg/,
  );
  await assert.rejects(
    () => prepareUploadedPhoto({ name: "huge.jpg", type: "image/jpeg", size: 25 * 1024 * 1024 }),
    /20mb/,
  );
  await assert.rejects(() => shareOrCopyImage("javascript:alert(1)"), /unsafe|invalid/);
  await assert.rejects(() => shareOrCopyImage("http://127.0.0.1/secret.png"), /unsafe|invalid/);
});

test("personal-shopper webhook fails closed without SHOPPER_WEBHOOK_SECRET and rejects bad auth/method/user_id", async () => {
  const prevSecret = process.env.SHOPPER_WEBHOOK_SECRET;
  try {
    delete process.env.SHOPPER_WEBHOOK_SECRET;

    const getRes = await handleShopperRequest(new Request("https://worker.local/", { method: "GET" }));
    assert.equal(getRes.status, 405);

    const noSecretRes = await handleShopperRequest(
      new Request("https://worker.local/", { method: "POST", body: JSON.stringify({}) }),
    );
    assert.equal(noSecretRes.status, 503);

    process.env.SHOPPER_WEBHOOK_SECRET = "super-secret-shopper-token-123456";

    const wrongTokenRes = await handleShopperRequest(
      new Request("https://worker.local/", {
        method: "POST",
        headers: { Authorization: "Bearer wrong-token" },
        body: JSON.stringify({}),
      }),
    );
    assert.equal(wrongTokenRes.status, 401);

    const badUuidRes = await handleShopperRequest(
      new Request("https://worker.local/", {
        method: "POST",
        headers: { Authorization: "Bearer super-secret-shopper-token-123456" },
        body: JSON.stringify({ user_id: "not-a-uuid' OR 1=1--" }),
      }),
    );
    assert.equal(badUuidRes.status, 400);
  } finally {
    if (prevSecret === undefined) delete process.env.SHOPPER_WEBHOOK_SECRET;
    else process.env.SHOPPER_WEBHOOK_SECRET = prevSecret;
  }
});

test("manifest.json, background.js, klozt-proxy, and SQL hardening migration uphold security invariants", () => {
  const manifest = JSON.parse(readFileSync(new URL("../manifest.json", import.meta.url), "utf8"));
  const csp = manifest.content_security_policy?.extension_pages || "";
  assert.ok(csp.includes("script-src 'self'"), "manifest must define extension_pages CSP");
  assert.ok(csp.includes("object-src 'none'"));
  assert.ok(csp.includes("base-uri 'none'"));
  assert.equal(csp.includes("unsafe-inline"), false);
  assert.equal(csp.includes("unsafe-eval") && !csp.includes("wasm-unsafe-eval"), false);
  assert.deepEqual(manifest.host_permissions, ["http://*/*", "https://*/*"]);
  assert.deepEqual(manifest.content_scripts[0].matches, ["http://*/*", "https://*/*"]);

  const bgSource = readFileSync(new URL("../background.js", import.meta.url), "utf8");
  assert.ok(bgSource.includes("isExtensionPageSender"));
  assert.ok(bgSource.includes("isActiveTopFrameContentSender"));
  assert.ok(bgSource.includes("isOwnExtensionSender"));

  const proxySource = readFileSync(
    new URL("../supabase/functions/klozt-proxy/index.ts", import.meta.url),
    "utf8",
  );
  assert.equal(proxySource.includes('"Access-Control-Allow-Origin": "*"'), false);
  assert.equal(proxySource.includes("if (!supabaseUrl || !supabaseAnonKey) return;"), false);
  assert.ok(proxySource.includes("enforceRateLimit"));
  assert.ok(proxySource.includes("klozt_check_rate_limit"));
  assert.ok(proxySource.includes("<untrusted_product_data>"));
  assert.ok(proxySource.includes("MAX_REQUEST_BODY_BYTES"));
  assert.ok(proxySource.includes("assertSafeImageInput(payload.imageUrl"));

  const workerSource = readFileSync(new URL("../workers/personal-shopper.mjs", import.meta.url), "utf8");
  assert.equal(workerSource.includes("VITE_ANTHROPIC_API_KEY"), false);
  assert.equal(workerSource.includes("VITE_FAL_KEY"), false);
  assert.equal(workerSource.includes("VITE_SUPABASE_ANON_KEY"), false);

  const migrationSql = readFileSync(
    new URL("../supabase/migrations/20261209_klozt_security_hardening.sql", import.meta.url),
    "utf8",
  );
  assert.ok(/revoke all on table public\.profiles from public, anon/i.test(migrationSql));
  assert.ok(/revoke all on table public\.vault_items from public, anon/i.test(migrationSql));
  assert.ok(/set search_path = ''/i.test(migrationSql));
  assert.ok(/create or replace function public\.klozt_check_rate_limit/i.test(migrationSql));
  assert.ok(/security definer/i.test(migrationSql));
});
