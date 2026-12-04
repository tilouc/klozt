import assert from "node:assert/strict";
import test from "node:test";
import {
  extractUrlSlugTokens,
  isMetadataFreshForPage,
  isNextDataFreshForPage,
  pathnamesMatch,
  scoreVisibleProductImage,
} from "../src/lib/product-freshness.js";

test("isMetadataFreshForPage rejects stale n-1 JSON-LD and og:* tags after SPA navigation to product n", () => {
  // exact GOAT bug: navigated from Asics Gel 1130 (n-1) -> Nike LeBron 24 (n),
  // but SSR JSON-LD & meta tags still describe Asics Gel 1130.
  assert.equal(
    isMetadataFreshForPage({
      candidateTitle: "asics gel 1130 'black pure silver'",
      candidateDescription: "shop the asics gel 1130 'black pure silver' and other curated styles from asics on goat",
      liveTitle: "nike lebron 24 'chosen 1s'",
      currentUrl: "https://www.goat.com/sneakers/nike-lebron-24-chosen-1s-hf1234",
    }),
    false,
  );

  // mismatched canonical / og:url pathname -> stale
  assert.equal(
    isMetadataFreshForPage({
      candidateTitle: "nike lebron 24",
      candidateUrl: "https://www.goat.com/sneakers/asics-gel-1130-black-pure-silver",
      liveTitle: "nike lebron 24 'chosen 1s'",
      currentUrl: "https://www.goat.com/sneakers/nike-lebron-24-chosen-1s",
    }),
    false,
  );

  // even if liveTitle hasn't been found yet, URL slug rejects stale n-1 metadata
  assert.equal(
    isMetadataFreshForPage({
      candidateTitle: "asics gel 1130 'black pure silver'",
      liveTitle: "",
      currentUrl: "https://www.goat.com/sneakers/nike-lebron-24-chosen-1s",
    }),
    false,
  );

  // fresh metadata for product n passes
  assert.equal(
    isMetadataFreshForPage({
      candidateTitle: "Nike LeBron 24 'Chosen 1s'",
      candidateUrl: "https://www.goat.com/en-fr/sneakers/nike-lebron-24-chosen-1s",
      candidateDescription: "Shop the Nike LeBron 24 'Chosen 1s' on GOAT.",
      liveTitle: "nike lebron 24 'chosen 1s'",
      currentUrl: "https://www.goat.com/sneakers/nike-lebron-24-chosen-1s",
    }),
    true,
  );
});

test("isNextDataFreshForPage rejects stale #__NEXT_DATA__ from initial/n-1 route after pushState", () => {
  const staleNextData = {
    query: { slug: "asics-gel-1130-black-pure-silver" },
    props: {
      pageProps: {
        product: { name: "Asics Gel 1130 'Black Pure Silver'" },
      },
    },
  };

  assert.equal(
    isNextDataFreshForPage(staleNextData, {
      liveTitle: "nike lebron 24 'chosen 1s'",
      currentUrl: "https://www.goat.com/sneakers/nike-lebron-24-chosen-1s",
    }),
    false,
  );

  assert.equal(
    isNextDataFreshForPage(staleNextData, {
      liveTitle: "asics gel 1130 'black pure silver'",
      currentUrl: "https://www.goat.com/sneakers/asics-gel-1130-black-pure-silver",
    }),
    true,
  );

  // opaque SKU URLs (e.g. Zara / Uniqlo) where query has no mismatched slug must still be accepted
  assert.equal(
    isNextDataFreshForPage(
      { props: { pageProps: { product: { sizeChart: [] } } } },
      { liveTitle: "nike dunk low retro", currentUrl: "https://shop.example/p/sku-88291-blk" },
    ),
    true,
  );
});

test("pathnamesMatch handles locale prefixes and flags different product routes", () => {
  assert.equal(
    pathnamesMatch(
      "https://www.goat.com/en-fr/sneakers/nike-lebron-24-chosen-1s",
      "https://www.goat.com/sneakers/nike-lebron-24-chosen-1s",
    ),
    true,
  );
  assert.equal(
    pathnamesMatch(
      "https://www.goat.com/sneakers/asics-gel-1130",
      "https://www.goat.com/sneakers/nike-lebron-24-chosen-1s",
    ),
    false,
  );
});

test("scoreVisibleProductImage ranks current hero product image above related n-1 cards and logos", () => {
  const slugTokens = extractUrlSlugTokens("https://www.goat.com/sneakers/nike-lebron-24-chosen-1s");
  const heroScore = scoreVisibleProductImage(
    {
      src: "https://image.goat.com/lebron-24.png",
      alt: "Nike LeBron 24 Chosen 1s",
      rectWidth: 420,
      rectHeight: 340,
      rectTop: 120,
      rectLeft: 100,
      inMain: true,
      inProductGallery: true,
    },
    { liveTitle: "nike lebron 24 'chosen 1s'", urlSlugTokens: slugTokens },
  );

  const relatedScore = scoreVisibleProductImage(
    {
      src: "https://image.goat.com/asics-gel-1130.png",
      alt: "Asics Gel 1130 Black Pure Silver",
      rectWidth: 260,
      rectHeight: 240,
      rectTop: 980,
      rectLeft: 100,
      inMain: true,
      inRelatedSection: true,
    },
    { liveTitle: "nike lebron 24 'chosen 1s'", urlSlugTokens: slugTokens },
  );

  const logoScore = scoreVisibleProductImage(
    {
      src: "https://www.goat.com/logo.png",
      alt: "GOAT logo",
      rectWidth: 120,
      rectHeight: 40,
      rectTop: 10,
      rectLeft: 20,
      looksLikeIcon: true,
      inHeaderOrFooter: true,
    },
    { liveTitle: "nike lebron 24 'chosen 1s'", urlSlugTokens: slugTokens },
  );

  assert.ok(heroScore > relatedScore + 0.5, `expected hero (${heroScore}) >> related (${relatedScore})`);
  assert.equal(logoScore, 0);
});
