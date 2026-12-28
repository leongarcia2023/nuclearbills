// Packs the Worker into one file for Cloudflare's dashboard upload:  npm run build  →  dist/nuclearbills.zip
// The settings in wrangler.toml go in with it. The database binding and the Resend key are set in the dashboard.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const DIR = path.dirname(fileURLToPath(import.meta.url)), OUT = path.join(DIR, 'dist');
const toml = fs.readFileSync(path.join(DIR, 'wrangler.toml'), 'utf8');
const vars = Object.fromEntries([...toml.split(/^\[vars\]$/m)[1].split(/^\[/m)[0].matchAll(/^(\w+) = "(.*)"$/gm)].map(m => [m[1], m[2]]));

fs.rmSync(OUT, { recursive: true, force: true });
await build({
  stdin: { resolveDir: DIR, contents: `import worker from './src/index.js';
const SETTINGS = ${JSON.stringify(vars)};
export default { fetch: (request, env, ctx) => worker.fetch(request, { ...SETTINGS, ...env }, ctx) };` },
  bundle: true, format: 'esm', target: 'es2022', charset: 'utf8', outfile: path.join(OUT, '_worker.js'),
});
fs.writeFileSync(path.join(OUT, 'robots.txt'), 'User-agent: *\nDisallow: /\n');
execFileSync('python3', ['-c', 'import sys,zipfile\nz=zipfile.ZipFile("nuclearbills.zip","w",zipfile.ZIP_DEFLATED)\nfor f in sys.argv[1:]: z.write(f)\nz.close()', '_worker.js', 'robots.txt'], { cwd: OUT });
console.log(Object.keys(vars).join(', '), '→', path.relative(process.cwd(), path.join(OUT, 'nuclearbills.zip')), fs.statSync(path.join(OUT, 'nuclearbills.zip')).size, 'bytes');
