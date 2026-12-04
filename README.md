# klozt

ai virtual try-on, sizing, and multi-store fashion search in chrome's side panel.

## what it does

- **scan** — reads any product page (or lets you click/drag any photo on screen), extracts all sizes and size charts, puts your avatar preview first, and saves pieces to your wardrobe.
- **klozt** — keeps your avatar locked at the top (`2d` and `3d` preview) while your image-only wardrobe catalogue scrolls below. tap any piece to try it on, or pick straight from the page.
- **search** — searches across `stockx` and `goat`, plus quick-add stores (`grailed`, `farfetch`, `depop`, `nike`) or any custom domain (e.g. `vinted.com`), with budget filters and voice input.
- **settings** — body measurements and avatar photo at the top, followed by language (`en` / `fr`), currency (`€` / `$` / `£`), size system (`eu` / `us` / `uk`), auto-scan, custom shortcuts, and cache clear.

## shortcuts

customizable in **settings → commands** or `chrome://extensions/shortcuts`.

| action | default |
| --- | --- |
| scan current page | `alt+shift+k` |
| pick photo or crop | `alt+shift+g` |
| cancel pick | `esc` |

## setup

```sh
npm install
cp .env.example .env
npm run build
```

1. add your supabase url and publishable key to `.env`.
2. add your anthropic and fal api keys to supabase edge function secrets, then deploy `klozt-proxy`.
3. open `chrome://extensions`, turn on developer mode, click **load unpacked**, and select `dist/`.

## dev

```sh
npm test        # unit tests
npm run build   # production extension build
npm run check   # tests + build
```

## stack

chrome manifest v3, react 19, vite, tailwind css, three.js, supabase (auth, postgres, edge proxy), anthropic claude, fal.ai.

## license

mit
