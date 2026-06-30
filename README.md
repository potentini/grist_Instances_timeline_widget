# Widget Grist — Timeline à 2 niveaux

Ce dépôt contient un widget Grist affichant une timeline interactive pour des instances (ex. CTO, CODIR, etc.) avec filtres, recherche, légende, navigation temporelle et export CSV.

## Fichiers principaux

- `index.html` : structure de la page, styles, et chargement du script.
- `timeline.js` : logique du widget (API Grist, transformation des données, rendu timeline, filtres, export CSV).

## Prérequis

- Un document Grist avec des données d'instances.
- Une table/vue avec au minimum les colonnes mappées suivantes :
  - `Date` (obligatoire)
  - `Instance` (obligatoire)

Colonnes optionnelles supportées : `Statut`, `Programme`, `Projet`, `Tag`, `Sujet`, `Categorie`, `Objet`, `Referent`, `InstanceThematique`.

## Utilisation dans Grist

1. Héberger ce dossier sur une URL publique (ou via GitHub Pages).
2. Dans Grist, ajouter un widget personnalisé (`Custom widget`).
3. Renseigner l'URL pointant vers `index.html`.
4. Dans le panneau de droite, mapper les colonnes (au minimum `Date` et `Instance`).

## Fonctionnalités

- Timeline en 2 niveaux visuels (CTO / CODIR).
- Filtres par instance (chips sélectionnables), avec mémorisation de la dernière sélection dans le navigateur de chaque utilisateur.
- Recherche globale + filtres ciblés (`Programme`, `Sujet`).
- Navigation période : précédent/suivant/aujourd'hui.
- Zoom : trimestre ou année.
- Export CSV des éléments visibles/filtrés.
- Sidebar de détails avec surbrillance des termes recherchés.

## Développement local

Vous pouvez servir les fichiers statiques localement, par exemple :

```bash
python3 -m http.server 8000
```

Puis ouvrir : `http://localhost:8000/index.html`

> Note : en local, le comportement complet dépend de l'intégration avec Grist (API `grist`).

## Dépannage

- Si le widget reste vide, vérifier :
  - que l'URL du widget pointe bien vers `index.html`,
  - que le script `timeline.js` est accessible,
  - que les colonnes requises sont correctement mappées,
  - que le widget dispose de l'accès `read table`.
