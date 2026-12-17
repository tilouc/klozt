// deterministic brand/model fit database, fit-preference adjustment,
// and local wardrobe graph matching (duplicates & complements) for klozt.
// zero DOM or chrome API dependencies so every rule is unit-tested directly.

export const VALID_FIT_PREFERENCES = new Set(["fitted", "regular", "relaxed"]);
export const DEFAULT_FIT_PREFERENCE = "regular";

export function normalizeFitPreference(raw) {
  const value = String(raw || "").trim().toLowerCase();
  return VALID_FIT_PREFERENCES.has(value) ? value : DEFAULT_FIT_PREFERENCE;
}

const FIT_REASON_COPY = {
  en: {
    runsBig: "runs 0.5 big",
    runsSmall: "runs 0.5 small",
    runsNarrow: "runs narrow",
    tts: "true to size",
    oversized: "oversized cut",
    boxy: "boxy fit",
    relaxedCut: "relaxed cut",
    slim: "slim fit",
    sizeDown: "size down",
    sizeUp: "size up",
    fittedPref: "fitted fit",
    relaxedPref: "relaxed fit",
  },
  fr: {
    runsBig: "taille 0.5 grand",
    runsSmall: "taille 0.5 petit",
    runsNarrow: "coupe étroite",
    tts: "taille normale",
    oversized: "coupe oversize",
    boxy: "coupe boxy",
    relaxedCut: "coupe ample",
    slim: "coupe ajustée",
    sizeDown: "−1 taille",
    sizeUp: "+1 taille",
    fittedPref: "coupe ajustée",
    relaxedPref: "coupe ample",
  },
  es: {
    runsBig: "talla 0.5 grande",
    runsSmall: "talla 0.5 pequeña",
    runsNarrow: "horma estrecha",
    tts: "talla normal",
    oversized: "corte amplio",
    boxy: "corte boxy",
    relaxedCut: "corte holgado",
    slim: "corte ajustado",
    sizeDown: "bajar 1 talla",
    sizeUp: "subir 1 talla",
    fittedPref: "ajuste ceñido",
    relaxedPref: "ajuste holgado",
  },
  de: {
    runsBig: "fällt 0.5 größer aus",
    runsSmall: "fällt 0.5 kleiner aus",
    runsNarrow: "schmal geschnitten",
    tts: "fällt normal aus",
    oversized: "oversize-schnitt",
    boxy: "boxy-schnitt",
    relaxedCut: "lockerer schnitt",
    slim: "schmaler schnitt",
    sizeDown: "1 größe kleiner",
    sizeUp: "1 größe größer",
    fittedPref: "körpernah",
    relaxedPref: "locker",
  },
  it: {
    runsBig: "calza 0.5 grande",
    runsSmall: "calza 0.5 piccolo",
    runsNarrow: "pianta stretta",
    tts: "veste normale",
    oversized: "taglio oversize",
    boxy: "taglio boxy",
    relaxedCut: "taglio morbido",
    slim: "taglio aderente",
    sizeDown: "−1 taglia",
    sizeUp: "+1 taglia",
    fittedPref: "vestibilità aderente",
    relaxedPref: "vestibilità comoda",
  },
  pt: {
    runsBig: "forma 0.5 grande",
    runsSmall: "forma 0.5 pequena",
    runsNarrow: "forma estreita",
    tts: "forma normal",
    oversized: "corte oversize",
    boxy: "corte boxy",
    relaxedCut: "corte solto",
    slim: "corte justo",
    sizeDown: "−1 tamanho",
    sizeUp: "+1 tamanho",
    fittedPref: "caimento justo",
    relaxedPref: "caimento solto",
  },
  ja: {
    runsBig: "0.5大きめ",
    runsSmall: "0.5小さめ",
    runsNarrow: "細身の作り",
    tts: "標準サイズ",
    oversized: "オーバーサイズ",
    boxy: "ボックスシルエット",
    relaxedCut: "ゆったりめ",
    slim: "細身フィット",
    sizeDown: "1サイズ下げ",
    sizeUp: "1サイズ上げ",
    fittedPref: "タイトめ",
    relaxedPref: "ゆったりめ",
  },
  ko: {
    runsBig: "반 치수 큼",
    runsSmall: "반 치수 작음",
    runsNarrow: "발볼 좁음",
    tts: "정사이즈",
    oversized: "오버핏",
    boxy: "박시핏",
    relaxedCut: "여유 있는 핏",
    slim: "슬림핏",
    sizeDown: "한 치수 다운",
    sizeUp: "한 치수 업",
    fittedPref: "슬림 선호",
    relaxedPref: "오버핏 선호",
  },
  zh: {
    runsBig: "偏大半码",
    runsSmall: "偏小半码",
    runsNarrow: "鞋型偏窄",
    tts: "尺码正常",
    oversized: "宽松版型",
    boxy: "廓形剪裁",
    relaxedCut: "休闲宽松",
    slim: "修身版型",
    sizeDown: "建议小一码",
    sizeUp: "建议大一码",
    fittedPref: "偏好修身",
    relaxedPref: "偏好宽松",
  },
};

function fitCopy(language) {
  return FIT_REASON_COPY[language] || FIT_REASON_COPY.en;
}

const FOOTWEAR_FIT_RULES = [
  {
    id: "nike-af1",
    match: /\b(air\s*force\s*1|af\s*1|af1)\b/i,
    offset: -0.5,
    reasonKey: "runsBig",
  },
  {
    id: "yeezy-350-700",
    match: /\byeezy\b.*\b(350|500|700|slide|foam)\b|\b(350\s*v2|700\s*v[123])\b/i,
    offset: 0.5,
    reasonKey: "runsSmall",
  },
  {
    id: "salomon-xt",
    match: /\bsalomon\b|\bxt[-\s]?[46]\b|\bacs\s*pro\b/i,
    offset: 0.5,
    reasonKey: "runsSmall",
  },
  {
    id: "converse-chuck",
    match: /\b(chuck\s*(?:70|taylor)|converse\s+all\s*star)\b/i,
    offset: -0.5,
    reasonKey: "runsBig",
  },
  {
    id: "adidas-terrace",
    match: /\b(samba|gazelle|handball\s*spezial)\b/i,
    offset: 0.5,
    reasonKey: "runsNarrow",
  },
  {
    id: "rick-owens-footwear",
    match: /\b(ramones|geobasket|rick\s*owens)\b/i,
    offset: -0.5,
    reasonKey: "runsBig",
  },
  {
    id: "nike-dunk-jordan1",
    match: /\b(dunk|air\s*jordan\s*[134]|jordan\s*[134]|aj[134])\b/i,
    offset: 0,
    reasonKey: "tts",
  },
  {
    id: "nb-990",
    match: /\b(nb\s*99[0-3]|new\s*balance\s*(?:99[0-3]|2002r|1906r|550))\b/i,
    offset: 0,
    reasonKey: "tts",
  },
  {
    id: "asics-gel",
    match: /\b(gel[-\s]?(?:kayano|nyc|1130)|asics)\b/i,
    offset: 0,
    reasonKey: "tts",
  },
];

// garmentCut: +1 = oversized (runs big), 0 = regular/tts, -1 = slim (runs small/fitted)
const APPAREL_FIT_RULES = [
  {
    id: "balenciaga",
    match: /\b(balenciaga|vetements)\b/i,
    garmentCut: 1,
    reasonKey: "oversized",
  },
  {
    id: "carhartt-wip",
    match: /\bcarhartt(?:\s*wip)?\b/i,
    garmentCut: 1,
    reasonKey: "oversized",
  },
  {
    id: "stussy",
    match: /\bst[uü]ssy\b/i,
    garmentCut: 1,
    reasonKey: "boxy",
  },
  {
    id: "fear-of-god",
    match: /\b(fear\s+of\s+god|fog\s+essentials|essentials\s+hoodie|entire\s+studios|yeezy\s+gap)\b/i,
    garmentCut: 1,
    reasonKey: "oversized",
  },
  {
    id: "acne-studios",
    match: /\bacne(?:\s+studios)?\b/i,
    garmentCut: 1,
    reasonKey: "relaxedCut",
  },
  {
    id: "stone-island",
    match: /\bstone\s+island\b/i,
    garmentCut: -1,
    reasonKey: "slim",
  },
  {
    id: "chrome-hearts",
    match: /\bchrome\s+hearts\b/i,
    garmentCut: -1,
    reasonKey: "slim",
  },
  {
    id: "zara",
    match: /\bzara\b/i,
    garmentCut: -1,
    reasonKey: "slim",
  },
  {
    id: "saint-laurent",
    match: /\b(saint\s+laurent|celine|comme\s+des\s+gar[cç]ons|cdg|moncler|ami\s+paris)\b/i,
    garmentCut: -1,
    reasonKey: "slim",
  },
  {
    id: "supreme-palace",
    match: /\b(supreme|palace|uniqlo|nike|adidas|the\s+north\s+face|arc'?teryx)\b/i,
    garmentCut: 0,
    reasonKey: "tts",
  },
];

const PAGE_FIT_BIG_RE = /\b(runs?\s+(?:big|large)|oversized|boxy\s+fit|size\s+down|taille\s+grand|prendre\s+une\s+taille\s+en\s+dessous)\b/i;
const PAGE_FIT_SMALL_RE = /\b(runs?\s+small|slim\s+fit|size\s+up|taille\s+petit|prendre\s+une\s+taille\s+au[-\s]dessus)\b/i;

export function detectModelFitRule({ title = "", brandHint = "", category = "apparel", fitNotes = [] } = {}) {
  const text = `${title} ${brandHint}`.trim();
  const notesText = Array.isArray(fitNotes) ? fitNotes.join(" ") : String(fitNotes || "");

  if (category === "footwear") {
    const matched = FOOTWEAR_FIT_RULES.find((r) => r.match.test(text));
    if (matched) return { ...matched, category: "footwear" };
    if (PAGE_FIT_BIG_RE.test(notesText)) {
      return { id: "page-note-big", category: "footwear", offset: -0.5, reasonKey: "runsBig" };
    }
    if (PAGE_FIT_SMALL_RE.test(notesText)) {
      return { id: "page-note-small", category: "footwear", offset: 0.5, reasonKey: "runsSmall" };
    }
    return null;
  }

  const matched = APPAREL_FIT_RULES.find((r) => r.match.test(text));
  if (matched) return { ...matched, category };
  if (PAGE_FIT_BIG_RE.test(`${text} ${notesText}`)) {
    return { id: "page-note-oversized", category, garmentCut: 1, reasonKey: "oversized" };
  }
  if (PAGE_FIT_SMALL_RE.test(`${text} ${notesText}`)) {
    return { id: "page-note-slim", category, garmentCut: -1, reasonKey: "slim" };
  }
  return null;
}

const LETTER_SCALE = ["xxs", "xs", "s", "m", "l", "xl", "xxl", "3xl"];

function formatHalfNumber(n) {
  const rounded = Math.round(n * 2) / 2;
  return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1);
}

export function shiftFootwearSize(sizeStr, delta) {
  const raw = String(sizeStr || "").trim().toLowerCase();
  if (!raw || !delta) return raw;

  const prefixMatch = /^(eu|eur|us|uk|fr|cm)?\s*(\d{1,2}(?:[.,]\d)?)\s*(?:(\d)\/(\d))?$/i.exec(raw);
  if (!prefixMatch) return raw;

  const prefix = prefixMatch[1] ? `${prefixMatch[1]} ` : "";
  let num = Number.parseFloat(prefixMatch[2].replace(",", "."));
  if (prefixMatch[3] && prefixMatch[4]) {
    num += Number.parseInt(prefixMatch[3], 10) / Number.parseInt(prefixMatch[4], 10);
  }
  if (!Number.isFinite(num)) return raw;

  // EU steps roughly align 0.5 US ~ 0.5-1 EU; keep clean 0.5 increments for consistent matching
  const shifted = Math.max(3, num + delta);
  return `${prefix}${formatHalfNumber(shifted)}`.trim();
}

export function shiftApparelSize(sizeStr, stepDelta) {
  const raw = String(sizeStr || "").trim().toLowerCase();
  if (!raw || !stepDelta) return raw;

  const letterIdx = LETTER_SCALE.indexOf(raw);
  if (letterIdx >= 0) {
    const nextIdx = Math.max(0, Math.min(LETTER_SCALE.length - 1, letterIdx + stepDelta));
    return LETTER_SCALE[nextIdx];
  }

  // waist sizes like "w32" or "32" (26..44)
  const waistMatch = /^(w)?(\d{2})(?:\/l\d{2})?$/i.exec(raw);
  if (waistMatch) {
    const prefix = waistMatch[1] || "";
    const waist = Number.parseInt(waistMatch[2], 10);
    if (waist >= 24 && waist <= 48) {
      const next = Math.max(24, Math.min(48, waist + stepDelta * 2));
      return `${prefix}${next}`;
    }
  }

  return raw;
}

function pickFromAvailable(target, availableSizes = [], baseSize = "") {
  if (!target || !Array.isArray(availableSizes) || !availableSizes.length) return target;
  const cleanAvail = availableSizes
    .map((avail) => String(avail || "").trim().toLowerCase())
    .filter(Boolean);
  if (!cleanAvail.length) return target;

  const findExact = (candidate) => {
    const norm = String(candidate || "").trim().toLowerCase();
    if (!norm) return null;
    const bare = norm.replace(/^(?:eu|eur|us|uk|fr|it)\s+/, "");
    for (const clean of cleanAvail) {
      if (clean === norm || clean === bare) return clean;
      const availBare = clean.replace(/^(?:eu|eur|us|uk|fr|it)\s+/, "");
      if (availBare === bare) return clean;
    }
    return null;
  };

  const direct = findExact(target);
  if (direct) return direct;

  // clamp shifted letter sizes (e.g. xxl -> 3xl when store stops at xxl) into available stock
  const targetLetterIdx = LETTER_SCALE.indexOf(String(target).trim().toLowerCase());
  if (targetLetterIdx >= 0) {
    let best = null;
    let bestDist = Infinity;
    for (const clean of cleanAvail) {
      const idx = LETTER_SCALE.indexOf(clean);
      if (idx < 0) continue;
      const dist = Math.abs(idx - targetLetterIdx);
      if (dist < bestDist) {
        bestDist = dist;
        best = clean;
      }
    }
    if (best) return best;
  }

  return findExact(baseSize) || target;
}

const PREF_TO_TARGET = {
  fitted: -1,
  regular: 0,
  relaxed: 1,
};

/**
 * applies brand/model fit offsets and user fit preference to a baseline size.
 * returns { recommendedSize, baseSize, fitReason, offsetSteps, ruleId }.
 */
export function applyFitAdjustment({
  baseSize,
  category = "apparel",
  title = "",
  brandHint = "",
  fitNotes = [],
  fitPreference = DEFAULT_FIT_PREFERENCE,
  availableSizes = [],
  language = "en",
} = {}) {
  const cleanBase = String(baseSize || "").trim().toLowerCase();
  if (!cleanBase) {
    return { recommendedSize: "", baseSize: "", fitReason: "", offsetSteps: 0, ruleId: null };
  }

  const pref = normalizeFitPreference(fitPreference);
  const rule = detectModelFitRule({ title, brandHint, category, fitNotes });
  const copy = fitCopy(language);

  if (category === "footwear") {
    const offset = rule?.offset || 0;
    const shifted = offset ? shiftFootwearSize(cleanBase, offset) : cleanBase;
    const matched = pickFromAvailable(shifted, availableSizes, cleanBase);
    const reason = rule?.reasonKey ? copy[rule.reasonKey] || "" : "";
    return {
      recommendedSize: matched,
      baseSize: cleanBase,
      fitReason: reason,
      offsetSteps: offset,
      ruleId: rule?.id || null,
    };
  }

  // apparel (tops / outerwear / bottoms / general)
  const garmentCut = rule?.garmentCut ?? 0;
  const prefTarget = PREF_TO_TARGET[pref] ?? 0;
  const rawStep = prefTarget - garmentCut;
  const offsetSteps = Math.max(-1, Math.min(1, rawStep));
  const shifted = offsetSteps ? shiftApparelSize(cleanBase, offsetSteps) : cleanBase;
  const matched = pickFromAvailable(shifted, availableSizes);

  let fitReason = "";
  if (rule && garmentCut !== 0) {
    const baseLabel = copy[rule.reasonKey] || "";
    if (offsetSteps < 0) {
      fitReason = `${baseLabel} · ${copy.sizeDown}`;
    } else if (offsetSteps > 0) {
      fitReason = `${baseLabel} · ${copy.sizeUp}`;
    } else {
      fitReason = baseLabel;
    }
  } else if (offsetSteps < 0) {
    fitReason = copy.fittedPref;
  } else if (offsetSteps > 0) {
    fitReason = copy.relaxedPref;
  } else if (rule?.reasonKey) {
    fitReason = copy[rule.reasonKey] || "";
  }

  return {
    recommendedSize: matched,
    baseSize: cleanBase,
    fitReason,
    offsetSteps,
    ruleId: rule?.id || null,
  };
}

// ---------------------------------------------------------------------------
// local wardrobe graph: duplicate detection & complementary piece matching
// ---------------------------------------------------------------------------

const STOP_WORDS = new Set([
  "the", "and", "for", "with", "from", "men", "mens", "women", "womens", "unisex",
  "homme", "femme", "size", "taille", "new", "neuf", "de", "du", "la", "le", "les", "en",
]);

const COLOR_WORDS = [
  "black", "noir", "white", "blanc", "grey", "gray", "gris", "navy", "blue", "bleu",
  "olive", "green", "vert", "brown", "marron", "beige", "cream", "ecru", "tan",
  "red", "rouge", "burgundy", "pink", "rose", "purple", "yellow", "orange", "denim",
];

const NEUTRAL_COLORS = new Set(["black", "noir", "white", "blanc", "grey", "gray", "gris", "navy", "beige", "cream", "ecru", "tan", "denim"]);

const COMPLEMENT_CATEGORIES = {
  footwear: new Set(["bottoms", "outerwear", "tops"]),
  bottoms: new Set(["tops", "outerwear", "footwear"]),
  tops: new Set(["bottoms", "outerwear", "footwear"]),
  outerwear: new Set(["tops", "bottoms", "footwear"]),
  apparel: new Set(["footwear", "bottoms", "outerwear", "tops"]),
};

const QUICK_FOOTWEAR_RE = /\b(shoe|shoes|sneaker|sneakers|trainer|boot|boots|loafer|dunk|jordan|air\s*force|af1|yeezy|salomon|samba|gazelle|new\s*balance\s*99|nb\s*99|ramones|geobasket|chaussure|basket)\b/i;
const QUICK_BOTTOMS_RE = /\b(pant|pants|trouser|jean|jeans|denim|cargo|short|shorts|jogger|sweatpant|chino|skirt|pantalon)\b/i;
const QUICK_OUTERWEAR_RE = /\b(jacket|coat|parka|puffer|trench|bomber|blazer|vest|overshirt|blouson|manteau|veste)\b/i;
const QUICK_TOPS_RE = /\b(tee|t-shirt|shirt|hoodie|sweatshirt|sweater|knit|pullover|cardigan|polo|long\s*sleeve|crewneck|pull|chemise)\b/i;

function inferQuickCategory(item) {
  if (item?.category) return item.category;
  const text = `${item?.title || ""} ${item?.url || ""}`.toLowerCase();
  if (QUICK_FOOTWEAR_RE.test(text)) return "footwear";
  if (QUICK_BOTTOMS_RE.test(text)) return "bottoms";
  if (QUICK_OUTERWEAR_RE.test(text)) return "outerwear";
  if (QUICK_TOPS_RE.test(text)) return "tops";
  return "apparel";
}

function tokenizeTitle(title) {
  return String(title || "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .split(/\s+/)
    .filter((w) => w.length >= 2 && !STOP_WORDS.has(w));
}

function extractColors(title) {
  const lower = String(title || "").toLowerCase();
  return COLOR_WORDS.filter((c) => new RegExp(`\\b${c}\\b`, "i").test(lower));
}

function canonicalUrl(url) {
  return String(url || "").trim().split("#")[0].split("?")[0].toLowerCase();
}

/**
 * compares a scanned product against items already in the user's klozt wardrobe.
 * returns { duplicates: [...], complements: [...] }.
 */
export function matchWithWardrobe(product, vaultItems = []) {
  if (!product || !Array.isArray(vaultItems) || !vaultItems.length) {
    return { duplicates: [], complements: [] };
  }

  const owned = vaultItems.filter((item) => item && !item.isSuggestion);
  if (!owned.length) return { duplicates: [], complements: [] };

  const targetUrl = canonicalUrl(product.url);
  const targetImg = String(product.imageUrl || "").trim();
  const targetCat = inferQuickCategory(product);
  const targetTokens = new Set(tokenizeTitle(product.title));
  const targetColors = extractColors(product.title);
  const targetBrand = String(product.brandHint || "").toLowerCase().trim();
  const complementSet = COMPLEMENT_CATEGORIES[targetCat] || COMPLEMENT_CATEGORIES.apparel;

  const duplicates = [];
  const complementCandidates = [];

  for (const item of owned) {
    const itemUrl = canonicalUrl(item.url);
    const itemImg = String(item.garmentImageUrl || item.tryOnImageUrl || "").trim();
    const itemCat = inferQuickCategory(item);
    const itemTokens = new Set(tokenizeTitle(item.title));

    let sharedCount = 0;
    for (const token of targetTokens) {
      if (itemTokens.has(token)) sharedCount += 1;
    }
    const unionCount = targetTokens.size + itemTokens.size - sharedCount;
    const jaccard = unionCount > 0 ? sharedCount / unionCount : 0;

    const exactSame = Boolean(
      (targetUrl && itemUrl && targetUrl === itemUrl)
      || (targetImg && itemImg && targetImg === itemImg),
    );
    const nearSame = Boolean(
      itemCat === targetCat
      && ((jaccard >= 0.55 && sharedCount >= 2) || (sharedCount >= 3 && jaccard >= 0.45)),
    );

    if (exactSame || nearSame) {
      duplicates.push({
        item,
        reason: exactSame ? "exact" : "similar",
        score: exactSame ? 1 : Number(jaccard.toFixed(2)),
      });
      continue;
    }

    if (complementSet.has(itemCat)) {
      const itemColors = extractColors(item.title);
      let score = 2;
      if (itemColors.some((c) => NEUTRAL_COLORS.has(c)) || targetColors.some((c) => NEUTRAL_COLORS.has(c))) {
        score += 2;
      }
      if (targetBrand && String(item.title || "").toLowerCase().includes(targetBrand)) {
        score += 1;
      }
      if (itemCat === "footwear" || targetCat === "footwear") {
        score += 0.5;
      }
      complementCandidates.push({ item, category: itemCat, score });
    }
  }

  complementCandidates.sort((a, b) => b.score - a.score);
  // pick up to 3 complements, preferring distinct categories
  const seenCats = new Set();
  const complements = [];
  for (const cand of complementCandidates) {
    if (complements.length >= 3) break;
    if (!seenCats.has(cand.category) || complementCandidates.length <= 3) {
      seenCats.add(cand.category);
      complements.push(cand);
    }
  }

  return { duplicates, complements };
}
