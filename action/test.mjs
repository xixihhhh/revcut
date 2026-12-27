import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';

const secret = 'PRIVATE_TITLE_9f42';
const runner = resolve('action/runner.cjs');
const mode = 'plan';

test('metadata uses fixed Actions and never interpolates input into a shell', () => {
  const meta = readFileSync('action.yml', 'utf8');
  for (const match of meta.matchAll(/uses:\s+(\S+)/g))
    assert.match(match[1], /^actions\/setup-node@[a-f0-9]{40}$/);
  assert.ok(meta.includes('using: composite'));
  assert.doesNotMatch(meta, /upload-artifact|pull_request_target|npm install|npx |\buses:\s*\.\//);
  assert.doesNotMatch(meta.split('run: |').at(-1), /\$\{\{/);
  const descriptor = JSON.parse(readFileSync('server.json'));
  const pkg = JSON.parse(readFileSync('package.json'));
  assert.equal(descriptor.name, pkg.mcpName);
  assert.equal(descriptor.version, pkg.version);
  assert.ok(descriptor.description.length <= 100);
  assert.ok(descriptor.websiteUrl.includes('/v' + pkg.version + '/'));
});

test('gates real data without emitting file names, Markdown, stderr or workflow commands', () => {
  const root = mkdtempSync(join(tmpdir(), 'proof-'));
  const workspace = join(root, 'workspace');
  mkdirSync(workspace);
  const summary = join(root, 'summary');
  const output = join(root, 'outputs');
  function run(input, status, operation = mode, base = '') {
    writeFileSync(summary, '');
    writeFileSync(output, '');
    const result = spawnSync(process.execPath, [runner], {
      encoding: 'utf8',
      env: {
        GITHUB_WORKSPACE: workspace,
        GITHUB_STEP_SUMMARY: summary,
        GITHUB_OUTPUT: output,
        PROOF_INPUT: input,
        PROOF_MODE: operation,
        PROOF_BASE: base,
        GITHUB_TOKEN: secret,
      },
    });
    const report = readFileSync(summary, 'utf8');
    assert.equal(result.status, ['pass', 'fail', 'unverified', 'error'].indexOf(status), report);
    assert.equal(readFileSync(output, 'utf8'), 'status=' + status + '\n');
    assert.ok(report.includes('No project files uploaded.'));
    assert.ok(report.length < 300);
    assert.doesNotMatch(
      report + result.stdout + result.stderr,
      /PRIVATE_TITLE_9f42|::warning|workspace|https?:|\[secret\]/,
    );
    return report;
  }
  try {
    writeFileSync(join(root, 'outside.json'), secret);
    symlinkSync(join(root, 'outside.json'), join(workspace, 'link.json'));
    writeFileSync(join(workspace, 'broken.json'), secret + '\n::warning::hidden');
    run('../outside.json', 'error');
    run('link.json', 'error');
    run('broken.json', 'error');
    run('broken.json\n::warning::' + secret, 'error');
    run('broken.json', 'error', 'apply; echo ' + secret);
    const example = JSON.parse(readFileSync('examples/course/project.json'));
    const file = secret + '.json';
    writeFileSync(join(workspace, file), JSON.stringify(example));
    assert.match(run(file, 'fail'), /needsReview 12/);
    const original = example.baseMaster.cues[0];
    const take = example.localizedTracks.en[0];
    take.translation = secret + ' [secret] ::warning::';
    const master = { version: 'one', durationUs: 5000000, cues: [original] };
    const data = {
      schema: example.schema,
      baseMaster: master,
      revisedMaster: master,
      localizedTracks: { en: [take] },
    };
    const content = JSON.stringify(data);
    writeFileSync(join(workspace, file), content);
    run(file, 'unverified');
    mkdirSync(join(workspace, 'en'));
    writeFileSync(join(workspace, take.wav.path), readFileSync(join('examples/course', take.wav.path)));
    run(file, 'pass');
    writeFileSync(join(workspace, take.wav.path), 'tampered');
    run(file, 'unverified');
    assert.equal(readFileSync(join(workspace, file), 'utf8'), content);
    delete take.wav;
    take.voiceApproved = false;
    writeFileSync(join(workspace, file), JSON.stringify({ ...data, reviewMode: 'subtitles' }));
    run(file, 'unverified');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
