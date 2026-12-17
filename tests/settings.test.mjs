import assert from "node:assert/strict";
import test from "node:test";
import {
  DEFAULT_SETTINGS,
  formatShortcutFromEvent,
  LANGUAGES,
  matchesShortcutEvent,
  normalizeShortcutString,
  sanitizeSettings,
  t,
  TRANSLATIONS,
} from "../src/lib/settings.js";

test("normalizeShortcutString canonicalizes modifiers, special keys, and off state", () => {
  assert.equal(normalizeShortcutString("Alt+Shift+K"), "alt+shift+k");
  assert.equal(normalizeShortcutString("SHIFT + Control + g"), "ctrl+shift+g");
  assert.equal(normalizeShortcutString("Tab"), "tab");
  assert.equal(normalizeShortcutString("off", "alt+shift+k"), "off");
  assert.equal(normalizeShortcutString("", "alt+shift+k"), "alt+shift+k");
  assert.equal(normalizeShortcutString(undefined, "tab"), "tab");
});

test("formatShortcutFromEvent enforces modifier when required, uses physical code, and supports cancel/clear", () => {
  assert.deepEqual(
    formatShortcutFromEvent({ key: "k", code: "KeyK", altKey: false, ctrlKey: false, metaKey: false, shiftKey: false }, { requireModifier: true }),
    { action: "ignore", reason: "modifier_required" },
  );
  // macOS Option+K produces "˚" in event.key, physical code KeyK must still resolve to "k"
  assert.deepEqual(
    formatShortcutFromEvent({ key: "˚", code: "KeyK", altKey: true, shiftKey: true, ctrlKey: false, metaKey: false }, { requireModifier: true }),
    { action: "set", value: "alt+shift+k" },
  );
  assert.deepEqual(
    formatShortcutFromEvent({ key: "Tab", code: "Tab", altKey: false, shiftKey: false, ctrlKey: false, metaKey: false }, { requireModifier: false }),
    { action: "set", value: "tab" },
  );
  assert.deepEqual(
    formatShortcutFromEvent({ key: "Backspace", code: "Backspace" }, { requireModifier: true }),
    { action: "clear", value: "off" },
  );
  assert.deepEqual(
    formatShortcutFromEvent({ key: "Escape", code: "Escape" }, { requireModifier: true }),
    { action: "cancel" },
  );
});

test("matchesShortcutEvent matches exact modifier + key combos and rejects disabled bindings", () => {
  const evt = { key: "˚", code: "KeyK", altKey: true, shiftKey: true, ctrlKey: false, metaKey: false };
  assert.equal(matchesShortcutEvent(evt, "alt+shift+k"), true);
  assert.equal(matchesShortcutEvent(evt, "alt+k"), false);
  assert.equal(matchesShortcutEvent(evt, "off"), false);
});

test("sanitizeSettings validates all 9 fashion languages and all locales share identical humanized keys", () => {
  const expectedLangs = ["en", "fr", "es", "de", "it", "pt", "ja", "ko", "zh"];
  assert.deepEqual(LANGUAGES.map((l) => l.id), expectedLangs);

  for (const lang of expectedLangs) {
    const clean = sanitizeSettings({ language: lang, currency: "usd", sizeSystem: "uk", autoScan: true, pageTrigger: true });
    assert.equal(clean.language, lang);
    assert.equal(clean.currency, "usd");
    assert.equal(clean.sizeSystem, "uk");
    assert.equal(clean.autoScan, true);
    assert.equal(clean.pageTrigger, true);
  }

  const fallback = sanitizeSettings({ language: "xx", currency: "btc", sizeSystem: "mars" });
  assert.deepEqual(fallback, DEFAULT_SETTINGS);

  const enKeys = Object.keys(TRANSLATIONS.en).sort();
  for (const lang of expectedLangs) {
    const dict = TRANSLATIONS[lang];
    assert.ok(dict, `missing dictionary for ${lang}`);
    assert.deepEqual(Object.keys(dict).sort(), enKeys, `key mismatch for ${lang}`);
    for (const [key, value] of Object.entries(dict)) {
      assert.equal(typeof value, "string", `${lang}.${key} must be string`);
      assert.ok(value.trim().length > 0, `${lang}.${key} must be non-empty`);
      assert.equal(value.includes("—"), false, `${lang}.${key} should not contain em-dash AI slop`);
    }
  }

  assert.equal(t("fr", "nav.search"), "chercher");
  assert.equal(t("en", "nav.search"), "search");
  assert.equal(t("ja", "nav.search"), "探す");
  assert.equal(t("ko", "cat.shoes"), "신발");
  assert.equal(t("zh", "scan.recommendedSize"), "推荐尺码");
  assert.equal(t("en", "search.resultsCount", { count: 14 }), "14 found.");
  assert.equal(t("fr", "klozt.tryingOnStep", { step: 2, total: 3 }), "essayage 2/3...");
});
