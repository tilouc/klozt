import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const ANTHROPIC_API_URL = "https://api.anthropic.com/v1/messages";
const FAL_VTON_URL = "https://fal.run/fal-ai/idm-vton";
const DEFAULT_ANTHROPIC_MODEL = "claude-sonnet-4-20250514";

const CORS_HEADERS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

interface UserProfilePayload {
  heightCm?: string | number | null;
  weightKg?: string | number | null;
  fitPreference?: string | null;
}

interface ProductInfoPayload {
  title?: string;
  description?: string;
  url?: string;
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

interface ProxyRequestBody {
  action?: "analyze-sizing" | "generate-vton";
  payload?: AnalyzeSizingPayload & GenerateVtonPayload;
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
  const fit = userProfile?.fitPreference || "regular";

  return [
    "user biometric profile:",
    `- height: ${height}`,
    `- weight: ${weight}`,
    `- fit preference: ${fit}`,
  ].join("\n");
}

function buildTextSizingPrompt(
  productInfo?: ProductInfoPayload | null,
  userProfile?: UserProfilePayload | null,
): string {
  return [
    "you are a fashion sizing specialist. recommend the best clothing size for this user and product.",
    "",
    formatProfileBlock(userProfile),
    "",
    "product details:",
    `- title: ${productInfo?.title || "unknown product"}`,
    `- description: ${productInfo?.description || "no description provided"}`,
    `- url: ${productInfo?.url || ""}`,
    "",
    'respond only with valid json in this exact shape: {"recommendedSize":"m","summary":"one concise lowercase sentence explaining why."}',
  ].join("\n");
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
  const jsonMatch = trimmed.match(/\{[\s\S]*\}/);
  if (jsonMatch) {
    try {
      const parsed = JSON.parse(jsonMatch[0]);
      if (parsed?.recommendedSize) {
        return {
          recommendedSize: String(parsed.recommendedSize).trim().toLowerCase(),
          summary: String(parsed.summary || "").trim().toLowerCase(),
          source,
        };
      }
    } catch {
      // fall through to plain text handling
    }
  }
  return {
    recommendedSize: "m",
    summary: (trimmed || "sizing recommendation received.").toLowerCase(),
    source,
  };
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

async function handleAnalyzeSizing(payload: AnalyzeSizingPayload) {
  const anthropicApiKey = Deno.env.get("ANTHROPIC_API_KEY")?.trim();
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
      new Error(result?.error?.message || `anthropic api error (${response.status})`),
      { status: response.status },
    );
  }

  const text = Array.isArray(result?.content)
    ? result.content.find((block: { type?: string; text?: string }) => block.type === "text")?.text || ""
    : "";

  return parseSizingOutput(text, isVision ? "anthropic-vision" : "anthropic");
}

async function handleGenerateVton(payload: GenerateVtonPayload) {
  const falKey = Deno.env.get("FAL_KEY")?.trim();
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

    return jsonResponse(
      { error: "unsupported action. expected 'analyze-sizing' or 'generate-vton'." },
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
