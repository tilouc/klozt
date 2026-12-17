// client-side image preparation: lazy .heic decoding, <= 1024px JPEG compression,
// CORS-free service-worker fetch fallback, and 1-click image share / copy.

import {
  safeExternalHttpUrl,
  safePublicImageFetchUrl,
  safeRasterImageDataUrl,
} from "./url-safety.js";

const HEIC_EXT_RE = /\.(heic|heif)$/i;
const HEIC_MIME_RE = /^image\/(heic|heif|heic-sequence|heif-sequence)$/i;
const MAX_UPLOAD_BYTES = 20 * 1024 * 1024;
const MAX_PROXY_CACHE_ENTRIES = 24;
const MAX_PREPARED_CACHE_ENTRIES = 32;
const COMPACT_JPEG_SKIP_CHARS = 260_000;

const proxyImageCache = new Map();
const proxyImageInFlight = new Map();
const preparedImageCache = new Map();
const preparedImageInFlight = new Map();

function lruGet(map, key) {
  if (!map.has(key)) return null;
  const value = map.get(key);
  map.delete(key);
  map.set(key, value);
  return value;
}

function lruSet(map, key, value, maxEntries) {
  if (map.has(key)) map.delete(key);
  map.set(key, value);
  while (map.size > maxEntries) {
    const oldest = map.keys().next().value;
    map.delete(oldest);
  }
}

function preparedKeyFor(sourceUrl, maxDimension, quality) {
  const s = String(sourceUrl || "");
  const sig = s.length > 512 ? `len:${s.length}|${s.slice(0, 128)}|${s.slice(-128)}` : s;
  return `${maxDimension}:${quality}:${sig}`;
}

export function isHeicFile(file) {
  if (!file) return false;
  const name = String(file.name || "");
  const type = String(file.type || "");
  return HEIC_EXT_RE.test(name) || HEIC_MIME_RE.test(type);
}

/**
 * converts iPhone .heic/.heif uploads to JPEG on demand by lazy-loading `heic-to`
 * only when a HEIC image is actually selected (0 KB impact on normal startup).
 */
export async function convertHeicIfNeeded(file) {
  if (!file) return file;
  let needsHeic = isHeicFile(file);
  if (!needsHeic && !file.type) {
    // sniff ISO-BMFF ftyp box for misnamed .heic files without loading wasm
    try {
      const header = await file.slice(0, 16).arrayBuffer();
      const brand = new TextDecoder("ascii").decode(header.slice(4, 12));
      if (/ftyp(heic|heix|hevc|mif1|msf1)/i.test(brand)) needsHeic = true;
    } catch {
      // ignore sniffing failures
    }
  }
  if (!needsHeic) return file;

  const { heicTo } = await import("heic-to");
  const jpegBlob = await heicTo({
    blob: file,
    type: "image/jpeg",
    quality: 0.9,
  });
  return jpegBlob;
}

async function drawDataUrlResized(dataUrl, maxDimension = 1024, quality = 0.85) {
  // Fast off-main-thread decode with createImageBitmap when available
  if (typeof createImageBitmap === "function" && typeof fetch === "function") {
    try {
      const blob = await (await fetch(dataUrl)).blob();
      const bitmap = await createImageBitmap(blob);
      try {
        const maxSide = Math.max(bitmap.width, bitmap.height);
        // Zero-reencode fast path for already-compact JPEG/WebP images
        if (
          maxSide <= maxDimension
          && dataUrl.length <= COMPACT_JPEG_SKIP_CHARS
          && /^data:image\/(?:jpeg|jpg|webp);base64,/i.test(dataUrl)
        ) {
          return dataUrl;
        }
        const scale = maxSide > maxDimension ? maxDimension / maxSide : 1;
        const width = Math.max(1, Math.round(bitmap.width * scale));
        const height = Math.max(1, Math.round(bitmap.height * scale));
        const canvas = document.createElement("canvas");
        canvas.width = width;
        canvas.height = height;
        canvas.getContext("2d").drawImage(bitmap, 0, 0, width, height);
        return canvas.toDataURL("image/jpeg", quality);
      } finally {
        bitmap.close?.();
      }
    } catch {
      // fall through cleanly to standard Image() path
    }
  }

  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onerror = () => reject(new Error("selected file is not a valid image."));
    image.onload = () => {
      const maxSide = Math.max(image.width, image.height);
      if (
        maxSide <= maxDimension
        && dataUrl.length <= COMPACT_JPEG_SKIP_CHARS
        && /^data:image\/(?:jpeg|jpg|webp);base64,/i.test(dataUrl)
      ) {
        resolve(dataUrl);
        return;
      }
      const scale = maxSide > maxDimension ? maxDimension / maxSide : 1;
      const width = Math.max(1, Math.round(image.width * scale));
      const height = Math.max(1, Math.round(image.height * scale));
      const canvas = document.createElement("canvas");
      canvas.width = width;
      canvas.height = height;
      canvas.getContext("2d").drawImage(image, 0, 0, width, height);
      resolve(canvas.toDataURL("image/jpeg", quality));
    };
    image.src = dataUrl;
  });
}

function blobToDataUrl(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("could not read image data."));
    reader.onload = () => resolve(String(reader.result || ""));
    reader.readAsDataURL(blob);
  });
}

export async function prepareUploadedPhoto(file, maxDimension = 1024, quality = 0.85) {
  if (!file) throw new Error("no image file selected.");
  if (typeof file.size === "number" && file.size > MAX_UPLOAD_BYTES) {
    throw new Error("image exceeds 20mb upload limit.");
  }
  const type = String(file.type || "").toLowerCase();
  const name = String(file.name || "").toLowerCase();
  if (type.includes("svg") || /\.svgz?$/.test(name)) {
    throw new Error("svg files are not supported — upload a jpg, png, webp, or heic photo.");
  }
  const decoded = await convertHeicIfNeeded(file);
  const rawDataUrl = await blobToDataUrl(decoded);
  if (!safeRasterImageDataUrl(rawDataUrl, 32 * 1024 * 1024)) {
    throw new Error("selected file is not a supported raster image.");
  }
  return drawDataUrlResized(rawDataUrl, maxDimension, quality);
}

/**
 * fetches an image URL via the background service worker to bypass storefront CORS/hotlink blocks,
 * with L1 LRU caching and singleflight deduplication so verify-garment + try-on never double-fetch.
 */
export async function fetchImageViaProxy(url) {
  const trimmed = String(url || "").trim();
  if (!trimmed) return null;
  if (trimmed.toLowerCase().startsWith("data:")) {
    return safeRasterImageDataUrl(trimmed, 16 * 1024 * 1024) || null;
  }
  const safeHref = safePublicImageFetchUrl(trimmed);
  if (!safeHref) return null;

  const cached = lruGet(proxyImageCache, safeHref);
  if (cached) return cached;

  if (proxyImageInFlight.has(safeHref)) {
    return proxyImageInFlight.get(safeHref);
  }

  const pending = (async () => {
    if (typeof chrome !== "undefined" && chrome.runtime?.sendMessage) {
      const reply = await chrome.runtime
        .sendMessage({ action: "PROXY_FETCH_IMAGE", url: safeHref })
        .catch(() => null);
      if (reply?.ok && reply.dataUrl) {
        lruSet(proxyImageCache, safeHref, reply.dataUrl, MAX_PROXY_CACHE_ENTRIES);
        return reply.dataUrl;
      }
    }
    return null;
  })();

  proxyImageInFlight.set(safeHref, pending);
  try {
    return await pending;
  } finally {
    if (proxyImageInFlight.get(safeHref) === pending) {
      proxyImageInFlight.delete(safeHref);
    }
  }
}

/**
 * prepares a garment or avatar URL for fal.ai / Claude Vision: resolves hotlink/CORS-blocked images via
 * service-worker proxy and compresses oversized images to <= maxDimension JPEG with L1 LRU memoization.
 */
export async function prepareImageForTryOn(sourceUrl, maxDimension = 1024, quality = 0.85) {
  const trimmed = String(sourceUrl || "").trim();
  if (!trimmed) return "";

  if (typeof document === "undefined") return trimmed;

  const cacheKey = preparedKeyFor(trimmed, maxDimension, quality);
  const cached = lruGet(preparedImageCache, cacheKey);
  if (cached) return cached;

  if (preparedImageInFlight.has(cacheKey)) {
    return preparedImageInFlight.get(cacheKey);
  }

  const pending = (async () => {
    let result = trimmed;
    if (trimmed.startsWith("data:image/")) {
      try {
        result = await drawDataUrlResized(trimmed, maxDimension, quality);
      } catch {
        result = trimmed;
      }
    } else {
      // fetch through extension service worker to defeat storefront CORS/Referer hotlink blocks,
      // then compress to <= maxDimension JPEG so AI APIs receive clean, compact bytes.
      const proxiedDataUrl = await fetchImageViaProxy(trimmed);
      if (proxiedDataUrl) {
        try {
          result = await drawDataUrlResized(proxiedDataUrl, maxDimension, quality);
        } catch {
          result = proxiedDataUrl;
        }
      }
    }
    if (result && result.startsWith("data:image/")) {
      lruSet(preparedImageCache, cacheKey, result, MAX_PREPARED_CACHE_ENTRIES);
    }
    return result;
  })();

  preparedImageInFlight.set(cacheKey, pending);
  try {
    return await pending;
  } finally {
    if (preparedImageInFlight.get(cacheKey) === pending) {
      preparedImageInFlight.delete(cacheKey);
    }
  }
}

async function dataUrlToPngBlob(dataUrl) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onerror = () => reject(new Error("could not decode image."));
    img.onload = () => {
      const canvas = document.createElement("canvas");
      canvas.width = img.naturalWidth || img.width;
      canvas.height = img.naturalHeight || img.height;
      canvas.getContext("2d").drawImage(img, 0, 0);
      canvas.toBlob((blob) => {
        if (blob) resolve(blob);
        else reject(new Error("could not encode png."));
      }, "image/png");
    };
    img.src = dataUrl;
  });
}

/**
 * 1-click share or clipboard copy for a try-on image.
 * prefers native Web Share (when supported with files), then image clipboard copy, then URL copy.
 */
export async function shareOrCopyImage(imageUrl, title = "klozt look") {
  const src = String(imageUrl || "").trim();
  if (!src) throw new Error("no image to share.");
  const safeDataSrc = src.toLowerCase().startsWith("data:") ? safeRasterImageDataUrl(src, 16 * 1024 * 1024) : "";
  const safeHttpSrc = safeDataSrc ? "" : safePublicImageFetchUrl(src);
  if (!safeDataSrc && !safeHttpSrc) {
    throw new Error("cannot share an unsafe or invalid image url.");
  }

  let dataUrl = safeDataSrc || (await fetchImageViaProxy(safeHttpSrc));
  if (!dataUrl && safeHttpSrc) {
    try {
      const res = await fetch(safeHttpSrc, { credentials: "omit" });
      if (res.ok) {
        const candidate = await blobToDataUrl(await res.blob());
        dataUrl = safeRasterImageDataUrl(candidate, 16 * 1024 * 1024) || null;
      }
    } catch {
      dataUrl = null;
    }
  }

  if (dataUrl) {
    try {
      const pngBlob = await dataUrlToPngBlob(dataUrl);
      const file = new File([pngBlob], "klozt-look.png", { type: "image/png" });
      if (typeof navigator !== "undefined" && navigator.canShare?.({ files: [file] }) && navigator.share) {
        await navigator.share({ title, files: [file] });
        return { method: "share" };
      }
      if (typeof navigator !== "undefined" && navigator.clipboard?.write && typeof ClipboardItem !== "undefined") {
        await navigator.clipboard.write([new ClipboardItem({ "image/png": pngBlob })]);
        return { method: "clipboard" };
      }
    } catch (err) {
      if (err?.name === "AbortError") return { method: "cancelled" };
      // fall through to URL copy or download
    }
  }

  const safeLink = safeExternalHttpUrl(safeHttpSrc);
  if (typeof navigator !== "undefined" && navigator.clipboard?.writeText && safeLink) {
    await navigator.clipboard.writeText(safeLink);
    return { method: "url" };
  }

  // last resort: trigger a clean file download with a validated URL
  const downloadHref = dataUrl || safeLink;
  if (typeof document !== "undefined" && downloadHref) {
    const a = document.createElement("a");
    a.href = downloadHref;
    a.download = "klozt-look.png";
    a.click();
    return { method: "download" };
  }

  throw new Error("could not share image.");
}
