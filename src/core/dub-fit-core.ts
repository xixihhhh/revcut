/**
 * Isochronous Dub Fit pure planning engine.
 * Shared by the CLI, MCP server and offline web demo with zero Node-only dependencies.
 */

export const DEFAULT_GREEN_MAX_RATIO = 1.05;
export const DEFAULT_AMBER_MAX_RATIO = 1.25;
export const DEFAULT_MIN_TEMPO = 0.85;
export const DEFAULT_MAX_TEMPO = 1.25;
export const DEFAULT_GUARD_GAP_US = 120_000;
export const DEFAULT_TARGET_LUFS = -16;
export const DEFAULT_TRUE_PEAK_DB = -1.5;
export const DEFAULT_LRA = 11;

export type DubFitStatus = 'green' | 'amber' | 'red';
export type DubFitAction = 'keep' | 'atempo_fit' | 'needs_script_trim';
export type DubFitDurationSource = 'wav' | 'measured' | 'estimated';

export interface DubFitSlotInput {
  key: string;
  lang: string;
  startUs: number;
  endUs: number;
  nextStartUs?: number;
  dubDurationUs?: number;
  durationSource?: DubFitDurationSource;
  wavPath?: string;
  text?: string;
  sourceText?: string;
  lockedByHuman?: boolean;
}

export interface DubFitOptions {
  greenMaxRatio?: number;
  amberMaxRatio?: number;
  minTempo?: number;
  maxTempo?: number;
  guardGapUs?: number;
  targetLufs?: number;
  targetTruePeakDb?: number;
  targetLra?: number;
}

export interface ResolvedDubFitOptions {
  greenMaxRatio: number;
  amberMaxRatio: number;
  minTempo: number;
  maxTempo: number;
  guardGapUs: number;
  targetLufs: number;
  targetTruePeakDb: number;
  targetLra: number;
}

export interface TrimAdvice {
  slotSeconds: number;
  dubSeconds: number;
  targetSeconds: number;
  maxAmberSeconds: number;
  excessSeconds: number;
  unit: 'chars' | 'words';
  currentCount: number;
  targetCount: number;
  suggestedTrimCount: number;
  suggestedTrimChars: number;
  suggestedTrimWords?: number;
  summary: string;
}

export interface DubFitItem {
  key: string;
  lang: string;
  startUs: number;
  endUs: number;
  nextStartUs: number | null;
  slotDurationUs: number;
  dubDurationUs: number;
  durationSource: DubFitDurationSource;
  ratio: number;
  status: DubFitStatus;
  action: DubFitAction;
  appliedTempo: number | null;
  atempoChain: number[];
  atempoFilter: string;
  overrunUs: number;
  overrunMs: number;
  invadesGuardGap: boolean;
  guardIntrusionUs: number;
  guardIntrusionMs: number;
  collidesNext: boolean;
  nextOverlapUs: number;
  nextOverlapMs: number;
  severeCollision: boolean;
  fittedDurationUs: number;
  fittedEndUs: number;
  fittedInvadesGuardGap: boolean;
  fittedGuardIntrusionUs: number;
  fittedCollidesNext: boolean;
  fittedNextOverlapUs: number;
  padSilenceUs: number;
  targetLufs: number;
  wavPath?: string;
  text?: string;
  sourceText?: string;
  lockedByHuman: boolean;
  trimAdvice: TrimAdvice | null;
  warnings: string[];
}

export interface DubFitSummary {
  total: number;
  green: number;
  amber: number;
  red: number;
  autoFittable: number;
  needsScriptTrim: number;
  collisionsBefore: number;
  collisionsAfter: number;
  guardIntrusionsBefore: number;
  guardIntrusionsAfter: number;
  maxRatio: number;
  targetLufs: number;
}

export interface DubFitPlan {
  schema: 'revcut.dub-fit.v1';
  options: ResolvedDubFitOptions;
  summary: DubFitSummary;
  items: DubFitItem[];
}

const CJK_LANGS = new Set(['zh', 'ja', 'ko', 'yue']);
const CHARS_PER_SEC: Record<string, number> = {
  zh: 4.2,
  ja: 5.2,
  ko: 4.5,
  en: 14.5,
  es: 15.5,
  fr: 15.0,
  de: 13.8,
  pt: 15.0,
};
const WORDS_PER_SEC: Record<string, number> = {
  en: 2.6,
  es: 2.8,
  fr: 2.7,
  de: 2.3,
  pt: 2.7,
};

const round6 = (n: number) => Math.round(n * 1_000_000) / 1_000_000;
const round3 = (n: number) => Math.round(n * 1_000) / 1_000;
const baseLang = (lang: string) => lang.toLowerCase().split(/[-_]/)[0] ?? 'en';

function countWords(text: string): number {
  const words = text
    .trim()
    .split(/[\s]+/)
    .filter((token) => /[\p{L}\p{N}]/u.test(token));
  return words.length;
}

function countSpokenChars(text: string): number {
  return [...text.replace(/[\s\p{P}\p{S}]/gu, '')].length;
}

function isCjk(lang: string, text?: string): boolean {
  if (CJK_LANGS.has(baseLang(lang))) return true;
  return Boolean(text && /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u.test(text));
}

/**
 * Estimate natural dubbing duration in integer microseconds when a recorded WAV is not yet supplied.
 */
export function estimateSpeechDurationUs(text: string, lang: string): number {
  const trimmed = text.trim();
  if (!trimmed) return 300_000;
  const code = baseLang(lang);
  const cjk = isCjk(code, trimmed);
  const majorPauses = (trimmed.match(/[.!?。！？]/g) ?? []).length * 160_000;
  const minorPauses = (trimmed.match(/[,;:，、；：]/g) ?? []).length * 80_000;
  let speechSeconds: number;
  if (cjk) {
    const chars = Math.max(1, countSpokenChars(trimmed));
    speechSeconds = chars / (CHARS_PER_SEC[code] ?? 4.5);
  } else {
    const chars = Math.max(1, countSpokenChars(trimmed));
    const words = Math.max(1, countWords(trimmed));
    const byChars = chars / (CHARS_PER_SEC[code] ?? 14.5);
    const byWords = words / (WORDS_PER_SEC[code] ?? 2.6);
    speechSeconds = 0.55 * byChars + 0.45 * byWords;
  }
  const estimated = Math.round(speechSeconds * 1_000_000) + majorPauses + minorPauses;
  return Math.max(300_000, estimated);
}

/**
 * Decompose a tempo ratio into a pitch-preserving FFmpeg atempo chain constrained to [min, max].
 * Defaults to [0.85, 1.25] per stage so speech remains natural without chipmunk artifacts.
 */
export function computeAtempoChain(
  ratio: number,
  bounds: { min?: number; max?: number; allowMultiStage?: boolean } = {},
): number[] {
  const min = bounds.min ?? DEFAULT_MIN_TEMPO;
  const max = bounds.max ?? DEFAULT_MAX_TEMPO;
  const allowMultiStage = bounds.allowMultiStage ?? true;
  if (!Number.isFinite(ratio) || ratio <= 0)
    throw new Error('Tempo ratio must be a positive finite number.');
  if (!(min >= 0.5 && min < 1 && max > 1 && max <= 2))
    throw new Error('Atempo stage bounds must satisfy 0.5 <= min < 1 < max <= 2.0.');
  if (Math.abs(ratio - 1) <= 1e-4) return [];
  if (ratio >= min && ratio <= max) return [round6(ratio)];
  if (!allowMultiStage)
    throw new Error(`Tempo ratio ${ratio.toFixed(4)} exceeds single-stage bounds [${min}, ${max}].`);

  const limit = ratio > 1 ? max : min;
  const stages = Math.max(2, Math.ceil(Math.log(ratio) / Math.log(limit)));
  const factor = Math.pow(ratio, 1 / stages);
  const clamped = Math.min(max, Math.max(min, factor));
  const chain: number[] = [];
  let product = 1;
  for (let i = 0; i < stages - 1; i++) {
    const f = round6(clamped);
    chain.push(f);
    product *= f;
  }
  const last = round6(Math.min(max, Math.max(min, ratio / product)));
  chain.push(last);
  return chain;
}

export function formatAtempoFilter(chain: number[]): string {
  if (!chain.length) return '';
  return chain.map((stage) => 'atempo=' + stage.toFixed(6)).join(',');
}

/**
 * Produce actionable copy-trim guidance for red slots that exceed safe pitch-preserving speed limits.
 */
export function computeTrimAdvice(
  safeSlotDurationUs: number,
  dubDurationUs: number,
  amberMaxRatio: number,
  lang: string,
  text?: string,
): TrimAdvice {
  const code = baseLang(lang);
  const cjk = isCjk(code, text);
  const slotSeconds = round3(Math.max(0, safeSlotDurationUs) / 1_000_000);
  const dubSeconds = round3(dubDurationUs / 1_000_000);
  const targetSeconds = slotSeconds;
  const maxAmberSeconds = round3((Math.max(0, safeSlotDurationUs) * amberMaxRatio) / 1_000_000);
  const excessSeconds = round3(Math.max(0, dubSeconds - targetSeconds));
  const keepFraction = dubDurationUs > 0 ? Math.min(1, Math.max(0, safeSlotDurationUs / dubDurationUs)) : 0;

  if (cjk) {
    const rate = CHARS_PER_SEC[code] ?? 4.5;
    const currentChars = text ? Math.max(1, countSpokenChars(text)) : Math.max(1, Math.round(dubSeconds * rate));
    const targetChars =
      safeSlotDurationUs > 0 ? Math.max(1, Math.floor(currentChars * keepFraction)) : 0;
    const trimChars = Math.max(1, currentChars - targetChars);
    return {
      slotSeconds,
      dubSeconds,
      targetSeconds,
      maxAmberSeconds,
      excessSeconds,
      unit: 'chars',
      currentCount: currentChars,
      targetCount: targetChars,
      suggestedTrimCount: trimChars,
      suggestedTrimChars: trimChars,
      summary: `Trim ~${trimChars} chars to bring ${dubSeconds.toFixed(2)}s down to <= ${targetSeconds.toFixed(2)}s (or <= ${maxAmberSeconds.toFixed(2)}s for ${amberMaxRatio.toFixed(2)}x fit).`,
    };
  }

  const charRate = CHARS_PER_SEC[code] ?? 14.5;
  const wordRate = WORDS_PER_SEC[code] ?? 2.6;
  const currentChars = text
    ? Math.max(1, countSpokenChars(text))
    : Math.max(1, Math.round(dubSeconds * charRate));
  const currentWords = text
    ? Math.max(1, countWords(text))
    : Math.max(1, Math.round(dubSeconds * wordRate));
  const targetWords = safeSlotDurationUs > 0 ? Math.max(1, Math.floor(currentWords * keepFraction)) : 0;
  const targetChars = safeSlotDurationUs > 0 ? Math.max(1, Math.floor(currentChars * keepFraction)) : 0;
  const trimWords = Math.max(1, currentWords - targetWords);
  const trimChars = Math.max(1, currentChars - targetChars);

  return {
    slotSeconds,
    dubSeconds,
    targetSeconds,
    maxAmberSeconds,
    excessSeconds,
    unit: 'words',
    currentCount: currentWords,
    targetCount: targetWords,
    suggestedTrimCount: trimWords,
    suggestedTrimChars: trimChars,
    suggestedTrimWords: trimWords,
    summary: `Trim ~${trimWords} words (~${trimChars} chars) to bring ${dubSeconds.toFixed(2)}s down to <= ${targetSeconds.toFixed(2)}s (or <= ${maxAmberSeconds.toFixed(2)}s for ${amberMaxRatio.toFixed(2)}x fit).`,
  };
}

export function resolveDubFitOptions(opts: DubFitOptions = {}): ResolvedDubFitOptions {
  const greenMaxRatio = opts.greenMaxRatio ?? DEFAULT_GREEN_MAX_RATIO;
  const amberMaxRatio = opts.amberMaxRatio ?? DEFAULT_AMBER_MAX_RATIO;
  const minTempo = opts.minTempo ?? DEFAULT_MIN_TEMPO;
  const maxTempo = opts.maxTempo ?? DEFAULT_MAX_TEMPO;
  const guardGapUs = opts.guardGapUs ?? DEFAULT_GUARD_GAP_US;
  const targetLufs = opts.targetLufs ?? DEFAULT_TARGET_LUFS;
  const targetTruePeakDb = opts.targetTruePeakDb ?? DEFAULT_TRUE_PEAK_DB;
  const targetLra = opts.targetLra ?? DEFAULT_LRA;

  if (!(greenMaxRatio >= 1 && greenMaxRatio <= amberMaxRatio))
    throw new Error('Require 1.0 <= greenMaxRatio <= amberMaxRatio.');
  if (!(minTempo >= 0.5 && minTempo < 1 && maxTempo >= amberMaxRatio && maxTempo <= 2.0))
    throw new Error('Require 0.5 <= minTempo < 1 and amberMaxRatio <= maxTempo <= 2.0.');
  if (!Number.isSafeInteger(guardGapUs) || guardGapUs < 0)
    throw new Error('guardGapUs must be a non-negative safe integer.');
  if (!Number.isFinite(targetLufs) || targetLufs < -70 || targetLufs > -5)
    throw new Error('targetLufs must be between -70 and -5 LUFS.');

  return {
    greenMaxRatio,
    amberMaxRatio,
    minTempo,
    maxTempo,
    guardGapUs,
    targetLufs,
    targetTruePeakDb,
    targetLra,
  };
}

/**
 * Evaluate all localized dub slots against source speech slots and neighboring guard gaps.
 *
 * Status tiers:
 * - green (ratio <= 1.05x): no speed-up needed (<= 1.0x) or imperceptible micro-fit (1.0x-1.05x)
 * - amber (1.05x < ratio <= 1.25x): automatic pitch-preserving FFmpeg atempo fit into exact slot
 * - red (ratio > 1.25x or severe slot collision): marked needs_script_trim with trim advice; never chipmunk-sped
 */
export function planIsochronousDub(
  slots: DubFitSlotInput[],
  opts: DubFitOptions = {},
): DubFitPlan {
  const options = resolveDubFitOptions(opts);
  const byLang = new Map<string, { index: number; slot: DubFitSlotInput }[]>();

  slots.forEach((slot, index) => {
    if (!Number.isSafeInteger(slot.startUs) || slot.startUs < 0)
      throw new Error(`Invalid startUs for ${slot.lang}/${slot.key}`);
    if (!Number.isSafeInteger(slot.endUs) || slot.endUs < slot.startUs)
      throw new Error(`Invalid endUs for ${slot.lang}/${slot.key}`);
    const list = byLang.get(slot.lang) ?? [];
    list.push({ index, slot });
    byLang.set(slot.lang, list);
  });

  // Infer nextStartUs per language in timeline order whenever not explicitly supplied.
  const inferredNext = new Map<number, number | null>();
  for (const group of byLang.values()) {
    const ordered = [...group].sort((a, b) => a.slot.startUs - b.slot.startUs || a.index - b.index);
    for (let i = 0; i < ordered.length; i++) {
      const current = ordered[i]!;
      const following = ordered[i + 1];
      const next = current.slot.nextStartUs ?? following?.slot.startUs ?? null;
      inferredNext.set(current.index, next);
    }
  }

  const items: DubFitItem[] = slots.map((slot, index) => {
    const slotDurationUs = Math.max(0, slot.endUs - slot.startUs);
    const nextStartUs = inferredNext.get(index) ?? null;

    let dubDurationUs: number;
    let durationSource: DubFitDurationSource;
    if (slot.dubDurationUs !== undefined) {
      if (!Number.isSafeInteger(slot.dubDurationUs) || slot.dubDurationUs <= 0)
        throw new Error(`Invalid dubDurationUs for ${slot.lang}/${slot.key}`);
      dubDurationUs = slot.dubDurationUs;
      durationSource = slot.durationSource ?? (slot.wavPath ? 'wav' : 'measured');
    } else if (slot.text && slot.text.trim()) {
      dubDurationUs = estimateSpeechDurationUs(slot.text, slot.lang);
      durationSource = 'estimated';
    } else {
      throw new Error(`Provide dubDurationUs or text for ${slot.lang}/${slot.key}`);
    }

    const ratio = slotDurationUs > 0 ? round6(dubDurationUs / slotDurationUs) : Number.POSITIVE_INFINITY;
    const rawEndUs = slot.startUs + dubDurationUs;
    const overrunUs = Math.max(0, dubDurationUs - slotDurationUs);

    const guardBoundaryUs = nextStartUs !== null ? nextStartUs - options.guardGapUs : null;
    const guardIntrusionUs =
      guardBoundaryUs !== null ? Math.max(0, rawEndUs - guardBoundaryUs) : 0;
    const invadesGuardGap = guardIntrusionUs > 0;
    const nextOverlapUs = nextStartUs !== null ? Math.max(0, rawEndUs - nextStartUs) : 0;
    const collidesNext = nextOverlapUs > 0;

    // A slot overlapping the next cue directly cannot be solved cleanly by fitting to endUs.
    const slotCollidesNext = nextStartUs !== null && slot.endUs > nextStartUs;
    const safeEndUs = nextStartUs !== null ? Math.min(slot.endUs, nextStartUs) : slot.endUs;
    const safeSlotDurationUs = Math.max(0, safeEndUs - slot.startUs);
    const severeCollision =
      slotDurationUs <= 0 ||
      slotCollidesNext ||
      (ratio > options.amberMaxRatio && collidesNext);

    let status: DubFitStatus;
    let action: DubFitAction;
    if (slotDurationUs <= 0 || ratio > options.amberMaxRatio || slotCollidesNext) {
      status = 'red';
      action = 'needs_script_trim';
    } else if (ratio > options.greenMaxRatio) {
      status = 'amber';
      action = 'atempo_fit';
    } else {
      status = 'green';
      action = 'keep';
    }

    let appliedTempo: number | null = null;
    let atempoChain: number[] = [];
    let atempoFilter = '';
    let fittedDurationUs = dubDurationUs;
    let padSilenceUs = 0;
    const warnings: string[] = [];

    if (status === 'red') {
      // Never speed speech beyond amberMaxRatio into chipmunk territory.
      appliedTempo = null;
      atempoChain = [];
      atempoFilter = '';
      fittedDurationUs = dubDurationUs;
      padSilenceUs = 0;
      if (slotCollidesNext) {
        warnings.push(
          `Speech slot overlaps next cue by ${round3((slot.endUs - nextStartUs!) / 1000)} ms.`,
        );
      }
      if (ratio > options.amberMaxRatio) {
        warnings.push(
          `Ratio ${ratio.toFixed(2)}x exceeds ${options.amberMaxRatio.toFixed(2)}x pitch-preserving limit; script trim required.`,
        );
      }
    } else if (ratio > 1) {
      // Both amber (1.05x-1.25x) and green micro-overrun (1.0x-1.05x) fit smoothly into exact slotDurationUs.
      appliedTempo = ratio;
      atempoChain = computeAtempoChain(ratio, {
        min: options.minTempo,
        max: options.maxTempo,
        allowMultiStage: true,
      });
      atempoFilter = formatAtempoFilter(atempoChain);
      fittedDurationUs = slotDurationUs;
      padSilenceUs = 0;
    } else {
      // Green and already fits within slotDurationUs: keep native speed (1.0x) and pad trailing silence.
      appliedTempo = 1;
      atempoChain = [];
      atempoFilter = '';
      fittedDurationUs = slotDurationUs;
      padSilenceUs = Math.max(0, slotDurationUs - dubDurationUs);
    }

    const fittedEndUs = slot.startUs + fittedDurationUs;
    const fittedNextOverlapUs =
      nextStartUs !== null ? Math.max(0, fittedEndUs - nextStartUs) : 0;
    const fittedCollidesNext = fittedNextOverlapUs > 0;
    const fittedGuardIntrusionUs =
      guardBoundaryUs !== null ? Math.max(0, fittedEndUs - guardBoundaryUs) : 0;
    const fittedInvadesGuardGap = fittedGuardIntrusionUs > 0;

    if (status !== 'red' && fittedInvadesGuardGap && !fittedCollidesNext) {
      warnings.push(
        `Source slot leaves less than ${Math.round(options.guardGapUs / 1000)} ms before the next cue.`,
      );
    }

    const trimAdvice =
      status === 'red'
        ? computeTrimAdvice(
            slotCollidesNext
              ? Math.max(0, safeSlotDurationUs - options.guardGapUs)
              : slotDurationUs,
            dubDurationUs,
            options.amberMaxRatio,
            slot.lang,
            slot.text,
          )
        : null;

    return {
      key: slot.key,
      lang: slot.lang,
      startUs: slot.startUs,
      endUs: slot.endUs,
      nextStartUs,
      slotDurationUs,
      dubDurationUs,
      durationSource,
      ratio,
      status,
      action,
      appliedTempo,
      atempoChain,
      atempoFilter,
      overrunUs,
      overrunMs: round3(overrunUs / 1000),
      invadesGuardGap,
      guardIntrusionUs,
      guardIntrusionMs: round3(guardIntrusionUs / 1000),
      collidesNext,
      nextOverlapUs,
      nextOverlapMs: round3(nextOverlapUs / 1000),
      severeCollision,
      fittedDurationUs,
      fittedEndUs,
      fittedInvadesGuardGap,
      fittedGuardIntrusionUs,
      fittedCollidesNext,
      fittedNextOverlapUs,
      padSilenceUs,
      targetLufs: options.targetLufs,
      ...(slot.wavPath !== undefined ? { wavPath: slot.wavPath } : {}),
      ...(slot.text !== undefined ? { text: slot.text } : {}),
      ...(slot.sourceText !== undefined ? { sourceText: slot.sourceText } : {}),
      lockedByHuman: Boolean(slot.lockedByHuman),
      trimAdvice,
      warnings,
    };
  });

  const green = items.filter((item) => item.status === 'green').length;
  const amber = items.filter((item) => item.status === 'amber').length;
  const red = items.filter((item) => item.status === 'red').length;
  const finiteRatios = items.map((item) => item.ratio).filter(Number.isFinite);

  return {
    schema: 'revcut.dub-fit.v1',
    options,
    summary: {
      total: items.length,
      green,
      amber,
      red,
      autoFittable: green + amber,
      needsScriptTrim: red,
      collisionsBefore: items.filter((item) => item.collidesNext).length,
      collisionsAfter: items.filter((item) => item.fittedCollidesNext).length,
      guardIntrusionsBefore: items.filter((item) => item.invadesGuardGap).length,
      guardIntrusionsAfter: items.filter((item) => item.fittedInvadesGuardGap).length,
      maxRatio: finiteRatios.length ? Math.max(...finiteRatios) : 0,
      targetLufs: options.targetLufs,
    },
    items,
  };
}
