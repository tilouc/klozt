import {
  isDangerousActionLabel,
  isSizeGuideTriggerText,
  scoreGarmentImageCandidate,
  scoreSizeCandidate,
} from "./lib/spatial.js";
import { isSafeSizeGuidePath } from "./lib/url-safety.js";
import {
  detectPageGate,
  detectStoreFromHost,
  extractOfferPrice,
  getStoreExtractor,
  normalizeCurrency,
  parseCondition,
  parsePrice,
  parseSizeLabel,
} from "./lib/hunter.js";
import {
  DEFAULT_COMMANDS,
  matchesShortcutEvent,
  sanitizeSettings,
  SETTINGS_STORAGE_KEY,
} from "./lib/settings.js";
import {
  buildBrandStandardChart,
  detectBrandHint,
  detectProductCategory,
  extractEmbeddedJsonObjects,
  extractFitNotesFromText,
  extractSizeChartFromJsonObject,
  extractSizeTokenFromLabel,
  formatSizeChart,
  isSizeChartTableData,
  isValidSizeToken,
} from "./lib/size-chart.js";
import {
  computeTokenOverlap,
  extractUrlSlugTokens,
  isMetadataFreshForPage,
  isNextDataFreshForPage,
  scoreVisibleProductImage,
  tokenizeProductText,
} from "./lib/product-freshness.js";

// ---------------------------------------------------------------------------
// idempotent guard (safe under programmatic re-injection on extension reload)
// ---------------------------------------------------------------------------

const currentRuntimeId = typeof chrome !== "undefined" ? chrome.runtime?.id || "local" : "local";
if (window.__kloztRuntimeId !== currentRuntimeId) {
  window.__kloztRuntimeId = currentRuntimeId;
  initKloztContent();
}

function initKloztContent() {
  const OVERLAY_HOST_ID = "klozt-overlay-host";
  const isRuntimeAlive = () => Boolean(typeof chrome !== "undefined" && chrome.runtime?.id);

  // remove any orphaned overlay host left behind by a prior extension reload.
  document.getElementById(OVERLAY_HOST_ID)?.remove();

  // -------------------------------------------------------------------------
  // shared dom & url helpers
  // -------------------------------------------------------------------------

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

  function isElementVisible(el) {
    if (!el || !el.isConnected) return false;
    if (el.id === OVERLAY_HOST_ID || el.closest?.(`#${OVERLAY_HOST_ID}`)) return false;
    if (el.closest?.('[aria-hidden="true"], [hidden], [inert]')) return false;
    const style = window.getComputedStyle(el);
    if (style.display === "none" || style.visibility === "hidden") return false;
    if (Number.parseFloat(style.opacity) === 0) return false;
    const rect = el.getBoundingClientRect();
    return rect.width >= 4 && rect.height >= 4;
  }

  function firstText(selectors, maxLength = 300) {
    let hiddenFallback = "";
    for (const selector of selectors) {
      const nodes = document.querySelectorAll(selector);
      for (const el of nodes) {
        if (el.id === OVERLAY_HOST_ID || el.closest?.(`#${OVERLAY_HOST_ID}`)) continue;
        const text = cleanText(el?.innerText || el?.textContent || "", maxLength);
        if (!text) continue;
        if (isElementVisible(el)) return text;
        if (!hiddenFallback && !el.closest?.('[aria-hidden="true"], [hidden], [inert]')) {
          hiddenFallback = text;
        }
      }
    }
    return hiddenFallback;
  }

  function joinUniqueText(selectors, maxLength = 600) {
    const seen = new Set();
    const parts = [];
    for (const selector of selectors) {
      const nodes = document.querySelectorAll(selector);
      for (const node of nodes) {
        if (!isElementVisible(node)) continue;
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
      const picture = el.closest("picture");
      if (picture) {
        for (const source of picture.querySelectorAll("source[srcset]")) {
          const fromSource = pickBestSrcsetUrl(source.getAttribute("srcset"));
          if (fromSource) return fromSource;
        }
      }
      return (
        pickBestSrcsetUrl(el.getAttribute("srcset"))
        || resolveUrl(el.currentSrc || el.getAttribute("src") || el.dataset?.src || el.dataset?.original)
      );
    }
    const nestedImg = el.querySelector?.("img");
    if (nestedImg) return extractImageFromElement(nestedImg);
    return resolveUrl(el.getAttribute?.("content"));
  }

  function firstImage(selectors) {
    let fallbackUrl = null;
    for (const selector of selectors) {
      const nodes = document.querySelectorAll(selector);
      for (const node of nodes) {
        if (node.id === OVERLAY_HOST_ID || node.closest?.(`#${OVERLAY_HOST_ID}`)) continue;
        const url = extractImageFromElement(node);
        if (!url) continue;
        const visNode = node.tagName === "SOURCE" ? node.closest("picture") : node;
        if (isElementVisible(visNode)) return url;
        if (!fallbackUrl && !visNode?.closest?.('[aria-hidden="true"], [hidden], [inert]')) {
          fallbackUrl = url;
        }
      }
    }
    return fallbackUrl;
  }

  const RELATED_SECTION_SELECTOR = [
    '[class*="recommend" i]',
    '[class*="related" i]',
    '[class*="similar" i]',
    '[class*="recently" i]',
    '[class*="also-like" i]',
    '[class*="more-from" i]',
    '[data-testid*="recommend" i]',
    '[data-testid*="related" i]',
    '[data-testid*="similar" i]',
    "aside",
  ].join(", ");

  const GALLERY_SECTION_SELECTOR = [
    '[data-testid*="product" i]',
    '[data-qa*="product" i]',
    '[class*="gallery" i]',
    '[class*="hero" i]',
    '[class*="product-image" i]',
    '[class*="product-media" i]',
    '[class*="pdp" i]',
  ].join(", ");

  function extractPrimaryVisibleImage(liveTitle = "") {
    const images = [...document.querySelectorAll("img")];
    const urlSlugTokens = extractUrlSlugTokens(window.location.href);
    const vw = window.innerWidth || 1280;
    const vh = window.innerHeight || 800;

    let bestUrl = null;
    let bestScore = 0;

    for (const img of images) {
      if (!isElementVisible(img)) continue;
      const src = extractImageFromElement(img);
      if (!src) continue;

      const rect = img.getBoundingClientRect();
      const looksLikeIcon = /(logo|icon|avatar|badge|sprite|flag|payment|visa|mastercard|placeholder|spinner)/i.test(
        `${img.alt || ""} ${img.className || ""} ${img.id || ""} ${src}`,
      );

      const score = scoreVisibleProductImage(
        {
          src,
          alt: img.alt || "",
          title: img.title || "",
          rectWidth: rect.width,
          rectHeight: rect.height,
          rectTop: rect.top,
          rectLeft: rect.left,
          naturalWidth: img.naturalWidth || 0,
          naturalHeight: img.naturalHeight || 0,
          looksLikeIcon,
          inMain: Boolean(img.closest("main, [role='main'], article")),
          inProductGallery: Boolean(img.closest(GALLERY_SECTION_SELECTOR)),
          inRelatedSection: Boolean(img.closest(RELATED_SECTION_SELECTOR)),
          inHeaderOrFooter: Boolean(img.closest("header, nav, footer")),
        },
        { liveTitle, urlSlugTokens, viewportWidth: vw, viewportHeight: vh },
      );

      if (score > bestScore) {
        bestScore = score;
        bestUrl = src;
      }
    }

    return bestUrl;
  }

  function extractLargestDomImage() {
    return extractPrimaryVisibleImage("");
  }

  // -------------------------------------------------------------------------
  // strategy 1: stockx
  // -------------------------------------------------------------------------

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

  // -------------------------------------------------------------------------
  // strategy 2: zara
  // -------------------------------------------------------------------------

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

  // -------------------------------------------------------------------------
  // strategy 3: vinted
  // -------------------------------------------------------------------------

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

  // -------------------------------------------------------------------------
  // strategy 4: goat (Next.js SPA — always read live visible DOM over stale SSR head)
  // -------------------------------------------------------------------------

  function extractGoat() {
    const title = firstText([
      '[data-qa="product_name"]',
      '[data-testid="product-title"]',
      "main h1",
      "h1",
    ], 200);

    const imageUrl =
      extractPrimaryVisibleImage(title)
      || firstImage([
        '[data-qa="product_image"] img',
        'main img[src*="image.goat.com"]',
        'img[src*="image.goat.com"]',
      ]);

    const description = joinUniqueText([
      '[data-qa="product_story"]',
      '[data-testid*="description" i]',
      '[class*="ProductStory" i]',
      '[class*="Facts" i]',
      '[class*="FactList" i]',
      '[class*="Detail" i]',
    ], 500);

    return { title, description, imageUrl };
  }

  // -------------------------------------------------------------------------
  // live visible DOM extractor (always reflects current SPA route n, never stale n-1)
  // -------------------------------------------------------------------------

  function extractLiveDomProduct() {
    const title = firstText([
      "main h1",
      '[data-testid*="product-title" i]',
      '[data-testid*="product-name" i]',
      '[itemprop="name"]',
      "h1",
    ], 200);

    const imageUrl = extractPrimaryVisibleImage(title);

    const description = joinUniqueText([
      'main [itemprop="description"]',
      'main [data-testid*="description" i]',
      'main [class*="product-description" i]',
      'main [class*="description" i]',
      '[itemprop="description"]',
      '[data-testid*="product-description" i]',
    ], 500);

    return { title, description, imageUrl };
  }

  // -------------------------------------------------------------------------
  // smart fallback: json-ld (@type: "Product") — freshness-verified against live route
  // -------------------------------------------------------------------------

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

  function extractJsonLd(liveTitle = "") {
    const scripts = [...document.querySelectorAll('script[type="application/ld+json"]')].reverse();
    const currentUrl = window.location.href;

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

        const candidateUrl =
          (typeof product.url === "string" && product.url)
          || (typeof product.offers?.url === "string" && product.offers.url)
          || (Array.isArray(product.offers) && typeof product.offers[0]?.url === "string" && product.offers[0].url)
          || "";

        if (
          !isMetadataFreshForPage({
            candidateTitle: title,
            candidateUrl,
            candidateDescription: description,
            liveTitle,
            currentUrl,
          })
        ) {
          continue;
        }

        if (title || description || imageUrl) {
          return { title, description, imageUrl };
        }
      } catch {
        // ignore invalid json-ld blocks
      }
    }
    return { title: "", description: "", imageUrl: null };
  }

  // -------------------------------------------------------------------------
  // ultimate fallback: freshness-checked meta tags + live visible DOM
  // -------------------------------------------------------------------------

  function extractGenericFallback(liveTitle = "") {
    const currentUrl = window.location.href;
    const ogUrl = getMetaContent(['meta[property="og:url"]']);
    const ogTitle = cleanText(
      getMetaContent(['meta[property="og:title"]', 'meta[name="twitter:title"]']),
      200,
    );
    const metaDesc = cleanText(
      getMetaContent(['meta[name="description"]', 'meta[property="og:description"]']),
      400,
    );

    const metaIsFresh = isMetadataFreshForPage({
      candidateTitle: ogTitle,
      candidateUrl: ogUrl,
      candidateDescription: metaDesc,
      liveTitle,
      currentUrl,
    });

    const docTitle = cleanText(document.title || "", 200);
    const docTitleFresh = isMetadataFreshForPage({
      candidateTitle: docTitle,
      liveTitle,
      currentUrl,
    });

    const title =
      liveTitle
      || (metaIsFresh ? ogTitle : "")
      || (docTitleFresh ? docTitle : "")
      || docTitle;

    const imageUrl =
      extractPrimaryVisibleImage(title)
      || (metaIsFresh
        ? resolveUrl(
            getMetaContent([
              'meta[property="og:image"]',
              'meta[property="og:image:secure_url"]',
              'meta[name="twitter:image"]',
            ]),
          )
        : null);

    const visibleMainText = cleanText(
      document.querySelector("main")?.innerText || document.body?.innerText || "",
      360,
    );
    const description = (metaIsFresh ? metaDesc : "") || visibleMainText || "";

    return { title, description, imageUrl };
  }

  // -------------------------------------------------------------------------
  // strategy router
  // -------------------------------------------------------------------------

  const SITE_STRATEGIES = [
    { name: "goat", match: (host) => /(^|\.)goat\.com$/i.test(host), extract: extractGoat },
    { name: "stockx", match: (host) => /(^|\.)stockx\.com$/i.test(host), extract: extractStockX },
    { name: "zara", match: (host) => /(^|\.)zara\.com$/i.test(host), extract: extractZara },
    { name: "vinted", match: (host) => /(^|\.)vinted\.[a-z.]+$/i.test(host), extract: extractVinted },
  ];

  let lastScannedRoute = { url: "", title: "" };

  function isLiveHeadingStaleForCurrentUrl(visibleTitle) {
    const currentUrl = window.location.href;
    if (!visibleTitle) return true;
    if (lastScannedRoute.url && lastScannedRoute.url !== currentUrl && visibleTitle === lastScannedRoute.title) {
      return true;
    }
    const slugTokens = extractUrlSlugTokens(currentUrl);
    const descriptiveWordTokens = slugTokens.filter((t) => /^[a-z]{3,}$/.test(t));
    const titleTokens = tokenizeProductText(visibleTitle);
    if (descriptiveWordTokens.length >= 3 && titleTokens.length >= 2) {
      return computeTokenOverlap(slugTokens, titleTokens).matches === 0;
    }
    return false;
  }

  async function waitForSpaRouteToSettle() {
    const initialTitle = firstText(["main h1", "h1"], 200);
    if (!isLiveHeadingStaleForCurrentUrl(initialTitle)) return;

    await new Promise((resolve) => {
      let done = false;
      const finish = () => {
        if (done) return;
        done = true;
        observer.disconnect();
        clearTimeout(timer);
        resolve();
      };

      const check = () => {
        const nextTitle = firstText(["main h1", "h1"], 200);
        if (nextTitle && !isLiveHeadingStaleForCurrentUrl(nextTitle)) {
          // give hero image one brief tick to paint after heading commits
          window.setTimeout(finish, 80);
        }
      };

      const observer = new MutationObserver(check);
      observer.observe(document.documentElement, {
        childList: true,
        subtree: true,
        characterData: true,
      });
      const timer = window.setTimeout(finish, 650);
    });
  }

  function extractProductInfoSync() {
    const hostname = (window.location.hostname || "unknown").toLowerCase();
    const matchedStrategy = SITE_STRATEGIES.find((strategy) => strategy.match(hostname));

    // 1. Live visible DOM ALWAYS takes precedence over SSR head metadata so SPA
    // navigation from product n-1 -> n never returns stale n-1 data.
    const primary = matchedStrategy ? matchedStrategy.extract() : { title: "", description: "", imageUrl: null };
    const liveDom = extractLiveDomProduct();

    const liveMerged = {
      title: primary.title || liveDom.title,
      description: primary.description || liveDom.description,
      imageUrl: primary.imageUrl || liveDom.imageUrl,
    };

    // 2. Freshness-checked JSON-LD only fills missing fields (rejects stale n-1 blocks)
    const needsJsonLd = !liveMerged.title || !liveMerged.description || !liveMerged.imageUrl;
    const jsonLd = needsJsonLd ? extractJsonLd(liveMerged.title) : { title: "", description: "", imageUrl: null };

    const merged = {
      title: liveMerged.title || jsonLd.title,
      description: liveMerged.description || jsonLd.description,
      imageUrl: liveMerged.imageUrl || jsonLd.imageUrl,
    };

    // 3. Freshness-checked generic fallback
    const needsGeneric = !merged.title || !merged.description || !merged.imageUrl;
    const generic = needsGeneric ? extractGenericFallback(merged.title) : { title: "", description: "", imageUrl: null };

    const sizeGuideEl = findSizeGuideTrigger();

    return {
      title: merged.title || generic.title || "untitled product",
      description: merged.description || generic.description || "",
      imageUrl: merged.imageUrl || generic.imageUrl || null,
      source: hostname,
      url: window.location.href,
      hasSizeGuideTrigger: Boolean(sizeGuideEl),
    };
  }

  async function extractProductInfo() {
    await waitForSpaRouteToSettle();
    const base = extractProductInfoSync();
    lastScannedRoute = { url: window.location.href, title: base.title };
    const sizingMeta = await extractAutomaticSizeChart(base, { allowModalPeek: true });
    const price = extractProductPrice();
    return {
      ...base,
      ...sizingMeta,
      priceValue: price?.amount ?? null,
      currency: price?.currency ?? null,
    };
  }

  // -------------------------------------------------------------------------
  // automatic 5-layer size chart extractor (dom, json, controls, guide peek, ref)
  // -------------------------------------------------------------------------

  const SIZE_CHART_IMG_RE =
    /(size[-_ ]?(chart|guide|table|conversion)|guide[-_ ]?des[-_ ]?tailles|tableau[-_ ]?des[-_ ]?tailles|measurements?[-_ ]?(chart|guide|table))/i;
  const IGNORE_IMG_RE = /(logo|icon|avatar|badge|sprite|flag|payment|visa|mastercard|paypal|klarna)/i;

  function extractTableFromElement(el) {
    if (!el) return { headers: [], rows: [] };

    if (el.tagName === "TABLE") {
      const ownRows = [...el.querySelectorAll("tr")].filter((tr) => tr.closest("table") === el);
      if (!ownRows.length) return { headers: [], rows: [] };

      let headers = [];
      const rows = [];

      const theadRows = [...el.querySelectorAll("thead tr")].filter((tr) => tr.closest("table") === el);
      const readRowCells = (tr) => [...tr.querySelectorAll(":scope > th, :scope > td")].map((cell) =>
        (cell.innerText || cell.textContent || "").replace(/\s+/g, " ").trim(),
      );

      let headerRow = null;
      if (theadRows.length) {
        // Pick the widest header row (avoids 1-cell colspan banner rows like "Nike Men's Shoes")
        headerRow = theadRows.reduce((bestRow, row) => {
          const bestCount = bestRow ? readRowCells(bestRow).filter(Boolean).length : 0;
          const rowCount = readRowCells(row).filter(Boolean).length;
          return rowCount >= bestCount ? row : bestRow;
        }, null);
      }

      // When there is no <thead>, skip single-cell colspan banner rows at the top of <tbody>
      let firstContentIdx = 0;
      if (!headerRow) {
        const probeLimit = Math.min(4, ownRows.length);
        const hasMultiCellLater = ownRows.slice(0, Math.min(8, ownRows.length))
          .some((r) => readRowCells(r).filter(Boolean).length >= 2);
        if (hasMultiCellLater) {
          for (let i = 0; i < probeLimit; i += 1) {
            if (readRowCells(ownRows[i]).filter(Boolean).length >= 2) {
              firstContentIdx = i;
              break;
            }
          }
        }
      }

      const firstRow = headerRow || ownRows[firstContentIdx];
      const firstRowCells = readRowCells(firstRow);
      const firstRowAllTh = firstRow.children.length > 0 && [...firstRow.children].every((child) => child.tagName === "TH");

      let startIdx = firstContentIdx;
      if (headerRow) {
        headers = firstRowCells;
        startIdx = ownRows.indexOf(headerRow) + 1;
      } else if (firstRowAllTh && ownRows.length - firstContentIdx >= 2) {
        headers = firstRowCells;
        startIdx = firstContentIdx + 1;
      } else if (ownRows.length - firstContentIdx >= 3) {
        headers = firstRowCells;
        startIdx = firstContentIdx + 1;
      }

      for (let i = startIdx; i < ownRows.length && rows.length < 120; i += 1) {
        const tr = ownRows[i];
        if (tr.closest("thead")) continue;
        const cells = readRowCells(tr);
        if (cells.some(Boolean)) rows.push(cells);
      }

      return { headers, rows };
    }

    // ARIA [role="table"] / [role="grid"]
    const roleRows = [...el.querySelectorAll('[role="row"]')];
    if (!roleRows.length) return { headers: [], rows: [] };

    let headers = [];
    const rows = [];

    for (const rowEl of roleRows) {
      const colHeaders = [...rowEl.querySelectorAll('[role="columnheader"]')].map((c) =>
        (c.innerText || c.textContent || "").replace(/\s+/g, " ").trim(),
      );
      if (colHeaders.length && !headers.length) {
        headers = colHeaders;
        continue;
      }
      const cells = [...rowEl.querySelectorAll('[role="rowheader"], [role="cell"], [role="gridcell"]')].map((c) =>
        (c.innerText || c.textContent || "").replace(/\s+/g, " ").trim(),
      );
      if (cells.some(Boolean)) rows.push(cells);
    }

    if (!headers.length && rows.length >= 3) {
      headers = rows.shift();
    }

    return { headers, rows };
  }

  function isElementRendered(el, allowFadeIn = false) {
    if (!allowFadeIn) return isElementVisible(el);
    if (!el || !el.isConnected) return false;
    if (el.id === OVERLAY_HOST_ID || el.closest?.(`#${OVERLAY_HOST_ID}`)) return false;
    if (el.closest?.('[hidden], [inert]')) return false;
    const style = window.getComputedStyle(el);
    if (style.display === "none" || style.visibility === "hidden") return false;
    const rect = el.getBoundingClientRect();
    return rect.width >= 4 && rect.height >= 4;
  }

  function shareTableGroup(a, b) {
    if (!a || !b) return false;
    if (a.parentElement && a.parentElement === b.parentElement) return true;
    const aAncestors = new Set();
    let cur = a.parentElement;
    for (let depth = 0; depth < 4 && cur; depth += 1) {
      aAncestors.add(cur);
      cur = cur.parentElement;
    }
    cur = b.parentElement;
    for (let depth = 0; depth < 4 && cur; depth += 1) {
      if (aAncestors.has(cur)) return true;
      cur = cur.parentElement;
    }
    const modalSelector = '[role="dialog"], dialog, [class*="modal" i], [class*="popover" i], [class*="size-chart" i], [id*="size-chart" i], [id*="sizechart" i]';
    const aModal = a.closest?.(modalSelector);
    return Boolean(aModal && aModal === b.closest?.(modalSelector));
  }

  function extractDivGridSizeChart(root, options = {}) {
    const scopeSelector =
      '[class*="size-chart" i], [id*="size-chart" i], [id*="sizechart" i], [class*="sizechart" i], [class*="size-guide" i], [role="dialog"], dialog, [class*="modal" i], [class*="popover" i]';
    const scopes = root.querySelectorAll(scopeSelector);
    let best = null;
    let bestScore = 0;

    for (const scope of scopes) {
      if (scope.id === OVERLAY_HOST_ID || scope.closest?.(`#${OVERLAY_HOST_ID}`)) continue;
      if (options.onlyVisible && !isElementRendered(scope, options.allowFadeIn)) continue;

      const containers = [scope, ...scope.querySelectorAll("div, ul, section")].slice(0, 60);
      for (const box of containers) {
        if (options.ignoreSet?.has(box)) continue;
        const children = [...box.children];
        if (children.length < 4 || children.length > 130) continue;

        const rowMatrix = [];
        for (const rowEl of children) {
          const cellEls = [...rowEl.children];
          if (cellEls.length < 2 || cellEls.length > 12) continue;
          const cells = cellEls.map((c) => (c.innerText || c.textContent || "").replace(/\s+/g, " ").trim());
          if (cells.some(Boolean)) rowMatrix.push(cells);
        }
        if (rowMatrix.length < 4) continue;
        const colCounts = rowMatrix.map((r) => r.length);
        const firstCols = colCounts[0];
        const consistentRows = rowMatrix.filter((r) => Math.abs(r.length - firstCols) <= 1);
        if (consistentRows.length < 4) continue;

        const headers = consistentRows[0];
        const rows = consistentRows.slice(1, 121);
        if (!isSizeChartTableData(headers, rows)) continue;

        const score = rows.length * Math.max(headers.length, rows[0]?.length || 0);
        if (score > bestScore) {
          bestScore = score;
          best = { headers, rows };
        }
      }
    }
    return best;
  }

  function extractDomSizeChart(root = document, source = "dom-table", label = "page size chart", options = {}) {
    const candidates = [...root.querySelectorAll('table, [role="table"], [role="grid"]')];
    let best = null;
    let bestScore = 0;

    for (let idx = 0; idx < candidates.length; idx += 1) {
      const el = candidates[idx];
      if (el.id === OVERLAY_HOST_ID || el.closest?.(`#${OVERLAY_HOST_ID}`)) continue;
      if (options.ignoreSet?.has(el)) continue;
      if (options.onlyVisible && !isElementRendered(el, options.allowFadeIn)) continue;

      let { headers, rows } = extractTableFromElement(el);

      // Handle split sticky-header + scrollable-body tables (common in modals such as Amazon Size Chart)
      if (!isSizeChartTableData(headers, rows) && idx > 0 && rows.length >= 2) {
        const prevEl = candidates[idx - 1];
        if (prevEl && shareTableGroup(prevEl, el)) {
          const prevParsed = extractTableFromElement(prevEl);
          const candidateHeaders = prevParsed.headers.length ? prevParsed.headers : prevParsed.rows[0] || [];
          const combinedRows = headers.some(Boolean) ? [headers, ...rows] : rows;
          if (candidateHeaders.length >= 2 && isSizeChartTableData(candidateHeaders, combinedRows)) {
            headers = candidateHeaders;
            rows = combinedRows;
          }
        }
      }

      if (!isSizeChartTableData(headers, rows)) continue;

      const score = rows.length * Math.max(headers.length, rows[0]?.length || 0);
      if (score > bestScore) {
        bestScore = score;
        best = { headers, rows };
      }
    }

    if (!best) {
      best = extractDivGridSizeChart(root, options);
    }

    if (!best) return null;
    return formatSizeChart(best.headers, best.rows, { source, label });
  }

  function extractSizeChartImageUrl(root = document, baseUrl = window.location.href, options = {}) {
    const imgs = root.querySelectorAll("img");
    for (const img of imgs) {
      if (img.id === OVERLAY_HOST_ID || img.closest?.(`#${OVERLAY_HOST_ID}`)) continue;
      if (options.ignoreSet?.has(img)) continue;
      if (options.onlyVisible && !isElementVisible(img)) continue;

      const rawSrc =
        img.currentSrc
        || img.getAttribute("src")
        || img.dataset?.src
        || img.dataset?.original
        || "";
      if (!rawSrc || rawSrc.startsWith("data:image/svg+xml")) continue;

      let resolved = null;
      try {
        resolved = new URL(rawSrc.trim(), baseUrl).href;
      } catch {
        continue;
      }

      const containerHint = img
        .closest('[role="dialog"], dialog, [class*="size" i], [id*="size" i], section, figure')
        ?.querySelector("h1, h2, h3, h4, figcaption, [class*='title' i]")
        ?.textContent || "";

      const fingerprint = `${img.alt || ""} ${img.title || ""} ${img.className || ""} ${img.id || ""} ${resolved} ${containerHint}`;
      if (IGNORE_IMG_RE.test(fingerprint)) continue;
      if (!SIZE_CHART_IMG_RE.test(fingerprint)) continue;

      if (root === document && !options.allowHidden) {
        const rect = img.getBoundingClientRect();
        const width = Math.max(rect.width, img.naturalWidth || 0);
        const height = Math.max(rect.height, img.naturalHeight || 0);
        if (width < 120 && height < 120) continue;
      }

      return resolved;
    }
    return null;
  }

  function extractPageJsonSizing(root = document, context = {}) {
    let chart = null;
    const availableSizes = new Set();
    const fitNotes = new Set();
    const liveTitle = context.liveTitle || "";
    const currentUrl = context.currentUrl || window.location.href;

    const absorb = (parsed) => {
      if (!parsed || typeof parsed !== "object") return;
      const extracted = extractSizeChartFromJsonObject(parsed);
      if (!chart && extracted.chart) chart = extracted.chart;
      for (const s of extracted.availableSizes) availableSizes.add(s);
      for (const note of extracted.fitNotes) fitNotes.add(note);
    };

    const jsonScripts = [
      ...root.querySelectorAll(
        'script[type="application/ld+json"], script#__NEXT_DATA__, script#__NUXT_DATA__, script[type="application/json"], script[type="a-state"], script[type="text/json"]',
      ),
    ].reverse();

    for (const script of jsonScripts) {
      const raw = script.textContent?.trim();
      if (!raw || raw.length > 900_000) continue;
      try {
        const parsed = JSON.parse(raw);

        // reject stale #__NEXT_DATA__ / #__NUXT_DATA__ left behind after SPA navigation
        if (script.id === "__NEXT_DATA__" || script.id === "__NUXT_DATA__") {
          if (!isNextDataFreshForPage(parsed, { liveTitle, currentUrl })) continue;
        }

        // reject stale JSON-LD product blocks belonging to a previous SPA route (n-1)
        if (script.type === "application/ld+json") {
          const product = findProductNode(parsed);
          if (
            product
            && !isMetadataFreshForPage({
              candidateTitle: product.name || "",
              candidateUrl: product.url || product.offers?.url || "",
              candidateDescription: product.description || "",
              liveTitle,
              currentUrl,
            })
          ) {
            continue;
          }
        }

        absorb(parsed);
      } catch {
        // ignore non-json script payloads
      }
    }

    if (!chart || availableSizes.size < 8) {
      const inlineScripts = root.querySelectorAll(
        'script:not([src]):not([type]), script[type="text/javascript"]:not([src])',
      );
      let checked = 0;
      for (const script of inlineScripts) {
        if (checked >= 18) break;
        const text = script.textContent || "";
        if (text.length < 40 || text.length > 800_000) continue;
        if (!/(sizeChart|size_chart|sizeGuide|size_guide|sizingChart|availableSizes|productSizes|sizeOptions|variationValues|size_name|dimensionValuesDisplayData|sortedDimValuesForAllDims)/i.test(text)) {
          continue;
        }
        checked += 1;
        const blocks = extractEmbeddedJsonObjects(text, 6);
        for (const block of blocks) absorb(block);
        if (chart && availableSizes.size >= 12) break;
      }
    }

    return {
      chart,
      availableSizes: [...availableSizes].slice(0, 120),
      fitNotes: [...fitNotes].slice(0, 4),
    };
  }

  function readSizeItemRawText(node) {
    if (!node) return "";
    const dedicated = node.querySelector?.(
      '.swatch-title-text-display, [class*="size-label" i], [class*="size-value" i], [class*="size-name" i], [data-testid*="size-label" i]',
    );
    if (dedicated) {
      const dedicatedText = (dedicated.innerText || dedicated.textContent || "").trim();
      if (dedicatedText) return dedicatedText;
    }
    const directChildren = node.children ? [...node.children] : [];
    if (directChildren.length >= 2 && directChildren.length <= 4) {
      const parts = directChildren
        .map((c) => (c.innerText || c.textContent || "").replace(/\s+/g, " ").trim())
        .filter(Boolean);
      if (parts.length >= 2) return parts.join("\n");
    }
    return (node.innerText || node.textContent || node.getAttribute?.("aria-label") || "").trim();
  }

  function extractLiveAvailableSizes(root = document) {
    const sizes = new Set();
    const addToken = (raw) => {
      if (sizes.size >= 120 || !raw) return;
      const token = extractSizeTokenFromLabel(raw);
      if (token) sizes.add(token);
    };

    // 1. native <select> size dropdowns (include visually-hidden selects such as Amazon's
    // .a-native-dropdown and all listed size options including unavailable ones)
    for (const select of root.querySelectorAll("select")) {
      if (select.disabled || select.getAttribute("aria-disabled") === "true") continue;
      if (select.closest?.("template, [inert], header, nav, footer")) continue;
      const labelText = root === document ? (findLabelForInput(select)?.textContent || "") : "";
      const inSize =
        Boolean(select.closest?.(SIZE_CONTAINER_SELECTOR))
        || /size|taille|talla|gr[öo][ßs]e|pointure/i.test(
          `${select.name} ${select.id} ${select.getAttribute("aria-label") || ""} ${labelText}`,
        );
      if (!inSize) continue;
      for (const option of select.options) {
        const rawOpt =
          option.textContent?.trim()
          || option.label?.trim()
          || option.getAttribute?.("data-a-html-content")?.replace(/<[^>]+>/g, " ").trim()
          || option.value;
        addToken(rawOpt);
      }
    }

    // 2. closed/open custom dropdown items & Amazon Twister size lists (even when off-screen or collapsed)
    const explicitSizeItems = root.querySelectorAll(
      [
        "#inline-twister-row-size_name li",
        "#variation_size_name li",
        '[id*="inline-twister-row-size" i] li',
        'li[id*="size_name" i]',
        'a.a-dropdown-link[id*="size_name" i]',
        '[id*="size_name" i][role="option"]',
        '[id*="size_name" i] [role="option"]',
        '[id*="size_name" i] a.a-dropdown-link',
        '[data-a-dropdown-name*="size" i] li',
        '[role="listbox"][aria-label*="size" i] [role="option"]',
        '[data-testid*="size" i] button',
      ].join(", "),
    );
    for (const item of explicitSizeItems) {
      if (sizes.size >= 120) break;
      if (item.id === OVERLAY_HOST_ID || item.closest?.(`#${OVERLAY_HOST_ID}`)) continue;
      if (item.closest?.("template, [inert], header, nav, footer")) continue;
      const text = readSizeItemRawText(item);
      if (!text || text.length > 96 || isDangerousActionLabel(text)) continue;
      addToken(text);
    }

    // 3. buttons, radios, options, size chips inside size containers (include unavailable/out-of-stock
    // items and collapsed dropdown options so the full storefront size run is captured)
    const containers = root.querySelectorAll(SIZE_CONTAINER_SELECTOR);
    for (const container of containers) {
      if (container.id === OVERLAY_HOST_ID || container.closest?.(`#${OVERLAY_HOST_ID}`)) continue;
      if (container.closest?.("template, [inert], header, nav, footer")) continue;
      const nodes = container.querySelectorAll(
        'button, input[type="radio"], [role="radio"], [role="option"], [role="menuitemradio"], label, li, a, [tabindex="0"]',
      );
      for (const node of nodes) {
        if (sizes.size >= 120) break;
        if (node.id === OVERLAY_HOST_ID || node.closest?.(`#${OVERLAY_HOST_ID}`)) continue;
        if (node.closest?.("template, [inert]")) continue;
        const isDropdownOption =
          node.getAttribute?.("role") === "option"
          || node.classList?.contains("a-dropdown-link")
          || Boolean(node.closest?.('[role="listbox"], [class*="dropdown" i], [class*="popover" i]'));

        let text = "";
        if (node.tagName === "INPUT" && node.type === "radio") {
          const label = root === document ? findLabelForInput(node) : null;
          text = readSizeItemRawText(label) || (node.value || "").trim();
        } else {
          if (root === document && !isDropdownOption && !isElementVisible(node)) continue;
          text = readSizeItemRawText(node);
        }
        if (!text || text.length > 96) continue;
        if (isDangerousActionLabel(text)) continue;
        addToken(text);
      }
    }

    return [...sizes];
  }

  function extractPageFitNotes(root = document, extraDescription = "") {
    const chunks = [];
    if (extraDescription) chunks.push(extraDescription);

    const selectors = [
      '[class*="fit" i]',
      '[class*="size" i]',
      '[class*="desc" i]',
      '[class*="detail" i]',
      '[data-testid*="desc" i]',
      '[data-testid*="fit" i]',
      '[itemprop="description"]',
      "main",
    ];

    let collectedChars = 0;
    for (const selector of selectors) {
      if (collectedChars >= 6500) break;
      const nodes = root.querySelectorAll(selector);
      for (const node of nodes) {
        if (collectedChars >= 6500) break;
        if (node.id === OVERLAY_HOST_ID || node.closest?.(`#${OVERLAY_HOST_ID}`)) continue;
        const text = (node.innerText || node.textContent || "").replace(/\s+/g, " ").trim();
        if (!text || text.length < 16) continue;
        const slice = text.slice(0, 1400);
        chunks.push(slice);
        collectedChars += slice.length;
      }
    }

    return extractFitNotesFromText(chunks.join(". "));
  }

  async function fetchSameOriginDocument(targetUrl) {
    if (!targetUrl) return null;
    let parsed;
    try {
      parsed = new URL(targetUrl, window.location.href);
    } catch {
      return null;
    }
    if (parsed.origin !== window.location.origin || !/^https?:$/.test(parsed.protocol)) {
      return null;
    }
    if (!isSafeSizeGuidePath(parsed.pathname)) {
      return null;
    }
    try {
      const controller = new AbortController();
      const timeoutId = window.setTimeout(() => controller.abort(), 2400);
      const res = await fetch(parsed.href, {
        credentials: "same-origin",
        signal: controller.signal,
      }).finally(() => clearTimeout(timeoutId));
      if (!res.ok) return null;
      if (res.url) {
        try {
          const finalUrl = new URL(res.url);
          if (finalUrl.origin !== window.location.origin || !isSafeSizeGuidePath(finalUrl.pathname)) {
            return null;
          }
        } catch {
          return null;
        }
      }
      const contentLength = Number(res.headers.get("content-length") || 0);
      if (Number.isFinite(contentLength) && contentLength > 1_600_000) return null;
      const contentType = (res.headers.get("content-type") || "").toLowerCase();
      const rawBody = await res.text();
      if (!rawBody || rawBody.length > 1_600_000) return null;

      let html = null;
      if (contentType.includes("text/html") || contentType.includes("application/xhtml")) {
        html = rawBody;
      } else if (contentType.includes("application/json")) {
        try {
          const parsedJson = JSON.parse(rawBody);
          const findHtmlString = (val, depth = 0) => {
            if (depth > 4 || val == null) return null;
            if (typeof val === "string" && /<(?:table|tr|div)\b/i.test(val)) return val;
            if (Array.isArray(val)) {
              for (const entry of val) {
                const hit = findHtmlString(entry, depth + 1);
                if (hit) return hit;
              }
            } else if (typeof val === "object") {
              for (const entry of Object.values(val)) {
                const hit = findHtmlString(entry, depth + 1);
                if (hit) return hit;
              }
            }
            return null;
          };
          html = findHtmlString(parsedJson);
        } catch {
          html = null;
        }
      } else if (/<(?:table|tr)\b/i.test(rawBody)) {
        html = rawBody;
      }

      if (!html) return null;
      return {
        doc: new DOMParser().parseFromString(html, "text/html"),
        url: parsed.href,
      };
    } catch {
      return null;
    }
  }

  function closePeekedModal(triggerEl, priorDialogs) {
    try {
      if (triggerEl.tagName === "SUMMARY") {
        const details = triggerEl.closest("details");
        if (details?.open) {
          details.open = false;
          return;
        }
      }

      const dialogs = document.querySelectorAll(
        'dialog[open], [role="dialog"], [aria-modal="true"], [class*="modal" i], [class*="drawer" i], [class*="sheet" i], [class*="popover" i]',
      );
      for (const dialog of dialogs) {
        if (priorDialogs.has(dialog) || !isElementRendered(dialog, true)) continue;
        const closeBtn = dialog.querySelector(
          'button[aria-label*="close" i], button[aria-label*="fermer" i], [data-testid*="close" i], button[title*="close" i], [role="button"][aria-label*="close" i], button[class*="close" i]',
        );
        if (closeBtn instanceof HTMLElement && isElementRendered(closeBtn, true)) {
          const label = `${closeBtn.innerText || ""} ${closeBtn.getAttribute("aria-label") || ""}`;
          if (!isDangerousActionLabel(label)) {
            closeBtn.click();
            return;
          }
        }
        if (dialog instanceof HTMLDialogElement && dialog.open) {
          dialog.close();
          return;
        }
      }

      // fallback: press Escape (standard accessible modal close)
      const escInit = { key: "Escape", code: "Escape", keyCode: 27, bubbles: true, cancelable: true };
      document.dispatchEvent(new KeyboardEvent("keydown", escInit));
      window.dispatchEvent(new KeyboardEvent("keydown", escInit));

      if (triggerEl.getAttribute("aria-expanded") === "true") {
        triggerEl.click();
      }
    } catch {
      // ignore cleanup errors
    }
  }

  async function peekSizeGuideSource() {
    const trigger = findSizeGuideTrigger();
    if (!trigger?.element) return { chart: null, imageUrl: null, fitNotes: [] };

    const el = trigger.element;
    const safetyText = `${trigger.label} ${el.getAttribute("aria-label") || ""} ${el.getAttribute("title") || ""}`;
    if (isDangerousActionLabel(safetyText)) {
      return { chart: null, imageUrl: null, fitNotes: [] };
    }

    // layer 4a: silent same-origin fetch when trigger is a real link <a href="...">
    if (el.tagName === "A") {
      const rawHref = (el.getAttribute("href") || "").trim();
      const isNavigableLink =
        Boolean(rawHref)
        && !rawHref.startsWith("#")
        && !/^javascript:/i.test(rawHref);

      if (isNavigableLink) {
        const fetched = await fetchSameOriginDocument(rawHref);
        if (!fetched) return { chart: null, imageUrl: null, fitNotes: [] };
        const chart = extractDomSizeChart(fetched.doc, "size-guide-link", "page size guide");
        const imageUrl = chart ? null : extractSizeChartImageUrl(fetched.doc, fetched.url, { allowHidden: true });
        const fitNotes = extractFitNotesFromText(fetched.doc.body?.textContent || "");
        return { chart, imageUrl, fitNotes };
      }
    }

    // layer 4a-bis: silent same-origin fetch for Amazon declarative modal/popover URLs or inlineContent (zero flash)
    const declarativeHost = el.closest?.("[data-a-modal], [data-a-popover]");
    if (declarativeHost) {
      for (const attr of ["data-a-modal", "data-a-popover"]) {
        const rawAttr = declarativeHost.getAttribute(attr);
        if (!rawAttr) continue;
        try {
          const cfg = JSON.parse(rawAttr);
          if (typeof cfg?.inlineContent === "string" && /<(?:table|tr|div)\b/i.test(cfg.inlineContent)) {
            const doc = new DOMParser().parseFromString(cfg.inlineContent, "text/html");
            const chart = extractDomSizeChart(doc, "size-guide-modal", "page size guide");
            const imageUrl = chart ? null : extractSizeChartImageUrl(doc, window.location.href, { allowHidden: true });
            const fitNotes = extractFitNotesFromText(doc.body?.textContent || "");
            if (chart || imageUrl) return { chart, imageUrl, fitNotes };
          }
          if (typeof cfg?.url === "string" && cfg.url.trim()) {
            const fetched = await fetchSameOriginDocument(cfg.url.trim());
            if (fetched) {
              const chart = extractDomSizeChart(fetched.doc, "size-guide-link", "page size guide");
              const imageUrl = chart ? null : extractSizeChartImageUrl(fetched.doc, fetched.url, { allowHidden: true });
              const fitNotes = extractFitNotesFromText(fetched.doc.body?.textContent || "");
              if (chart || imageUrl) return { chart, imageUrl, fitNotes };
            }
          }
        } catch {
          // fall through to click-peek
        }
      }
    }

    // layer 4b: click safe modal/drawer/accordion trigger, read chart, and close immediately
    const existingVisibleTables = new Set(
      [...document.querySelectorAll('table, [role="table"], [role="grid"]')].filter(isElementVisible),
    );
    const existingVisibleImgs = new Set(
      [...document.querySelectorAll("img")].filter(isElementVisible),
    );
    const priorDialogs = new Set(
      [...document.querySelectorAll('dialog[open], [role="dialog"], [aria-modal="true"], [class*="modal" i], [class*="drawer" i], [class*="popover" i]')].filter(isElementVisible),
    );

    let foundChart = null;
    let foundImage = null;
    let foundFitNotes = [];

    const probeModalDom = () => {
      const candidateChart = extractDomSizeChart(document, "size-guide-modal", "page size guide", {
        ignoreSet: existingVisibleTables,
        onlyVisible: true,
        allowFadeIn: true,
      });
      if (candidateChart && (!foundChart || (candidateChart.rows?.length || 0) > (foundChart.rows?.length || 0))) {
        foundChart = candidateChart;
      }
      if (!foundChart && !foundImage) {
        foundImage = extractSizeChartImageUrl(document, window.location.href, {
          ignoreSet: existingVisibleImgs,
          onlyVisible: true,
        });
      }
      if (!foundFitNotes.length) {
        const openDialogs = document.querySelectorAll(
          'dialog[open], [role="dialog"], [aria-modal="true"], [class*="modal" i], [class*="drawer" i], [class*="popover" i]',
        );
        for (const d of openDialogs) {
          if (priorDialogs.has(d) || !isElementRendered(d, true)) continue;
          const notes = extractFitNotesFromText(d.innerText || d.textContent || "");
          if (notes.length) {
            foundFitNotes = notes;
            break;
          }
        }
      }
      return Boolean((foundChart && (foundChart.rows?.length || 0) >= 6) || foundImage);
    };

    try {
      el.click();

      await new Promise((resolve) => {
        let settled = false;
        let settleSmallChartTimer = null;
        const finish = () => {
          if (settled) return;
          settled = true;
          observer.disconnect();
          clearTimeout(maxTimer);
          if (settleSmallChartTimer) clearTimeout(settleSmallChartTimer);
          resolve();
        };

        const checkAndMaybeFinish = () => {
          if (probeModalDom()) {
            finish();
          } else if (foundChart && !settleSmallChartTimer) {
            // If only a tiny table appeared first, give the modal 250ms to render the full chart
            settleSmallChartTimer = window.setTimeout(() => {
              probeModalDom();
              finish();
            }, 250);
          }
        };

        const observer = new MutationObserver(checkAndMaybeFinish);

        observer.observe(document.documentElement, {
          childList: true,
          subtree: true,
          attributes: true,
          attributeFilter: ["open", "style", "class", "hidden", "aria-hidden"],
        });

        // immediate + quick checks for sync / rAF modal rendering
        checkAndMaybeFinish();
        if (settled) return;
        window.setTimeout(() => { if (!settled) checkAndMaybeFinish(); }, 250);
        window.setTimeout(() => { if (!settled) checkAndMaybeFinish(); }, 800);
        const maxTimer = window.setTimeout(() => {
          probeModalDom();
          finish();
        }, 2400);
      });
    } finally {
      closePeekedModal(el, priorDialogs);
    }

    return {
      chart: foundChart,
      imageUrl: foundImage,
      fitNotes: foundFitNotes,
    };
  }

  async function extractAutomaticSizeChart(productMeta = {}, options = {}) {
    const title = productMeta.title || "";
    const description = productMeta.description || "";
    const url = productMeta.url || window.location.href;

    const category = detectProductCategory(title, description, url);
    const brandHint = detectBrandHint(title, url);

    let sizeChart = null;
    let sizeChartImageUrl = null;
    const availableSizes = new Set();
    const fitNotes = new Set();

    const mergeExtras = (sizes = [], notes = []) => {
      for (const s of sizes) if (availableSizes.size < 120) availableSizes.add(s);
      for (const n of notes) if (fitNotes.size < 4) fitNotes.add(n);
    };

    // optional: if user picked a card on a listing page linking to a same-origin product detail page
    if (options.linkedProductUrl && options.linkedProductUrl !== window.location.href) {
      const fetched = await fetchSameOriginDocument(options.linkedProductUrl);
      if (fetched) {
        sizeChart = extractDomSizeChart(fetched.doc, "dom-table", "product size chart");
        const linkedJson = extractPageJsonSizing(fetched.doc, { liveTitle: title, currentUrl: fetched.url });
        if (!sizeChart && linkedJson.chart) sizeChart = linkedJson.chart;
        if (!sizeChart) {
          sizeChartImageUrl = extractSizeChartImageUrl(fetched.doc, fetched.url, { allowHidden: true });
        }
        mergeExtras(linkedJson.availableSizes, linkedJson.fitNotes);
        mergeExtras(extractLiveAvailableSizes(fetched.doc), extractPageFitNotes(fetched.doc, description));
      }
    }

    // layer 1: live & hidden DOM tables + existing size chart image
    if (!sizeChart) {
      sizeChart = extractDomSizeChart(document, "dom-table", "page size chart");
    }
    if (!sizeChart && !sizeChartImageUrl) {
      sizeChartImageUrl = extractSizeChartImageUrl(document, window.location.href);
    }

    // layer 2: structured <script> JSON (__NEXT_DATA__, JSON-LD, Shopify/GOAT/StockX payloads)
    const jsonSizing = extractPageJsonSizing(document, { liveTitle: title, currentUrl: url });
    if (!sizeChart && jsonSizing.chart) {
      sizeChart = jsonSizing.chart;
    }
    mergeExtras(jsonSizing.availableSizes, jsonSizing.fitNotes);

    // layer 3: live size controls & visible page fit notes
    mergeExtras(extractLiveAvailableSizes(document), extractPageFitNotes(document, description));

    // layer 4: auto-peek "size guide" link or modal when no chart was found OR only a small
    // table (< 10 rows) matched in layer 1 (prevents a tiny stray spec table from hiding the real guide)
    const shouldPeekGuide = (!sizeChart || (sizeChart.rows?.length || 0) < 10) && !sizeChartImageUrl;
    if (shouldPeekGuide && options.allowModalPeek !== false) {
      const peeked = await peekSizeGuideSource();
      if (peeked.chart && (!sizeChart || (peeked.chart.rows?.length || 0) > (sizeChart.rows?.length || 0))) {
        sizeChart = peeked.chart;
      }
      if (!sizeChartImageUrl && peeked.imageUrl) sizeChartImageUrl = peeked.imageUrl;
      mergeExtras([], peeked.fitNotes);
    }

    // layer 5: explicit brand/category reference chart fallback so every item has a concrete chart
    if (!sizeChart) {
      sizeChart = buildBrandStandardChart(category, brandHint);
    }

    return {
      category,
      brandHint,
      sizeChart,
      sizeChartImageUrl,
      availableSizes: [...availableSizes].slice(0, 120),
      fitNotes: [...fitNotes].slice(0, 4),
    };
  }

  // -------------------------------------------------------------------------
  // spatial size-option & size-guide finder
  // -------------------------------------------------------------------------

  const SIZE_CONTAINER_SELECTOR = [
    '[class*="size" i]',
    '[id*="size" i]',
    '[data-testid*="size" i]',
    '[data-qa*="size" i]',
    '[aria-label*="size" i]',
    '[aria-label*="taille" i]',
    "fieldset",
    '[role="radiogroup"]',
    '[role="listbox"]',
  ].join(", ");

  function isInsideSizeContainer(el) {
    if (!el) return false;
    return Boolean(el.closest(SIZE_CONTAINER_SELECTOR));
  }

  function findLabelForInput(input) {
    if (input.labels && input.labels.length > 0) return input.labels[0];
    const wrapping = input.closest("label");
    if (wrapping) return wrapping;
    if (input.id) {
      const escaped = typeof CSS !== "undefined" && CSS.escape ? CSS.escape(input.id) : input.id;
      const found = document.querySelector(`label[for="${escaped}"]`);
      if (found) return found;
    }
    return null;
  }

  function isControlDisabled(el) {
    if (!el) return true;
    if (el.disabled) return true;
    if (el.getAttribute?.("aria-disabled") === "true") return true;
    const cls = String(el.className || "").toLowerCase();
    if (/\b(disabled|sold-?out|out-?of-?stock|unavailable)\b/.test(cls)) return true;
    return false;
  }

  function findBestSizeControl(recommendedSize) {
    if (!recommendedSize) return null;
    let best = null;

    const consider = (candidate) => {
      if (!candidate || candidate.score <= 0) return;
      if (!best || candidate.score > best.score) {
        best = candidate;
      }
    };

    // 1. native <select> size dropdowns
    for (const select of document.querySelectorAll("select")) {
      if (!isElementVisible(select) || isControlDisabled(select)) continue;
      const inSize = isInsideSizeContainer(select)
        || /size|taille|talla|gr[öo][ßs]e/i.test(`${select.name} ${select.id} ${select.getAttribute("aria-label") || ""}`);

      for (const option of select.options) {
        const score = scoreSizeCandidate(recommendedSize, option.textContent || "", {
          value: option.value,
          disabled: option.disabled,
          inSizeContainer: inSize,
          isOptionOrRadio: true,
          selected: option.selected,
        });
        if (score >= 0.72) {
          consider({
            kind: "select",
            element: select,
            visualTarget: select,
            optionValue: option.value,
            matchedLabel: (option.textContent || option.value || recommendedSize).trim(),
            score,
          });
        }
      }
    }

    // 2. buttons, radios, labels, aria options & clickable size tiles
    const selector = [
      "button",
      'input[type="radio"]',
      '[role="radio"]',
      '[role="option"]',
      '[role="menuitemradio"]',
      "label",
      '[data-testid*="size" i] li',
      '[data-testid*="size" i] a',
      '[class*="size" i] li',
      '[class*="size" i] a',
      '[class*="size" i] [tabindex="0"]',
    ].join(", ");

    const seen = new Set();
    for (const node of document.querySelectorAll(selector)) {
      if (!(node instanceof HTMLElement)) continue;
      if (seen.has(node)) continue;
      seen.add(node);
      if (node.id === OVERLAY_HOST_ID || node.closest(`#${OVERLAY_HOST_ID}`)) continue;

      let targetEl = node;
      let visualEl = node;
      let text = "";
      let value = "";
      let disabled = isControlDisabled(node);
      let isOptionOrRadio = false;
      let selected = false;

      if (node instanceof HTMLInputElement && node.type === "radio") {
        const label = findLabelForInput(node);
        visualEl = isElementVisible(node) ? node : (label && isElementVisible(label) ? label : null);
        if (!visualEl) continue;
        text = (label?.innerText || label?.textContent || node.value || "").trim();
        value = node.value || "";
        isOptionOrRadio = true;
        selected = node.checked;
        disabled = disabled || isControlDisabled(label);
      } else {
        if (!isElementVisible(node)) continue;
        // skip giant wrapper containers (e.g. a label wrapping a whole form section)
        const rect = node.getBoundingClientRect();
        if (rect.width > 320 || rect.height > 96) continue;
        if (node.tagName === "LABEL") {
          const innerRadio = node.querySelector('input[type="radio"]');
          if (innerRadio) {
            targetEl = innerRadio;
            value = innerRadio.value || "";
            disabled = disabled || isControlDisabled(innerRadio);
            isOptionOrRadio = true;
            selected = innerRadio.checked;
          }
        }
        text = (node.innerText || node.textContent || "").trim();
        const role = (node.getAttribute("role") || "").toLowerCase();
        if (role === "radio" || role === "option" || role === "menuitemradio") {
          isOptionOrRadio = true;
          selected =
            node.getAttribute("aria-checked") === "true"
            || node.getAttribute("aria-selected") === "true"
            || node.getAttribute("aria-pressed") === "true";
        }
      }

      const ariaLabel = node.getAttribute("aria-label") || "";
      const titleAttr = node.getAttribute("title") || "";
      const inSize = isInsideSizeContainer(visualEl);

      // require explicit size container context for generic links/list items/labels
      const genericTag = node.tagName === "A" || node.tagName === "LI" || node.tagName === "DIV" || node.tagName === "SPAN";
      if (genericTag && !inSize && !isOptionOrRadio) continue;

      const score = scoreSizeCandidate(recommendedSize, text, {
        ariaLabel,
        title: titleAttr,
        value,
        disabled,
        inSizeContainer: inSize,
        isOptionOrRadio,
        selected,
      });

      if (score >= 0.72) {
        consider({
          kind: "click",
          element: targetEl,
          visualTarget: visualEl,
          matchedLabel: text || ariaLabel || recommendedSize,
          score,
        });
      }
    }

    return best;
  }

  function findSizeGuideTrigger() {
    const candidates = document.querySelectorAll('button, a, [role="button"], summary');
    for (const el of candidates) {
      if (!(el instanceof HTMLElement) || !isElementVisible(el)) continue;
      if (el.id === OVERLAY_HOST_ID || el.closest(`#${OVERLAY_HOST_ID}`)) continue;
      const rect = el.getBoundingClientRect();
      if (rect.width > 360 || rect.height > 72) continue;
      const text = (el.innerText || el.textContent || el.getAttribute("aria-label") || "").trim();
      if (isSizeGuideTriggerText(text)) {
        return { element: el, label: text };
      }
    }
    return null;
  }

  // -------------------------------------------------------------------------
  // closed shadow root spatial overlay (scroll-locked halos, badges & toasts)
  // -------------------------------------------------------------------------

  let overlayHost = null;
  let overlayShadow = null;
  let haloLayer = null;
  let toastEl = null;
  let toastDot = null;
  let toastText = null;
  let toastTimer = null;
  let flashTimer = null;

  let activeSizeMatch = null;
  let activeGuideTarget = null;
  let sizeBoxEl = null;
  let guideBoxEl = null;
  let guideClearTimer = null;
  let overlayRaf = null;
  let overlayObserver = null;
  let overlayListenersAttached = false;

  function ensureOverlayHost() {
    if (overlayHost && overlayHost.isConnected && overlayShadow) return;

    overlayHost = document.createElement("div");
    overlayHost.id = OVERLAY_HOST_ID;
    overlayHost.style.cssText = "all: initial;";
    overlayShadow = overlayHost.attachShadow({ mode: "closed" });

    const style = document.createElement("style");
    style.textContent = `
      :host { all: initial; }
      .klozt-layer {
        position: fixed;
        inset: 0;
        z-index: 2147483645;
        pointer-events: none;
        overflow: hidden;
      }
      .klozt-halo {
        position: fixed;
        box-sizing: border-box;
        border: 1.5px solid #1a1917;
        border-radius: 2px;
        background: rgba(26, 25, 23, 0.05);
        box-shadow: 0 0 0 1px rgba(251, 249, 244, 0.94);
        transition: border-color 140ms ease, background 140ms ease;
      }
      @keyframes kloztGuidePulse {
        0%, 100% { opacity: 1; }
        50% { opacity: 0.45; }
      }
      .klozt-halo[data-kind="guide"] {
        border: 1.5px solid #1a1917;
        background: rgba(26, 25, 23, 0.04);
        box-shadow: 0 0 0 1px rgba(251, 249, 244, 0.94);
        animation: kloztGuidePulse 1.4s ease-in-out infinite;
      }
      .klozt-halo[data-flash="true"] {
        border-color: #256139;
        background: rgba(37, 97, 57, 0.12);
        box-shadow: 0 0 0 1px rgba(251, 249, 244, 0.94);
      }
      .klozt-pill {
        position: absolute;
        left: -1.5px;
        top: calc(100% + 4px);
        display: inline-flex;
        align-items: center;
        gap: 5px;
        padding: 2px 6px;
        border-radius: 2px;
        background: #1a1917;
        color: #fbf9f4;
        font: 500 10px/1.25 ui-monospace, SFMono-Regular, Menlo, monospace;
        letter-spacing: 0.01em;
        text-transform: lowercase;
        white-space: nowrap;
      }
      .klozt-pill[data-pos="above"] {
        top: auto;
        bottom: calc(100% + 4px);
      }
      .klozt-dot {
        width: 5px;
        height: 5px;
        border-radius: 999px;
        background: #4ade80;
        flex-shrink: 0;
      }
      .klozt-kbd {
        padding: 0 3px;
        border-radius: 1px;
        border: 1px solid rgba(251, 249, 244, 0.28);
        background: rgba(251, 249, 244, 0.14);
        color: #fbf9f4;
        font-size: 9px;
      }
      .klozt-toast {
        position: fixed;
        right: 16px;
        bottom: 16px;
        z-index: 2147483646;
        pointer-events: none;
        display: none;
        align-items: center;
        gap: 7px;
        padding: 7px 12px;
        border-radius: 2px;
        background: #fbf9f4;
        border: 1px solid #1a1917;
        color: #1a1917;
        font: 500 11px/1.35 ui-monospace, SFMono-Regular, Menlo, monospace;
        text-transform: lowercase;
        box-shadow: 0 8px 24px rgba(26, 25, 23, 0.14);
      }
      .klozt-toast[data-visible="true"] {
        display: inline-flex;
      }
      .klozt-toast[data-tone="good"] {
        border-color: #256139;
      }
      .klozt-toast[data-tone="bad"] {
        border-color: #b03227;
      }
      .klozt-toast-dot {
        width: 6px;
        height: 6px;
        border-radius: 999px;
        background: #1a1917;
      }
      .klozt-toast[data-tone="good"] .klozt-toast-dot {
        background: #256139;
      }
      .klozt-toast[data-tone="bad"] .klozt-toast-dot {
        background: #b03227;
      }
    `;

    haloLayer = document.createElement("div");
    haloLayer.className = "klozt-layer";

    toastEl = document.createElement("div");
    toastEl.className = "klozt-toast";
    toastDot = document.createElement("span");
    toastDot.className = "klozt-toast-dot";
    toastText = document.createElement("span");
    toastEl.append(toastDot, toastText);

    overlayShadow.append(style, haloLayer, toastEl);
    document.documentElement.appendChild(overlayHost);
  }

  function showToast(text, tone = "info", durationMs = 2400) {
    ensureOverlayHost();
    if (toastTimer) {
      clearTimeout(toastTimer);
      toastTimer = null;
    }
    toastEl.dataset.tone = tone;
    toastText.textContent = String(text || "").toLowerCase();
    toastEl.dataset.visible = "true";
    toastTimer = window.setTimeout(() => {
      toastTimer = null;
      delete toastEl.dataset.visible;
    }, durationMs);
  }

  function positionBoxOverElement(box, el) {
    if (!box || !el || !el.isConnected) {
      if (box) box.style.display = "none";
      return;
    }
    const rect = el.getBoundingClientRect();
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    if (rect.width < 2 || rect.height < 2 || rect.bottom < 0 || rect.top > vh || rect.right < 0 || rect.left > vw) {
      box.style.display = "none";
      return;
    }
    const pad = 4;
    const left = Math.round(rect.left - pad);
    const top = Math.round(rect.top - pad);
    const width = Math.round(rect.width + pad * 2);
    const height = Math.round(rect.height + pad * 2);

    box.style.display = "block";
    box.style.left = `${left}px`;
    box.style.top = `${top}px`;
    box.style.width = `${width}px`;
    box.style.height = `${height}px`;

    const pill = box.querySelector(".klozt-pill");
    if (pill) {
      if (top + height + 28 > vh) {
        pill.dataset.pos = "above";
      } else {
        delete pill.dataset.pos;
      }
    }
  }

  function repositionHighlights() {
    overlayRaf = null;
    if (activeSizeMatch && sizeBoxEl) {
      positionBoxOverElement(sizeBoxEl, activeSizeMatch.visualTarget);
    }
    if (activeGuideTarget && guideBoxEl) {
      positionBoxOverElement(guideBoxEl, activeGuideTarget.element);
    }
  }

  function scheduleHighlightReposition() {
    if (overlayRaf !== null) return;
    overlayRaf = requestAnimationFrame(repositionHighlights);
  }

  let activeCommands = { ...DEFAULT_COMMANDS };
  let pageTriggerEnabled = false;
  let pageTriggerDismissed = false;
  const PAGE_TRIGGER_HOST_ID = "klozt-page-trigger";

  function removePageTrigger() {
    document.getElementById(PAGE_TRIGGER_HOST_ID)?.remove();
  }

  function isLikelyProductPage() {
    if (!document.body) return false;
    const ogType = document.querySelector('meta[property="og:type"]')?.getAttribute("content") || "";
    if (/product/i.test(ogType)) return true;
    if (document.querySelector('meta[property="product:price:amount"], meta[property="og:price:amount"]')) return true;
    const scripts = document.querySelectorAll('script[type="application/ld+json"]');
    for (const s of scripts) {
      if (/"@type"\s*:\s*"Product"/i.test(s.textContent || "")) return true;
    }
    const price = extractProductPrice();
    const hasSize = Boolean(findSizeGuideTrigger() || document.querySelector('[class*="size" i], [data-testid*="size" i]'));
    return Boolean(price && hasSize);
  }

  function syncPageTrigger() {
    if (!pageTriggerEnabled || pageTriggerDismissed || !isRuntimeAlive()) {
      removePageTrigger();
      return;
    }
    if (!isLikelyProductPage()) {
      removePageTrigger();
      return;
    }
    if (document.getElementById(PAGE_TRIGGER_HOST_ID)) return;

    const host = document.createElement("div");
    host.id = PAGE_TRIGGER_HOST_ID;
    host.style.cssText = "position:fixed;right:16px;bottom:16px;z-index:2147483640;";
    const shadow = host.attachShadow({ mode: "closed" });
    const style = document.createElement("style");
    style.textContent =
      ".wrap{display:inline-flex;align-items:center;background:#fbf9f4;color:#1a1917;border:1px solid #d3cbbd;box-shadow:0 4px 16px rgba(26,25,23,.12);font:500 12px/1 ui-monospace,SFMono-Regular,Menlo,monospace;}"
      + "button{all:unset;cursor:pointer;display:inline-flex;align-items:center;justify-content:center;height:30px;}"
      + ".open{padding:0 11px;letter-spacing:.02em;}.open:hover{background:#ede8de;}"
      + ".close{width:24px;border-left:1px solid #ddd6c9;color:#726c62;}.close:hover{color:#1a1917;background:#ede8de;}";
    const wrap = document.createElement("div");
    wrap.className = "wrap";
    const openBtn = document.createElement("button");
    openBtn.type = "button";
    openBtn.className = "open";
    openBtn.setAttribute("aria-label", "open klozt");
    openBtn.textContent = "klozt";
    openBtn.addEventListener("click", (event) => {
      if (!event.isTrusted || !isRuntimeAlive()) return;
      chrome.runtime.sendMessage({ action: "trigger_command", command: "scan-page" }).catch(() => {});
    });
    const closeBtn = document.createElement("button");
    closeBtn.type = "button";
    closeBtn.className = "close";
    closeBtn.setAttribute("aria-label", "dismiss");
    closeBtn.textContent = "×";
    closeBtn.addEventListener("click", () => {
      pageTriggerDismissed = true;
      removePageTrigger();
    });
    wrap.append(openBtn, closeBtn);
    shadow.append(style, wrap);
    document.documentElement.appendChild(host);
  }

  let pageTriggerLastHref = window.location.href;
  let pageTriggerRouteTimer = null;
  let pageTriggerObserver = null;

  function stopPageTriggerObserver() {
    if (pageTriggerRouteTimer) {
      clearTimeout(pageTriggerRouteTimer);
      pageTriggerRouteTimer = null;
    }
    if (pageTriggerObserver) {
      pageTriggerObserver.disconnect();
      pageTriggerObserver = null;
    }
  }

  function startPageTriggerObserver() {
    if (pageTriggerObserver || !document.documentElement) return;
    pageTriggerObserver = new MutationObserver(() => {
      if (!pageTriggerEnabled || pageTriggerRouteTimer) return;
      pageTriggerRouteTimer = window.setTimeout(() => {
        pageTriggerRouteTimer = null;
        if (window.location.href !== pageTriggerLastHref) {
          pageTriggerLastHref = window.location.href;
          pageTriggerDismissed = false;
        }
        syncPageTrigger();
      }, 450);
    });
    pageTriggerObserver.observe(document.documentElement, { childList: true, subtree: true });
  }

  function applyStoredSettings(raw) {
    const clean = sanitizeSettings(raw);
    activeCommands = clean.commands;
    pageTriggerEnabled = Boolean(clean.pageTrigger);
    if (pageTriggerEnabled) {
      startPageTriggerObserver();
    } else {
      stopPageTriggerObserver();
    }
    syncPageTrigger();
  }

  window.addEventListener("popstate", () => {
    if (!pageTriggerEnabled) return;
    pageTriggerLastHref = window.location.href;
    pageTriggerDismissed = false;
    window.setTimeout(syncPageTrigger, 350);
  });

  function syncCommandsFromStorage() {
    try {
      if (typeof chrome !== "undefined" && chrome.storage?.local) {
        chrome.storage.local.get([SETTINGS_STORAGE_KEY], (result) => {
          if (chrome.runtime?.lastError) return;
          if (result?.[SETTINGS_STORAGE_KEY]) {
            applyStoredSettings(result[SETTINGS_STORAGE_KEY]);
          }
        });
      }
    } catch {
      // ignore storage read errors
    }
  }

  syncCommandsFromStorage();

  if (typeof chrome !== "undefined" && chrome.storage?.onChanged) {
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area !== "local" || !changes[SETTINGS_STORAGE_KEY]?.newValue) return;
      applyStoredSettings(changes[SETTINGS_STORAGE_KEY].newValue);
    });
  }

  function isEditableTarget(el) {
    if (!el) return false;
    if (el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement || el.isContentEditable) return true;
    if (el instanceof HTMLInputElement) {
      return !["radio", "checkbox", "button", "submit", "reset"].includes(el.type.toLowerCase());
    }
    return false;
  }

  window.addEventListener("keydown", (event) => {
    if (!event.isTrusted || !isRuntimeAlive()) return;
    if (isEditableTarget(document.activeElement)) return;
    if (matchesShortcutEvent(event, activeCommands.scanPage)) {
      event.preventDefault();
      chrome.runtime.sendMessage({ action: "trigger_command", command: "scan-page" }).catch(() => {});
    } else if (matchesShortcutEvent(event, activeCommands.pickGarment)) {
      event.preventDefault();
      chrome.runtime.sendMessage({ action: "trigger_command", command: "pick-garment" }).catch(() => {});
    }
  }, true);

  function onHighlightKeyDown(event) {
    if (!event.isTrusted) return;
    if (!isRuntimeAlive()) {
      clearHighlights();
      return;
    }
    if (!activeSizeMatch && !activeGuideTarget) return;

    if (event.key === "Escape") {
      event.preventDefault();
      clearHighlights();
      return;
    }

    if (activeSizeMatch && activeCommands.confirmSize && matchesShortcutEvent(event, activeCommands.confirmSize)) {
      if (isEditableTarget(document.activeElement)) return;

      event.preventDefault();
      event.stopImmediatePropagation();
      const result = applyMatchedSize(activeSizeMatch);
      if (result.ok) {
        chrome.runtime
          .sendMessage({ action: "size_selected_on_page", size: result.size })
          .catch(() => {});
      }
    }
  }

  function attachHighlightListeners() {
    if (overlayListenersAttached) return;
    overlayListenersAttached = true;
    window.addEventListener("scroll", scheduleHighlightReposition, { capture: true, passive: true });
    window.addEventListener("resize", scheduleHighlightReposition, { passive: true });
    window.addEventListener("keydown", onHighlightKeyDown, true);
  }

  function detachHighlightListeners() {
    if (!overlayListenersAttached) return;
    overlayListenersAttached = false;
    window.removeEventListener("scroll", scheduleHighlightReposition, { capture: true });
    window.removeEventListener("resize", scheduleHighlightReposition);
    window.removeEventListener("keydown", onHighlightKeyDown, true);
    if (overlayRaf !== null) {
      cancelAnimationFrame(overlayRaf);
      overlayRaf = null;
    }
    overlayObserver?.disconnect();
    overlayObserver = null;
  }

  function clearHighlights() {
    activeSizeMatch = null;
    activeGuideTarget = null;
    sizeBoxEl = null;
    guideBoxEl = null;
    if (guideClearTimer) {
      clearTimeout(guideClearTimer);
      guideClearTimer = null;
    }
    if (flashTimer) {
      clearTimeout(flashTimer);
      flashTimer = null;
    }
    detachHighlightListeners();
    if (haloLayer) haloLayer.replaceChildren();
  }

  function renderHighlightBox(kind, labelText, kbdText) {
    const box = document.createElement("div");
    box.className = "klozt-halo";
    box.dataset.kind = kind;

    const pill = document.createElement("div");
    pill.className = "klozt-pill";

    const dot = document.createElement("span");
    dot.className = "klozt-dot";

    const text = document.createElement("span");
    text.textContent = labelText;

    pill.append(dot, text);
    if (kbdText) {
      const kbd = document.createElement("span");
      kbd.className = "klozt-kbd";
      kbd.textContent = kbdText;
      pill.append(kbd);
    }

    box.append(pill);
    return box;
  }

  function highlightRecommendedSize(recommendedSize, options = {}) {
    const match = findBestSizeControl(recommendedSize);
    if (!match) {
      return { found: false };
    }

    ensureOverlayHost();
    if (sizeBoxEl) {
      sizeBoxEl.remove();
      sizeBoxEl = null;
    }

    activeSizeMatch = { ...match, recommendedSize: String(recommendedSize).trim().toLowerCase() };
    const confirmKbd = activeCommands.confirmSize && activeCommands.confirmSize !== "off"
      ? activeCommands.confirmSize
      : "";
    sizeBoxEl = renderHighlightBox("size", `klozt pick · ${activeSizeMatch.recommendedSize}`, confirmKbd);
    haloLayer.append(sizeBoxEl);

    if (options.scrollIntoView) {
      match.visualTarget.scrollIntoView({ behavior: "smooth", block: "center", inline: "nearest" });
    }

    overlayObserver?.disconnect();
    overlayObserver = new ResizeObserver(() => scheduleHighlightReposition());
    overlayObserver.observe(match.visualTarget);

    attachHighlightListeners();
    repositionHighlights();

    return {
      found: true,
      matchedLabel: match.matchedLabel,
      kind: match.kind,
    };
  }

  function pointAtSizeGuide() {
    const found = findSizeGuideTrigger();
    if (!found?.element) return { found: false };

    ensureOverlayHost();
    if (guideBoxEl) {
      guideBoxEl.remove();
      guideBoxEl = null;
    }
    if (guideClearTimer) {
      clearTimeout(guideClearTimer);
      guideClearTimer = null;
    }

    activeGuideTarget = found;
    // Clean outline strictly around the trigger with ZERO floating pill covering neighboring controls
    const box = document.createElement("div");
    box.className = "klozt-halo";
    box.dataset.kind = "guide";
    guideBoxEl = box;
    haloLayer.append(guideBoxEl);

    found.element.scrollIntoView({ behavior: "smooth", block: "center", inline: "nearest" });
    found.element.addEventListener("click", () => clearHighlights(), { once: true });

    if (!overlayObserver) {
      overlayObserver = new ResizeObserver(() => scheduleHighlightReposition());
    }
    overlayObserver.observe(found.element);

    attachHighlightListeners();
    repositionHighlights();

    guideClearTimer = window.setTimeout(() => {
      guideClearTimer = null;
      if (guideBoxEl) {
        guideBoxEl.remove();
        guideBoxEl = null;
        activeGuideTarget = null;
        if (!activeSizeMatch) detachHighlightListeners();
      }
    }, 4500);

    return { found: true, label: found.label };
  }

  function applyMatchedSize(match) {
    if (!match || !match.element?.isConnected) {
      return { ok: false, error: "size option is no longer on this page." };
    }

    // defense-in-depth safety check: never click checkout / add-to-cart controls.
    const safetyText = [
      match.matchedLabel,
      match.element.innerText,
      match.element.getAttribute?.("aria-label"),
      match.visualTarget?.innerText,
    ]
      .filter(Boolean)
      .join(" ");
    if (isDangerousActionLabel(safetyText)) {
      return { ok: false, error: "blocked unsafe action button." };
    }

    try {
      match.visualTarget.scrollIntoView({ block: "nearest", inline: "nearest" });
      if (match.kind === "select" && match.element instanceof HTMLSelectElement) {
        const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value")?.set;
        if (setter) setter.call(match.element, match.optionValue);
        else match.element.value = match.optionValue;
        match.element.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
        match.element.dispatchEvent(new Event("change", { bubbles: true, composed: true }));
      } else {
        match.visualTarget.focus?.({ preventScroll: true });
        match.visualTarget.click();
        if (match.element !== match.visualTarget && match.element instanceof HTMLInputElement && !match.element.checked) {
          match.element.click();
        }
      }

      if (sizeBoxEl) {
        sizeBoxEl.dataset.flash = "true";
        const boxToRemove = sizeBoxEl;
        activeSizeMatch = null;
        if (flashTimer) clearTimeout(flashTimer);
        flashTimer = window.setTimeout(() => {
          flashTimer = null;
          boxToRemove.remove();
          if (sizeBoxEl === boxToRemove) sizeBoxEl = null;
          if (!activeSizeMatch && !activeGuideTarget) detachHighlightListeners();
        }, 700);
      }

      const sizeLabel = match.recommendedSize || match.matchedLabel || "";
      showToast(`selected size ${sizeLabel}`, "good", 2200);
      return { ok: true, size: sizeLabel };
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : "could not select size." };
    }
  }

  // -------------------------------------------------------------------------
  // dual-mode overlay: size-guide crop + circle-to-try-on garment picker
  // -------------------------------------------------------------------------

  let activeCropCleanup = null;

  function cancelAreaSelection(notify = false, reason = "cancelled", mode = "size_guide") {
    if (activeCropCleanup) {
      const cleanup = activeCropCleanup;
      activeCropCleanup = null;
      cleanup();
    }
    if (notify && isRuntimeAlive()) {
      chrome.runtime.sendMessage({ action: "crop_cancelled", mode, reason }).catch(() => {});
    }
  }

  function findBestGarmentImage(selection) {
    const imgs = [...document.querySelectorAll("img")];
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    let best = null;

    for (const img of imgs) {
      if (!isElementVisible(img)) continue;
      if (img.id === OVERLAY_HOST_ID || img.closest(`#${OVERLAY_HOST_ID}`)) continue;
      const src = extractImageFromElement(img);
      if (!src) continue;

      const rect = img.getBoundingClientRect();
      if (rect.bottom < 0 || rect.top > vh || rect.right < 0 || rect.left > vw) continue;

      const looksLikeIcon = /logo|icon|avatar|badge|sprite|flag/i.test(
        `${img.alt || ""} ${img.className || ""} ${src}`,
      );

      const score = scoreGarmentImageCandidate(rect, selection, {
        viewportWidth: vw,
        viewportHeight: vh,
        naturalWidth: img.naturalWidth || 0,
        naturalHeight: img.naturalHeight || 0,
        looksLikeIcon,
        mode: selection.kind,
      });

      if (score >= 0.55 && (!best || score > best.score)) {
        best = { img, src, rect, score };
      }
    }

    return best;
  }

  function deriveGarmentLabel(img) {
    const alt = cleanText(img?.alt || "", 120);
    if (alt && alt.length >= 4 && !/^(image|photo|product|picture)$/i.test(alt)) return alt;

    const card = img?.closest("article, li, a, [data-testid*='product' i], [class*='product' i], [class*='card' i]");
    if (card) {
      const heading = card.querySelector("h1, h2, h3, h4, [class*='title' i], [class*='name' i]");
      const headingText = cleanText(heading?.innerText || heading?.textContent || "", 120);
      if (headingText) return headingText;
    }

    return firstText(["h1"], 120) || cleanText(document.title || "picked garment", 120);
  }

  function startAreaSelection(mode = "size_guide") {
    cancelAreaSelection(false, "replaced", mode);
    const isGarmentPick = mode === "pick_garment";

    const overlay = document.createElement("div");
    overlay.id = "klozt-crop-overlay";
    Object.assign(overlay.style, {
      position: "fixed",
      inset: "0",
      zIndex: "2147483647",
      background: isGarmentPick ? "rgba(26, 25, 23, 0.16)" : "rgba(26, 25, 23, 0.26)",
      cursor: "crosshair",
      userSelect: "none",
      WebkitUserSelect: "none",
    });

    overlay.tabIndex = -1;
    overlay.style.outline = "none";

    const hint = document.createElement("div");
    Object.assign(hint.style, {
      position: "fixed",
      top: "16px",
      left: "50%",
      transform: "translateX(-50%)",
      display: "inline-flex",
      alignItems: "center",
      gap: "10px",
      padding: "6px 12px",
      background: "#fbf9f4",
      color: "#1a1917",
      border: "1px solid #1a1917",
      fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace",
      fontSize: "11.5px",
      letterSpacing: "0.02em",
      textTransform: "lowercase",
      pointerEvents: "auto",
      zIndex: "2147483647",
      boxShadow: "0 8px 24px rgba(26, 25, 23, 0.15)",
    });

    const hintLabel = document.createElement("span");
    hintLabel.textContent = isGarmentPick ? "click photo or drag · esc" : "drag size chart · esc";

    const hintClose = document.createElement("button");
    hintClose.type = "button";
    hintClose.textContent = "×";
    hintClose.setAttribute("aria-label", "cancel");
    Object.assign(hintClose.style, {
      border: "none",
      background: "transparent",
      color: "#1a1917",
      fontFamily: "inherit",
      fontSize: "15px",
      lineHeight: "1",
      padding: "0 2px",
      cursor: "pointer",
    });
    hintClose.addEventListener("mousedown", (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
    });
    hintClose.addEventListener("click", (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      cancelAreaSelection(true, "capture cancelled.", mode);
    });
    hint.append(hintLabel, hintClose);

    const snapFrame = document.createElement("div");
    snapFrame.id = "klozt-snap-preview";
    Object.assign(snapFrame.style, {
      position: "fixed",
      display: "none",
      border: "2px dashed #fbf9f4",
      boxShadow: "0 0 0 2px rgba(26, 25, 23, 0.8)",
      background: "rgba(251, 249, 244, 0.16)",
      pointerEvents: "none",
      transition: "left 60ms ease-out, top 60ms ease-out, width 60ms ease-out, height 60ms ease-out",
    });

    const snapTag = document.createElement("div");
    snapTag.textContent = "pick";
    Object.assign(snapTag.style, {
      position: "absolute",
      left: "-2px",
      top: "-24px",
      padding: "2px 7px",
      background: "#fbf9f4",
      color: "#1a1917",
      border: "1px solid #1a1917",
      fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace",
      fontSize: "10px",
      textTransform: "lowercase",
      whiteSpace: "nowrap",
    });
    snapFrame.appendChild(snapTag);

    const selectionBox = document.createElement("div");
    selectionBox.id = "klozt-crop-selection";
    Object.assign(selectionBox.style, {
      position: "fixed",
      display: "none",
      border: "2px solid #fbf9f4",
      boxShadow: "0 0 0 1px #1a1917",
      background: "rgba(251, 249, 244, 0.2)",
      pointerEvents: "none",
    });

    overlay.append(hint, snapFrame, selectionBox);
    ensureOverlayHost();
    overlayShadow.appendChild(overlay);
    try {
      overlay.focus({ preventScroll: true });
    } catch {
      // ignore focus restrictions
    }

    let dragging = false;
    let startX = 0;
    let startY = 0;
    let currentRect = { x: 0, y: 0, width: 0, height: 0 };
    let hoveredGarment = null;

    const updateSnapPreview = (clientX, clientY) => {
      if (!isGarmentPick || dragging) {
        snapFrame.style.display = "none";
        return;
      }
      hoveredGarment = findBestGarmentImage({ kind: "point", x: clientX, y: clientY });
      if (!hoveredGarment) {
        snapFrame.style.display = "none";
        return;
      }
      const r = hoveredGarment.rect;
      Object.assign(snapFrame.style, {
        display: "block",
        left: `${Math.round(r.left)}px`,
        top: `${Math.round(r.top)}px`,
        width: `${Math.round(r.width)}px`,
        height: `${Math.round(r.height)}px`,
      });
      snapTag.style.top = r.top < 28 ? `${Math.round(r.height + 4)}px` : "-24px";
    };

    const updateBox = (clientX, clientY) => {
      const x = Math.min(startX, clientX);
      const y = Math.min(startY, clientY);
      const width = Math.abs(clientX - startX);
      const height = Math.abs(clientY - startY);
      currentRect = { x, y, width, height };
      if (width >= 6 || height >= 6) {
        snapFrame.style.display = "none";
        Object.assign(selectionBox.style, {
          display: "block",
          left: `${x}px`,
          top: `${y}px`,
          width: `${width}px`,
          height: `${height}px`,
        });
      }
    };

    const emitPickedGarment = async (match) => {
      const title = deriveGarmentLabel(match.img);
      const hostname = (window.location.hostname || "page").toLowerCase();
      const cardLinkEl = match.img?.closest?.("a[href]")
        || match.img?.closest?.("article, li, [class*='product' i], [class*='card' i]")?.querySelector?.("a[href]");
      const linkedProductUrl = resolveUrl(cardLinkEl?.getAttribute?.("href"));
      const itemUrl = linkedProductUrl || window.location.href;

      showToast(`picked ${title.slice(0, 32)}`, "good", 2000);
      const sizingMeta = await extractAutomaticSizeChart(
        { title, description: title, url: itemUrl },
        { linkedProductUrl, allowModalPeek: true },
      );

      if (isRuntimeAlive()) {
        chrome.runtime
          .sendMessage({
            action: "garment_picked",
            garment: {
              title,
              description: title,
              imageUrl: match.src,
              source: hostname,
              url: itemUrl,
              hasSizeGuideTrigger: Boolean(findSizeGuideTrigger()),
              ...sizingMeta,
            },
          })
          .catch(() => {});
      }
    };

    const onMouseDown = (event) => {
      if (!event.isTrusted || event.button !== 0) return;
      event.preventDefault();
      dragging = true;
      startX = event.clientX;
      startY = event.clientY;
      currentRect = { x: startX, y: startY, width: 0, height: 0 };
      if (isGarmentPick) {
        hoveredGarment = findBestGarmentImage({ kind: "point", x: event.clientX, y: event.clientY });
      }
    };

    const onMouseMove = (event) => {
      if (dragging) {
        event.preventDefault();
        updateBox(event.clientX, event.clientY);
      } else if (isGarmentPick) {
        updateSnapPreview(event.clientX, event.clientY);
      }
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

      const clickedMatch = hoveredGarment;
      cancelAreaSelection(false, "done", mode);

      // single-click garment snap
      if (isGarmentPick && rect.width < 12 && rect.height < 12) {
        if (clickedMatch) {
          void emitPickedGarment(clickedMatch);
          return;
        }
        if (isRuntimeAlive()) {
          chrome.runtime
            .sendMessage({
              action: "crop_cancelled",
              mode,
              reason: "no photo found — click a photo or drag.",
            })
            .catch(() => {});
        }
        return;
      }

      if (rect.width < 10 || rect.height < 10) {
        if (isRuntimeAlive()) {
          chrome.runtime
            .sendMessage({
              action: "crop_cancelled",
              mode,
              reason: "selection too small.",
            })
            .catch(() => {});
        }
        return;
      }

      // in pick_garment mode, if the drawn box tightly wraps a whole garment <img>,
      // prefer the crisp original high-res image URL over a viewport screenshot crop.
      if (isGarmentPick) {
        const dragMatch = findBestGarmentImage({ kind: "drag", ...rect });
        if (dragMatch && dragMatch.score >= 0.78) {
          const imgArea = dragMatch.rect.width * dragMatch.rect.height;
          const overlapW = Math.max(0, Math.min(dragMatch.rect.right, rect.x + rect.width) - Math.max(dragMatch.rect.left, rect.x));
          const overlapH = Math.max(0, Math.min(dragMatch.rect.bottom, rect.y + rect.height) - Math.max(dragMatch.rect.top, rect.y));
          const coverageOfImage = (overlapW * overlapH) / Math.max(1, imgArea);
          if (coverageOfImage >= 0.7) {
            void emitPickedGarment(dragMatch);
            return;
          }
        }
      }

      // wait two frames so the dimmed overlay is completely gone before captureVisibleTab fires.
      requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          void (async () => {
            if (!isRuntimeAlive()) return;
            let meta = null;
            if (isGarmentPick) {
              const pickedTitle = firstText(["h1"], 120) || cleanText(document.title || "cropped garment", 120);
              const sizingMeta = await extractAutomaticSizeChart(
                { title: pickedTitle, description: pickedTitle, url: window.location.href },
                { allowModalPeek: false },
              );
              meta = {
                title: pickedTitle,
                source: (window.location.hostname || "page").toLowerCase(),
                url: window.location.href,
                hasSizeGuideTrigger: Boolean(findSizeGuideTrigger()),
                ...sizingMeta,
              };
            }
            chrome.runtime
              .sendMessage({
                action: "crop_selected",
                mode,
                rect,
                meta,
              })
              .catch(() => {});
          })();
        });
      });
    };

    const onKeyDown = (event) => {
      if (!event.isTrusted) return;
      if (!isRuntimeAlive()) {
        cancelAreaSelection(false, "invalidated", mode);
        return;
      }
      if (event.key === "Escape" || event.code === "Escape" || event.keyCode === 27) {
        event.preventDefault();
        event.stopImmediatePropagation();
        cancelAreaSelection(true, "capture cancelled.", mode);
      }
    };

    const onContextMenu = (event) => {
      event.preventDefault();
      cancelAreaSelection(true, "capture cancelled.", mode);
    };

    overlay.addEventListener("mousedown", onMouseDown);
    overlay.addEventListener("contextmenu", onContextMenu);
    window.addEventListener("mousemove", onMouseMove, true);
    window.addEventListener("mouseup", onMouseUp, true);
    window.addEventListener("keydown", onKeyDown, true);
    document.addEventListener("keydown", onKeyDown, true);

    activeCropCleanup = () => {
      overlay.removeEventListener("mousedown", onMouseDown);
      overlay.removeEventListener("contextmenu", onContextMenu);
      window.removeEventListener("mousemove", onMouseMove, true);
      window.removeEventListener("mouseup", onMouseUp, true);
      window.removeEventListener("keydown", onKeyDown, true);
      document.removeEventListener("keydown", onKeyDown, true);
      overlay.remove();
    };
  }

  // -------------------------------------------------------------------------
  // read-only multi-store search listing scraper (for blue tab group hunter)
  // -------------------------------------------------------------------------

  const PRICE_TEXT_RE = /(?:[€$£]\s*\d[\d.,\s]*|\d[\d.,\s]*\s*(?:€|\$|£|eur|usd|gbp))/i;

  function readFirstText(root, selectors, maxLen = 120) {
    for (const selector of selectors) {
      let el = null;
      try {
        el = root.querySelector(selector);
      } catch {
        el = null;
      }
      const text = cleanText(el?.innerText || el?.textContent || "", maxLen);
      if (text) return text;
    }
    return "";
  }

  function extractSearchListings(storeHint = "", limit = 8) {
    const store = storeHint || detectStoreFromHost(window.location.hostname);
    const extractor = getStoreExtractor(store);
    const cardSelectors = extractor.cards;

    const seenUrls = new Set();
    const results = [];

    const considerCard = (card) => {
      if (results.length >= limit) return;
      const link = card.tagName === "A" ? card : card.querySelector("a[href]");
      if (!link) return;
      const href = resolveUrl(link.getAttribute("href"));
      if (!href || !href.startsWith("http")) return;
      if (/\/(cart|checkout|login|signin|account|help|privacy|terms)\b/i.test(href)) return;

      const dedupeKey = href.split("#")[0];
      if (seenUrls.has(dedupeKey)) return;

      const img = card.querySelector("img");
      if (!img) return;
      const rect = img.getBoundingClientRect();
      if (rect.width < 60 || rect.height < 60) return;
      const imageUrl = extractImageFromElement(img);
      if (!imageUrl) return;

      const rawTitle =
        readFirstText(card, extractor.title, 120)
        || cleanText(img.alt || link.getAttribute("title") || link.getAttribute("aria-label") || "", 120);
      if (!rawTitle || rawTitle.length < 3) return;

      const cardText = String(card.innerText || card.textContent || "");
      const priceSource = readFirstText(card, extractor.price, 80) || cardText;
      const priceMatch = PRICE_TEXT_RE.exec(priceSource);
      const priceText = priceMatch ? priceMatch[0].replace(/\s+/g, " ").trim() : "";
      const parsedPrice = parsePrice(priceText);

      const sizeLabel = parseSizeLabel(readFirstText(card, extractor.size, 60)) || parseSizeLabel(cardText);
      const condition = parseCondition(readFirstText(card, extractor.condition, 80))
        || parseCondition(cardText)
        || extractor.defaultCondition;

      seenUrls.add(dedupeKey);
      results.push({
        title: rawTitle,
        url: href,
        imageUrl,
        store,
        priceText,
        priceValue: parsedPrice?.amount ?? null,
        currency: parsedPrice?.currency ?? null,
        sizeLabel,
        condition,
      });
    };

    for (const selector of cardSelectors) {
      if (results.length >= limit) break;
      const nodes = document.querySelectorAll(selector);
      for (const node of nodes) {
        considerCard(node);
        if (results.length >= limit) break;
      }
      // stop before the broad `a[href]` fallback if structured storefront cards already matched
      if (results.length >= 2 && selector !== "a[href]") break;
    }

    return results;
  }

  function detectCurrentPageGate(itemCount) {
    const hasCaptchaFrame = Boolean(
      document.querySelector(
        'iframe[src*="captcha" i], iframe[src*="challenges.cloudflare.com" i], iframe[title*="challenge" i], #px-captcha, .g-recaptcha, .h-captcha, [data-sitekey]',
      ),
    );
    return detectPageGate({
      url: window.location.href,
      title: document.title || "",
      text: document.body?.innerText || "",
      hasPasswordField: Boolean(document.querySelector('input[type="password"]')),
      hasCaptchaFrame,
      itemCount,
    });
  }

  function waitForSearchListings(storeHint = "", limit = 8, maxWaitMs = 4500) {
    const targetQuick = Math.min(limit, 6);
    const attempt = () => {
      const items = extractSearchListings(storeHint, limit);
      const gate = detectCurrentPageGate(items.length);
      return { items, gate };
    };

    const initial = attempt();
    if (
      initial.gate
      || maxWaitMs <= 0
      || initial.items.length >= targetQuick
      || (initial.items.length >= 2 && document.readyState === "complete")
    ) {
      return Promise.resolve(initial);
    }

    return new Promise((resolve) => {
      let settled = false;
      let throttleTimer = null;
      let settleTimer = null;

      const finish = (payload) => {
        if (settled) return;
        settled = true;
        if (throttleTimer) clearTimeout(throttleTimer);
        if (settleTimer) clearTimeout(settleTimer);
        clearTimeout(hardTimer);
        observer.disconnect();
        resolve(payload);
      };

      const check = () => {
        if (settled) return;
        const current = attempt();
        if (current.gate || current.items.length >= targetQuick) {
          finish(current);
          return;
        }
        // If we already have >= 2 items while the grid is still hydrating,
        // wait at most 180ms for remaining cards then return immediately.
        if (current.items.length >= 2 && !settleTimer) {
          settleTimer = window.setTimeout(() => {
            finish(attempt());
          }, 180);
        }
      };

      if (initial.items.length >= 2) {
        settleTimer = window.setTimeout(() => finish(attempt()), 180);
      }

      const observer = new MutationObserver(() => {
        if (throttleTimer || settled) return;
        throttleTimer = window.setTimeout(() => {
          throttleTimer = null;
          check();
        }, 140);
      });

      if (document.documentElement) {
        observer.observe(document.documentElement, { childList: true, subtree: true });
      }

      const hardTimer = window.setTimeout(() => {
        finish(attempt());
      }, maxWaitMs);
    });
  }

  // reads the current product offer price from meta tags, microdata, or JSON-LD offers.
  function extractProductPrice() {
    const metaAmount = document.querySelector('meta[property="product:price:amount"], meta[property="og:price:amount"], meta[itemprop="price"]');
    const metaCurrency = document.querySelector('meta[property="product:price:currency"], meta[property="og:price:currency"], meta[itemprop="priceCurrency"]');
    const amount = Number.parseFloat(String(metaAmount?.getAttribute("content") || "").replace(",", "."));
    if (Number.isFinite(amount) && amount > 0) {
      return { amount, currency: normalizeCurrency(metaCurrency?.getAttribute("content"), "eur") };
    }
    for (const script of document.querySelectorAll('script[type="application/ld+json"]')) {
      let parsed = null;
      try {
        parsed = JSON.parse(script.textContent || "");
      } catch {
        continue;
      }
      const offer = extractOfferPrice(parsed);
      if (offer) return offer;
    }
    const visible = document.querySelector('[itemprop="price"], [data-testid*="price" i], [class*="product-price" i], [class*="ProductPrice" i]');
    return parsePrice(cleanText(visible?.getAttribute?.("content") || visible?.innerText || "", 40));
  }

  // -------------------------------------------------------------------------
  // runtime message bridge
  // -------------------------------------------------------------------------

  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    switch (message?.action) {
      case "PING_KLOZT":
        sendResponse({ ok: true });
        return false;

      case "GET_PRODUCT_INFO":
        extractProductInfo()
          .then((info) => sendResponse(info))
          .catch(() => sendResponse(extractProductInfoSync()));
        return true;

      case "EXTRACT_SEARCH_RESULTS": {
        const limit = message.limit || 8;
        const waitMs = typeof message.waitMs === "number" && message.waitMs > 0 ? Math.min(message.waitMs, 8000) : 0;
        if (waitMs > 0) {
          waitForSearchListings(message.store, limit, waitMs)
            .then(({ items, gate }) => sendResponse({ ok: true, items, gate }))
            .catch(() => sendResponse({ ok: true, items: [], gate: null }));
          return true;
        }
        const items = extractSearchListings(message.store, limit);
        sendResponse({ ok: true, items, gate: detectCurrentPageGate(items.length) });
        return false;
      }

      case "start_crop":
        startAreaSelection(message.mode || "size_guide");
        sendResponse({ started: true, mode: message.mode || "size_guide" });
        return false;

      case "cancel_crop":
        cancelAreaSelection(false, "cancelled", message.mode || "size_guide");
        sendResponse({ cancelled: true });
        return false;

      case "highlight_size":
        sendResponse(
          highlightRecommendedSize(message.size, {
            scrollIntoView: message.scrollIntoView === true,
          }),
        );
        return false;

      case "select_size": {
        const target = activeSizeMatch && (!message.size || activeSizeMatch.recommendedSize === String(message.size).trim().toLowerCase())
          ? activeSizeMatch
          : findBestSizeControl(message.size);
        if (!target) {
          sendResponse({ ok: false, error: `could not find size ${message.size || ""} on this page.` });
          return false;
        }
        sendResponse(applyMatchedSize({ ...target, recommendedSize: String(message.size || target.recommendedSize || "").trim().toLowerCase() }));
        return false;
      }

      case "point_size_guide":
        sendResponse(pointAtSizeGuide());
        return false;

      case "clear_highlights":
        clearHighlights();
        sendResponse({ ok: true });
        return false;

      default:
        return false;
    }
  });

  window.addEventListener("pagehide", () => {
    clearHighlights();
    cancelAreaSelection(false);
    stopPageTriggerObserver();
    removePageTrigger();
  });
}
