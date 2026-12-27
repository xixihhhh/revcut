import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import {
  apply,
  confirmPlan,
  createPlan,
  importMaster,
  importProject,
  parseProject,
  serializeSrt,
  validatePlan,
  verify,
} from '../src/index.js';
import type { Asset, Decision, Master } from '../src/spec/types.js';
import { asset } from './fixtures.js';

const json = JSON.stringify;
const master = (at = 0) => ({
  schema: 'cutbridge.dialogues.v1',
  projectId: 'sample',
  revision: String(at),
  fps: { num: 30000, den: 1001, dropFrame: true },
  durationUs: 4000000,
  cues: [
    {
      dialogueId: 'd1',
      text: 'Hello',
      speaker: 'host',
      semanticRevision: 1,
      startUs: 1600000 + at,
      endUs: 2400000 + at,
      segments: [],
    },
  ],
});
const input = () => ({
  schema_version: '1.0',
  source_tool: 'cutbridge',
  fps: 30000 / 1001,
  tracks: [
    { id: 'v1', kind: 'video' },
    { id: 'a1', kind: 'audio' },
  ],
  shots: [0, 1].map((index) => ({
    id: 'clip-' + index,
    track_id: 'v1',
    timeline_in_s: index * 2,
    timeline_out_s: index * 2 + 2,
    subtitles: [
      {
        dialogue_id: 'd1',
        text: 'Hello',
        start_s: index === 0 ? 1.6 : 2,
        end_s: index === 0 ? 2 : 2.4,
        fragment_index: index,
      },
    ],
  })),
  dialogues: master(),
});
let temp: string;
beforeAll(() => {
  temp = mkdtempSync(join(tmpdir(), 'revcut-cross-'));
});
afterAll(() => rmSync(temp, { recursive: true, force: true }));

describe('logical dialogues and delivery boundaries', () => {
  it('joins two displays only once, including after a legacy reader removes the companion', () => {
    const doc = input();
    const master = importMaster(json(doc), 'base');
    expect(master.cues).toMatchObject([{ id: 'd1', startUs: 1600000, endUs: 2400000, speaker: 'host' }]);
    expect(master.fps).toBeCloseTo(30000 / 1001, 9);
    expect(importMaster(json(doc.dialogues), 'base')).toEqual(master);
    const plain = { ...doc, dialogues: undefined };
    expect(importMaster(json(plain), 'base').cues).toMatchObject([
      { id: 'd1', startUs: 1600000, endUs: 2400000 },
    ]);
    plain.shots.forEach((s) => Object.assign(s.subtitles[0]!, { dialogue_id: 'local-unit' }));
    const local = importMaster(json(plain), 'base').cues;
    expect(local).toHaveLength(1);
    expect(local[0]?.id).toBeUndefined();
    plain.shots.forEach((s) =>
      Object.assign(s.subtitles[0]!, { dialogue_id: undefined, start_s: 1.6, end_s: 2.4 }),
    );
    expect(importMaster(json(plain), 'base').cues).toHaveLength(1);
  });
  it('never merges adjacent identical words, skips audio rows and rejects stale or duplicate identities', () => {
    const doc = input();
    const visual = doc.shots.map((shot) => ({
      ...shot,
      subtitles: shot.subtitles.map((s) => ({ ...s, dialogue_id: undefined })),
    }));
    const legacy = {
      ...doc,
      dialogues: undefined,
      shots: [...visual, { ...doc.shots[1], id: 'boom', track_id: 'a1' }],
    };
    expect(importMaster(json(legacy), 'v1').cues).toHaveLength(2);
    doc.shots[0]!.subtitles[0]!.text = 'Different';
    expect(() => importMaster(json(doc), 'v1')).toThrow('Stale');
    const duplicate = master();
    duplicate.cues.push(duplicate.cues[0]!);
    expect(() => importMaster(json(duplicate), 'v1')).toThrow('duplicate');
  });
  it('reuses 300 moved lines in each of three languages and revokes semantic edits', async () => {
    function read(at: number): Master {
      const table = master(at);
      table.durationUs = 1800e6;
      table.cues = Array.from({ length: 300 }, (_, i) => ({
        ...table.cues[0]!,
        dialogueId: 'line-' + i,
        text: 'Sentence ' + i,
        startUs: i * 6000000 + at,
        endUs: i * 6000000 + at + 4000000,
      }));
      return importMaster(json(table), 'v' + at);
    }
    const base = read(0),
      revised = read(100000);
    const project = parseProject({
      schema: 'revcut.project.v1',
      baseMaster: base,
      revisedMaster: revised,
      localizedTracks: Object.fromEntries(
        ['zh', 'en', 'ja'].map((lang) => [
          lang,
          base.cues.map((c) => asset({ baseKey: c.key, speaker: 'host', translation: lang + c.text })),
        ]),
      ),
    });
    const plan = await createPlan(project);
    expect(plan.summary).toMatchObject({ reusable: 900, total: 900, needsReview: 0 });
    const confirmed = await confirmPlan(project, plan, 'editor', []);
    const lines = await validatePlan(project, confirmed);
    for (const lang of ['zh', 'en', 'ja']) {
      const selected = lines.filter((line) => line.lang === lang);
      expect(selected).toHaveLength(300);
      expect(selected.every((l, i) => l.startUs === i * 6000000 + 100000)).toBe(true);
    }
    project.revisedMaster.cues[25]!.speaker = 'guest';
    expect((await createPlan(project)).summary.needsReview).toBe(3);
    await expect(validatePlan(project, confirmed)).rejects.toThrow('Stale');
  }, 30000);
  it('can draft, lock and export text with no recorded assets; neither audio operation can pass', async () => {
    const folder = join(temp, 'text');
    mkdirSync(folder);
    const before = master(),
      after = master(100000);
    after.cues[0]!.text = 'Goodbye';
    writeFileSync(join(folder, 'base.json'), json(before));
    writeFileSync(join(folder, 'next.json'), json(after));
    writeFileSync(join(folder, 'en.srt'), serializeSrt(before.cues));
    const project = importProject(
      join(folder, 'base.json'),
      join(folder, 'next.json'),
      ['en=' + join(folder, 'en.srt')],
      folder,
      folder,
      false,
      { subtitlesOnly: true },
    );
    const candidate = project.localizedTracks.en![0]!;
    expect(candidate.wav).toBeUndefined();
    expect(candidate.voiceApproved).toBe(false);
    const plan = await createPlan(project);
    expect(plan.summary.needsReview).toBe(1);
    const replacement: Asset = {
      ...candidate,
      translation: 'Bye',
      revision: 2,
      lockedByHuman: true,
      textApproved: true,
      timingApproved: true,
    };
    const decisions: Decision[] = [{ lang: 'en', key: 'd1', lockedByHuman: true, replacement }];
    const confirmed = await confirmPlan(project, plan, 'editor', decisions);
    expect((await validatePlan(project, confirmed))[0]?.asset.translation).toBe('Bye');
    expect(() => parseProject({ ...project, reviewMode: undefined })).toThrow();
    expect(() =>
      parseProject({ ...project, localizedTracks: { en: [{ ...candidate, voiceApproved: true }] } }),
    ).toThrow();
    await expect(apply(project, confirmed, folder, join(folder, 'out'))).rejects.toThrow(
      'subtitles only',
    );
    await expect(verify(project, confirmed, folder, join(folder, 'out'))).rejects.toThrow(
      'subtitles only',
    );
    const cli = resolve('dist/cli/index.js');
    const run = (...args: string[]) =>
      spawnSync(process.execPath, [cli, ...args], { cwd: folder, encoding: 'utf8' });
    expect(
      run(
        'import',
        '--base',
        'base.json',
        '--revised',
        'next.json',
        '--track',
        'en=en.srt',
        '--text-only',
      ).status,
    ).toBe(0);
    expect(JSON.parse(run('plan', '--out', '-').stdout).reviewMode).toEqual('subtitles');
    writeFileSync(join(folder, 'confirmed.json'), json(confirmed));
    expect(run('export-srt', '--plan', 'confirmed.json', '--lang', 'en', '--out', 'new.srt').status).toBe(
      0,
    );
    expect(readFileSync(join(folder, 'new.srt'), 'utf8')).toContain('00:00:01,700 --> 00:00:02,500\nBye');
  });
});
