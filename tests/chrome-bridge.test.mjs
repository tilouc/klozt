import assert from "node:assert/strict";
import test from "node:test";
import {
  cellMatchesRecommendedSize,
  isRestrictedPageUrl,
  sanitizeSearchPrefs,
} from "../src/lib/chrome-bridge.js";
import { normalizeCustomStore } from "../src/lib/hunter.js";

test("isRestrictedPageUrl rejects browser-internal and Chrome Web Store URLs", () => {
  assert.equal(isRestrictedPageUrl("chrome://extensions"), true);
  assert.equal(isRestrictedPageUrl("chrome-extension://abc/index.html"), true);
  assert.equal(isRestrictedPageUrl("https://chromewebstore.google.com/detail/xyz"), true);
  assert.equal(isRestrictedPageUrl("https://www.grailed.com/listings/123"), false);
  assert.equal(isRestrictedPageUrl("https://www.vinted.fr/items/456"), false);
});

test("cellMatchesRecommendedSize matches exact and equivalent sizes without mixing regions", () => {
  assert.equal(cellMatchesRecommendedSize("10.5", "10.5"), true);
  assert.equal(cellMatchesRecommendedSize("44", "eu 44", "EU"), true);
  assert.equal(cellMatchesRecommendedSize("10", "eu 10", "US"), false);
  assert.equal(cellMatchesRecommendedSize("L", "l"), true);
  assert.equal(cellMatchesRecommendedSize("XL", "l"), false);
});

test("sanitizeSearchPrefs persists custom websites, empty all-stores removal, and resultsPerPage", () => {
  const uniqlo = normalizeCustomStore("uniqlo.com");

  // Fresh install defaults to stockx + goat selected and 12 results/page
  const fresh = sanitizeSearchPrefs(null);
  assert.deepEqual(fresh.pinnedStores.map((s) => s.id), ["stockx", "goat"]);
  assert.deepEqual(fresh.selectedStoreIds, ["stockx", "goat"]);
  assert.equal(fresh.resultsPerPage, 12);

  // Legacy added stores are preserved automatically on first load
  const migrated = sanitizeSearchPrefs(null, [uniqlo]);
  assert.deepEqual(migrated.pinnedStores.map((s) => s.id), ["stockx", "goat", "custom:uniqlo.com"]);
  assert.deepEqual(migrated.selectedStoreIds, ["stockx", "goat", "custom:uniqlo.com"]);

  // Explicitly removing stockx & goat stays empty (all-stores mode) instead of resurrecting them
  const removedAll = sanitizeSearchPrefs({ pinnedStores: [], selectedStoreIds: [], resultsPerPage: 24 });
  assert.deepEqual(removedAll.pinnedStores, []);
  assert.deepEqual(removedAll.selectedStoreIds, []);
  assert.equal(removedAll.resultsPerPage, 24);

  // Custom added site stays pinned & selected while unsafe SSRF entries are stripped
  const evil = { id: "custom:imds", label: "imds", searchUrlTemplate: "https://169.254.169.254/?q={query}", custom: true };
  const customOnly = sanitizeSearchPrefs({
    pinnedStores: [uniqlo, evil],
    selectedStoreIds: [uniqlo.id, evil.id],
    resultsPerPage: 6,
  });
  assert.deepEqual(customOnly.pinnedStores.map((s) => s.id), ["custom:uniqlo.com"]);
  assert.deepEqual(customOnly.selectedStoreIds, ["custom:uniqlo.com"]);
  assert.equal(customOnly.resultsPerPage, 6);
});
