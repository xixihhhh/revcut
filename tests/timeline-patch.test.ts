import { describe, expect, it } from 'vitest';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import {
  compileDubFitToTimelinePatch,
  createPlan,
  executeDubFit,
  extractProjectSlots,
  formatTimecodeFromUs,
  parseProject,
  planIsochronousDub,
  TIMELINE_PATCH_SCHEMA,
  usToFrame,
  validateExportedTimelinePatch,
  type CutBridgeTimelinePatchV1,
  type DubFitSlotInput,
} from '../src/index.js';

const SMPTE_TC_RE = /^\d{2}:\d{2}:\d{2}[:;]\d{2}$/;

/** Strict contract assertion aligned 1:1 with `cutbridge.timeline-patch.v1` schema & validator. */
function assertCutBridgeTimelinePatchV1Contract(patch: CutBridgeTimelinePatchV1) {
  expect(patch.schema).toBe('cutbridge.timeline-patch.v1');
  expect(patch.source).toBe('revcut');
  expect(typeof patch.patchId).toBe('string');
  expect(patch.patchId.length).toBeGreaterThan(8);
  expect(patch.baseTimeline.fps.num).toBeGreaterThan(0);
  expect(patch.baseTimeline.fps.den).toBeGreaterThan(0);
  expect(patch.baseTimeline.totalFrames).toBeGreaterThan(0);
  expect(Array.isArray(patch.operations)).toBe(true);
  expect(patch.operations.length).toBeGreaterThan(0);

  for (const op of patch.operations) {
    expect(op.op).toBe('attach_dub_track');
    expect(typeof op.language).toBe('string');
    expect(op.language.trim().length).toBeGreaterThan(0);
    expect(['voiceover', 'audio']).toContain(op.kind);
    expect(typeof op.sourcePath).toBe('string');
    expect(op.sourcePath.trim().length).toBeGreaterThan(0);
    expect(op.startTimecode).toMatch(SMPTE_TC_RE);
    expect(op.channels).toBeGreaterThanOrEqual(1);
    expect(['mono', 'stereo', '5.1']).toContain(op.channelLayout);
    expect(op.sampleRate).toBe(48_000);

    if (op.segments) {
      for (const seg of op.segments) {
        expect(seg.timelineOutFrame).toBeGreaterThan(seg.timelineInFrame);
        expect(seg.endSec).toBeGreaterThan(seg.startSec);
        expect(seg.sourceOutFrame).toBeGreaterThan(seg.sourceInFrame);
        expect(seg.sourceOutSec).toBeGreaterThan(seg.sourceInSec);
        expect(seg.startTimecode).toMatch(SMPTE_TC_RE);
        expect(seg.endTimecode).toMatch(SMPTE_TC_RE);
        expect(seg.speed).toBeGreaterThan(0);
        expect(seg.dialogueId.length).toBeGreaterThan(0);
        expect(seg.sourcePath.length).toBeGreaterThan(0);
      }
    }
  }
}

describe('CutBridge Timeline Patch v1 exporter (RevCut Isochronous Dub Fit)', () => {
  const mixedSlots: DubFitSlotInput[] = [
    {
      key: '1',
      lang: 'en',
      startUs: 200_000,
      endUs: 1_800_000,
      dubDurationUs: 1_450_000,
      wavPath: 'en/1.wav',
      text: 'Open checkout settings.',
      sourceText: '打开结算设置。',
    },
    {
      key: '2',
      lang: 'en',
      startUs: 1_950_000,
      endUs: 3_700_000,
      dubDurationUs: 2_050_000,
      wavPath: 'en/2.wav',
      text: 'Check the twenty percent discount here.',
      sourceText: '这里勾选限时八折优惠。',
    },
    {
      key: '3',
      lang: 'en',
      startUs: 3_850_000,
      endUs: 5_850_000,
      dubDurationUs: 2_380_000,
      wavPath: 'en/3.wav',
      text: 'Confirm the total, then click save now.',
      sourceText: '确认金额无误后点击保存。',
    },
    {
      key: '4',
      lang: 'en',
      startUs: 6_000_000,
      endUs: 8_100_000,
      dubDurationUs: 3_650_000,
      wavPath: 'en/4.wav',
      text: 'The system immediately syncs your live inventory across every channel.',
      sourceText: '系统马上同步全渠道库存。',
    },
  ];

  it('compiles green/amber fitted slots into attach_dub_track and isolates red needs_script_trim deterministically', () => {
    const fitPlan = planIsochronousDub(mixedSlots, { guardGapUs: 120_000, targetLufs: -16 });
    const patchA = compileDubFitToTimelinePatch(fitPlan, {
      fps: 24,
      channels: 1,
      sampleRate: 48_000,
      timelineDurationUs: 10_000_000,
      duckOriginalDb: -12,
    });
    const patchB = compileDubFitToTimelinePatch(fitPlan, {
      fps: 24,
      channels: 1,
      sampleRate: 48_000,
      timelineDurationUs: 10_000_000,
      duckOriginalDb: -12,
    });

    // Strict determinism: identical input produces identical JSON byte-for-byte
    expect(JSON.stringify(patchA)).toBe(JSON.stringify(patchB));
    assertCutBridgeTimelinePatchV1Contract(patchA);
    expect(() => validateExportedTimelinePatch(patchA)).not.toThrow();

    expect(patchA.schema).toBe(TIMELINE_PATCH_SCHEMA);
    expect(patchA.baseTimeline.totalFrames).toBe(240);
    expect(patchA.operations).toHaveLength(1);

    const op = patchA.operations[0]!;
    expect(op.language).toBe('en');
    expect(op.trackId).toBe('dub-en');
    expect(op.channels).toBe(1);
    expect(op.channelLayout).toBe('mono');
    expect(op.sampleRate).toBe(48_000);
    expect(op.duckOriginalDb).toBe(-12);

    // Only green (1) + amber (2) fitted cues are attached as playable segments; red cue #4 is never sped up
    expect(op.segments).toHaveLength(3);
    expect(op.segments!.map((s) => s.dialogueId)).toEqual(['1', '2', '3']);
    expect(op.segments![0]!.startTimecode).toBe(formatTimecodeFromUs(200_000, { num: 24, den: 1 }));
    expect(op.segments![0]!.timelineInFrame).toBe(usToFrame(200_000, { num: 24, den: 1 }));
    expect(op.segments![0]!.speed).toBe(1);
    expect(op.segments![1]!.speed).toBeGreaterThan(1.05);
    expect(op.segments![1]!.speed).toBeLessThanOrEqual(1.25);

    // Red cue #4 is cleanly flagged as needs_script_trim with actionable trim advice
    expect(op.metadata.needsScriptTrim).toHaveLength(1);
    expect(op.metadata.needsScriptTrim[0]!.key).toBe('4');
    expect(op.metadata.needsScriptTrim[0]!.action).toBe('needs_script_trim');
    expect(op.metadata.needsScriptTrim[0]!.trimAdvice?.suggestedTrimCount).toBeGreaterThan(0);
    expect(patchA.metadata.totalAttachedSegments).toBe(3);
    expect(patchA.metadata.totalNeedsScriptTrim).toBe(1);
    expect(patchA.metadata.readyForAutoMerge).toBe(false);
  });

  it('compiles multi-language applied FFmpeg Dub Fit execution reports with exact cue WAV paths and speed=1', async () => {
    const root = resolve('examples/course');
    const project = parseProject(JSON.parse(readFileSync(join(root, 'project.json'), 'utf8')));
    const plan = await createPlan(project);
    const slots = extractProjectSlots(project, plan, { root, lang: 'en' });

    mkdirSync('output', { recursive: true });
    const temp = mkdtempSync(resolve('output/patch-test-'));
    try {
      const outDir = join(temp, 'fitted');
      const report = executeDubFit(slots, {
        root,
        outDir,
        timelineDurationUs: project.revisedMaster.durationUs,
      });
      const patch = compileDubFitToTimelinePatch(report, {
        fps: 30,
        mediaBasePath: 'fitted',
      });
      assertCutBridgeTimelinePatchV1Contract(patch);
      expect(patch.metadata.fitMode).toBe('apply');
      expect(patch.operations).toHaveLength(1);
      const op = patch.operations[0]!;
      expect(op.sourcePath).toBe('fitted/en.wav');
      expect(op.segments!.length).toBe(report.summary.rendered);
      // Already rendered cues via FFmpeg atempo have playback speed = 1 on timeline
      for (const seg of op.segments!) {
        expect(seg.speed).toBe(1);
        expect(seg.sourcePath.startsWith('fitted/cues/en/')).toBe(true);
        const relInsideFitted = seg.sourcePath.slice('fitted/'.length);
        expect(existsSync(join(outDir, relInsideFitted))).toBe(true);
      }
      expect(op.metadata.fittedSlots.every((slot) => slot.measuredLufs !== undefined)).toBe(true);
    } finally {
      rmSync(temp, { recursive: true, force: true });
    }
  }, 60_000);

  it('handles an all-red language safely without violating cutbridge attach_dub_track contract', () => {
    const allRed = planIsochronousDub([
      {
        key: '9',
        lang: 'es',
        startUs: 0,
        endUs: 1_000_000,
        dubDurationUs: 2_500_000,
        text: 'Una frase extremadamente larga que no cabe en un solo segundo.',
      },
    ]);
    const patch = compileDubFitToTimelinePatch(allRed, { fps: 25, channels: 2 });
    assertCutBridgeTimelinePatchV1Contract(patch);
    const op = patch.operations[0]!;
    expect(op.segments).toBeUndefined();
    expect(op.muted).toBe(true);
    expect(op.channels).toBe(2);
    expect(op.channelLayout).toBe('stereo');
    expect(op.metadata.needsScriptTrim).toHaveLength(1);
    expect(patch.metadata.readyForAutoMerge).toBe(false);
  });
});
