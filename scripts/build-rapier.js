const path = require('path');
const fs = require('fs');
const esbuild = require('esbuild');

const outDir = path.join(__dirname, '..', 'public', 'libs');
fs.mkdirSync(outDir, { recursive: true });
const outFile = path.join(outDir, 'rapier.min.js');

esbuild.build({
  stdin: {
    contents: `import * as RAPIER from '@dimforge/rapier3d-compat';\nwindow.RAPIER = RAPIER;\n`,
    resolveDir: path.join(__dirname, '..'),
    loader: 'js'
  },
  bundle: true,
  minify: true,
  format: 'iife',
  target: ['es2020'],
  outfile: outFile
}).then(() => {
  const stat = fs.statSync(outFile);
  console.log(`Built ${outFile} (${(stat.size / 1024).toFixed(1)} KB)`);
}).catch((err) => {
  console.error(err);
  process.exit(1);
});
