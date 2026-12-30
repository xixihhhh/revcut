import { afterEach, describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import {
  computeAtempoChain,
  estimateSpeechDurationUs,
  executeDubFit,
  formatAtempoFilter,
  measureLoudness,
  planIsochronousDub,
  renderFittedCue,
  type DubFitSlotInput,
} from '../src/index.js';
import { frame, RATE } from '../src/core/time.js';
import { readPcm, wavHeader } from '../src/core/wav.js';
import fitDemo from '../web/dub-fit-demo.json' with { type: 'json' };

/**
 * Synthesize a realistic speech-like 48 kHz mono 16-bit PCM WAV with voiced formant harmonics,
 * syllable amplitude modulation and gentle 20 ms edge fades.
 */
function syntheticVoiceWav(durationUs: number, amplitude = 0.22, f0 = 195): Buffer {
  const frames = frame(durationUs);
  const pcm = Buffer.alloc(frames * 2);
  const fade = Math.min(960, Math.floor(frames / 8));
  for (let i = 0; i < frames; i++) {
    const t = i / RATE;
    // Syllable envelope (~4.5 Hz) stays active through the tail so truncation is detectable.
    const env = 0.55 + 0.45 * Math.sin(2 * Math.PI * 4.5 * t) ** 2;
    const wave =
      0.55 * Math.sin(2 * Math.PI * f0 * t) +
      0.3 * Math.sin(2 * Math.PI * f0 * 2.01 * t) +
      0.15 * Math.sin(2 * Math.PI * f0 * 3.03 * t);
    const edge = i < fade ? i / fade : i >= frames - fade ? (frames - 1 - i) / fade : 1;
    const sample = Math.round(amplitude * env * wave * edge * 32767);
    pcm.writeInt16LE(Math.max(-32767, Math.min(32767, sample)), i * 2);
  }
  return Buffer.concat([wavHeader(frames, 1), pcm]);
}

function stereoBedWav(durationUs: number, level = 0.08): Buffer {
  const frames = frame(durationUs);
  const pcm = Buffer.alloc(frames * 4);
  for (let i = 0; i < frames; i++) {
    const t = i / RATE;
    const left = Math.round(level * Math.sin(2 * Math.PI * 220 * t) * 32767);
    const right = Math.round(level * Math.cos(2 * Math.PI * 330 * t) * 32767);
    pcm.writeInt16LE(left, i * 4);
    pcm.writeInt16LE(right, i * 4 + 2);
  }
  return Buffer.concat([wavHeader(frames, 2), pcm]);
}

describe('Isochronous Dub Fit planning & thresholds', () => {
  it('classifies exact green (<=1.05x), amber (1.05x-1.25x) and red (>1.25x) boundaries', () => {
    const slots: DubFitSlotInput[] = [
      { key: 'g-native', lang: 'en', startUs: 0, endUs: 2_000_000, dubDurationUs: 1_800_000 },
      { key: 'g-edge', lang: 'en', startUs: 2_200_000, endUs: 4_200_000, dubDurationUs: 2_100_000 }, // 1.05x
      { key: 'a-low', lang: 'en', startUs: 4_400_000, endUs: 6_400_000, dubDurationUs: 2_120_000 }, // 1.06x
      { key: 'a-edge', lang: 'en', startUs: 6_600_000, endUs: 8_600_000, dubDurationUs: 2_500_000 }, // 1.25x
      {
        key: 'r-over',
        lang: 'en',
        startUs: 8_800_000,
        endUs: 10_800_000,
        dubDurationUs: 2_520_000, // 1.26x
        text: 'This translated sentence is much longer than the two second original slot allows.',
      },
    ];

    const plan = planIsochronousDub(slots);
    expect(plan.summary).toMatchObject({
      total: 5,
      green: 2,
      amber: 2,
      red: 1,
      autoFittable: 4,
      needsScriptTrim: 1,
    });

    const [gNative, gEdge, aLow, aEdge, rOver] = plan.items;
    expect(gNative).toMatchObject({
      status: 'green',
      action: 'keep',
      ratio: 0.9,
      appliedTempo: 1,
      atempoChain: [],
      padSilenceUs: 200_000,
    });
    expect(gEdge).toMatchObject({
      status: 'green',
      action: 'keep',
      ratio: 1.05,
      appliedTempo: 1.05,
      atempoChain: [1.05],
      fittedDurationUs: 2_000_000,
    });
    expect(aLow).toMatchObject({
      status: 'amber',
      action: 'atempo_fit',
      ratio: 1.06,
      appliedTempo: 1.06,
      atempoChain: [1.06],
      fittedDurationUs: 2_000_000,
    });
    expect(aEdge).toMatchObject({
      status: 'amber',
      action: 'atempo_fit',
      ratio: 1.25,
      appliedTempo: 1.25,
      atempoChain: [1.25],
      fittedDurationUs: 2_000_000,
    });
    expect(rOver).toMatchObject({
      status: 'red',
      action: 'needs_script_trim',
      ratio: 1.26,
      appliedTempo: null,
      atempoChain: [],
      atempoFilter: '',
    });
    expect(rOver!.trimAdvice).not.toBeNull();
    expect(rOver!.trimAdvice!.targetSeconds).toBe(2);
    expect(rOver!.trimAdvice!.suggestedTrimWords).toBeGreaterThanOrEqual(2);
  });

  it('detects guard-gap intrusion, next-cue collisions, collision clearing and severe slot overlaps', () => {
    const plan = planIsochronousDub(
      [
        // Overruns 2.0s slot by 360ms (ratio 1.18x): invades 120ms guard gap & collides with cue 2 at 2.15s.
        { key: '1', lang: 'es', startUs: 0, endUs: 2_000_000, dubDurationUs: 2_360_000 },
        // Guard-gap intrusion only (ratio 1.04x): ends at 4.23s > 4.27s-0.12s=4.15s, but < 4.27s.
        { key: '2', lang: 'es', startUs: 2_150_000, endUs: 4_150_000, dubDurationUs: 2_080_000 },
        // Severe collision: source slot itself overlaps cue 4 (ends at 6.30s while cue 4 starts at 5.80s).
        {
          key: '3',
          lang: 'es',
          startUs: 4_270_000,
          endUs: 6_300_000,
          dubDurationUs: 1_900_000,
          text: 'Esta frase invade gravemente el siguiente turno de habla.',
        },
        { key: '4', lang: 'es', startUs: 5_800_000, endUs: 7_500_000, dubDurationUs: 1_500_000 },
      ],
      { guardGapUs: 120_000 },
    );

    const [cue1, cue2, cue3] = plan.items;
    expect(cue1).toMatchObject({
      status: 'amber',
      collidesNext: true,
      nextOverlapUs: 210_000,
      invadesGuardGap: true,
      guardIntrusionUs: 330_000,
      fittedCollidesNext: false,
      fittedNextOverlapUs: 0,
      fittedInvadesGuardGap: false,
    });
    expect(cue2).toMatchObject({
      status: 'green',
      collidesNext: false,
      invadesGuardGap: true,
      guardIntrusionUs: 80_000,
      fittedInvadesGuardGap: false,
      fittedGuardIntrusionUs: 0,
    });
    expect(cue3).toMatchObject({
      status: 'red',
      action: 'needs_script_trim',
      severeCollision: true,
      appliedTempo: null,
    });
    expect(cue3!.trimAdvice!.targetSeconds).toBeLessThan(1.5);
  });

  it('computes bounded 0.85x-1.25x atempo chains and text-estimated durations for CJK and Latin scripts', () => {
    expect(computeAtempoChain(1)).toEqual([]);
    expect(computeAtempoChain(1.18)).toEqual([1.18]);
    expect(computeAtempoChain(0.9)).toEqual([0.9]);

    const fastChain = computeAtempoChain(1.44);
    expect(fastChain).toHaveLength(2);
    for (const stage of fastChain) expect(stage).toBeGreaterThanOrEqual(0.85);
    for (const stage of fastChain) expect(stage).toBeLessThanOrEqual(1.25);
    expect(fastChain.reduce((a, b) => a * b, 1)).toBeCloseTo(1.44, 5);
    expect(formatAtempoFilter(fastChain)).toBe('atempo=1.200000,atempo=1.200000');

    const slowChain = computeAtempoChain(0.74);
    expect(slowChain).toHaveLength(2);
    for (const stage of slowChain) {
      expect(stage).toBeGreaterThanOrEqual(0.85);
      expect(stage).toBeLessThanOrEqual(1.25);
    }
    expect(slowChain.reduce((a, b) => a * b, 1)).toBeCloseTo(0.74, 5);

    expect(() => computeAtempoChain(1.4, { allowMultiStage: false })).toThrow(/exceeds single-stage/);

    const estJa = estimateSpeechDurationUs(
      'システムはただちにすべての販売チャネルの在庫を自動で同期します。',
      'ja',
    );
    const estPlan = planIsochronousDub([
      {
        key: 'ja-est',
        lang: 'ja',
        startUs: 0,
        endUs: 2_000_000,
        text: 'システムはただちにすべての販売チャネルの在庫を自動で同期します。',
      },
    ]);
    expect(estJa).toBeGreaterThan(3_000_000);
    expect(estPlan.items[0]).toMatchObject({
      durationSource: 'estimated',
      status: 'red',
      action: 'needs_script_trim',
    });
    expect(estPlan.items[0]!.trimAdvice!.unit).toBe('chars');
    expect(estPlan.items[0]!.trimAdvice!.suggestedTrimChars).toBeGreaterThan(10);
  });
});

describe('Isochronous Dub Fit real FFmpeg execution (-16 LUFS & frame-exact WAV)', () => {
  const dirs: string[] = [];
  afterEach(() => {
    while (dirs.length) rmSync(dirs.pop()!, { recursive: true, force: true });
  });

  it('runs real FFmpeg atempo + two-pass -16 LUFS loudnorm + exact silence pad with zero clipping or truncation', () => {
    const root = mkdtempSync(join(tmpdir(), 'revcut-dubfit-'));
    dirs.push(root);
    const outDir = join(root, 'fitted');
    const meTrack = join(root, 'me.wav');

    // Synthesize 4 real WAV takes: green (quiet), green micro-fit, amber colliding, red too long.
    writeFileSync(join(root, 'en-1.wav'), syntheticVoiceWav(1_600_000, 0.08, 180)); // 0.80x of 2.0s
    writeFileSync(join(root, 'en-2.wav'), syntheticVoiceWav(2_080_000, 0.25, 210)); // 1.04x of 2.0s
    writeFileSync(join(root, 'en-3.wav'), syntheticVoiceWav(2_360_000, 0.55, 230)); // 1.18x of 2.0s (collides cue 4)
    writeFileSync(join(root, 'en-4.wav'), syntheticVoiceWav(2_840_000, 0.25, 200)); // 1.42x of 2.0s (red)
    writeFileSync(meTrack, stereoBedWav(9_500_000));

    const slots: DubFitSlotInput[] = [
      { key: '1', lang: 'en', startUs: 200_000, endUs: 2_200_000, wavPath: 'en-1.wav', text: 'Open settings.' },
      { key: '2', lang: 'en', startUs: 2_400_000, endUs: 4_400_000, wavPath: 'en-2.wav', text: 'Apply discount.' },
      { key: '3', lang: 'en', startUs: 4_600_000, endUs: 6_600_000, wavPath: 'en-3.wav', text: 'Verify the total and save now.' },
      {
        key: '4',
        lang: 'en',
        startUs: 6_800_000,
        endUs: 8_800_000,
        wavPath: 'en-4.wav',
        text: 'Synchronize live inventory across every single sales channel immediately.',
      },
    ];

    const result = executeDubFit(slots, {
      root,
      outDir,
      timelineDurationUs: 9_500_000,
      meTrack,
    });

    expect(result.summary).toMatchObject({
      total: 4,
      green: 2,
      amber: 1,
      red: 1,
      collisionsBefore: 1,
      collisionsAfter: 0,
      rendered: 3,
      skippedRed: 1,
      targetLufs: -16,
    });

    // Green & amber cues must match their exact slot frame counts with -16 LUFS and 0 clipping.
    for (const key of ['1', '2', '3']) {
      const item = result.items.find((i) => i.key === key)!;
      expect(item.rendered).toBe(true);
      const wavPath = join(outDir, item.outputWav!);
      expect(existsSync(wavPath)).toBe(true);
      const parsed = readPcm(readFileSync(wavPath));
      expect(parsed.rate).toBe(RATE);
      expect(parsed.channels).toBe(1);
      expect(parsed.frames).toBe(frame(item.slotDurationUs));
      expect(item.loudness!.clippedSamples).toBe(0);
      expect(item.loudness!.peakSample).toBeLessThan(32767);
      expect(item.loudness!.measuredLufs).not.toBeNull();
      expect(Math.abs(item.loudness!.measuredLufs! - -16)).toBeLessThan(1.5);
      expect(item.loudness!.measuredTruePeakDb!).toBeLessThanOrEqual(-1.0);

      // Verify independent FFmpeg measurement and non-truncated speech energy.
      const recheck = measureLoudness(readFileSync(wavPath));
      expect(recheck.silent).toBe(false);
      expect(recheck.inputTp).toBeLessThanOrEqual(-1.0);
    }

    // Cue 1 (0.80x) must have pure silence padded in its final 300 ms tail.
    const cue1Pcm = readPcm(readFileSync(join(outDir, 'cues/en/1.wav'))).pcm;
    const tailStart = frame(1_700_000) * 2;
    let tailMax = 0;
    for (let o = tailStart; o < cue1Pcm.length; o += 2) {
      tailMax = Math.max(tailMax, Math.abs(cue1Pcm.readInt16LE(o)));
    }
    expect(tailMax).toBe(0);

    // Cue 3 (amber 1.18x) must preserve audible speech through its final quarter without hard clipping.
    const cue3Pcm = readPcm(readFileSync(join(outDir, 'cues/en/3.wav'))).pcm;
    const q3Start = frame(1_500_000) * 2;
    const q3End = frame(1_950_000) * 2;
    let q3Max = 0;
    for (let o = q3Start; o < q3End; o += 2) {
      q3Max = Math.max(q3Max, Math.abs(cue3Pcm.readInt16LE(o)));
    }
    expect(q3Max).toBeGreaterThan(1000);

    // Cue 4 (red >1.25x) must never be accelerated into a chipmunk WAV.
    const redItem = result.items.find((i) => i.key === '4')!;
    expect(redItem).toMatchObject({
      status: 'red',
      action: 'needs_script_trim',
      rendered: false,
      skippedReason: 'needs_script_trim',
      appliedTempo: null,
    });
    expect(existsSync(join(outDir, 'cues/en/4.wav'))).toBe(false);
    expect(() => renderFittedCue(readFileSync(join(root, 'en-4.wav')), redItem)).toThrow(
      /Refusing to speed up red cue/,
    );

    // Timeline-aligned stem and ducked M&E mix must match exact timeline duration with 0 clipping.
    expect(result.tracks).toHaveLength(1);
    const track = result.tracks[0]!;
    expect(track.frames).toBe(frame(9_500_000));
    expect(track.renderedCues).toBe(3);
    expect(track.skippedRedCues).toBe(1);
    expect(track.mix).toMatchObject({
      channels: 2,
      frames: frame(9_500_000),
      duckDb: -12,
      clippedSamples: 0,
    });
    expect(existsSync(join(outDir, 'en.wav'))).toBe(true);
    expect(existsSync(join(outDir, 'en/mix.wav'))).toBe(true);
    expect(existsSync(join(outDir, 'fit-report.json'))).toBe(true);
    const reportJson = JSON.parse(readFileSync(join(outDir, 'fit-report.json'), 'utf8'));
    expect(reportJson.schema).toBe('revcut.dub-fit.v1');
    expect(reportJson.summary.collisionsAfter).toBe(0);
  }, 45_000);
});

describe('Isochronous Dub Fit online demo assets', () => {
  it('ships verified 10-second en/ja/es raw and fitted Ogg Opus tracks in docs and offline SW', () => {
    const sw = readFileSync('docs/sw.js', 'utf8');
    const html = readFileSync('docs/dub-review-demo.html', 'utf8');
    expect(html).toContain('id="dub-fit"');
    expect(html).toContain('id="fit-apply"');

    for (const lang of ['en', 'ja', 'es'] as const) {
      const data = fitDemo.languages[lang];
      const plan = planIsochronousDub(data.slots as DubFitSlotInput[], {
        guardGapUs: fitDemo.guardGapUs,
        targetLufs: fitDemo.targetLufs,
      });
      expect(plan.summary).toMatchObject({
        total: 4,
        green: 1,
        amber: 2,
        red: 1,
        collisionsBefore: 2,
        collisionsAfter: 0,
      });
      for (const variant of ['raw', 'fitted'] as const) {
        const rel = `assets/dub/fit-${lang}-${variant}.ogg`;
        expect(sw).toContain('./' + rel);
        const bytes = readFileSync('docs/' + rel);
        expect(bytes.equals(readFileSync('web/' + rel))).toBe(true);
        const pcm = execFileSync(
          'ffmpeg',
          ['-v', 'error', '-i', 'docs/' + rel, '-f', 's16le', '-ar', '48000', '-ac', '1', 'pipe:1'],
          { maxBuffer: 2_000_000 },
        );
        expect(pcm.length).toBe(10 * 48000 * 2);
        expect(pcm.some((b) => b !== 0)).toBe(true);
      }
    }
  }, 45_000);
});
