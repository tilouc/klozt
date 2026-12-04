import { useCallback, useEffect, useMemo, useState } from "react";
import {
  DEFAULT_PROFILE,
  deleteVaultItem,
  ensureAnonymousSession,
  fetchUserProfile,
  fetchVaultItems,
  insertVaultItem,
  isSupabaseConfigured,
  promoteVaultSuggestion,
  saveUserProfile,
  supabase,
} from "../lib/supabase.js";

export function useAnonymousAuth() {
  const [session, setSession] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const initialize = useCallback(async () => {
    if (!isSupabaseConfigured || !supabase) {
      setLoading(false);
      return;
    }

    setLoading(true);
    setError("");
    try {
      const activeSession = await ensureAnonymousSession();
      setSession(activeSession);
    } catch (authError) {
      setError(authError?.message || "could not establish anonymous supabase session.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let mounted = true;
    if (!isSupabaseConfigured || !supabase) {
      setLoading(false);
      return undefined;
    }

    ensureAnonymousSession()
      .then((activeSession) => {
        if (mounted) setSession(activeSession);
      })
      .catch((authError) => {
        if (mounted) {
          setError(authError?.message || "could not establish anonymous supabase session.");
        }
      })
      .finally(() => {
        if (mounted) setLoading(false);
      });

    const { data: listener } = supabase.auth.onAuthStateChange((_event, nextSession) => {
      if (mounted) setSession(nextSession);
    });

    return () => {
      mounted = false;
      listener?.subscription?.unsubscribe();
    };
  }, []);

  return {
    session,
    userId: session?.user?.id || null,
    loading,
    error,
    retry: initialize,
  };
}

export function useProfile(userId) {
  const [profile, setProfile] = useState({ ...DEFAULT_PROFILE });
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  const refresh = useCallback(async () => {
    if (!userId) {
      setLoading(false);
      return { ...DEFAULT_PROFILE };
    }
    setLoading(true);
    setError("");
    try {
      const loaded = await fetchUserProfile(userId);
      setProfile(loaded);
      return loaded;
    } catch (fetchError) {
      setError(fetchError?.message || "could not load profile from supabase.");
      return { ...DEFAULT_PROFILE };
    } finally {
      setLoading(false);
    }
  }, [userId]);

  useEffect(() => {
    let mounted = true;
    if (!userId) {
      setLoading(false);
      return undefined;
    }

    setLoading(true);
    setError("");
    fetchUserProfile(userId)
      .then((loaded) => {
        if (mounted) setProfile(loaded);
      })
      .catch((fetchError) => {
        if (mounted) setError(fetchError?.message || "could not load profile from supabase.");
      })
      .finally(() => {
        if (mounted) setLoading(false);
      });

    return () => {
      mounted = false;
    };
  }, [userId]);

  const updateProfile = useCallback(async (nextProfile) => {
    if (!userId) throw new Error("no active user session.");
    setSaving(true);
    setError("");
    try {
      const saved = await saveUserProfile(userId, nextProfile);
      setProfile(saved);
      return saved;
    } catch (saveError) {
      const message = saveError?.message || "could not save profile to supabase.";
      setError(message);
      throw new Error(message);
    } finally {
      setSaving(false);
    }
  }, [userId]);

  return {
    profile,
    setProfile,
    loading,
    saving,
    error,
    refresh,
    updateProfile,
  };
}

export function useVault(userId) {
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const refresh = useCallback(async () => {
    if (!userId) {
      setLoading(false);
      return [];
    }
    setLoading(true);
    setError("");
    try {
      const loaded = await fetchVaultItems(userId);
      setItems(loaded);
      return loaded;
    } catch (fetchError) {
      setError(fetchError?.message || "could not load vault items from supabase.");
      return [];
    } finally {
      setLoading(false);
    }
  }, [userId]);

  useEffect(() => {
    let mounted = true;
    if (!userId) {
      setLoading(false);
      return undefined;
    }

    setLoading(true);
    setError("");
    fetchVaultItems(userId)
      .then((loaded) => {
        if (mounted) setItems(loaded);
      })
      .catch((fetchError) => {
        if (mounted) setError(fetchError?.message || "could not load vault items from supabase.");
      })
      .finally(() => {
        if (mounted) setLoading(false);
      });

    return () => {
      mounted = false;
    };
  }, [userId]);

  const addItem = useCallback(async (item) => {
    if (!userId) throw new Error("no active user session.");
    const inserted = await insertVaultItem(userId, item);
    setItems((current) => [inserted, ...current]);
    return inserted;
  }, [userId]);

  const removeItem = useCallback(async (itemId) => {
    if (!userId) throw new Error("no active user session.");
    await deleteVaultItem(userId, itemId);
    setItems((current) => current.filter((item) => item.id !== itemId));
  }, [userId]);

  const promoteSuggestion = useCallback(async (itemId) => {
    if (!userId) throw new Error("no active user session.");
    await promoteVaultSuggestion(userId, itemId);
    setItems((current) =>
      current.map((item) => (item.id === itemId ? { ...item, isSuggestion: false } : item)),
    );
  }, [userId]);

  const stylistPicks = useMemo(() => items.filter((item) => item.isSuggestion), [items]);
  const savedItems = useMemo(() => items.filter((item) => !item.isSuggestion), [items]);

  return {
    items,
    savedItems,
    stylistPicks,
    loading,
    error,
    refresh,
    addItem,
    removeItem,
    promoteSuggestion,
  };
}
