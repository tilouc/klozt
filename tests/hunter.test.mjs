import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  bigramDiceSimilarity,
  buildCompareQuery,
  buildStoreSearchUrl,
  convertPrice,
  detectPageGate,
  detectStoreFromHost,
  extractOfferPrice,
  extractSearchListingsFromHtml,
  extractShopifySuggestItems,
  filterAndRankHuntResults,
  formatMoney,
  getStoreExtractor,
  normalizeCustomStore,
  normalizeSearchTokens,
  paginateHuntResults,
  parseCondition,
  parsePrice,
  parseSearchQuery,
  parseSizeLabel,
  PRESET_STORES,
  QUICK_ADD_STORES,
  resolveSearchStores,
  RESULTS_PER_PAGE_OPTIONS,
  sanitizeResultsPerPage,
  sizesMatch,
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

test("multi-currency normalization compares USD vs EUR honestly and tags the true lowest offer", () => {
  // $420 (~386.4€) vs €385 -> €385 on vinted is genuinely cheaper than $420 on grailed
  assert.equal(convertPrice(420, "usd", "eur"), 386.4);
  assert.equal(formatMoney(385, "eur"), "385€");
  assert.equal(formatMoney(420, "usd"), "$420");

  const ranked = filterAndRankHuntResults(
    [
      {
        title: "Chrome Hearts Long Sleeve",
        url: "https://grailed.com/listings/1",
        imageUrl: "https://grailed.com/1.jpg",
        store: "grailed",
        priceText: "$420",
        sizeLabel: "L",
        condition: "used",
      },
      {
        title: "Chrome Hearts Long Sleeve",
        url: "https://vinted.fr/items/2",
        imageUrl: "https://vinted.fr/2.jpg",
        store: "vinted",
        priceText: "385€",
        sizeLabel: "l",
        condition: "like new",
      },
    ],
    { query: "chrome hearts long sleeve", currency: "eur", referencePrice: 450, size: "l" },
  );

  assert.equal(ranked.length, 2);
  assert.equal(ranked[0].store, "vinted");
  assert.equal(ranked[0].isLowest, true);
  assert.equal(ranked[0].savings, 65);
  assert.equal(ranked[1].store, "grailed");
  assert.equal(ranked[1].isLowest, false);
});

test("per-store extractors, gate detection, size/condition parsing, and JSON-LD offer extraction work reliably", () => {
  assert.equal(detectStoreFromHost("www.grailed.com"), "grailed");
  assert.equal(detectStoreFromHost("www.vinted.fr"), "vinted");
  assert.ok(getStoreExtractor("grailed").cards[0].includes("UserItemForFeed"));
  assert.ok(getStoreExtractor("depop").cards[0].includes("product__item"));
  assert.ok(getStoreExtractor("farfetch").cards[0].includes("productCard"));
  assert.ok(getStoreExtractor("nike").cards[0].includes("product-card"));

  assert.equal(parseCondition("Brand New With Tags"), "new");
  assert.equal(parseCondition("Très bon état"), "like new");
  assert.equal(parseCondition("Gently used"), "used");

  assert.equal(parseSizeLabel("Size EU 44 · Used"), "eu 44");
  assert.equal(parseSizeLabel("Taille L"), "l");
  assert.equal(sizesMatch("eu 44", "44"), true);
  assert.equal(sizesMatch("us 10", "eu 10"), false);

  assert.equal(detectPageGate({ title: "Just a moment...", text: "Verify you are human", itemCount: 0 }), "captcha");
  assert.equal(detectPageGate({ url: "https://www.vinted.fr/login", hasPasswordField: true, itemCount: 0 }), "login");
  assert.equal(detectPageGate({ title: "Search results", hasPasswordField: true, itemCount: 4 }), null);

  assert.deepEqual(
    extractOfferPrice({ "@type": "Product", offers: { "@type": "Offer", price: "450.00", priceCurrency: "EUR" } }),
    { amount: 450, currency: "eur" },
  );
  assert.equal(buildCompareQuery("Nike Air Force 1 '07 Men's Shoe (White) | Nike FR", "nike"), "nike air force 1 '07 shoe");
});

test("resolveSearchStores searches all stores when no store is selected and preserves custom sites", () => {
  const uniqlo = normalizeCustomStore("uniqlo.com");
  const specific = resolveSearchStores(["stockx", uniqlo.id], [uniqlo]);
  assert.deepEqual(specific.map((s) => s.id), ["stockx", "custom:uniqlo.com"]);
  assert.equal(specific[1].searchUrlTemplate, "https://uniqlo.com/search?q={query}");

  // Removing or deselecting goat & stockx (0 selected) sweeps all 9 built-in stores
  const allDefaults = resolveSearchStores([], []);
  assert.deepEqual(
    allDefaults.map((s) => s.id),
    PRESET_STORES.map((s) => s.id),
  );

  // When a custom site exists and 0 stores are selected, all-stores includes custom + all 9 presets
  const allWithCustom = resolveSearchStores([], [uniqlo]);
  assert.equal(allWithCustom[0].id, "custom:uniqlo.com");
  assert.equal(allWithCustom.length, PRESET_STORES.length + 1);

  // Malicious custom store entries are ignored fail-closed
  const evil = { id: "custom:lan", label: "lan", searchUrlTemplate: "http://127.0.0.1/search?q={query}", custom: true };
  const safeAll = resolveSearchStores([], [evil]);
  assert.equal(safeAll.some((s) => s.id === "custom:lan"), false);
});

test("paginateHuntResults and sanitizeResultsPerPage handle page bounds and per-page options cleanly", () => {
  assert.deepEqual(RESULTS_PER_PAGE_OPTIONS, [6, 12, 24, 48]);
  assert.equal(sanitizeResultsPerPage(24), 24);
  assert.equal(sanitizeResultsPerPage("6"), 6);
  assert.equal(sanitizeResultsPerPage(999), 12);
  assert.equal(sanitizeResultsPerPage(null), 12);

  const items = Array.from({ length: 28 }, (_, i) => ({ id: i + 1 }));
  const p1 = paginateHuntResults(items, 1, 12);
  assert.equal(p1.page, 1);
  assert.equal(p1.totalPages, 3);
  assert.equal(p1.start, 1);
  assert.equal(p1.end, 12);
  assert.equal(p1.items.length, 12);
  assert.equal(p1.items[0].id, 1);

  const p3 = paginateHuntResults(items, 3, 12);
  assert.equal(p3.page, 3);
  assert.equal(p3.start, 25);
  assert.equal(p3.end, 28);
  assert.equal(p3.items.length, 4);

  // Out-of-bounds page clamps cleanly
  const clampedHigh = paginateHuntResults(items, 99, 24);
  assert.equal(clampedHigh.page, 2);
  assert.equal(clampedHigh.totalPages, 2);
  assert.equal(clampedHigh.items.length, 4);

  const empty = paginateHuntResults([], 2, 6);
  assert.equal(empty.page, 1);
  assert.equal(empty.totalPages, 1);
  assert.equal(empty.start, 0);
  assert.equal(empty.end, 0);
  assert.deepEqual(empty.items, []);
});

test("BM25 IDF + diacritic/stem normalization + bigram fuzzy ranking elevates true fashion matches", () => {
  assert.deepEqual(normalizeSearchTokens("T-Shirts Texturés Hoodies"), ["tshirt", "texture", "hoody"]);
  assert.ok(bigramDiceSimilarity("goadome", "goadom") >= 0.8);

  const ranked = filterAndRankHuntResults(
    [
      { title: "Basic Black Hoodie", url: "https://shop.com/1", imageUrl: "https://shop.com/1.jpg", store: "ssense", priceText: "€40" },
      { title: "Another Black Sweater", url: "https://shop.com/2", imageUrl: "https://shop.com/2.jpg", store: "ssense", priceText: "€55" },
      { title: "Maison Margiela Tabi Black Boots", url: "https://shop.com/3", imageUrl: "https://shop.com/3.jpg", store: "ssense", priceText: "€790" },
      { title: "Nike Air Max Goadome Low Black", url: "https://shop.com/4", imageUrl: "https://shop.com/4.jpg", store: "goat", priceText: "€180" },
    ],
    { query: "goadom black" },
  );
  // Typo "goadom" matches "Goadome" via bigram Dice + rare-term IDF beats common "black"
  assert.equal(ranked[0].url, "https://shop.com/4");
});

test("Tier-1 Shopify suggest.json & SSR HTML extractors parse listings with 0 tabs and detect gates honestly", () => {
  const shopify = extractShopifySuggestItems(
    {
      resources: {
        results: {
          products: [
            {
              title: "Carhartt WIP Detroit Jacket",
              url: "/products/detroit-jacket",
              featured_image: { url: "https://cdn.shopify.com/detroit.jpg" },
              price: "219.00",
            },
            {
              title: "XSS Bait",
              url: "javascript:alert(1)",
              image: "https://cdn.shopify.com/bad.jpg",
              price: "10",
            },
          ],
        },
      },
    },
    "https://carhartt-wip.com",
    "carhartt",
    10,
  );
  assert.equal(shopify.length, 1);
  assert.equal(shopify[0].url, "https://carhartt-wip.com/products/detroit-jacket");
  assert.equal(shopify[0].priceValue, 219);

  const jsonLdHtml = `<!doctype html><html><head><title>Search</title>
    <script type="application/ld+json">
      {"@context":"https://schema.org","@type":"ItemList","itemListElement":[
        {"@type":"ListItem","item":{"@type":"Product","name":"Salomon XT-6 Black","url":"/p/xt6","image":"https://cdn.example.com/xt6.jpg","offers":{"@type":"Offer","price":"185","priceCurrency":"EUR"}}},
        {"@type":"ListItem","item":{"@type":"Product","name":"Salomon ACS Pro","url":"/p/acs","image":"https://cdn.example.com/acs.jpg","offers":{"@type":"Offer","price":"195","priceCurrency":"EUR"}}}
      ]}
    </script></head><body></body></html>`;
  const ssr = extractSearchListingsFromHtml(jsonLdHtml, "https://www.salomon.com/search?q=salomon", "salomon", 10);
  assert.equal(ssr.gate, null);
  assert.equal(ssr.items.length, 2);
  assert.equal(ssr.items[0].url, "https://www.salomon.com/p/xt6");
  assert.equal(ssr.items[0].priceValue, 185);

  const nextHtml = `<!doctype html><html><head><title>Store</title></head><body>
    <script id="__NEXT_DATA__" type="application/json">
      {"props":{"pageProps":{"products":[
        {"title":"Arc'teryx Beta LT Jacket","url":"/p/beta-lt","imageUrl":"https://cdn.example.com/beta.jpg","lowestAsk":420,"currency":"EUR"},
        {"title":"Arc'teryx Atom Hoody","url":"/p/atom","imageUrl":"https://cdn.example.com/atom.jpg","lowestAsk":260,"currency":"EUR"}
      ]}}}
    </script></body></html>`;
  const nextParsed = extractSearchListingsFromHtml(nextHtml, "https://stockx.com/search?s=arcteryx", "stockx", 10);
  assert.equal(nextParsed.items.length, 2);
  assert.equal(nextParsed.items[0].priceValue, 420);

  const captchaHtml = `<!doctype html><html><head><title>Just a moment...</title></head><body>
    <div class="cf-turnstile"></div><p>Verify you are human</p></body></html>`;
  const gated = extractSearchListingsFromHtml(captchaHtml, "https://example.com/search?q=nike", "example", 10);
  assert.equal(gated.items.length, 0);
  assert.equal(gated.gate, "captcha");
});
