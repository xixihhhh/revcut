export type * from './spec/types.js';
export { parseProject } from './spec/check.js';
export { merge, changeReason } from './core/merge.js';
export { createPlan, confirmPlan, validatePlan, report } from './core/plan.js';
export { apply } from './core/builder.js';
export {
  generateCandidates,
  type SynthesisRequest,
  type TtsAdapter,
  type CandidateText,
} from './core/candidates.js';
export type { MixOptions } from './core/mix.js';
export { exportNle, type NleOptions, type NleFormat } from './core/nle.js';
export { verify } from './core/verify.js';
export { inspectTake } from './core/wav.js';
export { importMaster, exportManifest } from './core/manifest.js';
export { importProject, importMasterFile, type ImportOptions } from './core/import.js';
export { parseSrt, serializeSrt, subtitles } from './core/srt.js';
export {
  computeAtempoChain,
  computeTrimAdvice,
  estimateSpeechDurationUs,
  executeDubFit,
  extractProjectSlots,
  extractSlotsFromPlan,
  formatAtempoFilter,
  measureLoudness,
  planIsochronousDub,
  renderFittedCue,
  resolveDubFitOptions,
  DEFAULT_AMBER_MAX_RATIO,
  DEFAULT_GREEN_MAX_RATIO,
  DEFAULT_GUARD_GAP_US,
  DEFAULT_LRA,
  DEFAULT_MAX_TEMPO,
  DEFAULT_MIN_TEMPO,
  DEFAULT_TARGET_LUFS,
  DEFAULT_TRUE_PEAK_DB,
  type DubFitAction,
  type DubFitDurationSource,
  type DubFitExecutionItem,
  type DubFitExecutionReport,
  type DubFitItem,
  type DubFitOptions,
  type DubFitPlan,
  type DubFitSlotInput,
  type DubFitStatus,
  type DubFitSummary,
  type DubFitTrackOutput,
  type ExecuteDubFitOptions,
  type LoudnessMeasurement,
  type RenderedCueAudio,
  type ResolvedDubFitOptions,
  type TrimAdvice,
} from './core/dub-fit.js';
export {
  compileDubFitToTimelinePatch,
  formatTimecodeFromFrames,
  formatTimecodeFromUs,
  normalizeRationalFps,
  REVCUT_VERSION,
  TIMELINE_PATCH_SCHEMA,
  usToFrame,
  validateExportedTimelinePatch,
  type CutBridgeAttachDubTrackOp,
  type CutBridgeDubSegmentSpec,
  type CutBridgeTimelinePatchV1,
  type DubFitPatchItemInput,
  type DubFitPatchSource,
  type DubFitPatchTrackInput,
  type FittedDubSlotMetadata,
  type NeedsScriptTrimMarker,
  type RationalFps,
  type TimelinePatchExportOptions,
} from './core/timeline-patch-export.js';
