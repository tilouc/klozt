import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  buildStoreSearchUrl,
  filterAndRankHuntResults,
  normalizeCustomStore,
  parsePrice,
  parseSearchQuery,
  QUICK_ADD_STORES,
} from "../src/lib/hunter.js";

test("parsePrice handles euro, dollar, pound, comma decimals, and rejects junk", () => {
  assert.deepEqual(parsePrice("€89.95"), { amount: 89.95, currency: "eur" });
  assert.deepEqual(parsePrice("89,95 €"), { amount: 89.95, currency: "eur" });
  assert.deepEqual(parsePrice("$1,250.00"), { amount: 1250, currency: "usd" });
  assert.deepEqual(parsePrice("£75"), { amount: 75, currency: "gbp" });
  assert.equal(parsePrice("free shipping"), null);
});

test("parseSearchQuery extracts size, budget, stores, and clean query in EN & FR", () => {
  const en = parseSearchQuery("find a cropped work jacket size L under €120 on zara and vinted");
  assert.equal(en.size, "l");
  assert.equal(en.maxPrice, 120);
  assert.equal(en.currency, "eur");
  assert.deepEqual(en.stores, ["zara", "vinted"]);
  assert.equal(en.query, "cropped work jacket");

  const fr = parseSearchQuery("cherche un knit texturé taille 42 sous 90€");
  assert.equal(fr.size, "42");
  assert.equal(fr.maxPrice, 90);
  assert.deepEqual(fr.stores, ["stockx", "goat"]);
  assert.equal(fr.query, "knit texturé");
});

test("buildStoreSearchUrl and normalizeCustomStore support stockx, goat, presets, and custom domains", () => {
  assert.ok(buildStoreSearchUrl("stockx", "dunk low", { size: "10" }).includes("stockx.com/search?s="));
  assert.ok(buildStoreSearchUrl("goat", "lebron 24", { size: "10" }).includes("goat.com/search?query="));
  assert.ok(buildStoreSearchUrl("zara", "boxy jacket").includes("zara.com"));
  const vinted = buildStoreSearchUrl("vinted", "carhartt jacket", { maxPrice: 120 });
  assert.ok(vinted.includes("vinted.fr/catalog"));
  assert.ok(vinted.includes("price_to=120"));
  assert.equal(buildStoreSearchUrl("unknown", "x"), null);

  const preset = normalizeCustomStore("ssense");
  assert.equal(preset.id, "ssense");
  const custom = normalizeCustomStore("uniqlo.com");
  assert.equal(custom.label, "uniqlo");
  assert.equal(buildStoreSearchUrl(custom, "cropped tee"), "https://uniqlo.com/search?q=cropped%20tee");
  assert.equal(normalizeCustomStore("javascript:alert(1)"), null);
  assert.deepEqual(QUICK_ADD_STORES.map((s) => s.id), ["grailed", "farfetch", "depop", "nike"]);
});

test("filterAndRankHuntResults deduplicates URLs, filters above budget, and ranks by match & price", () => {
  const ranked = filterAndRankHuntResults(
    [
      { title: "Cropped Work Jacket", url: "https://zara.com/1", imageUrl: "https://zara.com/1.jpg", store: "zara", priceText: "€149" },
      { title: "Cropped Work Jacket", url: "https://vinted.fr/2", imageUrl: "https://vinted.fr/2.jpg", store: "vinted", priceText: "€85" },
      { title: "Cropped Work Jacket", url: "https://vinted.fr/2#dup", imageUrl: "https://vinted.fr/2.jpg", store: "vinted", priceText: "€85" },
      { title: "Basic Tee", url: "https://zara.com/3", imageUrl: "https://zara.com/3.jpg", store: "zara", priceText: "€25" },
      { title: "Work Jacket Cotton", url: "https://stockx.com/4", imageUrl: "https://stockx.com/4.jpg", store: "stockx", priceText: "$110" },
    ],
    { query: "cropped work jacket", maxPrice: 120 },
  );

  assert.equal(ranked.length, 3);
  assert.equal(ranked[0].url, "https://vinted.fr/2"); // exact 3-token match under budget
  assert.equal(ranked[1].url, "https://stockx.com/4"); // 2-token match
  assert.equal(ranked[2].url, "https://zara.com/3"); // 0-token match
});

test("manifest.json includes tabGroups permission for blue tab group hunter", () => {
  const manifest = JSON.parse(readFileSync(new URL("../manifest.json", import.meta.url), "utf8"));
  assert.equal(manifest.permissions.includes("tabGroups"), true);
});
