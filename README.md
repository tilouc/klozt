# klozt

klozt - ai virtual try-on chrome extension.

scan any clothing product page in chrome's side panel, get tailored sizing advice from claude, layer virtual try-ons with fal.ai, and sync your wardrobe vault across devices with supabase.

## tech stack

- **extension shell:** chrome manifest v3 (side panel api, service worker, content scripts)
- **frontend:** react 19, vite, `@crxjs/vite-plugin`
- **sizing intelligence:** anthropic claude (text + vision for cropped size charts)
- **virtual try-on:** fal.ai (`fal-ai/idm-vton`) with iterative dressing-room layering
- **backend & cloud sync:** supabase (anonymous auth, postgres `profiles` & `vault_items`, deno edge function proxy)
- **background agent:** standalone langchain.js personal shopper worker

## architecture

- `manifest.json` & `background.js` — manifest v3 config, side panel behavior, and tab capture bridge
- `src/content.js` — strategy-pattern product scraper (stockx, zara, vinted, json-ld, generic fallback) + drag-to-crop size guide overlay
- `src/app.jsx` & `src/components/` — tabbed side panel ui (`scanner`, `room`, `vault`, `profile`)
- `src/lib/supabase.js` & `src/lib/cache.js` — cloud sync client and sha-256 local api cache
- `supabase/functions/klozt-proxy/index.ts` — secure deno edge function holding server-side anthropic and fal.ai keys
- `workers/personal-shopper.mjs` — standalone backend langchain.js stylist worker

## quick start

```bash
npm install
cp .env.example .env
npm run build
```

1. add your supabase url and anon key to `.env`.
2. set your server secrets and deploy the secure proxy edge function:

```bash
supabase secrets set anthropic_api_key=... fal_key=...
supabase functions deploy klozt-proxy
```

3. open `chrome://extensions`, enable developer mode, click **load unpacked**, and select the `dist/` folder.

## license

mit
