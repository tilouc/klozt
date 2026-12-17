import { buildSizingCacheKey, withCache } from "../lib/cache.js";
import { normalizeFitPreference } from "../lib/fit-engine.js";
import {
  evaluateGarmentLocally,
  formatGarmentRejectionMessage,
  normalizeWardrobeCategory,
} from "../lib/garment-guard.js";
import { prepareImageForTryOn } from "../lib/image-prep.js";
import { invokeKloztProxy } from "../lib/proxy.js";
import { recommendSizeLocally } from "../lib/size-chart.js";
import { parseStylistResponse } from "../lib/spatial.js";

let proxyAuthRejected = false;
let lastProxyState = {
  sizing: "idle", // idle | ok | local_fallback | error
  vton: "idle",   // idle | ok | error
  lastError: "",
};

export function getProxyHealthState() {
  return { ...lastProxyState };
}

export function resetProxyAuthState() {
  proxyAuthRejected = false;
  if (lastProxyState.sizing === "local_fallback") {
    lastProxyState = { ...lastProxyState, sizing: "idle", lastError: "" };
  }
}

export function reportVtonProxyState(status, errorMessage = "") {
  lastProxyState = {
    ...lastProxyState,
    vton: status,
    lastError: errorMessage ? String(errorMessage).toLowerCase() : lastProxyState.lastError,
  };
}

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
  const fitPreference = normalizeFitPreference(preferences.fitPreference ?? userProfile?.fitPreference);
  const localFallback = () => recommendSizeLocally(productInfo, userProfile, { language, sizeSystem, fitPreference });

  if (proxyAuthRejected) {
    lastProxyState = { ...lastProxyState, sizing: "local_fallback" };
    const local = localFallback();
    return local ? { ...local, cached: false } : null;
  }

  const chartFingerprint = productInfo?.sizeChart?.markdown || productInfo?.sizeChartImageUrl || "";
  const cacheKey = await buildSizingCacheKey(
    productInfo?.url || productInfo?.title || "",
    userProfile?.heightCm,
    userProfile?.weightKg,
    `${userProfile?.footLengthCm || ""}|${userProfile?.shoeSizeEu || ""}|${fitPreference}|${language}|${sizeSystem}|${chartFingerprint.slice(0, 240)}`,
  );

  try {
    const { value, fromCache } = await withCache(
      cacheKey,
      () => invokeSizingProxy({
        mode: "text",
        productInfo,
        userProfile: { ...userProfile, fitPreference },
        language,
        sizeSystem,
      }),
      {
        shouldCache: (result) => Boolean(result?.recommendedSize),
      },
    );

    lastProxyState = { ...lastProxyState, sizing: "ok" };
    const local = localFallback();
    return {
      ...value,
      fitReason: value?.fitReason || local?.fitReason || "",
      cached: fromCache,
    };
  } catch (err) {
    if (isAuthOrKeyError(err)) {
      proxyAuthRejected = true;
      lastProxyState = { ...lastProxyState, sizing: "local_fallback", lastError: String(err?.message || "").toLowerCase() };
    } else {
      lastProxyState = { ...lastProxyState, sizing: "error", lastError: String(err?.message || "").toLowerCase() };
    }
    const local = localFallback();
    if (local) return { ...local, cached: false };
    if (isAuthOrKeyError(err)) return null;
    throw err;
  }
}

export const analyzeGarment = analyzeSizing;

/**
 * Multi-layer fashion-only gatekeeper & category classifier:
 *  1. Fast local deterministic blocklist + fashion proof score (0 ms).
 *  2. Server-side Claude Vision inspection of the actual image pixels via
 *     `klozt-proxy` (`verify-garment`), cached by image/title SHA-256 hash.
 *  3. Fail-closed on unknown/ambiguous pages if Vision proxy is unavailable.
 */
export async function verifyGarmentItem(item = {}, { language = "en" } = {}) {
  const local = evaluateGarmentLocally(item);

  // Layer 1: Hard block (weapons, prohibited items, non-fashion verticals/sites)
  if (local.status === "rejected") {
    return {
      allowed: false,
      category: null,
      reasonCode: local.reasonCode,
      message: formatGarmentRejectionMessage(local.reasonCode, local.reason, language),
      source: "local_blocklist",
    };
  }

  const rawImageUrl = String(item?.imageUrl || item?.garmentImageUrl || "").trim();
  const title = String(item?.title || "").trim();
  const description = String(item?.description || "").trim();
  const url = String(item?.url || "").trim();

  // Layer 2: Server-side Vision AI verification (catches guns/non-fashion cropped on fake pages)
  if (!proxyAuthRejected && (rawImageUrl || local.needsVision)) {
    try {
      const preparedImage = rawImageUrl
        ? await prepareImageForTryOn(rawImageUrl, 384, 0.75).catch(() => rawImageUrl)
        : "";
      const cacheKey = await buildSizingCacheKey(
        "verify-garment-v1",
        preparedImage || url || title,
        title.slice(0, 120),
        url.slice(0, 180),
      );

      const { value } = await withCache(
        cacheKey,
        () =>
          invokeKloztProxy("verify-garment", {
            imageUrl: preparedImage || undefined,
            title,
            description: description.slice(0, 400),
            url,
          }),
        {
          shouldCache: (res) => typeof res?.allowed === "boolean",
        },
      );

      if (value && typeof value.allowed === "boolean") {
        const visionCategory = normalizeWardrobeCategory(value.category);
        if (value.allowed && visionCategory) {
          return {
            allowed: true,
            category: visionCategory,
            confidence: typeof value.confidence === "number" ? value.confidence : 0.9,
            reasonCode: "verified_vision",
            message: "",
            source: "vision",
          };
        }
        return {
          allowed: false,
          category: null,
          reasonCode: "vision_rejected",
          message: formatGarmentRejectionMessage("vision_rejected", value.reason || "", language),
          source: "vision",
        };
      }
    } catch {
      // Fall through cleanly to local fail-closed policy when proxy is offline or not yet redeployed
    }
  }

  // Layer 3: Fallback when Vision proxy is unavailable — allow ONLY items with strong local fashion proof
  if (local.status === "verified_local" && !local.requireVisionStrict) {
    return {
      allowed: true,
      category: local.category || "tops",
      confidence: 0.75,
      reasonCode: "verified_local",
      message: "",
      source: "local_verified",
    };
  }

  return {
    allowed: false,
    category: null,
    reasonCode: local.reasonCode || "unverified_item",
    message: formatGarmentRejectionMessage(local.reasonCode || "unverified_item", local.reason, language),
    source: "local_fail_closed",
  };
}

export async function analyzeSizeGuideImage(base64DataUrl, userProfile, productInfo = null, preferences = {}) {
  if (!base64DataUrl) {
    throw new Error("no cropped size guide image data provided.");
  }

  const language = preferences?.language || "en";
  const cacheKey = await buildSizingCacheKey(
    base64DataUrl,
    userProfile?.heightCm,
    userProfile?.weightKg,
    `${userProfile?.footLengthCm || ""}|${userProfile?.shoeSizeEu || ""}|${language}`,
  );

  const { value, fromCache } = await withCache(
    cacheKey,
    () => invokeSizingProxy({
      mode: "vision",
      sizeGuideImage: base64DataUrl,
      productInfo,
      userProfile,
      language,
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
