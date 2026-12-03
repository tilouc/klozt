import { createClient } from "@supabase/supabase-js";

const supabaseUrl = import.meta.env.VITE_SUPABASE_URL?.trim() || "";
const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY?.trim() || "";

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
  fitPreference: "regular",
  referenceImage: "",
};

const PROFILE_COLUMNS = "id, user_id, height, weight, base_avatar_url";
const VAULT_COLUMNS = "id, user_id, title, product_url, tryon_image_url, size";

function requireClient() {
  if (!supabase) {
    throw new Error("supabase is not configured. add VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY to .env.");
  }
  return supabase;
}

function mapProfileRow(row, fitPreference = "regular") {
  if (!row) return { ...DEFAULT_PROFILE, fitPreference };
  return {
    id: row.id ?? null,
    userId: row.user_id ?? null,
    heightCm: row.height == null ? "" : String(row.height),
    weightKg: row.weight == null ? "" : String(row.weight),
    fitPreference,
    referenceImage: row.base_avatar_url || "",
  };
}

function mapVaultRow(row) {
  return {
    id: row.id,
    userId: row.user_id,
    title: row.title || "untitled product",
    url: row.product_url || "",
    tryOnImageUrl: row.tryon_image_url || "",
    recommendedSize: row.size || "n/a",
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
  const { data, error } = await client
    .from("profiles")
    .select(PROFILE_COLUMNS)
    .eq("user_id", userId)
    .maybeSingle();

  if (error) throw new Error(error.message);
  return mapProfileRow(data);
}

export async function saveUserProfile(userId, profile) {
  const client = requireClient();
  const heightValue = profile?.heightCm === "" || profile?.heightCm == null ? null : Number(profile.heightCm);
  const weightValue = profile?.weightKg === "" || profile?.weightKg == null ? null : Number(profile.weightKg);

  const payload = {
    height: Number.isFinite(heightValue) ? heightValue : null,
    weight: Number.isFinite(weightValue) ? weightValue : null,
    base_avatar_url: typeof profile?.referenceImage === "string" && profile.referenceImage.trim()
      ? profile.referenceImage.trim()
      : null,
  };

  const { data: existing, error: lookupError } = await client
    .from("profiles")
    .select("id")
    .eq("user_id", userId)
    .maybeSingle();

  if (lookupError) throw new Error(lookupError.message);

  const query = existing
    ? client
        .from("profiles")
        .update(payload)
        .eq("user_id", userId)
        .select(PROFILE_COLUMNS)
        .single()
    : client
        .from("profiles")
        .insert({ user_id: userId, ...payload })
        .select(PROFILE_COLUMNS)
        .single();

  const { data, error } = await query;
  if (error) throw new Error(error.message);
  return mapProfileRow(data, profile?.fitPreference || "regular");
}

export async function fetchVaultItems(userId) {
  const client = requireClient();
  const { data, error } = await client
    .from("vault_items")
    .select(VAULT_COLUMNS)
    .eq("user_id", userId)
    .order("id", { ascending: false });

  if (error) throw new Error(error.message);
  return (data || []).map(mapVaultRow);
}

export async function insertVaultItem(userId, item) {
  const client = requireClient();
  const { data, error } = await client
    .from("vault_items")
    .insert({
      user_id: userId,
      title: item.title || "untitled product",
      product_url: item.url || "",
      tryon_image_url: item.tryOnImageUrl || "",
      size: item.recommendedSize || "n/a",
    })
    .select(VAULT_COLUMNS)
    .single();

  if (error) throw new Error(error.message);
  return mapVaultRow(data);
}

export async function deleteVaultItem(userId, itemId) {
  const client = requireClient();
  const { error } = await client
    .from("vault_items")
    .delete()
    .eq("id", itemId)
    .eq("user_id", userId);

  if (error) throw new Error(error.message);
}
