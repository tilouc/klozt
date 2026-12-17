// CORS-free image proxy & persistent background fal.ai try-on job runner with 30s watchdog.

import {
  advanceTryOnJobStep,
  createTryOnJob,
  failTryOnJob,
  markTryOnJobRunning,
  MAX_TRYON_JOBS,
  readTryOnJobs,
  sweepStaleTryOnJobs,
  TRYON_WATCHDOG_ALARM,
  writeTryOnJobs,
} from "../lib/tryon-jobs.js";
import {
  ALLOWED_RASTER_IMAGE_MIMES,
  isPrivateOrBlockedHost,
  safePublicImageFetchUrl,
  safeRasterImageDataUrl,
} from "../lib/url-safety.js";
import { delay } from "./content-bridge.js";

const MAX_PROXY_IMAGE_BYTES = 12 * 1024 * 1024;
const MAX_PROXY_DATA_URL_CHARS = 16 * 1024 * 1024;
const VTON_POLL_SCHEDULE_MS = [700, 900, 1100, 1400, 1800];
const VTON_MAX_POLL_ATTEMPTS = 52;
const WORKER_IMAGE_CACHE_MAX = 16;
const WORKER_IMAGE_CACHE_TTL_MS = 5 * 60 * 1000;

const workerImageCache = new Map();
const workerImageInFlight = new Map();

const CONFIGURED_SUPABASE_ORIGIN = (() => {
  try {
    const raw = typeof import.meta !== "undefined" ? import.meta.env?.VITE_SUPABASE_URL?.trim() : "";
    if (!raw) return "";
    const parsed = new URL(raw);
    return parsed.protocol === "https:" ? parsed.origin : "";
  } catch {
    return "";
  }
})();

let jobStorageQueue = Promise.resolve();

function withJobStorageLock(fn) {
  const next = jobStorageQueue.then(fn, fn);
  jobStorageQueue = next.catch(() => {});
  return next;
}

function arrayBufferToBase64(bytes) {
  const chunkSize = 0x8000;
  let binary = "";
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

function sniffRasterImageMime(bytes) {
  if (!bytes || bytes.length < 12) return "";
  // JPEG: FF D8 FF
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg";
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return "image/png";
  // GIF: 47 49 46 38
  if (bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x38) return "image/gif";
  // WebP: RIFF....WEBP
  if (
    bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46
    && bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50
  ) {
    return "image/webp";
  }
  // BMP: 42 4D
  if (bytes[0] === 0x42 && bytes[1] === 0x4d) return "image/bmp";
  // AVIF / HEIF ISO BMFF: ....ftyp(avif|avis)
  if (
    bytes[4] === 0x66 && bytes[5] === 0x74 && bytes[6] === 0x79 && bytes[7] === 0x70
    && bytes[8] === 0x61 && bytes[9] === 0x76 && bytes[10] === 0x69
  ) {
    return "image/avif";
  }
  return "";
}

async function readBoundedBytes(response, maxBytes) {
  if (!response.body?.getReader) {
    const buf = new Uint8Array(await response.arrayBuffer());
    if (!buf.byteLength || buf.byteLength > maxBytes) return null;
    return buf;
  }
  const reader = response.body.getReader();
  const chunks = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => {});
        return null;
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  if (!total) return null;
  const merged = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return merged;
}

export function assertTrustedProxyUrl(rawProxyUrl) {
  const trimmed = String(rawProxyUrl || "").trim();
  if (!trimmed) throw new Error("supabase proxy configuration is unavailable.");
  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error("invalid supabase proxy url.");
  }
  if (parsed.protocol !== "https:" || parsed.username || parsed.password) {
    throw new Error("supabase proxy url must use https without credentials.");
  }
  if (isPrivateOrBlockedHost(parsed.hostname)) {
    throw new Error("supabase proxy url cannot target private hosts.");
  }
  if (parsed.pathname !== "/functions/v1/klozt-proxy") {
    throw new Error("supabase proxy url path is not allowed.");
  }
  if (CONFIGURED_SUPABASE_ORIGIN) {
    if (parsed.origin !== CONFIGURED_SUPABASE_ORIGIN) {
      throw new Error("supabase proxy url origin mismatch.");
    }
  } else if (!parsed.hostname.endsWith(".supabase.co")) {
    throw new Error("supabase proxy url host is not trusted.");
  }
  return parsed.toString();
}

export async function handleProxyFetchImage(rawUrl) {
  const trimmed = String(rawUrl || "").trim();
  if (!trimmed) return { ok: false, error: "missing image url." };

  if (trimmed.toLowerCase().startsWith("data:")) {
    const safeData = safeRasterImageDataUrl(trimmed, MAX_PROXY_DATA_URL_CHARS);
    if (!safeData) {
      return { ok: false, error: "unsupported or oversized image data url." };
    }
    const mimeType = safeData.slice(5, safeData.indexOf(";")).toLowerCase() || "image/jpeg";
    return { ok: true, dataUrl: safeData, mimeType };
  }

  const safeHref = safePublicImageFetchUrl(trimmed);
  if (!safeHref) {
    return { ok: false, error: "blocked or invalid image url." };
  }

  const cached = workerImageCache.get(safeHref);
  if (cached && Date.now() - cached.at <= WORKER_IMAGE_CACHE_TTL_MS) {
    workerImageCache.delete(safeHref);
    workerImageCache.set(safeHref, cached);
    return cached.value;
  }
  if (cached) workerImageCache.delete(safeHref);

  if (workerImageInFlight.has(safeHref)) {
    return workerImageInFlight.get(safeHref);
  }

  const pending = (async () => {
    try {
      const response = await fetch(safeHref, {
        credentials: "omit",
        cache: "force-cache",
        redirect: "follow",
        signal: AbortSignal.timeout(15_000),
      });
      if (!response.ok) {
        return { ok: false, error: `image fetch failed (http ${response.status}).` };
      }
      // Re-validate final URL after redirects so public URL -> loopback/IMDS redirect cannot leak data.
      if (response.url && !safePublicImageFetchUrl(response.url)) {
        return { ok: false, error: "image redirect targeted a blocked host." };
      }

      const contentLength = Number(response.headers.get("content-length") || 0);
      if (Number.isFinite(contentLength) && contentLength > MAX_PROXY_IMAGE_BYTES) {
        return { ok: false, error: "image exceeds 12mb limit." };
      }

      const rawType = (response.headers.get("content-type") || "").split(";")[0].trim().toLowerCase();
      const headerAllowed = ALLOWED_RASTER_IMAGE_MIMES.has(rawType);
      const ambiguousHeader = !rawType || rawType === "application/octet-stream" || rawType === "binary/octet-stream";
      if (!headerAllowed && !ambiguousHeader) {
        return { ok: false, error: "url did not return a supported raster image." };
      }

      const bytes = await readBoundedBytes(response, MAX_PROXY_IMAGE_BYTES);
      if (!bytes) {
        return { ok: false, error: "invalid or oversized image body." };
      }

      const sniffed = sniffRasterImageMime(bytes);
      if (!sniffed) {
        return { ok: false, error: "response body is not a valid raster image." };
      }

      const mimeType = headerAllowed ? (rawType === "image/jpg" ? "image/jpeg" : rawType) : sniffed;
      const dataUrl = `data:${mimeType};base64,${arrayBufferToBase64(bytes)}`;
      const result = { ok: true, dataUrl, mimeType };

      if (workerImageCache.has(safeHref)) workerImageCache.delete(safeHref);
      workerImageCache.set(safeHref, { value: result, at: Date.now() });
      while (workerImageCache.size > WORKER_IMAGE_CACHE_MAX) {
        const oldest = workerImageCache.keys().next().value;
        workerImageCache.delete(oldest);
      }
      return result;
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message.toLowerCase() : "image proxy failed." };
    }
  })();

  workerImageInFlight.set(safeHref, pending);
  try {
    return await pending;
  } finally {
    if (workerImageInFlight.get(safeHref) === pending) {
      workerImageInFlight.delete(safeHref);
    }
  }
}

async function ensureTryOnWatchdog(jobs) {
  if (!chrome.alarms?.create) return;
  const hasActive = (jobs || []).some((j) => j && (j.status === "running" || j.status === "queued"));
  if (hasActive) {
    chrome.alarms.create(TRYON_WATCHDOG_ALARM, { periodInMinutes: 0.5 });
  } else {
    await chrome.alarms.clear(TRYON_WATCHDOG_ALARM).catch(() => {});
  }
}

function broadcastTryOnJob(job, jobs) {
  chrome.runtime.sendMessage({ action: "tryon_job_updated", job, jobs }).catch(() => {});
}

async function callKloztProxyFromWorker(proxyConfig, action, payload) {
  const { proxyUrl, anonKey, accessToken } = proxyConfig || {};
  if (!proxyUrl || !anonKey) {
    throw new Error("supabase proxy configuration is unavailable.");
  }
  const trustedUrl = assertTrustedProxyUrl(proxyUrl);
  const response = await fetch(trustedUrl, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      apikey: anonKey,
      Authorization: `Bearer ${accessToken || anonKey}`,
    },
    body: JSON.stringify({ action, payload }),
    signal: AbortSignal.timeout(55_000),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const msg = data?.error || data?.message || `klozt-proxy error (http ${response.status})`;
    throw Object.assign(new Error(String(msg).toLowerCase()), { status: response.status });
  }
  if (data?.error) {
    throw new Error(String(data.error).toLowerCase());
  }
  return data;
}

async function runSingleFalVtonStep(proxyConfig, { garmentImageUrl, humanImageUrl, description, category }) {
  try {
    const started = await callKloztProxyFromWorker(proxyConfig, "start-vton", {
      garmentImageUrl,
      humanImageUrl,
      description,
      category,
    });
    if (started?.statusUrl && started?.responseUrl) {
      for (let attempt = 0; attempt < VTON_MAX_POLL_ATTEMPTS; attempt += 1) {
        const waitMs = VTON_POLL_SCHEDULE_MS[Math.min(attempt, VTON_POLL_SCHEDULE_MS.length - 1)];
        await delay(waitMs);
        const polled = await callKloztProxyFromWorker(proxyConfig, "poll-vton", {
          statusUrl: started.statusUrl,
          responseUrl: started.responseUrl,
        });
        if (polled?.status === "COMPLETED" && polled?.imageUrl) {
          return polled.imageUrl;
        }
      }
      throw new Error("fal.ai try-on timed out in queue.");
    }
  } catch (err) {
    const msg = String(err?.message || "");
    const unsupported = err?.status === 400 && msg.includes("unsupported action");
    if (!unsupported) throw err;
  }

  const syncData = await callKloztProxyFromWorker(proxyConfig, "generate-vton", {
    garmentImageUrl,
    humanImageUrl,
    description,
    category,
  });
  if (!syncData?.imageUrl) {
    throw new Error("klozt-proxy did not return a generated try-on image url.");
  }
  return syncData.imageUrl;
}

async function updateStoredJob(jobId, updater) {
  return withJobStorageLock(async () => {
    const jobs = await readTryOnJobs();
    const idx = jobs.findIndex((j) => j.id === jobId);
    if (idx === -1) return { job: null, jobs };
    const nextJob = updater(jobs[idx]);
    const nextJobs = [...jobs];
    nextJobs[idx] = nextJob;
    const persisted = await writeTryOnJobs(nextJobs);
    await ensureTryOnWatchdog(persisted);
    broadcastTryOnJob(nextJob, persisted);
    return { job: nextJob, jobs: persisted };
  });
}

async function executeTryOnJob(jobId, proxyConfig) {
  const initial = await updateStoredJob(jobId, (j) => markTryOnJobRunning(j, Date.now()));
  if (!initial.job) return;

  let currentAvatar = initial.job.baseAvatarUrl;
  try {
    for (const item of initial.job.items) {
      const nextUrl = await runSingleFalVtonStep(proxyConfig, {
        garmentImageUrl: item.imageUrl,
        humanImageUrl: currentAvatar,
        description: item.description || item.title || "clothing garment",
        category: item.category,
      });
      currentAvatar = nextUrl;
      await updateStoredJob(jobId, (j) => advanceTryOnJobStep(j, nextUrl, Date.now()));
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : "try-on generation failed.";
    await updateStoredJob(jobId, (j) => failTryOnJob(j, message, Date.now()));
  }
}

export async function runTryOnWatchdog() {
  return withJobStorageLock(async () => {
    const jobs = await readTryOnJobs();
    const { jobs: swept, changed } = sweepStaleTryOnJobs(jobs, Date.now());
    if (changed) {
      const persisted = await writeTryOnJobs(swept);
      for (const job of persisted) {
        if (job.status === "failed") broadcastTryOnJob(job, persisted);
      }
      await ensureTryOnWatchdog(persisted);
      return persisted;
    }
    await ensureTryOnWatchdog(jobs);
    return jobs;
  });
}

export function handleTryOnMessage(message, sendResponse) {
  if (message?.action === "PROXY_FETCH_IMAGE") {
    void handleProxyFetchImage(message.url).then((result) => sendResponse(result));
    return true;
  }

  if (message?.action === "get_tryon_jobs") {
    void runTryOnWatchdog().then((jobs) => sendResponse({ ok: true, jobs }));
    return true;
  }

  if (message?.action === "start_tryon_job") {
    void withJobStorageLock(async () => {
      try {
        assertTrustedProxyUrl(message.proxyConfig?.proxyUrl);
      } catch (err) {
        sendResponse({ ok: false, error: err instanceof Error ? err.message : "untrusted proxy url." });
        return;
      }
      const job = createTryOnJob(message.job || message, Date.now());
      if (!job) {
        sendResponse({ ok: false, error: "avatar and at least one garment are required." });
        return;
      }
      const existing = await readTryOnJobs();
      const nextJobs = await writeTryOnJobs([job, ...existing].slice(0, MAX_TRYON_JOBS));
      await ensureTryOnWatchdog(nextJobs);
      broadcastTryOnJob(job, nextJobs);
      // launch async outside storage lock so closing the side panel never cancels fal.ai
      void executeTryOnJob(job.id, message.proxyConfig);
      sendResponse({ ok: true, job, jobs: nextJobs });
    });
    return true;
  }

  if (message?.action === "clear_tryon_job" && message.jobId) {
    void withJobStorageLock(async () => {
      const existing = await readTryOnJobs();
      const nextJobs = await writeTryOnJobs(existing.filter((j) => j.id !== message.jobId));
      await ensureTryOnWatchdog(nextJobs);
      sendResponse({ ok: true, jobs: nextJobs });
    });
    return true;
  }

  return false;
}
