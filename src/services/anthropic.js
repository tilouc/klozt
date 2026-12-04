import { buildSizingCacheKey, withCache } from "../lib/cache.js";
import { invokeKloztProxy } from "../lib/proxy.js";
import { recommendSizeLocally } from "../lib/size-chart.js";
import { parseStylistResponse } from "../lib/spatial.js";

let proxyAuthRejected = false;

function isAuthOrKeyError(err) {
  const msg = String(err?.message || "").toLowerCase();
  return /401|invalid x-api-key|api_key|not configured|unauthorized/.test(msg);
}

async function invokeSizingProxy(payload) {
  const data = await invokeKloztProxy("analyze-sizing", payload);
  if (!data?.recommendedSize) {
    throw new Error("klozt-proxy returned an invalid sizing response.");
  }
  return data;
}

export async function analyzeSizing(productInfo, userProfile, preferences = {}) {
  const language = preferences.language || "en";
  const sizeSystem = preferences.sizeSystem || "eu";
  const localFallback = () => recommendSizeLocally(productInfo, userProfile, { language, sizeSystem });

  if (proxyAuthRejected) {
    const local = localFallback();
    return local ? { ...local, cached: false } : null;
  }

  const chartFingerprint = productInfo?.sizeChart?.markdown || productInfo?.sizeChartImageUrl || "";
  const cacheKey = await buildSizingCacheKey(
    productInfo?.url || productInfo?.title || "",
    userProfile?.heightCm,
    userProfile?.weightKg,
    `${userProfile?.shoeSizeEu || ""}|${language}|${sizeSystem}|${chartFingerprint.slice(0, 240)}`,
  );

  try {
    const { value, fromCache } = await withCache(
      cacheKey,
      () => invokeSizingProxy({
        mode: "text",
        productInfo,
        userProfile,
        language,
        sizeSystem,
      }),
      {
        shouldCache: (result) => Boolean(result?.recommendedSize),
      },
    );

    return { ...value, cached: fromCache };
  } catch (err) {
    if (isAuthOrKeyError(err)) {
      proxyAuthRejected = true;
    }
    const local = localFallback();
    if (local) return { ...local, cached: false };
    if (isAuthOrKeyError(err)) return null;
    throw err;
  }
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
    `${userProfile?.shoeSizeEu || ""}`,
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

export async function askStylist({
  message,
  history = [],
  userProfile = null,
  currentLayers = [],
  scrapedData = null,
  vaultItems = [],
  language = "en",
}) {
  const prompt = String(message || "").trim();
  if (!prompt) throw new Error("enter a styling question first.");

  const data = await invokeKloztProxy("stylist-chat", {
    message: prompt,
    history: history.slice(-6),
    userProfile,
    language,
    currentLayers: currentLayers.map((layer) => ({ label: layer.label, source: layer.source })),
    scrapedData: scrapedData
      ? { title: scrapedData.title, description: scrapedData.description, source: scrapedData.source }
      : null,
    vaultItems: vaultItems.slice(0, 18).map((item) => ({
      title: item.title,
      size: item.recommendedSize,
      isSuggestion: Boolean(item.isSuggestion),
    })),
  });

  if (typeof data?.reply === "string" && data.reply.trim()) {
    return {
      reply: data.reply.trim().toLowerCase(),
      nextActions: Array.isArray(data.nextActions) ? data.nextActions.slice(0, 3) : [],
    };
  }

  const parsed = parseStylistResponse(data?.text || "");
  if (!parsed.reply) {
    throw new Error("klozt-proxy did not return a stylist reply. redeploy klozt-proxy to enable stylist chat.");
  }
  return parsed;
}
