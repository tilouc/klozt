import { buildSizingCacheKey, withCache } from "../lib/cache.js";
import { supabase } from "../lib/supabase.js";

const PROXY_FUNCTION = "klozt-proxy";

async function invokeSizingProxy(payload) {
  if (!supabase) {
    throw new Error("supabase is not configured. add VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY to .env.");
  }

  const { data, error } = await supabase.functions.invoke(PROXY_FUNCTION, {
    body: {
      action: "analyze-sizing",
      payload,
    },
  });

  if (error) {
    throw new Error(error.message || "sizing proxy request failed.");
  }
  if (data?.error) {
    throw new Error(data.error);
  }
  if (!data?.recommendedSize) {
    throw new Error("klozt-proxy returned an invalid sizing response.");
  }

  return data;
}

export async function analyzeSizing(productInfo, userProfile) {
  const cacheKey = await buildSizingCacheKey(
    productInfo?.url || productInfo?.title || "",
    userProfile?.heightCm,
    userProfile?.weightKg,
  );

  const { value, fromCache } = await withCache(
    cacheKey,
    () => invokeSizingProxy({
      mode: "text",
      productInfo,
      userProfile,
    }),
    {
      shouldCache: (result) => Boolean(result?.recommendedSize),
    },
  );

  return { ...value, cached: fromCache };
}

export const analyzeGarment = analyzeSizing;

export async function analyzeSizeGuideImage(base64DataUrl, userProfile, productInfo = null) {
  if (!base64DataUrl) {
    throw new Error("no cropped size guide image data provided.");
  }

  const cacheKey = await buildSizingCacheKey(
    base64DataUrl,
    userProfile?.heightCm,
    userProfile?.weightKg,
  );

  const { value, fromCache } = await withCache(
    cacheKey,
    () => invokeSizingProxy({
      mode: "vision",
      sizeGuideImage: base64DataUrl,
      productInfo,
      userProfile,
    }),
    {
      shouldCache: (result) => Boolean(result?.recommendedSize),
    },
  );

  return { ...value, cached: fromCache };
}
