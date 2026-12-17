# klozt — rea competiteur : trymira.style (`mira: virtual try-on`)

analyse statique rea du paquet chrome web store public `njokbehokhenelmjcnfcngonekekjkip` (`v0.2.14`, crx3 `sha256: 524dd4e1d6c1ee3c4be5a74f9c2c17a210b51e7485c7d3fde80c27b49d031792`, evidence `ev_a0094ab03a9992fdab4f93eca7be95d8ce81becb159dec86194130d34d361c46`).

---

## 1. ce que fait vraiment mira (faits observés)

- **stack ia** : tout passe par google gemini via `mira.ko-fit.app/api/extension/gemini` (pas de fal.ai) :
  - avatar multi-angles (`front`, `side`, `profile`, `back`) généré avec `gemini-3-pro-image-preview` / `gemini-3.1-flash-image-preview`, guidé par une photo studio de référence (`avatar-ref-male.jpg` / `avatar-ref-female.jpg`) + revue qa automatique par `gemini-2.5-flash` (`fullBody`, `whiteBackground`, `identityMatch`) + historique et rollback d’avatar.
  - essayage en 3 étapes : `gemini-2.5-flash` résout d’abord la description/catégorie de chaque pièce, puis une seule génération image compose le produit + plusieurs pièces de la garde-robe d’un coup.
  - support natif des photos iphone `.heic` côté client via `libheif` en wasm (`1.46 mo`).
- **architecture extension** :
  - file de jobs try-on persistante dans `background.js` avec `chrome.alarms` (`tryon-watchdog` toutes les 30s) : fermer le side panel ou changer d’onglet ne tue jamais la génération.
  - `PROXY_FETCH_IMAGE` côté service worker pour récupérer les images produit sans erreur cors.
  - pastille flottante en shadow dom fermé injectée sur les fiches produit détectées (`PRODUCT_DETECTED`) pour ouvrir le side panel en 1 clic.
  - garde-robe séparée `owned` / `wishlist` avec catégories, import de reçus gmail (`closet.ko-fit.app`), looks sauvegardés (`outfits`) et liens de partage.
- **limites & angles morts observés** :
  - **génération très lente** : test a/b 50/50 sur `gemini-3-pro-image-preview` (estimé `40s` par try-on et `75s` par avatar dans son propre code, timeout `120s`), sortie forcée en `2k` (`4:5`), pré-appel `gemini-2.5-flash` + revue qa post-rendu + auto-retry silencieux jusqu’à 3 fois (`60–90s` réels).
  - aucune recherche cross-store, aucun comparateur de prix, aucun sourcing/watch autonome, zéro focus resale/streetwear (`stockx`, `goat`, `grailed`, `depop`, `vinted` absents de sa liste de 40 sites).
  - pas de sélecteur manuel de photo (`pick` / crop) : si la détection auto échoue (`PRODUCT_NOT_FOUND`), l’utilisateur est bloqué.
  - mur de login obligatoire + paywall mensuel strict (`PAYWALL`) + aucune recommandation de taille locale hors-ligne.
  - télémétrie lourde sur toute la navigation shopping (`LISTING_BUFFERED` flushé chaque minute via `chrome.alarms`, `referrer`, `utm`, `gclid`/`fbclid`, posthog + sentry).

---

## 2. ce qu’on prend vs ce qu’on laisse

### à prendre (vraie valeur pour `klozt`, en gardant **fal.ai** pour l’image)
1. **avatar studio normalisé + historique/rollback (généré via fal.ai)** : l’utilisateur upload un selfie ou une photo imparfaite → `klozt` normalise/cadre un avatar propre fond neutre (guidé par nos références de cadrage/lumière) réutilisable sur tous les essayages, avec historique des 3 derniers avatars et rollback 1-clic.
2. **jobs try-on en arrière-plan (`background.js` + watchdog `chrome.alarms`)** : exécuter la queue async fal.ai dans le service worker ; changer d’onglet ou fermer le side panel n’interrompt plus jamais un essayage et l’état est repris automatiquement.
3. **fetch image via service worker (`PROXY_FETCH_IMAGE`) + compression client (`<= 1024px`)** : élimine les images bloquées par cors/hotlink (vinted, farfetch, stockx, etc.) et réduit fortement la latence d’envoi vers fal.ai.
4. **support `.heic` (photos iphone)** : conversion propre à l’upload d’avatar (chargée à la demande uniquement, pas dans le bundle principal).
5. **sélection multi-pièces dans la garde-robe `klozt` + sauvegarde de looks (`outfits`) + partage 1-clic** : garder notre grille goat sans texte, permettre d’enchaîner proprement une file de pièces ou un outfit complet sur fal.ai (avec meilleur modèle vton fal.ai type `fal-ai/fashn/tryon/v1.6` à la place de l’ancien `fal-ai/idm-vton`), et copier/partager le rendu en 1 clic.
6. **mini-déclencheur discret en page (optionnel dans `settings`, off ou ultra-sobre)** : ouvre `klozt` en 1 clic sur une fiche produit détectée sans envahir la page.

### à laisser (le mauvais de mira)
1. **pas de gemini pour la génération d’image** : rendu moins fidèle sur les vêtements réels et latence énorme (`2k` + `pro-image` + pré-appel vision + juge qa strict avec auto-retry 3× = 40 à 90s). `klozt` reste **100% fal.ai** pour le try-on 2d, l’avatar et le 3d.
2. **zéro espionnage de navigation** : pas de `LISTING_BUFFERED`, pas de tracking `utm`/`gclid`/`referrer`, pas de posthog/sentry sur chaque page visitée.
3. **zéro mur de login à l’entrée** : garder l’accès immédiat (session anonyme / local-first) pour tester en 10 secondes.
4. **pas de chatbot générique ou d’interface chargée** : on garde nos 4 onglets minimalistes (`scan`, `klozt`, `search`, `settings`), la grille goat sans texte et le wording court.
5. **pas d’import gmail lourd en v1** : trop de friction oauth google + revue google restreinte ; l’ajout 1-clic depuis `scan` / `pick` est 10x plus rapide.
6. **ne pas abandonner notre avantage** : `klozt` garde le `pick` manuel universel, le sizing local déterministe + tailles complètes, et surtout le **plan agentic cross-store** (`agentic-plan.md`) que mira n’a pas du tout.

---

## 3. plan d’implémentation (inspiré du meilleur de mira, moteur fal.ai)

### phase a — try-on fal.ai plus rapide & fiable (impact immédiat)
- **`supabase/functions/klozt-proxy/index.ts`** : upgrader `fal-ai/idm-vton` vers un modèle vton fal.ai plus rapide et fidèle (ex. `fal-ai/fashn/tryon/v1.6` avec détection de catégorie `tops`/`bottoms`/`one-pieces` et queue async `queue.fal.run` comme le 3d).
- **`background.js`** : déplacer l’exécution try-on fal.ai en job persistant (`chrome.storage.local`) avec watchdog `chrome.alarms` + handler `PROXY_FETCH_IMAGE` anti-cors + redimensionnement/compression client `<= 1024px`.

### phase b — avatar studio fal.ai & support `.heic`
- **`src/components/ProfileTab.jsx`** : conversion `.heic` lazy-loaded à l’upload d’avatar, génération/normalisation d’un avatar studio propre fond neutre via fal.ai, et historique simple des 3 derniers avatars avec rollback 1-clic.

### phase c — multi-pièces & partage dans `klozt`
- **`src/components/DressingRoomTab.jsx`** : permettre de sélectionner 1 à 3 pièces dans la grille goat (ex. haut + bas + veste) et exécuter la file fal.ai en arrière-plan sans bloquer l’ui, + bouton discret partager/copier l’image du rendu.
- **`src/content.js` & `src/components/SettingsTab.jsx`** : option activable dans `settings` pour afficher un discret déclencheur `klozt` sur les fiches produit détectées.
