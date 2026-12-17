// User settings, keyboard shortcut normalization/matching, and 9-language i18n re-exports.
// Pure helpers stay DOM- and chrome-free so every rule is unit-tested directly.

import {
  LANGUAGES,
  languagePromptName,
  t,
  TRANSLATIONS,
  VALID_LANGUAGES,
} from "./i18n.js";

export { LANGUAGES, languagePromptName, t, TRANSLATIONS, VALID_LANGUAGES };

export const SETTINGS_STORAGE_KEY = "klozt:settings";

export const DEFAULT_COMMANDS = {
  scanPage: "alt+shift+k",
  pickGarment: "alt+shift+g",
};

export const DEFAULT_SETTINGS = {
  language: "en",
  currency: "eur",
  sizeSystem: "eu",
  autoScan: false,
  pageTrigger: false,
  commands: { ...DEFAULT_COMMANDS },
};

export const VALID_CURRENCIES = new Set(["eur", "usd", "gbp"]);
export const VALID_SIZE_SYSTEMS = new Set(["eu", "us", "uk"]);

export const CURRENCY_SYMBOLS = {
  eur: "€",
  usd: "$",
  gbp: "£",
};

const MODIFIER_KEYS = new Set(["alt", "control", "ctrl", "shift", "meta", "os", "cmd", "command"]);

const SPECIAL_KEY_NAMES = {
  " ": "space",
  spacebar: "space",
  arrowup: "up",
  arrowdown: "down",
  arrowleft: "left",
  arrowright: "right",
  escape: "esc",
  return: "enter",
};

/**
 * Normalizes a shortcut string such as "Alt+Shift+K", "ctrl + k", "Tab", or "off".
 */
export function normalizeShortcutString(raw, fallback = "off") {
  if (raw === undefined || raw === null) return fallback;
  const cleaned = String(raw).trim().toLowerCase();
  if (!cleaned) return fallback;
  if (cleaned === "off" || cleaned === "none") return "off";

  const tokens = cleaned
    .split("+")
    .map((part) => part.trim())
    .filter(Boolean);
  if (!tokens.length) return fallback;

  let ctrl = false;
  let alt = false;
  let shift = false;
  let meta = false;
  let mainKey = "";

  for (const token of tokens) {
    if (token === "ctrl" || token === "control") ctrl = true;
    else if (token === "alt" || token === "option") alt = true;
    else if (token === "shift") shift = true;
    else if (token === "meta" || token === "cmd" || token === "command" || token === "super") meta = true;
    else {
      mainKey = SPECIAL_KEY_NAMES[token] || token;
    }
  }

  if (!mainKey) return fallback;

  const parts = [];
  if (ctrl) parts.push("ctrl");
  if (alt) parts.push("alt");
  if (shift) parts.push("shift");
  if (meta) parts.push("meta");
  parts.push(mainKey);
  return parts.join("+");
}

function extractMainKeyFromEvent(event) {
  // Prefer physical Key*/Digit* codes when Alt/Meta alters characters (e.g. macOS Option+K -> "˚")
  const code = String(event?.code || "");
  if (/^Key([A-Z])$/.test(code)) {
    return code.slice(3).toLowerCase();
  }
  if (/^Digit([0-9])$/.test(code)) {
    return code.slice(5);
  }
  const rawKey = String(event?.key || "").toLowerCase();
  if (!rawKey || MODIFIER_KEYS.has(rawKey)) return "";
  return SPECIAL_KEY_NAMES[rawKey] || rawKey;
}

/**
 * Converts a KeyboardEvent into a normalized shortcut binding.
 * Returns { action: "cancel" | "clear" | "ignore" | "set", value?: string }.
 */
export function formatShortcutFromEvent(event, { requireModifier = true } = {}) {
  const rawKey = String(event?.key || "").toLowerCase();
  if (!rawKey) return { action: "ignore" };
  if (rawKey === "escape") return { action: "cancel" };
  if (
    (rawKey === "backspace" || rawKey === "delete")
    && !event.ctrlKey
    && !event.altKey
    && !event.metaKey
    && !event.shiftKey
  ) {
    return { action: "clear", value: "off" };
  }
  if (MODIFIER_KEYS.has(rawKey)) return { action: "ignore" };

  const mainKey = extractMainKeyFromEvent(event);
  if (!mainKey) return { action: "ignore" };

  const hasPrimaryModifier = Boolean(event.ctrlKey || event.altKey || event.metaKey);
  if (requireModifier && !hasPrimaryModifier) {
    return { action: "ignore", reason: "modifier_required" };
  }

  const parts = [];
  if (event.ctrlKey) parts.push("ctrl");
  if (event.altKey) parts.push("alt");
  if (event.shiftKey) parts.push("shift");
  if (event.metaKey) parts.push("meta");
  parts.push(mainKey);

  return { action: "set", value: parts.join("+") };
}

/**
 * Returns true if a KeyboardEvent matches a normalized shortcut string.
 */
export function matchesShortcutEvent(event, binding) {
  const normalized = normalizeShortcutString(binding, "off");
  if (!normalized || normalized === "off") return false;

  const parts = normalized.split("+");
  const expectedKey = parts[parts.length - 1];
  const expectedCtrl = parts.includes("ctrl");
  const expectedAlt = parts.includes("alt");
  const expectedShift = parts.includes("shift");
  const expectedMeta = parts.includes("meta");

  if (Boolean(event?.ctrlKey) !== expectedCtrl) return false;
  if (Boolean(event?.altKey) !== expectedAlt) return false;
  if (Boolean(event?.shiftKey) !== expectedShift) return false;
  if (Boolean(event?.metaKey) !== expectedMeta) return false;

  return extractMainKeyFromEvent(event) === expectedKey;
}

export function sanitizeSettings(raw) {
  const src = raw && typeof raw === "object" ? raw : {};
  const rawCmds = src.commands && typeof src.commands === "object" ? src.commands : {};
  return {
    language: VALID_LANGUAGES.has(src.language) ? src.language : DEFAULT_SETTINGS.language,
    currency: VALID_CURRENCIES.has(src.currency) ? src.currency : DEFAULT_SETTINGS.currency,
    sizeSystem: VALID_SIZE_SYSTEMS.has(src.sizeSystem) ? src.sizeSystem : DEFAULT_SETTINGS.sizeSystem,
    autoScan: typeof src.autoScan === "boolean" ? src.autoScan : DEFAULT_SETTINGS.autoScan,
    pageTrigger: typeof src.pageTrigger === "boolean" ? src.pageTrigger : DEFAULT_SETTINGS.pageTrigger,
    commands: {
      scanPage: normalizeShortcutString(rawCmds.scanPage, DEFAULT_COMMANDS.scanPage),
      pickGarment: normalizeShortcutString(rawCmds.pickGarment, DEFAULT_COMMANDS.pickGarment),
    },
  };
}

export function loadSettings() {
  try {
    const raw = localStorage.getItem(SETTINGS_STORAGE_KEY);
    if (raw) {
      return sanitizeSettings(JSON.parse(raw));
    }
    // Migrate legacy standalone scan toggle once
    const legacyAutoScan = localStorage.getItem("klozt-autofill") ?? localStorage.getItem("klozt:auto-scan");
    return sanitizeSettings({
      autoScan: legacyAutoScan === "true" || legacyAutoScan === "1",
    });
  } catch {
    return sanitizeSettings(null);
  }
}

export function persistSettings(nextSettings) {
  const clean = sanitizeSettings(nextSettings);
  try {
    localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(clean));
    localStorage.setItem("klozt:auto-scan", clean.autoScan ? "1" : "0");
  } catch {
    // ignore storage quota errors
  }
  try {
    if (typeof chrome !== "undefined" && chrome.storage?.local) {
      chrome.storage.local.set({ [SETTINGS_STORAGE_KEY]: clean });
    }
  } catch {
    // ignore extension storage errors
  }
  return clean;
}
