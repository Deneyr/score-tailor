# Score-Tailor

**English** · [Français](README.fr.md)

Start from a short MIDI motif, get a complete piece of video game music, **still in MIDI**.

Score-Tailor analyses your motif (key, phrases, the role of each track), then builds around it: introduction, variations, development, climax and ending. Think of a tailor: your motif is the body, the score is cut to fit it. The motif stays the reference, and the tool never edits its notes.

## Getting started

You need [Node.js](https://nodejs.org) 20 or later. There is nothing else to install.

```bash
npm start
```

Then open http://localhost:8080. Double-clicking `index.html` is not enough: the browser would refuse to load the sounds.

The repository comes with 12 example motifs, so you can try everything before importing your own `.mid` file.

## What it does

- **Arrange**: 123 mood cards to preview on your motif and combine freely (emotions, places, actions, styles, cultures), three ready-made suggestions, and sections you can drag, duplicate or remove right on the timeline.
- **Compare**: several takes of the same section, side by side.
- **Analyze**: check what the tool understood from your file, and fix the mistakes it spotted.
- **Game**: three layers that stack (calm, tension, combat), loops, transitions and a data sheet, not tied to any game engine.
- **Soundtrack**: bring the theme of one piece back in another.

The interface is available in English and French, in light and dark mode.

## Self-contained

Everything is computed in your browser. No file is uploaded and no request leaves for the outside. Your arrangements are saved **in this browser only**: export whatever you want to keep.

## Development

```bash
npm test                           # engine, compatibility, translations
npm install
npx playwright install chromium
npm run test:ui                    # full walkthrough in a real browser
```

The code comments and the documents below are in French.

- [CLAUDE.md](CLAUDE.md): project rules, recipes and pitfalls. Read it before changing the code, even without Claude.
- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md): how the files fit together.
- [docs/MOTEUR.md](docs/MOTEUR.md): how the music is composed.
- [docs/DECISIONS.md](docs/DECISIONS.md): why it is built this way.
- [docs/FEUILLE-DE-ROUTE.md](docs/FEUILLE-DE-ROUTE.md): what comes next.

## Putting it online

With GitHub Pages: in **Settings > Pages**, choose **Deploy from a branch**, then the `main` branch and the `/ (root)` folder. The site updates itself after every push. It is public, and so are the example motifs it contains.

Anywhere else: `npm run pack` builds a fully static `dist/` folder, ready to upload.

## Rights

The project claims no rights over the music you make with it.

- **Music** (`examples/`, also included in `app/demos.js`): original works, all rights reserved, **not** covered by the MIT license. See [examples/LICENSE.txt](examples/LICENSE.txt).
- **Code**: [MIT license](LICENSE). Use it, change it, share it or sell it, as long as you keep the copyright notice.
- **Sounds and fonts**: free licenses, see [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
