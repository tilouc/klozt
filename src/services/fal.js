import { build3dCacheKey, buildVtonCacheKey, withCache } from "../lib/cache.js";
import { invokeKloztProxy } from "../lib/proxy.js";

const POLL_INTERVAL_MS = 2200;
const MAX_POLL_ATTEMPTS = 60;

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

export async function generateTryOn(garmentImageUrl, userProfileOrImageUrl, options = {}) {
  if (!garmentImageUrl) {
    throw new Error("no garment image was found on this page for virtual try-on.");
  }

  const isProfileObject = Boolean(userProfileOrImageUrl && typeof userProfileOrImageUrl === "object");
  const rawReference = isProfileObject
    ? userProfileOrImageUrl.referenceImage?.trim()
    : (typeof userProfileOrImageUrl === "string" ? userProfileOrImageUrl.trim() : "");

  if (!rawReference) {
    throw new Error("add a reference photo in the profile tab to generate a virtual try-on.");
  }

  const cacheKey = await buildVtonCacheKey(garmentImageUrl, rawReference);

  const { value } = await withCache(
    cacheKey,
    async () => {
      const description = options.description?.trim() || "clothing garment";

      const data = await invokeFalProxy("generate-vton", {
        garmentImageUrl,
        humanImageUrl: rawReference,
        description,
      });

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
        await sleep(attempt === 0 ? 1500 : POLL_INTERVAL_MS, options.signal);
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
