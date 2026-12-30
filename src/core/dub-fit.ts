import { spawnSync } from 'node:child_process';
import {
  closeSync,
  copyFileSync,
  existsSync,
  linkSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  renameSync,
  rmSync,
  writeFileSync,
  writeSync,
} from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import type { Plan, Project, Resolved } from '../spec/types.js';
import { usable } from './merge.js';
import { normalizeBed, processMix } from './mix.js';
import { durationUs, frame, RATE } from './time.js';
import { decode, readInside, readPcm, sha256, wavHeader } from './wav.js';
import {
  computeAtempoChain,
  DEFAULT_LRA,
  DEFAULT_MAX_TEMPO,
  DEFAULT_MIN_TEMPO,
  DEFAULT_TARGET_LUFS,
  DEFAULT_TRUE_PEAK_DB,
  formatAtempoFilter,
  planIsochronousDub,
  type DubFitItem,
  type DubFitOptions,
  type DubFitPlan,
  type DubFitSlotInput,
} from './dub-fit-core.js';

export * from './dub-fit-core.js';

export interface LoudnessMeasurement {
  inputI: number;
  inputTp: number;
  inputLra: number;
  inputThresh: number;
  targetOffset: number;
  silent: boolean;
}

export interface RenderedCueAudio {
  wav: Buffer;
  pcm: Buffer;
  frames: number;
  durationUs: number;
  sampleRate: number;
  appliedTempo: number;
  atempoChain: number[];
  atempoFilter: string;
  targetLufs: number;
  measuredLufs: number | null;
  measuredTruePeakDb: number | null;
  peakSample: number;
  clippedSamples: number;
  paddedFrames: number;
  sha256: string;
}

export interface DubFitExecutionItem extends DubFitItem {
  rendered: boolean;
  skippedReason?: string;
  outputWav?: string;
  outputFrames?: number;
  outputDurationUs?: number;
  outputSha256?: string;
  loudness?: {
    targetLufs: number;
    measuredLufs: number | null;
    measuredTruePeakDb: number | null;
    peakSample: number;
    clippedSamples: number;
  };
}

export interface DubFitTrackOutput {
  lang: string;
  stemWav: string;
  frames: number;
  durationUs: number;
  sampleRate: number;
  sha256: string;
  renderedCues: number;
  skippedRedCues: number;
  mix?: ReturnType<typeof processMix>;
}

export interface DubFitExecutionReport {
  schema: 'revcut.dub-fit.v1';
  mode: 'plan' | 'apply';
  options: DubFitPlan['options'];
  summary: DubFitPlan['summary'] & {
    rendered: number;
    skippedRed: number;
    skippedWithoutWav: number;
  };
  tracks: DubFitTrackOutput[];
  items: DubFitExecutionItem[];
}

export interface ExecuteDubFitOptions {
  root: string;
  outDir: string;
  timelineDurationUs?: number;
  meTrack?: string;
  fitOptions?: DubFitOptions;
}

function safeSegment(value: string, label: string): string {
  if (!value || value === '.' || value === '..' || /[\\/\0]/.test(value))
    throw new Error(`Invalid ${label} identifier: ${value}`);
  return value;
}

function runFfmpeg(args: string[], input?: Buffer): { stdout: Buffer; stderr: string } {
  const result = spawnSync('ffmpeg', args, {
    input,
    windowsHide: true,
    maxBuffer: 256 * 1024 * 1024,
    timeout: 120_000,
  });
  if (result.error) throw new Error('ffmpeg unavailable or failed: ' + result.error.message);
  const stderr = result.stderr.toString('utf8');
  if (result.status !== 0) throw new Error('ffmpeg failed: ' + stderr.trim());
  return { stdout: result.stdout, stderr };
}

function parseLoudnormJson(stderr: string): LoudnessMeasurement {
  const matches = stderr.match(/\{[\s\S]*?"input_i"[\s\S]*?\}/g);
  const raw = matches?.at(-1);
  if (!raw) throw new Error('Could not parse FFmpeg loudnorm measurement JSON.');
  const data = JSON.parse(raw) as Record<string, string>;
  const num = (key: string) => Number(data[key]);
  const inputI = num('input_i');
  const inputTp = num('input_tp');
  const inputLra = num('input_lra');
  const inputThresh = num('input_thresh');
  const targetOffset = num('target_offset');
  const silent = !Number.isFinite(inputI) || inputI <= -70;
  return { inputI, inputTp, inputLra, inputThresh, targetOffset, silent };
}

function wrapMono48kWav(pcm: Buffer): Buffer {
  const frames = Math.floor(pcm.length / 2);
  if (frames < 1) throw new Error('Rendered PCM buffer is empty.');
  return Buffer.concat([wavHeader(frames, 1), pcm.subarray(0, frames * 2)]);
}

function inspectPcmPeaks(pcm: Buffer) {
  let peakSample = 0;
  let clippedSamples = 0;
  for (let offset = 0; offset + 1 < pcm.length; offset += 2) {
    const sample = Math.abs(pcm.readInt16LE(offset));
    if (sample > peakSample) peakSample = sample;
    if (sample >= 32767) clippedSamples++;
  }
  return { peakSample, clippedSamples };
}

function applyTailFadeOut(pcm: Buffer, fadeFrames: number): Buffer {
  const totalFrames = Math.floor(pcm.length / 2);
  const count = Math.min(fadeFrames, totalFrames);
  if (count <= 1) return pcm;
  const out = Buffer.from(pcm);
  const start = totalFrames - count;
  for (let i = 0; i < count; i++) {
    const gain = (count - 1 - i) / (count - 1);
    const offset = (start + i) * 2;
    out.writeInt16LE(Math.round(out.readInt16LE(offset) * gain), offset);
  }
  return out;
}

/**
 * Measure integrated loudness (LUFS) and true peak (dBTP) of a WAV buffer using FFmpeg EBU R128.
 */
export function measureLoudness(
  wavBytes: Buffer,
  options: { targetLufs?: number; targetTruePeakDb?: number; targetLra?: number } = {},
): LoudnessMeasurement {
  const targetLufs = options.targetLufs ?? DEFAULT_TARGET_LUFS;
  const targetTruePeakDb = options.targetTruePeakDb ?? DEFAULT_TRUE_PEAK_DB;
  const targetLra = options.targetLra ?? DEFAULT_LRA;
  const filter = `loudnorm=I=${targetLufs}:TP=${targetTruePeakDb}:LRA=${targetLra}:print_format=json`;
  const { stderr } = runFfmpeg(
    [
      '-hide_banner',
      '-nostdin',
      '-protocol_whitelist',
      'pipe',
      '-f',
      'wav',
      '-i',
      'pipe:0',
      '-af',
      filter,
      '-f',
      'null',
      '-',
    ],
    wavBytes,
  );
  return parseLoudnormJson(stderr);
}

function runAtempoPcm(wavBytes: Buffer, filter: string): Buffer {
  const { stdout } = runFfmpeg(
    [
      '-v',
      'error',
      '-nostdin',
      '-protocol_whitelist',
      'pipe',
      '-f',
      'wav',
      '-i',
      'pipe:0',
      '-map',
      '0:a:0',
      '-af',
      `${filter},aresample=${RATE}`,
      '-ac',
      '1',
      '-ar',
      String(RATE),
      '-f',
      's16le',
      'pipe:1',
    ],
    wavBytes,
  );
  return stdout;
}

function runTwoPassLoudnormPcm(
  wavBytes: Buffer,
  targetLufs: number,
  targetTruePeakDb: number,
  targetLra: number,
): { pcm: Buffer; measured: LoudnessMeasurement } {
  const pass1 = measureLoudness(wavBytes, { targetLufs, targetTruePeakDb, targetLra });
  if (pass1.silent) {
    return { pcm: decode(wavBytes), measured: pass1 };
  }
  const linearPossible =
    Number.isFinite(pass1.inputTp) &&
    Number.isFinite(pass1.inputLra) &&
    Number.isFinite(pass1.inputThresh) &&
    Number.isFinite(pass1.targetOffset);
  const filter = linearPossible
    ? [
        `loudnorm=I=${targetLufs}:TP=${targetTruePeakDb}:LRA=${targetLra}`,
        `measured_I=${pass1.inputI.toFixed(2)}`,
        `measured_TP=${pass1.inputTp.toFixed(2)}`,
        `measured_LRA=${pass1.inputLra.toFixed(2)}`,
        `measured_thresh=${pass1.inputThresh.toFixed(2)}`,
        `offset=${pass1.targetOffset.toFixed(2)}`,
        'linear=true:print_format=json',
      ].join(':')
    : `loudnorm=I=${targetLufs}:TP=${targetTruePeakDb}:LRA=${targetLra}:print_format=json`;
  const { stdout } = runFfmpeg(
    [
      '-hide_banner',
      '-nostdin',
      '-protocol_whitelist',
      'pipe',
      '-f',
      'wav',
      '-i',
      'pipe:0',
      '-map',
      '0:a:0',
      '-af',
      `${filter},aresample=${RATE}`,
      '-ac',
      '1',
      '-ar',
      String(RATE),
      '-f',
      's16le',
      'pipe:1',
    ],
    wavBytes,
  );
  const measured = measureLoudness(wrapMono48kWav(stdout), {
    targetLufs,
    targetTruePeakDb,
    targetLra,
  });
  return { pcm: stdout, measured };
}

/**
 * Render one green/amber dub cue via FFmpeg pitch-preserving atempo + two-pass -16 LUFS loudnorm
 * + exact trailing silence padding so the output WAV matches the source speech slot frame-for-frame.
 */
export function renderFittedCue(
  wavBytes: Buffer,
  item: DubFitItem,
  options: {
    targetLufs?: number;
    targetTruePeakDb?: number;
    targetLra?: number;
    minTempo?: number;
    maxTempo?: number;
  } = {},
): RenderedCueAudio {
  if (item.status === 'red' || item.action === 'needs_script_trim') {
    throw new Error(
      `Refusing to speed up red cue ${item.lang}/${item.key} (ratio ${item.ratio.toFixed(2)}x): script trim required.`,
    );
  }
  const slotFrames = frame(item.slotDurationUs);
  if (slotFrames < 1) throw new Error(`Invalid empty slot for ${item.lang}/${item.key}`);

  const targetLufs = options.targetLufs ?? item.targetLufs ?? DEFAULT_TARGET_LUFS;
  const targetTruePeakDb = options.targetTruePeakDb ?? DEFAULT_TRUE_PEAK_DB;
  const targetLra = options.targetLra ?? DEFAULT_LRA;
  const minTempo = options.minTempo ?? DEFAULT_MIN_TEMPO;
  const maxTempo = options.maxTempo ?? DEFAULT_MAX_TEMPO;

  // Step 1: Decode to 48 kHz mono 16-bit PCM or run pitch-preserving atempo chain.
  let appliedTempo = item.appliedTempo ?? 1;
  let atempoChain = [...item.atempoChain];
  let atempoFilter = item.atempoFilter;
  let voicePcm: Buffer;

  if (atempoChain.length > 0 && atempoFilter) {
    voicePcm = runAtempoPcm(wavBytes, atempoFilter);
    const actualFrames = Math.floor(voicePcm.length / 2);
    // Compensate tiny WSOLA overlap overhang within maxTempo so trailing syllables are never clipped.
    if (actualFrames > slotFrames && actualFrames <= Math.round(slotFrames * 1.04)) {
      const refined = Math.min(maxTempo, appliedTempo * (actualFrames / slotFrames) * 1.004);
      if (refined > appliedTempo + 1e-4) {
        const refinedChain = computeAtempoChain(refined, {
          min: minTempo,
          max: maxTempo,
          allowMultiStage: true,
        });
        const refinedFilter = formatAtempoFilter(refinedChain);
        if (refinedFilter) {
          appliedTempo = Math.round(refined * 1_000_000) / 1_000_000;
          atempoChain = refinedChain;
          atempoFilter = refinedFilter;
          voicePcm = runAtempoPcm(wavBytes, atempoFilter);
        }
      }
    }
  } else {
    voicePcm = decode(wavBytes);
  }

  // Step 2: Two-pass EBU R128 loudness normalization to -16 LUFS (TP <= -1.5 dBTP) on the spoken region.
  const { pcm: normalizedPcm, measured } = runTwoPassLoudnormPcm(
    wrapMono48kWav(voicePcm),
    targetLufs,
    targetTruePeakDb,
    targetLra,
  );

  // Step 3: Exact frame-accurate fit into slotFrames (pad silence if shorter, smooth micro-fade if 1-2ms over).
  const normFrames = Math.floor(normalizedPcm.length / 2);
  let fittedPcm: Buffer;
  let paddedFrames = 0;
  if (normFrames <= slotFrames) {
    paddedFrames = slotFrames - normFrames;
    fittedPcm = Buffer.alloc(slotFrames * 2);
    normalizedPcm.copy(fittedPcm, 0, 0, normFrames * 2);
  } else {
    // Only tiny filter tail overhang remains; apply a 10 ms smooth fade-out to prevent click/pop.
    fittedPcm = applyTailFadeOut(normalizedPcm.subarray(0, slotFrames * 2), Math.min(480, slotFrames));
  }

  const wav = Buffer.concat([wavHeader(slotFrames, 1), fittedPcm]);
  const { peakSample, clippedSamples } = inspectPcmPeaks(fittedPcm);

  return {
    wav,
    pcm: fittedPcm,
    frames: slotFrames,
    durationUs: durationUs(slotFrames, RATE),
    sampleRate: RATE,
    appliedTempo,
    atempoChain,
    atempoFilter,
    targetLufs,
    measuredLufs: measured.silent ? null : Math.round(measured.inputI * 100) / 100,
    measuredTruePeakDb: measured.silent ? null : Math.round(measured.inputTp * 100) / 100,
    peakSample,
    clippedSamples,
    paddedFrames,
    sha256: sha256(wav),
  };
}

/**
 * Extract speech slots and current localized dub takes from a RevCut Project (and optional Plan).
 */
export function extractProjectSlots(
  project: Project,
  plan?: Plan,
  options: { root?: string; lang?: string } = {},
): DubFitSlotInput[] {
  const languages = Object.keys(project.localizedTracks)
    .sort()
    .filter((code) => !options.lang || code === options.lang);
  if (options.lang && !languages.length) throw new Error('Unknown language: ' + options.lang);

  const slots: DubFitSlotInput[] = [];
  if (plan) {
    const decisionMap = new Map(
      (plan.confirmation?.decisions ?? []).map((d) => [d.lang + '/' + d.key, d]),
    );
    for (const lang of languages) {
      const entries = plan.entries
        .filter((e) => e.lang === lang && e.action !== 'ORPHAN_ARCHIVED' && e.window)
        .sort((a, b) => a.window!.startUs - b.window!.startUs);
      for (let i = 0; i < entries.length; i++) {
        const entry = entries[i]!;
        const next = entries[i + 1];
        const decision = decisionMap.get(lang + '/' + entry.key);
        const window = decision?.window ?? entry.window!;
        const nextStartUs = next
          ? (decisionMap.get(lang + '/' + next.key)?.window?.startUs ?? next.window!.startUs)
          : undefined;
        const candidate = decision?.baseKey
          ? entry.evidence.candidates.find((c) => c.cue.key === decision.baseKey)?.asset
          : entry.evidence.candidates[0]?.asset;
        const asset = decision?.replacement ?? candidate ?? null;
        let dubDurationUs = asset?.wav?.durationUs;
        let durationSource: DubFitSlotInput['durationSource'] = asset?.wav ? 'wav' : undefined;
        if (options.root && asset?.wav?.path) {
          const measured = readPcm(readInside(options.root, asset.wav.path)).durationUs;
          dubDurationUs = measured;
          durationSource = 'wav';
        }
        const text = asset?.translation ?? entry.evidence.target?.text;
        slots.push({
          key: entry.key,
          lang,
          startUs: window.startUs,
          endUs: window.endUs,
          ...(nextStartUs !== undefined ? { nextStartUs } : {}),
          ...(dubDurationUs !== undefined ? { dubDurationUs } : {}),
          ...(durationSource !== undefined ? { durationSource } : {}),
          ...(asset?.wav?.path !== undefined ? { wavPath: asset.wav.path } : {}),
          ...(text !== undefined ? { text } : {}),
          ...(entry.evidence.target?.text !== undefined
            ? { sourceText: entry.evidence.target.text }
            : {}),
          lockedByHuman: Boolean(asset?.lockedByHuman ?? entry.approvals.lockedByHuman),
        });
      }
    }
    return slots;
  }

  const cues = [...project.revisedMaster.cues].sort((a, b) => a.startUs - b.startUs);
  for (const lang of languages) {
    const assets = new Map(project.localizedTracks[lang]!.map((a) => [a.baseKey, a]));
    for (let i = 0; i < cues.length; i++) {
      const cue = cues[i]!;
      const win = usable(cue);
      const next = cues[i + 1];
      const nextStartUs = next ? usable(next).startUs : undefined;
      const asset = assets.get(cue.key);
      let dubDurationUs = asset?.wav?.durationUs;
      let durationSource: DubFitSlotInput['durationSource'] = asset?.wav ? 'wav' : undefined;
      if (options.root && asset?.wav?.path) {
        dubDurationUs = readPcm(readInside(options.root, asset.wav.path)).durationUs;
        durationSource = 'wav';
      }
      const text = asset?.translation ?? cue.text;
      slots.push({
        key: cue.key,
        lang,
        startUs: win.startUs,
        endUs: win.endUs,
        ...(nextStartUs !== undefined ? { nextStartUs } : {}),
        ...(dubDurationUs !== undefined ? { dubDurationUs } : {}),
        ...(durationSource !== undefined ? { durationSource } : {}),
        ...(asset?.wav?.path !== undefined ? { wavPath: asset.wav.path } : {}),
        text,
        sourceText: cue.text,
        lockedByHuman: Boolean(asset?.lockedByHuman),
      });
    }
  }
  return slots;
}

/**
 * Extract read-only dub-fit slots directly from a RevCut Plan (used by the MCP server).
 */
export function extractSlotsFromPlan(plan: Plan, lang?: string): DubFitSlotInput[] {
  const decisionMap = new Map(
    (plan.confirmation?.decisions ?? []).map((d) => [d.lang + '/' + d.key, d]),
  );
  const langs = [...new Set(plan.entries.map((e) => e.lang))]
    .sort()
    .filter((code) => !lang || code === lang);
  if (lang && !langs.length) throw new Error('Unknown language in plan: ' + lang);

  const slots: DubFitSlotInput[] = [];
  for (const code of langs) {
    const entries = plan.entries
      .filter((e) => e.lang === code && e.action !== 'ORPHAN_ARCHIVED' && e.window)
      .sort((a, b) => a.window!.startUs - b.window!.startUs);
    for (let i = 0; i < entries.length; i++) {
      const entry = entries[i]!;
      const next = entries[i + 1];
      const decision = decisionMap.get(code + '/' + entry.key);
      const window = decision?.window ?? entry.window!;
      const nextStartUs = next
        ? (decisionMap.get(code + '/' + next.key)?.window?.startUs ?? next.window!.startUs)
        : undefined;
      const candidate = decision?.baseKey
        ? entry.evidence.candidates.find((c) => c.cue.key === decision.baseKey)?.asset
        : entry.evidence.candidates[0]?.asset;
      const asset = decision?.replacement ?? candidate ?? null;
      const text = asset?.translation ?? entry.evidence.target?.text;
      slots.push({
        key: entry.key,
        lang: code,
        startUs: window.startUs,
        endUs: window.endUs,
        ...(nextStartUs !== undefined ? { nextStartUs } : {}),
        ...(asset?.wav?.durationUs !== undefined
          ? { dubDurationUs: asset.wav.durationUs, durationSource: 'wav' as const }
          : {}),
        ...(asset?.wav?.path !== undefined ? { wavPath: asset.wav.path } : {}),
        ...(text !== undefined ? { text } : {}),
        ...(entry.evidence.target?.text !== undefined
          ? { sourceText: entry.evidence.target.text }
          : {}),
        lockedByHuman: Boolean(asset?.lockedByHuman ?? entry.approvals.lockedByHuman),
      });
    }
  }
  return slots;
}

function writeAlignedStem(
  destPath: string,
  totalFrames: number,
  segments: { startFrame: number; pcm: Buffer; key: string }[],
) {
  const ordered = [...segments].sort((a, b) => a.startFrame - b.startFrame);
  const fd = openSync(destPath, 'wx');
  const silence = Buffer.alloc(65536);
  let cursor = 0;
  const write = (data: Buffer) => {
    for (let offset = 0; offset < data.length;) {
      const n = writeSync(fd, data, offset, data.length - offset);
      if (!n) throw new Error('Could not write aligned stem audio.');
      offset += n;
    }
  };
  const pad = (end: number) => {
    if (end < cursor) throw new Error('Overlapping fitted cues in stem.');
    while (cursor < end) {
      const count = Math.min(end - cursor, silence.length / 2);
      write(silence.subarray(0, count * 2));
      cursor += count;
    }
  };
  try {
    write(wavHeader(totalFrames, 1));
    for (const seg of ordered) {
      pad(seg.startFrame);
      const segFrames = Math.floor(seg.pcm.length / 2);
      if (cursor + segFrames > totalFrames)
        throw new Error('Fitted cue exceeds timeline duration: ' + seg.key);
      write(seg.pcm.subarray(0, segFrames * 2));
      cursor += segFrames;
    }
    pad(totalFrames);
  } finally {
    closeSync(fd);
  }
}

/**
 * Execute Isochronous Dub Fit end-to-end:
 * - Reads real local WAV durations when present
 * - Runs pitch-preserving FFmpeg atempo + two-pass -16 LUFS loudness normalization + exact silence padding
 * - Skips red cues without speeding them into chipmunk artifacts
 * - Outputs per-cue aligned WAVs, timeline-aligned M&E-ready stems, optional ducked M&E mixes, and fit-report.json
 */
export function executeDubFit(
  rawSlots: DubFitSlotInput[],
  options: ExecuteDubFitOptions,
): DubFitExecutionReport {
  const out = resolve(options.outDir);
  if (existsSync(out))
    throw new Error('Use a new output directory. Existing dub-fit deliveries are protected.');

  const resolvedSlots: DubFitSlotInput[] = rawSlots.map((slot) => {
    if (slot.wavPath && slot.dubDurationUs === undefined) {
      const bytes = readInside(options.root, slot.wavPath);
      return {
        ...slot,
        dubDurationUs: readPcm(bytes).durationUs,
        durationSource: 'wav',
      };
    }
    return slot;
  });

  const plan = planIsochronousDub(resolvedSlots, options.fitOptions);
  const maxEndUs = plan.items.reduce((acc, item) => Math.max(acc, item.endUs), 0);
  const timelineDurationUs = Math.max(options.timelineDurationUs ?? 0, maxEndUs);
  if (timelineDurationUs <= 0) throw new Error('Cannot render an empty dub-fit timeline.');
  const totalFrames = frame(timelineDurationUs);

  mkdirSync(dirname(out), { recursive: true });
  const stage = mkdtempSync(join(dirname(out), '.revcut-fit-'));

  try {
    if (options.meTrack) normalizeBed(options.meTrack, stage, totalFrames);

    const execItems: DubFitExecutionItem[] = [];
    const byLangSegments = new Map<
      string,
      {
        segments: { startFrame: number; pcm: Buffer; key: string }[];
        windows: Pick<Resolved, 'startUs' | 'endUs'>[];
        renderedCues: number;
        skippedRedCues: number;
      }
    >();

    for (const item of plan.items) {
      if (!byLangSegments.has(item.lang)) {
        byLangSegments.set(item.lang, {
          segments: [],
          windows: [],
          renderedCues: 0,
          skippedRedCues: 0,
        });
      }
      const bucket = byLangSegments.get(item.lang)!;

      if (item.status === 'red') {
        bucket.skippedRedCues++;
        execItems.push({
          ...item,
          rendered: false,
          skippedReason: 'needs_script_trim',
        });
        continue;
      }

      if (!item.wavPath) {
        execItems.push({
          ...item,
          rendered: false,
          skippedReason: 'no_wav_supplied',
        });
        continue;
      }

      const wavBytes = readInside(options.root, item.wavPath);
      const rendered = renderFittedCue(wavBytes, item, {
        targetLufs: plan.options.targetLufs,
        targetTruePeakDb: plan.options.targetTruePeakDb,
        targetLra: plan.options.targetLra,
        minTempo: plan.options.minTempo,
        maxTempo: plan.options.maxTempo,
      });

      const safeLang = safeSegment(item.lang, 'language');
      const safeKey = safeSegment(item.key, 'cue key');
      const relPath = join('cues', safeLang, `${safeKey}.wav`).replaceAll('\\', '/');
      const absPath = join(stage, relPath);
      mkdirSync(dirname(absPath), { recursive: true });
      writeFileSync(absPath, rendered.wav, { flag: 'wx' });

      bucket.segments.push({
        startFrame: frame(item.startUs),
        pcm: rendered.pcm,
        key: item.key,
      });
      bucket.windows.push({ startUs: item.startUs, endUs: item.endUs });
      bucket.renderedCues++;

      execItems.push({
        ...item,
        appliedTempo: rendered.appliedTempo,
        atempoChain: rendered.atempoChain,
        atempoFilter: rendered.atempoFilter,
        rendered: true,
        outputWav: relPath,
        outputFrames: rendered.frames,
        outputDurationUs: rendered.durationUs,
        outputSha256: rendered.sha256,
        loudness: {
          targetLufs: rendered.targetLufs,
          measuredLufs: rendered.measuredLufs,
          measuredTruePeakDb: rendered.measuredTruePeakDb,
          peakSample: rendered.peakSample,
          clippedSamples: rendered.clippedSamples,
        },
      });
    }

    const tracks: DubFitTrackOutput[] = [];
    for (const lang of [...byLangSegments.keys()].sort()) {
      const safeLang = safeSegment(lang, 'language');
      const bucket = byLangSegments.get(lang)!;
      const stemRel = `${safeLang}.wav`;
      const stemAbs = join(stage, stemRel);
      writeAlignedStem(stemAbs, totalFrames, bucket.segments);

      let mix: ReturnType<typeof processMix> | undefined;
      if (options.meTrack) {
        mkdirSync(join(stage, safeLang), { recursive: true });
        const stemCopy = join(stage, safeLang, 'stem.wav');
        try {
          linkSync(stemAbs, stemCopy);
        } catch {
          copyFileSync(stemAbs, stemCopy);
        }
        const duckWindows = bucket.windows
          .sort((a, b) => a.startUs - b.startUs)
          .map((w) => ({ ...w }) as Resolved);
        mix = processMix(stage, lang, duckWindows, totalFrames, 'write');
      }

      const stemBytes = readInside(stage, stemRel);
      tracks.push({
        lang,
        stemWav: stemRel,
        frames: totalFrames,
        durationUs: durationUs(totalFrames, RATE),
        sampleRate: RATE,
        sha256: sha256(stemBytes),
        renderedCues: bucket.renderedCues,
        skippedRedCues: bucket.skippedRedCues,
        ...(mix ? { mix } : {}),
      });
    }

    const report: DubFitExecutionReport = {
      schema: 'revcut.dub-fit.v1',
      mode: 'apply',
      options: plan.options,
      summary: {
        ...plan.summary,
        rendered: execItems.filter((item) => item.rendered).length,
        skippedRed: execItems.filter((item) => item.skippedReason === 'needs_script_trim').length,
        skippedWithoutWav: execItems.filter((item) => item.skippedReason === 'no_wav_supplied').length,
      },
      tracks,
      items: execItems,
    };

    writeFileSync(join(stage, 'fit-report.json'), JSON.stringify(report, null, 2) + '\n', {
      flag: 'wx',
    });

    if (existsSync(out)) throw new Error('Output already exists.');
    renameSync(stage, out);
    return report;
  } finally {
    rmSync(stage, { recursive: true, force: true });
  }
}
