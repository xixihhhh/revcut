// Trusted wrapper. The parser has no runner command files, credentials or write permissions.
const { spawnSync } = require('node:child_process');
const { realpathSync, appendFileSync } = require('node:fs');
const { join } = require('node:path');
const keys = ['total', 'reusable', 'needsReview', 'archived'];
const codes = new Map([
  ['pass', 0],
  ['fail', 1],
  ['unverified', 2],
  ['error', 3],
]);
let status = 'error';
let summary = '';
try {
  const root = realpathSync(process.env.GITHUB_WORKSPACE);
  const script = join(__dirname, 'gate.cjs');
  const result = spawnSync(
    process.execPath,
    [
      '--permission',
      '--allow-fs-read=' + script,
      '--allow-fs-read=' + root,
      '--max-old-space-size=384',
      '--disallow-code-generation-from-strings',
      '--disable-proto=throw',
      script,
    ],
    {
      cwd: root,
      timeout: 30000,
      maxBuffer: 16384,
      encoding: 'utf8',
      env: {},
      input: JSON.stringify({
        input: process.env.PROOF_INPUT,
        mode: process.env.PROOF_MODE,
        base: process.env.PROOF_BASE || '',
      }),
    },
  );
  if (result.error || result.status !== 0) throw new Error();
  const report = JSON.parse(result.stdout);
  if (!codes.has(report.status) || Object.keys(report.counts).length !== keys.length) throw new Error();
  const entries = keys.map((key) => {
    const value = report.counts[key];
    if (!Number.isSafeInteger(value) || value < 0 || value > 1000000) throw new Error();
    return key + ' ' + value;
  });
  summary = entries.join(' · ');
  status = report.status;
} catch {
  // Never copy untrusted paths, stderr, file contents, Markdown or parser messages into Actions logs.
  summary = 'Check the input file and mode locally.';
}
appendFileSync(process.env.GITHUB_OUTPUT, 'status=' + status + '\n');
appendFileSync(
  process.env.GITHUB_STEP_SUMMARY,
  '### RevCut · ' + status + '\n\n' + summary + '\n\nNo project files uploaded.\n',
);
process.exitCode = codes.get(status);
