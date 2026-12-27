import { parseProject, validateTake } from '../spec/check.js';
import type { Decision, Entry, Plan, Project, Resolved, Window } from '../spec/types.js';
import { changeReason, limits, merge } from './merge.js';
import { frame, ms } from './time.js';

/** JSON object key order and file whitespace do not affect the approval binding. */
export function canonical(value: unknown): string {
  return JSON.stringify(value, (_, item: unknown) =>
    item && typeof item === 'object' && !Array.isArray(item)
      ? Object.fromEntries(Object.entries(item).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))
      : item,
  );
}
export async function hash(value: unknown) {
  const bytes = new TextEncoder().encode(canonical(value));
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest), (n) => n.toString(16).padStart(2, '0')).join('');
}
export async function createPlan(input: unknown): Promise<Plan> {
  const project = structuredClone(parseProject(input));
  return {
    schema: 'revcut.plan.v1',
    ...(project.reviewMode ? { reviewMode: project.reviewMode } : {}),
    baseMasterHash: await hash(project.baseMaster),
    revisedMasterHash: await hash(project.revisedMaster),
    projectHash: await hash(project),
    ...merge(project),
  };
}

function fields(value: object, allowed: string[]) {
  if (
    !value ||
    Array.isArray(value) ||
    typeof value !== 'object' ||
    Object.keys(value).some((key) => !allowed.includes(key))
  )
    throw new Error('Unknown decision fields');
}
const pair = (d: { lang: string; key: string }) => d.lang + '/' + d.key;
const wording = (text: string) => text.normalize('NFKC').replace(/[\s\u200B-\u200D\uFEFF]/gu, '');
function validateWindow(project: Project, entry: Entry, index: number, window: Window, takeUs: number) {
  const master = project.revisedMaster;
  const original = entry.window!;
  const limit = limits(master.cues, index, master.durationUs);
  fields(window, ['startUs', 'endUs']);
  if (
    ![window.startUs, window.endUs].every(Number.isSafeInteger) ||
    window.startUs < 0 ||
    window.endUs > master.durationUs ||
    window.startUs >= original.endUs ||
    window.endUs <= original.startUs ||
    window.startUs < Math.min(limit.startUs, original.startUs) ||
    window.endUs > Math.max(limit.endUs, original.endUs) ||
    window.endUs - window.startUs < takeUs ||
    ms(window.startUs) >= ms(window.endUs) ||
    frame(window.endUs) - frame(window.startUs) < frame(takeUs)
  ) {
    throw new Error('Invalid or too short window: ' + pair(entry));
  }
}

/** Validation must be repeated by apply and verify, regardless of the producer of a plan. */
export function resolveEntries(project: Project, entries: Entry[], decisions: Decision[]): Resolved[] {
  if (!Array.isArray(decisions)) throw new Error('Expected a list of human decisions');
  const pending = new Map<string, Decision>();
  for (const d of decisions) {
    fields(d, ['lang', 'key', 'baseKey', 'replacement', 'window', 'lockedByHuman']);
    if (
      d.lockedByHuman !== true ||
      pending.has(pair(d)) ||
      typeof d.lang !== 'string' ||
      typeof d.key !== 'string' ||
      (d.baseKey !== undefined && typeof d.baseKey !== 'string')
    )
      throw new Error('Duplicate or unlocked decision: ' + pair(d));
    pending.set(pair(d), d);
  }
  const textOnly = project.reviewMode === 'subtitles';
  const oldHashes = new Set(
    Object.values(project.localizedTracks)
      .flat()
      .flatMap((a) => (a.wav ? [a.wav.sha256] : [])),
  );
  const claimed = new Set<string>();
  const resolved: Resolved[] = [];
  const indices = new Map(project.revisedMaster.cues.map((c, i) => [c.key, i]));
  for (const e of entries) {
    if (e.action === 'ORPHAN_ARCHIVED') continue;
    const name = pair(e);
    const d = pending.get(name);
    pending.delete(name);
    if (e.action === 'AUTO_REMAP' && d)
      throw new Error('Automatic or locked take cannot be overridden: ' + name);
    if (e.action !== 'AUTO_REMAP' && !d) throw new Error('Unresolved ' + e.action + ': ' + name);
    const { candidates, target } = e.evidence;
    const candidate =
      d?.baseKey !== undefined
        ? candidates.find((c) => c.cue.key === d.baseKey)
        : candidates.length === 1
          ? candidates[0]
          : undefined;
    if ((candidates.length || d?.baseKey !== undefined) && !candidate)
      throw new Error('Select an original cue: ' + name);
    if (candidate) {
      const key = e.lang + '/' + candidate.cue.key;
      if (claimed.has(key)) throw new Error('Original cue already assigned: ' + key);
      claimed.add(key);
    }
    const before = candidate?.asset;
    const changed = candidate && changeReason(candidate.cue, target!);
    const wordsChanged =
      candidate &&
      (candidate.cue.text !== target!.text ||
        candidate.cue.semanticRevision !== target!.semanticRevision);
    if (before?.lockedByHuman && d?.replacement)
      throw new Error('Human lock protects this take: ' + name);
    const take = d?.replacement ?? before;
    if (!take)
      throw new Error(
        (textOnly ? 'A translation is required: ' : 'A new recording is required: ') + name,
      );
    if (d?.replacement) {
      validateTake(take, target!, textOnly);
      if (
        take.baseKey !== (candidate?.cue.key ?? e.key) ||
        !take.lockedByHuman ||
        (before && take.revision <= before.revision)
      )
        throw new Error('Expected a locked new revision: ' + name);
    }
    const newWording = before && wording(take.translation) !== wording(before.translation);
    if (changed && (!d?.replacement || (wordsChanged && before && !newWording)))
      throw new Error(
        (textOnly
          ? 'Changed dialogue needs a new translation: '
          : 'Changed dialogue needs new translation and recording: ') + name,
      );
    if (!textOnly && (!take.wav || ((changed || newWording) && oldHashes.has(take.wav.sha256))))
      throw new Error('Changed dialogue needs new translation and recording: ' + name);
    if (!take.textApproved || (!textOnly && !take.voiceApproved) || (!take.timingApproved && !d?.window))
      throw new Error('Missing independent approvals: ' + name);
    const window = d?.window ?? e.window!;
    validateWindow(project, e, indices.get(e.key)!, window, take.wav?.durationUs ?? 0);
    const previous = resolved.at(-1);
    if (previous?.lang === e.lang && previous.endUs > window.startUs)
      throw new Error('Overlapping cues: ' + name);
    resolved.push({
      key: e.key,
      lang: e.lang,
      ...window,
      asset: take,
      reasonCode: e.reasonCode,
      ...((changed || newWording) && before?.wav ? { superseded: before.wav } : {}),
    });
  }
  if (pending.size) throw new Error('Decision does not match an open conflict');
  return resolved;
}

async function current(project: Project, plan: Plan) {
  const fresh = await createPlan(project);
  const { confirmation: _, ...body } = plan;
  if (canonical(fresh) !== canonical(body))
    throw new Error('Stale or edited plan. Regenerate it from the current project.');
  return fresh;
}
export async function confirmPlan(
  project: Project,
  plan: Plan,
  reviewer: string,
  decisions: Decision[],
): Promise<Plan> {
  const fresh = await current(project, plan);
  if (plan.confirmation) throw new Error('A confirmed plan is locked. Create a separate review.');
  if (typeof reviewer !== 'string' || !reviewer.trim()) throw new Error('Human reviewer required');
  const review = structuredClone({ reviewer, decisions });
  resolveEntries(project, fresh.entries, review.decisions);
  return { ...fresh, confirmation: { ...review, digest: await hash({ plan: fresh, ...review }) } };
}
export async function validatePlan(project: Project, plan: Plan) {
  const fresh = await current(project, plan);
  if (!plan.confirmation) throw new Error('This plan is not confirmed');
  const { reviewer, decisions } = plan.confirmation;
  const checked = await confirmPlan(project, fresh, reviewer, decisions);
  if (canonical(checked) !== canonical(plan)) throw new Error('Invalid confirmation digest');
  return resolveEntries(project, fresh.entries, checked.confirmation!.decisions);
}

export function report(plan: Plan) {
  const { total, reusable, reuseRate, needsReview, archived } = plan.summary;
  return [
    plan.reviewMode ? '# RevCut · subtitle review only' : '# RevCut · revision review',
    '',
    reusable +
      '/' +
      total +
      ' auto-reusable (' +
      (reuseRate * 100).toFixed(1) +
      '%) · ' +
      needsReview +
      ' for review · ' +
      archived +
      ' archived',
    plan.confirmation ? 'Confirmed by ' + plan.confirmation.reviewer : 'Unconfirmed',
    '',
    '| Language | Cue | Action | Reason | Window µs | Overrun ms | Candidates |',
    '|---|---|---|---|---|---|---|',
    ...plan.entries.map((e) =>
      [
        '',
        e.lang,
        e.key,
        e.action,
        e.reasonCode,
        e.window ? e.window.startUs + '–' + e.window.endUs : '—',
        e.evidence.overrunMs,
        e.evidence.candidates.map((c) => c.cue.key).join(', '),
        '',
      ].join(' | '),
    ),
    '',
  ].join('\n');
}
