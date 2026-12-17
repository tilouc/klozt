# architecture & system design de `klozt`

ce document explique **de A à Z** comment fonctionne `klozt` sous le capot : le frontend, l’extension Chrome, le backend, la base de données, l’IA, la sécurité et comment faire grandir le système demain.

il est écrit de manière **simple et concrète** : chaque concept de *system design* est expliqué sans jargon inutile.

---

## 1. la vue d’ensemble (comment tout tient ensemble)

une extension Chrome moderne (Manifest V3) n’est **pas** un site web classique. c’est un petit système distribué composé de **5 boîtes séparées** qui n’ont pas les mêmes droits et qui se parlent en s’envoyant des messages :

```mermaid
flowchart TB
  subgraph Browser["navigateur chrome de l'utilisateur"]
    Page["1. page du magasin (ex. nike.com, vinted.fr)<br/>content.js (content script)"]
    Panel["2. side panel klozt (ui react)<br/>index.html + App.jsx (4 onglets)"]
    Worker["3. service worker (cerveau en arriere-plan)<br/>background.js + src/background/*"]
    LocalStore["stockage local chrome<br/>chrome.storage.local + localStorage"]
  end

  subgraph Cloud["backend cloud (supabase)"]
    Auth["supabase auth<br/>session anonyme (jwt)"]
    DB[("postgres db + rls<br/>profiles & vault_items")]
    Proxy["edge function deno<br/>supabase/functions/klozt-proxy"]
  end

  subgraph AI["fournisseurs ia externes"]
    Fal["fal.ai<br/>fashn v1.6 (try-on) · kontext (avatar) · trellis (3d)"]
    Claude["anthropic claude<br/>sizing texte/vision · styliste"]
  end

  Panel <-->|"messages chrome.tabs"| Page
  Panel <-->|"messages chrome.runtime"| Worker
  Worker <-->|"chrome.tabs / scripting"| Page
  Worker <--> LocalStore
  Panel <--> LocalStore

  Panel -->|"sdk supabase (jwt)"| Auth
  Panel -->|"lecture / ecriture sql (protege par rls)"| DB
  Panel -->|"https + jwt"| Proxy
  Worker -->|"https + jwt (en memoire)"| Proxy

  Proxy -->|"cle FAL_KEY secrete"| Fal
  Proxy -->|"cle ANTHROPIC_API_KEY secrete"| Claude
```

### pourquoi cette séparation existe (la règle numéro 1)
1. **ta page web (`content.js`)** peut lire le HTML d’un magasin (titre, photo, tableau de tailles, prix), mais ne doit **jamais** avoir accès à tes secrets ni ouvrir d’autres onglets.
2. **ton side panel (`App.jsx`)** est l’interface React que l’utilisateur voit. mais attention : dès que l’utilisateur ferme le side panel, **tout ce qui tourne dedans meurt**.
3. **ton service worker (`background.js`)** tourne en coulisses. c’est lui qui pilote les onglets multi-stores, lance les jobs try-on fal.ai et déclenche les réveils automatiques (`chrome.alarms`). il survit à la fermeture du side panel, mais Chrome peut aussi l’endormir après ~30 secondes d’inactivité — d’où le stockage persistant dans `chrome.storage.local`.
4. **ton proxy serveur (`klozt-proxy`)** est le garde-fou entre le navigateur et les API payantes (`fal.ai`, `Claude`). si on mettait `FAL_KEY` dans l’extension Chrome, n’importe qui pourrait décompiler l’extension en 10 secondes et voler ta clé. en passant par `klozt-proxy`, les clés secrètes restent sur le serveur Supabase.
5. **ta base Postgres (`profiles`, `vault_items`)** garde le profil et la garde-robe synchronisés, protégés par **RLS** (on détaille ça en section 5).

---

## 2. carte complète du projet (qui possède quoi)

une bonne architecture obéit à une règle simple : **un fichier = une responsabilité claire**, et la logique métier pure ne dépend ni de React ni de Chrome.

```text
klozt/
├── manifest.json                     # carte d'identite mv3 : permissions, raccourcis, scripts
├── background.js                     # routeur leger (~100 lignes) du service worker
├── index.html                        # coquille html du side panel
├── vite.config.mjs                   # build vite + tailwind + crxjs
│
├── src/
│   ├── main.jsx                      # point d'entree react
│   ├── App.jsx                       # coordinateur du workspace (4 onglets, raccourcis, pipelines)
│   ├── styles.css                    # theme archival monochrome + variables css
│   ├── content.js                    # script injecte dans les boutiques (scan, size chart, crop, page trigger)
│   │
│   ├── background/                   # cerveau modulaire du service worker
│   │   ├── content-bridge.js         # injection propre de content.js + attente crxjs async + commandes
│   │   ├── hunt-runner.js            # moteur cross-store (3 onglets max, attente dom, fail-closed)
│   │   ├── watch-scheduler.js        # agent drops autonome (chrome.alarms, badge, notifications)
│   │   └── tryon-runner.js           # proxy image anti-cors + queue fal.ai persistante + watchdog 30s
│   │
│   ├── components/                   # interface utilisateur (1 composant = 1 vue)
│   │   ├── AuthGate.jsx              # session anonyme automatique au lancement (zero ecran de login)
│   │   ├── ScanTab.jsx               # onglet scan (avatar hero, produit, size chart, compare, watch)
│   │   ├── DressingRoomTab.jsx       # onglet klozt (avatar fixe + grille goat scrollable + multi + 3d + partage)
│   │   ├── HuntTab.jsx               # onglet search (recherche multi-stores, watches, fil drops)
│   │   ├── SettingsTab.jsx           # onglet settings (profil + langue/devise/tailles/raccourcis/statut)
│   │   ├── ProfileTab.jsx            # mensurations, coupe preferee, upload .heic, avatar studio, rollback
│   │   └── Viewer3D.jsx              # visionneuse 3d three.js (chargee en lazy uniquement au clic 3d)
│   │
│   ├── lib/                          # logique metier pure (testable en node sans navigateur)
│   │   ├── hunter.js                 # urls stores, extracteurs, conversion devises, ranking, detection gates
│   │   ├── watches.js                # modele watch, calcul d'echeance, diff anti-spam nouveaux drops/baisses
│   │   ├── fit-engine.js             # base de coupes marques/modeles + graphe garde-robe (doublons/accords)
│   │   ├── size-chart.js             # extraction tableau de tailles 5 couches + recommandation locale 0ms
│   │   ├── tryon-jobs.js             # machine a etats des jobs try-on + detection de timeout watchdog
│   │   ├── avatar-history.js         # historique des 3 derniers avatars + rollback 1 clic
│   │   ├── image-prep.js             # decodeur .heic lazy, compression <=1024px, partage 1 clic
│   │   ├── chrome-bridge.js          # wrapper unique pour chrome.tabs, crop canvas et stores custom
│   │   ├── product-freshness.js      # filtre anti-donnees perimees sur les sites spa (next.js/react)
│   │   ├── spatial.js                # heuristiques visuelles (images produit, triggers guide des tailles)
│   │   ├── settings.js               # preferences utilisateur, raccourcis clavier, traductions en/fr
│   │   ├── cache.js                  # cache sha-256 (chrome.storage.local + localStorage)
│   │   ├── proxy.js                  # client http vers supabase/functions/klozt-proxy
│   │   └── supabase.js               # client supabase + lecture/ecriture profiles & vault_items avec fallback
│   │
│   ├── hooks/                        # hooks react reutilisables
│   │   ├── useSupabaseData.js        # useAnonymousAuth, useProfile, useVault
│   │   └── useVoiceInput.js          # dictee vocale locale (web speech api)
│   │
│   └── services/                     # orchestration des appels ia
│       ├── fal.js                    # try-on simple, multi-pieces, studio avatar, 3d trellis + cache
│       └── anthropic.js              # sizing texte/vision avec circuit-breaker & fallback local 0ms
│
├── supabase/
│   ├── functions/klozt-proxy/index.ts  # api backend securisee (auth jwt, garde-fous ssrf, timeouts, fal + claude)
│   └── migrations/                     # scripts sql idempotents (tables, index, triggers, rls)
│       ├── 20261204_klozt_stylist_upgrade.sql
│       └── 20261206_klozt_agentic_and_fit.sql
│
├── workers/
│   └── personal-shopper.mjs          # worker autonome optionnel (cron serveur langchain + fal.ai)
│
└── tests/                            # 48 tests unitaires node rapides (~250ms)
```

### pourquoi `src/lib/*` ne dépend presque jamais de Chrome ou React ?
imagine une voiture : le moteur (`src/lib/`) et la carrosserie (`src/components/`). si ton moteur est soudé à la carrosserie, tu ne peux pas tester le moteur sans démarrer toute la voiture.
ici, **toute l’intelligence métier** (conversion de devises, détection de captcha, diff des drops, règles de coupe Nike AF1 / Carhartt, machine à états try-on) est écrite en JavaScript pur dans `src/lib/`. résultat : on exécute **48 tests en 0,25 seconde** sans même lancer Chrome.

---

## 3. les 7 workflows clés expliqués étape par étape

### workflow 1 : scanner un vêtement & recommander la bonne taille (`scan`)

```mermaid
sequenceDiagram
  actor U as utilisateur
  participant P as side panel (App.jsx)
  participant C as page magasin (content.js)
  participant L as fit-engine + size-chart
  participant A as klozt-proxy -> claude

  U->>P: clique "scan" (ou alt+shift+k)
  P->>C: sendToActiveTab(GET_PRODUCT_INFO)
  C->>C: attend la stabilisation spa (next.js/react)
  C->>C: lit titre, photo hero, prix json-ld + size chart (5 couches)
  C-->>P: renvoie { title, imageUrl, priceValue, sizeChart, availableSizes }

  par en parallele
    P->>A: analyzeSizing (profil + coupe + chart)
    alt claude ok
      A-->>P: taille + resume
    else erreur 401 / hors-ligne
      P->>L: recommendSizeLocally() + applyFitAdjustment()
      L-->>P: taille ajustee + micro-raison (ex. "10.5 · runs 0.5 big")
    end
  and
    P->>P: lance try-on 2d (workflow 2)
  and
    P->>L: matchWithWardrobe(produit, garde-robe)
    L-->>P: doublons + pieces complementaires
  end
```

**points malins à comprendre :**
- **les 5 couches d’extraction de taille** (`content.js`) : les boutiques codent leurs tableaux de tailles de 5 façons différentes. `klozt` essaie dans l’ordre : (1) tableau HTML visible, (2) JSON caché dans les `<script>` (`__NEXT_DATA__`, JSON-LD, Amazon `a-state`), (3) boutons de taille sur la page, (4) ouverture/lecture silencieuse de la modale « Guide des tailles », (5) tableau de référence de la marque (ex. grille officielle Nike ou Adidas).
- **protection anti-SPA (`product-freshness.js`)** : sur Zara, GOAT ou Farfetch, quand tu cliques d’une paire A vers une paire B, le site ne recharge pas toute la page — les balises `<meta>` dans le `<head>` gardent parfois la paire A ! `product-freshness.js` vérifie que les métadonnées correspondent bien au titre visible à l’écran avant de les accepter.
- **moteur de coupe (`fit-engine.js`)** : combine 3 signaux — tes mensurations + la coupe réelle du modèle (ex. AF1 taille `+0.5` grand → on descend de `-0.5` ; Carhartt WIP est oversize → si tu préfères `regular` on descend d’1 taille, si tu préfères `relaxed` on reste TTS) + les tailles réellement disponibles en stock (on ne recommande jamais `3xl` si le site s’arrête à `xxl`).

---

### workflow 2 : essayer un vêtement ou un outfit 1–3 pièces (100 % `fal.ai`)

```mermaid
sequenceDiagram
  actor U as utilisateur
  participant P as side panel (fal.js)
  participant W as service worker (tryon-runner.js)
  participant S as chrome.storage.local
  participant B as klozt-proxy (supabase)
  participant F as fal.ai (fashn/tryon/v1.6)

  U->>P: clique une tuile (ou "try outfit 2/3")
  P->>W: PROXY_FETCH_IMAGE (contourne cors/hotlink)
  W-->>P: dataUrl propre
  P->>P: redimensionne <= 1024px jpeg + verifie cache sha-256
  P->>W: start_tryon_job(items, avatar, proxyConfig)
  W->>S: sauvegarde job status="queued" + arme watchdog 30s
  W-->>P: { ok: true, job }

  loop pour chaque piece (1 a 3)
    W->>B: POST action="start-vton" (category auto: tops/bottoms/one-pieces)
    B->>F: POST queue.fal.run/fal-ai/fashn/tryon/v1.6
    F-->>B: { statusUrl, responseUrl }
    loop polling toutes les 1.8s
      W->>B: POST action="poll-vton"
      B->>F: GET statusUrl
    end
    F-->>B: image generee
    W->>S: met a jour completedSteps + resultUrl
    W-->>P: broadcast tryon_job_updated
  end
```

**pourquoi c’est solide :**
- **contourne le CORS (`PROXY_FETCH_IMAGE`)** : certaines boutiques (Vinted, Farfetch, StockX) empêchent une page JS classique de télécharger leurs images. le Service Worker Chrome, grâce à `host_permissions`, peut récupérer les octets propres de l’image et les renvoyer en base64.
- **compression `<= 1024px`** : envoyer une photo iPhone de 4000×3000px (8 Mo) ralentit l’upload et fal.ai pour rien. on réduit tout à 1024px JPEG avant l’envoi.
- **survit à la fermeture du side panel** : comme la boucle tourne dans `tryon-runner.js` et écrit son état dans `chrome.storage.local`, tu peux fermer `klozt` pendant la génération. quand tu le rouvres, `App.jsx` lit `get_tryon_jobs` et affiche ton rendu tout prêt.
- **watchdog `chrome.alarms` (30s)** : si Chrome tue le Service Worker en plein milieu, l’alarme se réveille, voit que le job n’a plus donné signe de vie depuis >120s (`sweepStaleTryOnJobs`) et le passe proprement en erreur `timed out — retry` au lieu de laisser un loader infini.

---

### workflow 3 : avatar studio fal.ai, support `.heic` iPhone & rollback

1. **photos iPhone `.heic` sans alourdir l’extension** : Chrome sur Linux/Windows ne sait pas lire nativement les fichiers `.heic` d’iPhone. on utilise `heic-to`, mais chargé par **import dynamique** (`await import("heic-to")`). Vite le place dans un fichier séparé (`dist/assets/heic-to-*.js`, ~3,2 Mo) qui n’est **jamais téléchargé ni exécuté** tant qu’un utilisateur ne choisit pas vraiment un `.heic`.
2. **normalisation studio (`studio`)** : un selfie pris dans une chambre sombre donne de mauvais try-on. en cliquant `studio` dans `settings`, `klozt-proxy` appelle `fal-ai/flux-pro/kontext` qui conserve exactement le visage/corps de l’utilisateur mais le replace de la tête aux pieds sur un fond studio neutre `#F6F5F0`.
3. **historique 3 avatars (`avatar-history.js`)** : les 3 derniers avatars (upload + studio) sont conservés en local. si le rendu studio ne plaît pas, 1 clic sur la miniature précédente restaure l’avatar d’origine.

---

### workflow 4 : recherche cross-store & comparateur de prix (`search` et `scan → compare`)

```mermaid
flowchart LR
  Req["requete utilisateur<br/>ex. 'chrome hearts l sous 450'"] --> Parse["parseSearchQuery()<br/>query · size · maxPrice · stores"]
  Parse --> Pool["hunt-runner.js<br/>pool max 3 onglets (active: false)"]
  Pool --> Tab1["onglet 1 (grailed)<br/>extracteur dedie -> $420"]
  Pool --> Tab2["onglet 2 (vinted)<br/>extracteur dedie -> 385€"]
  Pool --> Tab3["onglet 3 (gate captcha)<br/>detectPageGate -> needs_action"]
  Tab1 --> Rank["filterAndRankHuntResults()<br/>conversion fx -> eur<br/>vinted 385€ < grailed 386.4€"]
  Tab2 --> Rank
  Rank --> Out["tri pertinence + prix<br/>tag 'lowest' + economies (-65€)"]
  Tab3 --> GateUI["puce cliquable 'open to verify ↗'<br/>(jamais contourne)"]
  Pool --> Cleanup["finally: fermeture garantie<br/>de tous les onglets temporaires"]
```

**pourquoi ça marche sans scraper serveur bloqué par Cloudflare :**
- un serveur cloud qui scrape StockX/Vinted se fait bloquer en 5 secondes (IP de datacenter). ici, l’agent tourne **dans la vraie session Chrome de l’utilisateur**, uniquement quand il le demande.
- **attente adaptative** : au lieu d’attendre bêtement 3 secondes sur chaque site, `content.js` pose un `MutationObserver` (`waitForSearchListings`) et renvoie les résultats dès que ≥ 2 cartes produit (ou un écran login/captcha) apparaissent.
- **fail-closed (honnêteté sur les barrières)** : si un site demande un login ou un captcha, `klozt` ne tente **jamais** de le contourner — il renvoie `status: "needs_action"` avec un lien 1-clic pour que l’utilisateur ouvre la page lui-même dans Chrome.
- **nettoyage garanti** : même si l’utilisateur clique `stop` ou si une erreur survient, le bloc `finally` ferme 100 % des onglets temporaires.

---

### workflow 5 : agent autonome de drops (`watch`)

1. l’utilisateur crée une surveillance (`query`, `size`, `maxPrice`, `currency`, `stores`, intervalle `30m` / `2h` / `6h`) depuis `search` ou en 1 clic depuis `scan`.
2. la mission est sauvegardée dans `chrome.storage.local` (`klozt:watches`) et `watch-scheduler.js` programme une alarme récurrente `chrome.alarms` toutes les 15 minutes.
3. à chaque réveil :
   - si l’utilisateur fait déjà une recherche interactive (`isHuntActive()`) ou si un autre watch tourne déjà (`watchRunLock`), le scheduler attend gentiment (zéro collision).
   - pour chaque mission arrivée à échéance (`isWatchDue`), il lance `executeStoreSweep` en mode silencieux.
   - `diffWatchFindings()` compare les annonces trouvées avec `seenUrls` et `seenPrices` :
     - URL jamais vue + sous budget + bonne taille → nouveau drop (`kind: "new"`).
     - URL déjà vue mais prix baissé d’au moins 1 unité → baisse de prix (`kind: "price_drop"`).
     - URL déjà vue au même prix → **ignorée (zéro spam)**.
   - s’il y a de nouveaux drops : le badge sur l’icône Chrome s’allume et une **notification Chrome native** s’affiche (un clic dessus ouvre directement l’annonce dans un onglet).

---

### workflow 6 : visionneuse 3D 360° (`Viewer3D.jsx`)
- `three` pèse ~650 Ko : grâce à `React.lazy(() => import("./Viewer3D.jsx"))`, ce code n’est chargé **que** lorsque l’utilisateur clique sur le bouton `3d`.
- `fal.js` envoie l’image 2D actuelle à `klozt-proxy` (`start-3d` → `queue.fal.run/fal-ai/trellis`), poll toutes les 2,2s (`poll-3d`), récupère un fichier `.glb` et le met en cache SHA-256 pour ne jamais régénérer deux fois la même tenue.

---

### workflow 7 : pick manuel / crop & déclencheur en Shadow DOM fermé
- **crop (`pick`)** : `content.js` dessine un cadre de sélection sur la page. quand l’utilisateur relâche la souris, `content.js` envoie les coordonnées `{ x, y, width, height }` à `background.js`, qui capture l’onglet (`chrome.tabs.captureVisibleTab`) et renvoie l’image au Side Panel où un `<canvas>` découpe exactement le rectangle choisi.
- **déclencheur discret en page (`page button`, désactivé par défaut)** : si l’utilisateur l’active dans `settings`, `content.js` injecte un petit bouton noir `klozt` en bas à droite des fiches produit dans un **Shadow DOM fermé** (`attachShadow({ mode: "closed" })`).
  - *c’est quoi un Shadow DOM fermé ?* c’est une bulle étanche dans le HTML : le CSS du site (ex. Zara qui met toutes les polices en rose ou qui redimensionne tous les `<button>`) ne peut pas casser notre bouton, et le JavaScript du site ne peut pas non plus lire ou modifier l’intérieur de notre bouton.

---

## 4. base de données & sécurité (Supabase + Postgres + RLS)

### schéma des tables ([migrations](file:///home/tilou/dev/klozt/supabase/migrations/))

```mermaid
erDiagram
  AUTH_USERS ||--|| PROFILES : "1-a-1 (on delete cascade)"
  AUTH_USERS ||--o{ VAULT_ITEMS : "1-a-N (on delete cascade)"

  PROFILES {
    bigint id PK
    uuid user_id UK,FK
    numeric height
    numeric weight
    text shoe_size_eu
    text fit_preference "fitted | regular | relaxed"
    text base_avatar_url
    timestamptz created_at
    timestamptz updated_at "trigger auto"
  }

  VAULT_ITEMS {
    bigint id PK
    uuid user_id FK
    text title
    text product_url
    text garment_image_url
    text tryon_image_url
    text size
    text styling_note
    boolean is_suggestion
    timestamptz created_at
  }
```

### comment fonctionne l’authentification sans mur de login
- au premier lancement, `AuthGate.jsx` appelle `supabase.auth.signInAnonymously()`.
- Supabase crée un vrai compte technique invisible avec un `user_id` unique (UUID) et un jeton signé (**JWT**).
- l’utilisateur utilise `klozt` **en 0 seconde** sans formulaire d’inscription, tout en ayant un vrai espace cloud isolé.

### qu’est-ce que le RLS (Row Level Security) ?
imagine un grand immeuble (la table `vault_items`) contenant les garde-robes de 10 000 personnes.
sans RLS, n’importe qui ayant l’URL publique de l’immeuble pourrait lire le placard du voisin.
avec **RLS activé**, Postgres vérifie **sur chaque ligne** la règle suivante avant de lire, insérer, modifier ou supprimer :

```sql
using (auth.uid() = user_id)
with check (auth.uid() = user_id)
```

même si quelqu’un pirate le frontend et envoie une requête trafiquée pour lire les vêtements d’un autre `user_id`, Postgres refuse directement au niveau de la base de données.

### les garde-fous du backend (`klozt-proxy/index.ts`)
1. **vérification JWT systématique (`verifyRequestUser`)** : chaque appel à `klozt-proxy` valide le jeton Supabase avant d’appeler Claude ou fal.ai.
2. **protection SSRF (`assertSafeImageInput` & `assertSafeFalQueueUrl`)** : le serveur refuse les URL non-HTTPS, les adresses réseau privées (`127.0.0.1`, `169.254.169.254`, `10.x.x.x`), les data URLs > 8 Mo, et impose que tout polling fal.ai pointe uniquement vers `https://queue.fal.run`.
3. **timeouts explicites (`fetchWithTimeout`)** : aucun appel externe ne peut bloquer une Edge Function indéfiniment (25s pour Claude / démarrage queue, 55s pour fal.ai sync).
4. **dégradation gracieuse sur schéma DB** : dans `src/lib/supabase.js`, si une nouvelle colonne (ex. `fit_preference`) n’a pas encore été migrée en prod, le code détecte l’erreur de colonne manquante (`42703` / `PGRST204`), retente avec les colonnes de base et garde la valeur en localStorage — zéro écran blanc pour l’utilisateur.

---

## 5. comment on évite les bugs classiques (robustesse & concurrence)

quand on apprend le *system design*, les bugs les plus vicieux viennent presque toujours du **temps** (deux actions qui se chevauchent). voici les 5 mécanismes utilisés dans `klozt` :

1. **les Request IDs anti-réponses tardives (`App.jsx`)**
   - *problème* : tu scannes un pantalon A (lent, 3s), puis tu passes vite sur une veste B (rapide, 0.5s). quand la réponse du pantalon A arrive enfin, elle risque d’écraser la veste B à l’écran !
   - *solution* : chaque scan incrémente un compteur (`const requestId = ++latestScanRequestId`). quand une promesse répond, elle vérifie `if (latestScanRequestId !== requestId) return;` et jette les réponses périmées.
2. **les Mutex / Files sérialisées (`withWatchStorageLock`, `withJobStorageLock`)**
   - *problème* : `chrome.storage.local` n’a pas de transaction SQL. si deux messages font *lire → modifier → écrire* en même temps, le second écrase la modification du premier (*lost update*).
   - *solution* : toutes les écritures passent dans une petite file de promesses (`queue = queue.then(fn, fn)`). elles s’exécutent strictement une par une.
3. **le Circuit-Breaker sur Claude (`src/services/anthropic.js`)**
   - *problème* : si `ANTHROPIC_API_KEY` renvoie HTTP 401 (clé invalide ou expirée), retenter à chaque scan ferait perdre 1–2 secondes à chaque fois.
   - *solution* : dès le premier 401, un drapeau `proxyAuthRejected = true` bascule instantanément la session sur le moteur local déterministe (`recommendSizeLocally`, 0 ms) sans plus spammer le réseau.
4. **attente de disponibilité CRXJS (`waitForContentReady` dans `content-bridge.js`)**
   - *problème* : le loader Vite/CRXJS importe `content.js` de manière asynchrone (`await import(...)`). envoyer un message 5 ms trop tôt échoue avec *"Receiving end does not exist"*.
   - *solution* : `ensureContentInjected` envoie des petits `PING_KLOZT` toutes les 80–100 ms jusqu’à ce que le listener soit vraiment prêt.
5. **source unique de vérité (`Single Source of Truth`)**
   - `App.jsx` charge `useProfile(userId)` une seule fois et le passe à `SettingsTab` → `ProfileTab` (au lieu de faire 2 appels Supabase séparés).
   - `chrome-bridge.js` est le seul propriétaire de `klozt:added-stores` (partagé entre `App.jsx` et `HuntTab.jsx`).

---

## 6. comment faire scaler `klozt` (roadmap system design)

aujourd’hui, l’architecture est optimisée pour être **ultra-rapide à développer, peu coûteuse et résiliente**. voici exactement quoi changer quand le trafic grandit :

| palier | utilisateurs | goulot d’étranglement qui apparaît | solution concrète à ajouter |
| :--- | :--- | :--- | :--- |
| **1 — lancement** | 0 → 1 000 | coût GPU fal.ai si un utilisateur spamme le bouton try-on | ajouter un **rate limit** simple par `user_id` dans `klozt-proxy` (table `usage_logs` ou Upstash Redis : ex. 15 try-on/jour gratuits). |
| **2 — croissance** | 1 000 → 20 000 | 1) URLs d’images fal.ai qui peuvent expirer<br/>2) gros base64 d’avatars stockés dans la colonne texte `profiles.base_avatar_url` | 1) uploader l’avatar et les rendus try-on dans **Supabase Storage** ou **Cloudflare R2** (avec CDN), et ne stocker en DB qu’une courte URL.<br/>2) cache partagé serveur `(hash_avatar + hash_produit)` pour ne jamais payer 2 fois le même calcul. |
| **3 — échelle** | 20 000 → 100 000+ | 1) utilisateurs multi-appareils (changer d’ordi perd la session anonyme)<br/>2) polling répété vers fal.ai depuis beaucoup de clients<br/>3) base statique de coupes marques | 1) permettre de lier la session anonyme à un compte Google/Email (`supabase.auth.linkIdentity()`).<br/>2) utiliser les **webhooks fal.ai** + Supabase Realtime (le serveur fal.ai te prévient quand l’image est prête au lieu de demander toutes les 1,8s).<br/>3) table `brand_fit_stats` alimentée par les clics utilisateurs (*"trop petit / parfait / trop grand"*). |

---

## 7. mini-glossaire system design (mots-clés à retenir)

- **Content Script (`content.js`)** : petit script JS injecté directement dans la page web d’un magasin pour lire son DOM ou afficher un overlay.
- **Service Worker (`background.js`)** : processus d’arrière-plan de l’extension, sans interface visuelle, qui survit à la fermeture du side panel mais que Chrome peut mettre en veille.
- **Shadow DOM fermé** : capsule HTML/CSS isolée qui protège notre UI injectée des styles et scripts de la page hôte.
- **CORS** : règle de sécurité du navigateur qui bloque une page/app qui essaie de télécharger une ressource sur un autre domaine sans autorisation explicite.
- **Edge Function (`klozt-proxy`)** : petite fonction backend hébergée près des utilisateurs qui garde tes clés API secrètes hors du navigateur.
- **JWT (JSON Web Token)** : carte d’identité cryptographique signée par Supabase Auth, envoyée dans le header `Authorization` à chaque requête.
- **RLS (Row Level Security)** : verrou intégré à Postgres qui filtre automatiquement les lignes par propriétaire (`auth.uid() = user_id`).
- **SSRF (Server-Side Request Forgery)** : faille où un attaquant force ton serveur à faire une requête vers une adresse interne (`localhost`, métadonnées cloud). bloquée ici par `assertSafeImageInput` et `assertSafeFalQueueUrl`.
- **Race Condition** : bug où le résultat dépend de l’ordre imprévisible d’arrivée de deux opérations asynchrones.
- **Mutex / Lock** : verrou logiciel qui force deux opérations à passer l’une après l’autre au lieu d’écrire en même temps.
- **Circuit-Breaker** : disjoncteur logiciel qui arrête d’appeler un service en panne et bascule sur un plan B local.
- **Watchdog** : minuterie de sécurité (`chrome.alarms`) qui détecte et nettoie les tâches bloquées après un crash.
- **Lazy Loading (Code Splitting)** : découper le bundle pour ne charger les gros modules (`Viewer3D`, `heic-to`) que le jour où l’utilisateur en a besoin.
- **Idempotence** : propriété d’une opération (comme nos migrations SQL `if not exists`) que l’on peut relancer 10 fois de suite sans tout casser.
- **Fail-Closed** : en cas de doute ou d’obstacle (clé manquante, captcha, login), le système s’arrête proprement et demande une action explicite au lieu de forcer ou contourner.
