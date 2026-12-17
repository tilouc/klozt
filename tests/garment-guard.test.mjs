import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  classifyWardrobeCategory,
  evaluateGarmentLocally,
  formatGarmentRejectionMessage,
  normalizeWardrobeCategory,
  WARDROBE_CATEGORIES,
} from "../src/lib/garment-guard.js";
import { verifyGarmentItem } from "../src/services/anthropic.js";

test("wardrobe categories cover tops, bottoms, shoes, and accessories cleanly", () => {
  assert.deepEqual(WARDROBE_CATEGORIES, ["tops", "bottoms", "shoes", "accessories"]);

  assert.equal(normalizeWardrobeCategory("outerwear"), "tops");
  assert.equal(normalizeWardrobeCategory("hauts"), "tops");
  assert.equal(normalizeWardrobeCategory("bas"), "bottoms");
  assert.equal(normalizeWardrobeCategory("footwear"), "shoes");
  assert.equal(normalizeWardrobeCategory("chaussures"), "shoes");
  assert.equal(normalizeWardrobeCategory("accessoires"), "accessories");
  assert.equal(normalizeWardrobeCategory("weapons"), null);

  assert.equal(classifyWardrobeCategory({ title: "Carhartt WIP Detroit Jacket", url: "https://carhartt-wip.com/p/1" }), "tops");
  assert.equal(classifyWardrobeCategory({ title: "Acne Studios 2021M Baggy Jeans", url: "https://acnestudios.com/p/2" }), "bottoms");
  assert.equal(classifyWardrobeCategory({ title: "Nike Air Max Goadome Low Black", url: "https://www.goat.com/sneakers/goadome" }), "shoes");
  assert.equal(classifyWardrobeCategory({ title: "Prada Symbole Sunglasses", url: "https://www.ssense.com/en-fr/eyewear/1" }), "accessories");
  assert.equal(classifyWardrobeCategory({ title: "New Era 59FIFTY Cap" }), "accessories");
  assert.equal(classifyWardrobeCategory({ title: "Porter Yoshida Tanker Shoulder Bag" }), "accessories");
  assert.equal(classifyWardrobeCategory({ title: "Chrome Hearts Forever Silver Ring" }), "accessories");
});

test("garment guard unconditionally blocks guns, weapons, ammo, weapon stores, and non-fashion items", () => {
  const blockedSamples = [
    { title: "Glock 19 Gen5 9mm Handgun", url: "https://www.gunbroker.com/item/123" },
    { title: "Pistolet semi-automatique 9mm", url: "https://www.armurerie-example.fr/pistolet" },
    { title: "AR-15 Tactical Rifle", url: "https://example.com/product/ar15" },
    { title: "Smith & Wesson Revolver", url: "https://example.com/item" },
    // Even if a troll disguises a weapon title with clothing keywords, hard weapon terms still block
    { title: "Supreme Glock 19 Hoodie", url: "https://stockx.com/fake" },
    { title: "AK-47 Jacket", url: "https://vinted.fr/items/fake" },
    { title: "Apple iPhone 16 Pro Max 256GB", url: "https://www.bestbuy.com/site/iphone" },
    { title: "NVIDIA GeForce RTX 4090 Graphics Card", url: "https://www.ldlc.com/fiche/1" },
    { title: "IKEA Ektorp 3-Seat Sofa", url: "https://www.ikea.com/fr/fr/p/ektorp" },
    { title: "Cordless Power Drill 18V", url: "https://www.leroymerlin.fr/p/123" },
    { title: "Buy a Gun Online", url: "https://random-store.example/gun" },
  ];

  for (const sample of blockedSamples) {
    const res = evaluateGarmentLocally(sample);
    assert.equal(res.status, "rejected", `expected rejected for: ${sample.title}`);
    assert.equal(res.allowed, false);
  }
});

test("garment guard avoids false positives on real fashion terms and enforces vision check on ambiguous items", () => {
  // "gunmetal" must NOT trip "\bgun\b"
  const watch = evaluateGarmentLocally({
    title: "Casio G-Shock Gunmetal Watch",
    url: "https://www.endclothing.com/watches/casio",
  });
  assert.equal(watch.status, "verified_local");
  assert.equal(watch.category, "accessories");

  // "combat boots" is real footwear
  const boots = evaluateGarmentLocally({
    title: "Rick Owens Leather Combat Boots",
    url: "https://www.ssense.com/en-fr/shoes/rick-owens-boots",
  });
  assert.equal(boots.status, "verified_local");
  assert.equal(boots.category, "shoes");

  // Contextual weapon word + fashion noun ("Top Gun Bomber Jacket") requires Vision AI verification
  const topGun = evaluateGarmentLocally({
    title: "Vintage Top Gun Leather Bomber Jacket",
    url: "https://www.grailed.com/listings/123",
  });
  assert.equal(topGun.status, "needs_vision");
  assert.equal(topGun.requireVisionStrict, true);
  assert.equal(topGun.category, "tops");

  // Unknown non-fashion site with random object fails closed unless Vision AI approves
  const randomObj = evaluateGarmentLocally({
    title: "Cool Vintage Lamp",
    url: "https://random-blog.example/lamp",
  });
  assert.equal(randomObj.status, "needs_vision");
  assert.equal(randomObj.allowed, false);
  assert.equal(randomObj.requireVisionStrict, true);

  // Cropped selection on an unknown page requires Vision AI verification
  const unknownCrop = evaluateGarmentLocally({
    title: "cropped garment",
    source: "crop",
    url: "https://reddit.com/r/pics/123",
  });
  assert.equal(unknownCrop.status, "needs_vision");
  assert.equal(unknownCrop.allowed, false);
  assert.equal(unknownCrop.requireVisionStrict, true);
});

test("verifyGarmentItem fails closed offline for guns & unknown objects while allowing verified fashion items", async () => {
  const gun = await verifyGarmentItem(
    { title: "Glock 19 9mm Pistol", url: "https://gunbroker.com/item/1" },
    { language: "fr" },
  );
  assert.equal(gun.allowed, false);
  assert.match(gun.message, /arme|sape/i);

  const randomPage = await verifyGarmentItem(
    { title: "Random Plastic Toy", url: "https://random-site.example/toy" },
    { language: "fr" },
  );
  assert.equal(randomPage.allowed, false);

  const sneaker = await verifyGarmentItem(
    {
      title: "Nike Air Max Goadome Low Black",
      url: "https://www.goat.com/sneakers/nike-air-max-goadome",
      availableSizes: ["US 8", "US 9", "US 10"],
    },
    { language: "fr" },
  );
  assert.equal(sneaker.allowed, true);
  assert.equal(sneaker.category, "shoes");

  assert.match(formatGarmentRejectionMessage("prohibited_weapon", "", "fr"), /sape/);
  assert.match(formatGarmentRejectionMessage("non_fashion", "handgun", "en"), /handgun/);
  assert.match(formatGarmentRejectionMessage("blocked_site", "", "ja"), /ファッション/);
  assert.match(formatGarmentRejectionMessage("prohibited_weapon", "", "ko"), /차단/);
  assert.match(formatGarmentRejectionMessage("blocked_site", "", "zh"), /服装/);
  assert.equal(classifyWardrobeCategory({ title: "Nike ダンク ロー スニーカー" }), "shoes");
  assert.equal(classifyWardrobeCategory({ title: "우영미 오버핏 자켓" }), "tops");
  assert.equal(classifyWardrobeCategory({ title: "Carhartt 工装裤" }), "bottoms");
});

test("klozt-proxy and SQL hardening migration enforce garment verification & categories server-side", () => {
  const proxySrc = readFileSync(
    new URL("../supabase/functions/klozt-proxy/index.ts", import.meta.url),
    "utf8",
  );
  assert.ok(proxySrc.includes('action === "verify-garment"'));
  assert.ok(proxySrc.includes("handleVerifyGarment"));
  assert.ok(proxySrc.includes("assertNoProhibitedGarmentText"));
  assert.ok(proxySrc.includes("ALLOWED_WARDROBE_CATEGORIES"));

  const sql = readFileSync(
    new URL("../supabase/migrations/20261209_klozt_security_hardening.sql", import.meta.url),
    "utf8",
  );
  assert.ok(/add column if not exists category text/i.test(sql));
  assert.ok(/vault_items_category_check/i.test(sql));
  assert.ok(/vault_items_no_weapons_check/i.test(sql));
  assert.ok(/vault_items_user_category_idx/i.test(sql));
});
