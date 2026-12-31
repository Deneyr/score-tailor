# Comment la musique est composée

Le moteur est fait de règles et d'une petite part d'apprentissage. Il est **déterministe** : mêmes réglages et mêmes graines, même musique.

## 1. Comprendre le motif (`analyse2`)

1. **Rôles** : mélodie, voix secondaire, accords, ostinato, basse, percussions, effets (`guessRoles2`, `lowVoice`).
2. **Tonalité** : profils de notes, plus la première note sur un temps fort et la dernière note grave (`findKey2`).
3. **Découpage** : un motif commence là où l'instrumentation change, où la mélodie respire ou quand une phrase revient (`segment`). Les levées sont rattachées à la phrase qu'elles lancent (`upbeat`).
4. **Accords** : suite la plus plausible, avec un coût à chaque changement (`detectChords`).

## 2. Construire (`build`)

Pour chaque partie : accords, mélodie, puis dix couches ajoutées (nappe, basse, arpèges, contre-chant, doublure, écho, moteur rythmique, scintillements, timbales, percussions). Une couche joue si l'intensité dépasse son seuil, corrigé par l'ambiance.

Viennent ensuite, dans l'ordre : les levées, l'allègement (`clearRoom`), les enchaînements (`weave`), le nettoyage des notes qui grincent (`polish`), le tempo qui respire (`breathe`), le mixage (`automix`), les nuances et la pédale (`shape`).

## 3. Inventer : écrire beaucoup, garder le meilleur

**Développement** (`phrase`) : des dizaines de jets construits en question, réponse, sommet et vraie fin. Chacun est noté par `marks` : vraisemblance des intervalles, sauts, étendue, place du sommet, rythmes repris, accords, part de cellules du motif.

**Variantes** (`varyOn`) : six idées, tenues du début à la fin.

| Idée | Principe |
|---|---|
| Ornée | Les notes longues s'animent |
| Épurée | Seules les notes qui portent la phrase restent |
| Rythme changé | Mêmes notes, nouvelle démarche |
| Nouvelle fin de phrase | Même début, suite réinventée |
| En marche | La cellule monte ou descend de degré en degré |
| Question et réponse | La réponse change de hauteur |

**Sélection par générations** (`breed`) : les meilleurs jets sont croisés aux barres de mesure, retouchés et renotés, plusieurs fois de suite.

**Ce qui est appris** : `GRAM`, le coût d'un intervalle selon le précédent, sur temps faible ou fort. Il vient d'environ 12 000 enchaînements tirés d'airs traditionnels et de chorals. Les enchaînements du morceau ouvert comptent en plus (`habits`).

## 4. Le silence

`rests` repère les moments où tout se tait dans l'original. `quietOf` les reporte dans les parties inventées. Une couche ajoutée ne joue pas dans un silence voulu, sauf si l'utilisateur la force.

## 5. Pour le jeu (`game`, `links`)

Trois niveaux construits sur les mêmes accords, le même tempo et la même durée, donc superposables. La fin de la boucle est travaillée pour enchaîner avec son début. Les transitions partent de n'importe quelle barre et mènent au début de la boucle.

## Mesurer

Les outils de mesure sont dans le moteur : `frictions` (notes qui grincent), `joints` (passages abrupts), `feats` et `alike` (variantes), `cover` (mélodie couverte). Les phrases sont optimisées sur ces mêmes critères : de bons chiffres prouvent l'absence de maladresse, pas la beauté.
