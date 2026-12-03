// ---------------------------------------------------------------------------
// shared dom & url helpers
// ---------------------------------------------------------------------------

function resolveUrl(value) {
  if (!value || typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!trimmed || trimmed.startsWith("data:image/svg+xml")) return null;
  try {
    return new URL(trimmed, window.location.href).href;
  } catch {
    return null;
  }
}

function pickBestSrcsetUrl(srcset) {
  if (!srcset || typeof srcset !== "string") return null;
  const candidates = srcset
    .split(",")
    .map((entry) => entry.trim().split(/\s+/))
    .map(([url, descriptor]) => {
      const weight = descriptor?.endsWith("w")
        ? Number.parseInt(descriptor, 10)
        : descriptor?.endsWith("x")
          ? Math.round(Number.parseFloat(descriptor) * 1000)
          : 0;
      return { url: resolveUrl(url), weight: Number.isFinite(weight) ? weight : 0 };
    })
    .filter((entry) => Boolean(entry.url))
    .sort((a, b) => b.weight - a.weight);

  return candidates[0]?.url || null;
}

function cleanText(value, maxLength = 500) {
  if (!value || typeof value !== "string") return "";
  const normalized = value.replace(/\s+/g, " ").trim().toLowerCase();
  if (!normalized) return "";
  return normalized.length > maxLength ? `${normalized.slice(0, maxLength).trimEnd()}…` : normalized;
}

function getMetaContent(selectors) {
  for (const selector of selectors) {
    const content = document.querySelector(selector)?.getAttribute("content")?.trim();
    if (content) return content;
  }
  return "";
}

function firstText(selectors, maxLength = 300) {
  for (const selector of selectors) {
    const el = document.querySelector(selector);
    const text = cleanText(el?.innerText || el?.textContent || "", maxLength);
    if (text) return text;
  }
  return "";
}

function joinUniqueText(selectors, maxLength = 600) {
  const seen = new Set();
  const parts = [];
  for (const selector of selectors) {
    const nodes = document.querySelectorAll(selector);
    for (const node of nodes) {
      const text = cleanText(node?.innerText || node?.textContent || "", maxLength);
      if (text && !seen.has(text)) {
        seen.add(text);
        parts.push(text);
      }
    }
  }
  return cleanText(parts.join(" · "), maxLength);
}

function extractImageFromElement(el) {
  if (!el) return null;
  if (el.tagName === "SOURCE") {
    return pickBestSrcsetUrl(el.getAttribute("srcset"));
  }
  if (el.tagName === "IMG") {
    return (
      pickBestSrcsetUrl(el.getAttribute("srcset"))
      || resolveUrl(el.currentSrc || el.getAttribute("src") || el.dataset?.src || el.dataset?.original)
    );
  }
  const nestedImg = el.querySelector("img");
  if (nestedImg) return extractImageFromElement(nestedImg);
  return resolveUrl(el.getAttribute("content"));
}

function firstImage(selectors) {
  for (const selector of selectors) {
    const nodes = document.querySelectorAll(selector);
    for (const node of nodes) {
      const url = extractImageFromElement(node);
      if (url) return url;
    }
  }
  return null;
}

function extractLargestDomImage() {
  const images = [...document.querySelectorAll("img")];
  let bestUrl = null;
  let bestArea = 0;
  let firstFallback = null;

  for (const img of images) {
    const src = extractImageFromElement(img);
    if (!src) continue;
    if (!firstFallback) firstFallback = src;

    const rect = img.getBoundingClientRect();
    const width = Math.max(rect.width, img.naturalWidth || 0);
    const height = Math.max(rect.height, img.naturalHeight || 0);
    const area = width * height;

    if (width >= 80 && height >= 80 && area > bestArea) {
      bestArea = area;
      bestUrl = src;
    }
  }

  return bestUrl || firstFallback || null;
}

// ---------------------------------------------------------------------------
// strategy 1: stockx
// ---------------------------------------------------------------------------

function extractStockX() {
  const primaryTitle = firstText([
    '[data-component="primary-product-title"]',
    '[data-testid="product-title"]',
    'h1[data-component="product-title"]',
    "h1",
  ], 180);

  const secondaryTitle = firstText([
    '[data-component="secondary-product-title"]',
    '[data-testid="product-subtitle"]',
  ], 120);

  const title = secondaryTitle && !primaryTitle.includes(secondaryTitle)
    ? cleanText(`${primaryTitle} ${secondaryTitle}`, 220)
    : primaryTitle;

  const imageUrl = firstImage([
    '[data-testid="product-detail-image"] img',
    '[data-component="ProductImage"] img',
    '[data-testid="product-media"] img',
    'img[src*="images.stockx.com"]',
    'picture source[srcset*="images.stockx.com"]',
  ]);

  const description = joinUniqueText([
    '[data-testid="product-description"]',
    '[data-component="ProductDescription"]',
    '[data-testid="product-traits"]',
  ], 500);

  return { title, description, imageUrl };
}

// ---------------------------------------------------------------------------
// strategy 2: zara
// ---------------------------------------------------------------------------

function extractZara() {
  const title = firstText([
    "h1.product-detail-info__header-name",
    '[data-qa-qualifier="product-detail-info-name"]',
    ".product-detail-info__title h1",
    "h1",
  ], 200);

  const imageUrl = firstImage([
    "ul.product-detail-images__images picture source",
    "ul.product-detail-images__images img.media-image__image",
    ".product-detail-view__main-image img",
    ".product-detail-images img",
    'img.media-image__image[src*="static.zara.net"]',
    'img[src*="static.zara.net"]',
  ]);

  const description = joinUniqueText([
    ".product-detail-description .expandable-text__inner-content",
    ".product-detail-description",
    ".product-detail-size-info",
    ".product-detail-extra-detail__section",
    '[data-qa-id="product-detail-composition"]',
    ".product-detail-composition",
  ], 600);

  return { title, description, imageUrl };
}

// ---------------------------------------------------------------------------
// strategy 3: vinted (all regional domains: .com, .fr, .co.uk, .de, .es, etc.)
// ---------------------------------------------------------------------------

function extractVinted() {
  const title = firstText([
    '[data-testid="item-page-summary-plugin"] h1',
    '[data-testid="item-title"]',
    'h1[itemprop="name"]',
    ".details-list__item-title",
    "h1",
  ], 200);

  const imageUrl = firstImage([
    '[data-testid="item-photo-1"] img',
    '[data-testid^="item-photo"] img',
    ".item-photo img",
    ".item-photos img",
    'img[src*="vinted.net"]',
  ]);

  const description = joinUniqueText([
    '[itemprop="description"]',
    '[data-testid="item-description"]',
    '[data-testid="item-attributes-brand"]',
    '[data-testid="item-attributes-size"]',
    '[data-testid="item-attributes-status"]',
    ".details-list--info",
  ], 600);

  return { title, description, imageUrl };
}

// ---------------------------------------------------------------------------
// smart fallback: json-ld (@type: "Product")
// ---------------------------------------------------------------------------

function isProductType(typeValue) {
  if (!typeValue) return false;
  const list = Array.isArray(typeValue) ? typeValue : [typeValue];
  return list.some((entry) => typeof entry === "string" && /^(product|productgroup)$/i.test(entry.trim()));
}

function findProductNode(node) {
  if (!node || typeof node !== "object") return null;
  if (Array.isArray(node)) {
    for (const item of node) {
      const found = findProductNode(item);
      if (found) return found;
    }
    return null;
  }
  if (isProductType(node["@type"])) return node;
  if (Array.isArray(node["@graph"])) {
    const found = findProductNode(node["@graph"]);
    if (found) return found;
  }
  if (node.mainEntity) {
    const found = findProductNode(node.mainEntity);
    if (found) return found;
  }
  return null;
}

function extractJsonLdImage(imageField) {
  if (!imageField) return null;
  if (typeof imageField === "string") return resolveUrl(imageField);
  if (Array.isArray(imageField)) {
    for (const entry of imageField) {
      const resolved = extractJsonLdImage(entry);
      if (resolved) return resolved;
    }
    return null;
  }
  if (typeof imageField === "object") {
    return resolveUrl(imageField.url || imageField.contentUrl || imageField["@id"]);
  }
  return null;
}

function extractJsonLd() {
  const scripts = document.querySelectorAll('script[type="application/ld+json"]');
  for (const script of scripts) {
    const raw = script.textContent?.trim();
    if (!raw) continue;
    try {
      const parsed = JSON.parse(raw);
      const product = findProductNode(parsed);
      if (!product) continue;

      const brandName = typeof product.brand === "string"
        ? product.brand
        : product.brand?.name || "";
      const title = cleanText(product.name || "", 200);
      const detailParts = [
        brandName ? `brand: ${brandName}` : "",
        product.material ? `material: ${product.material}` : "",
        product.size ? `size: ${product.size}` : "",
        product.description || "",
      ].filter(Boolean);
      const description = cleanText(detailParts.join(" · "), 500);
      const imageUrl = extractJsonLdImage(product.image);

      if (title || description || imageUrl) {
        return { title, description, imageUrl };
      }
    } catch {
      // ignore invalid json-ld blocks
    }
  }
  return { title: "", description: "", imageUrl: null };
}

// ---------------------------------------------------------------------------
// ultimate fallback: og:image + h1 / meta description
// ---------------------------------------------------------------------------

function extractGenericFallback() {
  const title = cleanText(
    firstText(["h1"], 200)
      || getMetaContent(['meta[property="og:title"]', 'meta[name="twitter:title"]'])
      || document.title,
    200,
  );

  const imageUrl = resolveUrl(
    getMetaContent([
      'meta[property="og:image"]',
      'meta[property="og:image:secure_url"]',
      'meta[name="twitter:image"]',
    ]),
  ) || extractLargestDomImage();

  const description = cleanText(
    getMetaContent(['meta[name="description"]', 'meta[property="og:description"]'])
      || document.body?.innerText
      || "",
    400,
  );

  return { title, description, imageUrl };
}

// ---------------------------------------------------------------------------
// strategy router
// ---------------------------------------------------------------------------

const SITE_STRATEGIES = [
  { name: "stockx", match: (host) => /(^|\.)stockx\.com$/i.test(host), extract: extractStockX },
  { name: "zara", match: (host) => /(^|\.)zara\.com$/i.test(host), extract: extractZara },
  { name: "vinted", match: (host) => /(^|\.)vinted\.[a-z.]+$/i.test(host), extract: extractVinted },
];

function extractProductInfo() {
  const hostname = (window.location.hostname || "unknown").toLowerCase();
  const matchedStrategy = SITE_STRATEGIES.find((strategy) => strategy.match(hostname));

  const primary = matchedStrategy ? matchedStrategy.extract() : { title: "", description: "", imageUrl: null };
  const needsJsonLd = !primary.title || !primary.description || !primary.imageUrl;
  const jsonLd = needsJsonLd ? extractJsonLd() : { title: "", description: "", imageUrl: null };

  const merged = {
    title: primary.title || jsonLd.title,
    description: primary.description || jsonLd.description,
    imageUrl: primary.imageUrl || jsonLd.imageUrl,
  };

  const needsGeneric = !merged.title || !merged.description || !merged.imageUrl;
  const generic = needsGeneric ? extractGenericFallback() : { title: "", description: "", imageUrl: null };

  return {
    title: merged.title || generic.title || "untitled product",
    description: merged.description || generic.description || "",
    imageUrl: merged.imageUrl || generic.imageUrl || null,
    source: hostname,
    url: window.location.href,
  };
}

// ---------------------------------------------------------------------------
// manual drag-to-crop overlay for size guide capture
// ---------------------------------------------------------------------------

let activeCropCleanup = null;

function cancelAreaSelection(notify = false, reason = "cancelled") {
  if (activeCropCleanup) {
    const cleanup = activeCropCleanup;
    activeCropCleanup = null;
    cleanup();
  }
  if (notify) {
    chrome.runtime.sendMessage({ action: "crop_cancelled", reason });
  }
}

function startAreaSelection() {
  cancelAreaSelection(false);

  const overlay = document.createElement("div");
  overlay.id = "klozt-crop-overlay";
  Object.assign(overlay.style, {
    position: "fixed",
    inset: "0",
    zIndex: "2147483647",
    background: "rgba(25, 25, 25, 0.35)",
    cursor: "crosshair",
    userSelect: "none",
    WebkitUserSelect: "none",
  });

  const hint = document.createElement("div");
  hint.textContent = "drag to select size guide · esc to cancel";
  Object.assign(hint.style, {
    position: "fixed",
    top: "16px",
    left: "50%",
    transform: "translateX(-50%)",
    padding: "6px 12px",
    background: "#191919",
    color: "#f4f0e8",
    fontFamily: "system-ui, -apple-system, sans-serif",
    fontSize: "12px",
    letterSpacing: "0.02em",
    textTransform: "lowercase",
    pointerEvents: "none",
    zIndex: "2147483647",
  });

  const selectionBox = document.createElement("div");
  selectionBox.id = "klozt-crop-selection";
  Object.assign(selectionBox.style, {
    position: "fixed",
    display: "none",
    border: "2px solid #f4f0e8",
    boxShadow: "0 0 0 1px #191919",
    background: "rgba(244, 240, 232, 0.14)",
    pointerEvents: "none",
  });

  overlay.appendChild(hint);
  overlay.appendChild(selectionBox);
  document.documentElement.appendChild(overlay);

  let dragging = false;
  let startX = 0;
  let startY = 0;
  let currentRect = { x: 0, y: 0, width: 0, height: 0 };

  const updateBox = (clientX, clientY) => {
    const x = Math.min(startX, clientX);
    const y = Math.min(startY, clientY);
    const width = Math.abs(clientX - startX);
    const height = Math.abs(clientY - startY);
    currentRect = { x, y, width, height };
    Object.assign(selectionBox.style, {
      display: "block",
      left: `${x}px`,
      top: `${y}px`,
      width: `${width}px`,
      height: `${height}px`,
    });
  };

  const onMouseDown = (event) => {
    if (event.button !== 0) return;
    event.preventDefault();
    dragging = true;
    startX = event.clientX;
    startY = event.clientY;
    updateBox(event.clientX, event.clientY);
  };

  const onMouseMove = (event) => {
    if (!dragging) return;
    event.preventDefault();
    updateBox(event.clientX, event.clientY);
  };

  const onMouseUp = (event) => {
    if (!dragging) return;
    event.preventDefault();
    dragging = false;
    updateBox(event.clientX, event.clientY);

    const rect = {
      ...currentRect,
      viewportWidth: window.innerWidth,
      viewportHeight: window.innerHeight,
      devicePixelRatio: window.devicePixelRatio || 1,
    };

    cancelAreaSelection(false);

    if (rect.width < 10 || rect.height < 10) {
      chrome.runtime.sendMessage({
        action: "crop_cancelled",
        reason: "selection was too small. drag a larger box over the size guide.",
      });
      return;
    }

    // wait two frames so the dimmed overlay is completely gone before captureVisibleTab fires.
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        chrome.runtime.sendMessage({ action: "crop_selected", rect });
      });
    });
  };

  const onKeyDown = (event) => {
    if (event.key === "Escape") {
      event.preventDefault();
      cancelAreaSelection(true, "capture cancelled.");
    }
  };

  overlay.addEventListener("mousedown", onMouseDown);
  window.addEventListener("mousemove", onMouseMove, true);
  window.addEventListener("mouseup", onMouseUp, true);
  window.addEventListener("keydown", onKeyDown, true);

  activeCropCleanup = () => {
    overlay.removeEventListener("mousedown", onMouseDown);
    window.removeEventListener("mousemove", onMouseMove, true);
    window.removeEventListener("mouseup", onMouseUp, true);
    window.removeEventListener("keydown", onKeyDown, true);
    overlay.remove();
  };
}

// ---------------------------------------------------------------------------
// runtime message bridge
// ---------------------------------------------------------------------------

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message?.action === "GET_PRODUCT_INFO") {
    sendResponse(extractProductInfo());
  } else if (message?.action === "start_crop") {
    startAreaSelection();
    sendResponse({ started: true });
  } else if (message?.action === "cancel_crop") {
    cancelAreaSelection(false);
    sendResponse({ cancelled: true });
  }
});
