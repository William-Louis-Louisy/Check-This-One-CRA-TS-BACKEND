# Check This One — API

Backend Node.js 24 / Express / TypeScript strict / TypeORM / MySQL 5.7.44 (compatibilité production), migrations explicites et recettes isolées. Ce dépôt décrit le **candidat** CTO‑19 : il ne constitue pas une confirmation de son déploiement.

- [Contrat HTTP OpenAPI 3.1](test/contracts/openapi.json) : 41 opérations, schémas, rôles, erreurs et exemples fictifs, utilisable hors ligne par un éditeur OpenAPI.
- [Guide d'intégration API](docs/API.md) : cookie, CSRF, identité des médias, confidentialité, pagination et réponses historiques.
- [Développement et contribution](docs/CONTRIBUTING.md) : vérifications reproductibles, variables, isolation, migrations et CI.

## Démarrage de la recette (sans accès de production)

Depuis le dossier API, avec Node 24 et npm, puis Docker Desktop démarré en mode Linux pour MySQL :

```bash
npm ci --no-fund --no-audit
npm run lint
npm test
# Dans un shell Bash avec Docker Linux disponible :
bash scripts/ci-docker-recipe.sh latin1
bash scripts/ci-docker-recipe.sh utf8mb4
```

Les recettes SQL créent leur propre réseau interne et leur base temporaire, utilisent exclusivement des comptes fictifs, capturent les e-mails et ne prennent pas les identifiants de production. Ne pas remplacer la cible de test par une adresse réelle.

Les deux branches de recette GitHub sont distinctes des branches de production. Les workflows de recette n'effectuent aucune bascule CapRover ni publication Vercel.
