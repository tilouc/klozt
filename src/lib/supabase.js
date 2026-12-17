import { createClient } from "@supabase/supabase-js";
import { DEFAULT_FIT_PREFERENCE, normalizeFitPreference } from "./fit-engine.js";
import {
  classifyWardrobeCategory,
  evaluateGarmentLocally,
  normalizeWardrobeCategory,
} from "./garment-guard.js";
import { safeExternalHttpUrl, safeStoredImageUrl } from "./url-safety.js";

const supabaseUrl = import.meta.env?.VITE_SUPABASE_URL?.trim() || "";
const supabaseAnonKey =
  import.meta.env?.VITE_SUPABASE_PUBLISHABLE_KEY?.trim()
  || import.meta.env?.VITE_SUPABASE_ANON_KEY?.trim()
  || "";

export const isSupabaseConfigured = Boolean(supabaseUrl && supabaseAnonKey);

export const supabase = isSupabaseConfigured
  ? createClient(supabaseUrl, supabaseAnonKey, {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: false,
      },
    })
  : null;

export const DEFAULT_PROFILE = {
  id: null,
  userId: null,
  heightCm: "",
  weightKg: "",
  footLengthCm: "",
  shoeSizeEu: "",
  fitPreference: DEFAULT_FIT_PREFERENCE,
  referenceImage: "",
};

const PROFILE_COLUMNS_CORE = "id, user_id, height, weight, base_avatar_url";
const PROFILE_COLUMNS_FULL = `${PROFILE_COLUMNS_CORE}, shoe_size_eu`;
const PROFILE_COLUMNS_EXT = `${PROFILE_COLUMNS_FULL}, fit_preference, foot_length_cm`;

const VAULT_COLUMNS_CORE = "id, user_id, title, product_url, tryon_image_url, size";
const VAULT_COLUMNS_SUGGESTION = `${VAULT_COLUMNS_CORE}, is_suggestion`;
const VAULT_COLUMNS_LEGACY_EXT = `${VAULT_COLUMNS_SUGGESTION}, garment_image_url, styling_note`;
const VAULT_COLUMNS_EXT = `${VAULT_COLUMNS_LEGACY_EXT}, category`;

const LOCAL_PROFILE_EXTRAS_PREFIX = "klozt:profile-extras:";
const LOCAL_VAULT_EXTRAS_PREFIX = "klozt:vault-extras:";
const LOCAL_PROFILE_SNAPSHOT_PREFIX = "klozt:profile-snap:";
const LOCAL_VAULT_SNAPSHOT_PREFIX = "klozt:vault-snap:";
const SCHEMA_TIER_STORAGE_KEY = "klozt:schema-tiers";
const PROFILE_MEM_TTL_MS = 30_000;

// Sticky schema-capability discovery: avoids repeating 2-3 failing HTTP 400 fallback
// probes on every read/write when an optional migration column isn't present yet.
const PROFILE_TIERS = [PROFILE_COLUMNS_EXT, PROFILE_COLUMNS_FULL, PROFILE_COLUMNS_CORE];
const VAULT_READ_TIERS = [VAULT_COLUMNS_EXT, VAULT_COLUMNS_LEGACY_EXT, VAULT_COLUMNS_SUGGESTION, VAULT_COLUMNS_CORE];
const VAULT_WRITE_TIERS = [VAULT_COLUMNS_EXT, VAULT_COLUMNS_LEGACY_EXT, VAULT_COLUMNS_CORE];

let cachedSchemaTiers = null;
const profileMemCache = new Map();
const profileInFlight = new Map();

function readSchemaTiers() {
  if (cachedSchemaTiers) return cachedSchemaTiers;
  try {
    const raw = typeof sessionStorage !== "undefined" ? sessionStorage.getItem(SCHEMA_TIER_STORAGE_KEY) : null;
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === "object") {
        cachedSchemaTiers = {
          profile: Number.isInteger(parsed.profile) ? parsed.profile : 0,
          vaultRead: Number.isInteger(parsed.vaultRead) ? parsed.vaultRead : 0,
          vaultWrite: Number.isInteger(parsed.vaultWrite) ? parsed.vaultWrite : 0,
        };
        return cachedSchemaTiers;
      }
    }
  } catch {
    // ignore storage errors
  }
  cachedSchemaTiers = { profile: 0, vaultRead: 0, vaultWrite: 0 };
  return cachedSchemaTiers;
}

function setSchemaTier(kind, tierIndex) {
  const tiers = readSchemaTiers();
  if (tiers[kind] === tierIndex) return;
  tiers[kind] = tierIndex;
  try {
    if (typeof sessionStorage !== "undefined") {
      sessionStorage.setItem(SCHEMA_TIER_STORAGE_KEY, JSON.stringify(tiers));
    }
  } catch {
    // ignore storage errors
  }
}

export function readCachedProfileSnapshot(userId) {
  if (!userId) return null;
  const mem = profileMemCache.get(userId);
  if (mem?.value) return mem.value;
  const snap = readLocalJson(`${LOCAL_PROFILE_SNAPSHOT_PREFIX}${userId}`, null);
  if (!snap || typeof snap !== "object") return null;
  return {
    ...DEFAULT_PROFILE,
    ...snap,
    userId,
    fitPreference: normalizeFitPreference(snap.fitPreference),
    referenceImage: safeStoredImageUrl(snap.referenceImage || ""),
  };
}

function writeCachedProfileSnapshot(userId, profile) {
  if (!userId || !profile) return;
  profileMemCache.set(userId, { value: profile, at: Date.now() });
  writeLocalJson(`${LOCAL_PROFILE_SNAPSHOT_PREFIX}${userId}`, {
    id: profile.id ?? null,
    heightCm: profile.heightCm || "",
    weightKg: profile.weightKg || "",
    footLengthCm: profile.footLengthCm || "",
    shoeSizeEu: profile.shoeSizeEu || "",
    fitPreference: profile.fitPreference || DEFAULT_FIT_PREFERENCE,
    // Keep only compact URLs in localStorage snapshot (avoid bloating quota with huge data URLs)
    referenceImage:
      typeof profile.referenceImage === "string" && profile.referenceImage.length <= 180_000
        ? profile.referenceImage
        : "",
  });
}

export function readCachedVaultSnapshot(userId) {
  if (!userId) return null;
  try {
    const raw = localStorage.getItem(`${LOCAL_VAULT_SNAPSHOT_PREFIX}${userId}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return null;
    return parsed.slice(0, 80).map((item) => ({
      ...item,
      url: safeExternalHttpUrl(item.url || ""),
      tryOnImageUrl: safeStoredImageUrl(item.tryOnImageUrl || ""),
      garmentImageUrl: safeStoredImageUrl(item.garmentImageUrl || ""),
      category: normalizeWardrobeCategory(item.category) || classifyWardrobeCategory(item, "tops"),
    }));
  } catch {
    return null;
  }
}

export function writeCachedVaultSnapshot(userId, items) {
  if (!userId || !Array.isArray(items)) return;
  try {
    const compact = items.slice(0, 60).map((item) => ({
      id: item.id,
      userId: item.userId,
      title: item.title,
      url: item.url,
      tryOnImageUrl: typeof item.tryOnImageUrl === "string" && item.tryOnImageUrl.length <= 4096 ? item.tryOnImageUrl : "",
      garmentImageUrl: typeof item.garmentImageUrl === "string" && item.garmentImageUrl.length <= 4096 ? item.garmentImageUrl : "",
      recommendedSize: item.recommendedSize,
      category: item.category,
      isSuggestion: Boolean(item.isSuggestion),
      stylingNote: item.stylingNote || "",
    }));
    localStorage.setItem(`${LOCAL_VAULT_SNAPSHOT_PREFIX}${userId}`, JSON.stringify(compact));
  } catch {
    // ignore storage quota errors
  }
}

function isMissingColumnError(error) {
  if (!error) return false;
  const code = String(error.code || "");
  const message = String(error.message || "").toLowerCase();
  return (
    code === "42703"
    || code === "PGRST204"
    || message.includes("column")
    || message.includes("schema cache")
  );
}

function readLocalJson(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? parsed : fallback;
  } catch {
    return fallback;
  }
}

function writeLocalJson(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // ignore local quota errors
  }
}

function readLocalProfileExtras(userId) {
  if (!userId) return {};
  return readLocalJson(`${LOCAL_PROFILE_EXTRAS_PREFIX}${userId}`, {});
}

function saveLocalProfileExtras(userId, patch) {
  if (!userId) return;
  const prev = readLocalProfileExtras(userId);
  writeLocalJson(`${LOCAL_PROFILE_EXTRAS_PREFIX}${userId}`, { ...prev, ...patch });
}

function readLocalVaultExtras(userId) {
  if (!userId) return {};
  return readLocalJson(`${LOCAL_VAULT_EXTRAS_PREFIX}${userId}`, {});
}

function saveLocalVaultItemExtras(userId, itemId, patch) {
  if (!userId || itemId == null) return;
  const all = readLocalVaultExtras(userId);
  const key = String(itemId);
  all[key] = { ...(all[key] || {}), ...patch };
  writeLocalJson(`${LOCAL_VAULT_EXTRAS_PREFIX}${userId}`, all);
}

function removeLocalVaultItemExtras(userId, itemId) {
  if (!userId || itemId == null) return;
  const all = readLocalVaultExtras(userId);
  delete all[String(itemId)];
  writeLocalJson(`${LOCAL_VAULT_EXTRAS_PREFIX}${userId}`, all);
}

export function clearLocalUserCaches(userId) {
  if (!userId) return;
  profileMemCache.delete(userId);
  profileInFlight.delete(userId);
  if (typeof localStorage === "undefined") return;
  try {
    localStorage.removeItem(`${LOCAL_PROFILE_EXTRAS_PREFIX}${userId}`);
    localStorage.removeItem(`${LOCAL_VAULT_EXTRAS_PREFIX}${userId}`);
    localStorage.removeItem(`${LOCAL_PROFILE_SNAPSHOT_PREFIX}${userId}`);
    localStorage.removeItem(`${LOCAL_VAULT_SNAPSHOT_PREFIX}${userId}`);
  } catch {
    // ignore storage errors
  }
}

function requireClient() {
  if (!supabase) {
    throw new Error("supabase is not configured. add VITE_SUPABASE_URL and VITE_SUPABASE_PUBLISHABLE_KEY to .env.");
  }
  return supabase;
}

function mapProfileRow(row, userId, fallbackOverrides = {}) {
  const localExtras = readLocalProfileExtras(userId || row?.user_id);
  const shoeSizeEu =
    typeof row?.shoe_size_eu === "string" && row.shoe_size_eu.trim()
      ? row.shoe_size_eu.trim()
      : (typeof fallbackOverrides.shoeSizeEu === "string"
          ? fallbackOverrides.shoeSizeEu
          : (localExtras.shoeSizeEu || ""));
  const fitPreference = normalizeFitPreference(
    fallbackOverrides.fitPreference ?? row?.fit_preference ?? localExtras.fitPreference,
  );
  const footLengthCm =
    row?.foot_length_cm != null && Number.isFinite(Number(row.foot_length_cm))
      ? String(row.foot_length_cm)
      : (typeof fallbackOverrides.footLengthCm === "string"
          ? fallbackOverrides.footLengthCm
          : (localExtras.footLengthCm || ""));

  if (!row) {
    return {
      ...DEFAULT_PROFILE,
      userId: userId || null,
      footLengthCm,
      shoeSizeEu,
      fitPreference,
    };
  }

  return {
    id: row.id ?? null,
    userId: row.user_id ?? userId ?? null,
    heightCm: row.height == null ? "" : String(row.height),
    weightKg: row.weight == null ? "" : String(row.weight),
    footLengthCm,
    shoeSizeEu,
    fitPreference,
    referenceImage: safeStoredImageUrl(row.base_avatar_url || ""),
  };
}

function mapVaultRow(row, localExtrasMap = {}) {
  const local = localExtrasMap[String(row.id)] || {};
  const isSuggestion =
    typeof local.promotedToVault === "boolean" && local.promotedToVault
      ? false
      : Boolean(row.is_suggestion);

  const title = String(row.title || "untitled product").slice(0, 300);
  const url = safeExternalHttpUrl(row.product_url || "");
  const category =
    normalizeWardrobeCategory(row.category)
    || normalizeWardrobeCategory(local.category)
    || classifyWardrobeCategory({ title, url }, "tops");

  return {
    id: row.id,
    userId: row.user_id,
    title,
    url,
    tryOnImageUrl: safeStoredImageUrl(row.tryon_image_url || ""),
    garmentImageUrl: safeStoredImageUrl(row.garment_image_url || local.garmentImageUrl || ""),
    recommendedSize: String(row.size || "n/a").slice(0, 64),
    category,
    isSuggestion,
    stylingNote: String(row.styling_note || local.stylingNote || "").slice(0, 500),
  };
}

export async function ensureAnonymousSession() {
  const client = requireClient();
  const { data: existing, error: sessionError } = await client.auth.getSession();
  if (sessionError) throw new Error(sessionError.message);
  if (existing?.session) return existing.session;

  const { data: anonData, error: anonError } = await client.auth.signInAnonymously();
  if (anonError) throw new Error(anonError.message);
  if (!anonData?.session) {
    throw new Error("anonymous sign-in did not return a session. enable anonymous sign-ins in supabase auth settings.");
  }
  return anonData.session;
}

export async function fetchUserProfile(userId, { force = false } = {}) {
  const client = requireClient();

  if (!force) {
    const mem = profileMemCache.get(userId);
    if (mem && Date.now() - mem.at < PROFILE_MEM_TTL_MS) {
      return mem.value;
    }
    if (profileInFlight.has(userId)) {
      return profileInFlight.get(userId);
    }
  }

  const run = (async () => {
    const startTier = Math.max(0, Math.min(PROFILE_TIERS.length - 1, readSchemaTiers().profile));
    let response = null;
    for (let tier = startTier; tier < PROFILE_TIERS.length; tier += 1) {
      response = await client
        .from("profiles")
        .select(PROFILE_TIERS[tier])
        .eq("user_id", userId)
        .maybeSingle();
      if (!response.error) {
        setSchemaTier("profile", tier);
        break;
      }
      if (!isMissingColumnError(response.error)) break;
    }

    if (response?.error) throw new Error(response.error.message);
    const mapped = mapProfileRow(response?.data, userId);
    writeCachedProfileSnapshot(userId, mapped);
    return mapped;
  })();

  profileInFlight.set(userId, run);
  try {
    return await run;
  } finally {
    if (profileInFlight.get(userId) === run) {
      profileInFlight.delete(userId);
    }
  }
}

export async function saveUserProfile(userId, profile) {
  const client = requireClient();
  const rawHeight = profile?.heightCm === "" || profile?.heightCm == null ? null : Number(profile.heightCm);
  const rawWeight = profile?.weightKg === "" || profile?.weightKg == null ? null : Number(profile.weightKg);
  const heightValue = rawHeight != null && Number.isFinite(rawHeight) && rawHeight >= 50 && rawHeight <= 280 ? rawHeight : null;
  const weightValue = rawWeight != null && Number.isFinite(rawWeight) && rawWeight >= 20 && rawWeight <= 400 ? rawWeight : null;
  const shoeSizeEu = typeof profile?.shoeSizeEu === "string"
    ? profile.shoeSizeEu.trim().slice(0, 12)
    : (profile?.shoeSizeEu != null ? String(profile.shoeSizeEu).trim().slice(0, 12) : "");

  const footLengthRaw = profile?.footLengthCm === "" || profile?.footLengthCm == null
    ? ""
    : String(profile.footLengthCm).replace(",", ".").trim().slice(0, 8);
  const footLengthVal = footLengthRaw ? Number(footLengthRaw) : null;
  const footLengthCm = footLengthVal != null && Number.isFinite(footLengthVal) && footLengthVal >= 10 && footLengthVal <= 45
    ? String(footLengthVal)
    : "";
  const fitPreference = normalizeFitPreference(profile?.fitPreference);
  const safeAvatar = safeStoredImageUrl(typeof profile?.referenceImage === "string" ? profile.referenceImage.trim() : "");

  saveLocalProfileExtras(userId, { shoeSizeEu, footLengthCm, fitPreference });

  const corePayload = {
    height: heightValue,
    weight: weightValue,
    base_avatar_url: safeAvatar || null,
  };
  const fullPayload = {
    ...corePayload,
    shoe_size_eu: shoeSizeEu,
  };
  const extPayload = {
    ...fullPayload,
    fit_preference: fitPreference,
    foot_length_cm: footLengthCm ? Number(footLengthCm) : null,
  };
  const tierPayloads = [extPayload, fullPayload, corePayload];

  // Skip redundant SELECT id pre-flight when row id is already known
  let hasExistingRow = Boolean(profile?.id ?? profileMemCache.get(userId)?.value?.id);
  if (!hasExistingRow) {
    const { data: existing, error: lookupError } = await client
      .from("profiles")
      .select("id")
      .eq("user_id", userId)
      .maybeSingle();
    if (lookupError) throw new Error(lookupError.message);
    hasExistingRow = Boolean(existing);
  }

  const runSave = (payload, columns, useUpdate) => (
    useUpdate
      ? client.from("profiles").update(payload).eq("user_id", userId).select(columns).maybeSingle()
      : client.from("profiles").insert({ user_id: userId, ...payload }).select(columns).single()
  );

  const startTier = Math.max(0, Math.min(PROFILE_TIERS.length - 1, readSchemaTiers().profile));
  let response = null;
  for (let tier = startTier; tier < PROFILE_TIERS.length; tier += 1) {
    response = await runSave(tierPayloads[tier], PROFILE_TIERS[tier], hasExistingRow);
    // If cached row id was stale and update affected 0 rows, fall back cleanly to insert
    if (!response.error && hasExistingRow && !response.data) {
      hasExistingRow = false;
      response = await runSave(tierPayloads[tier], PROFILE_TIERS[tier], false);
    }
    if (!response.error) {
      setSchemaTier("profile", tier);
      break;
    }
    if (!isMissingColumnError(response.error)) break;
  }

  if (response?.error) throw new Error(response.error.message);
  const mapped = mapProfileRow(response?.data, userId, { shoeSizeEu, footLengthCm, fitPreference });
  writeCachedProfileSnapshot(userId, mapped);
  return mapped;
}

export async function fetchVaultItems(userId) {
  const client = requireClient();

  const startTier = Math.max(0, Math.min(VAULT_READ_TIERS.length - 1, readSchemaTiers().vaultRead));
  let response = null;
  for (let tier = startTier; tier < VAULT_READ_TIERS.length; tier += 1) {
    response = await client
      .from("vault_items")
      .select(VAULT_READ_TIERS[tier])
      .eq("user_id", userId)
      .order("id", { ascending: false });
    if (!response.error) {
      setSchemaTier("vaultRead", tier);
      break;
    }
    if (!isMissingColumnError(response.error)) break;
  }

  if (response?.error) throw new Error(response.error.message);
  const localExtras = readLocalVaultExtras(userId);
  const mapped = (response?.data || []).map((row) => mapVaultRow(row, localExtras));
  writeCachedVaultSnapshot(userId, mapped);
  return mapped;
}

export async function insertVaultItem(userId, item) {
  const client = requireClient();

  // Defense-in-depth gate: never allow prohibited weapons / non-fashion verticals into vault_items
  const localCheck = evaluateGarmentLocally(item);
  if (localCheck.status === "rejected") {
    throw new Error(localCheck.reason || "only wearable fashion items can be saved to klozt.");
  }

  const garmentImageUrl = safeStoredImageUrl(typeof item.garmentImageUrl === "string" ? item.garmentImageUrl.trim() : "");
  const tryOnImageUrl = safeStoredImageUrl(typeof item.tryOnImageUrl === "string" ? item.tryOnImageUrl.trim() : "");
  const productUrl = safeExternalHttpUrl(typeof item.url === "string" ? item.url.trim() : "");
  const title = String(item.title || "untitled product").trim().slice(0, 300) || "untitled product";
  const size = String(item.recommendedSize || "n/a").trim().slice(0, 64) || "n/a";
  const stylingNote = typeof item.stylingNote === "string" ? item.stylingNote.trim().slice(0, 500) : "";
  const category =
    normalizeWardrobeCategory(item.category)
    || classifyWardrobeCategory({ title, url: productUrl, category: item.category }, "tops");

  const corePayload = {
    user_id: userId,
    title,
    product_url: productUrl,
    tryon_image_url: tryOnImageUrl || garmentImageUrl || "",
    size,
  };
  const legacyExtPayload = {
    ...corePayload,
    garment_image_url: garmentImageUrl || null,
    styling_note: stylingNote || null,
    is_suggestion: Boolean(item.isSuggestion),
  };
  const extPayload = {
    ...legacyExtPayload,
    category,
  };

  const tierPayloads = [extPayload, legacyExtPayload, corePayload];
  const startTier = Math.max(0, Math.min(VAULT_WRITE_TIERS.length - 1, readSchemaTiers().vaultWrite));
  let response = null;
  for (let tier = startTier; tier < VAULT_WRITE_TIERS.length; tier += 1) {
    response = await client
      .from("vault_items")
      .insert(tierPayloads[tier])
      .select(VAULT_WRITE_TIERS[tier])
      .single();
    if (!response.error) {
      setSchemaTier("vaultWrite", tier);
      break;
    }
    if (!isMissingColumnError(response.error)) break;
  }

  if (response?.error) throw new Error(response.error.message);

  saveLocalVaultItemExtras(userId, response.data.id, {
    category,
    ...(garmentImageUrl ? { garmentImageUrl } : {}),
    ...(stylingNote ? { stylingNote } : {}),
  });

  return mapVaultRow(response.data, readLocalVaultExtras(userId));
}

export async function promoteVaultSuggestion(userId, itemId) {
  const client = requireClient();
  saveLocalVaultItemExtras(userId, itemId, { promotedToVault: true });

  const { error } = await client
    .from("vault_items")
    .update({ is_suggestion: false })
    .eq("id", itemId)
    .eq("user_id", userId);

  if (error && !isMissingColumnError(error)) {
    throw new Error(error.message);
  }
}

export async function deleteVaultItem(userId, itemId) {
  const client = requireClient();
  const { error } = await client
    .from("vault_items")
    .delete()
    .eq("id", itemId)
    .eq("user_id", userId);

  if (error) throw new Error(error.message);
  removeLocalVaultItemExtras(userId, itemId);
}
