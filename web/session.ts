import { createPlan, confirmPlan, resolveEntries, validatePlan } from '../src/core/plan.js';
import { parseProject } from '../src/spec/check.js';
import type { Asset, Cue, Decision, Entry, Plan, Project } from '../src/spec/types.js';
import { Sound, type Read, type Segment } from './audio.js';

export const needsReview = (e: Entry) => e.action !== 'AUTO_REMAP' && e.action !== 'ORPHAN_ARCHIVED';
export const id = (e: Entry) => e.lang + '/' + e.key;

export class Session {
  readonly sound = new Sound();
  readonly accepted = new Set<string>();
  readonly groups: string[] = [];
  readonly languages: string[];
  readonly canConfirm: boolean;
  confirmed: Plan | undefined;
  private constructor(
    readonly project: Project,
    readonly plan: Plan,
    readonly decisions: Decision[],
    readonly demo: boolean,
  ) {
    this.languages = Object.keys(project.localizedTracks).sort(
      (a, b) => ['zh', 'en', 'ja'].indexOf(a) - ['zh', 'en', 'ja'].indexOf(b),
    );
    this.canConfirm = !!decisions.length || !plan.summary.needsReview;
    if (this.canConfirm) resolveEntries(project, plan.entries, decisions);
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
  static async load(read: Read, demo: boolean, has: (path: string) => boolean) {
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
    const session = new Session(project, plan, decisions, demo);
    session.confirmed = confirmed;
    if (confirmed) plan.entries.filter(needsReview).forEach((e) => session.accepted.add(id(e)));
    const voices = [
      ...Object.values(project.localizedTracks).flat(),
      ...decisions.flatMap((d) => (d.replacement ? [d.replacement] : [])),
    ];
    await session.sound.load(voices, read);
    if (session.canConfirm)
      for (const line of resolveEntries(project, plan.entries, decisions)) {
        if (line.superseded && session.sound.sameTake(line.asset.wav.sha256, line.superseded.sha256))
          throw new Error('revoked audio');
      }
    return session;
  }
  byCue(key: string) {
    return this.plan.entries.filter((e) => e.key === key && e.action !== 'ORPHAN_ARCHIVED');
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
    return (
      e.evidence.candidates.find((c) => c.cue.key === this.decision(e)?.baseKey) ??
      e.evidence.candidates[0]
    );
  }
  candidate(e: Entry): Asset | null {
    const d = this.decision(e);
    if (needsReview(e) && !d) return null;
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
    this.confirmed ??= await confirmPlan(this.project, this.plan, name, this.decisions);
    return this.confirmed;
  }
}
