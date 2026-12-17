import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  applyWatchRunResult,
  createWatch,
  diffWatchFindings,
  getTotalUnreadDrops,
  isWatchDue,
  markWatchRead,
  MIN_WATCH_COOLDOWN_MS,
  normalizeWatchInterval,
  sanitizeWatch,
  VALID_WATCH_INTERVALS,
} from "../src/lib/watches.js";

test("createWatch and sanitizeWatch normalize fields, stores, and allowed intervals", () => {
  assert.equal(createWatch({ query: "   " }), null);
  const w = createWatch(
    {
      query: "  Carhartt Detroit Jacket ",
      size: " L ",
      maxPrice: "180",
      currency: "USD",
      stores: ["grailed", "vinted", "invalid-store", { id: "custom:shop.fr", label: "shop", searchUrlTemplate: "https://shop.fr/s?q={query}" }],
      intervalMinutes: 30,
    },
    1000,
  );
  assert.equal(w.query, "carhartt detroit jacket");
  assert.equal(w.size, "l");
  assert.equal(w.maxPrice, 180);
  assert.equal(w.currency, "usd");
  assert.equal(w.intervalMinutes, 30);
  assert.equal(w.active, true);
  assert.equal(w.stores.length, 3);
  assert.equal(normalizeWatchInterval(999), 120);
  assert.deepEqual(VALID_WATCH_INTERVALS, [30, 120, 360]);

  const sanitized = sanitizeWatch({ ...w, intervalMinutes: 45 });
  assert.equal(sanitized.intervalMinutes, 120);
});

test("isWatchDue enforces active flag, interval schedule, and cooldown", () => {
  const base = createWatch({ query: "salomon xt-6", intervalMinutes: 30 }, 1_000_000);
  assert.equal(isWatchDue(base, 1_000_000), true); // never run yet
  assert.equal(isWatchDue({ ...base, active: false }, 1_000_000), false);

  const ran = { ...base, lastRunAt: 1_000_000 };
  assert.equal(isWatchDue(ran, 1_000_000 + MIN_WATCH_COOLDOWN_MS - 1), false);
  assert.equal(isWatchDue(ran, 1_000_000 + 29 * 60_000), false);
  assert.equal(isWatchDue(ran, 1_000_000 + 30 * 60_000), true);
});

test("diffWatchFindings surfaces new drops and price drops without duplicate spam", () => {
  const watch = createWatch({
    id: "w_test",
    query: "salomon xt-6",
    size: "44",
    maxPrice: 150,
    currency: "eur",
    stores: ["vinted", "grailed"],
  }, 1000);

  const run1Items = [
    {
      title: "Salomon XT-6 Black",
      url: "https://vinted.fr/items/1",
      imageUrl: "https://vinted.fr/1.jpg",
      store: "vinted",
      priceText: "130€",
      priceValue: 130,
      currency: "eur",
      normalizedPrice: 130,
      sizeLabel: "eu 44",
    },
    {
      title: "Salomon XT-6 Too Expensive",
      url: "https://grailed.com/listings/2",
      imageUrl: "https://grailed.com/2.jpg",
      store: "grailed",
      priceText: "€210",
      priceValue: 210,
      currency: "eur",
      normalizedPrice: 210,
      sizeLabel: "eu 44",
    },
    {
      title: "Salomon XT-6 Wrong Size",
      url: "https://vinted.fr/items/3",
      imageUrl: "https://vinted.fr/3.jpg",
      store: "vinted",
      priceText: "120€",
      priceValue: 120,
      currency: "eur",
      normalizedPrice: 120,
      sizeLabel: "eu 41",
    },
  ];

  // run 1: only item 1 qualifies (under budget + matching size)
  const r1 = applyWatchRunResult(watch, { items: run1Items, now: 2000 });
  assert.equal(r1.newDrops.length, 1);
  assert.equal(r1.newDrops[0].kind, "new");
  assert.equal(r1.watch.unreadCount, 1);
  assert.equal(r1.watch.lowestPrice, 130);

  // run 2 with identical listings: ZERO spam
  const r2 = applyWatchRunResult(r1.watch, { items: run1Items, now: 3000 });
  assert.equal(r2.newDrops.length, 0);
  assert.equal(r2.watch.unreadCount, 1);

  // run 3 with price drop on item 1 (130 -> 110) + brand new item 4
  const run3Items = [
    { ...run1Items[0], priceText: "110€", priceValue: 110, normalizedPrice: 110 },
    {
      title: "Salomon XT-6 Vanilla",
      url: "https://grailed.com/listings/4",
      imageUrl: "https://grailed.com/4.jpg",
      store: "grailed",
      priceText: "$140",
      priceValue: 140,
      currency: "usd",
      normalizedPrice: 128.8,
      sizeLabel: "",
    },
  ];
  const r3 = applyWatchRunResult(r2.watch, { items: run3Items, now: 4000 });
  assert.equal(r3.newDrops.length, 2);
  const priceDrop = r3.newDrops.find((d) => d.url === "https://vinted.fr/items/1");
  assert.equal(priceDrop.kind, "price_drop");
  assert.equal(priceDrop.previousPrice, 130);
  assert.equal(priceDrop.priceDrop, 20);
  assert.equal(r3.watch.lowestPrice, 110);
  assert.equal(r3.watch.unreadCount, 3);
  assert.equal(r3.watch.drops.length, 2); // updated item 1 replaces older card instead of duplicating

  const cleared = markWatchRead(r3.watch);
  assert.equal(cleared.unreadCount, 0);
  assert.equal(getTotalUnreadDrops([r3.watch, cleared]), 3);
});

test("diffWatchFindings converts currencies when normalizedPrice is absent", () => {
  const watch = createWatch({ query: "dunk", maxPrice: 100, currency: "eur" }, 100);
  const { newDrops } = diffWatchFindings(
    watch,
    [{ title: "Nike Dunk", url: "https://grailed.com/1", priceValue: 100, currency: "usd" }],
    200,
  );
  assert.equal(newDrops.length, 1);
  assert.equal(newDrops[0].normalizedPrice, 92);
});

test("manifest.json declares alarms and notifications permissions for drop watches", () => {
  const manifest = JSON.parse(readFileSync(new URL("../manifest.json", import.meta.url), "utf8"));
  assert.equal(manifest.permissions.includes("alarms"), true);
  assert.equal(manifest.permissions.includes("notifications"), true);
});
