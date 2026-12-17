import { build3dCacheKey, buildVtonCacheKey, setCachedValue, withCache } from "../lib/cache.js";
import { prepareImageForTryOn } from "../lib/image-prep.js";
import { getProxyWorkerConfig, invokeKloztProxy } from "../lib/proxy.js";
import { inferVtonCategory } from "../lib/tryon-jobs.js";
import { reportVtonProxyState } from "./anthropic.js";

const POLL_3D_SCHEDULE_MS = [1100, 1400, 1700, 2200];
const MAX_POLL_ATTEMPTS = 60;
const BACKGROUND_JOB_WAIT_MS = 125_000;

function sleep(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DOMException("aborted", "AbortError"));
      return;
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(new DOMException("aborted", "AbortError"));
    };
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

async function invokeFalProxy(action, payload) {
  return invokeKloztProxy(action, payload);
}

function canUseBackgroundJobs() {
  return typeof chrome !== "undefined" && Boolean(chrome.runtime?.sendMessage && chrome.runtime?.onMessage);
}

async function runViaBackgroundJob(items, baseAvatarUrl, options = {}) {
  const proxyConfig = await getProxyWorkerConfig();
  if (!proxyConfig) {
    throw new Error("supabase is not configured. add VITE_SUPABASE_URL and VITE_SUPABASE_PUBLISHABLE_KEY to .env.");
  }

  const started = await chrome.runtime.sendMessage({
    action: "start_tryon_job",
    job: { items, baseAvatarUrl, origin: options.origin || "room" },
    proxyConfig,
  });
  if (!started?.ok || !started.job?.id) {
    throw new Error(started?.error || "could not start background try-on job.");
  }

  const jobId = started.job.id;
  options.onJobStart?.(started.job);

  return new Promise((resolve, reject) => {
    let settled = false;
    const finish = (fn, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      chrome.runtime.onMessage.removeListener(onMessage);
      fn(value);
    };

    const inspectJob = (job) => {
      if (!job || job.id !== jobId) return;
      options.onProgress?.(job);
      if (job.status === "completed" && job.resultUrl) {
        reportVtonProxyState("ok");
        finish(resolve, job.resultUrl);
      } else if (job.status === "failed") {
        reportVtonProxyState("error", job.error || "fal.ai try-on failed.");
        finish(reject, new Error(job.error || "fal.ai try-on failed."));
      }
    };

    const onMessage = (message) => {
      if (message?.action === "tryon_job_updated") {
        inspectJob(message.job);
      }
    };

    chrome.runtime.onMessage.addListener(onMessage);

    const timer = setTimeout(() => {
      finish(reject, new Error("try-on timed out — retry."));
    }, BACKGROUND_JOB_WAIT_MS);

    // check immediately in case the job already settled before listener attached
    void chrome.runtime.sendMessage({ action: "get_tryon_jobs" }).then((reply) => {
      const live = (reply?.jobs || []).find((j) => j.id === jobId);
      inspectJob(live);
    }).catch(() => {});
  });
}

export async function generateTryOn(garmentImageUrl, userProfileOrImageUrl, options = {}) {
  if (!garmentImageUrl) {
    throw new Error("no garment image was found on this page for virtual try-on.");
  }

  const isProfileObject = Boolean(userProfileOrImageUrl && typeof userProfileOrImageUrl === "object");
  const rawReference = isProfileObject
    ? userProfileOrImageUrl.referenceImage?.trim()
    : (typeof userProfileOrImageUrl === "string" ? userProfileOrImageUrl.trim() : "");

  if (!rawReference) {
    throw new Error("add a reference photo in settings to generate a virtual try-on.");
  }

  const cacheKey = await buildVtonCacheKey(garmentImageUrl, rawReference);

  const { value } = await withCache(
    cacheKey,
    async () => {
      const description = options.description?.trim() || "clothing garment";
      const category = inferVtonCategory(options.title || "", description, options.category || "");
      const [preparedGarment, preparedAvatar] = await Promise.all([
        prepareImageForTryOn(garmentImageUrl, 1024),
        prepareImageForTryOn(rawReference, 1024),
      ]);

      if (canUseBackgroundJobs() && options.useBackground !== false) {
        return runViaBackgroundJob(
          [{ imageUrl: preparedGarment, title: options.title || description, description, category, source: options.source || "klozt" }],
          preparedAvatar,
          options,
        );
      }

      let data;
      try {
        data = await invokeFalProxy("generate-vton", {
          garmentImageUrl: preparedGarment,
          humanImageUrl: preparedAvatar,
          description,
          category,
        });
        reportVtonProxyState("ok");
      } catch (err) {
        reportVtonProxyState("error", err?.message || "fal.ai error");
        throw err;
      }

      if (!data?.imageUrl) {
        throw new Error("klozt-proxy did not return a generated try-on image url.");
      }
      return data.imageUrl;
    },
    {
      shouldCache: (imageUrl) => typeof imageUrl === "string" && imageUrl.length > 0,
      onHit: options.onCacheHit,
    },
  );

  return value;
}

/**
 * runs a persistent background multi-piece fal.ai try-on queue (1 to 3 garments).
 * closing the side panel never interrupts the queue; results are cached and broadcast.
 */
export async function generateMultiTryOn(items, baseAvatarUrl, options = {}) {
  const cleanItems = (Array.isArray(items) ? items : []).filter((i) => i?.imageUrl).slice(0, 3);
  const rawAvatar = String(baseAvatarUrl || "").trim();
  if (!cleanItems.length) throw new Error("select at least one piece to try on.");
  if (!rawAvatar) throw new Error("add an avatar in settings first.");

  if (cleanItems.length === 1) {
    const single = cleanItems[0];
    return generateTryOn(single.imageUrl, rawAvatar, {
      ...options,
      title: single.title,
      description: single.description || single.title,
      category: single.category,
      source: single.source || "klozt",
    });
  }

  const [preparedAvatar, preparedItems] = await Promise.all([
    prepareImageForTryOn(rawAvatar, 1024),
    Promise.all(
      cleanItems.map(async (item) => ({
        imageUrl: await prepareImageForTryOn(item.imageUrl, 1024),
        title: item.title || "garment",
        description: item.description || item.title || "clothing garment",
        category: inferVtonCategory(item.title, item.description, item.category),
        source: item.source || "klozt",
      })),
    ),
  ]);

  const outfitCacheKey = await buildVtonCacheKey(
    cleanItems.map((i) => i.imageUrl).join("|"),
    rawAvatar,
  );
  const { value } = await withCache(
    outfitCacheKey,
    async () => {
      if (canUseBackgroundJobs()) {
        return runViaBackgroundJob(preparedItems, preparedAvatar, options);
      }
      let current = preparedAvatar;
      for (const item of preparedItems) {
        current = await generateTryOn(item.imageUrl, current, {
          ...options,
          useBackground: false,
          title: item.title,
          description: item.description,
          category: item.category,
        });
      }
      return current;
    },
    {
      shouldCache: (imageUrl) => typeof imageUrl === "string" && imageUrl.length > 0,
      onHit: options.onCacheHit,
    },
  );

  // also warm the single-key cache entry if applicable
  if (value && cleanItems.length === 1) {
    const singleKey = await buildVtonCacheKey(cleanItems[0].imageUrl, rawAvatar);
    await setCachedValue(singleKey, value);
  }
  return value;
}

/**
 * normalizes a raw uploaded selfie/photo into a clean studio full-body avatar via fal.ai.
 */
export async function generateStudioAvatar(rawImageUrl, profile = {}) {
  const trimmed = String(rawImageUrl || "").trim();
  if (!trimmed) throw new Error("upload a photo first.");

  const prepared = await prepareImageForTryOn(trimmed, 1024);
  try {
    const data = await invokeFalProxy("generate-avatar", {
      imageUrl: prepared,
      heightCm: profile?.heightCm || null,
      weightKg: profile?.weightKg || null,
    });
    if (!data?.imageUrl) {
      throw new Error("klozt-proxy did not return a studio avatar url.");
    }
    reportVtonProxyState("ok");
    return data.imageUrl;
  } catch (err) {
    reportVtonProxyState("error", err?.message || "studio avatar failed.");
    throw err;
  }
}

/**
 * converts an outfit or garment image into an interactive 360° .glb 3d mesh
 * via fal.ai's async queue (`start-3d` -> `poll-3d`) with sha-256 caching.
 */
export async function generate3DModel(imageUrl, options = {}) {
  const normalizedUrl = String(imageUrl || "").trim();
  if (!normalizedUrl) {
    throw new Error("no image available to generate a 360° 3d preview.");
  }

  const cacheKey = await build3dCacheKey(normalizedUrl);
  const { value } = await withCache(
    cacheKey,
    async () => {
      options.onStatus?.("submitting to fal.ai 3d queue...");
      const started = await invokeFalProxy("start-3d", { imageUrl: normalizedUrl });
      if (!started?.statusUrl || !started?.responseUrl) {
        throw new Error("klozt-proxy did not return 3d queue endpoints. redeploy klozt-proxy to enable 360° 3d.");
      }

      for (let attempt = 0; attempt < MAX_POLL_ATTEMPTS; attempt += 1) {
        const waitMs = POLL_3D_SCHEDULE_MS[Math.min(attempt, POLL_3D_SCHEDULE_MS.length - 1)];
        await sleep(waitMs, options.signal);
        const poll = await invokeFalProxy("poll-3d", {
          statusUrl: started.statusUrl,
          responseUrl: started.responseUrl,
        });

        if (poll?.status === "COMPLETED" && poll?.glbUrl) {
          return poll.glbUrl;
        }

        if (poll?.status === "IN_QUEUE") {
          const pos = typeof poll.queuePosition === "number" ? ` (#${poll.queuePosition + 1})` : "";
          options.onStatus?.(`waiting in 3d queue${pos}...`);
        } else {
          options.onStatus?.("sculpting 360° 3d mesh (15–30s)...");
        }
      }

      throw new Error("3d generation timed out. try again in a moment.");
    },
    {
      shouldCache: (url) => typeof url === "string" && url.startsWith("https://"),
      onHit: options.onCacheHit,
    },
  );

  return value;
}
