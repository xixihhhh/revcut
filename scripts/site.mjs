import { build } from 'esbuild';
import { createHash } from 'node:crypto';
import { cpSync, readFileSync, readdirSync, writeFileSync, mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { zipSync } from 'fflate';
const files = (dir) =>
  readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((e) => e.isFile())
    .map((e) =>
      join(e.parentPath, e.name)
        .replaceAll('\\', '/')
        .slice(dir.length + 1),
    )
    .sort();
const docs = 'docs';
rmSync(docs, { recursive: true, force: true });
mkdirSync(docs);
for (const asset of [
  'assets',
  'releases',
  'index.html',
  'dub-review-demo.html',
  'dub-review.css',
  'style.css',
  'manifest.webmanifest',
  '404.html',
  'robots.txt',
  'llms.txt',
  'sitemap.xml',
])
  cpSync('web/' + asset, docs + '/' + asset, { recursive: true });
cpSync('src/spec/project.schema.json', docs + '/project.schema.json');
writeFileSync(
  docs + '/validator-license.txt',
  readFileSync('node_modules/ajv/LICENSE', 'utf8').trimEnd() + '\n',
);
writeFileSync(docs + '/.nojekyll', '');
const course = 'examples/course';
const archive = {};
for (const file of files(course)) {
  if (file.startsWith('.') || file.includes('/.')) continue;
  if (/\.(wav|mp4)$/.test(file) || ['project.json', 'decisions.json'].includes(file))
    cpSync(course + '/' + file, docs + '/course/' + file);
  archive['course/' + file] = readFileSync(course + '/' + file);
}
writeFileSync(docs + '/course.zip', zipSync(archive, { level: 6, mtime: new Date(2020, 0, 1) }));
await build({
  entryPoints: ['web/app.ts'],
  bundle: true,
  target: 'es2022',
  platform: 'browser',
  format: 'esm',
  outfile: docs + '/app.js',
  minify: true,
  legalComments: 'inline',
});
// A classic bundle with embedded course data also runs directly from disk.
await build({
  entryPoints: ['web/dub-review.ts'],
  bundle: true,
  target: 'es2022',
  platform: 'browser',
  format: 'iife',
  outfile: docs + '/dub-review.js',
  minify: true,
  legalComments: 'inline',
});
const source = readFileSync('web/sw.js', 'utf8');
const digest = createHash('sha256').update(source);
const shell = files(docs).filter(
  (p) => !['.nojekyll', 'assets/demo.gif', 'assets/social-preview.png'].includes(p),
);
for (const path of shell) digest.update(path).update(readFileSync(docs + '/' + path));
writeFileSync(
  docs + '/sw.js',
  source
    .replace('__HASH__', digest.digest('hex').slice(0, 18))
    .replace('__FILES__', JSON.stringify(['./', ...shell.map((p) => './' + p)])),
);
console.log('RevCut offline shell: ' + shell.length + ' assets');
