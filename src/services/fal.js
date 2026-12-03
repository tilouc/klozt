import { buildVtonCacheKey, withCache } from "../lib/cache.js";
import { supabase } from "../lib/supabase.js";

const PROXY_FUNCTION = "klozt-proxy";

export async function generateTryOn(garmentImageUrl, userProfileOrImageUrl, options = {}) {
  if (!garmentImageUrl) {
    throw new Error("no garment image was found on this page for virtual try-on.");
  }

  const isProfileObject = Boolean(userProfileOrImageUrl && typeof userProfileOrImageUrl === "object");
  const rawReference = isProfileObject
    ? userProfileOrImageUrl.referenceImage?.trim()
    : (typeof userProfileOrImageUrl === "string" ? userProfileOrImageUrl.trim() : "");
  const fitPreference = isProfileObject ? userProfileOrImageUrl.fitPreference : options.fitPreference;

  if (!rawReference) {
    throw new Error("add a reference photo in the profile tab to generate a virtual try-on.");
  }

  const cacheKey = await buildVtonCacheKey(garmentImageUrl, rawReference);

  const { value } = await withCache(
    cacheKey,
    async () => {
      if (!supabase) {
        throw new Error("supabase is not configured. add VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY to .env.");
      }

      const baseDescription = options.description?.trim() || "clothing garment";
      const description = fitPreference ? `${baseDescription}, ${fitPreference} fit` : baseDescription;

      const { data, error } = await supabase.functions.invoke(PROXY_FUNCTION, {
        body: {
          action: "generate-vton",
          payload: {
            garmentImageUrl,
            humanImageUrl: rawReference,
            description,
          },
        },
      });

      if (error) {
        throw new Error(error.message || "virtual try-on proxy request failed.");
      }
      if (data?.error) {
        throw new Error(data.error);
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
