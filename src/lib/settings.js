// User settings, keyboard shortcut normalization/matching, and lightweight EN/FR i18n.
// Pure helpers stay DOM- and chrome-free so every rule is unit-tested directly.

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
  commands: { ...DEFAULT_COMMANDS },
};

export const VALID_LANGUAGES = new Set(["en", "fr"]);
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

export const TRANSLATIONS = {
  en: {
    "nav.scan": "scan",
    "nav.klozt": "klozt",
    "nav.search": "search",
    "nav.vault": "vault",
    "nav.profile": "profile",
    "nav.settings": "settings",

    "scan.scan": "scan",
    "scan.scanning": "scanning",
    "scan.pick": "pick",
    "scan.cancel": "cancel",
    "scan.autoScan": "auto-scan",
    "scan.reset": "reset",
    "scan.empty": "open a product page, then scan or pick.",
    "scan.pickHint": "click photo or drag · esc",
    "scan.sizing": "sizing",
    "scan.sizeChart": "size chart",
    "scan.pointGuide": "point guide",
    "scan.cached": "cached",
    "scan.tryOn": "try-on",
    "scan.generatingTryOn": "generating...",
    "scan.addAvatarInProfile": "add avatar",
    "scan.saveToVault": "add to wardrobe",
    "scan.saving": "adding...",
    "scan.saved": "in wardrobe",
    "scan.select": "select",
    "scan.selected": "selected",
    "scan.clear": "clear",
    "scan.view": "view →",
    "scan.stylistPick": "pick",
    "scan.stylistPicks": "picks",

    "klozt.empty": "add your avatar in settings.",
    "klozt.openProfile": "settings",
    "klozt.pick": "pick",
    "klozt.cancel": "cancel",
    "klozt.undo": "undo",
    "klozt.reset": "reset",
    "klozt.askStylist": "ask stylist...",
    "klozt.listening": "listening...",

    "search.placeholder": "chrome hearts long sleeve under 450",
    "search.max": "max",
    "search.search": "search",
    "search.stop": "stop",
    "search.addStorePlaceholder": "e.g. vinted.com",
    "search.add": "add",
    "search.tryOn": "try on",

    "vault.empty": "no pieces yet.",
    "vault.scanPiece": "scan",
    "vault.all": "all",
    "vault.saved": "saved",
    "vault.picks": "picks",

    "profile.height": "height (cm)",
    "profile.weight": "weight (kg)",
    "profile.shoe": "shoe",
    "profile.avatarPhoto": "avatar",
    "profile.avatarHint": "front-facing, full body.",
    "profile.uploadPhoto": "upload",
    "profile.replacePhoto": "replace",
    "profile.clear": "clear",
    "profile.saveProfile": "save",
    "profile.saving": "saving...",
    "profile.synced": "saved.",
    "profile.photoLoaded": "photo ready — save.",

    "settings.language": "language",
    "settings.currency": "currency",
    "settings.sizeSystem": "sizes",
    "settings.behavior": "scanner",
    "settings.commands": "commands",
    "settings.cmdScanPage": "scan",
    "settings.cmdPickGarment": "pick",
    "settings.pressKeys": "press keys...",
    "settings.modifierHint": "alt/ctrl + key · esc cancel · ⌫ off",
    "settings.singleKeyHint": "any key · esc cancel · ⌫ off",
    "settings.chromeShortcuts": "chrome shortcuts →",
    "settings.resetCommands": "reset",
    "settings.cache": "cache",
    "settings.clearCache": "clear cache",
    "settings.cacheCleared": "cleared.",
    "settings.cacheEmpty": "already empty.",
    "settings.off": "off",
  },
  fr: {
    "nav.scan": "scan",
    "nav.klozt": "klozt",
    "nav.search": "chercher",
    "nav.vault": "coffre",
    "nav.profile": "profil",
    "nav.settings": "réglages",

    "scan.scan": "scanner",
    "scan.scanning": "analyse...",
    "scan.pick": "choisir",
    "scan.cancel": "annuler",
    "scan.autoScan": "scan auto",
    "scan.reset": "effacer",
    "scan.empty": "ouvre une fiche produit, puis scanne ou choisis.",
    "scan.pickHint": "clique photo ou cadre · échap",
    "scan.sizing": "taille",
    "scan.sizeChart": "tailles",
    "scan.pointGuide": "voir le guide",
    "scan.cached": "en cache",
    "scan.tryOn": "essayage",
    "scan.generatingTryOn": "génération...",
    "scan.addAvatarInProfile": "ajouter avatar",
    "scan.saveToVault": "ajouter à la garde-robe",
    "scan.saving": "ajout...",
    "scan.saved": "ajouté",
    "scan.select": "choisir",
    "scan.selected": "sélectionné",
    "scan.clear": "effacer",
    "scan.view": "voir →",
    "scan.stylistPick": "sélection",
    "scan.stylistPicks": "sélections",

    "klozt.empty": "ajoute ton avatar dans réglages.",
    "klozt.openProfile": "réglages",
    "klozt.pick": "choisir",
    "klozt.cancel": "annuler",
    "klozt.undo": "retour",
    "klozt.reset": "effacer",
    "klozt.askStylist": "demander...",
    "klozt.listening": "écoute...",

    "search.placeholder": "chrome hearts long sleeve sous 450",
    "search.max": "max",
    "search.search": "chercher",
    "search.stop": "stop",
    "search.addStorePlaceholder": "ex. vinted.com",
    "search.add": "ajouter",
    "search.tryOn": "essayer",

    "vault.empty": "aucun article.",
    "vault.scanPiece": "scanner",
    "vault.all": "tout",
    "vault.saved": "enregistrés",
    "vault.picks": "sélections",

    "profile.height": "taille (cm)",
    "profile.weight": "poids (kg)",
    "profile.shoe": "pointure",
    "profile.avatarPhoto": "avatar",
    "profile.avatarHint": "de face, corps entier.",
    "profile.uploadPhoto": "importer",
    "profile.replacePhoto": "remplacer",
    "profile.clear": "effacer",
    "profile.saveProfile": "enregistrer",
    "profile.saving": "enregistrement...",
    "profile.synced": "enregistré.",
    "profile.photoLoaded": "photo prête — enregistrer.",

    "settings.language": "langue",
    "settings.currency": "devise",
    "settings.sizeSystem": "tailles",
    "settings.behavior": "scanner",
    "settings.commands": "commandes",
    "settings.cmdScanPage": "scanner",
    "settings.cmdPickGarment": "choisir",
    "settings.pressKeys": "touches...",
    "settings.modifierHint": "alt/ctrl + touche · échap · ⌫ off",
    "settings.singleKeyHint": "une touche · échap · ⌫ off",
    "settings.chromeShortcuts": "raccourcis chrome →",
    "settings.resetCommands": "réinitialiser",
    "settings.cache": "cache",
    "settings.clearCache": "vider le cache",
    "settings.cacheCleared": "vidé.",
    "settings.cacheEmpty": "déjà vide.",
    "settings.off": "off",
  },
};

export function t(language, key) {
  const dict = TRANSLATIONS[language] || TRANSLATIONS.en;
  return dict[key] ?? TRANSLATIONS.en[key] ?? key;
}
