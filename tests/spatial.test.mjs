import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  isDangerousActionLabel,
  isSizeGuideTriggerText,
  normalizeSizeToken,
  parseStrictSizingResponse,
  parseStylistResponse,
  scoreGarmentImageCandidate,
  scoreSizeCandidate,
} from "../src/lib/spatial.js";

test("isDangerousActionLabel blocks checkout, payment, and add-to-cart buttons in EN & FR", () => {
  for (const label of [
    "Add to cart",
    "Add to bag — $120",
    "Ajouter au panier",
    "Buy now",
    "Checkout",
    "Express Checkout",
    "Pay now",
    "Commander",
    "Apple Pay",
    "Place order",
  ]) {
    assert.equal(isDangerousActionLabel(label), true, `expected dangerous: ${label}`);
  }

  for (const safe of ["L", "EU 42", "Size guide", "Medium", "32 / 32", "Guide des tailles"]) {
    assert.equal(isDangerousActionLabel(safe), false, `expected safe: ${safe}`);
  }
});

test("normalizeSizeToken canonicalizes letter, region, and waist/length sizes", () => {
  assert.equal(normalizeSizeToken("Size: Large"), "l");
  assert.equal(normalizeSizeToken("Extra Large (In Stock)"), "xl");
  assert.equal(normalizeSizeToken("EU 42,5"), "eu42.5");
  assert.equal(normalizeSizeToken("W32 / L32"), "32x32");
  assert.equal(normalizeSizeToken("Taille unique"), "onesize");
  assert.equal(normalizeSizeToken("L — €89"), "l");
});

test("scoreSizeCandidate matches exact sizes and rejects lookalikes, sold-out, and dangerous actions", () => {
  assert.ok(scoreSizeCandidate("l", "L", { inSizeContainer: true }) >= 0.95);
  assert.ok(scoreSizeCandidate("l", "Large", { inSizeContainer: true }) >= 0.95);
  assert.ok(scoreSizeCandidate("eu 42", "EU 42 / US 9", { inSizeContainer: true }) >= 0.85);
  assert.ok(scoreSizeCandidate("eu 42", "42", { inSizeContainer: true }) >= 0.78);

  // must NOT confuse L with XL or S with XS
  assert.equal(scoreSizeCandidate("l", "XL", { inSizeContainer: true }), 0);
  assert.equal(scoreSizeCandidate("s", "XS", { inSizeContainer: true }), 0);

  // must reject sold out / disabled / checkout buttons
  assert.equal(scoreSizeCandidate("l", "L (Sold out)", { inSizeContainer: true }), 0);
  assert.equal(scoreSizeCandidate("l", "L", { disabled: true, inSizeContainer: true }), 0);
  assert.equal(scoreSizeCandidate("l", "Add to bag L", { inSizeContainer: true }), 0);
});

test("isSizeGuideTriggerText matches EN/FR/ES/DE triggers and ignores long prose", () => {
  assert.equal(isSizeGuideTriggerText("Size guide"), true);
  assert.equal(isSizeGuideTriggerText("Guide des tailles"), true);
  assert.equal(isSizeGuideTriggerText("Find your size"), true);
  assert.equal(isSizeGuideTriggerText("Add to cart"), false);
  assert.equal(isSizeGuideTriggerText("This is a very long product description sentence mentioning a size guide somewhere in the middle of the paragraph"), false);
});

test("scoreGarmentImageCandidate prefers centered product photos over icons and huge backgrounds", () => {
  const garmentRect = { left: 100, top: 100, right: 360, bottom: 440, width: 260, height: 340 };
  const iconRect = { left: 12, top: 12, right: 44, bottom: 44, width: 32, height: 32 };
  const bgRect = { left: 0, top: 0, right: 1280, bottom: 800, width: 1280, height: 800 };

  const pointHit = scoreGarmentImageCandidate(garmentRect, { kind: "point", x: 230, y: 270 }, {
    viewportWidth: 1280,
    viewportHeight: 800,
    naturalWidth: 800,
    naturalHeight: 1000,
  });
  const iconHit = scoreGarmentImageCandidate(iconRect, { kind: "point", x: 24, y: 24 }, {
    viewportWidth: 1280,
    viewportHeight: 800,
    looksLikeIcon: true,
  });
  const dragHit = scoreGarmentImageCandidate(garmentRect, { kind: "drag", x: 95, y: 95, width: 270, height: 350 }, {
    viewportWidth: 1280,
    viewportHeight: 800,
    naturalWidth: 800,
    naturalHeight: 1000,
    mode: "drag",
  });
  const bgDrag = scoreGarmentImageCandidate(bgRect, { kind: "drag", x: 95, y: 95, width: 270, height: 350 }, {
    viewportWidth: 1280,
    viewportHeight: 800,
    mode: "drag",
  });

  assert.ok(pointHit >= 0.85, `expected strong point snap, got ${pointHit}`);
  assert.equal(iconHit, 0);
  assert.ok(dragHit >= 0.9, `expected strong drag snap, got ${dragHit}`);
  assert.equal(bgDrag, 0);
});

test("parseStrictSizingResponse extracts valid json and never silently guesses 'm' on failure", () => {
  const valid = parseStrictSizingResponse(
    '```json\n{"recommendedSize":"XL","summary":"Boxy cut fits 185cm best."}\n```',
    "anthropic",
  );
  assert.equal(valid.ok, true);
  assert.equal(valid.recommendedSize, "xl");
  assert.equal(valid.summary, "boxy cut fits 185cm best.");

  const broken = parseStrictSizingResponse("sorry, I could not read the chart.", "anthropic-vision");
  assert.equal(broken.ok, false);
  assert.equal("recommendedSize" in broken, false);
});

test("parseStylistResponse strips <NEXT_ACTIONS> tags cleanly and caps to 3 lowercase chips", () => {
  const res = parseStylistResponse(
    'The cropped jacket balances your wide cargos.\n<NEXT_ACTIONS>["Try olive colorway", "Pair with loafers", "Check winter layering", "Extra ignored"]</NEXT_ACTIONS>',
  );
  assert.equal(res.reply, "The cropped jacket balances your wide cargos.");
  assert.deepEqual(res.nextActions, [
    "try olive colorway",
    "pair with loafers",
    "check winter layering",
  ]);

  // partial streaming tag never leaks
  const partial = parseStylistResponse("Great silhouette.<NEXT_ACTIONS>[\"try");
  assert.equal(partial.reply, "Great silhouette.");
  assert.deepEqual(partial.nextActions, []);
});

test("manifest.json declares valid MV3 commands and permissions without debugger", () => {
  const manifest = JSON.parse(readFileSync(new URL("../manifest.json", import.meta.url), "utf8"));
  assert.equal(manifest.manifest_version, 3);
  assert.ok(manifest.commands["scan-page"]);
  assert.ok(manifest.commands["pick-garment"]);
  assert.equal(manifest.permissions.includes("debugger"), false);
  assert.equal("optional_permissions" in manifest, false);
});
