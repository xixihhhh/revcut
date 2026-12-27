import { readFileSync, writeFileSync } from 'node:fs';
import Ajv from 'ajv';
import standaloneCode from 'ajv/dist/standalone/index.js';
import { build } from 'esbuild';
const ajv = new Ajv({ strict: true, code: { source: true } });
const validate = ajv.compile(JSON.parse(readFileSync('src/spec/project.schema.json', 'utf8')));
const result = await build({
  stdin: { contents: standaloneCode.default(ajv, validate), resolveDir: process.cwd() },
  bundle: true,
  write: false,
  platform: 'neutral',
  format: 'cjs',
});
writeFileSync('src/spec/validate.cjs', result.outputFiles[0].contents);
