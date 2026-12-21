# Guide d'intégration HTTP CTO

Contrat : [OpenAPI 3.1 JSON](../test/contracts/openapi.json). Le document est généré depuis les validateurs Zod compilés et les projections de réponse vérifiées ; il décrit le candidat local, pas automatiquement la version en ligne. Aucun endpoint Swagger ni exposition publique supplémentaire.

## URL, session et CSRF

- Sur le web déployé, appeler les routes **relatives à `/api`** : Vercel transmet vers l'API CapRover. En local, l'API Express sert les routes à la racine du serveur (port par défaut 5000). Le serveur figurant dans le contrat OpenAPI est local uniquement.
- Inscription `POST /register` : crée un compte `user`, sans authentification automatique. Champs `user_name`, `email`, `password`. Identifiant 5 à 16 caractères ; mot de passe au moins 8 caractères, une majuscule, un chiffre et un caractère spécial figurant dans le motif du contrôleur (lettres et chiffres ASCII ainsi que ponctuation acceptée).
- `POST /login` : réponse `{user, csrfToken}` et cookie HTTP-only. En HTTPS production/staging, `__Host-cto_session`, Secure, SameSite=Lax, Path=/, sans Domain, expiration 3 jours. En test/développement HTTP, `cto_session`. Aucun JWT dans la réponse JSON.
- `GET /session` : restauration de session ; rôle et version de session viennent de MySQL, pas d'un rôle prétendu par le client. Le candidat répond avec `Cache-Control: private, no-store`, y compris un refus d'authentification.
- Les appels authentifiés non sûrs (POST, PUT, DELETE, etc.) envoient le cookie et l'en-tête `X-CSRF-Token` issu de login/session. Les requêtes d'écriture sont refusées si l'origine navigateur est non autorisée ou déclarée cross-site. Un client indépendant sans Origin n'est pas dispensé du contrôle d'authentification/CSRF des routes protégées. Ne pas mettre le jeton CSRF en stockage persistant.
- Logout `POST /logout` et réinitialisation de mot de passe invalident les anciennes sessions du compte. Le reset est à usage unique et expire après une heure ; un email inconnu et un connu ont la même réponse d'acceptation (hors erreurs transport ou limites). Ne pas journaliser de token de reset.
- Les comptes administrateurs ont un accès étendu à des routes explicitement protégées. `requireSelf` impose le compte exact, même pour un administrateur ; `requireSelfOrAdmin` et les vérifications propriétaire de liste autorisent également l'administrateur.

Exemple de transport JavaScript (depuis l'UI locale connectée à sa propre API de test) :

```ts
let csrfToken: string | undefined;
const session = await fetch("/api/session", { credentials: "include" });
if (session.ok) csrfToken = (await session.json()).csrfToken;

async function createList(userId: number) {
  if (!csrfToken) throw new Error("Session nécessaire");
  return fetch(`/api/list/create/${userId}`, {
    method: "POST",
    credentials: "include",
    headers: { "Content-Type": "application/json", "X-CSRF-Token": csrfToken },
    body: JSON.stringify({ title: "Exemple", description: "Liste fictive", tags: [] }),
  });
}
```

Ce transport illustre le chemin web avec proxy same-origin. Pour un test Express direct, le préfixe `/api` n'existe pas. Ne jamais coller les cookies de production dans un terminal, un ticket ou une conversation.

## Médias et listes

Les films et séries peuvent partager le même ID numérique TMDB. L'identité stable de CTO est le triplet **source + type + identifiant externe** :

| Type | Source | ID |
|---|---|---|
| movie | tmdb | entier positif ≤ 2 147 483 647 |
| show | tmdb | entier positif ≤ 2 147 483 647 |
| youtube | youtube | chaîne alphanumérique, tiret ou underscore, 1..128 |
| podcast | apple-podcasts | chaîne décimale positive, 1..128 |

Créer ou ajouter à une liste utilise `PUT /{id}/content` (ID interne liste). Dans la charge utile : `provider_id`, `title`, `poster_path`, `type`, `source` (recommandé ; inféré quand absent). Dans la réponse d'un contenu, `provider_id` numérique TMDB ou `provider_id_string` pour les fournisseurs externes ; champ `id` interne CTO distinct. Les routes de suppression et de contenu vu utilisent cet ID interne. Aucune collision film/série si le type est transmis. Utiliser systématiquement `?type=movie&source=tmdb` ou l'équivalent approprié pour recherche/compteur de listes par média. Le mode historique ID numérique sans type/source n'est pas discriminant.

Les bascules « vu » et « like » sont des toggles, **ne pas les relancer automatiquement** après une réponse perdue. Recharger l'état plutôt que de risquer une deuxième bascule. Les ajouts en double sont gérés par l'identité de média. Titre et description sont obligatoires pour les mises à jour de liste, `privacy` public/private. Ajout de liste : publique par défaut.

Les listes privées ne sont visibles que par le propriétaire/administrateur. Une lecture non autorisée de liste répond 404 pour ne pas révéler son existence. Le paramètre historique `userId` de `GET /list/getById/{id}/user/{userId}` n'est pas une authentification ; l'identité effective vient du cookie. Les statistiques publiques et les classements excluent les listes privées sauf accès explicitement autorisé. Les réponses publiques n'incluent ni mot de passe, ni jeton de reset, ni version de session.

## Pagination et formats à conserver

Paramètres `page` (1 par défaut), `limit` (10 par défaut ; 10,20,50,100 si pagination active), `paginate=true|false` (vrai par défaut). Le serveur rejette les valeurs non décimales, tableaux de paramètres dupliqués, booléens inattendus et valeurs hors limites. `paginate=false` est à réserver aux écrans qui ont véritablement besoin de toutes les listes visibles.

| Route | Réponse |
|---|---|
| GET /lists/getByUserId/{id} | `{results,total,page,totalPages}` ou seulement `{results}` sans pagination |
| GET /user/{id}/lists | `{lists,total,totalPage}` (clé singulière historique) |
| POST /lists/getAllListsFiltered | `{lists,totalPages}` |
| GET /lists/getMostLiked | tableau de résultats bruts avec `user_id,user_user_name,user_avatar,total_likes` |
| GET /lists/getTotalLikes | `{total_likes}` — chaîne décimale, nombre ou null |

La recherche de listes est un POST de lecture publique : `title`, `creator_id`, `type` dans les paramètres URL, `{tags:[...]}` facultatif dans le corps. Encoder via URLSearchParams ; les tags sont combinés par ET. Tri décroissant date de création puis ID. QR code de liste peut être null. Les deux formats de pagination historiques sont volontairement conservés.

## Erreurs et limitations

Les opérations déclarées répondent en JSON, succès HTTP 200 (y compris les créations/suppressions), erreurs `{message}`. Cas particuliers : une route inconnue peut produire le 404 HTML par défaut Express ; ne pas supposer que toute réponse réseau est du JSON.
400 validation, 401 authentification, 403 permissions/CSRF/origine, 404 introuvable/invisible, 409 conflit unique ou référence SQL, 413 corps trop grand, 415 encodage, 429 limite, 500 erreur interne générique. Les détails SQL et secrets ne sont pas inclus. Pour 429, lire Retry-After (secondes), ne pas retenter immédiatement.

Les limites du candidat sont des compteurs bornés en mémoire par processus (fenêtres fixes, réinitialisés au redémarrage) ; **pas** de protection DDoS ni attribution fiable par IP. Les en-têtes de transfert fournis par un appelant ne sont pas utilisés comme identité. Les emails sont normalisés/pseudonymisés pour le budget. Tous les nombres ci-dessous sont les limites en vigueur dans le code de CTO14+ :

| Route | Limite partagée | Limite par adresse |
|---|---|---|
| login | 240/min | 12/10 min, remis à zéro après succès |
| register | 60/10 min | 5/h |
| reset-password | 60/10 min ; 30/h et 60/24 h pour le budget mail | 3/h |
| reset-password/confirm | 120/10 min | — |
| contact | 60/10 min ; 15/h et 20/24 h pour le budget mail | 3/h |
| vérification disponibilité email/username | 300/min chacune | — |

JSON protégé par défaut jusqu'à 50 Mo, mais les routes login/register/reset/contact utilisent un plafond précoce de 128 Ko. Utiliser des requêtes JSON ; certains anciens clients utilisent le formulaire URL-encodé.

## Maintenir le contrat

Après toute modification d'une route, du schéma ou d'une projection :
```bash
npm run build
npm run docs:generate
npm run docs:check
npm test
```
Le test détecte les routes et rôles divergents, les schémas incompatibles et les sorties sensibles inattendues. La recette MySQL passe les vraies réponses HTTP à travers les schémas OpenAPI, y compris les refus. Certaines contraintes JavaScript (normalisation, règles métier, identité média, égalité d'ID URL/corps) ne sont pas exprimables intégralement par conversion automatique de Zod : les descriptions et tests sources restent normatifs. Les exemples sont des données fictives, ne pas les envoyer sur la production.
