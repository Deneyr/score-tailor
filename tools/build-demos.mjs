// Construit app/demos.js à partir de examples/demos.json et des fichiers .mid : npm run demos
import { readFileSync, writeFileSync } from 'node:fs';
const root = new URL('..', import.meta.url), list = JSON.parse(readFileSync(new URL('examples/demos.json', root), 'utf8'));
const out = list.map(({ file, ...d }) => '  ' + JSON.stringify({ ...d, b64: readFileSync(new URL('examples/' + file, root)).toString('base64') }));
writeFileSync(new URL('app/demos.js', root), `// Généré par tools/build-demos.mjs : ne pas modifier à la main\n// Musiques : tous droits réservés, hors licence MIT. Voir examples/LICENSE.txt\nwindow.DEMOS = [\n${out.join(',\n')}\n];\n`);
console.log(out.length + ' morceaux intégrés');
