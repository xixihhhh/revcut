import { afterAll, beforeAll, describe, it, expect } from 'vitest';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { apply, verify, inspectTake, confirmPlan, createPlan } from '../src/index.js';
import { decode, media, readPcm } from '../src/core/wav.js';
import { frame } from '../src/core/time.js';
import type { Plan } from '../src/spec/types.js';
import { asset, cue, project } from './fixtures.js';

describe('real ffmpeg and ffprobe round trip', () => {
  const p = project(cue(), cue({ startUs: 231_251, endUs: 1_000_320 }));
  p.revisedMaster.durationUs = 1_500_001;
  let root: string, out: string, plan: Plan;
  beforeAll(async () => {
    mkdirSync('output', { recursive: true });
    root = mkdtempSync(resolve('output/media-'));
    for (const [lang, freq, rate] of [
      ['zh', 440, 24_000],
      ['en', 660, 48_000],
      ['ja', 880, 44_100],
    ] as const) {
      const filename = lang + '.wav';
      media('ffmpeg', [
        '-f',
        'lavfi',
        '-i',
        'sine=frequency=' + freq + ':duration=0.501:sample_rate=' + rate,
        '-ac',
        lang === 'en' ? '2' : '1',
        '-c:a',
        'pcm_s16le',
        join(root, filename),
      ]);
      p.localizedTracks[lang] = [
        asset({ translation: 'Line ' + lang, wav: inspectTake(root, filename) }),
      ];
    }
    plan = await confirmPlan(p, await createPlan(p), 'Reviewer', []);
    out = join(root, 'stems');
    await apply(p, plan, root, out);
  }, 30000);
  afterAll(() => {
    if (root) rmSync(root, { recursive: true, force: true });
  });
  it('renders three distinct 48 kHz stems with integer sample placement and independently probes all tracks', async () => {
    const receipt = await verify(p, plan, root, out);
    expect(receipt.tracks).toHaveLength(3);
    expect(new Set(receipt.tracks.map((t) => t.sha256)).size).toBe(3);
    for (const track of receipt.tracks) {
      expect(track.frames).toBe(72000);
      expect(track.cues[0]?.startFrame).toBe(frame(231_251));
      expect(track.cues[0]?.rms).toBeGreaterThan(0);
      const pcm = readPcm(readFileSync(join(out, track.lang + '.wav'))).pcm;
      const start = frame(231_251) * 2;
      const original = decode(readFileSync(join(root, track.lang + '.wav')));
      expect(pcm.subarray(start, start + original.length).equals(original)).toBe(true);
      expect(readFileSync(join(out, track.lang + '.srt'), 'utf8')).toContain(
        '00:00:00,231 --> 00:00:01,000',
      );
    }
  }, 15000);
  it('never overwrites an existing delivery', async () => {
    await expect(apply(p, plan, root, out)).rejects.toThrow('Existing deliveries');
  });
  it.each(['caption', 'timestamp', 'silence', 'noise', 'swap', 'truncate', 'slip'])(
    'detects tampering: %s',
    async (change) => {
      const file = join(out, ['caption', 'timestamp'].includes(change) ? 'en.srt' : 'en.wav');
      const old = readFileSync(file);
      try {
        const data = Buffer.from(old);
        if (change === 'caption') writeFileSync(file, old.toString().replace('Line en', 'Changed'));
        else if (change === 'timestamp') writeFileSync(file, old.toString().replace('00,231', '00,232'));
        else if (change === 'swap') writeFileSync(file, readFileSync(join(out, 'ja.wav')));
        else if (change === 'truncate') writeFileSync(file, data.subarray(0, data.length - 2));
        else {
          const { pcm } = readPcm(data);
          if (change === 'silence') pcm.fill(0);
          if (change === 'noise') pcm.writeInt16LE(50, 2);
          if (change === 'slip') pcm.copyWithin(2, 0);
          writeFileSync(file, data);
        }
        await expect(verify(p, plan, root, out)).rejects.toThrow();
      } finally {
        writeFileSync(file, old);
      }
    },
    10000,
  );
  it('checks WAV hashes before rendering and cleans failed staging output', async () => {
    const path = join(root, 'en.wav');
    const old = readFileSync(path);
    try {
      writeFileSync(path, readFileSync(join(root, 'ja.wav')));
      await expect(apply(p, plan, root, join(root, 'edited'))).rejects.toThrow('SHA-256');
      expect(() => readFileSync(join(root, 'edited', 'en.wav'))).toThrow();
    } finally {
      writeFileSync(path, old);
    }
  });
  it('rejects fabricated shorter metadata', async () => {
    const modified = structuredClone(p);
    modified.localizedTracks.en![0]!.wav!.durationUs = 1;
    const approval = await confirmPlan(modified, await createPlan(modified), 'Reviewer', []);
    await expect(apply(modified, approval, root, join(root, 'fraud'))).rejects.toThrow(
      'duration mismatch',
    );
  });
  it('does not count a WAV metadata edit as a new price recording', async () => {
    const changed = structuredClone(p);
    delete changed.localizedTracks.zh;
    delete changed.localizedTracks.ja;
    changed.revisedMaster.cues[0]!.text = 'New price $99';
    const old = changed.localizedTracks.en![0]!;
    const extra = Buffer.from('JUNK\x04\x00\x00\x00note', 'binary');
    const rewritten = Buffer.concat([readFileSync(join(root, 'en.wav')), extra]);
    rewritten.writeUInt32LE(rewritten.length - 8, 4);
    writeFileSync(join(root, 'metadata.wav'), rewritten);
    const replacement = {
      ...old,
      translation: 'Now $99',
      revision: 2,
      lockedByHuman: true,
      wav: inspectTake(root, 'metadata.wav'),
    };
    expect(replacement.wav.sha256).not.toBe(old.wav!.sha256);
    const approval = await confirmPlan(changed, await createPlan(changed), 'Reviewer', [
      { lang: 'en', key: '001', replacement, lockedByHuman: true },
    ]);
    await expect(apply(changed, approval, root, join(root, 'metadata-only'))).rejects.toThrow(
      'Revoked recording',
    );
  });
  it('rejects a physically changed master even when its JSON timeline is identical', async () => {
    const changed = structuredClone(p);
    changed.revisedMaster.media = { path: 'revised.mp4', sha256: 'a'.repeat(64) };
    const approval = await confirmPlan(changed, await createPlan(changed), 'Reviewer', []);
    writeFileSync(join(root, 'revised.mp4'), 'a different edit');
    await expect(apply(changed, approval, root, join(root, 'wrong-version'))).rejects.toThrow(
      'Master SHA-256',
    );
    await expect(verify(changed, approval, root, out)).rejects.toThrow('Master SHA-256');
  });
  it('rejects symlinks escaping the declared project', () => {
    const sub = join(root, 'sub');
    mkdirSync(sub);
    symlinkSync(join(root, 'en.wav'), join(sub, 'link.wav'));
    expect(() => inspectTake(sub, 'link.wav')).toThrow('outside');
  });
  it('renders deletion-only projects as silence with archived evidence', async () => {
    const deleted = structuredClone(p);
    deleted.revisedMaster.cues = [];
    delete deleted.localizedTracks.zh;
    delete deleted.localizedTracks.ja;
    const review = await confirmPlan(deleted, await createPlan(deleted), 'M', []);
    const receipt = await apply(deleted, review, root, join(root, 'blank'));
    expect(receipt.tracks[0]?.cues).toEqual([]);
    expect(review.entries[0]?.action).toBe('ORPHAN_ARCHIVED');
  });
});
