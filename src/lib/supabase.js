import { createClient } from "@supabase/supabase-js";

const supabaseUrl = import.meta.env.VITE_SUPABASE_URL?.trim() || "";
const supabaseAnonKey =
  import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY?.trim()
  || import.meta.env.VITE_SUPABASE_ANON_KEY?.trim()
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
  shoeSizeEu: "",
  referenceImage: "",
};

const PROFILE_COLUMNS_CORE = "id, user_id, height, weight, base_avatar_url";
const PROFILE_COLUMNS_FULL = `${PROFILE_COLUMNS_CORE}, shoe_size_eu`;

const VAULT_COLUMNS_CORE = "id, user_id, title, product_url, tryon_image_url, size";
const VAULT_COLUMNS_SUGGESTION = `${VAULT_COLUMNS_CORE}, is_suggestion`;
const VAULT_COLUMNS_EXT = `${VAULT_COLUMNS_SUGGESTION}, garment_image_url, styling_note`;

const LOCAL_PROFILE_EXTRAS_PREFIX = "klozt:profile-extras:";
const LOCAL_VAULT_EXTRAS_PREFIX = "klozt:vault-extras:";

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

function requireClient() {
  if (!supabase) {
    throw new Error("supabase is not configured. add VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY to .env.");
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

  if (!row) {
    return {
      ...DEFAULT_PROFILE,
      userId: userId || null,
      shoeSizeEu,
    };
  }

  return {
    id: row.id ?? null,
    userId: row.user_id ?? userId ?? null,
    heightCm: row.height == null ? "" : String(row.height),
    weightKg: row.weight == null ? "" : String(row.weight),
    shoeSizeEu,
    referenceImage: row.base_avatar_url || "",
  };
}

function mapVaultRow(row, localExtrasMap = {}) {
  const local = localExtrasMap[String(row.id)] || {};
  const isSuggestion =
    typeof local.promotedToVault === "boolean" && local.promotedToVault
      ? false
      : Boolean(row.is_suggestion);

  return {
    id: row.id,
    userId: row.user_id,
    title: row.title || "untitled product",
    url: row.product_url || "",
    tryOnImageUrl: row.tryon_image_url || "",
    garmentImageUrl: row.garment_image_url || local.garmentImageUrl || "",
    recommendedSize: row.size || "n/a",
    isSuggestion,
    stylingNote: row.styling_note || local.stylingNote || "",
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

export async function fetchUserProfile(userId) {
  const client = requireClient();

  let response = await client
    .from("profiles")
    .select(PROFILE_COLUMNS_FULL)
    .eq("user_id", userId)
    .maybeSingle();

  if (response.error && isMissingColumnError(response.error)) {
    response = await client
      .from("profiles")
      .select(PROFILE_COLUMNS_CORE)
      .eq("user_id", userId)
      .maybeSingle();
  }

  if (response.error) throw new Error(response.error.message);
  return mapProfileRow(response.data, userId);
}

export async function saveUserProfile(userId, profile) {
  const client = requireClient();
  const heightValue = profile?.heightCm === "" || profile?.heightCm == null ? null : Number(profile.heightCm);
  const weightValue = profile?.weightKg === "" || profile?.weightKg == null ? null : Number(profile.weightKg);
  const shoeSizeEu = typeof profile?.shoeSizeEu === "string"
    ? profile.shoeSizeEu.trim().slice(0, 12)
    : (profile?.shoeSizeEu != null ? String(profile.shoeSizeEu).trim().slice(0, 12) : "");

  saveLocalProfileExtras(userId, { shoeSizeEu });

  const corePayload = {
    height: Number.isFinite(heightValue) ? heightValue : null,
    weight: Number.isFinite(weightValue) ? weightValue : null,
    base_avatar_url: typeof profile?.referenceImage === "string" && profile.referenceImage.trim()
      ? profile.referenceImage.trim()
      : null,
  };
  const fullPayload = {
    ...corePayload,
    shoe_size_eu: shoeSizeEu,
  };

  const { data: existing, error: lookupError } = await client
    .from("profiles")
    .select("id")
    .eq("user_id", userId)
    .maybeSingle();

  if (lookupError) throw new Error(lookupError.message);

  const runSave = (payload, columns) => (
    existing
      ? client.from("profiles").update(payload).eq("user_id", userId).select(columns).single()
      : client.from("profiles").insert({ user_id: userId, ...payload }).select(columns).single()
  );

  let response = await runSave(fullPayload, PROFILE_COLUMNS_FULL);
  if (response.error && isMissingColumnError(response.error)) {
    response = await runSave(corePayload, PROFILE_COLUMNS_CORE);
  }

  if (response.error) throw new Error(response.error.message);
  return mapProfileRow(response.data, userId, { shoeSizeEu });
}

export async function fetchVaultItems(userId) {
  const client = requireClient();

  let response = await client
    .from("vault_items")
    .select(VAULT_COLUMNS_EXT)
    .eq("user_id", userId)
    .order("id", { ascending: false });

  if (response.error && isMissingColumnError(response.error)) {
    response = await client
      .from("vault_items")
      .select(VAULT_COLUMNS_SUGGESTION)
      .eq("user_id", userId)
      .order("id", { ascending: false });
  }

  if (response.error && isMissingColumnError(response.error)) {
    response = await client
      .from("vault_items")
      .select(VAULT_COLUMNS_CORE)
      .eq("user_id", userId)
      .order("id", { ascending: false });
  }

  if (response.error) throw new Error(response.error.message);
  const localExtras = readLocalVaultExtras(userId);
  return (response.data || []).map((row) => mapVaultRow(row, localExtras));
}

export async function insertVaultItem(userId, item) {
  const client = requireClient();
  const garmentImageUrl = typeof item.garmentImageUrl === "string" ? item.garmentImageUrl.trim() : "";
  const stylingNote = typeof item.stylingNote === "string" ? item.stylingNote.trim() : "";

  const corePayload = {
    user_id: userId,
    title: item.title || "untitled product",
    product_url: item.url || "",
    tryon_image_url: item.tryOnImageUrl || garmentImageUrl || "",
    size: item.recommendedSize || "n/a",
  };
  const extPayload = {
    ...corePayload,
    garment_image_url: garmentImageUrl || null,
    styling_note: stylingNote || null,
    is_suggestion: Boolean(item.isSuggestion),
  };

  let response = await client
    .from("vault_items")
    .insert(extPayload)
    .select(VAULT_COLUMNS_EXT)
    .single();

  if (response.error && isMissingColumnError(response.error)) {
    response = await client
      .from("vault_items")
      .insert(corePayload)
      .select(VAULT_COLUMNS_CORE)
      .single();
  }

  if (response.error) throw new Error(response.error.message);

  if (garmentImageUrl || stylingNote) {
    saveLocalVaultItemExtras(userId, response.data.id, {
      ...(garmentImageUrl ? { garmentImageUrl } : {}),
      ...(stylingNote ? { stylingNote } : {}),
    });
  }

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
