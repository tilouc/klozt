// pure multi-layer size chart detection, structured table normalization,
// hydration-JSON extraction, fit-note extraction, and brand/category reference
// charts. zero DOM or chrome API dependencies so every rule is unit-tested.

import { applyFitAdjustment, normalizeFitPreference } from "./fit-engine.js";

const FOOTWEAR_RE =
  /\b(sneaker|sneakers|shoe|shoes|trainer|trainers|boot|boots|loafer|loafers|mule|mules|sandal|sandals|slide|slides|cleat|cleats|runner|runners|basket|baskets|chaussure|chaussures|jordan|lebron|dunk|air\s+max|air\s+force|yeezy|samba|gazelle|gel-?kayano|xt-?6|550|990|2002r|campus\s+00|af1|kobe|kd\s*\d+|vomero|pegasus|ultraboost|stan\s+smith)\b/i;

const BOTTOMS_RE =
  /\b(pant|pants|trouser|trousers|jean|jeans|denim|cargo|cargos|chino|chinos|short|shorts|jogger|joggers|sweatpant|sweatpants|pantalon|bermuda|skirt|jupe)\b/i;

const OUTERWEAR_RE =
  /\b(jacket|coat|parka|puffer|blouson|veste|manteau|trench|bomber|anorak|overshirt|blazer|doudoune|windbreaker)\b/i;

const TOPS_RE =
  /\b(tee|t-?shirt|shirt|polo|hoodie|sweatshirt|sweater|knit|knitwear|pull|pullover|cardigan|crewneck|chemise|top|tank|jersey|fleece)\b/i;

const SIZE_HEADER_RE =
  /\b(size|sizes|taille|tailles|talla|größe|pointure|eu|europe|us|uk|fr|de|it|jp|japan|cn|chn|kr|br|au|mx|cm|mm|in|inch|inches|chest|poitrine|bust|buste|waist|tour\s+de\s+taille|hip|hips|hanches|length|longueur|inseam|entrejambe|shoulder|shoulders|[eé]paule|sleeve|manche|foot|pied|insole|semelle|mondo|heel[- ]to[- ]toe|width|largeur|collar|neck|brand\s+size|men|women|unisex|youth|kids|toddler|infant|height|weight|thigh|rise|hem)\b/i;

const FRACTION_PART = "(?:\\s+\\d\\/\\d|[¼½¾⅓⅔])";

const SIZE_CELL_RE =
  /^(?:xxxs|xxs|xs|s|m|l|xl|xxl|xxxl|2xl|3xl|4xl|5xl|6xl|os|one\s*size|taille\s*unique|(?:xxxs|xxs|xs|s|m|l|xl|xxl|2xl|3xl|4xl)\s*[/\-]\s*(?:xxxs|xxs|xs|s|m|l|xl|xxl|2xl|3xl|4xl|p|g|tg)|(?:eu|us|uk|fr|it|jp|w|m|wmns)?\s*\d{1,3}(?:[.,]\d{1,2})?(?:\s+\d\/\d|[¼½¾⅓⅔])?(?:\s*[-–/]\s*(?:(?:eu|us|uk|fr|it|jp|w|m|wmns)\s*)?\d{1,3}(?:[.,]\d{1,2})?(?:\s+\d\/\d|[¼½¾⅓⅔])?)?(?:\s*(?:cm|mm|in|["”″]))?)$/i;

const SINGLE_SIZE_CORE =
  "(?:xxxs|xxs|xs|s|m|l|xl|xxl|xxxl|2xl|3xl|4xl|5xl|6xl|os|one\\s*size|taille\\s*unique|t[1-6]|w?\\d{2}\\s*(?:w\\s*)?[/x-]\\s*l?\\d{2}\\s*l?|(?:eu|us|uk|fr|de|it|jp|cn|cm|w|m|wmns)\\s*\\d{1,2}(?:[.,]5)?(?:" + FRACTION_PART + ")?(?:\\s*(?:wide|x-?wide|extra\\s+wide|narrow|regular|medium|d\\(m\\)(?:\\s*us)?|b\\(m\\)(?:\\s*us)?|d|2e|4e|b|m|w|men|women|wmns|us|uk|eu|y|c))?|\\d{1,2}(?:[.,]5)?(?:" + FRACTION_PART + ")?(?:\\s*[-–]\\s*\\d{1,2}(?:[.,]5)?)?(?:\\s*(?:eu|us|uk|fr|de|it|jp|cn|cm|wide|x-?wide|extra\\s+wide|narrow|regular|medium|d\\(m\\)(?:\\s*us)?|b\\(m\\)(?:\\s*us)?|2e(?:\\s*us)?|4e(?:\\s*us)?|d(?:\\s*us)?|b(?:\\s*us)?|m(?:\\s*us)?|w(?:\\s*us)?|men|women|wmns|y|c|big\\s+kid|little\\s+kid|toddler|infant|\\(us\\s*(?:men|women)\\)))?(?:\\s*(?:wide|x-?wide|extra\\s+wide|narrow|regular|medium|us|uk|eu|men|women))?)";

const STRICT_LIVE_SIZE_RE = new RegExp(
  `^(?:${SINGLE_SIZE_CORE}(?:\\s*\\/\\s*(?:${SINGLE_SIZE_CORE}|p|g|tg))?|${SINGLE_SIZE_CORE}\\s*\\(\\s*${SINGLE_SIZE_CORE}\\s*\\))$`,
  "i",
);

const SIZE_LABEL_NOISE_RE =
  /(?:\s*[-–—|·•,]\s*|\s+\(?\s*)(?:currently\s+unavailable|temporarily\s+out\s+of\s+stock|out\s+of\s+stock|sold\s+out|unavailable|in\s+stock|low\s+(?:in\s+)?stock|few\s+left|only\s+\d+\s+left|last\s+(?:one|item|pair)|notify\s+me|email\s+me|waitlist|back\s*order(?:ed)?|pre-?order|see\s+(?:available\s+)?options?|épuisé|indisponible|en\s+stock|dernier\s+article|plus\s+que\s+\d+).*$/i;

const SIZE_PRICE_SUFFIX_RE =
  /(?:\s*(?:[-–—|·•(]\s*)?(?:[$€£¥]\s*\d[\d.,]*|(?:usd|eur|gbp|cad|aud)\s*\d[\d.,]*)|(?:\s+|[-–—|·•(]\s*)(?:\d[\d.,]*\s*[$€£¥](?!\d)|\d[\d.,]*\s*(?:usd|eur|gbp|cad|aud)\b))\)?.*$/i;

const FIT_NOTE_RE =
  /([^.!?\n]{0,70}\b(?:runs\s+(?:small|large|big|true\s+to\s+size|narrow|wide)|true\s+to\s+size|size\s+(?:up|down)|half\s+a?\s*size\s+(?:up|down)|taille\s+(?:petit|grand|normalement|juste)|prendre\s+une\s+taille\s+(?:au[- ]dessus|en\s+dessous)|(?:regular|relaxed|oversized|boxy|slim|loose|cropped|tailored|athletic)\s+fit|coupe\s+(?:ample|ajust[eé]e|droite|oversize|boxy|courte)|model\s+(?:is|measures)\s+[^.!?\n]{4,60}|le\s+mannequin\s+mesure\s+[^.!?\n]{4,60})[^.!?\n]{0,90})/gi;

const CHART_KEY_RE =
  /(size.?chart|size.?guide|sizing|measurement|size.?conversion|size.?table|size.?map|dimensions)/i;

const AVAILABLE_SIZE_KEY_RE =
  /^(sizes?|size_name|sizeName|sizeValues|sizeList|availableSizes|productSizes|sizeOptions|variants|skus|offers)$/i;

const FIT_KEY_RE =
  /(fit|sizing|sizeAndFit|modelHeight|modelSize|fitAdvice|fitNotes|sizeRecommendation|fitDescription)/i;

export function detectProductCategory(title = "", description = "", url = "") {
  const combined = `${title} ${description} ${url}`.toLowerCase();
  if (/\/sneakers\//i.test(url) || FOOTWEAR_RE.test(combined)) return "footwear";
  if (BOTTOMS_RE.test(title) || BOTTOMS_RE.test(url)) return "bottoms";
  if (OUTERWEAR_RE.test(title) || OUTERWEAR_RE.test(url)) return "outerwear";
  if (TOPS_RE.test(title) || TOPS_RE.test(url)) return "tops";
  if (BOTTOMS_RE.test(combined)) return "bottoms";
  if (OUTERWEAR_RE.test(combined)) return "outerwear";
  if (TOPS_RE.test(combined)) return "tops";
  return "apparel";
}

export function detectBrandHint(title = "", url = "") {
  const text = `${title} ${url}`.toLowerCase();
  const known = [
    "nike",
    "jordan",
    "adidas",
    "new balance",
    "asics",
    "salomon",
    "zara",
    "uniqlo",
    "carhartt",
    "stussy",
    "supreme",
    "h&m",
    "cos",
    "ralph lauren",
    "the north face",
    "arc'teryx",
    "stone island",
    "puma",
    "reebok",
    "converse",
    "vans",
    "acne",
  ];
  return known.find((b) => text.includes(b)) || "";
}

function cleanCell(raw, maxLen = 36) {
  return String(raw ?? "")
    .replace(/\u00a0/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, maxLen);
}

export function isValidSizeToken(raw) {
  const cleaned = cleanCell(raw, 36).toLowerCase();
  if (!cleaned || cleaned.length > 34) return false;
  if (cleaned === "taille unique" || cleaned === "one size") return true;
  if (/^(select|choose|choisir|size|taille|guide|chart|all|tous|add|buy|cart|bag|see\s+\d|from\s+|starting\s+)/i.test(cleaned)) {
    return false;
  }
  return STRICT_LIVE_SIZE_RE.test(cleaned);
}

/**
 * extracts a clean size token from a storefront selector label that may carry
 * newline-separated or trailing price/availability annotations (e.g.
 * "10.5\n$115.00", "13.5 Women/12 Men — Currently unavailable", "M · Low stock").
 */
export function extractSizeTokenFromLabel(raw) {
  if (raw == null) return null;
  const text = String(raw).replace(/\u00a0/g, " ").trim();
  if (!text) return null;

  const candidates = [];
  const collapsed = text.replace(/\s+/g, " ").trim();
  candidates.push(collapsed);

  const lines = text
    .split(/[\r\n]+/)
    .map((line) => line.replace(/\s+/g, " ").trim())
    .filter(Boolean);
  if (lines.length > 1) {
    candidates.push(lines[0]);
  }

  for (const base of [...candidates]) {
    const withoutStatus = base.replace(SIZE_LABEL_NOISE_RE, "").trim();
    if (withoutStatus && withoutStatus !== base) candidates.push(withoutStatus);
    const withoutPrice = withoutStatus.replace(SIZE_PRICE_SUFFIX_RE, "").trim();
    if (withoutPrice && withoutPrice !== withoutStatus) candidates.push(withoutPrice);
  }

  for (const candidate of candidates) {
    const cleaned = cleanCell(candidate, 36).toLowerCase();
    if (isValidSizeToken(cleaned)) return cleaned;
  }
  return null;
}

function isMeasurementOrSizeCell(cell) {
  if (!cell) return false;
  return (
    SIZE_CELL_RE.test(cell)
    || STRICT_LIVE_SIZE_RE.test(cell)
    || /^\d{1,3}(?:[.,]\d{1,2})?(?:\s+\d\/\d|[¼½¾⅓⅔])?(?:\s*[-–]\s*\d{1,3}(?:[.,]\d{1,2})?)?(?:\s*(?:cm|mm|in|["”″]))?$/i.test(cell)
  );
}

function shouldTransposeTable(cleanHeaders, cleanRows) {
  const allRows = cleanHeaders.some(Boolean) ? [cleanHeaders, ...cleanRows] : cleanRows;
  if (allRows.length < 2 || allRows.length > 14) return false;
  const colCount = Math.max(...allRows.map((r) => r.length));
  if (colCount < 3) return false;

  const firstColCells = allRows.map((r) => r[0] || "");
  const firstColHeaderHits = firstColCells.filter((cell) => SIZE_HEADER_RE.test(cell)).length;
  if (firstColHeaderHits < 2 || firstColHeaderHits / allRows.length < 0.5) return false;

  const restOfFirstRow = allRows[0].slice(1).filter(Boolean);
  if (!restOfFirstRow.length) return false;
  const firstRowValueHits = restOfFirstRow.filter(isMeasurementOrSizeCell).length;
  const firstRowHeaderHits = restOfFirstRow.filter((cell) => SIZE_HEADER_RE.test(cell) && !isMeasurementOrSizeCell(cell)).length;

  return firstRowValueHits / restOfFirstRow.length >= 0.6 && firstRowHeaderHits === 0;
}

function transposeRows(allRows) {
  const colCount = Math.max(...allRows.map((r) => r.length));
  const headers = allRows.map((r) => r[0] || "size");
  const rows = [];
  for (let col = 1; col < colCount; col += 1) {
    const row = allRows.map((r) => r[col] || "");
    if (row.some(Boolean)) rows.push(row);
  }
  return { headers, rows };
}

/**
 * validates whether a table of headers + rows is genuinely a clothing/shoe
 * size chart (and not a shipping fee or generic specs table).
 */
export function isSizeChartTableData(headers, rows) {
  const rawHeaders = (Array.isArray(headers) ? headers : []).map((h) => cleanCell(h, 40));
  const rawRows = (Array.isArray(rows) ? rows : [])
    .map((r) => (Array.isArray(r) ? r.map((c) => cleanCell(c, 40)) : []))
    .filter((r) => r.some(Boolean));

  if (rawRows.length < 2 && !(rawHeaders.some(Boolean) && rawRows.length >= 1)) return false;

  let cleanHeaders = rawHeaders;
  let cleanRows = rawRows;
  if (shouldTransposeTable(rawHeaders, rawRows)) {
    const combined = rawHeaders.some(Boolean) ? [rawHeaders, ...rawRows] : rawRows;
    const transposed = transposeRows(combined);
    cleanHeaders = transposed.headers;
    cleanRows = transposed.rows;
  }

  if (cleanRows.length < 2) return false;
  const colCount = Math.max(cleanHeaders.length, ...cleanRows.map((r) => r.length));
  if (colCount < 2 || colCount > 16) return false;

  const headerLine = cleanHeaders.join(" ");
  const firstCol = cleanRows.map((r) => r[0] || "").join(" ");
  const headerMatches = (headerLine.match(new RegExp(SIZE_HEADER_RE.source, "gi")) || []).length;
  const firstColHeaderMatches = (firstCol.match(new RegExp(SIZE_HEADER_RE.source, "gi")) || []).length;

  // check that a strong share of cells look like sizes or numeric measurements
  let totalCells = 0;
  let sizeLikeCells = 0;
  for (const row of cleanRows.slice(0, 14)) {
    for (const cell of row) {
      if (!cell || /^[-–—/]+$/.test(cell) || /^n\/a$/i.test(cell)) continue;
      totalCells += 1;
      if (isMeasurementOrSizeCell(cell)) {
        sizeLikeCells += 1;
      }
    }
  }
  const sizeRatio = totalCells > 0 ? sizeLikeCells / totalCells : 0;

  if (headerMatches >= 2 && sizeRatio >= 0.45) return true;
  if (firstColHeaderMatches >= 2 && sizeRatio >= 0.45) return true;
  if ((headerMatches >= 1 || firstColHeaderMatches >= 1) && sizeRatio >= 0.65 && cleanRows.length >= 3) {
    return true;
  }
  return false;
}

/** formats headers + rows into a normalized chart object + compact markdown table. */
export function formatSizeChart(headers, rows, options = {}) {
  const maxRows = options.maxRows ?? 120;
  const rawHeaders = (Array.isArray(headers) ? headers : []).map((h) => cleanCell(h, 32));
  const rawRows = (Array.isArray(rows) ? rows : [])
    .map((r) => (Array.isArray(r) ? r.map((c) => cleanCell(c, 32)) : []))
    .filter((r) => r.some(Boolean));

  let effectiveHeaders = rawHeaders;
  let effectiveRows = rawRows;
  if (shouldTransposeTable(rawHeaders, rawRows)) {
    const combined = rawHeaders.some(Boolean) ? [rawHeaders, ...rawRows] : rawRows;
    const transposed = transposeRows(combined);
    effectiveHeaders = transposed.headers;
    effectiveRows = transposed.rows;
  }

  const cleanRows = effectiveRows.slice(0, maxRows);

  const colCount = Math.max(
    effectiveHeaders.length,
    ...cleanRows.map((r) => r.length),
  );
  const cleanHeaders = Array.from({ length: colCount }, (_, idx) =>
    cleanCell(effectiveHeaders[idx] || (idx === 0 ? "size" : `col ${idx + 1}`), 28).toLowerCase(),
  );

  const normalizedRows = cleanRows.map((row) =>
    Array.from({ length: colCount }, (_, idx) => (row[idx] || "—").toLowerCase()),
  );

  const lines = [
    `| ${cleanHeaders.join(" | ")} |`,
    `| ${cleanHeaders.map(() => "---").join(" | ")} |`,
    ...normalizedRows.map((row) => `| ${row.join(" | ")} |`),
  ];

  return {
    source: options.source || "dom-table",
    label: options.label || "size chart",
    headers: cleanHeaders,
    rows: normalizedRows,
    markdown: lines.join("\n"),
  };
}

/** extracts concise EN/FR fit & model-wearing notes from page copy. */
export function extractFitNotesFromText(text) {
  if (!text || typeof text !== "string") return [];
  const normalized = text.replace(/\s+/g, " ");
  const seen = new Set();
  const out = [];

  FIT_NOTE_RE.lastIndex = 0;
  let match;
  while ((match = FIT_NOTE_RE.exec(normalized)) !== null && out.length < 4) {
    const cleaned = match[1].replace(/\s+/g, " ").trim().toLowerCase();
    if (cleaned.length < 8 || cleaned.length > 150) continue;
    if (seen.has(cleaned)) continue;
    seen.add(cleaned);
    out.push(cleaned);
  }
  return out;
}

function tryTableFromArrayOfObjects(arr) {
  if (!Array.isArray(arr) || arr.length < 2 || arr.length > 120) return null;
  const objects = arr.filter((item) => item && typeof item === "object" && !Array.isArray(item));
  if (objects.length < 2) return null;

  const keyCounts = new Map();
  for (const obj of objects.slice(0, 12)) {
    for (const [k, v] of Object.entries(obj)) {
      if (typeof v === "string" || typeof v === "number") {
        keyCounts.set(k, (keyCounts.get(k) || 0) + 1);
      }
    }
  }

  const candidateKeys = [...keyCounts.entries()]
    .filter(([k, count]) => count >= 2 && (SIZE_HEADER_RE.test(k) || /^(size|label|name|eu|us|uk|cm|jp|fr|it|chest|waist|hip|length|inseam|shoulder|sleeve)$/i.test(k)))
    .map(([k]) => k)
    .slice(0, 8);

  if (candidateKeys.length < 2) return null;
  const rows = objects.map((obj) => candidateKeys.map((k) => cleanCell(obj[k], 32)));
  if (!isSizeChartTableData(candidateKeys, rows)) return null;
  return formatSizeChart(candidateKeys, rows, { source: "page-json", label: "page data size chart" });
}

function tryTableFromMatrix(obj) {
  if (!obj || typeof obj !== "object" || Array.isArray(obj)) return null;
  const headers = obj.headers || obj.columns || obj.cols || obj.header;
  const rows = obj.rows || obj.values || obj.data || obj.body;
  if (Array.isArray(headers) && Array.isArray(rows) && rows.every((r) => Array.isArray(r))) {
    if (isSizeChartTableData(headers, rows)) {
      return formatSizeChart(headers, rows, { source: "page-json", label: "page data size chart" });
    }
  }
  return null;
}

function tryTableFromKeyedObject(obj) {
  if (!obj || typeof obj !== "object" || Array.isArray(obj)) return null;
  const entries = Object.entries(obj).filter(
    ([k, v]) => isValidSizeToken(k) && v && typeof v === "object" && !Array.isArray(v),
  );
  if (entries.length < 2 || entries.length > 120) return null;

  const measureKeys = new Set();
  for (const [, val] of entries) {
    for (const [mk, mv] of Object.entries(val)) {
      if ((typeof mv === "string" || typeof mv === "number") && SIZE_HEADER_RE.test(mk)) {
        measureKeys.add(mk);
      }
    }
  }
  const cols = [...measureKeys].slice(0, 7);
  if (!cols.length) return null;

  const headers = ["size", ...cols];
  const rows = entries.map(([sizeKey, val]) => [cleanCell(sizeKey, 20), ...cols.map((c) => cleanCell(val[c], 28))]);
  if (!isSizeChartTableData(headers, rows)) return null;
  return formatSizeChart(headers, rows, { source: "page-json", label: "page data size chart" });
}

/**
 * safely extracts balanced JSON objects/arrays following known sizing keys in
 * inline scripts without ever calling eval() or Function().
 */
export function extractEmbeddedJsonObjects(scriptText, maxBlocks = 6) {
  if (!scriptText || typeof scriptText !== "string" || scriptText.length > 800_000) return [];
  const results = [];
  const keyRe = /"(?:sizeChart|size_chart|sizeGuide|size_guide|sizingChart|sizeConversion|availableSizes|productSizes|sizeOptions|variationValues|size_name|dimensionValuesDisplayData|sortedDimValuesForAllDims)"\s*:\s*([\[{])/gi;
  let match;

  while ((match = keyRe.exec(scriptText)) !== null && results.length < maxBlocks) {
    const startIdx = match.index + match[0].length - 1;
    const openChar = scriptText[startIdx];
    const closeChar = openChar === "{" ? "}" : "]";
    let depth = 0;
    let inString = false;
    let escaped = false;
    let endIdx = -1;
    const limit = Math.min(scriptText.length, startIdx + 60_000);

    for (let i = startIdx; i < limit; i += 1) {
      const ch = scriptText[i];
      if (inString) {
        if (escaped) escaped = false;
        else if (ch === "\\") escaped = true;
        else if (ch === '"') inString = false;
        continue;
      }
      if (ch === '"') {
        inString = true;
      } else if (ch === openChar) {
        depth += 1;
      } else if (ch === closeChar) {
        depth -= 1;
        if (depth === 0) {
          endIdx = i;
          break;
        }
      }
    }

    if (endIdx > startIdx) {
      const slice = scriptText.slice(startIdx, endIdx + 1);
      try {
        const keyName = match[0].match(/"([^"]+)"/)?.[1] || "sizeChart";
        results.push({ [keyName]: JSON.parse(slice) });
      } catch {
        // ignore non-strict JS object literals
      }
    }
  }

  return results;
}

function collectSizeToken(raw, outSet) {
  if (raw == null) return;
  const token = extractSizeTokenFromLabel(raw);
  if (token) {
    outSet.add(token);
    return;
  }
  const s = cleanCell(raw, 36).toLowerCase();
  if (s && s.length <= 34 && SIZE_CELL_RE.test(s)) {
    outSet.add(s);
  }
}

/**
 * safely walks parsed hydration JSON (__NEXT_DATA__, JSON-LD, Shopify/GOAT/StockX
 * payloads) to extract embedded size charts, available sizes, and fit notes.
 */
export function extractSizeChartFromJsonObject(root) {
  let chart = null;
  const availableSizes = new Set();
  const fitNotes = new Set();
  const visited = new Set();
  let nodesVisited = 0;
  const MAX_NODES = 2500;

  const walk = (node, depth = 0, parentKey = "") => {
    if (!node || typeof node !== "object" || depth > 9 || nodesVisited > MAX_NODES) return;
    if (visited.has(node)) return;
    visited.add(node);
    nodesVisited += 1;

    if (Array.isArray(node)) {
      if (!chart && (CHART_KEY_RE.test(parentKey) || depth <= 4)) {
        const parsedChart = tryTableFromArrayOfObjects(node);
        if (parsedChart) chart = parsedChart;
      }
      if (AVAILABLE_SIZE_KEY_RE.test(parentKey)) {
        for (const entry of node.slice(0, 120)) {
          if (typeof entry === "string" || typeof entry === "number") {
            collectSizeToken(entry, availableSizes);
          } else if (entry && typeof entry === "object") {
            collectSizeToken(
              entry.dimensionValueDisplayText
                ?? entry.displayValue
                ?? entry.displayName
                ?? entry.size
                ?? entry.label
                ?? entry.name
                ?? entry.title
                ?? entry.text
                ?? entry.option1
                ?? entry.value,
              availableSizes,
            );
          }
        }
      }
      for (const item of node.slice(0, 120)) {
        walk(item, depth + 1, parentKey);
      }
      return;
    }

    if (!chart) {
      const matrix = tryTableFromMatrix(node);
      if (matrix) chart = matrix;
    }

    for (const [key, value] of Object.entries(node)) {
      if (typeof value === "string") {
        if (FIT_KEY_RE.test(key) && value.trim().length >= 3 && value.trim().length <= 160) {
          fitNotes.add(value.replace(/\s+/g, " ").trim().toLowerCase());
        } else if (key === "size" || key === "sizeName" || key === "dimensionValueDisplayText") {
          collectSizeToken(value, availableSizes);
        }
      } else if (value && typeof value === "object") {
        if (key === "dimensionValuesDisplayData" && !Array.isArray(value)) {
          const dimList = Array.isArray(node.dimensions) ? node.dimensions : null;
          const sizeDimIdx = dimList ? dimList.findIndex((d) => /size/i.test(String(d))) : -1;
          for (const tuple of Object.values(value).slice(0, 200)) {
            if (Array.isArray(tuple)) {
              const items = sizeDimIdx >= 0 ? [tuple[sizeDimIdx]] : tuple;
              for (const item of items) {
                if (typeof item === "string" || typeof item === "number") {
                  const tok = extractSizeTokenFromLabel(item);
                  if (tok) availableSizes.add(tok);
                }
              }
            }
          }
        }
        if (!chart && CHART_KEY_RE.test(key)) {
          const nested = Array.isArray(value)
            ? tryTableFromArrayOfObjects(value)
            : (tryTableFromMatrix(value) || tryTableFromKeyedObject(value));
          if (nested) chart = nested;
        }
        walk(value, depth + 1, key);
      }
    }
  };

  walk(root);

  return {
    chart,
    availableSizes: [...availableSizes].slice(0, 120),
    fitNotes: [...fitNotes].slice(0, 4),
  };
}

// Verified standard reference charts used ONLY as an explicitly labeled fallback
// when a storefront (e.g. resale sites like GOAT/StockX/Vinted) omits an HTML/JSON chart.

const NIKE_FOOTWEAR_ROWS = [
  ["us 4", "uk 3.5", "eu 36", "22.0 cm"],
  ["us 4.5", "uk 4", "eu 36.5", "22.5 cm"],
  ["us 5", "uk 4.5", "eu 37.5", "23.0 cm"],
  ["us 5.5", "uk 5", "eu 38", "23.5 cm"],
  ["us 6", "uk 5.5", "eu 38.5", "24.0 cm"],
  ["us 6.5", "uk 6", "eu 39", "24.5 cm"],
  ["us 7", "uk 6", "eu 40", "25.0 cm"],
  ["us 7.5", "uk 6.5", "eu 40.5", "25.5 cm"],
  ["us 8", "uk 7", "eu 41", "26.0 cm"],
  ["us 8.5", "uk 7.5", "eu 42", "26.5 cm"],
  ["us 9", "uk 8", "eu 42.5", "27.0 cm"],
  ["us 9.5", "uk 8.5", "eu 43", "27.5 cm"],
  ["us 10", "uk 9", "eu 44", "28.0 cm"],
  ["us 10.5", "uk 9.5", "eu 44.5", "28.5 cm"],
  ["us 11", "uk 10", "eu 45", "29.0 cm"],
  ["us 11.5", "uk 10.5", "eu 45.5", "29.5 cm"],
  ["us 12", "uk 11", "eu 46", "30.0 cm"],
  ["us 12.5", "uk 11.5", "eu 47", "30.5 cm"],
  ["us 13", "uk 12", "eu 47.5", "31.0 cm"],
  ["us 13.5", "uk 12.5", "eu 48", "31.5 cm"],
  ["us 14", "uk 13", "eu 48.5", "32.0 cm"],
  ["us 15", "uk 14", "eu 49.5", "33.0 cm"],
  ["us 16", "uk 15", "eu 50.5", "34.0 cm"],
  ["us 17", "uk 16", "eu 51.5", "35.0 cm"],
  ["us 18", "uk 17", "eu 52.5", "36.0 cm"],
  ["us 19", "uk 18", "eu 53.5", "37.0 cm"],
  ["us 20", "uk 19", "eu 54.5", "38.0 cm"],
  ["us 21", "uk 20", "eu 55.5", "39.0 cm"],
  ["us 22", "uk 21", "eu 56.5", "40.0 cm"],
];

const ADIDAS_FOOTWEAR_ROWS = [
  ["us 5", "uk 4.5", "eu 37 1/3", "23.0 cm"],
  ["us 6", "uk 5.5", "eu 38 2/3", "24.0 cm"],
  ["us 7", "uk 6.5", "eu 40", "25.0 cm"],
  ["us 7.5", "uk 7", "eu 40 2/3", "25.5 cm"],
  ["us 8", "uk 7.5", "eu 41 1/3", "26.0 cm"],
  ["us 8.5", "uk 8", "eu 42", "26.5 cm"],
  ["us 9", "uk 8.5", "eu 42 2/3", "27.0 cm"],
  ["us 9.5", "uk 9", "eu 43 1/3", "27.5 cm"],
  ["us 10", "uk 9.5", "eu 44", "28.0 cm"],
  ["us 10.5", "uk 10", "eu 44 2/3", "28.5 cm"],
  ["us 11", "uk 10.5", "eu 45 1/3", "29.0 cm"],
  ["us 11.5", "uk 11", "eu 46", "29.5 cm"],
  ["us 12", "uk 11.5", "eu 46 2/3", "30.0 cm"],
  ["us 12.5", "uk 12", "eu 47 1/3", "30.5 cm"],
  ["us 13", "uk 12.5", "eu 48", "31.0 cm"],
  ["us 14", "uk 13.5", "eu 49 1/3", "32.0 cm"],
  ["us 15", "uk 14.5", "eu 50 2/3", "33.0 cm"],
  ["us 16", "uk 15.5", "eu 52", "34.0 cm"],
  ["us 17", "uk 16.5", "eu 53 1/3", "35.0 cm"],
  ["us 18", "uk 17.5", "eu 54 2/3", "36.0 cm"],
];

const TOPS_REFERENCE_ROWS = [
  ["xs", "eu 44", "84–89 cm", "69–74 cm", "162–170 cm"],
  ["s", "eu 46", "90–95 cm", "75–80 cm", "168–176 cm"],
  ["m", "eu 48–50", "96–101 cm", "81–86 cm", "174–182 cm"],
  ["l", "eu 52", "102–107 cm", "87–93 cm", "180–187 cm"],
  ["xl", "eu 54–56", "108–114 cm", "94–101 cm", "184–192 cm"],
  ["xxl", "eu 58", "115–122 cm", "102–110 cm", "188–198 cm"],
  ["3xl", "eu 60–62", "123–132 cm", "111–120 cm", "194–206 cm"],
];

const BOTTOMS_REFERENCE_ROWS = [
  ["xs", "w28", "eu 38", "71–74 cm", "87–91 cm"],
  ["s", "w30", "eu 40", "76–79 cm", "92–96 cm"],
  ["m", "w32", "eu 42", "81–85 cm", "97–102 cm"],
  ["l", "w34", "eu 44", "86–91 cm", "103–108 cm"],
  ["xl", "w36", "eu 46", "92–97 cm", "109–114 cm"],
  ["xxl", "w38", "eu 48", "98–104 cm", "115–120 cm"],
  ["3xl", "w40", "eu 50", "105–112 cm", "121–128 cm"],
];

export function buildBrandStandardChart(category, brandHint = "") {
  const brand = String(brandHint || "").trim().toLowerCase();

  if (category === "footwear") {
    const isAdidas = brand === "adidas";
    const label = isAdidas
      ? "standard adidas footwear chart"
      : brand
        ? `standard ${brand} footwear chart`
        : "standard footwear conversion chart";
    return formatSizeChart(
      ["us", "uk", "eu", "cm"],
      isAdidas ? ADIDAS_FOOTWEAR_ROWS : NIKE_FOOTWEAR_ROWS,
      { source: "brand-reference", label },
    );
  }

  if (category === "bottoms") {
    return formatSizeChart(
      ["size", "waist", "eu/fr", "waist cm", "hip cm"],
      BOTTOMS_REFERENCE_ROWS,
      {
        source: "brand-reference",
        label: brand ? `standard ${brand} bottoms chart` : "standard bottoms chart",
      },
    );
  }

  return formatSizeChart(
    ["size", "eu", "chest", "waist", "height"],
    TOPS_REFERENCE_ROWS,
    {
      source: "brand-reference",
      label: brand ? `standard ${brand} apparel chart` : "standard apparel chart",
    },
  );
}

function parseCellMidpoint(raw) {
  const s = String(raw || "").toLowerCase().replace(/,/g, ".");
  const fracMatch = s.match(/(\d{1,3})\s+(\d)\/(\d)/);
  if (fracMatch) {
    return Number(fracMatch[1]) + Number(fracMatch[2]) / Number(fracMatch[3]);
  }
  const rangeMatch = s.match(/(\d{1,3}(?:\.\d{1,2})?)\s*[-–]\s*(\d{1,3}(?:\.\d{1,2})?)/);
  if (rangeMatch) {
    return (Number(rangeMatch[1]) + Number(rangeMatch[2])) / 2;
  }
  const singleMatch = s.match(/(\d{1,3}(?:\.\d{1,2})?)/);
  return singleMatch ? Number(singleMatch[1]) : null;
}

function matchAvailableSize(candidates, availableSizes = []) {
  if (!Array.isArray(availableSizes) || !availableSizes.length) return null;
  const cleanedAvail = availableSizes.map((s) => String(s || "").trim().toLowerCase()).filter(Boolean);

  for (const rawCandidate of candidates) {
    if (!rawCandidate) continue;
    const cand = String(rawCandidate).trim().toLowerCase();
    const exact = cleanedAvail.find((a) => a === cand);
    if (exact) return exact;

    const bareCand = cand.replace(/^(?:us|uk|eu|fr|it|jp|w|m)\s*/i, "").trim();
    if (bareCand) {
      const bareMatch = cleanedAvail.find(
        (a) => a === bareCand || a.replace(/^(?:us|uk|eu|fr|it|jp|w|m)\s*/i, "").trim() === bareCand,
      );
      if (bareMatch) return bareMatch;
    }
  }
  return null;
}

/**
 * deterministic offline sizing recommendation derived from the user's saved
 * biometric profile + extracted size chart / available sizes. Used cleanly when
 * no external LLM key is active so scanning never fails with HTTP 401.
 */
/**
 * converts a measured foot length in cm (e.g. 27.5 cm) to an approximate EU shoe size
 * using the standard footwear reference table when a chart lacks a cm/in length column.
 */
export function footLengthCmToEu(footLengthCm) {
  const cm = Number(String(footLengthCm ?? "").replace(",", "."));
  if (!Number.isFinite(cm) || cm < 14 || cm > 40) return 0;
  let bestEu = 0;
  let bestDiff = Infinity;
  for (const row of NIKE_FOOTWEAR_ROWS) {
    const rowCm = parseCellMidpoint(row[3]);
    const rowEu = parseCellMidpoint(row[2]);
    if (rowCm == null || rowEu == null) continue;
    const diff = Math.abs(rowCm - cm);
    if (diff < bestDiff) {
      bestDiff = diff;
      bestEu = rowEu;
    }
  }
  return bestEu || Math.round((cm + 1.5) * 1.5);
}

export function recommendSizeLocally(productInfo = {}, userProfile = {}, preferences = {}) {
  const heightCm = Number(userProfile?.heightCm) || 0;
  const weightKg = Number(userProfile?.weightKg) || 0;
  const footLengthCm = Number(String(userProfile?.footLengthCm ?? "").replace(",", ".")) || 0;
  const shoeSizeEu = Number(userProfile?.shoeSizeEu) || 0;
  const sizeSystem = String(preferences?.sizeSystem || "eu").toLowerCase();
  const language = String(preferences?.language || "en").toLowerCase();
  const fitPreference = normalizeFitPreference(preferences?.fitPreference ?? userProfile?.fitPreference);
  const category = productInfo?.category || detectProductCategory(productInfo?.title, productInfo?.description, productInfo?.url);
  const brandHint = productInfo?.brandHint || detectBrandHint(productInfo?.title, productInfo?.url);
  const availableSizes = Array.isArray(productInfo?.availableSizes) ? productInfo.availableSizes : [];

  const finalize = (rawBase, source) => {
    if (!rawBase) return null;
    const fit = applyFitAdjustment({
      baseSize: String(rawBase).toLowerCase(),
      category,
      title: productInfo?.title || "",
      brandHint,
      fitNotes: productInfo?.fitNotes || [],
      fitPreference,
      availableSizes,
      language,
    });
    return {
      recommendedSize: fit.recommendedSize,
      baseSize: fit.baseSize,
      fitReason: fit.fitReason,
      offsetSteps: fit.offsetSteps,
      ruleId: fit.ruleId,
      summary: fit.fitReason || "",
      source,
    };
  };

  const chart = productInfo?.sizeChart?.rows?.length
    ? productInfo.sizeChart
    : buildBrandStandardChart(category, brandHint);
  const headers = (chart?.headers || []).map((h) => String(h || "").toLowerCase());
  const rows = chart?.rows || [];

  if (category === "footwear") {
    if (!footLengthCm && !shoeSizeEu) return null;
    const cmCol = headers.findIndex((h) => /\b(cm|jp|mondo|mondopoint|heel\s*to\s*toe|foot|pied|length|longueur|mm)\b/.test(h));
    const euCol = headers.findIndex((h) => /\b(eu|eur|europe|fr)\b/.test(h));
    const usCol = headers.findIndex((h) => /\bus\b/.test(h));
    const ukCol = headers.findIndex((h) => /\buk\b/.test(h));

    let bestRow = null;
    let bestDiff = Infinity;

    // 1. Direct biometric foot-length matching against chart's cm / inches / mm column (most accurate)
    if (footLengthCm > 0 && cmCol >= 0) {
      const lengthHeader = headers[cmCol] || "";
      const headerIndicatesInches = /\b(in|inch|inches)\b/.test(lengthHeader);
      const headerIndicatesMm = /\bmm\b/.test(lengthHeader);

      for (const row of rows) {
        const val = parseCellMidpoint(row[cmCol]);
        if (val == null) continue;
        const isInches = headerIndicatesInches || (val >= 6 && val <= 16);
        const isMm = headerIndicatesMm || val >= 140;
        const rowCm = isInches ? val * 2.54 : isMm ? val / 10 : val;
        // slightly penalize undersizing so a 27.6cm foot leans to 28.0cm rather than painfully tight 27.0cm
        const signed = rowCm - footLengthCm;
        const diff = signed < -0.15 ? Math.abs(signed) + 0.25 : Math.abs(signed);
        if (diff < bestDiff) {
          bestDiff = diff;
          bestRow = row;
        }
      }
      if (bestDiff > 2.2) {
        bestRow = null;
        bestDiff = Infinity;
      }
    }

    // 2. Fallback to EU column (from legacy shoeSizeEu or converted footLengthCm)
    const effectiveEu = shoeSizeEu || (footLengthCm > 0 ? footLengthCmToEu(footLengthCm) : 0);
    if (!bestRow && effectiveEu > 0 && euCol >= 0) {
      for (const row of rows) {
        const val = parseCellMidpoint(row[euCol]);
        if (val == null) continue;
        const diff = Math.abs(val - effectiveEu);
        if (diff < bestDiff) {
          bestDiff = diff;
          bestRow = row;
        }
      }
      if (bestDiff > 2) bestRow = null;
    }

    if (bestRow) {
      const prefCol = sizeSystem === "us" ? usCol : sizeSystem === "uk" ? ukCol : euCol;
      const orderedCols = [prefCol, usCol, euCol, ukCol, 0].filter((idx, i, arr) => idx >= 0 && arr.indexOf(idx) === i);
      const candidates = orderedCols.map((idx) => bestRow[idx]).filter(Boolean);
      const matched = matchAvailableSize(candidates, availableSizes);
      const chosen = matched || candidates[0];
      if (chosen) {
        return finalize(chosen, "local-chart");
      }
    }

    if (effectiveEu > 0) {
      const directFallback = matchAvailableSize([`eu ${effectiveEu}`, String(effectiveEu)], availableSizes);
      return finalize(directFallback || `eu ${effectiveEu}`, "local-profile");
    }
    return null;
  }

  if (!heightCm && !weightKg) return null;

  if (category === "bottoms") {
    const waistCm = weightKg
      ? Math.max(66, Math.min(120, weightKg * 0.72 + (heightCm ? (175 - heightCm) * 0.12 : 0) + 28))
      : Math.max(70, Math.min(110, (heightCm - 100) * 0.92));
    const waistIn = waistCm / 2.54;
    const waistCol = headers.findIndex((h) => /\b(waist|tour\s+de\s+taille)\b/.test(h));

    let bestRow = null;
    let bestDiff = Infinity;
    if (waistCol >= 0) {
      for (const row of rows) {
        const val = parseCellMidpoint(row[waistCol]);
        if (val == null) continue;
        const target = val > 52 ? waistCm : waistIn;
        const diff = Math.abs(val - target);
        if (diff < bestDiff) {
          bestDiff = diff;
          bestRow = row;
        }
      }
    }

    const candidates = bestRow
      ? [bestRow[0], bestRow[1], bestRow[2]].filter(Boolean)
      : [`w${Math.round(waistIn)}`, String(Math.round(waistIn))];
    const chosen = matchAvailableSize(candidates, availableSizes) || candidates[0];
    return finalize(chosen, "local-chart");
  }

  // tops / outerwear / general apparel
  const chestCm = weightKg && heightCm
    ? Math.max(82, Math.min(134, weightKg * 0.85 + heightCm * 0.18 + 6))
    : weightKg
      ? Math.max(82, Math.min(134, weightKg * 0.95 + 28))
      : null;

  const chestCol = headers.findIndex((h) => /\b(chest|poitrine|bust|buste)\b/.test(h));
  const heightCol = headers.findIndex((h) => /\b(height|stature)\b/.test(h));

  let bestRow = null;
  let bestScore = Infinity;
  if (chestCol >= 0 || heightCol >= 0) {
    for (const row of rows) {
      let score = 0;
      let count = 0;
      if (chestCol >= 0 && chestCm != null) {
        const val = parseCellMidpoint(row[chestCol]);
        if (val != null) {
          const target = val > 60 ? chestCm : chestCm / 2.54;
          score += Math.abs(val - target) * 1.4;
          count += 1;
        }
      }
      if (heightCol >= 0 && heightCm > 0) {
        const val = parseCellMidpoint(row[heightCol]);
        if (val != null && val > 120) {
          score += Math.abs(val - heightCm) * 0.8;
          count += 1;
        }
      }
      if (count > 0 && score < bestScore) {
        bestScore = score;
        bestRow = row;
      }
    }
  }

  const heightBucket = heightCm >= 202
    ? "3xl"
    : heightCm >= 195
      ? "xxl"
      : heightCm >= 188
        ? "xl"
        : heightCm >= 181
          ? "l"
          : heightCm >= 174
            ? "m"
            : heightCm >= 167
              ? "s"
              : "xs";

  const candidates = bestRow ? [bestRow[0], bestRow[1], heightBucket].filter(Boolean) : [heightBucket];
  const chosen = matchAvailableSize(candidates, availableSizes) || candidates[0];
  return finalize(chosen, "local-chart");
}
