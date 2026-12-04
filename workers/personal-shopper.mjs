#!/usr/bin/env node
/**
 * klozt autonomous personal shopper worker (node / supabase edge function compatible).
 *
 * runs on a schedule (cron or http trigger) to:
 *   1. read a user's supabase profile + existing vault_items
 *   2. reason with claude (via langchain.js) about what complementary piece is missing
 *   3. search external fashion apis/sites via the `search_fashion` tool
 *   4. evaluate ideal sizing for the user's biometrics
 *   5. generate a virtual try-on via the `generate_try_on` (fal.ai idm-vton) tool
 *   6. insert the result into `vault_items` with `is_suggestion: true`
 *
 * usage (node cli):
 *   node workers/personal-shopper.mjs --user-id <uuid>
 *   node workers/personal-shopper.mjs --all
 *
 * usage (supabase edge function / deno):
 *   import { handleRequest } from "./personal-shopper.mjs";
 *   Deno.serve(handleRequest);
 */

import { createAgent, tool } from "langchain";
import { ChatAnthropic } from "@langchain/anthropic";
import { fal } from "@fal-ai/client";
import { createClient } from "@supabase/supabase-js";
import { z } from "zod";

const VTON_MODEL = "fal-ai/idm-vton";
const DEFAULT_ANTHROPIC_MODEL = "claude-sonnet-4-6";

function env(name, fallback = "") {
  if (typeof Deno !== "undefined" && Deno.env?.get) {
    return (Deno.env.get(name) || fallback).trim();
  }
  return (process.env?.[name] || fallback).trim();
}

function createSupabaseAdminClient() {
  const url = env("SUPABASE_URL") || env("VITE_SUPABASE_URL");
  const serviceKey = env("SUPABASE_SERVICE_ROLE_KEY") || env("SUPABASE_ANON_KEY") || env("VITE_SUPABASE_ANON_KEY");
  if (!url || !serviceKey) {
    throw new Error("missing SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY environment variables.");
  }
  return createClient(url, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

async function resolveHumanImageUrl(baseAvatarUrl) {
  if (!baseAvatarUrl.startsWith("data:")) return baseAvatarUrl;
  const response = await fetch(baseAvatarUrl);
  const blob = await response.blob();
  return fal.storage.upload(blob);
}

/**
 * tool 1: searchfashion
 * queries a configurable fashion catalog/search endpoint (or storefront json endpoint)
 * and normalizes results into { title, product_url, image_url, price, sizes_available, description }.
 */
export const searchFashion = tool(
  async ({ query, category, maxResults = 5 }) => {
    const endpoint = env("FASHION_SEARCH_ENDPOINT");
    if (!endpoint) {
      return JSON.stringify({
        error: "FASHION_SEARCH_ENDPOINT is not configured.",
        items: [],
      });
    }

    const url = new URL(endpoint);
    url.searchParams.set("q", query);
    if (category) url.searchParams.set("category", category);
    url.searchParams.set("limit", String(maxResults));

    const headers = { Accept: "application/json" };
    const searchApiKey = env("FASHION_SEARCH_API_KEY");
    if (searchApiKey) {
      headers.Authorization = `Bearer ${searchApiKey}`;
    }

    const response = await fetch(url.toString(), { headers });
    if (!response.ok) {
      return JSON.stringify({
        error: `fashion search request failed (${response.status})`,
        items: [],
      });
    }

    const payload = await response.json().catch(() => ({}));
    const rawItems = Array.isArray(payload)
      ? payload
      : (payload.items || payload.products || payload.results || []);

    const normalized = rawItems
      .slice(0, maxResults)
      .map((item) => ({
        title: String(item.title || item.name || "").trim(),
        product_url: String(item.product_url || item.url || item.link || "").trim(),
        image_url: String(item.image_url || item.image || item.thumbnail || item.images?.[0] || "").trim(),
        price: item.price ?? null,
        sizes_available: Array.isArray(item.sizes_available || item.sizes)
          ? (item.sizes_available || item.sizes)
          : [],
        description: String(item.description || "").slice(0, 300),
      }))
      .filter((item) => item.title && item.image_url && item.product_url);

    return JSON.stringify({ query, count: normalized.length, items: normalized });
  },
  {
    name: "search_fashion",
    description:
      "search external fashion apis or storefront endpoints for garments matching a specific style query (e.g. 'textured knitwear', 'cropped boxy work jacket'). returns product titles, urls, image urls, prices, and available sizes.",
    schema: z.object({
      query: z.string().min(2).describe("style or garment search query, e.g. 'textured knitwear'"),
      category: z.string().optional().describe("optional garment category, e.g. 'jackets', 'tops', 'pants'"),
      maxResults: z.number().int().min(1).max(10).optional().default(5),
    }),
  },
);

/**
 * tool 2: generatetryon
 * wraps fal.ai idm-vton to render the chosen garment onto the user's base avatar.
 */
export const generateTryOn = tool(
  async ({ garmentImageUrl, baseAvatarUrl, garmentDescription }) => {
    const falKey = env("FAL_KEY") || env("VITE_FAL_KEY");
    if (!falKey) {
      throw new Error("missing FAL_KEY environment variable.");
    }

    fal.config({ credentials: falKey });

    const humanImageUrl = await resolveHumanImageUrl(baseAvatarUrl);
    const result = await fal.subscribe(VTON_MODEL, {
      input: {
        human_image_url: humanImageUrl,
        garment_image_url: garmentImageUrl,
        description: garmentDescription || "clothing garment",
      },
    });

    const tryOnImageUrl = result?.data?.image?.url || result?.image?.url;
    if (!tryOnImageUrl) {
      throw new Error("fal.ai did not return a try-on image url.");
    }

    return JSON.stringify({ tryon_image_url: tryOnImageUrl });
  },
  {
    name: "generate_try_on",
    description:
      "generate a virtual try-on image via fal.ai idm-vton combining a garment product image url with the user's base avatar image url.",
    schema: z.object({
      garmentImageUrl: z.string().url().describe("public image url of the selected garment"),
      baseAvatarUrl: z.string().min(1).describe("user's base_avatar_url from supabase profiles"),
      garmentDescription: z.string().min(2).describe("concise description of the garment and silhouette"),
    }),
  },
);

const SuggestionSchema = z.object({
  title: z.string().describe("name of the recommended garment"),
  product_url: z.string().url().describe("direct product page url from search_fashion"),
  garment_image_url: z.string().url().describe("clean isolated garment image url from search_fashion"),
  tryon_image_url: z.string().url().describe("generated try-on image url returned by generate_try_on"),
  size: z.string().describe("recommended size for the user's height and weight, e.g. 'm', 'l', '32'"),
  styling_note: z.string().describe("one concise lowercase sentence explaining why this piece completes the user's vault"),
});

const STYLIST_SYSTEM_PROMPT = [
  "you are klozt's autonomous personal stylist and streetwear buyer.",
  "your workflow for every run:",
  "1. inspect the user's biometric profile (height, weight, base_avatar_url) and their existing vault_items.",
  "2. identify one high-impact missing or complementary garment that pairs naturally with what they already own (for example: 'needs a cropped work jacket for those wide cargos' or 'needs textured knitwear to layer over relaxed denim').",
  "3. call `search_fashion` with a focused style query to find real candidate garments.",
  "4. choose the strongest candidate that is not already in the user's vault, evaluate the best size for their height and weight using the product description and available sizes.",
  "5. call `generate_try_on` using the chosen candidate's `image_url`, the user's exact `base_avatar_url`, and a short garment description.",
  "6. return the final suggestion using the required structured format with lowercase text. never fabricate urls; only use urls returned by your tools.",
].join("\n");

export function createPersonalShopperAgent() {
  const anthropicApiKey = env("ANTHROPIC_API_KEY") || env("VITE_ANTHROPIC_API_KEY");
  if (!anthropicApiKey) {
    throw new Error("missing ANTHROPIC_API_KEY environment variable.");
  }

  const model = new ChatAnthropic({
    model: env("ANTHROPIC_MODEL") || DEFAULT_ANTHROPIC_MODEL,
    apiKey: anthropicApiKey,
    temperature: 0.4,
    maxTokens: 1024,
  });

  return createAgent({
    model,
    tools: [searchFashion, generateTryOn],
    systemPrompt: STYLIST_SYSTEM_PROMPT,
    responseFormat: SuggestionSchema,
  });
}

function extractSuggestion(agentResult) {
  if (agentResult?.structuredResponse) {
    return SuggestionSchema.parse(agentResult.structuredResponse);
  }

  const lastMessage = agentResult?.messages?.[agentResult.messages.length - 1];
  const rawContent = typeof lastMessage?.content === "string"
    ? lastMessage.content
    : Array.isArray(lastMessage?.content)
      ? lastMessage.content.map((part) => part.text || "").join("\n")
      : "";

  const jsonMatch = rawContent.match(/\{[\s\S]*\}/);
  if (!jsonMatch) {
    throw new Error("personal shopper agent did not return a structured suggestion.");
  }
  return SuggestionSchema.parse(JSON.parse(jsonMatch[0]));
}

export async function runPersonalShopperForUser(userId) {
  const supabase = createSupabaseAdminClient();

  const profileQueryExt = await supabase
    .from("profiles")
    .select("id, user_id, height, weight, shoe_size_eu, base_avatar_url")
    .eq("user_id", userId)
    .maybeSingle();

  const { data: profile, error: profileError } = profileQueryExt.error
    ? await supabase
        .from("profiles")
        .select("id, user_id, height, weight, base_avatar_url")
        .eq("user_id", userId)
        .maybeSingle()
    : profileQueryExt;

  const { data: vaultItems, error: vaultError } = await supabase
    .from("vault_items")
    .select("id, user_id, title, product_url, tryon_image_url, size")
    .eq("user_id", userId)
    .order("id", { ascending: false })
    .limit(20);

  if (profileError) throw new Error(`failed to load profile: ${profileError.message}`);
  if (vaultError) throw new Error(`failed to load vault items: ${vaultError.message}`);
  if (!profile?.base_avatar_url) {
    return { skipped: true, reason: "user has no base_avatar_url configured", userId };
  }

  const agent = createPersonalShopperAgent();
  const vaultSummary = (vaultItems || []).length
    ? vaultItems.map((item) => `- ${item.title} (size: ${item.size || "unknown"}, url: ${item.product_url || "n/a"})`).join("\n")
    : "- (empty vault — recommend a versatile foundational piece)";

  const userPrompt = [
    "user biometric profile:",
    `- user_id: ${userId}`,
    `- height_cm: ${profile.height ?? "not provided"}`,
    `- weight_kg: ${profile.weight ?? "not provided"}`,
    ...(profile.shoe_size_eu ? [`- shoe_size_eu: ${profile.shoe_size_eu}`] : []),
    `- base_avatar_url: ${profile.base_avatar_url}`,
    "",
    "existing vault_items:",
    vaultSummary,
    "",
    "find one missing piece, evaluate sizing, generate the virtual try-on, and return the final suggestion.",
  ].join("\n");

  const agentResult = await agent.invoke({
    messages: [{ role: "user", content: userPrompt }],
  });

  const suggestion = extractSuggestion(agentResult);

  const extInsert = await supabase
    .from("vault_items")
    .insert({
      user_id: userId,
      title: suggestion.title.toLowerCase(),
      product_url: suggestion.product_url,
      garment_image_url: suggestion.garment_image_url,
      tryon_image_url: suggestion.tryon_image_url,
      size: suggestion.size.toLowerCase(),
      styling_note: suggestion.styling_note.toLowerCase(),
      is_suggestion: true,
    })
    .select("id, user_id, title, product_url, garment_image_url, tryon_image_url, size, styling_note, is_suggestion")
    .single();

  const { data: inserted, error: insertError } = extInsert.error
    ? await supabase
        .from("vault_items")
        .insert({
          user_id: userId,
          title: suggestion.title.toLowerCase(),
          product_url: suggestion.product_url,
          tryon_image_url: suggestion.tryon_image_url,
          size: suggestion.size.toLowerCase(),
          is_suggestion: true,
        })
        .select("id, user_id, title, product_url, tryon_image_url, size, is_suggestion")
        .single()
    : extInsert;

  if (insertError) {
    throw new Error(`failed to insert suggestion into vault_items: ${insertError.message}`);
  }

  return {
    skipped: false,
    userId,
    suggestion: inserted,
    stylingNote: suggestion.styling_note,
  };
}

export async function runScheduledPersonalShopper({ limit = 25 } = {}) {
  const supabase = createSupabaseAdminClient();
  const { data: profiles, error } = await supabase
    .from("profiles")
    .select("user_id, base_avatar_url")
    .not("base_avatar_url", "is", null)
    .limit(limit);

  if (error) throw new Error(`failed to query profiles: ${error.message}`);

  const results = [];
  for (const row of profiles || []) {
    try {
      const outcome = await runPersonalShopperForUser(row.user_id);
      results.push(outcome);
    } catch (err) {
      results.push({ skipped: true, userId: row.user_id, error: err?.message || "unknown error" });
    }
  }
  return results;
}

/**
 * web-standard request handler for supabase edge functions (deno.serve) or serverless cron webhooks.
 */
export async function handleRequest(request) {
  try {
    const body = request.method === "POST" ? await request.json().catch(() => ({})) : {};
    const result = body.user_id
      ? await runPersonalShopperForUser(body.user_id)
      : await runScheduledPersonalShopper({ limit: Number(body.limit) || 25 });

    return new Response(JSON.stringify({ ok: true, result }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  } catch (error) {
    return new Response(
      JSON.stringify({ ok: false, error: error?.message || "personal shopper failed" }),
      { status: 500, headers: { "Content-Type": "application/json" } },
    );
  }
}

// standalone node cli execution
const isDirectNodeExecution = typeof process !== "undefined"
  && Array.isArray(process.argv)
  && process.argv[1]?.endsWith("personal-shopper.mjs");

if (isDirectNodeExecution) {
  const userIdFlagIndex = process.argv.indexOf("--user-id");
  const userId = userIdFlagIndex !== -1 ? process.argv[userIdFlagIndex + 1] : null;
  const runAll = process.argv.includes("--all");

  if (!userId && !runAll) {
    console.error("usage: node workers/personal-shopper.mjs --user-id <uuid> | --all");
    process.exit(1);
  }

  const task = userId ? runPersonalShopperForUser(userId) : runScheduledPersonalShopper();
  task
    .then((output) => {
      console.log(JSON.stringify(output, null, 2));
    })
    .catch((err) => {
      console.error(err?.message || err);
      process.exit(1);
    });
}
