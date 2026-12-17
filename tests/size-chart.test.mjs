import assert from "node:assert/strict";
import test from "node:test";
import {
  buildBrandStandardChart,
  detectBrandHint,
  detectProductCategory,
  extractEmbeddedJsonObjects,
  extractFitNotesFromText,
  extractSizeChartFromJsonObject,
  extractSizeTokenFromLabel,
  footLengthCmToEu,
  formatSizeChart,
  isSizeChartTableData,
  isValidSizeToken,
  recommendSizeLocally,
} from "../src/lib/size-chart.js";

test("detectProductCategory and detectBrandHint classify footwear, outerwear, bottoms, and tops", () => {
  assert.equal(
    detectProductCategory(
      "nike lebron 24 'chosen 1s'",
      "découvrez nike lebron 24 sur goat",
      "https://www.goat.com/sneakers/lebron-24-chosen-1s",
    ),
    "footwear",
  );
  assert.equal(detectBrandHint("nike lebron 24 'chosen 1s'", "https://www.goat.com/sneakers/lebron-24"), "nike");
  assert.equal(detectProductCategory("zara cropped work jacket", "heavy cotton", "https://www.zara.com/p/123"), "outerwear");
  assert.equal(detectBrandHint("zara cropped work jacket", "https://www.zara.com/p/123"), "zara");
  assert.equal(detectProductCategory("carhartt double knee cargo pants", "", "https://shop.example/pants"), "bottoms");
  assert.equal(detectProductCategory("boxy heavyweight hoodie", "", "https://shop.example/hoodie"), "tops");
  assert.equal(detectProductCategory("archive editorial piece", "", "https://shop.example/item"), "apparel");
});

test("isValidSizeToken accepts real size labels and rejects storefront noise", () => {
  for (const valid of [
    "S",
    "XL",
    "XS/S",
    "EU 43",
    "US 10.5",
    "42.5",
    "W32/L32",
    "40 2/3",
    "Taille unique",
    "UK 9",
    "13.5 Women/12 Men",
    "10.5 Medium",
    "10.5 D(M) US",
    "10.5 2E US",
    "10.5 B(M) US",
    "US 10.5 / EU 44.5",
    "M 10.5 / W 12",
    "EU 44 (US 10)",
    "39-40",
    "42⅔",
    "XXXL",
    "28W x 32L",
    "11 Wide",
    "17",
    "18",
  ]) {
    assert.equal(isValidSizeToken(valid), true, `expected valid size: ${valid}`);
  }
  for (const invalid of ["Select", "Select size", "Choisir une taille", "Add to bag", "Filter", "Size guide", "$120", "Reviews (42)", "See 3 options", "White/White"]) {
    assert.equal(isValidSizeToken(invalid), false, `expected invalid size: ${invalid}`);
  }
});

test("extractSizeTokenFromLabel strips storefront prices and stock annotations from size tiles", () => {
  assert.equal(extractSizeTokenFromLabel("10.5\n$115.00"), "10.5");
  assert.equal(extractSizeTokenFromLabel("10.5$115.00"), "10.5");
  assert.equal(extractSizeTokenFromLabel("42€135"), "42");
  assert.equal(extractSizeTokenFromLabel("13.5 Women/12 Men\nCurrently unavailable"), "13.5 women/12 men");
  assert.equal(extractSizeTokenFromLabel("11\nSee available options"), "11");
  assert.equal(extractSizeTokenFromLabel("US 10.5\n$210"), "us 10.5");
  assert.equal(extractSizeTokenFromLabel("EU 44 · 145 €"), "eu 44");
  assert.equal(extractSizeTokenFromLabel("M — Only 2 left"), "m");
  assert.equal(extractSizeTokenFromLabel("L (épuisé)"), "l");
  assert.equal(extractSizeTokenFromLabel("42 - Low in stock"), "42");
  assert.equal(extractSizeTokenFromLabel("Select"), null);
  assert.equal(extractSizeTokenFromLabel("See 3 options with no featured offers"), null);
  assert.equal(extractSizeTokenFromLabel("$115.00"), null);
});

test("isSizeChartTableData and formatSizeChart accept real charts, transpose horizontal charts, and reject shipping tables", () => {
  const apparelHeaders = ["Size", "Chest (cm)", "Waist (cm)", "Length (cm)"];
  const apparelRows = [
    ["S", "92", "76", "67"],
    ["M", "98", "82", "69"],
    ["L", "104", "88", "71"],
  ];
  assert.equal(isSizeChartTableData(apparelHeaders, apparelRows), true);
  const formatted = formatSizeChart(apparelHeaders, apparelRows, { source: "dom-table", label: "page size chart" });
  assert.equal(formatted.source, "dom-table");
  assert.deepEqual(formatted.headers, ["size", "chest (cm)", "waist (cm)", "length (cm)"]);
  assert.equal(formatted.rows.length, 3);
  assert.match(formatted.markdown, /\| s \| 92 \| 76 \| 67 \|/);

  // horizontal / transposed Nike sneaker conversion table
  const transposedHeaders = ["US", "7", "8", "9", "10", "11"];
  const transposedRows = [
    ["UK", "6", "7", "8", "9", "10"],
    ["EU", "40", "41", "42.5", "44", "45"],
    ["CM", "25", "26", "27", "28", "29"],
  ];
  assert.equal(isSizeChartTableData(transposedHeaders, transposedRows), true);
  const transposed = formatSizeChart(transposedHeaders, transposedRows, { source: "dom-table" });
  assert.deepEqual(transposed.headers, ["us", "uk", "eu", "cm"]);
  assert.deepEqual(transposed.rows[0], ["7", "6", "40", "25"]);
  assert.deepEqual(transposed.rows[3], ["10", "9", "44", "28"]);

  // large Amazon-style footwear chart (US 4 through US 22 = 37 rows) must not be truncated at 18
  const fullShoeHeaders = ["US", "UK", "Europe", "Heel to Toe (in)"];
  const fullShoeRows = [];
  for (let us = 4; us <= 22; us += 0.5) {
    fullShoeRows.push([String(us), String(us - 1), String(32 + us * 1.1), (8.5 + (us - 4) * 0.34).toFixed(1)]);
  }
  assert.equal(isSizeChartTableData(fullShoeHeaders, fullShoeRows), true);
  const fullFormatted = formatSizeChart(fullShoeHeaders, fullShoeRows, { source: "size-guide-modal" });
  assert.equal(fullFormatted.rows.length, fullShoeRows.length);
  assert.equal(fullFormatted.rows[fullFormatted.rows.length - 1][0], "22");

  // Amazon inline Twister script variationValues.size_name extraction
  const twisterScript = `P.register('twister-js-init-dpx-data', function() { return {"variationValues":{"size_name":["13.5 Women/12 Men","4.5","6","7","10.5","17","18"]}}; });`;
  const embedded = extractEmbeddedJsonObjects(twisterScript);
  assert.ok(embedded.length >= 1);
  const twisterExtracted = extractSizeChartFromJsonObject(embedded[0]);
  assert.deepEqual(twisterExtracted.availableSizes, ["13.5 women/12 men", "4.5", "6", "7", "10.5", "17", "18"]);

  // shipping / pricing table must be rejected
  assert.equal(
    isSizeChartTableData(
      ["Country", "Delivery", "Price"],
      [
        ["France", "2-4 business days", "€4.95"],
        ["Germany", "3-5 business days", "€5.95"],
      ],
    ),
    false,
  );
});

test("extractSizeChartFromJsonObject extracts __NEXT_DATA__, keyed objects, availableSizes, fitNotes, and survives cycles", () => {
  const nextData = {
    props: {
      pageProps: {
        product: {
          fitAdvice: "Runs half a size small; consider sizing up",
          availableSizes: [
            { label: "US 8", inStock: true },
            { label: "US 9", inStock: false },
            { label: "US 10", inStock: true },
          ],
          sizeChart: [
            { us: "8", uk: "7", eu: "41", cm: "26.0" },
            { us: "9", uk: "8", eu: "42.5", cm: "27.0" },
            { us: "10", uk: "9", eu: "44", cm: "28.0" },
          ],
        },
      },
    },
  };
  nextData.props.self = nextData.props; // circular ref must not hang

  const res = extractSizeChartFromJsonObject(nextData);
  assert.ok(res.chart);
  assert.equal(res.chart.source, "page-json");
  assert.deepEqual(res.chart.headers, ["us", "uk", "eu", "cm"]);
  assert.equal(res.chart.rows.length, 3);
  assert.deepEqual(res.availableSizes, ["us 8", "us 9", "us 10"]);
  assert.equal(res.fitNotes.length, 1);
  assert.match(res.fitNotes[0], /runs half a size small/);

  // Amazon a-state sortedDimValuesForAllDims + dimensionValuesDisplayData
  const amazonState = {
    dimensions: ["color_name", "size_name"],
    sortedDimValuesForAllDims: {
      size_name: [
        { dimensionValueDisplayText: "13.5 Women/12 Men", dimensionValueState: "UNAVAILABLE" },
        { dimensionValueDisplayText: "4.5", dimensionValueState: "UNAVAILABLE" },
        { dimensionValueDisplayText: "11", dimensionValueState: "SELECTED" },
        { dimensionValueDisplayText: "18", dimensionValueState: "UNAVAILABLE" },
      ],
    },
    dimensionValuesDisplayData: {
      B07AAA: ["White/White", "12.5"],
      B07BBB: ["Black/Black", "17"],
    },
  };
  const amazonExtracted = extractSizeChartFromJsonObject(amazonState);
  assert.deepEqual(amazonExtracted.availableSizes, [
    "13.5 women/12 men",
    "4.5",
    "11",
    "18",
    "12.5",
    "17",
  ]);

  // keyed-object format: { S: { chest: "96 cm", length: "68 cm" }, M: ... }
  const keyed = extractSizeChartFromJsonObject({
    sizeGuide: {
      S: { chest: "96 cm", length: "68 cm" },
      M: { chest: "102 cm", length: "70 cm" },
      L: { chest: "108 cm", length: "72 cm" },
    },
  });
  assert.ok(keyed.chart);
  assert.deepEqual(keyed.chart.headers, ["size", "chest", "length"]);
  assert.equal(keyed.chart.rows.length, 3);
});

test("extractEmbeddedJsonObjects parses inline script JSON sizing blocks without eval", () => {
  const script = `
    window.__STORE__ = {"foo":"bar","sizeChart":{"headers":["Size","Chest","Waist"],"rows":[["S","92","76"],["M","98","82"],["L","104","88"]]}};
  `;
  const blocks = extractEmbeddedJsonObjects(script);
  assert.equal(blocks.length, 1);
  const extracted = extractSizeChartFromJsonObject(blocks[0]);
  assert.ok(extracted.chart);
  assert.equal(extracted.chart.rows.length, 3);
});

test("extractFitNotesFromText finds concise EN and FR fit/model notes", () => {
  const notes = extractFitNotesFromText(
    "Crafted in heavyweight fleece. Boxy fit with dropped shoulders. Model is 185cm and wears size L. Taille grand, prendre une taille en dessous.",
  );
  assert.ok(notes.length >= 2);
  assert.ok(notes.some((n) => n.includes("boxy fit")));
  assert.ok(notes.some((n) => n.includes("model is 185cm") || n.includes("taille grand")));
});

test("buildBrandStandardChart returns explicit brand-reference conversion tables", () => {
  const nikeShoes = buildBrandStandardChart("footwear", "nike");
  assert.equal(nikeShoes.source, "brand-reference");
  assert.equal(nikeShoes.label, "standard nike footwear chart");
  assert.deepEqual(nikeShoes.headers, ["us", "uk", "eu", "cm"]);
  assert.ok(nikeShoes.rows.some((r) => r.includes("eu 44") && r.includes("us 10")));

  const adidasShoes = buildBrandStandardChart("footwear", "adidas");
  assert.equal(adidasShoes.label, "standard adidas footwear chart");
  assert.ok(adidasShoes.rows.some((r) => r.includes("eu 44 2/3")));

  const bottoms = buildBrandStandardChart("bottoms", "carhartt");
  assert.equal(bottoms.label, "standard carhartt bottoms chart");
  assert.ok(bottoms.headers.includes("waist"));
});

test("recommendSizeLocally computes footwear and apparel sizes from profile and chart without LLM", () => {
  const shoeChart = formatSizeChart(
    ["US Regular", "UK", "EU", "Heel to Toe (in)"],
    [
      ["10", "9", "44", "10.6"],
      ["11", "10", "45", "11.0"],
      ["12", "11", "46", "11.4"],
    ],
    { source: "size-guide-link" },
  );
  const dunkRec = recommendSizeLocally(
    {
      title: "Nike Dunk Low Retro Sneaker",
      category: "footwear",
      sizeChart: shoeChart,
      availableSizes: ["13.5 women/12 men", "10", "10.5", "11", "12"],
    },
    { heightCm: 200, shoeSizeEu: 45 },
    { sizeSystem: "us" },
  );
  assert.equal(dunkRec?.recommendedSize, "11");

  // AF1 runs 0.5 big -> fit engine shifts US 11 down to 10.5 with micro-reason
  const af1Rec = recommendSizeLocally(
    {
      title: "Nike Air Force 1 '07 Sneaker",
      category: "footwear",
      sizeChart: shoeChart,
      availableSizes: ["13.5 women/12 men", "10", "10.5", "11", "12"],
    },
    { heightCm: 200, shoeSizeEu: 45 },
    { sizeSystem: "us" },
  );
  assert.equal(af1Rec?.recommendedSize, "10.5");
  assert.equal(af1Rec?.fitReason, "runs 0.5 big");

  const topRec = recommendSizeLocally(
    {
      title: "Chrome Hearts Long Sleeve",
      category: "tops",
      availableSizes: ["s", "m", "l", "xl", "xxl"],
    },
    { heightCm: 200, weightKg: 88 },
    { sizeSystem: "eu" },
  );
  assert.ok(topRec?.recommendedSize === "xl" || topRec?.recommendedSize === "xxl");

  assert.equal(recommendSizeLocally({ title: "Nike Air Force 1", category: "footwear" }, {}), null);
});

test("recommendSizeLocally matches footwear directly from footLengthCm against cm and inch size charts", () => {
  assert.equal(footLengthCmToEu(28.0), 44);
  assert.equal(footLengthCmToEu(27.5), 43);

  // Direct cm chart matching (Nike standard chart)
  const nikeFromCm = recommendSizeLocally(
    {
      title: "Nike Air Max Goadome Low Black",
      category: "footwear",
      availableSizes: ["8", "8.5", "9", "9.5", "10", "10.5", "11"],
    },
    { footLengthCm: 28.0 },
    { sizeSystem: "us" },
  );
  assert.equal(nikeFromCm?.recommendedSize, "10");

  // Direct inch ("Heel to Toe (in)") chart matching: 28.0 cm = 11.02 in -> US 11 row
  const inchChart = formatSizeChart(
    ["US", "UK", "EU", "Heel to Toe (in)"],
    [
      ["10", "9", "44", "10.6"],
      ["11", "10", "45", "11.0"],
      ["12", "11", "46", "11.4"],
    ],
    { source: "dom-table" },
  );
  const fromInches = recommendSizeLocally(
    {
      title: "Nike Dunk Low Retro",
      category: "footwear",
      sizeChart: inchChart,
      availableSizes: ["10", "10.5", "11", "12"],
    },
    { footLengthCm: 28.0 },
    { sizeSystem: "us" },
  );
  assert.equal(fromInches?.recommendedSize, "11");
});
