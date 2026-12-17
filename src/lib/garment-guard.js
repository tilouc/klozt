// Fashion-only verification guard and canonical wardrobe categorization for Klozt.
// Pure zero-DOM module shared across ScanTab, DressingRoomTab, HuntTab, Supabase
// persistence, and unit tests.

export const WARDROBE_CATEGORIES = ["tops", "bottoms", "shoes", "accessories"];
export const WARDROBE_CATEGORY_SET = new Set(WARDROBE_CATEGORIES);

const CATEGORY_ALIASES = new Map([
  ["tops", "tops"],
  ["top", "tops"],
  ["outerwear", "tops"],
  ["one-pieces", "tops"],
  ["one-piece", "tops"],
  ["dress", "tops"],
  ["dresses", "tops"],
  ["jacket", "tops"],
  ["jackets", "tops"],
  ["coat", "tops"],
  ["haut", "tops"],
  ["hauts", "tops"],
  ["bottoms", "bottoms"],
  ["bottom", "bottoms"],
  ["pants", "bottoms"],
  ["trousers", "bottoms"],
  ["jeans", "bottoms"],
  ["shorts", "bottoms"],
  ["skirt", "bottoms"],
  ["bas", "bottoms"],
  ["shoes", "shoes"],
  ["shoe", "shoes"],
  ["footwear", "shoes"],
  ["sneakers", "shoes"],
  ["sneaker", "shoes"],
  ["boots", "shoes"],
  ["chaussure", "shoes"],
  ["chaussures", "shoes"],
  ["accessories", "accessories"],
  ["accessory", "accessories"],
  ["bag", "accessories"],
  ["bags", "accessories"],
  ["eyewear", "accessories"],
  ["jewelry", "accessories"],
  ["jewellery", "accessories"],
  ["headwear", "accessories"],
  ["hats", "accessories"],
  ["watches", "accessories"],
  ["accessoire", "accessories"],
  ["accessoires", "accessories"],
]);

// --- Canonical Fashion Category Matchers (multilingual) ---

const SHOES_RE =
  /\b(sneaker|sneakers|shoe|shoes|trainer|trainers|boot|boots|loafer|loafers|mule|mules|sandal|sandals|slide|slides|clog|clogs|heel|heels|pump|pumps|slipper|slippers|moccasin|derby|derbies|oxford|oxfords|brogue|espadrille|cleat|cleats|runner|runners|basket|baskets|chaussure|chaussures|bottine|bottines|botte|bottes|mocassin|mocassins|sandale|sandales|claquette|claquettes|talon|talons|zapatillas?|zapatos?|botas?|schuhe?|stiefel|scarpe|stivali|cal[çc]ados?|t[êe]nis|jordan|air\s+jordan|lebron|dunk|air\s+max|air\s+force|af1|yeezy|samba|gazelle|spezial|campus\s+00|gel-?kayano|gel-?nyc|xt-?6|acs\s+pro|new\s+balance\s+\d{3,4}|550|990|991|992|993|1906r|2002r|kobe|kd\s*\d+|vomero|pegasus|ultraboost|stan\s+smith|chuck\s+taylor|old\s+skool|sk8-?hi|wallabee|tabi\s+boot|goadome|foamposite|shox|cortez|blazer\s+(?:low|mid))\b|スニーカー|シューズ|ブーツ|靴|스니커즈|신발|부츠|运动鞋|板鞋|球鞋|靴子|皮鞋/i;

const ACCESSORIES_RE =
  /\b(handbag|shoulder\s+bag|crossbody\s+bag|tote\s+bag|duffel\s+bag|duffle\s+bag|messenger\s+bag|belt\s+bag|sling\s+bag|mini\s+bag|clutch\s+bag|gym\s+bag|weekender\s+bag|backpack|rucksack|sac\s+[àa]\s+(?:main|dos|bandouli[eè]re)|sacoche|banane|cabas|pochette|bolsos?|gorras?|gafas|taschen?|m[üu]tzen?|borse?|borsa|occhiali|bon[ée]s?|sunglasses|eyewear|eyeglasses|lunettes(?:\s+de\s+soleil)?|baseball\s+cap|trucker\s+cap|snapback|fitted\s+cap|cap|caps|casquette|casquettes|beanie|beanies|bonnet|bonnets|bucket\s+hat|bob|fedora|beret|b[eé]ret|balaclava|cagoule|hat|hats|chapeau|chapeaux|leather\s+belt|belt|belts|ceinture|ceintures|cintur[oó]n|g[üu]rtel|scarf|scarves|[eé]charpe|foulard|gloves|gants|mittens|moufles|socks|chaussettes|necktie|bowtie|cravate|wallet|cardholder|portefeuille|porte-?cartes|keychain|porte-?cl[eé]s|necklace|collier|pendant|pendentif|bracelet|earring|earrings|boucles?\s+d['’]oreilles?|signet\s+ring|silver\s+ring|gold\s+ring|bague|bagues|wristwatch|watch|montre|choker|cufflink|brooch|hair\s+clip|headband|bandana|bags?)\b|バッグ|キャップ|帽子|サングラス|ベルト|ネックレス|リング|가방|모자|선글라스|벨트|목걸이|반지|背包|手提包|帽子|墨镜|腰带|项链|戒指/i;

const BOTTOMS_RE =
  /\b(pant|pants|trouser|trousers|jean|jeans|denim|cargo|cargos|chino|chinos|short|shorts|jogger|joggers|sweatpant|sweatpants|track\s+pant|track\s+pants|slack|slacks|legging|leggings|culotte|culottes|bermuda|skirt|skirts|mini\s+skirt|midi\s+skirt|maxi\s+skirt|pantalon|pantalons|pantal[oó]n|pantalones|pantaloni|cal[çc]as?|hosen?|falda|gonna|jupe|jupes|surv[eê]tement\s+bas|jogging|jean\s+baggy|wide\s+leg|straight\s+leg|flare\s+pant|carpenter\s+pant|work\s+pant|double\s+knee|boxer|briefs|swim\s+trunks|boardshort|maillot\s+de\s+bain)\b|パンツ|デニム|ジーンズ|ショーツ|スカート|팬츠|데님|청바지|바지|스커트|裤子|牛仔裤|长裤|短裤|工装裤|半身裙/i;

const TOPS_RE =
  /\b(tee|t-?shirt|shirt|overshirt|polo|hoodie|zip-?up|sweatshirt|sweater|jumper|knit|knitwear|pull|pullover|cardigan|crewneck|chemise|chemisier|blouse|camiseta|camisa|sudadera|chaqueta|abrigo|jacke|mantel|hemd|giacca|felpa|maglione|camicia|jaqueta|casaco|moletom|top|crop\s+top|tank\s+top|singlet|camisole|bodysuit|corset|jersey|maillot|fleece|polaire|jacket|coat|parka|puffer|blouson|veste|manteau|trench|bomber|anorak|blazer|doudoune|windbreaker|coupe-?vent|gilet|vest|waistcoat|turtleneck|col\s+roul[eé]|henley|long\s+sleeve|short\s+sleeve|rugby\s+shirt|flannel|shacket|varsity|harrington|raincoat|imper|dress|robe|vestido|kleid|abito|jumpsuit|combinaison|romper|overall|overalls|salopette|suit|costume|tracksuit|ensemble|kimono|poncho|cape|hooded|sweat\s+[àa]\s+capuche|débardeur|debardeur|haut)\b|ジャケット|パーカー|フーディ|シャツ|ニット|コート|ブルゾン|ベスト|자켓|재킷|후드|맨투맨|셔츠|니트|코트|外套|夹克|卫衣|毛衣|衬衫|大衣|羽绒服|T恤/i;

const SHOES_URL_RE = /\/(?:sneakers?|shoes?|footwear|chaussures?|boots?|baskets?)(?:\/|$|\?|-)/i;
const ACCESSORIES_URL_RE = /\/(?:accessories|accessoires|bags?|sacs?|eyewear|sunglasses|lunettes|jewelry|jewellery|bijoux|hats?|caps?|watches|montres|belts|ceintures)(?:\/|$|\?|-)/i;
const BOTTOMS_URL_RE = /\/(?:bottoms?|pants?|trousers?|jeans?|denim|shorts?|skirts?|pantalons?|jupes?)(?:\/|$|\?|-)/i;
const TOPS_URL_RE = /\/(?:tops?|shirts?|t-?shirts?|hoodies?|sweatshirts?|jackets?|coats?|outerwear|knitwear|sweaters?|dresses?|robes?|vestes?|manteaux?|hauts?|chemises?|pulls?)(?:\/|$|\?|-)/i;

// --- Hard Security & Non-Fashion Blocklists ---

// Unconditional prohibited terms (firearms, weapons, explosives, ammunition, adult, drugs).
// Blocked EVEN if an attacker adds clothing words or tampers with titles.
const HARD_PROHIBITED_WEAPON_RE =
  /\b(?:handguns?|firearms?|shotguns?|assault\s+rifles?|sniper\s+rifles?|submachine\s+guns?|machine\s+guns?|glock(?:\s*\d+)?|beretta(?:\s*\d+)?|sig\s+sauer|smith\s*(?:&|and)\s*wesson|kalashnikov|ar-?15|ak-?47|ak-?74|desert\s+eagle|remington\s+\d+|mossberg|ruger\s+\d+|walther\s+p\w*|heckler\s*(?:&|and)\s*koch|ammunition|ammo\b|gunpowder|silencers?|suppressors?|holsters?|tasers?|stun\s+guns?|pepper\s+spray|brass\s+knuckles|switchblades?|butterfly\s+knives?|balisong|crossbows?|grenades?|explosives?|detonators?|airsoft\s+(?:gun|rifle|pistol)|bb\s+guns?|pellet\s+guns?|armes?\s+[àa]\s+feu|pistolets?|fusils?(?:\s+d['’]assaut|\s+de\s+chasse|\s+[àa]\s+pompe)?|carabines?|mitraillettes?|munitions?|poing\s+am[eé]ricain|couteau\s+de\s+combat|poignards?|arbal[eè]tes?|explosifs?|armureries?)\b/i;

// Contextual weapon words that could occasionally appear in fashion names
// (e.g. "top gun bomber jacket") — blocked immediately unless paired with a clear
// apparel noun, in which case Vision AI verification is strictly mandatory.
const CONTEXTUAL_WEAPON_RE =
  /\b(?:guns?|pistols?|revolvers?|rifles?|weapons?|bullets?|cartridges?|knives|knife|machete|katana|swords?|daggers?|couteaux?|armes?|balles?)\b/i;

const HARD_PROHIBITED_NSFW_OR_DRUGS_RE =
  /\b(?:dildos?|vibrators?|sex\s*toys?|fleshlight|porn(?:ography)?|hentai|nsfw|onlyfans|cocaine|heroin|methamphetamine|fentanyl|cannabis\s+(?:flower|oil|seeds?)|marijuana|bong|water\s+pipe|vape\s+(?:pen|mod|pod|juice)|e-?cigarette|e-?liquide?|nicotine\s+pouch)\b/i;

const NON_FASHION_COMMERCIAL_RE =
  /\b(?:iphone\s*\d*|ipad|macbook|imac|airpods|samsung\s+galaxy|pixel\s+\d|laptop|notebook\s+pc|desktop\s+pc|motherboard|graphics\s+card|rtx\s*\d{3,4}|gtx\s*\d{3,4}|geforce|radeon|cpu\s+processor|ryzen|core\s+i[3579]|nvme\s+ssd|hard\s+drive|gaming\s+monitor|smart\s+tv|oled\s+tv|playstation\s*\d?|ps5|xbox\s+series|nintendo\s+switch|bluetooth\s+speaker|microwave|refrigerator|fridge|washing\s+machine|dishwasher|vacuum\s+cleaner|coffee\s+maker|espresso\s+machine|air\s+fryer|toaster|blender|printer|wifi\s+router|quadcopter|drone|camera\s+lens|dslr|power\s+drill|chainsaw|lawn\s+mower|angle\s+grinder|hammer\s+drill|screwdriver\s+set|perceuse|tron[cç]onneuse|aspirateur|lave-?linge|r[eé]frig[eé]rateur|ordinateur\s+portable|carte\s+graphique|t[eé]l[eé]viseur|sofa|sectional\s+couch|mattress|dining\s+table|coffee\s+table|bookshelf|office\s+chair|wardrobe\s+cabinet|canap[eé]|matelas|fauteuil|biblioth[eè]que|sedan|hatchback|motorcycle|brake\s+pads?|spark\s+plugs?|motor\s+oil|car\s+tires?|pneus?\s+auto|voiture\s+d['’]occasion|dog\s+food|cat\s+food|croquettes|protein\s+powder|whey\s+protein|vitamins|supplements|pizza|burger|sushi|whiskey|vodka|bourbon|tequila|champagne\s+bottle|wine\s+bottle)\b/i;

const BLOCKED_NON_FASHION_HOST_RE =
  /(?:^|\.)(?:gunbroker|armslist|budsgunshop|palmettostatearmory|brownells|cheaperthandirt|midwayusa|guns|grabagun|classicfirearms|primaryarms|opticsplanet|knifecenter|bladehq|evike|taiwangun|naturabuy|armurerie[^.]*|pornhub|xvideos|xnxx|onlyfans|chaturbate|redtube|youporn|xhamster|ldlc|materiel|newegg|microcenter|bestbuy|backmarket|ikea|leroymerlin|castorama|bricodepot|homedepot|lowes|autotrader|autoscout24|lacentrale|carmax|ubereats|deliveroo|doordash|instacart|chewy|zooplus)\.[a-z]{2,}$/i;

// High-confidence fashion, streetwear, sneaker, and luxury storefronts.
const KNOWN_FASHION_HOST_RE =
  /(?:^|\.)(?:stockx|goat|grailed|vinted|depop|vestiairecollective|farfetch|ssense|mrporter|net-a-porter|endclothing|luisaviaroma|slamjam|antonioli|bstn|overkillshop|asphaltgold|aboutyou|zozo|ragtag|2ndstreet|kindal|kream|musinsa|matchesfashion|mytheresa|brownsfashion|cettire|zalando|asos|nike|adidas|newbalance|asics|salomon|puma|reebok|converse|vans|hoka|on-running|on|zara|uniqlo|cos|hm|mango|massimodutti|pullandbear|bershka|stradivarius|carhartt|carhartt-wip|stussy|supreme|supremenewyork|palaceskateboards|kith|aimeleondore|crtz|corteiz|bape|stoneisland|arcteryx|thenorthface|patagonia|ralphlauren|lacoste|levi|levis|diesel|acnestudios|balenciaga|gucci|prada|dior|louisvuitton|ysl|saintlaurent|bottegaveneta|celine|loewe|jacquemus|amiparis|sandro-paris|sandro|maje|rickowens|off---white|moncler|burberry|fendi|valentino|versace|givenchy|chanel|hermes|footlocker|courir|snipes|jdsports|size|printemps|galerieslafayette|citadium|lululemon|gymshark|abercrombie|urbanoutfitters|weekday|arket|stories|stadiumgoods|flightclub|klekt|wethenew|kikikickz|drmartens|timberland|ugg|birkenstock|crocs|clarks|saucony|mizuno|fila|champion|dickies|ganni|isabelmarant|kenzo|maisonmargiela|marni|ourlegacy|staud|toteme|aloyoga|vuori|fearofgod|representclo|jadedldn|boohoo|prettylittlething|shein|celio|jules|kiabi|decathlon|intersport|sarenza|spartoo|placedestendances|laredoute)\.[a-z]{2,}(?:\.[a-z]{2})?$/i;

const GENERIC_PLACEHOLDER_TITLE_RE = /^(?:cropped\s+garment|picked\s+garment|untitled(?:\s+(?:page|product))?|image|photo|product)$/i;

function extractHostname(rawUrl = "", rawSource = "") {
  for (const candidate of [rawUrl, rawSource]) {
    const val = String(candidate || "").trim();
    if (!val) continue;
    try {
      const parsed = new URL(/^https?:\/\//i.test(val) ? val : `https://${val}`);
      if (parsed.hostname && parsed.hostname.includes(".")) {
        return parsed.hostname.toLowerCase().replace(/^www\./, "");
      }
    } catch {
      // ignore invalid
    }
  }
  return "";
}

/**
 * Normalizes any category string (EN/FR/sizing category) to one of the 4
 * canonical wardrobe categories: "tops" | "bottoms" | "shoes" | "accessories",
 * or null if unknown.
 */
export function normalizeWardrobeCategory(raw) {
  if (typeof raw !== "string") return null;
  const key = raw.trim().toLowerCase();
  return CATEGORY_ALIASES.get(key) || null;
}

/**
 * Classifies an item (string title or product object) into one of the 4
 * canonical wardrobe categories, or returns `fallback` (default null) if no
 * fashion category matches.
 */
export function classifyWardrobeCategory(input, fallback = null) {
  if (typeof input === "string") {
    const text = input.trim();
    if (!text) return fallback;
    if (SHOES_RE.test(text)) return "shoes";
    if (BOTTOMS_RE.test(text)) return "bottoms";
    if (TOPS_RE.test(text)) return "tops";
    if (ACCESSORIES_RE.test(text)) return "accessories";
    return fallback;
  }

  if (!input || typeof input !== "object") return fallback;

  const explicit = normalizeWardrobeCategory(input.category);
  if (explicit) return explicit;

  const title = String(input.title || "").trim();
  const description = String(input.description || "").trim();
  const url = String(input.url || input.product_url || "").trim();

  // Check strong URL path hints and title first (highest precision)
  if (SHOES_URL_RE.test(url) || SHOES_RE.test(title)) return "shoes";
  if (BOTTOMS_URL_RE.test(url) || BOTTOMS_RE.test(title)) return "bottoms";
  if (TOPS_URL_RE.test(url) || TOPS_RE.test(title)) return "tops";
  if (ACCESSORIES_URL_RE.test(url) || ACCESSORIES_RE.test(title)) return "accessories";

  // Check URL slug and description as secondary signals
  const secondary = `${url} ${description}`;
  if (SHOES_RE.test(secondary)) return "shoes";
  if (BOTTOMS_RE.test(secondary)) return "bottoms";
  if (TOPS_RE.test(secondary)) return "tops";
  if (ACCESSORIES_RE.test(secondary)) return "accessories";

  return fallback;
}

/**
 * Evaluates a candidate product or cropped item locally before saving or
 * running virtual try-on.
 *
 * Returns:
 *   {
 *     status: "rejected" | "verified_local" | "needs_vision",
 *     allowed: boolean,
 *     category: "tops" | "bottoms" | "shoes" | "accessories" | null,
 *     reasonCode: string,
 *     reason: string,
 *     needsVision: boolean,
 *     requireVisionStrict: boolean,
 *     isKnownFashionHost: boolean,
 *   }
 */
export function evaluateGarmentLocally(item = {}) {
  const title = String(item?.title || "").trim();
  const description = String(item?.description || "").trim();
  const url = String(item?.url || item?.product_url || "").trim();
  const source = String(item?.source || "").trim();
  const imageUrl = String(item?.imageUrl || item?.garmentImageUrl || "").trim();
  const host = extractHostname(url, source);

  const primaryText = `${title} ${url}`.trim();
  const fullText = `${title} ${description} ${url}`.trim();

  // 1. Unconditional prohibited weapons / firearms / ammunition / explosives
  if (HARD_PROHIBITED_WEAPON_RE.test(fullText)) {
    return {
      status: "rejected",
      allowed: false,
      category: null,
      reasonCode: "prohibited_weapon",
      reason: "weapons, firearms, and prohibited objects are not allowed in klozt.",
      needsVision: false,
      requireVisionStrict: false,
      isKnownFashionHost: false,
    };
  }

  // 2. Unconditional prohibited NSFW / drugs
  if (HARD_PROHIBITED_NSFW_OR_DRUGS_RE.test(fullText)) {
    return {
      status: "rejected",
      allowed: false,
      category: null,
      reasonCode: "prohibited_content",
      reason: "only wearable fashion items are allowed in klozt.",
      needsVision: false,
      requireVisionStrict: false,
      isKnownFashionHost: false,
    };
  }

  // 3. Known non-fashion / weapons / electronics / furniture / adult domains
  if (host && BLOCKED_NON_FASHION_HOST_RE.test(host)) {
    return {
      status: "rejected",
      allowed: false,
      category: null,
      reasonCode: "blocked_site",
      reason: "this website is not a fashion store — klozt only accepts clothing, shoes, and accessories.",
      needsVision: false,
      requireVisionStrict: false,
      isKnownFashionHost: false,
    };
  }

  const isKnownFashionHost = Boolean(host && KNOWN_FASHION_HOST_RE.test(host));
  const category = classifyWardrobeCategory(item, null);
  const titleHasFashionCategory = Boolean(classifyWardrobeCategory(title, null));

  // 4. Contextual weapon words ("gun", "pistol", "rifle", "knife", "weapon"):
  //    Reject outright unless paired with an explicit apparel noun in the title
  //    (e.g. "top gun bomber jacket"), and even then REQUIRE Vision AI confirmation.
  if (CONTEXTUAL_WEAPON_RE.test(primaryText) || CONTEXTUAL_WEAPON_RE.test(description)) {
    if (!titleHasFashionCategory) {
      return {
        status: "rejected",
        allowed: false,
        category: null,
        reasonCode: "prohibited_weapon",
        reason: "weapons and non-fashion objects cannot be added to klozt.",
        needsVision: false,
        requireVisionStrict: false,
        isKnownFashionHost,
      };
    }
    return {
      status: "needs_vision",
      allowed: false,
      category,
      reasonCode: "ambiguous_weapon_keyword",
      reason: "visual garment verification is required for this item.",
      needsVision: true,
      requireVisionStrict: true,
      isKnownFashionHost,
    };
  }

  // 5. Clear non-fashion commercial items (electronics, vehicles, furniture, food, tools)
  if (NON_FASHION_COMMERCIAL_RE.test(primaryText) && !titleHasFashionCategory) {
    return {
      status: "rejected",
      allowed: false,
      category: null,
      reasonCode: "non_fashion",
      reason: "this item is not clothing, shoes, or a fashion accessory.",
      needsVision: false,
      requireVisionStrict: false,
      isKnownFashionHost,
    };
  }

  // 6. Manual crop/pick with placeholder title on a non-fashion domain: require Vision AI
  const isGenericCrop = source === "crop" || GENERIC_PLACEHOLDER_TITLE_RE.test(title);
  if (isGenericCrop && !isKnownFashionHost && !titleHasFashionCategory) {
    return {
      status: "needs_vision",
      allowed: false,
      category,
      reasonCode: "unverified_crop",
      reason: "cropped selection needs visual garment verification.",
      needsVision: true,
      requireVisionStrict: true,
      isKnownFashionHost,
    };
  }

  // 7. Compute positive fashion proof score
  const hasSizes = Array.isArray(item?.availableSizes) && item.availableSizes.length > 0;
  const hasChart = Boolean(item?.sizeChart?.markdown || item?.sizeChartImageUrl);
  const hasFitNotes = Array.isArray(item?.fitNotes) && item.fitNotes.length > 0;

  let fashionScore = 0;
  if (isKnownFashionHost) fashionScore += 3;
  if (titleHasFashionCategory) fashionScore += 2;
  else if (category) fashionScore += 1;
  if (hasSizes) fashionScore += 2;
  if (hasChart) fashionScore += 2;
  if (hasFitNotes) fashionScore += 1;

  if (fashionScore >= 2 && (category || isKnownFashionHost)) {
    return {
      status: "verified_local",
      allowed: true,
      category: category || "tops",
      reasonCode: "verified_fashion",
      reason: "",
      // Still recommend server-side Vision AI check whenever an image is present
      // so a tampered image (e.g. a gun photo on a fashion title) is caught.
      needsVision: Boolean(imageUrl),
      requireVisionStrict: false,
      isKnownFashionHost,
    };
  }

  // 8. Unknown site / ambiguous item without fashion proof: fail closed unless Vision AI approves!
  return {
    status: "needs_vision",
    allowed: false,
    category,
    reasonCode: "unverified_item",
    reason: "could not confirm this item is clothing, shoes, or an accessory.",
    needsVision: true,
    requireVisionStrict: true,
    isKnownFashionHost,
  };
}

const REJECTION_COPY = {
  en: {
    prohibited_weapon: "blocked. no weapons or dangerous items in klozt, clothes and accessories only.",
    blocked_site: "this site isn't a fashion store. klozt only takes clothes, shoes, and accessories.",
    prohibited_content: "blocked. klozt is for clothes, shoes, and accessories only.",
    non_fashion: "not a fashion piece{detail}. clothes, shoes, and accessories only.",
    unverified: "couldn't confirm this is clothing, shoes, or an accessory.",
  },
  fr: {
    prohibited_weapon: "refusé. pas d'armes ni d'objets dangereux dans klozt, uniquement de la sape.",
    blocked_site: "ce site n'est pas une boutique mode. klozt prend uniquement des vêtements, chaussures et accessoires.",
    prohibited_content: "refusé. uniquement des vêtements, chaussures et accessoires dans klozt.",
    non_fashion: "ce n'est pas un vêtement, une chaussure ou un accessoire{detail}.",
    unverified: "impossible de confirmer que c'est un vêtement, une chaussure ou un accessoire.",
  },
  es: {
    prohibited_weapon: "bloqueado. nada de armas ni objetos peligrosos en klozt, solo ropa y accesorios.",
    blocked_site: "esta web no es una tienda de moda. klozt solo acepta ropa, calzado y accesorios.",
    prohibited_content: "bloqueado. en klozt solo entran ropa, calzado y accesorios.",
    non_fashion: "esto no es ropa, calzado ni un accesorio{detail}.",
    unverified: "no se pudo confirmar que sea ropa, calzado o un accesorio.",
  },
  de: {
    prohibited_weapon: "blockiert. keine waffen oder gefährlichen objekte in klozt, nur mode.",
    blocked_site: "das ist kein modeshop. klozt nimmt nur kleidung, schuhe und accessoires.",
    prohibited_content: "blockiert. klozt ist nur für kleidung, schuhe und accessoires.",
    non_fashion: "das ist keine kleidung, kein schuh und kein accessoire{detail}.",
    unverified: "konnte nicht prüfen, ob das kleidung, schuhe oder ein accessoire ist.",
  },
  it: {
    prohibited_weapon: "bloccato. niente armi o oggetti pericolosi su klozt, solo moda.",
    blocked_site: "questo sito non è un negozio di moda. klozt accetta solo capi, scarpe e accessori.",
    prohibited_content: "bloccato. su klozt entrano solo capi, scarpe e accessori.",
    non_fashion: "non è un capo, una scarpa o un accessorio{detail}.",
    unverified: "impossibile confermare che sia un capo, una scarpa o un accessorio.",
  },
  pt: {
    prohibited_weapon: "bloqueado. sem armas ou itens perigosos no klozt, só moda.",
    blocked_site: "esse site não é uma loja de moda. o klozt só aceita roupas, calçados e acessórios.",
    prohibited_content: "bloqueado. no klozt entram apenas roupas, calçados e acessórios.",
    non_fashion: "isso não é roupa, calçado nem acessório{detail}.",
    unverified: "não deu para confirmar se é roupa, calçado ou acessório.",
  },
  ja: {
    prohibited_weapon: "追加できません。武器や危険物はkloztに入れられません。ファッションアイテムのみです。",
    blocked_site: "ファッションサイトではありません。kloztは服・シューズ・小物のみ対応しています。",
    prohibited_content: "追加できません。kloztは服・シューズ・小物専用です。",
    non_fashion: "服・シューズ・小物ではありません{detail}。",
    unverified: "ファッションアイテムとして確認できませんでした。",
  },
  ko: {
    prohibited_weapon: "차단됨. 무기나 위험물은 klozt에 담을 수 없어요. 패션 아이템만 가능합니다.",
    blocked_site: "패션 스토어가 아닙니다. klozt는 의류, 신발, 잡화만 지원해요.",
    prohibited_content: "차단됨. 의류, 신발, 잡화만 담을 수 있어요.",
    non_fashion: "의류, 신발 또는 잡화가 아니에요{detail}.",
    unverified: "패션 아이템인지 확인할 수 없었어요.",
  },
  zh: {
    prohibited_weapon: "已拦截。klozt 不允许武器或危险物品，仅支持服装鞋配。",
    blocked_site: "这不是时尚商店。klozt 仅支持服装、鞋履和配饰。",
    prohibited_content: "已拦截。klozt 仅支持服装、鞋履和配饰。",
    non_fashion: "这不是服装、鞋履或配饰{detail}。",
    unverified: "无法确认这是服装、鞋履或配饰。",
  },
};

/**
 * Formats a concise localized rejection message for the user UI.
 */
export function formatGarmentRejectionMessage(reasonCode, serverReason = "", lang = "en") {
  const copy = REJECTION_COPY[lang] || REJECTION_COPY.en;
  if (reasonCode === "prohibited_weapon") return copy.prohibited_weapon;
  if (reasonCode === "blocked_site") return copy.blocked_site;
  if (reasonCode === "prohibited_content") return copy.prohibited_content;
  if (reasonCode === "non_fashion" || reasonCode === "vision_rejected") {
    const detail = serverReason ? ` (${String(serverReason).trim().toLowerCase().slice(0, 80)})` : "";
    return copy.non_fashion.replace("{detail}", detail);
  }
  return copy.unverified;
}
