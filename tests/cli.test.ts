import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { join, resolve } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const cli = resolve('dist/cli/index.js');
describe('executable and MCP host boundaries', () => {
  let temp: string;
  beforeAll(() => {
    mkdirSync('output', { recursive: true });
    temp = mkdtempSync(resolve('output/cli-'));
    symlinkSync(cli, join(temp, 'revcut'));
  });
  afterAll(() => {
    if (temp) rmSync(temp, { recursive: true, force: true });
  });
  const run = (...args: string[]) =>
    spawnSync(join(temp, 'revcut'), args, { encoding: 'utf8', cwd: temp });
  it('works behind a symlink and rejects typos', () => {
    expect(run('--version').stdout.trim()).toBe('0.3.0');
    expect(run('--help').stdout).toContain('export-manifest');
    expect(run('apply', '--force').status).not.toBe(0);
    expect(run('plan', '--approved').status).not.toBe(0);
  });
  it('protects drafts, replays a confirmed review and fully renders the course using CLI only', () => {
    const ok = (...args: string[]) => {
      const r = run(...args);
      expect(r.status, r.stderr).toBe(0);
      return r.stdout;
    };
    ok('demo', '--out', 'lesson');
    expect(run('demo', '--out', 'lesson').status).not.toBe(0);
    expect(run('apply', '--plan', 'lesson/plan.json').status).not.toBe(0);
    ok(
      'plan',
      '--plan',
      'lesson/plan.json',
      '--decisions',
      'lesson/decisions.json',
      '--confirm',
      'Test editor',
      '--out',
      'lesson/confirmed.json',
    );
    expect(
      run('plan', '--project', 'lesson/project.json', '--out', 'lesson/confirmed.json').status,
    ).not.toBe(0);
    ok('plan', '--plan', 'lesson/confirmed.json', '--out', 'lesson/replay.json');
    expect(readFileSync(join(temp, 'lesson/replay.json'))).toEqual(
      readFileSync(join(temp, 'lesson/confirmed.json')),
    );
    ok('apply', '--plan', 'lesson/confirmed.json');
    const receipt = JSON.parse(ok('verify', '--plan', 'lesson/confirmed.json'));
    expect(receipt.tracks.map((t: { frames: number }) => t.frames)).toEqual([931200, 931200, 931200]);
    const m = JSON.parse(ok('export-manifest', '--plan', 'lesson/confirmed.json', '--lang', 'en'));
    expect(m.shots[6].subtitles[0].text).toBe('Save twenty percent.');
    ok(
      'import',
      '--base',
      'lesson/v1.shot-manifest.json',
      '--revised',
      'lesson/v2.shot-manifest.json',
      '--track',
      'en=lesson/en.srt',
      '--wav-dir',
      'lesson',
      '--project',
      'lesson/import.json',
    );
    expect(JSON.parse(ok('plan', '--project', 'lesson/import.json', '--out', '-')).summary.reusable).toBe(
      0,
    );
  }, 60000);
  it('uses real stdio, rejects locked and revoked edits, and proposes without changing the plan', async () => {
    const client = new Client({ name: 'RevCut test', version: '1.0.0' });
    const transport = new StdioClientTransport({
      command: process.execPath,
      args: [cli, 'mcp'],
      cwd: temp,
    });
    try {
      await client.connect(transport);
      expect((await client.listTools()).tools.map((t) => t.name).sort()).toEqual([
        'revcut_explain',
        'revcut_plan',
        'revcut_propose_shorter',
      ]);
      const query = () => client.callTool({ name: 'revcut_plan', arguments: {} });
      const old = await query();
      const suggest = (key: string) =>
        client.callTool({
          name: 'revcut_propose_shorter',
          arguments: { lang: 'en', key, translation: 'Check it.' },
        });
      expect((await suggest('2')).isError).toBe(true);
      expect((await suggest('7')).isError).toBe(true);
      expect(JSON.stringify(await suggest('4'))).toContain('suggestion');
      expect(
        JSON.stringify(
          await client.callTool({ name: 'revcut_explain', arguments: { lang: 'en', key: '7' } }),
        ),
      ).toContain('REVOKE_APPROVAL');
      expect(await query()).toEqual(old);
    } finally {
      await client.close();
    }
  }, 15000);
});
