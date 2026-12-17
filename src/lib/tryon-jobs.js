// pure persistent try-on job state machine, category inference, and watchdog recovery.
// zero DOM or chrome API dependencies so every rule is unit-tested directly.

export const TRYON_JOBS_STORAGE_KEY = "klozt:tryon-jobs";
export const TRYON_WATCHDOG_ALARM = "klozt-tryon-watchdog";
export const TRYON_JOB_TIMEOUT_MS = 120 * 1000;
export const MAX_TRYON_JOBS = 12;
export const MAX_OUTFIT_PIECES = 3;

function generateJobId() {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return `j_${crypto.randomUUID().slice(0, 12)}`;
  }
  return `j_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

/**
 * infers a fal.ai fashn/tryon v1.6 garment category from explicit hint or item title/description.
 */
export function inferVtonCategory(title = "", description = "", explicitCategory = "") {
  const explicit = String(explicitCategory || "").trim().toLowerCase();
  if (explicit === "tops" || explicit === "bottoms" || explicit === "one-pieces" || explicit === "auto") {
    return explicit;
  }
  if (explicit === "outerwear") return "tops";

  const text = `${title} ${description}`.toLowerCase();
  if (/\b(dress|jumpsuit|romper|overall|onesie|robe|combinaison)\b/.test(text)) return "one-pieces";
  if (/\b(pant|pants|trouser|jean|jeans|denim|cargo|short|shorts|skirt|jogger|sweatpant|chino|pantalon|jupe)\b/.test(text)) {
    return "bottoms";
  }
  if (/\b(jacket|coat|hoodie|sweatshirt|sweater|shirt|tee|t-shirt|knit|blazer|vest|bomber|parka|polo|cardigan|pull|veste|manteau|blouson|long\s*sleeve)\b/.test(text)) {
    return "tops";
  }
  return "auto";
}

function sanitizeJobItem(raw) {
  if (!raw || typeof raw !== "object") return null;
  const imageUrl = String(raw.imageUrl || "").trim();
  if (!imageUrl) return null;
  const title = String(raw.title || "garment").trim().slice(0, 120);
  const description = String(raw.description || title).trim().slice(0, 180);
  return {
    imageUrl,
    title,
    description,
    source: String(raw.source || "klozt").trim().toLowerCase(),
    category: inferVtonCategory(title, description, raw.category),
  };
}

export function createTryOnJob(input = {}, now = Date.now()) {
  const rawItems = Array.isArray(input.items)
    ? input.items
    : (input.garmentImageUrl
        ? [{ imageUrl: input.garmentImageUrl, title: input.title, description: input.description, category: input.category, source: input.source }]
        : []);

  const items = rawItems.map(sanitizeJobItem).filter(Boolean).slice(0, MAX_OUTFIT_PIECES);
  const baseAvatarUrl = String(input.baseAvatarUrl || "").trim();
  if (!items.length || !baseAvatarUrl) return null;

  return {
    id: String(input.id || generateJobId()),
    kind: items.length > 1 ? "multi" : "single",
    origin: input.origin === "scan" ? "scan" : "room",
    status: "queued",
    items,
    baseAvatarUrl,
    currentAvatarUrl: baseAvatarUrl,
    resultUrl: null,
    completedSteps: 0,
    totalSteps: items.length,
    error: "",
    createdAt: Number.isFinite(input.createdAt) ? input.createdAt : now,
    updatedAt: Number.isFinite(input.updatedAt) ? input.updatedAt : now,
  };
}

export function markTryOnJobRunning(job, now = Date.now()) {
  if (!job) return job;
  return {
    ...job,
    status: "running",
    error: "",
    updatedAt: now,
  };
}

export function advanceTryOnJobStep(job, stepImageUrl, now = Date.now()) {
  if (!job) return job;
  const nextCompleted = Math.min(job.totalSteps, (job.completedSteps || 0) + 1);
  const done = nextCompleted >= job.totalSteps;
  return {
    ...job,
    status: done ? "completed" : "running",
    completedSteps: nextCompleted,
    currentAvatarUrl: stepImageUrl || job.currentAvatarUrl,
    resultUrl: done ? stepImageUrl : job.resultUrl,
    updatedAt: now,
  };
}

export function failTryOnJob(job, errorMessage, now = Date.now()) {
  if (!job) return job;
  return {
    ...job,
    status: "failed",
    error: String(errorMessage || "try-on generation failed.").trim().toLowerCase(),
    updatedAt: now,
  };
}

/**
 * marks any queued/running jobs whose last heartbeat exceeded `timeoutMs` as timed out
 * so an unexpected service worker termination never leaves a permanent spinner.
 */
export function sweepStaleTryOnJobs(jobs, now = Date.now(), timeoutMs = TRYON_JOB_TIMEOUT_MS) {
  let changed = false;
  const next = (Array.isArray(jobs) ? jobs : []).map((job) => {
    if (!job || (job.status !== "running" && job.status !== "queued")) return job;
    const age = now - (job.updatedAt || job.createdAt || 0);
    if (age > timeoutMs) {
      changed = true;
      return failTryOnJob(job, "try-on timed out — retry.", now);
    }
    return job;
  });
  return { jobs: next, changed };
}

export async function readTryOnJobs(storageArea = null) {
  const area = storageArea || (typeof chrome !== "undefined" ? chrome.storage?.local : null);
  if (area && typeof area.get === "function") {
    const res = await area.get(TRYON_JOBS_STORAGE_KEY).catch(() => ({}));
    return Array.isArray(res?.[TRYON_JOBS_STORAGE_KEY]) ? res[TRYON_JOBS_STORAGE_KEY].slice(0, MAX_TRYON_JOBS) : [];
  }
  try {
    const raw = localStorage.getItem(TRYON_JOBS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.slice(0, MAX_TRYON_JOBS) : [];
  } catch {
    return [];
  }
}

export async function writeTryOnJobs(jobs, storageArea = null) {
  const clean = (Array.isArray(jobs) ? jobs : []).filter(Boolean).slice(0, MAX_TRYON_JOBS);
  const area = storageArea || (typeof chrome !== "undefined" ? chrome.storage?.local : null);
  if (area && typeof area.set === "function") {
    await area.set({ [TRYON_JOBS_STORAGE_KEY]: clean }).catch(() => {});
  }
  try {
    if (typeof localStorage !== "undefined") {
      localStorage.setItem(TRYON_JOBS_STORAGE_KEY, JSON.stringify(clean));
    }
  } catch {
    // ignore in service worker
  }
  return clean;
}
