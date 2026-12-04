// pure spatial matching, size-option scoring, safety guardrails, garment DOM
// snap scoring (inspired by OpenClicky's CircleSelectSnapGeometry), and strict
// sizing / stylist response parsers. zero DOM or chrome API dependencies so
// every rule is directly unit-testable with `node --test`.

const DANGEROUS_ACTION_RE =
  /\b(add\s+to\s+(cart|bag|basket|tote)|ajouter\s+au\s+panier|buy\s+now|acheter(\s+maintenant)?|checkout|check\s+out|proceed\s+to|place\s+order|commander|pay(\s+now)?|payer|purchase|confirm\s+order|complete\s+order|express\s+checkout|apple\s+pay|google\s+pay|paypal|shop\s+pay|klarna|delete\s+account|remove\s+from\s+(cart|bag))\b/i;

const UNAVAILABLE_RE =
  /\b(sold\s*out|out\s+of\s+stock|unavailable|notify\s+me|waitlist|coming\s+soon|épuis[eé]|indisponible|rupture)\b/i;

const SIZE_GUIDE_TRIGGER_RE =
  /\b(size\s*(guide|chart|table|help|info|fit)|sizing\s*(guide|chart|info)|fit\s*guide|find\s+your\s+size|measurement(s)?\s*(guide|chart)?|guide\s+des\s+tailles|tableau\s+des\s+tailles|grille\s+des\s+tailles|gu[ií]a\s+de\s+tallas|gr[öo][ßs]entabelle)\b/i;

const LETTER_SIZE_ALIASES = new Map([
  ["xxsmall", "xxs"],
  ["xx-small", "xxs"],
  ["2xs", "xxs"],
  ["xxs", "xxs"],
  ["xsmall", "xs"],
  ["x-small", "xs"],
  ["extra small", "xs"],
  ["xs", "xs"],
  ["small", "s"],
  ["s", "s"],
  ["medium", "m"],
  ["med", "m"],
  ["m", "m"],
  ["large", "l"],
  ["l", "l"],
  ["xlarge", "xl"],
  ["x-large", "xl"],
  ["extra large", "xl"],
  ["xl", "xl"],
  ["xxlarge", "xxl"],
  ["xx-large", "xxl"],
  ["2xl", "xxl"],
  ["xxl", "xxl"],
  ["xxxlarge", "xxxl"],
  ["3xl", "xxxl"],
  ["xxxl", "xxxl"],
  ["4xl", "4xl"],
  ["one size", "onesize"],
  ["onesize", "onesize"],
  ["os", "onesize"],
  ["osfa", "onesize"],
  ["taille unique", "onesize"],
  ["unique", "onesize"],
  ["tu", "onesize"],
]);

/**
 * returns true if a button/control label looks like a checkout, add-to-cart,
 * payment, or destructive action that klozt must NEVER click.
 */
export function isDangerousActionLabel(text) {
  if (!text || typeof text !== "string") return false;
  const cleaned = text.replace(/\s+/g, " ").trim();
  if (!cleaned) return false;
  return DANGEROUS_ACTION_RE.test(cleaned);
}

/** returns true when text looks like an out-of-stock / unavailable size option. */
export function isUnavailableSizeText(text) {
  if (!text || typeof text !== "string") return false;
  return UNAVAILABLE_RE.test(text);
}

/** returns true when a button/link label opens a store's size guide or chart. */
export function isSizeGuideTriggerText(text) {
  if (!text || typeof text !== "string") return false;
  const cleaned = text.replace(/\s+/g, " ").trim();
  if (!cleaned || cleaned.length > 60) return false;
  if (isDangerousActionLabel(cleaned)) return false;
  return SIZE_GUIDE_TRIGGER_RE.test(cleaned);
}

/**
 * normalizes a fashion size string into a canonical comparable token:
 * e.g. "Size: Large" -> "l", "EU 42" -> "eu42", "32 / 32" -> "32x32", "W32" -> "w32".
 */
export function normalizeSizeToken(raw) {
  if (raw == null) return "";
  let s = String(raw)
    .toLowerCase()
    .replace(/[\u00a0]/g, " ")
    .replace(/\s+/g, " ")
    .trim();

  if (!s) return "";
  if (LETTER_SIZE_ALIASES.has(s)) return LETTER_SIZE_ALIASES.get(s);

  s = s
    .replace(/^(size|taille|talla|größe|eu size|us size|uk size)\s*[:\-]?\s*/i, "")
    .replace(/\s*\((in stock|available|low stock|few left|only \d+ left|en stock)[^)]*\)/gi, "")
    .replace(/\s*[-·|•]\s*(in stock|available|low stock|only \d+ left|en stock).*$/i, "")
    .replace(/\s+/g, " ")
    .trim();

  if (!s) return "";
  if (LETTER_SIZE_ALIASES.has(s)) return LETTER_SIZE_ALIASES.get(s);

  // normalize waist x length (e.g. "32 / 32", "w32 l32", "32x32")
  const wl = /^w?\s*(\d{2})\s*[x×/]\s*l?\s*(\d{2})$/i.exec(s);
  if (wl) return `${wl[1]}x${wl[2]}`;

  // normalize EU/US/UK/FR/IT/JP numeric sizes (e.g. "eu 42.5" -> "eu42.5")
  const regionNum = /^(eu|us|uk|fr|it|jp|cm|w)\s*(\d+(?:[.,]\d+)?)$/i.exec(s);
  if (regionNum) {
    return `${regionNum[1].toLowerCase()}${regionNum[2].replace(",", ".")}`;
  }

  // normalize plain numbers (e.g. "42,5" -> "42.5")
  if (/^\d+(?:[.,]\d+)?$/.test(s)) {
    return s.replace(",", ".");
  }

  // strip trailing currency/price annotations like "l — $120" or "42 €89"
  const beforePrice = s.split(/\s+(?:[$€£¥]|usd|eur|gbp)\s*\d|\s+[-–—·|]\s*[$€£¥]?\d/i)[0]?.trim() || s;
  if (LETTER_SIZE_ALIASES.has(beforePrice)) return LETTER_SIZE_ALIASES.get(beforePrice);

  return beforePrice;
}

function splitSizeParts(raw) {
  const cleaned = String(raw || "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
  if (!cleaned) return [];
  return cleaned
    .split(/\s*[/|·•,-]\s*/)
    .map((part) => normalizeSizeToken(part))
    .filter(Boolean);
}

/**
 * scores how strongly a DOM element candidate matches the recommended size.
 * returns a score in [0, 1] (0 = no match or unsafe/unavailable).
 */
export function scoreSizeCandidate(recommendedSize, candidateText, meta = {}) {
  const target = normalizeSizeToken(recommendedSize);
  if (!target) return 0;

  const rawText = String(candidateText || "").replace(/\s+/g, " ").trim();
  const aria = String(meta.ariaLabel || "").replace(/\s+/g, " ").trim();
  const title = String(meta.title || "").replace(/\s+/g, " ").trim();
  const combinedCheck = [rawText, aria, title].filter(Boolean).join(" ");

  if (!combinedCheck || combinedCheck.length > 90) return 0;
  if (isDangerousActionLabel(combinedCheck)) return 0;
  if (meta.disabled || isUnavailableSizeText(combinedCheck)) return 0;

  const candidatePrimary = normalizeSizeToken(rawText || aria || title);
  const candidateAria = aria ? normalizeSizeToken(aria) : "";
  const candidateValue = meta.value ? normalizeSizeToken(meta.value) : "";

  let score = 0;

  // exact canonical match on primary text, aria-label, or option value
  if (candidatePrimary === target || candidateAria === target || candidateValue === target) {
    score = 0.95;
  } else {
    // match dual-labeled size buttons like "EU 42 / US 9" or "M / FR 40"
    const parts = [
      ...splitSizeParts(rawText),
      ...splitSizeParts(aria),
      ...splitSizeParts(meta.value),
    ];
    if (parts.includes(target)) {
      score = 0.86;
    } else {
      // match bare number against region-prefixed target (e.g. target="eu42", button="42")
      const targetNum = /^(?:eu|us|uk|fr|it|w)(\d+(?:\.\d+)?)$/.exec(target)?.[1];
      const candNum = /^(?:eu|us|uk|fr|it|w)(\d+(?:\.\d+)?)$/.exec(candidatePrimary)?.[1];
      if (targetNum && (candidatePrimary === targetNum || parts.includes(targetNum))) {
        score = 0.78;
      } else if (candNum && target === candNum) {
        score = 0.76;
      }
    }
  }

  if (score === 0) return 0;

  // boost controls inside explicit size containers or native size radios/options
  if (meta.inSizeContainer) score += 0.08;
  if (meta.isOptionOrRadio) score += 0.04;
  // penalize overly long text labels (more likely prose than a size chip)
  if (rawText.length > 24) score -= 0.12;
  if (meta.selected) score += 0.01;

  return Math.max(0, Math.min(1, Number(score.toFixed(3))));
}

/**
 * DOM-snap scoring for Circle-to-Try-On / garment image picker (adapted from
 * OpenClicky's CircleSelectSnapGeometry formula: coverage + containment +
 * aspect/garment boost - giant-banner penalty).
 */
export function scoreGarmentImageCandidate(imgRect, selection, meta = {}) {
  if (!imgRect || imgRect.width < 48 || imgRect.height < 48) return 0;

  const iw = imgRect.width;
  const ih = imgRect.height;
  const imgArea = iw * ih;
  const vw = Math.max(1, meta.viewportWidth || 1280);
  const vh = Math.max(1, meta.viewportHeight || 800);
  const viewportArea = vw * vh;

  // ignore tiny icons/logos and full-bleed background hero wallpapers
  if (imgArea < 3600) return 0;
  if (imgArea > viewportArea * 0.88 && meta.mode === "drag") return 0;

  // aspect ratio check: apparel images are usually portrait or square (0.35..2.2)
  const aspect = iw / ih;
  if (aspect > 4.2 || aspect < 0.2) return 0;

  let score = 0;

  if (selection.kind === "point") {
    const inside =
      selection.x >= imgRect.left &&
      selection.x <= imgRect.right &&
      selection.y >= imgRect.top &&
      selection.y <= imgRect.bottom;
    if (!inside) return 0;

    const cx = imgRect.left + iw / 2;
    const cy = imgRect.top + ih / 2;
    const dist = Math.hypot(selection.x - cx, selection.y - cy);
    const maxDist = Math.max(1, Math.hypot(iw / 2, ih / 2));
    const centerProximity = 1 - Math.min(1, dist / maxDist);

    // prefer crisp medium-large product photos over tiny thumbnails
    const areaRatio = Math.min(1, imgArea / (viewportArea * 0.22));
    score = 0.55 + 0.25 * centerProximity + 0.15 * areaRatio;
  } else {
    const sx = selection.x;
    const sy = selection.y;
    const sr = selection.x + selection.width;
    const sb = selection.y + selection.height;
    const selArea = Math.max(1, selection.width * selection.height);

    const overlapW = Math.max(0, Math.min(imgRect.right, sr) - Math.max(imgRect.left, sx));
    const overlapH = Math.max(0, Math.min(imgRect.bottom, sb) - Math.max(imgRect.top, sy));
    const overlapArea = overlapW * overlapH;
    if (overlapArea <= 0) return 0;

    const coverageEl = overlapArea / imgArea;
    const coverageSel = overlapArea / selArea;
    const selCx = sx + selection.width / 2;
    const selCy = sy + selection.height / 2;
    const centerInside =
      selCx >= imgRect.left && selCx <= imgRect.right && selCy >= imgRect.top && selCy <= imgRect.bottom
        ? 1
        : 0;

    score = 0.52 * coverageEl + 0.28 * coverageSel + 0.18 * centerInside;
    if (imgArea > viewportArea * 0.55) score -= 0.25;
  }

  // portrait / square apparel ratio boost
  if (aspect >= 0.5 && aspect <= 1.25) score += 0.08;
  if (meta.naturalWidth >= 250 && meta.naturalHeight >= 250) score += 0.05;
  if (meta.looksLikeIcon) score -= 0.35;

  return Math.max(0, Math.min(1, Number(score.toFixed(3))));
}

const NEXT_ACTIONS_RE = /\s*<NEXT_ACTIONS>\s*([\s\S]*?)\s*<\/NEXT_ACTIONS>\s*/gi;

/**
 * strips any trailing `<NEXT_ACTIONS>` block (or partial streaming tag) and
 * extracts up to 3 concise lowercase action chips (< 42 chars each).
 */
export function parseStylistResponse(rawText) {
  const input = String(rawText || "");
  let actionsPayload = null;
  NEXT_ACTIONS_RE.lastIndex = 0;
  let match;
  while ((match = NEXT_ACTIONS_RE.exec(input)) !== null) {
    actionsPayload = match[1] || null;
  }

  let displayText = input.replace(NEXT_ACTIONS_RE, "\n");
  // guard against partial trailing tag fragments
  const openIdx = displayText.toUpperCase().lastIndexOf("<NEXT_ACTIONS");
  if (openIdx !== -1) displayText = displayText.slice(0, openIdx);
  displayText = displayText.trim();

  let nextActions = [];
  if (actionsPayload) {
    try {
      const unfenced = actionsPayload
        .trim()
        .replace(/^```(?:json)?\s*/i, "")
        .replace(/\s*```$/, "")
        .trim();
      const parsed = JSON.parse(unfenced);
      const list = Array.isArray(parsed) ? parsed : [];
      nextActions = list
        .filter((item) => typeof item === "string" && item.trim().length > 0)
        .map((item) => item.replace(/\s+/g, " ").trim().toLowerCase().slice(0, 42))
        .slice(0, 3);
    } catch {
      nextActions = [];
    }
  }

  return { reply: displayText, nextActions };
}

/**
 * parses Claude's sizing JSON output strictly: never silently fabricates `"m"`
 * if the model returned unparseable output.
 */
export function parseStrictSizingResponse(rawText, source = "anthropic") {
  const trimmed = String(rawText || "").trim();
  const unfenced = trimmed
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/, "")
    .trim();

  const jsonMatch = unfenced.match(/\{[\s\S]*\}/);
  if (jsonMatch) {
    try {
      const parsed = JSON.parse(jsonMatch[0]);
      const rawSize = typeof parsed?.recommendedSize === "string"
        ? parsed.recommendedSize.trim()
        : typeof parsed?.recommendedSize === "number"
          ? String(parsed.recommendedSize)
          : "";
      if (rawSize) {
        const nextActions = Array.isArray(parsed.nextActions)
          ? parsed.nextActions
              .filter((item) => typeof item === "string" && item.trim())
              .map((item) => item.replace(/\s+/g, " ").trim().toLowerCase().slice(0, 42))
              .slice(0, 3)
          : [];
        return {
          ok: true,
          recommendedSize: rawSize.toLowerCase(),
          summary: String(parsed.summary || "").trim().toLowerCase(),
          nextActions,
          source,
        };
      }
    } catch {
      // fall through to explicit failure
    }
  }

  return {
    ok: false,
    error: "could not parse a valid size recommendation from the model response.",
    source,
  };
}
