# Architecture

```
fichier .mid ── parseMidi ── analyse2 ──► m   (ce qu'on a compris du motif)
                                          │
état st (ce que l'utilisateur a choisi) ──┴── build ──► arr   (toutes les notes)
                                                         ├── lecture audio (app.js)
                                                         ├── affichage (app.js)
                                                         └── exportOf + writeMidi ──► .mid
```

`arr` n'est **jamais enregistré** : il est recalculé à partir de `st`. C'est ce qui rend « Annuler », les versions et les propositions légers, et c'est ce qui impose la règle de compatibilité décrite dans `CLAUDE.md`.

Les fichiers de `app/` sont chargés par de simples balises `<script>`, dans cet ordre : `demos.js`, `loudness.js`, `engine.js`, `i18n.js`, `app.js`. Il n'y a pas d'étape de compilation.

## L'état `st`

| Clé | Contenu |
|---|---|
| `av`, `rg` | Version de l'analyse. `av: 1` est l'ancienne ; `rg` va de 0 à 3 |
| `tags`, `mix`, `dress` | Cartes choisies, leur traduction en réglages, et l'habillage des pistes d'origine |
| `params` | Jauges : `intens`, `aud`, `air`, `dens`, `fid`, `coul`, `contr`, `hum`, `clean`, `tempo` |
| `type`, `form` | Plan, et liste des parties `{id, kind, b, int, bars, tr, seed, o, aud, vt, u, g, gm, gc}` |
| `layers` | Une entrée par piste : `prog`, `vol`, `pan`, `rev`, `mute`, `solo`, `lock`, `seed`, `own`, `mv` |
| `cells` | Piste forcée à jouer (1) ou à se taire (0) dans une partie |
| `curves`, `amb` | Courbes dessinées et ambiances successives |
| `hand` | Notes retouchées à la main, par partie et par piste |
| `cfg`, `fix` | Corrections de l'analyse et du fichier |
| `flow`, `mx`, `ip` | Enchaînements, mixage, interprétation (`evo`, `apo`, `exp`, `phr`) |
| `guests` | Thèmes venus d'autres morceaux |
| `game` | Boucle et niveaux de l'onglet Jeu |

Les genres de partie (`kind`) : `theme`, `variation`, `develop`, `climax`, `intro`, `break`, `outro`, `quote` (rappel d'un autre thème).

## L'interface

`app.js` ne garde pas d'arbre de composants : `main()`, `aside()` et `hdr()` réécrivent leur zone, et `put()` rend le focus au bon élément grâce à `data-f`. Les clics passent par `data-a` (table `ACT`), les listes par `data-c` (`CH`), les jauges par `data-i` (`INP`).

`A()` renvoie ce qui doit être entendu : une proposition en écoute (`op`), la boucle de jeu (`gm`), l'original, une prise à comparer, ou l'arrangement.

La lecture programme les notes 0,3 seconde à l'avance avec Web Audio. Chaque instrument est un fichier unique qui contient treize notes, une toutes les six demi-tons ; les autres hauteurs sont obtenues en accélérant ou en ralentissant la plus proche.

## La traduction

La page est écrite en français. En anglais, les tables du moteur (instruments, cartes, noms de parties) sont traduites sur place, et un observateur traduit chaque texte au moment où il apparaît. Les noms donnés par l'utilisateur portent la classe `nm` et sont ignorés.

## Dans claude.ai ou ailleurs

L'outil a d'abord vécu comme artefact claude.ai. Le code utilise `window.claude` quand il existe (téléchargement, reprise de session) et s'en passe sinon : l'export devient un téléchargement ordinaire. Sur claude.ai, renommer un fichier modifié évite que le navigateur garde l'ancien ; `npm run pack` le fait tout seul.
