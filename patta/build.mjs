// Bundles src/ into the files GitHub Pages serves from the top folder:
// index.html, app.js and style.css. Run `npm run build` after changing src/.
import { build } from 'esbuild';
import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';

// Where the game lives. Only the link preview needs it: change this if it moves.
const SITE = 'https://harvinpatel.github.io/Portfolio/patta/';

await build({
  entryPoints: { app: 'src/app.jsx', style: 'src/style.css' },
  outdir: '.',
  bundle: true,
  minify: true,
  target: ['es2019', 'safari13.1', 'chrome85', 'firefox80'],
  jsx: 'automatic',
  jsxImportSource: 'preact',
  external: ['fonts/*'],
  legalComments: 'none',
  define: { __BUILD__: String(Math.floor(Date.now() / 60000)) }, // newer builds have a higher number
});

// A short fingerprint on each file, so phones never mix an old and a new version.
let page = (await readFile('src/index.html', 'utf8')).replace('{{site}}', SITE);
for (const file of ['app.js', 'style.css']) {
  const tag = createHash('sha256').update(await readFile(file)).digest('hex').slice(0, 8);
  page = page.replace(`"${file}"`, `"${file}?v=${tag}"`);
}
await writeFile('index.html', page);
console.log('built');
