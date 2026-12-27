import { copyFileSync, chmodSync, readFileSync, writeFileSync } from 'node:fs';
import { build } from 'esbuild';
copyFileSync('src/spec/validate.cjs', 'dist/spec/validate.cjs');
chmodSync('dist/cli/index.js', 0o755);
const { metafile } = await build({
  entryPoints: ['src/mcp/server.ts'],
  outfile: 'dist/mcp/server.js',
  bundle: true,
  platform: 'node',
  metafile: true,
  format: 'esm',
  target: 'node22',
  minify: true,
  legalComments: 'external',
  banner: {
    js: "import { createRequire } from 'node:module'; const require = createRequire(import.meta.url);",
  },
});
const packages = new Set(['node_modules/ajv']);
for (const name of Object.keys(metafile.inputs)) {
  const dir = name.match(/^node_modules\/(?:@[^/]+\/)?[^/]+/)?.[0];
  if (dir) packages.add(dir);
}
writeFileSync(
  'dist/THIRD_PARTY_LICENSES.txt',
  [...packages]
    .sort()
    .map((dir) => {
      const { name, version } = JSON.parse(readFileSync(dir + '/package.json'));
      return name + ' ' + version + '\n\n' + readFileSync(dir + '/LICENSE', 'utf8').trim() + '\n';
    })
    .join('\n--------------------\n\n'),
);
