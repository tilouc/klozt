import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const ANTHROPIC_API_URL = "https://api.anthropic.com/v1/messages";
const FAL_VTON_URL = "https://fal.run/fal-ai/idm-vton";
const FAL_QUEUE_BASE = "https://queue.fal.run";
const DEFAULT_FAL_3D_MODEL = "fal-ai/trellis";
const DEFAULT_ANTHROPIC_MODEL = "claude-sonnet-4-6";

const CORS_HEADERS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

interface UserProfilePayload {
  heightCm?: string | number | null;
  weightKg?: string | number | null;
  shoeSizeEu?: string | number | null;
}

interface ProductInfoPayload {
  title?: string;
  description?: string;
  url?: string;
  source?: string;
  category?: string;
  availableSizes?: string[];
  fitNotes?: string[];
  sizeChart?: {
    source?: string;
    label?: string;
    markdown?: string;
  } | null;
}

interface AnalyzeSizingPayload {
  mode?: "text" | "vision";
  productInfo?: ProductInfoPayload | null;
  userProfile?: UserProfilePayload | null;
  sizeGuideImage?: string | null;
}

interface GenerateVtonPayload {
  garmentImageUrl?: string;
  humanImageUrl?: string;
  description?: string;
}

interface StylistChatPayload {
  message?: string;
  history?: { role?: "user" | "assistant"; text?: string }[];
  userProfile?: UserProfilePayload | null;
  currentLayers?: { label?: string; source?: string }[];
  scrapedData?: ProductInfoPayload | null;
  vaultItems?: { title?: string; size?: string; isSuggestion?: boolean }[];
}

interface Start3dPayload {
  imageUrl?: string;
}

interface Poll3dPayload {
  statusUrl?: string;
  responseUrl?: string;
}

interface ProxyRequestBody {
  action?: "analyze-sizing" | "generate-vton" | "stylist-chat" | "start-3d" | "poll-3d" | "generate-3d";
  payload?: AnalyzeSizingPayload & GenerateVtonPayload & StylistChatPayload & Start3dPayload & Poll3dPayload;
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      ...CORS_HEADERS,
      "Content-Type": "application/json",
    },
  });
}

function formatProfileBlock(userProfile?: UserProfilePayload | null): string {
  const height = userProfile?.heightCm ? `${userProfile.heightCm} cm` : "not provided";
  const weight = userProfile?.weightKg ? `${userProfile.weightKg} kg` : "not provided";
  const shoe = userProfile?.shoeSizeEu ? `eu ${userProfile.shoeSizeEu}` : "not provided";

  return [
    "user biometric profile:",
    `- height: ${height}`,
    `- weight: ${weight}`,
    `- usual shoe size: ${shoe}`,
  ].join("\n");
}

function buildTextSizingPrompt(
  productInfo?: ProductInfoPayload | null,
  userProfile?: UserProfilePayload | null,
): string {
  const lines = [
    "you are a fashion and footwear sizing specialist. recommend the best exact size for this user and product.",
    "when available sizes or a size chart are provided below, pick an exact size that exists in that chart or list.",
    "",
    formatProfileBlock(userProfile),
    "",
    "product details:",
    `- title: ${productInfo?.title || "unknown product"}`,
    ...(productInfo?.category ? [`- category: ${productInfo.category}`] : []),
    `- description: ${productInfo?.description || "no description provided"}`,
    `- url: ${productInfo?.url || ""}`,
  ];

  if (Array.isArray(productInfo?.availableSizes) && productInfo.availableSizes.length) {
    lines.push(`- sizes listed on page: ${productInfo.availableSizes.slice(0, 120).join(", ")}`);
  }
  if (Array.isArray(productInfo?.fitNotes) && productInfo.fitNotes.length) {
    lines.push(`- fit & model notes from page: ${productInfo.fitNotes.join(" | ")}`);
  }
  if (productInfo?.sizeChart?.markdown) {
    lines.push(
      "",
      `extracted size chart (${productInfo.sizeChart.label || productInfo.sizeChart.source || "page"}):`,
      productInfo.sizeChart.markdown.slice(0, 6000),
    );
  }

  lines.push(
    "",
    'respond only with valid json in this exact shape: {"recommendedSize":"l","summary":"one concise lowercase sentence referencing the size chart/fit notes and user profile."}',
  );
  return lines.join("\n");
}

function buildVisionSizingPrompt(
  userProfile?: UserProfilePayload | null,
  productInfo?: ProductInfoPayload | null,
): string {
  const lines = [
    "you are a streetwear and fashion sizing specialist.",
    "analyze the attached cropped screenshot of a clothing size guide / measurement chart.",
    "read the exact size labels and garment or body measurements shown in the chart.",
    "cross-reference those measurements with the user's saved biometric profile below and choose the best recommended size.",
    "",
    formatProfileBlock(userProfile),
  ];

  if (productInfo?.title) {
    lines.push("", `product title: ${productInfo.title}`);
  }

  lines.push(
    "",
    'respond only with valid json in this exact shape: {"recommendedSize":"l","summary":"one or two concise lowercase sentences referencing the chart measurements and user profile."}',
  );

  return lines.join("\n");
}

function parseDataUrl(dataUrl: string): { mediaType: string; data: string } {
  const match = dataUrl.match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/s);
  if (!match) {
    throw new Error("invalid cropped size guide image data.");
  }
  return { mediaType: match[1], data: match[2] };
}

function parseSizingOutput(text: string, source: "anthropic" | "anthropic-vision") {
  const trimmed = (text || "").trim();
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
        return {
          recommendedSize: rawSize.toLowerCase(),
          summary: String(parsed.summary || "").trim().toLowerCase(),
          source,
        };
      }
    } catch {
      // fall through to explicit error rather than silently guessing "m"
    }
  }
  throw Object.assign(
    new Error(
      source === "anthropic-vision"
        ? "no readable size chart measurements found in that image — scan the page or crop the full chart table."
        : "model did not return a valid sizing recommendation.",
    ),
    { status: 422 },
  );
}

function parseStylistOutput(rawText: string): { reply: string; nextActions: string[] } {
  const re = /\s*<NEXT_ACTIONS>\s*([\s\S]*?)\s*<\/NEXT_ACTIONS>\s*/gi;
  let actionsRaw: string | null = null;
  let match: RegExpExecArray | null;
  while ((match = re.exec(rawText)) !== null) {
    actionsRaw = match[1] || null;
  }
  const reply = rawText.replace(re, "\n").trim().toLowerCase();
  let nextActions: string[] = [];
  if (actionsRaw) {
    try {
      const parsed = JSON.parse(actionsRaw.replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "").trim());
      if (Array.isArray(parsed)) {
        nextActions = parsed
          .filter((item): item is string => typeof item === "string" && item.trim().length > 0)
          .map((item) => item.replace(/\s+/g, " ").trim().toLowerCase().slice(0, 42))
          .slice(0, 3);
      }
    } catch {
      nextActions = [];
    }
  }
  return { reply, nextActions };
}

async function verifyRequestUser(request: Request): Promise<void> {
  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const supabaseAnonKey = Deno.env.get("SUPABASE_ANON_KEY");
  if (!supabaseUrl || !supabaseAnonKey) return;

  const authHeader = request.headers.get("Authorization");
  if (!authHeader) {
    throw Object.assign(new Error("missing authorization header."), { status: 401 });
  }

  const supabase = createClient(supabaseUrl, supabaseAnonKey, {
    global: { headers: { Authorization: authHeader } },
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const { data, error } = await supabase.auth.getUser();
  if (error || !data?.user) {
    throw Object.assign(new Error("unauthorized session."), { status: 401 });
  }
}

function readSecret(name: string): string {
  const raw = Deno.env.get(name)?.trim() || "";
  return raw.replace(/^["']+|["']+$/g, "").replace(/^(?:Bearer|Key)\s+/i, "").trim();
}

function formatAnthropicError(status: number, rawMessage?: string): string {
  const msg = (rawMessage || `anthropic api error (${status})`).trim();
  if (status === 401 || /invalid x-api-key/i.test(msg)) {
    return "anthropic rejected ANTHROPIC_API_KEY (invalid x-api-key) — set a valid sk-ant-... key in supabase edge function secrets.";
  }
  return msg;
}

async function handleAnalyzeSizing(payload: AnalyzeSizingPayload) {
  const anthropicApiKey = readSecret("ANTHROPIC_API_KEY");
  if (!anthropicApiKey) {
    throw Object.assign(
      new Error("ANTHROPIC_API_KEY is not configured in supabase edge function secrets."),
      { status: 500 },
    );
  }

  const model = Deno.env.get("ANTHROPIC_MODEL")?.trim() || DEFAULT_ANTHROPIC_MODEL;
  const isVision = payload.mode === "vision" || Boolean(payload.sizeGuideImage);

  let content: unknown;
  if (isVision) {
    if (!payload.sizeGuideImage) {
      throw Object.assign(new Error("sizeGuideImage is required for vision sizing analysis."), {
        status: 400,
      });
    }
    const { mediaType, data } = parseDataUrl(payload.sizeGuideImage);
    content = [
      {
        type: "image",
        source: {
          type: "base64",
          media_type: mediaType,
          data,
        },
      },
      {
        type: "text",
        text: buildVisionSizingPrompt(payload.userProfile, payload.productInfo),
      },
    ];
  } else {
    content = buildTextSizingPrompt(payload.productInfo, payload.userProfile);
  }

  const response = await fetch(ANTHROPIC_API_URL, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-api-key": anthropicApiKey,
      "anthropic-version": "2023-06-01",
    },
    body: JSON.stringify({
      model,
      max_tokens: isVision ? 320 : 220,
      messages: [{ role: "user", content }],
    }),
  });

  const result = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw Object.assign(
      new Error(formatAnthropicError(response.status, result?.error?.message)),
      { status: response.status },
    );
  }

  const text = Array.isArray(result?.content)
    ? result.content.find((block: { type?: string; text?: string }) => block.type === "text")?.text || ""
    : "";

  return parseSizingOutput(text, isVision ? "anthropic-vision" : "anthropic");
}

async function handleStylistChat(payload: StylistChatPayload) {
  const anthropicApiKey = readSecret("ANTHROPIC_API_KEY");
  if (!anthropicApiKey) {
    throw Object.assign(
      new Error("ANTHROPIC_API_KEY is not configured in supabase edge function secrets."),
      { status: 500 },
    );
  }

  const message = payload.message?.trim();
  if (!message) {
    throw Object.assign(new Error("message is required for stylist chat."), { status: 400 });
  }

  const model = Deno.env.get("ANTHROPIC_MODEL")?.trim() || DEFAULT_ANTHROPIC_MODEL;

  const layersBlock = (payload.currentLayers || []).length
    ? (payload.currentLayers || []).map((l, i) => `${i + 1}. ${l.label || "garment"}`).join("\n")
    : "base avatar only (no layers yet)";

  const vaultBlock = (payload.vaultItems || []).length
    ? (payload.vaultItems || [])
        .map((v) => `- ${v.title || "piece"} (size: ${v.size || "n/a"}${v.isSuggestion ? ", stylist pick" : ""})`)
        .join("\n")
    : "empty vault";

  const system = [
    "you are klozt's concise editorial fashion stylist inside a narrow browser side panel.",
    "answer directly in 2-4 crisp lowercase sentences about proportions, layering, color harmony, fit, and vault pairings.",
    "never fabricate items the user doesn't own when referencing their vault.",
    'at the very end of your reply, append 2 or 3 tap-friendly follow-up prompts (each under 36 chars, lowercase) wrapped in: <NEXT_ACTIONS>["...","..."]</NEXT_ACTIONS>',
    "",
    formatProfileBlock(payload.userProfile),
    "",
    "current dressing room layers:",
    layersBlock,
    "",
    payload.scrapedData?.title ? `currently viewed item: ${payload.scrapedData.title}` : "",
    "",
    "user vault archive:",
    vaultBlock,
  ]
    .filter(Boolean)
    .join("\n");

  const messages = [
    ...(payload.history || [])
      .filter((turn) => (turn.role === "user" || turn.role === "assistant") && turn.text?.trim())
      .slice(-6)
      .map((turn) => ({ role: turn.role as "user" | "assistant", content: turn.text!.trim() })),
    { role: "user" as const, content: message },
  ];

  const response = await fetch(ANTHROPIC_API_URL, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-api-key": anthropicApiKey,
      "anthropic-version": "2023-06-01",
    },
    body: JSON.stringify({
      model,
      max_tokens: 340,
      system,
      messages,
    }),
  });

  const result = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw Object.assign(
      new Error(formatAnthropicError(response.status, result?.error?.message)),
      { status: response.status },
    );
  }

  const text = Array.isArray(result?.content)
    ? result.content.find((block: { type?: string; text?: string }) => block.type === "text")?.text || ""
    : "";

  return parseStylistOutput(text);
}

async function handleGenerateVton(payload: GenerateVtonPayload) {
  const falKey = readSecret("FAL_KEY");
  if (!falKey) {
    throw Object.assign(
      new Error("FAL_KEY is not configured in supabase edge function secrets."),
      { status: 500 },
    );
  }

  const garmentImageUrl = payload.garmentImageUrl?.trim();
  const humanImageUrl = payload.humanImageUrl?.trim();
  if (!garmentImageUrl || !humanImageUrl) {
    throw Object.assign(
      new Error("garmentImageUrl and humanImageUrl are required for virtual try-on."),
      { status: 400 },
    );
  }

  const response = await fetch(FAL_VTON_URL, {
    method: "POST",
    headers: {
      Authorization: `Key ${falKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      human_image_url: humanImageUrl,
      garment_image_url: garmentImageUrl,
      description: payload.description?.trim() || "clothing garment",
    }),
  });

  const result = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw Object.assign(
      new Error(result?.detail || result?.error || `fal.ai api error (${response.status})`),
      { status: response.status },
    );
  }

  const imageUrl = result?.image?.url || result?.data?.image?.url;
  if (!imageUrl) {
    throw Object.assign(new Error("fal.ai did not return a generated try-on image url."), {
      status: 502,
    });
  }

  return { imageUrl };
}

function assertSafeFalQueueUrl(rawUrl: string | undefined, label: string): string {
  const trimmed = (rawUrl || "").trim();
  if (!trimmed) {
    throw Object.assign(new Error(`${label} is required.`), { status: 400 });
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw Object.assign(new Error(`invalid ${label}.`), { status: 400 });
  }
  if (parsed.protocol !== "https:" || parsed.hostname !== "queue.fal.run") {
    throw Object.assign(new Error(`${label} must point to https://queue.fal.run.`), { status: 400 });
  }
  return parsed.toString();
}

function extractGlbUrl(result: Record<string, unknown>): string | null {
  const candidates = [
    (result?.model_mesh as { url?: string } | undefined)?.url,
    (result?.model_glb as { url?: string } | undefined)?.url,
    (result?.model_file as { url?: string } | undefined)?.url,
    ((result?.data as Record<string, unknown> | undefined)?.model_mesh as { url?: string } | undefined)?.url,
    ((result?.data as Record<string, unknown> | undefined)?.model_glb as { url?: string } | undefined)?.url,
    ((result?.data as Record<string, unknown> | undefined)?.model_file as { url?: string } | undefined)?.url,
  ];
  return candidates.find((u) => typeof u === "string" && u.startsWith("https://")) || null;
}

async function handleStart3d(payload: Start3dPayload) {
  const falKey = readSecret("FAL_KEY");
  if (!falKey) {
    throw Object.assign(
      new Error("FAL_KEY is not configured in supabase edge function secrets."),
      { status: 500 },
    );
  }
  const imageUrl = payload.imageUrl?.trim();
  if (!imageUrl) {
    throw Object.assign(new Error("imageUrl is required to generate a 3d model."), { status: 400 });
  }

  const model = (Deno.env.get("FAL_3D_MODEL")?.trim() || DEFAULT_FAL_3D_MODEL).replace(/^\/+/, "");
  const response = await fetch(`${FAL_QUEUE_BASE}/${model}`, {
    method: "POST",
    headers: {
      Authorization: `Key ${falKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      image_url: imageUrl,
      texture_size: 1024,
      mesh_simplify: 0.95,
    }),
  });

  const result = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw Object.assign(
      new Error(result?.detail || result?.error || `fal.ai 3d queue error (${response.status})`),
      { status: response.status },
    );
  }

  return {
    requestId: result.request_id,
    statusUrl: result.status_url,
    responseUrl: result.response_url,
    model,
  };
}

async function handlePoll3d(payload: Poll3dPayload) {
  const falKey = readSecret("FAL_KEY");
  if (!falKey) {
    throw Object.assign(
      new Error("FAL_KEY is not configured in supabase edge function secrets."),
      { status: 500 },
    );
  }

  const statusUrl = assertSafeFalQueueUrl(payload.statusUrl, "statusUrl");
  const responseUrl = assertSafeFalQueueUrl(payload.responseUrl, "responseUrl");

  const statusRes = await fetch(statusUrl, {
    headers: { Authorization: `Key ${falKey}` },
  });
  const statusJson = await statusRes.json().catch(() => ({}));
  if (!statusRes.ok) {
    throw Object.assign(
      new Error(statusJson?.detail || statusJson?.error || `fal.ai 3d status error (${statusRes.status})`),
      { status: statusRes.status },
    );
  }

  const status = String(statusJson.status || "IN_PROGRESS").toUpperCase();
  if (status === "FAILED") {
    throw Object.assign(new Error(statusJson?.error || "3d model generation failed on fal.ai."), {
      status: 502,
    });
  }
  if (status !== "COMPLETED") {
    return {
      status,
      queuePosition: typeof statusJson.queue_position === "number" ? statusJson.queue_position : null,
      glbUrl: null,
    };
  }

  const finalRes = await fetch(responseUrl, {
    headers: { Authorization: `Key ${falKey}` },
  });
  const finalJson = await finalRes.json().catch(() => ({}));
  if (!finalRes.ok) {
    throw Object.assign(
      new Error(finalJson?.detail || finalJson?.error || `fal.ai 3d result error (${finalRes.status})`),
      { status: finalRes.status },
    );
  }

  const glbUrl = extractGlbUrl(finalJson);
  if (!glbUrl) {
    throw Object.assign(new Error("fal.ai completed without returning a glb mesh url."), {
      status: 502,
    });
  }

  return { status: "COMPLETED", queuePosition: 0, glbUrl };
}

async function handleGenerate3dSync(payload: Start3dPayload) {
  const falKey = readSecret("FAL_KEY");
  if (!falKey) {
    throw Object.assign(
      new Error("FAL_KEY is not configured in supabase edge function secrets."),
      { status: 500 },
    );
  }
  const imageUrl = payload.imageUrl?.trim();
  if (!imageUrl) {
    throw Object.assign(new Error("imageUrl is required to generate a 3d model."), { status: 400 });
  }
  const model = (Deno.env.get("FAL_3D_MODEL")?.trim() || DEFAULT_FAL_3D_MODEL).replace(/^\/+/, "");
  const response = await fetch(`https://fal.run/${model}`, {
    method: "POST",
    headers: {
      Authorization: `Key ${falKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ image_url: imageUrl, texture_size: 1024, mesh_simplify: 0.95 }),
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw Object.assign(
      new Error(result?.detail || result?.error || `fal.ai 3d error (${response.status})`),
      { status: response.status },
    );
  }
  const glbUrl = extractGlbUrl(result);
  if (!glbUrl) {
    throw Object.assign(new Error("fal.ai did not return a glb mesh url."), { status: 502 });
  }
  return { glbUrl, model };
}

Deno.serve(async (request: Request): Promise<Response> => {
  if (request.method === "OPTIONS") {
    return new Response("ok", { headers: CORS_HEADERS });
  }

  if (request.method !== "POST") {
    return jsonResponse({ error: "method not allowed." }, 405);
  }

  try {
    await verifyRequestUser(request);

    const body: ProxyRequestBody = await request.json().catch(() => ({}));
    const { action, payload = {} } = body;

    if (action === "analyze-sizing") {
      const data = await handleAnalyzeSizing(payload);
      return jsonResponse(data, 200);
    }

    if (action === "generate-vton") {
      const data = await handleGenerateVton(payload);
      return jsonResponse(data, 200);
    }

    if (action === "stylist-chat") {
      const data = await handleStylistChat(payload);
      return jsonResponse(data, 200);
    }

    if (action === "start-3d") {
      const data = await handleStart3d(payload);
      return jsonResponse(data, 200);
    }

    if (action === "poll-3d") {
      const data = await handlePoll3d(payload);
      return jsonResponse(data, 200);
    }

    if (action === "generate-3d") {
      const data = await handleGenerate3dSync(payload);
      return jsonResponse(data, 200);
    }

    return jsonResponse(
      { error: "unsupported action. expected 'analyze-sizing', 'generate-vton', 'stylist-chat', 'start-3d', or 'poll-3d'." },
      400,
    );
  } catch (error) {
    const status = typeof (error as { status?: number })?.status === "number"
      ? (error as { status: number }).status
      : 500;
    const message = error instanceof Error ? error.message : "internal proxy error.";
    return jsonResponse({ error: message.toLowerCase() }, status);
  }
});
