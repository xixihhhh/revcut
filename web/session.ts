import { createPlan, confirmPlan, resolveEntries, validatePlan } from '../src/core/plan.js';
import { changeReason } from '../src/core/merge.js';
import { parseProject } from '../src/spec/check.js';
import type { Asset, Cue, Decision, Entry, Plan, Project } from '../src/spec/types.js';
import { Sound, type Read, type Segment } from './audio.js';

export const needsReview = (e: Entry) => e.action !== 'AUTO_REMAP' && e.action !== 'ORPHAN_ARCHIVED';
export const id = (e: Entry) => e.lang + '/' + e.key;

export interface ResolutionDraft {
  baseKey: string;
  translation: string;
  path: string;
  startUs: number;
  endUs: number;
}

export class Session {
  readonly drafts = new Map<string, ResolutionDraft>();
  readonly sound: Sound;
  private readonly index = new Map<string, Entry[]>();
  readonly accepted = new Set<string>();
  readonly groups: string[] = [];
  readonly languages: string[];
  get canConfirm() {
    return this.drafts.size === 0 && this.decisions.length === this.plan.summary.needsReview;
  }
  get subtitlesOnly() {
    return this.project.reviewMode === 'subtitles';
  }
  confirmed: Plan | undefined;
  private constructor(
    readonly project: Project,
    readonly plan: Plan,
    readonly decisions: Decision[],
    readonly demo: boolean,
    readonly read: Read,
    readonly recordingPaths: string[],
  ) {
    this.sound = new Sound(read);
    for (const entry of plan.entries) {
      if (entry.action === 'ORPHAN_ARCHIVED') continue;
      const group = this.index.get(entry.key) ?? [];
      group.push(entry);
      this.index.set(entry.key, group);
    }
    this.languages = Object.keys(project.localizedTracks).sort(
      (a, b) => ['zh', 'en', 'ja'].indexOf(a) - ['zh', 'en', 'ja'].indexOf(b),
    );
    this.validateChoices(decisions);
    const rank = (key: string) => {
      const e = this.byCue(key).find(needsReview);
      return e
        ? ['REVOKE_APPROVAL', 'TIMING_CONFLICT', 'AMBIGUOUS_CONFLICT', 'ADD_REQUIRED'].indexOf(e.action)
        : 5;
    };
    this.groups = project.revisedMaster.cues
      .map((c) => c.key)
      .filter((key) => this.byCue(key).some(needsReview))
      .sort((a, b) => rank(a) - rank(b));
  }
  static async load(read: Read, demo: boolean, has: (path: string) => boolean, paths: string[] = []) {
    const json = async (path: string) => JSON.parse(new TextDecoder().decode(await read(path)));
    const project = parseProject(await json('project.json'));
    for (const { media } of [project.baseMaster, project.revisedMaster]) {
      if (!media) continue;
      const digest = await crypto.subtle.digest('SHA-256', await read(media.path));
      if (
        Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('') !==
        media.sha256
      )
        throw new Error('master');
    }
    const plan = await createPlan(project);
    const confirmed: Plan | undefined = has('confirmed.json') ? await json('confirmed.json') : undefined;
    if (confirmed) await validatePlan(project, confirmed);
    const decisions: Decision[] =
      confirmed?.confirmation?.decisions ?? (has('decisions.json') ? await json('decisions.json') : []);
    if (!Array.isArray(decisions)) throw new Error('decisions');
    const session = new Session(
      project,
      plan,
      decisions,
      demo,
      read,
      paths.filter((p) => /\.wav$/i.test(p)).sort(),
    );
    session.confirmed = confirmed;
    if (confirmed) plan.entries.filter(needsReview).forEach((e) => session.accepted.add(id(e)));
    const voices = [
      ...Object.values(project.localizedTracks).flat(),
      ...decisions.flatMap((d) => (d.replacement ? [d.replacement] : [])),
    ];
    await session.sound.load(voices);
    session.validateChoices(decisions, true);
    return session;
  }
  private validateChoices(decisions: Decision[], checkAudio = false) {
    const chosen = new Set(decisions.map((d) => d.lang + '/' + d.key));
    const entries = this.plan.entries.filter((e) => !needsReview(e) || chosen.has(id(e)));
    const lines = resolveEntries(this.project, entries, decisions);
    if (checkAudio)
      for (const line of lines) {
        if (
          line.superseded &&
          line.asset.wav &&
          this.sound.sameTake(line.asset.wav.sha256, line.superseded.sha256)
        )
          throw new Error('Revoked recording reused');
      }
  }
  proposal(e: Entry): ResolutionDraft {
    const draft = this.drafts.get(id(e));
    if (draft) return draft;
    const locked = this.decision(e);
    const choices = e.evidence.candidates;
    const baseKey = locked?.baseKey ?? (choices.length === 1 ? choices[0]!.cue.key : '');
    const asset = locked?.replacement ?? choices.find((c) => c.cue.key === baseKey)?.asset;
    return {
      baseKey,
      translation: asset?.translation ?? '',
      path: asset?.wav?.path ?? '',
      ...(locked?.window ?? e.window!),
    };
  }
  stage(e: Entry, draft: ResolutionDraft) {
    if (this.confirmed || !needsReview(e)) throw new Error('locked');
    this.drafts.set(id(e), draft);
    this.accepted.delete(id(e));
  }
  clearChoice(e: Entry) {
    if (this.confirmed || !needsReview(e)) throw new Error('locked');
    const index = this.decisions.findIndex((d) => d.key === e.key && d.lang === e.lang);
    if (index >= 0) this.decisions.splice(index, 1);
    this.accepted.delete(id(e));
    this.drafts.delete(id(e));
  }
  async lock(e: Entry, draft: ResolutionDraft) {
    this.stage(e, draft);
    const candidate = e.evidence.candidates.find((c) => c.cue.key === draft.baseKey);
    if (e.evidence.candidates.length && !candidate) throw new Error('Select an original cue');
    const before = candidate?.asset;
    const target = e.evidence.target!;
    const translation = draft.translation.trim();
    if (!translation) throw new Error('Missing translation');
    const decision: Decision = {
      lang: e.lang,
      key: e.key,
      lockedByHuman: true,
      ...(candidate ? { baseKey: candidate.cue.key } : {}),
      window: { startUs: draft.startUs, endUs: draft.endUs },
    };
    const changed = candidate && changeReason(candidate.cue, target);
    if (
      changed ||
      !before ||
      before.translation !== translation ||
      !before.textApproved ||
      (!this.subtitlesOnly && (!before.voiceApproved || before.wav?.path !== draft.path))
    ) {
      if (before?.lockedByHuman) throw new Error('Human lock');
      if (!this.subtitlesOnly && !this.recordingPaths.includes(draft.path))
        throw new Error('Missing recording');
      const wav = this.subtitlesOnly ? undefined : await this.sound.inspect(draft.path);
      decision.replacement = {
        baseKey: candidate?.cue.key ?? e.key,
        translation,
        revision: (before?.revision ?? 0) + 1,
        speaker: target.speaker,
        textApproved: true,
        timingApproved: true,
        lockedByHuman: true,
        voiceApproved: !this.subtitlesOnly,
        ...(wav ? { wav } : {}),
        ...(before?.history ? { history: before.history } : {}),
      };
    }
    if (this.confirmed || this.drafts.get(id(e)) !== draft) throw new Error('Choice changed');
    const choices = [...this.decisions.filter((d) => d.key !== e.key || d.lang !== e.lang), decision];
    this.validateChoices(choices, true);
    this.decisions.splice(0, this.decisions.length, ...choices);
    this.drafts.delete(id(e));
    this.accepted.add(id(e));
  }
  byCue(key: string) {
    return this.index.get(key) ?? [];
  }
  find(key: string, lang: string) {
    return this.byCue(key).find((e) => e.lang === lang)!;
  }
  get remaining() {
    return this.plan.summary.needsReview - this.accepted.size;
  }
  decision(e: Entry) {
    return this.decisions.find((d) => d.lang === e.lang && d.key === e.key);
  }
  before(e: Entry) {
    if (e.action === 'AMBIGUOUS_CONFLICT' && this.demo)
      return e.evidence.candidates.find((c) => c.cue.key === e.key);
    const selected = this.drafts.get(id(e))?.baseKey ?? this.decision(e)?.baseKey;
    return selected
      ? e.evidence.candidates.find((c) => c.cue.key === selected)
      : e.evidence.candidates.length === 1
        ? e.evidence.candidates[0]
        : undefined;
  }
  candidate(e: Entry): Asset | null {
    const d = this.decision(e);
    if (needsReview(e) && (!d || this.drafts.has(id(e)))) return null;
    return (
      d?.replacement ??
      e.evidence.candidates.find((c) => c.cue.key === (d?.baseKey ?? e.evidence.candidates[0]?.cue.key))
        ?.asset ??
      null
    );
  }
  segment(e: Entry): Segment | null {
    const asset = this.candidate(e);
    const window = this.decision(e)?.window ?? e.window;
    return asset && window ? { asset, ...window } : null;
  }
  original(lang: string, c: Cue): Segment | null {
    const asset = this.project.localizedTracks[lang]!.find((a) => a.baseKey === c.key);
    return asset
      ? { asset, startUs: c.startUs + (c.fadeInUs ?? 0), endUs: c.endUs - (c.fadeOutUs ?? 0) }
      : null;
  }
  track(lang: string, old: boolean): Segment[] {
    if (old)
      return this.project.baseMaster.cues.flatMap((c) => {
        return this.original(lang, c) ?? [];
      });
    return this.project.revisedMaster.cues.flatMap((c) => this.segment(this.find(c.key, lang)) ?? []);
  }
  entryFor(cue: Cue, lang: string, old: boolean): Entry | undefined {
    if (!old) return this.find(cue.key, lang);
    return (
      this.plan.entries.find(
        (e) =>
          e.lang === lang &&
          e.action !== 'ORPHAN_ARCHIVED' &&
          e.evidence.candidates.some((c) => c.cue.key === cue.key) &&
          (e.evidence.candidates.length === 1 || e.key === cue.key),
      ) ??
      this.plan.entries.find(
        (e) =>
          e.lang === lang &&
          e.action !== 'ORPHAN_ARCHIVED' &&
          e.evidence.candidates.some((c) => c.cue.key === cue.key),
      )
    );
  }
  reassign(swap: boolean) {
    if (!this.demo || this.confirmed) return;
    for (const d of this.decisions)
      if (d.key === '3' || d.key === '6') {
        d.baseKey = swap ? (d.key === '3' ? '6' : '3') : d.key;
        this.accepted.delete(d.lang + '/' + d.key);
      }
    resolveEntries(this.project, this.plan.entries, this.decisions);
  }
  async sign(name: string) {
    if (this.remaining || !this.canConfirm) throw new Error('review');
    this.validateChoices(this.decisions, true);
    this.confirmed ??= await confirmPlan(this.project, this.plan, name, this.decisions);
    return this.confirmed;
  }
}
