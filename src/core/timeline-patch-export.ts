/**
 * Deterministic `cutbridge.timeline-patch.v1` Compiler for RevCut Isochronous Dub Fit.
 *
 * Compiles a RevCut `DubFitPlan` or `DubFitExecutionReport` (green/amber fitted dub tracks,
 * exact slot timecodes & frame ranges, channel/sample-rate metadata, and red
 * `needs_script_trim` review flags) into a standards-compliant `cutbridge.timeline-patch.v1`
 * JSON document (`attach_dub_track` atomic operations) consumable directly by
 * `cutbridge patch` or `cutstudio`.
 *
 * 100% browser-safe — zero Node-only imports.
 */
import type { DubFitItem, DubFitPlan, TrimAdvice } from './dub-fit-core.js';

export const TIMELINE_PATCH_SCHEMA = 'cutbridge.timeline-patch.v1' as const;
export const REVCUT_VERSION = '0.5.0';

export interface RationalFps {
  num: number;
  den: number;
  dropFrame?: boolean;
}

export interface CutBridgeDubSegmentSpec {
  id: string;
  name: string;
  sourcePath: string;
  timelineInFrame: number;
  timelineOutFrame: number;
  startSec: number;
  endSec: number;
  startTimecode: string;
  endTimecode: string;
  sourceInFrame: number;
  sourceOutFrame: number;
  sourceInSec: number;
  sourceOutSec: number;
  dialogueId: string;
  speaker?: string;
  volumeDb: number;
  speed: number;
}

export interface NeedsScriptTrimMarker {
  key: string;
  dialogueId: string;
  lang: string;
  status: 'red';
  action: 'needs_script_trim';
  ratio: number;
  startUs: number;
  endUs: number;
  timelineInFrame: number;
  timelineOutFrame: number;
  startTimecode: string;
  endTimecode: string;
  overrunMs: number;
  nextOverlapMs: number;
  text?: string;
  sourceText?: string;
  trimAdvice: TrimAdvice | null;
  warnings: string[];
}

export interface FittedDubSlotMetadata {
  key: string;
  dialogueId: string;
  status: 'green' | 'amber';
  action: 'keep' | 'atempo_fit';
  ratio: number;
  appliedTempo: number;
  atempoFilter: string;
  startUs: number;
  endUs: number;
  timelineInFrame: number;
  timelineOutFrame: number;
  startTimecode: string;
  endTimecode: string;
  sourcePath: string;
  measuredLufs?: number | null;
  measuredTruePeakDb?: number | null;
  clippedSamples?: number;
}

export interface CutBridgeAttachDubTrackOp {
  op: 'attach_dub_track';
  trackId: string;
  name: string;
  language: string;
  kind: 'voiceover' | 'audio';
  sourcePath: string;
  startFrame: number;
  startSec: number;
  startTimecode: string;
  durationFrames: number;
  durationSec: number;
  segments?: CutBridgeDubSegmentSpec[];
  channels: number;
  channelLayout: string;
  sampleRate: number;
  volumeDb: number;
  muted: boolean;
  muteOriginalVoiceover?: boolean;
  duckOriginalDb?: number;
  metadata: {
    revcutSchema: 'revcut.dub-fit.v1';
    fitMode: 'plan' | 'apply';
    targetLufs: number;
    targetTruePeakDb: number;
    guardGapMs: number;
    summary: {
      total: number;
      attached: number;
      green: number;
      amber: number;
      red: number;
      needsScriptTrim: number;
      collisionsAfter: number;
    };
    fittedSlots: FittedDubSlotMetadata[];
    needsScriptTrim: NeedsScriptTrimMarker[];
  };
  reason: string;
}

export interface CutBridgeTimelinePatchV1 {
  schema: typeof TIMELINE_PATCH_SCHEMA;
  patchId: string;
  description: string;
  source: 'revcut';
  baseTimeline: {
    name: string;
    totalFrames: number;
    fps: RationalFps;
  };
  operations: CutBridgeAttachDubTrackOp[];
  metadata: {
    generator: 'revcut';
    revcutVersion: string;
    dubFitSchema: 'revcut.dub-fit.v1';
    fitMode: 'plan' | 'apply';
    languages: string[];
    totalAttachedSegments: number;
    totalNeedsScriptTrim: number;
    needsScriptTrim: NeedsScriptTrimMarker[];
    readyForAutoMerge: boolean;
  };
}

/** Minimal structural shape shared by DubFitPlan and DubFitExecutionReport (browser-safe). */
export interface DubFitPatchItemInput extends DubFitItem {
  rendered?: boolean;
  outputWav?: string;
  outputDurationUs?: number;
  loudness?: {
    targetLufs: number;
    measuredLufs: number | null;
    measuredTruePeakDb: number | null;
    peakSample?: number;
    clippedSamples?: number;
  };
}

export interface DubFitPatchTrackInput {
  lang: string;
  stemWav: string;
  frames?: number;
  durationUs?: number;
  sampleRate?: number;
  mix?: {
    channels?: number;
    path?: string;
  };
}

export interface DubFitPatchSource {
  schema: 'revcut.dub-fit.v1';
  mode?: 'plan' | 'apply';
  options: DubFitPlan['options'];
  summary: DubFitPlan['summary'];
  tracks?: DubFitPatchTrackInput[];
  items: DubFitPatchItemInput[];
}

export interface TimelinePatchExportOptions {
  /** Optional language filter; exports all languages present in the fit plan when omitted */
  lang?: string;
  /** Timeline frame rate (number like 24/25/30/60 or rational { num, den }) */
  fps?: number | RationalFps;
  /** Audio channel count (1 = mono, 2 = stereo, 6 = 5.1). Defaults to 1 (or 2 when stereo mix is present). */
  channels?: number;
  /** Explicit channel layout label (defaults from channels: mono / stereo / 5.1) */
  channelLayout?: string;
  /** Audio sample rate in Hz (default 48000) */
  sampleRate?: number;
  /** Track kind in CutBridge IR (default "voiceover") */
  kind?: 'voiceover' | 'audio';
  /** Base timeline name metadata */
  timelineName?: string;
  /** Total timeline duration in microseconds (falls back to track duration or max cue endUs) */
  timelineDurationUs?: number;
  /** Optional path prefix prepended to relative cue/stem paths */
  mediaBasePath?: string;
  /** Mute original voiceover track(s) on attach */
  muteOriginalVoiceover?: boolean;
  /** Duck original audio/voiceover track(s) by dB (e.g. -12) */
  duckOriginalDb?: number;
  /** Optional speaker label attached to segments */
  speaker?: string;
  /** Optional per-language stem path map */
  stemPaths?: Record<string, string>;
}

const round3 = (n: number) => Math.round(n * 1000) / 1000;
const round6 = (n: number) => Math.round(n * 1_000_000) / 1_000_000;

export function normalizeRationalFps(input?: number | RationalFps): RationalFps {
  if (input === undefined) return { num: 24, den: 1 };
  if (typeof input === 'number') {
    if (!Number.isFinite(input) || input <= 0 || input > 240)
      throw new Error('Timeline fps must be a positive number up to 240.');
    if (Math.abs(input - 23.976) < 0.005) return { num: 24000, den: 1001 };
    if (Math.abs(input - 29.97) < 0.005) return { num: 30000, den: 1001, dropFrame: true };
    if (Math.abs(input - 59.94) < 0.005) return { num: 60000, den: 1001, dropFrame: true };
    const rounded = Math.round(input);
    if (Math.abs(input - rounded) < 1e-6) return { num: rounded, den: 1 };
    return { num: Math.round(input * 1000), den: 1000 };
  }
  if (
    !Number.isInteger(input.num) ||
    input.num <= 0 ||
    !Number.isInteger(input.den) ||
    input.den <= 0
  )
    throw new Error('Rational fps requires positive integers num and den.');
  return {
    num: input.num,
    den: input.den,
    ...(input.dropFrame ? { dropFrame: true } : {}),
  };
}

export function usToFrame(us: number, fps: RationalFps = { num: 24, den: 1 }): number {
  const safeUs = Math.max(0, Number.isFinite(us) ? us : 0);
  return Math.round((safeUs / 1_000_000) * (fps.num / fps.den));
}

export function formatTimecodeFromFrames(frames: number, fps: RationalFps = { num: 24, den: 1 }): string {
  const nominalFps = Math.max(1, Math.round(fps.num / fps.den));
  const safeFrames = Math.max(0, Math.round(frames));
  const ff = safeFrames % nominalFps;
  const totalSec = Math.floor(safeFrames / nominalFps);
  const ss = totalSec % 60;
  const totalMin = Math.floor(totalSec / 60);
  const mm = totalMin % 60;
  const hh = Math.floor(totalMin / 60);
  const pad = (v: number) => String(v).padStart(2, '0');
  const sep = fps.dropFrame ? ';' : ':';
  return `${pad(hh)}:${pad(mm)}:${pad(ss)}${sep}${pad(ff)}`;
}

export function formatTimecodeFromUs(us: number, fps: RationalFps = { num: 24, den: 1 }): string {
  return formatTimecodeFromFrames(usToFrame(us, fps), fps);
}

function joinMediaPath(base: string | undefined, rel: string): string {
  const cleanRel = rel.replaceAll('\\', '/').replace(/^\.\//, '');
  if (!base) return cleanRel;
  const cleanBase = base.replaceAll('\\', '/').replace(/\/+$/, '');
  if (!cleanBase || cleanRel.startsWith(cleanBase + '/') || cleanRel.startsWith('/')) return cleanRel;
  return `${cleanBase}/${cleanRel}`;
}

function slugLang(lang: string): string {
  return lang.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-') || 'dub';
}

function resolveChannelLayout(channels: number, explicit?: string): string {
  if (explicit && explicit.trim()) return explicit.trim();
  if (channels >= 6) return '5.1';
  if (channels === 2) return 'stereo';
  return 'mono';
}

function deterministicHashHex(text: string): string {
  // Deterministic FNV-1a 32-bit hex digest (browser-safe, zero Node crypto dependency)
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, '0');
}

/**
 * Compile a RevCut Isochronous Dub Fit plan or applied execution report into a standard
 * `cutbridge.timeline-patch.v1` JSON document containing `attach_dub_track` operations.
 */
export function compileDubFitToTimelinePatch(
  source: DubFitPatchSource,
  options: TimelinePatchExportOptions = {},
): CutBridgeTimelinePatchV1 {
  if (!source || source.schema !== 'revcut.dub-fit.v1' || !Array.isArray(source.items)) {
    throw new Error('Expected a valid revcut.dub-fit.v1 plan or fit report.');
  }

  const fps = normalizeRationalFps(options.fps);
  const fitMode: 'plan' | 'apply' = source.mode === 'apply' ? 'apply' : 'plan';
  const kind: 'voiceover' | 'audio' = options.kind === 'audio' ? 'audio' : 'voiceover';
  const sampleRate = options.sampleRate ?? 48_000;
  if (!Number.isInteger(sampleRate) || sampleRate < 8000 || sampleRate > 192000) {
    throw new Error('sampleRate must be an integer between 8000 and 192000 Hz.');
  }
  if (options.channels !== undefined && (!Number.isInteger(options.channels) || options.channels < 1 || options.channels > 8)) {
    throw new Error('channels must be an integer between 1 and 8.');
  }

  const filteredItems = options.lang
    ? source.items.filter((item) => item.lang.toLowerCase() === options.lang!.trim().toLowerCase())
    : source.items;
  if (!filteredItems.length) {
    throw new Error(
      options.lang
        ? `No dub-fit slots found for language "${options.lang}".`
        : 'Cannot compile a timeline patch from an empty dub-fit plan.',
    );
  }

  const trackByLang = new Map<string, DubFitPatchTrackInput>();
  for (const track of source.tracks ?? []) {
    trackByLang.set(track.lang, track);
  }

  const byLang = new Map<string, DubFitPatchItemInput[]>();
  for (const item of filteredItems) {
    const list = byLang.get(item.lang) ?? [];
    list.push(item);
    byLang.set(item.lang, list);
  }

  const languages = [...byLang.keys()].sort();
  const maxItemEndUs = filteredItems.reduce(
    (acc, item) => Math.max(acc, item.endUs, item.status === 'red' ? item.endUs : item.fittedEndUs),
    0,
  );
  const maxTrackDurationUs = [...trackByLang.values()].reduce(
    (acc, tr) => Math.max(acc, tr.durationUs ?? 0),
    0,
  );
  const timelineDurationUs = Math.max(
    1_000_000 / Math.max(1, fps.num / fps.den),
    options.timelineDurationUs ?? 0,
    maxTrackDurationUs,
    maxItemEndUs,
  );
  const totalFrames = Math.max(1, usToFrame(timelineDurationUs, fps));
  const timelineDurationSec = round3(timelineDurationUs / 1_000_000);
  const timelineName = options.timelineName?.trim() || 'RevCut Isochronous Dub Fit Timeline';

  const operations: CutBridgeAttachDubTrackOp[] = [];
  const allNeedsTrim: NeedsScriptTrimMarker[] = [];
  let totalAttachedSegments = 0;

  for (const lang of languages) {
    const langItems = [...(byLang.get(lang) ?? [])].sort(
      (a, b) => a.startUs - b.startUs || a.key.localeCompare(b.key),
    );
    const trackInfo = trackByLang.get(lang);
    const langSlug = slugLang(lang);
    const trackId = `dub-${langSlug}`;
    const trackSampleRate = options.sampleRate ?? trackInfo?.sampleRate ?? sampleRate;
    const channels = options.channels ?? trackInfo?.mix?.channels ?? 1;
    const channelLayout = resolveChannelLayout(channels, options.channelLayout);

    const stemSourcePath = joinMediaPath(
      options.mediaBasePath,
      options.stemPaths?.[lang] ?? trackInfo?.stemWav ?? `dub-fit/${langSlug}.wav`,
    );

    const segments: CutBridgeDubSegmentSpec[] = [];
    const fittedSlots: FittedDubSlotMetadata[] = [];
    const needsScriptTrim: NeedsScriptTrimMarker[] = [];

    for (const item of langItems) {
      const inFrame = usToFrame(item.startUs, fps);
      const rawOutFrame = usToFrame(item.endUs, fps);
      const outFrame = Math.max(inFrame + 1, rawOutFrame);
      const startSec = round6(item.startUs / 1_000_000);
      const endSec = round6(Math.max(item.startUs + 1000, item.endUs) / 1_000_000);
      const startTimecode = formatTimecodeFromFrames(inFrame, fps);
      const endTimecode = formatTimecodeFromFrames(outFrame, fps);

      if (item.status === 'red') {
        const marker: NeedsScriptTrimMarker = {
          key: item.key,
          dialogueId: item.key,
          lang: item.lang,
          status: 'red',
          action: 'needs_script_trim',
          ratio: round6(item.ratio),
          startUs: item.startUs,
          endUs: item.endUs,
          timelineInFrame: inFrame,
          timelineOutFrame: outFrame,
          startTimecode,
          endTimecode,
          overrunMs: item.overrunMs,
          nextOverlapMs: item.nextOverlapMs,
          ...(item.text !== undefined ? { text: item.text } : {}),
          ...(item.sourceText !== undefined ? { sourceText: item.sourceText } : {}),
          trimAdvice: item.trimAdvice,
          warnings: [...item.warnings],
        };
        needsScriptTrim.push(marker);
        allNeedsTrim.push(marker);
        continue;
      }

      const fittedDurationUs = Math.max(1000, item.outputDurationUs ?? item.fittedDurationUs ?? item.slotDurationUs);
      const segDurationFrames = Math.max(1, outFrame - inFrame);
      const segPath = joinMediaPath(
        options.mediaBasePath,
        item.outputWav ?? item.wavPath ?? `dub-fit/cues/${langSlug}/${item.key}.wav`,
      );
      const appliedTempo = round6(item.appliedTempo ?? 1);
      // When already rendered in `apply` mode, outputWav is already atempo-fitted to slot duration (speed = 1).
      const playbackSpeed = item.rendered && item.outputWav ? 1 : appliedTempo;

      segments.push({
        id: `${trackId}-cue-${item.key}`,
        name: `Dub ${lang} #${item.key} (${item.status === 'amber' ? `${appliedTempo.toFixed(2)}x fit` : 'keep'})`,
        sourcePath: segPath,
        timelineInFrame: inFrame,
        timelineOutFrame: outFrame,
        startSec,
        endSec,
        startTimecode,
        endTimecode,
        sourceInFrame: 0,
        sourceOutFrame: segDurationFrames,
        sourceInSec: 0,
        sourceOutSec: round6(fittedDurationUs / 1_000_000),
        dialogueId: item.key,
        ...(options.speaker ? { speaker: options.speaker } : {}),
        volumeDb: 0,
        speed: playbackSpeed,
      });

      fittedSlots.push({
        key: item.key,
        dialogueId: item.key,
        status: item.status,
        action: item.action === 'atempo_fit' ? 'atempo_fit' : 'keep',
        ratio: round6(item.ratio),
        appliedTempo,
        atempoFilter: item.atempoFilter,
        startUs: item.startUs,
        endUs: item.endUs,
        timelineInFrame: inFrame,
        timelineOutFrame: outFrame,
        startTimecode,
        endTimecode,
        sourcePath: segPath,
        ...(item.loudness
          ? {
              measuredLufs: item.loudness.measuredLufs,
              measuredTruePeakDb: item.loudness.measuredTruePeakDb,
              clippedSamples: item.loudness.clippedSamples,
            }
          : {}),
      });
    }

    totalAttachedSegments += segments.length;

    const greenCount = langItems.filter((i) => i.status === 'green').length;
    const amberCount = langItems.filter((i) => i.status === 'amber').length;
    const redCount = needsScriptTrim.length;
    const collisionsAfter = langItems.filter((i) => i.fittedCollidesNext).length;

    const trackDurUs = trackInfo?.durationUs ?? timelineDurationUs;
    const trackDurFrames = Math.max(1, usToFrame(trackDurUs, fps));

    operations.push({
      op: 'attach_dub_track',
      trackId,
      name: `RevCut Dub Fit · ${lang}`,
      language: lang,
      kind,
      sourcePath: stemSourcePath,
      startFrame: 0,
      startSec: 0,
      startTimecode: formatTimecodeFromFrames(0, fps),
      durationFrames: trackDurFrames,
      durationSec: round3(trackDurUs / 1_000_000),
      ...(segments.length > 0 ? { segments } : {}),
      channels,
      channelLayout,
      sampleRate: trackSampleRate,
      volumeDb: 0,
      muted: segments.length === 0,
      ...(options.muteOriginalVoiceover !== undefined
        ? { muteOriginalVoiceover: options.muteOriginalVoiceover }
        : {}),
      ...(options.duckOriginalDb !== undefined ? { duckOriginalDb: options.duckOriginalDb } : {}),
      metadata: {
        revcutSchema: 'revcut.dub-fit.v1',
        fitMode,
        targetLufs: source.options.targetLufs,
        targetTruePeakDb: source.options.targetTruePeakDb,
        guardGapMs: round3(source.options.guardGapUs / 1000),
        summary: {
          total: langItems.length,
          attached: segments.length,
          green: greenCount,
          amber: amberCount,
          red: redCount,
          needsScriptTrim: redCount,
          collisionsAfter,
        },
        fittedSlots,
        needsScriptTrim,
      },
      reason:
        redCount > 0
          ? `Attach RevCut ${lang} Isochronous Dub Fit track (${segments.length} green/amber fitted slots at ${source.options.targetLufs} LUFS; ${redCount} red slot(s) flagged needs_script_trim).`
          : `Attach RevCut ${lang} Isochronous Dub Fit track (${segments.length} green/amber fitted slots at ${source.options.targetLufs} LUFS, 0 pending trims).`,
    });
  }

  const fingerprint = deterministicHashHex(
    JSON.stringify({
      languages,
      fps,
      totalFrames,
      ops: operations.map((o) => ({
        trackId: o.trackId,
        segs: o.segments?.map((s) => [s.dialogueId, s.timelineInFrame, s.timelineOutFrame, s.speed]) ?? [],
        red: o.metadata.needsScriptTrim.map((r) => [r.dialogueId, r.ratio]),
      })),
    }),
  );

  const patch: CutBridgeTimelinePatchV1 = {
    schema: TIMELINE_PATCH_SCHEMA,
    patchId: `revcut-dub-fit-${languages.join('-')}-${fingerprint}`,
    description: `RevCut Isochronous Dub Fit patch for ${languages.join(', ')} (${totalAttachedSegments} fitted slot(s), ${allNeedsTrim.length} needs_script_trim, ${timelineDurationSec}s @ ${fps.num}/${fps.den}fps).`,
    source: 'revcut',
    baseTimeline: {
      name: timelineName,
      totalFrames,
      fps,
    },
    operations,
    metadata: {
      generator: 'revcut',
      revcutVersion: REVCUT_VERSION,
      dubFitSchema: 'revcut.dub-fit.v1',
      fitMode,
      languages,
      totalAttachedSegments,
      totalNeedsScriptTrim: allNeedsTrim.length,
      needsScriptTrim: allNeedsTrim,
      readyForAutoMerge: allNeedsTrim.length === 0,
    },
  };

  validateExportedTimelinePatch(patch);
  return patch;
}

/**
 * Strict runtime contract assertion aligned with `cutbridge.timeline-patch.v1`
 * (`validateTimelinePatch` & `attach_dub_track` executor).
 */
export function validateExportedTimelinePatch(patch: CutBridgeTimelinePatchV1): void {
  if (patch.schema !== TIMELINE_PATCH_SCHEMA) {
    throw new Error(`Invalid timeline patch schema: ${String(patch.schema)}`);
  }
  if (!Array.isArray(patch.operations) || patch.operations.length === 0) {
    throw new Error('Timeline patch must contain at least one attach_dub_track operation.');
  }
  for (let i = 0; i < patch.operations.length; i++) {
    const op = patch.operations[i]!;
    if (op.op !== 'attach_dub_track') {
      throw new Error(`Operation #${i} must be attach_dub_track.`);
    }
    if (!op.language || !op.language.trim()) {
      throw new Error(`Operation #${i} requires non-empty language.`);
    }
    const hasSingle = typeof op.sourcePath === 'string' && op.sourcePath.trim().length > 0;
    const hasSegs = Array.isArray(op.segments) && op.segments.length > 0;
    if (!hasSingle && !hasSegs) {
      throw new Error(`Operation #${i} requires either sourcePath or non-empty segments.`);
    }
    if (op.segments) {
      for (let si = 0; si < op.segments.length; si++) {
        const seg = op.segments[si]!;
        if (!(seg.timelineOutFrame > seg.timelineInFrame)) {
          throw new Error(`Operation #${i} segment #${si} must have timelineOutFrame > timelineInFrame.`);
        }
        if (!(seg.endSec > seg.startSec)) {
          throw new Error(`Operation #${i} segment #${si} must have endSec > startSec.`);
        }
      }
    }
  }
}
