import assert from "node:assert/strict";
import test from "node:test";
import {
  applyFitAdjustment,
  detectModelFitRule,
  matchWithWardrobe,
  normalizeFitPreference,
  shiftApparelSize,
  shiftFootwearSize,
} from "../src/lib/fit-engine.js";

test("normalizeFitPreference validates fitted/regular/relaxed and defaults to regular", () => {
  assert.equal(normalizeFitPreference("fitted"), "fitted");
  assert.equal(normalizeFitPreference("RELAXED"), "relaxed");
  assert.equal(normalizeFitPreference("baggy"), "regular");
  assert.equal(normalizeFitPreference(null), "regular");
});

test("footwear model rules shift AF1 down 0.5, Yeezy/Salomon up 0.5, and keep Dunk/Jordan 1/NB 990 TTS", () => {
  const af1 = applyFitAdjustment({
    baseSize: "11",
    category: "footwear",
    title: "Nike Air Force 1 '07 Low White",
    availableSizes: ["10", "10.5", "11", "11.5"],
  });
  assert.equal(af1.recommendedSize, "10.5");
  assert.equal(af1.offsetSteps, -0.5);
  assert.equal(af1.fitReason, "runs 0.5 big");

  const yeezy = applyFitAdjustment({
    baseSize: "10",
    category: "footwear",
    title: "Adidas Yeezy Boost 350 V2 Bone",
    availableSizes: ["9.5", "10", "10.5", "11"],
  });
  assert.equal(yeezy.recommendedSize, "10.5");
  assert.equal(yeezy.offsetSteps, 0.5);
  assert.equal(yeezy.fitReason, "runs 0.5 small");

  const salomon = applyFitAdjustment({
    baseSize: "eu 43",
    category: "footwear",
    title: "Salomon XT-6 Gore-Tex Black",
    language: "fr",
  });
  assert.equal(salomon.recommendedSize, "eu 43.5");
  assert.equal(salomon.fitReason, "taille 0.5 petit");

  const salomonJa = applyFitAdjustment({
    baseSize: "27",
    category: "footwear",
    title: "Salomon XT-6 Gore-Tex Black",
    language: "ja",
  });
  assert.equal(salomonJa.fitReason, "0.5小さめ");

  const balenciagaKo = applyFitAdjustment({
    baseSize: "l",
    category: "tops",
    title: "Balenciaga Logo Hoodie",
    fitPreference: "regular",
    language: "ko",
  });
  assert.equal(balenciagaKo.recommendedSize, "m");
  assert.equal(balenciagaKo.fitReason, "오버핏 · 한 치수 다운");

  const dunk = applyFitAdjustment({
    baseSize: "10.5",
    category: "footwear",
    title: "Nike Dunk Low Panda",
  });
  assert.equal(dunk.recommendedSize, "10.5");
  assert.equal(dunk.offsetSteps, 0);

  const nb = applyFitAdjustment({
    baseSize: "10",
    category: "footwear",
    title: "New Balance 990v6 Grey",
  });
  assert.equal(nb.recommendedSize, "10");
  assert.equal(nb.offsetSteps, 0);
});

test("apparel rules combine brand cut (oversized/slim) with user fit preference", () => {
  // Carhartt WIP is oversized (+1): regular user sizes down, relaxed user stays TTS
  const carharttRegular = applyFitAdjustment({
    baseSize: "l",
    category: "outerwear",
    title: "Carhartt WIP Detroit Jacket",
    fitPreference: "regular",
    availableSizes: ["s", "m", "l", "xl"],
  });
  assert.equal(carharttRegular.recommendedSize, "m");
  assert.match(carharttRegular.fitReason, /oversized/);

  const carharttRelaxed = applyFitAdjustment({
    baseSize: "l",
    category: "outerwear",
    title: "Carhartt WIP Detroit Jacket",
    fitPreference: "relaxed",
    availableSizes: ["s", "m", "l", "xl"],
  });
  assert.equal(carharttRelaxed.recommendedSize, "l");
  assert.equal(carharttRelaxed.offsetSteps, 0);

  // Stone Island is slim (-1): regular user sizes up, fitted user stays TTS
  const siRegular = applyFitAdjustment({
    baseSize: "m",
    category: "tops",
    title: "Stone Island Crewneck Knit",
    fitPreference: "regular",
  });
  assert.equal(siRegular.recommendedSize, "l");
  assert.equal(siRegular.offsetSteps, 1);

  const siFitted = applyFitAdjustment({
    baseSize: "m",
    category: "tops",
    title: "Stone Island Crewneck Knit",
    fitPreference: "fitted",
  });
  assert.equal(siFitted.recommendedSize, "m");
  assert.equal(siFitted.offsetSteps, 0);

  // Generic brand + relaxed preference shifts up
  const genericRelaxed = applyFitAdjustment({
    baseSize: "m",
    category: "tops",
    title: "Heavyweight Cotton Tee",
    fitPreference: "relaxed",
  });
  assert.equal(genericRelaxed.recommendedSize, "l");

  // Page fitNotes fallback when brand isn't in static table
  const pageRule = detectModelFitRule({
    title: "Atelier Minimal Hoodie",
    category: "tops",
    fitNotes: ["Taille grand, prendre une taille en dessous."],
  });
  assert.equal(pageRule?.garmentCut, 1);
});

test("shift helpers handle waist sizes and fractional shoe sizes cleanly", () => {
  assert.equal(shiftFootwearSize("us 10.5", -0.5), "us 10");
  assert.equal(shiftFootwearSize("42", 0.5), "42.5");
  assert.equal(shiftApparelSize("w32", -1), "w30");
  assert.equal(shiftApparelSize("xxl", 1), "3xl");
});

test("matchWithWardrobe detects exact/similar duplicates and complementary wardrobe pieces", () => {
  const vault = [
    {
      id: 1,
      title: "Carhartt WIP Detroit Jacket Black",
      url: "https://grailed.com/listings/detroit-1",
      garmentImageUrl: "https://img/detroit.jpg",
      isSuggestion: false,
    },
    {
      id: 2,
      title: "Carhartt Double Knee Cargo Pants Black",
      url: "https://vinted.fr/items/pants-2",
      garmentImageUrl: "https://img/pants.jpg",
      isSuggestion: false,
    },
    {
      id: 3,
      title: "Salomon XT-6 Black Sneakers",
      url: "https://goat.com/sneakers/xt6",
      garmentImageUrl: "https://img/xt6.jpg",
      isSuggestion: false,
    },
    {
      id: 4,
      title: "Ignored Stylist Suggestion Jacket",
      url: "https://example.com/sug",
      garmentImageUrl: "https://img/sug.jpg",
      isSuggestion: true,
    },
  ];

  const match = matchWithWardrobe(
    {
      title: "Carhartt WIP Detroit Jacket Washed Black",
      url: "https://vinted.fr/items/detroit-99",
      imageUrl: "https://img/detroit-99.jpg",
      category: "outerwear",
      brandHint: "carhartt",
    },
    vault,
  );

  assert.equal(match.duplicates.length, 1);
  assert.equal(match.duplicates[0].item.id, 1);
  assert.equal(match.duplicates[0].reason, "similar");
  assert.equal(match.complements.length, 2);
  assert.ok(match.complements.some((c) => c.item.id === 2));
  assert.ok(match.complements.some((c) => c.item.id === 3));
});
