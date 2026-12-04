import assert from "node:assert/strict";
import test from "node:test";
import {
  DEFAULT_SETTINGS,
  formatShortcutFromEvent,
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

test("sanitizeSettings validates allowed enums and EN/FR translations share identical keys", () => {
  const clean = sanitizeSettings({ language: "fr", currency: "usd", sizeSystem: "uk", autoScan: true });
  assert.equal(clean.language, "fr");
  assert.equal(clean.currency, "usd");
  assert.equal(clean.sizeSystem, "uk");
  assert.equal(clean.autoScan, true);

  const fallback = sanitizeSettings({ language: "xx", currency: "btc", sizeSystem: "mars" });
  assert.deepEqual(fallback, DEFAULT_SETTINGS);

  const enKeys = Object.keys(TRANSLATIONS.en).sort();
  const frKeys = Object.keys(TRANSLATIONS.fr).sort();
  assert.deepEqual(frKeys, enKeys);
  assert.equal(t("fr", "nav.search"), "chercher");
  assert.equal(t("en", "nav.search"), "search");
});
