# Score-Tailor

[English](README.md) · **Français**

Pars d'un court motif MIDI, obtiens une musique de jeu vidéo complète, **toujours en MIDI**.

L'outil analyse ton motif (tonalité, phrases, rôle de chaque piste), puis construit autour : introduction, variantes, développement, apogée et conclusion. Comme un tailleur, il coupe la musique sur mesure autour de ton motif. Ton motif reste la référence : ses notes ne changent jamais.

## Démarrer

Il faut [Node.js](https://nodejs.org) 20 ou plus récent. Rien à installer d'autre.

```bash
npm start
```

Ouvre ensuite http://localhost:8080. Ouvrir `index.html` d'un double-clic ne suffit pas : le navigateur refuserait de charger les sons.

## Ce que fait l'outil

- **Arranger** : 123 cartes d'ambiance à écouter sur ton motif (émotions, lieux, actions, styles, cultures), trois propositions, et des parties à glisser, dupliquer ou retirer directement.
- **Comparer** : plusieurs versions d'une même partie.
- **Analyser** : vérifier ce que l'outil a compris de ton fichier, et corriger les erreurs repérées.
- **Jeu** : trois niveaux superposables (calme, tension, combat), boucles, transitions et fiche descriptive, sans lien avec un moteur de jeu précis.
- **Bande-son** : faire revenir le thème d'un morceau dans un autre.

Interface en français et en anglais, en clair et en sombre.

## Autonome

Tout se calcule dans ton navigateur. Aucun fichier n'est envoyé, aucune requête ne part vers l'extérieur. Tes arrangements sont enregistrés **dans ce navigateur** : exporte ce que tu veux garder.

## Développer

```bash
npm test                           # moteur, compatibilité, traductions
npm install
npx playwright install chromium
npm run test:ui                    # parcours dans un vrai navigateur
```

- [CLAUDE.md](CLAUDE.md) : règles du projet, recettes et pièges. À lire avant de modifier le code, même sans Claude.
- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) : comment les fichiers s'articulent.
- [docs/MOTEUR.md](docs/MOTEUR.md) : comment la musique est composée.
- [docs/DECISIONS.md](docs/DECISIONS.md) : pourquoi c'est fait ainsi.
- [docs/FEUILLE-DE-ROUTE.md](docs/FEUILLE-DE-ROUTE.md) : la suite.

## Mettre en ligne

Avec GitHub Pages : dans **Settings > Pages**, choisis **Deploy from a branch**, puis la branche `main` et le dossier `/ (root)`. Le site se met à jour après chaque envoi. Il est public, et les motifs d'exemple qu'il contient aussi.

Ailleurs : `npm run pack` prépare un dossier `dist/` entièrement statique, prêt à envoyer.

## Droits

Le projet ne revendique aucun droit sur la musique que tu crées avec.

- **Musiques** (`examples/`, reprises dans `app/demos.js`) : œuvres originales, tous droits réservés, **non** couvertes par la licence MIT. Voir [examples/LICENSE.txt](examples/LICENSE.txt).
- **Code** : [licence MIT](LICENSE). Tu peux l'utiliser, le modifier, le partager ou le vendre, à condition de garder la mention de droit d'auteur.
- **Sons et polices** : licences libres, voir [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
