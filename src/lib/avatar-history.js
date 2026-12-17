// avatar version history and 1-click rollback storage helpers (last 3 avatars).
// pure helpers stay DOM- and chrome-free so every rule is unit-tested directly.

export const AVATAR_HISTORY_PREFIX = "klozt:avatar-history:";
export const MAX_AVATAR_HISTORY = 3;

function createHistoryId() {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return `av_${crypto.randomUUID().slice(0, 10)}`;
  }
  return `av_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
}

export function sanitizeAvatarEntry(raw) {
  if (!raw || typeof raw !== "object") return null;
  const imageUrl = String(raw.imageUrl || "").trim();
  if (!imageUrl) return null;
  const kind = raw.kind === "studio" ? "studio" : "upload";
  return {
    id: String(raw.id || createHistoryId()),
    imageUrl,
    kind,
    createdAt: Number.isFinite(raw.createdAt) ? raw.createdAt : Date.now(),
  };
}

/**
 * prepends a new avatar snapshot, deduplicating by imageUrl and capping to last 3 entries.
 */
export function pushAvatarHistory(history, entry, now = Date.now()) {
  const clean = sanitizeAvatarEntry({ ...entry, createdAt: entry?.createdAt ?? now });
  if (!clean) return Array.isArray(history) ? history.slice(0, MAX_AVATAR_HISTORY) : [];
  const existing = (Array.isArray(history) ? history : [])
    .map(sanitizeAvatarEntry)
    .filter((item) => item && item.imageUrl !== clean.imageUrl);
  return [clean, ...existing].slice(0, MAX_AVATAR_HISTORY);
}

/**
 * moves the selected historical avatar to the top of the list and returns it for rollback.
 */
export function rollbackAvatarHistory(history, targetId) {
  const list = (Array.isArray(history) ? history : []).map(sanitizeAvatarEntry).filter(Boolean);
  const selected = list.find((item) => item.id === targetId) || null;
  if (!selected) return { selected: null, history: list };
  const next = [selected, ...list.filter((item) => item.id !== targetId)].slice(0, MAX_AVATAR_HISTORY);
  return { selected, history: next };
}

export function readAvatarHistory(userId) {
  if (!userId) return [];
  try {
    const raw = localStorage.getItem(`${AVATAR_HISTORY_PREFIX}${userId}`);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.map(sanitizeAvatarEntry).filter(Boolean).slice(0, MAX_AVATAR_HISTORY) : [];
  } catch {
    return [];
  }
}

export function writeAvatarHistory(userId, history) {
  const clean = (Array.isArray(history) ? history : [])
    .map(sanitizeAvatarEntry)
    .filter(Boolean)
    .slice(0, MAX_AVATAR_HISTORY);
  if (!userId) return clean;
  try {
    localStorage.setItem(`${AVATAR_HISTORY_PREFIX}${userId}`, JSON.stringify(clean));
  } catch {
    // ignore storage quota errors
  }
  return clean;
}
