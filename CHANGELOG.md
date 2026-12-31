# Journal des changements

Noter ici tout changement visible, et toute mise à jour assumée de `tests/golden.json`.

## À venir

- `index.html` est à la racine : GitHub Pages affiche l’outil directement depuis la branche. Message clair quand la page est ouverte d’un double-clic, ce qui bloque les sons.
- Code sous licence MIT. Les musiques d’exemple restent réservées.
- Le projet s’appelle maintenant Score-Tailor. README en anglais, version française dans `README.fr.md`.
- Arrangements anciens : choisir une carte d’ambiance s’affiche au clic (une erreur empêchait l’écran de se rafraîchir). Une erreur de calcul ne laisse plus jamais l’écran en retard.
- Cartes d’ambiance : les ouvrir, en choisir une ou les fermer ne coupe plus la lecture, et le changement s’entend tout de suite, même pendant l’écoute d’une carte ou une note tenue.
- « Habiller mes pistes » est toujours visible à côté de « Tes pistes », dans les deux modes, et marche avec toutes les cartes.

## 0.1.0

Première version du dépôt, tirée de l'outil publié sur claude.ai.

- Interface séparée en `index.html`, `app.css` et `app.js`.
- Polices intégrées : plus aucune requête extérieure.
- Export par téléchargement ordinaire hors de claude.ai.
- Tests du moteur, de la compatibilité, des traductions et de l'interface.
