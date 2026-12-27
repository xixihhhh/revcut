import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import {
  apply,
  confirmPlan,
  createPlan,
  exportNle,
  importMaster,
  validatePlan,
  type Plan,
  type NleFormat,
} from '../src/index.js';
import { media, sha256 } from '../src/core/wav.js';
import { choices, course, example } from './fixtures.js';

const p = example();
const root = mkdtempSync(join(tmpdir(), 'revcut-nle-'));
const delivery = join(root, 'delivery');
const meTrack = join(root, 'me.wav');
let plan: Plan;
beforeAll(async () => {
  media('ffmpeg', [
    '-f',
    'lavfi',
    '-i',
    'aevalsrc=0.03|-0.04:d=19.4:s=44100',
    '-c:a',
    'pcm_s16le',
    meTrack,
  ]);
  plan = await confirmPlan(p, await createPlan(p), 'Ada & Lee <review>', choices());
  await apply(p, plan, course, delivery, { meTrack });
}, 30000);
afterAll(() => rmSync(root, { recursive: true, force: true }));

const opts = (to: NleFormat) => ({
  out: join(root, to === 'fcpxml' ? 'localized.fcpxmld' : to),
  delivery,
  to,
  lang: 'zh',
});
const read = (file: string) => readFileSync(file, 'utf8');
describe('validated multi-language NLE packages', () => {
  it.each(['manifest', 'otio', 'fcpxml'] as const)(
    'exports checked, portable %s tracks and review markers',
    async (to) => {
      const spec = opts(to);
      const info = await exportNle(p, plan, course, spec);
      expect(info).toMatchObject({
        format: to,
        languages: ['en', 'ja', 'zh'],
        activeLanguage: 'zh',
        markers: 12,
        captions: 27,
        confirmationDigest: plan.confirmation!.digest,
      });
      const data = read(info.path);
      expect(data).not.toContain(root);
      for (const lang of info.languages) {
        const clip = join(spec.out, 'Media', lang + '.wav');
        expect(sha256(readFileSync(clip))).toBe(sha256(readFileSync(join(delivery, lang, 'mix.wav'))));
        expect(read(join(spec.out, 'Media', lang + '.srt'))).toBe(read(join(delivery, lang + '.srt')));
        expect(data).toContain('Media/' + lang + '.wav');
      }
      if (to === 'manifest') {
        const doc = JSON.parse(data);
        expect(doc.tracks).toHaveLength(7);
        expect(doc.metadata.cutbridge.markers).toHaveLength(12);
        expect(doc.dialogues.cues).toHaveLength(27);
        const back = importMaster(data, 'reloaded');
        expect(back.cues).toHaveLength(27);
        expect(back.durationUs).toBe(19400000);
        expect(back.cues.every((c) => c.id === undefined)).toBe(true);
      } else if (to === 'fcpxml') {
        expect(data.match(/<title /g)).toHaveLength(27);
        expect(data.match(/<marker /g)).toHaveLength(12);
        expect(data).toContain('Ada &amp; Lee &lt;review&gt;');
        expect(data).toContain('srcEnable="video"');
      } else {
        const doc = JSON.parse(data);
        expect(doc.tracks.children).toHaveLength(7);
        expect(doc.tracks.markers).toHaveLength(12);
        expect(doc.tracks.children[1].children[0].source_range.duration).toMatchObject({
          value: 931200,
          rate: 48000,
        });
      }
      await expect(exportNle(p, plan, course, spec)).rejects.toThrow('new export path');
    },
    30000,
  );

  it('checks the confirmed plan, mix and published receipt again before export', async () => {
    const options = { ...opts('otio'), out: join(root, 'refused.otio') };
    await expect(exportNle(p, await createPlan(p), course, options)).rejects.toThrow('not confirmed');
    const different = await confirmPlan(p, await createPlan(p), 'Someone else', choices());
    await expect(exportNle(p, different, course, options)).rejects.toThrow('confirmed build');
    const mix = join(delivery, 'en/mix.wav');
    const original = readFileSync(mix);
    try {
      const modified = Buffer.from(original);
      modified[64] = modified[64]! ^ 1;
      writeFileSync(mix, modified);
      await expect(exportNle(p, plan, course, options)).rejects.toThrow('mix mismatch');
      expect(existsSync(options.out)).toBe(false);
    } finally {
      writeFileSync(mix, original);
    }
  }, 30000);

  it('writes linked CLI files with verified media URLs and supports --lang', () => {
    const file = join(root, 'confirmed.json');
    writeFileSync(file, JSON.stringify(plan));
    const target = join(root, 'edit.fcpxml');
    const cli = execFileSync(
      process.execPath,
      [
        'dist/cli/index.js',
        'export-nle',
        '--project',
        join(course, 'project.json'),
        '--plan',
        file,
        '--to',
        'fcpxml',
        '--out',
        target,
        '--delivery',
        delivery,
        '--lang',
        'ja',
      ],
      { encoding: 'utf8' },
    );
    expect(JSON.parse(cli)).toMatchObject({ path: target, activeLanguage: 'ja' });
    expect(read(target)).toContain('src="file:');
    expect(read(target)).toContain('audioRole="dialogue.ja" enabled="1"');
  }, 30000);

  it.skipIf(!process.env.REVCUT_CUTBRIDGE)(
    'round-trips each format through CutBridge and official OTIO 0.18.1',
    async () => {
      const cutbridge = resolve(process.env.REVCUT_CUTBRIDGE!);
      const lines = await validatePlan(p, plan);
      const expected = lines.map((l) => [l.startUs, l.endUs, l.asset.translation]).sort();
      const markerTimes = lines
        .filter((l) => plan.confirmation!.decisions.some((d) => d.lang === l.lang && d.key === l.key))
        .map((l) => l.startUs)
        .sort((a, b) => a - b);
      const bridge = await import(/* @vite-ignore */ cutbridge);
      const python = process.env.REVCUT_PYTHON ?? 'python3';
      const check = (file: string) => {
        const { ir } = bridge.readTimelineFile(file);
        const audio = ir.tracks.filter((t: { kind: string }) => ['audio', 'voiceover'].includes(t.kind));
        expect(audio).toHaveLength(3);
        expect(audio.filter((t: { clips: { enabled: boolean }[] }) => t.clips[0]!.enabled)).toHaveLength(
          1,
        );
        expect(ir.tracks.filter((t: { kind: string }) => t.kind === 'subtitle')).toHaveLength(3);
        expect(bridge.toMicroseconds(bridge.computeTimelineDuration(ir))).toBe(
          p.revisedMaster.durationUs,
        );
        expect(
          bridge
            .getSubtitleClips(ir)
            .map((c: { timelineIn: unknown; timelineOut: unknown; text: string }) => [
              bridge.toMicroseconds(c.timelineIn),
              bridge.toMicroseconds(c.timelineOut),
              c.text,
            ])
            .sort(),
        ).toEqual(expected);
        expect(
          ir.markers
            .map((m: { time: unknown }) => bridge.toMicroseconds(m.time))
            .sort((a: number, b: number) => a - b),
        ).toEqual(markerTimes);
        return ir;
      };
      for (const to of ['otio', 'manifest', 'fcpxml'] as const) {
        const spec = opts(to);
        const path =
          to === 'fcpxml'
            ? spec.out
            : join(spec.out, to === 'otio' ? 'timeline.otio' : 'timeline.shot-manifest.json');
        const ir = check(path);
        const reverse = join(root, 'reverse-' + to + '.otio');
        writeFileSync(reverse, bridge.serializeTimeline(ir, 'otio').content);
        check(reverse);
        for (const input of to === 'otio' ? [path, reverse] : [reverse]) {
          const back = input + '.back.otio';
          execFileSync(python, ['scripts/otio-roundtrip.py', input, back]);
          check(back);
        }
      }
    },
    60000,
  );
});
