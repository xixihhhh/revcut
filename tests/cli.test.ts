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
    expect(run('--version').stdout.trim()).toBe('0.5.0');
    expect(run('--help').stdout).toContain('export-manifest');
    expect(run('--help').stdout).toContain('revcut fit');
    expect(run('--help').stdout).toContain('revcut patch');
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
    const fitPlan = JSON.parse(ok('fit', '--project', 'lesson/project.json', '--lang', 'en'));
    expect(fitPlan.schema).toBe('revcut.dub-fit.v1');
    expect(fitPlan.summary.total).toBe(9);
    const fitApplied = JSON.parse(
      ok(
        'fit',
        '--project',
        'lesson/project.json',
        '--lang',
        'en',
        '--apply',
        '--out',
        'lesson/fitted-en',
      ),
    );
    expect(fitApplied.mode).toBe('apply');
    expect(fitApplied.summary.rendered).toBeGreaterThan(0);
    expect(JSON.parse(readFileSync(join(temp, 'lesson/fitted-en/fit-report.json'), 'utf8')).mode).toBe(
      'apply',
    );
    const patchFromReport = JSON.parse(
      ok(
        'patch',
        '--fit-report',
        'lesson/fitted-en/fit-report.json',
        '--fps',
        '24',
        '--out',
        'lesson/dub-en.timeline-patch.v1.json',
      ),
    );
    expect(patchFromReport.schema).toBe('cutbridge.timeline-patch.v1');
    expect(patchFromReport.operations[0].op).toBe('attach_dub_track');
    expect(patchFromReport.operations[0].language).toBe('en');
    expect(
      JSON.parse(readFileSync(join(temp, 'lesson/dub-en.timeline-patch.v1.json'), 'utf8')).schema,
    ).toBe('cutbridge.timeline-patch.v1');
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
      const listed = (await client.listTools()).tools;
      expect(listed.map((t) => t.name).sort()).toEqual([
        'export_timeline_patch',
        'plan_isochronous_dub',
        'revcut_explain',
        'revcut_plan',
        'revcut_propose_shorter',
      ]);
      for (const tool of listed) {
        expect(typeof tool.annotations?.title).toBe('string');
        expect((tool.annotations?.title ?? '').length).toBeGreaterThan(0);
        expect(typeof tool.annotations?.readOnlyHint).toBe('boolean');
        expect(typeof tool.annotations?.destructiveHint).toBe('boolean');
        expect(typeof tool.annotations?.idempotentHint).toBe('boolean');
        expect(typeof tool.annotations?.openWorldHint).toBe('boolean');
      }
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
      const fitFromPlan = await client.callTool({
        name: 'plan_isochronous_dub',
        arguments: { lang: 'en' },
      });
      expect(fitFromPlan.isError).not.toBe(true);
      const fitFromPlanJson = JSON.parse(
        (fitFromPlan.content as { type: string; text: string }[])[0]!.text,
      );
      expect(fitFromPlanJson.schema).toBe('revcut.dub-fit.v1');
      expect(fitFromPlanJson.summary.total).toBe(9);
      const fitCustom = await client.callTool({
        name: 'plan_isochronous_dub',
        arguments: {
          guardGapMs: 120,
          slots: [
            { key: '1', lang: 'en', startUs: 0, endUs: 2_000_000, dubDurationUs: 1_800_000 },
            { key: '2', lang: 'en', startUs: 2_150_000, endUs: 4_150_000, dubDurationUs: 2_360_000 },
            {
              key: '3',
              lang: 'en',
              startUs: 4_300_000,
              endUs: 6_000_000,
              dubDurationUs: 2_700_000,
              text: 'This translated cue is far too long and requires copy trimming.',
            },
          ],
        },
      });
      const fitCustomJson = JSON.parse(
        (fitCustom.content as { type: string; text: string }[])[0]!.text,
      );
      expect(fitCustomJson.summary).toMatchObject({
        green: 1,
        amber: 1,
        red: 1,
        collisionsBefore: 1,
        collisionsAfter: 0,
      });
      expect(fitCustomJson.items[2].action).toBe('needs_script_trim');
      const patchRes = await client.callTool({
        name: 'export_timeline_patch',
        arguments: {
          fps: 24,
          channels: 1,
          sampleRate: 48_000,
          duckOriginalDb: -12,
          slots: [
            { key: '1', lang: 'en', startUs: 0, endUs: 2_000_000, dubDurationUs: 1_800_000 },
            { key: '2', lang: 'en', startUs: 2_150_000, endUs: 4_150_000, dubDurationUs: 2_360_000 },
            {
              key: '3',
              lang: 'en',
              startUs: 4_300_000,
              endUs: 6_000_000,
              dubDurationUs: 2_700_000,
              text: 'This translated cue is far too long and requires copy trimming.',
            },
          ],
        },
      });
      expect(patchRes.isError).not.toBe(true);
      const patchJson = JSON.parse(
        (patchRes.content as { type: string; text: string }[])[0]!.text,
      );
      expect(patchJson.schema).toBe('cutbridge.timeline-patch.v1');
      expect(patchJson.operations).toHaveLength(1);
      expect(patchJson.operations[0].op).toBe('attach_dub_track');
      expect(patchJson.operations[0].language).toBe('en');
      expect(patchJson.operations[0].segments).toHaveLength(2);
      expect(patchJson.operations[0].metadata.needsScriptTrim).toHaveLength(1);
      expect(patchJson.operations[0].metadata.needsScriptTrim[0].action).toBe('needs_script_trim');
      expect(await query()).toEqual(old);
    } finally {
      await client.close();
    }
  }, 15000);
});
