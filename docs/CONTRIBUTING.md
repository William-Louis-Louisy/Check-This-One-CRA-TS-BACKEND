# Développement, recette et configuration

## Versions et structure
API : Node 24, TypeScript strict, Express 4, TypeORM, MySQL 5.7.44 (production historique) et base staging indépendante. Web : Node 22, Vite, React et TypeScript. Le backend démarre sur JavaScript compilé (`npm start`), pas ts-node-dev en production. `src/routes` définit le transport ; `src/controllers` orchestre les opérations ; `src/services` propose la logique ; `src/validation/requests.ts` les validateurs ; `src/dto` les projections sûres.

## Recette reproductible
Utiliser les commandes du [README](../README.md). Les bases sont jetables et distinctes, aucun secret réel. `npm test` : build, tests unitaires, comparaison métadonnées ORM, contrat OpenAPI. Les recettes Docker ci-docker-recipe.sh testent chaque encodage dans un réseau interne avec e-mails interceptés ; pas de publication. Les fixtures exigent DB_HOST=127.0.0.1, DB_NAME=cto_security_test, DB_USER=cto10_lab et port non défaut. Le script crée les accès fictifs aléatoires. Ne pas appeler `test:integration` sur une base non vide (il le refuse).

Pour le frontend, depuis le dépôt web, Node 22 :
```bash
npm ci --ignore-scripts --no-audit --no-fund
npm run typecheck
npm test
npm ci --prefix qa --ignore-scripts --no-audit --no-fund
node qa/node_modules/playwright/cli.js install chromium
```
Pour construire le web local fictif dans Bash :
```bash
REACT_APP_API_URL=/api \
REACT_APP_TMDB_API_KEY=fixture-only-not-a-real-key \
REACT_APP_TMDB_MOVIE_URL=https://api.themoviedb.org/3/movie \
REACT_APP_TMDB_SHOWS_URL=https://api.themoviedb.org/3/tv \
REACT_APP_TMDB_SEARCH_URL=https://api.themoviedb.org/3/search/movie \
REACT_APP_TMDB_SHOWS_SEARCH_URL=https://api.themoviedb.org/3/search/tv npm run build
CTO_WEB_ROOT="$PWD/dist" node qa/bingebuddy-fixture.cjs
CTO_WEB_ROOT="$PWD/dist" node qa/accessibility-fixture.cjs
```
Ces suites interceptent les requêtes et ne transmettent pas les données à TMDB. Sans configuration API locale, le serveur Vite seul ne constitue pas une recette connectée : utiliser les scénarios QA. Pas de clé TMDB/YouTube de production réutilisée en staging ; pas de clé secrète dans un build web ou natif. Toute clé exposée au navigateur via Vite est publique.

## Variables API
Jamais de valeur réelle dans Git, logs, ZIP ou chat. Utiliser l'environnement de l'application ou un gestionnaire de secrets, et des valeurs fictives pour les exercices.

| Variable | Rôle |
|---|---|
| NODE_ENV | production / staging / test / development ; cookie sécurisé en HTTPS |
| PORT | port serveur (5000 par défaut ; respecter le port CapRover mémorisé) |
| DB_HOST, DB_PORT, DB_NAME, DB_USER, DB_PASSWORD | cible SQL et compte dédié |
| DB_SYNCHRONIZE | jamais true en production/staging ; true exclusivement sur la base de test jetable autorisée |
| JWT_SECRET | secret backend, production/staging au moins 32 octets ; rotation révoque les sessions |
| FRONTEND_URL | origine HTTPS explicite en production/staging |
| CORS_ALLOWED_ORIGINS | origines http(s) exactes séparées par virgules, jamais wildcard |
| EMAIL_USER | expéditeur autorisé ; en fixture adresse example.test |
| MAIL_TRANSPORT | production: resend (ou configuration sendgrid historique) ; staging: staging-smtp |
| RESEND_API_KEY, CONTACT_EMAIL_TO | seulement production si Resend, secret et destination de contact |
| SENDGRID_API_KEY | ancien transport et valeur fictive capturée par la recette |
| SMTP_HOST, SMTP_PORT | staging uniquement : service isolé Mailpit prévu, port 1025 |

Le code impose une configuration spécifique pour staging et une adresse example.test pour capture ; le mode `fixture` est utilisé **par le script de test avec transport explicitement intercepté**, ce n'est pas un mode autonome pour un serveur qui pourrait envoyer. Ne pas lancer un backend local avec des vrais identifiants de messagerie. 
Vérification runtime locale avant bascule : `node build/src/config/runtime.js` affiche les noms de variables invalide/manquantes, jamais leur valeur. Dans un environnement autorisé, injecter les réglages par le canal prévu.

## Migrations et publication
Le runner `npm run db:migrate` est en lecture seule par défaut et vérifie que la base cible contient le schéma historique. Une migration en écriture nécessite `--apply --confirm-database=<nom>`, une sauvegarde/restauration validée, une recette réelle sur copie isolée et un accord explicite. Ne pas initialiser une production vide par synchronisation TypeORM ; les migrations CTO partent d'un schéma historique existant. Ne pas relancer une ancienne image utilisant synchronize:true contre une base migrée.
CI : branches QA isolées, pas de fusion ou déploiement automatique. Le workflow API exécute lint, typecheck, tests, audit et image compilée avec 2 encodages. Le web inclut garde Vercel sur sa branche QA. Valider les deux CI avant une publication manuelle autorisée ; vérifier l'image active, les routes et l'alignement CapRover. Le report candidat et les images de repli appartiennent à chaque version, ne pas les mélanger.

Modifier le contrat en même temps que les routes ou projections. Réexécuter `npm run docs:generate` après compilation puis `npm run docs:check` ; si un test échoue, corriger la documentation ou le comportement vérifié, pas la recette pour masquer un écart.
