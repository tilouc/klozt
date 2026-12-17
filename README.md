# klozt

try clothes on, check your size, and search across fashion stores from chrome's side panel.

## what it does

- **scan**: reads the piece you are looking at (or lets you click or crop any photo on screen), pulls available sizes and size charts, suggests your fit, and lets you save it to your klozt.
- **klozt**: keeps your photo pinned at the top (`2d` and `3d` view) while your wardrobe scrolls below by category (`tops`, `bottoms`, `shoes`, `accessories`). tap any piece to try it on, or layer up to 3 pieces together.
- **search**: searches `stockx`, `goat`, `grailed`, `farfetch`, `depop`, `vinted`, `ssense`, `nike`, `zara`, or any store you add, with size and budget filters, per-page controls, and price watches.
- **settings**: your measurements and photo at the top, plus language (`english`, `français`, `español`, `deutsch`, `italiano`, `português`, `日本語`, `한국어`, `中文`), currency (`€` / `$` / `£`), size system (`eu` / `us` / `uk`), auto-scan, shortcuts, and cache clear.

## shortcuts

edit them in **settings → shortcuts** or `chrome://extensions/shortcuts`.

| action | default |
| --- | --- |
| scan page | `alt+shift+k` |
| pick or crop a piece | `alt+shift+g` |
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
