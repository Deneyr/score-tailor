# Score-Tailor

Outil web qui étend de courts motifs MIDI en musiques de jeu vidéo complètes. Tout se passe dans le navigateur : ni serveur, ni compilation, ni bibliothèque. L'auteur n'est pas compositeur de métier ; l'outil doit rester lisible pour un débutant.

## Commandes

```bash
npm start            # http://localhost:8080
npm test             # moteur, compatibilité, traductions (une dizaine de secondes, sans installation)
npm install && npx playwright install chromium && npm run test:ui   # parcours dans un vrai navigateur
npm run golden       # réécrit les empreintes, voir « Compatibilité »
npm run demos        # reconstruit app/demos.js depuis examples/
npm run pack         # dist/ avec des noms de fichiers versionnés, pour héberger
```

Lancer `npm test` après toute modification de `app/engine.js` ou `app/i18n.js`, et `npm run test:ui` après toute modification de `app/app.js` ou `app/app.css`.

## Où se trouve quoi

| Fichier | Rôle |
|---|---|
| `index.html` | La page, **à la racine** pour que GitHub Pages l'affiche directement. Tous ses chemins commencent par `app/` |
| `app/engine.js` | Le moteur musical. Pur : pas de DOM, pas de réseau, pas d'horloge pour composer. Exporte `globalThis.Engine` |
| `app/app.js` | L'interface : état, lecture audio, vues, actions |
| `app/i18n.js` | Français vers anglais, plus les noms du moteur et les synonymes anglais |
| `app/loudness.js`, `app/demos.js` | **Générés**, ne pas modifier à la main |
| `app/samples/` | Sons d'écoute (128 instruments, 2 batteries) |
| `examples/` | Les douze motifs de référence et `demos.json` (ordre, cartes) |
| `tests/golden.json` | Empreintes des arrangements, **généré** |

Détails : `docs/ARCHITECTURE.md`, `docs/MOTEUR.md`. Raisons des choix : `docs/DECISIONS.md`.

## Règles du produit, à ne pas enfreindre

1. **Rester en MIDI.** L'export est du MIDI ; le son dans la page ne sert qu'à écouter.
2. **Le motif d'origine est la référence.** Ses notes ne changent jamais dans les parties « Motif ». On varie ailleurs.
3. **Le silence est une qualité.** Ne pas remplir un vide voulu. Voir `rests` et `quietOf`.
4. **Autonome.** Aucune requête extérieure, polices comprises. Un test le vérifie.
5. **Générique.** Ne jamais régler le moteur sur les douze exemples : une correction doit être une règle générale, vérifiée sur le corpus public (`tools/corpus.py`).
6. **Agnostique du moteur de jeu.** Rien de propre à Unity, Godot, FMOD ou Wwise.
7. **Écouter avant de régler.** Proposer des versions à écouter plutôt que des curseurs. Chaque jauge affiche le sens de son minimum et de son maximum.
8. **Pas de jargon à l'écran.** Dire « caché sous la mélodie », pas « en filigrane ».

## Compatibilité : le point le plus fragile

Les arrangements des utilisateurs sont enregistrés dans leur navigateur sous forme d'**état**, pas de notes, puis recalculés à chaque ouverture. **Un même état doit toujours redonner exactement la même musique.**

- Un nouveau comportement se cache derrière un réglage absent des anciens états. Exemples : `st.ip.phr` (moteur de phrases), `st.flow`, `st.mx`, et `st.rg`, la version de l'analyse (0 à 3).
- Ne pas ajouter ni retirer un appel à un générateur aléatoire existant (`rng`) sur un chemin partagé : cela décale tout ce qui suit. Créer un nouveau `rng('nom', …)`.
- Si `npm test` signale des empreintes changées **sans que ce soit voulu, c'est une régression**. `npm run golden` ne sert que pour un changement assumé, à noter dans le `CHANGELOG`.
- Dans la page, un ancien état est mis à niveau à l'ouverture (`open` dans `app.js`), et l'arrangement d'avant est gardé dans « Versions ».
- Le projet s’appelait « Atelier de motifs ». `README.md` (anglais) et `README.fr.md` (français) disent la même chose : modifier les deux ensemble.
- Le code est sous licence MIT, mais pas les musiques de `examples/` ni `app/demos.js` (tous droits réservés).
- Ne pas remplacer les mp3 de `app/samples/` sans vraie raison : chaque version ajoute environ 50 Mo à l'historique. Pas de Git LFS, incompatible avec GitHub Pages.
- Ne jamais renommer les clés de `localStorage` : `atelier-motifs-1` et `atelier-ui`.

## Recettes

**Ajouter une carte d'ambiance.** Dans `engine.js`, ajouter `T_(…)` (émotion, lieu, action) ou `Y_(…)` (style, culture), avec des synonymes sans accent. Dans `i18n.js`, ajouter le nom dans `TAB.TAGS` et les synonymes anglais dans `SYN`. Attention : les synonymes sont des **débuts de mots** (« cour » attrape « course »).

**Ajouter un texte à l'écran.** L'écrire en français dans `app.js`, puis ajouter la ligne `français=anglais` dans `i18n.js`. Un texte qui contient un nombre ou un nom demande une règle dans `PAT`. Une traduction ne doit pas être elle-même une clé.

**Améliorer une mélodie inventée.** Les développements passent par `phrase` et `marks`, les variantes par `varyOn`, `idea` et `feats`, la sélection par `breed`. Changer la note plutôt qu'ajouter une exception, puis mesurer sur tous les exemples. Les mesures prouvent l'absence de maladresse, pas la beauté : demander une écoute humaine.

**Signaler un changement à l'écran.** Passer par `change(() => …)` : cela recalcule, redessine, enregistre et alimente « Annuler ».

## Style

- Répondre et documenter **en français**, clairement et sans jargon. Commentaires en français, sur le pourquoi.
- Le code est dense et ses noms sont courts, hérités d'un prototype en un seul fichier. Respecter le style local dans une petite modification ; ne pas reformater un fichier entier en passant.
- Pas de dépendance à l'exécution. Playwright est réservé aux tests.
- Dire honnêtement ce qui n'a été vérifié que par le calcul et ce qui a été écouté.

## Limites connues

- Une seule tonalité par morceau. Les changements de tempo du fichier d'origine ne sont suivis qu'à l'écoute de l'original.
- Au plus huit motifs par fichier.
- Changer de forme efface courbes, ambiances successives et retouches (« Annuler » les ramène).
- Quand deux mélodies se superposent (Szadek_theme, rise_of_machine), la mélodie peut rester un peu couverte.
- Les cultures sont des évocations : ni quarts de ton, ni instruments absents du General MIDI.
