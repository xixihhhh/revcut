import type {
  Approval,
  Asset,
  Candidate,
  Cue,
  Entry,
  Project,
  Reason,
  Summary,
  Window,
} from '../spec/types.js';

const amount =
  /(?:[\p{N}]+(?:[.:,\/-][\p{N}]+)*|[零〇一二三四五六七八九十百千万亿兩两壹贰叁肆伍陆柒捌玖拾半]+|[$£¥€%折年月日円元]|\b(?:one|two|three|four|five|six|seven|eight|nine|ten|hundred|thousand|percent|million)\b)/giu;
const negative =
  /(?:不|无|沒|没|免|非|未|勿|禁|ない|ません|不可|\b(?:not|never|without|no|exclude[ds]?|cannot|free)\b|n['’]t\b)/giu;
const tokens = (s: string, re: RegExp) => JSON.stringify(s.normalize('NFKC').match(re) ?? []);

/** Classifiers explain higher-risk changes. Even an unclassified edit invalidates approval. */
export function changeReason(before: Cue, after: Cue): Reason | undefined {
  if (before.speaker !== after.speaker) return 'SPEAKER_CHANGED';
  if (tokens(before.text, negative) !== tokens(after.text, negative)) return 'NEGATION_CHANGED';
  if (tokens(before.text, amount) !== tokens(after.text, amount)) return 'NUMBER_OR_DATE_CHANGED';
  if (before.text !== after.text) return 'TEXT_CHANGED';
  if (before.semanticRevision !== after.semanticRevision) return 'REVISION_CHANGED';
}

export function usable(cue: Cue): Window {
  return { startUs: cue.startUs + (cue.fadeInUs ?? 0), endUs: cue.endUs - (cue.fadeOutUs ?? 0) };
}
export function limits(cues: Cue[], index: number, durationUs: number): Window {
  const cue = cues[index]!;
  const window = usable(cue);
  return {
    startUs: cue.fadeInUs ? window.startUs : (cues[index - 1]?.endUs ?? 0),
    endUs: cue.fadeOutUs ? window.endUs : (cues[index + 1]?.startUs ?? durationUs),
  };
}
const width = (w: Window) => w.endUs - w.startUs;
const normalized = (s: string) =>
  s
    .normalize('NFKC')
    .trim()
    .toLowerCase()
    .replace(/[\s\p{P}]/gu, '');

type Identity = Entry['evidence']['identity'];
interface Match {
  cues: Cue[];
  identity: Identity;
}

function matchCues(base: Cue[], revised: Cue[]): Match[] {
  const identified = new Map(base.filter((c) => c.id).map((c) => [c.id, c]));
  const reserved = new Set(revised.flatMap((c) => (c.id && identified.has(c.id) ? [c.id] : [])));
  const matches = revised.map((cue): Match => {
    const exact = cue.id && identified.get(cue.id);
    if (exact) return { cues: [exact], identity: 'id' };
    const possible = base.filter((c) => !(c.id && (cue.id || reserved.has(c.id))));
    const sameText = possible.filter((c) => normalized(c.text) === normalized(cue.text));
    const sameSource = possible.filter(
      (c) =>
        cue.source &&
        c.source &&
        c.source.uri === cue.source.uri &&
        c.source.inUs === cue.source.inUs &&
        c.source.outUs === cue.source.outUs,
    );
    if (sameSource.length === 1 && sameText.length <= 1) return { cues: sameSource, identity: 'source' };
    const candidates = possible.filter(
      (c) =>
        sameSource.includes(c) ||
        sameText.includes(c) ||
        (cue.source && c.source && c.source.uri === cue.source.uri && c.source.inUs === cue.source.inUs),
    );
    return { cues: candidates, identity: candidates.length ? 'uncertain' : 'none' };
  });
  // A single old take cannot silently satisfy two revised lines.
  const count = new Map<string, number>();
  for (const m of matches) for (const c of m.cues) count.set(c.key, (count.get(c.key) ?? 0) + 1);
  for (const m of matches) if (m.cues.some((c) => count.get(c.key)! > 1)) m.identity = 'uncertain';
  return matches;
}

function approvals(asset?: Asset | null): Approval {
  return {
    textApproved: asset?.textApproved ?? false,
    voiceApproved: asset?.voiceApproved ?? false,
    timingApproved: asset?.timingApproved ?? false,
    lockedByHuman: asset?.lockedByHuman ?? false,
  };
}
function decide(
  lang: string,
  project: Project,
  index: number,
  identity: Identity,
  candidates: Candidate[],
): Entry {
  const { cues, durationUs } = project.revisedMaster;
  const target = cues[index]!;
  const window = usable(target);
  const prev = cues[index - 1],
    next = cues[index + 1];
  const overlapUs = Math.max(
    0,
    (prev ? usable(prev).endUs : 0) - window.startUs,
    window.endUs - (next ? usable(next).startUs : durationUs),
  );
  const single = candidates.length === 1 ? candidates[0] : undefined;
  const asset = single?.asset;
  const textOnly = project.reviewMode === 'subtitles';
  const overrunUs = Math.max(0, (asset?.wav?.durationUs ?? 0) - width(window));
  const evidence: Entry['evidence'] = {
    target,
    candidates,
    identity,
    overrunUs,
    overrunMs: overrunUs / 1000,
    overlapUs,
    options: [],
  };
  const inherited = approvals(asset);
  const entry = (
    action: Entry['action'],
    reasonCode: Reason,
    flags: Approval,
    options: string[] = [],
  ): Entry => ({
    key: target.key,
    lang,
    action,
    reasonCode,
    window,
    approvals: flags,
    evidence: { ...evidence, options },
  });
  if (!candidates.length)
    return entry('ADD_REQUIRED', 'NO_MATCH', approvals(), [textOnly ? 'translate' : 'record']);
  if (identity === 'uncertain' || !single)
    return entry(
      'AMBIGUOUS_CONFLICT',
      'REPEATED_OR_UNCERTAIN',
      { ...approvals(), lockedByHuman: candidates.some((c) => c.asset?.lockedByHuman) },
      ['select-candidate', textOnly ? 'translate' : 'record'],
    );
  if (!asset)
    return entry('ADD_REQUIRED', 'MISSING_ASSET', approvals(), [textOnly ? 'translate' : 'record']);
  const change = changeReason(single.cue, target);
  if (change)
    return entry('REVOKE_APPROVAL', change, { ...approvals(), lockedByHuman: inherited.lockedByHuman }, [
      textOnly ? 'translate' : 'translate-and-record',
    ]);
  if (!inherited.textApproved || (!textOnly && !inherited.voiceApproved))
    return entry('REVOKE_APPROVAL', 'UNAPPROVED', { ...inherited, timingApproved: false }, [
      textOnly ? 'review-translation' : 'review-take',
    ]);
  if (overrunUs || overlapUs || !inherited.timingApproved) {
    const options = overrunUs ? ['shorten-translation', 're-record'] : ['review-window'];
    if (overrunUs && !overlapUs && width(limits(cues, index, durationUs)) >= (asset.wav?.durationUs ?? 0))
      options.push('borrow-silence');
    return entry(
      'TIMING_CONFLICT',
      overlapUs ? 'OVERLAP' : overrunUs ? 'WINDOW_TOO_SHORT' : 'TIMING_UNAPPROVED',
      { ...inherited, timingApproved: false },
      options,
    );
  }
  return entry('AUTO_REMAP', identity === 'id' ? 'STABLE_ID' : 'SAME_SOURCE', inherited);
}

export function merge(project: Project): { entries: Entry[]; summary: Summary } {
  const matches = matchCues(project.baseMaster.cues, project.revisedMaster.cues);
  const entries: Entry[] = [];
  const used = new Set(matches.flatMap((m) => m.cues.map((c) => c.key)));
  for (const lang of Object.keys(project.localizedTracks).sort()) {
    const assets = new Map(project.localizedTracks[lang]!.map((a) => [a.baseKey, a]));
    const candidate = (cue: Cue): Candidate => ({ cue, asset: assets.get(cue.key) ?? null });
    matches.forEach((match, i) =>
      entries.push(decide(lang, project, i, match.identity, match.cues.map(candidate))),
    );
    for (const cue of project.baseMaster.cues) {
      if (used.has(cue.key)) continue;
      entries.push({
        lang,
        key: cue.key,
        action: 'ORPHAN_ARCHIVED',
        reasonCode: 'DELETED',
        window: null,
        approvals: approvals(assets.get(cue.key)),
        evidence: {
          target: null,
          candidates: [candidate(cue)],
          identity: 'none',
          overrunUs: 0,
          overrunMs: 0,
          overlapUs: 0,
          options: [],
        },
      });
    }
  }
  const archived = entries.filter((e) => e.action === 'ORPHAN_ARCHIVED').length;
  const total = entries.length - archived;
  const reusable = entries.filter((e) => e.action === 'AUTO_REMAP').length;
  return {
    entries,
    summary: {
      total,
      reusable,
      reuseRate: total ? reusable / total : 0,
      needsReview: total - reusable,
      archived,
    },
  };
}
