# klozt — plan agentic-first cross-store engine

transformer `klozt` en **agent shopping mode autonome dans le navigateur**, au-dessus de tous les marketplaces (`stockx`, `goat`, `grailed`, `depop`, `vinted`, `farfetch`, `nike` + domaines custom), sans alourdir l’interface minimaliste à 4 onglets (`scan`, `klozt`, `search`, `settings`).

---

## principes d’architecture

- **100 % browser-native** : l’agent tourne dans la vraie session chrome de l’utilisateur (évite le mur anti-bot des scrapers cloud), uniquement sur ses requêtes et missions explicites.
- **fail-closed sur les barrières** : si un store affiche un login ou un captcha, l’agent ne le contourne jamais — il marque le store `needs_action` avec un lien 1-clic pour l’ouvrir dans chrome.
- **zéro nouvel onglet** : tout vit dans les 4 onglets actuels (`scan`, `klozt`, `search`, `settings`), wording minimaliste en/fr.

---

## phase 1 — moteur cross-store & comparateur de prix

**fichiers** : `src/lib/hunter.js`, `src/content.js`, `background.js`

1. **extracteurs dédiés par store** (`grailed`, `depop`, `vinted`, `farfetch`, `nike`, `stockx`, `goat`, + générique) : `title`, `url`, `imageUrl`, `priceValue`, `currency`, `sizeLabel`, `condition`, `store`.
2. **détection honnête des blocages** (`login` / `captcha` / `empty`) par onglet.
3. **normalisation multi-devises (`eur` / `usd` / `gbp`)** vers la devise choisie dans `settings`, pour comparer `$420` (grailed) vs `€385` (vinted) et tagger le vrai **`lowest`**.
4. **runner adaptatif dans `background.js`** : 3 onglets simultanés max, attente dom intelligente dès que les cartes produit apparaissent (au lieu d’un délai fixe), zéro vol de focus, nettoyage garanti du groupe d’onglets.

---

## phase 2 — agent de sourcing autonome & alertes drops (`watch`)

**fichiers** : `manifest.json`, `src/lib/watches.js` (nouveau), `background.js`, `src/components/HuntTab.jsx`, `src/lib/settings.js`

1. **permissions mv3** : ajout de `"alarms"` et `"notifications"` dans `manifest.json`.
2. **modèle `watch`** (`chrome.storage.local`) : `id`, `query`, `size`, `maxPrice`, `currency`, `stores`, `intervalMinutes` (`30` / `120` / `360`), `active`, `lastRunAt`, `seenUrls`, `drops`, `unreadCount`, `lowestPrice`.
3. **diff intelligent (`diffWatchFindings`)** : remonte uniquement les nouveaux drops sous budget/taille et les baisses de prix (zéro spam).
4. **scheduler `chrome.alarms`** dans `background.js` : vérifie les missions arrivées à échéance avec verrou anti-collision et cooldown, met à jour le badge de l’icône et envoie une notification chrome native (clic → ouvre le drop).
5. **ui dans `search`** : bouton `watch` à côté de `search`, liste compacte des missions actives (`run`, pause, supprimer, pastille nouveaux drops) et fil `drops` avec `try on` / `save` / `open`.

---

## phase 3 — moteur de fit par marque + comparateur dans `scan` + matching `klozt`

**fichiers** : `src/lib/fit-engine.js` (nouveau), `src/lib/size-chart.js`, `src/components/ProfileTab.jsx`, `src/components/SettingsTab.jsx`, `src/App.jsx`

1. **préférence de coupe dans `settings`** (bloc profil) : `fitted` / `regular` / `relaxed`.
2. **base de coupes par marque & modèle (`fit-engine.js`)** :
   - chaussures : ex. af1 (`-0.5`), yeezy 350/700 (`+0.5`), salomon xt-6 (`+0.5`), dunk / jordan 1 (`0`), nb 990 (`0`).
   - vêtements : carhartt wip / stüssy / balenciaga (`oversized`), zara / stone island / chrome hearts (`slim` / `tts`), etc.
   - fusionne profil + préférence de coupe + offset marque + `sizeChart` extraite → taille recommandée ajustée + micro-raison (ex. `10.5 · runs 0.5 big`), et pré-remplit automatiquement la taille dans `search` / `watch`.
3. **actions agentiques sur `scan`** :
   - `compare` : check prix cross-store sur l’article scanné avec ta taille ajustée (`grailed · 380€ (−70€)`).
   - `watch` : crée en 1 clic une surveillance de drop/prix sur l’article scanné.
4. **wardrobe graph local (`matchWithWardrobe`)** : détecte les doublons déjà présents dans `klozt` et les pièces complémentaires.

---

## phase 4 — tests & fiabilisation

- tests unitaires : `tests/watches.test.mjs`, `tests/fit-engine.test.mjs`, extension de `tests/hunter.test.mjs`.
- tests e2e chrome sur `dist/` avec fixtures multi-stores (dont un store en gate login/captcha) + responsive `310px` / `360px` en/fr.
- indicateur discret d’état du proxy/clés api dans `settings`.
