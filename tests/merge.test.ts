import { describe, expect, it } from 'vitest';
import { merge, parseProject } from '../src/index.js';
import type { Project } from '../src/spec/types.js';
import { asset, cue, example, project } from './fixtures.js';

describe('strict review inheritance', () => {
  it.each([
    ['现在打九折', '现在打八折', 'NUMBER_OR_DATE_CHANGED'],
    ['$49', '$99', 'NUMBER_OR_DATE_CHANGED'],
    ['2026-11-12', '2026-12-12', 'NUMBER_OR_DATE_CHANGED'],
    ['20%', '2%', 'NUMBER_OR_DATE_CHANGED'],
    ['１万円', '２万円', 'NUMBER_OR_DATE_CHANGED'],
    ['12.50 USD', '1250 USD', 'NUMBER_OR_DATE_CHANGED'],
    ['March 1', 'March 7', 'NUMBER_OR_DATE_CHANGED'],
    ['¥45.50', '¥45.90', 'NUMBER_OR_DATE_CHANGED'],
    ['Buy one ticket', 'Buy two tickets', 'NUMBER_OR_DATE_CHANGED'],
    ['不含税', '含税', 'NEGATION_CHANGED'],
    ['免运费', '运费', 'NEGATION_CHANGED'],
    ['Tax not included', 'Tax included', 'NEGATION_CHANGED'],
    ['You cannot return it', 'You can return it', 'NEGATION_CHANGED'],
    ['Without sugar', 'With sugar', 'NEGATION_CHANGED'],
    ['使えません', '使えます', 'NEGATION_CHANGED'],
    ['I am the buyer', 'I am the seller', 'TEXT_CHANGED'],
    ['Please sign here.', 'Please sign there.', 'TEXT_CHANGED'],
    ['10 USD', '10 EUR', 'TEXT_CHANGED'],
    ['OK', 'Ok', 'TEXT_CHANGED'],
    ['Free trial', 'Paid trial', 'NEGATION_CHANGED'],
  ])('%s → %s always revokes text and voice', (before, after, reason) => {
    const { entries } = merge(project(cue({ text: before }), cue({ text: after })));
    expect(entries[0]).toMatchObject({
      action: 'REVOKE_APPROVAL',
      reasonCode: reason,
      approvals: { textApproved: false, voiceApproved: false, timingApproved: false },
    });
    expect(entries[0]?.evidence.candidates[0]?.asset?.voiceApproved).toBe(true);
  });
  it('speaker identity changes despite identical text', () => {
    expect(merge(project(cue(), cue({ speaker: 'other' }))).entries[0]?.reasonCode).toBe(
      'SPEAKER_CHANGED',
    );
  });
  it('semantic revision changes despite identical text', () => {
    expect(merge(project(cue(), cue({ semanticRevision: 2 }))).entries[0]?.reasonCode).toBe(
      'REVISION_CHANGED',
    );
  });
  it.each(['textApproved', 'voiceApproved', 'timingApproved'] as const)(
    'does not invent missing %s',
    (field) => {
      const e = merge(project(cue(), cue(), asset({ [field]: false }))).entries[0]!;
      expect(e.approvals[field]).toBe(false);
      expect(e.action).not.toBe('AUTO_REMAP');
    },
  );
  it('revokes effective permissions but preserves an immutable locked candidate', () => {
    const p = project(cue(), cue({ text: 'New meaning' }), asset({ lockedByHuman: true }));
    const old = structuredClone(p);
    const e = merge(p).entries[0]!;
    expect(e.approvals).toEqual({
      textApproved: false,
      voiceApproved: false,
      timingApproved: false,
      lockedByHuman: true,
    });
    expect(e.evidence.candidates[0]!.asset).toEqual(p.localizedTracks.zh![0]);
    expect(p).toEqual(old);
  });
});

describe('identity and time', () => {
  it.each([0, 3_000_000, 3_000_001])(
    'maps a moved range at %i µs without changing a locked take',
    (startUs) => {
      const p = project(
        cue(),
        cue({ startUs, endUs: startUs + 2_000_000 }),
        asset({ lockedByHuman: true }),
      );
      const e = merge(p).entries[0]!;
      expect(e.action).toBe('AUTO_REMAP');
      expect(e.window?.startUs).toBe(startUs);
      expect(e.approvals.lockedByHuman).toBe(true);
      expect(e.evidence.candidates[0]?.asset?.wav).toEqual(p.localizedTracks.zh![0]!.wav);
    },
  );
  it('accepts a unique unchanged source when IDs are absent', () => {
    const p = project();
    delete p.baseMaster.cues[0]!.id;
    delete p.revisedMaster.cues[0]!.id;
    expect(merge(p).entries[0]).toMatchObject({ action: 'AUTO_REMAP', reasonCode: 'SAME_SOURCE' });
    p.revisedMaster.cues[0]!.text = 'Save 50%';
    expect(merge(p).entries[0]?.action).toBe('REVOKE_APPROVAL');
  });
  it('never treats position or text-only similarity as authorisation', () => {
    const p = project();
    for (const c of [p.baseMaster.cues[0]!, p.revisedMaster.cues[0]!]) {
      delete c.id;
      delete c.source;
    }
    expect(merge(p).entries[0]?.action).toBe('AMBIGUOUS_CONFLICT');
  });
  it('keeps both ambiguous candidates with human history even when order is swapped', () => {
    const p = example();
    const ambiguous = merge(p).entries.filter((e) => e.action === 'AMBIGUOUS_CONFLICT');
    expect(ambiguous).toHaveLength(6);
    for (const e of ambiguous) {
      expect(e.evidence.candidates.map((c) => c.cue.key)).toEqual(['3', '6']);
      expect(e.evidence.candidates[0]!.asset!.history).toHaveLength(1);
      expect(e.evidence.candidates[0]!.asset!.lockedByHuman).toBe(true);
    }
  });
  it('blocks even a one-to-many mapping with no stable target identity', () => {
    const p = project();
    delete p.revisedMaster.cues[0]!.id;
    p.revisedMaster.cues.push({
      ...p.revisedMaster.cues[0]!,
      key: '002',
      startUs: 3_000_000,
      endUs: 5_000_000,
    });
    expect(merge(p).entries.map((e) => e.action)).toEqual(['AMBIGUOUS_CONFLICT', 'AMBIGUOUS_CONFLICT']);
  });
  it('new stable IDs and deleted assets are disjoint even at the same time', () => {
    const p = project(cue(), cue({ id: 'other' }), asset({ lockedByHuman: true }));
    const result = merge(p);
    expect(result.entries.map((e) => e.action)).toEqual(['ADD_REQUIRED', 'ORPHAN_ARCHIVED']);
    expect(result.entries[1]?.evidence.candidates[0]?.asset).toEqual(p.localizedTracks.zh![0]);
    expect(result.summary).toEqual({ total: 1, archived: 1, reusable: 0, reuseRate: 0, needsReview: 1 });
  });
  it('requires a translation for missing language assets', () => {
    const p = project();
    p.localizedTracks.zh = [];
    expect(merge(p).entries[0]?.reasonCode).toBe('MISSING_ASSET');
  });
  it('measures 600 ms and offers only legal remedies', () => {
    const e = merge(project(cue(), cue({ endUs: 2_400_000 }))).entries[0]!;
    expect(e).toMatchObject({
      action: 'TIMING_CONFLICT',
      approvals: { textApproved: true, voiceApproved: true, timingApproved: false },
      evidence: {
        overrunMs: 600,
        overrunUs: 600_000,
        options: ['shorten-translation', 're-record', 'borrow-silence'],
      },
    });
  });
  it('excludes fades from available time with microsecond precision', () => {
    const e = merge(project(cue(), cue({ fadeInUs: 777, fadeOutUs: 2 }))).entries[0]!;
    expect(e.evidence.overrunMs).toBe(0.779);
    expect(e.evidence.options).not.toContain('borrow-silence');
    expect(e.window).toEqual({ startUs: 1_000_777, endUs: 2_999_998 });
  });
  it('flags overlap on both sides', () => {
    const p = project();
    for (const master of [p.baseMaster, p.revisedMaster])
      master.cues.push(cue({ id: 'two', key: '002', startUs: 2_990_000, endUs: 4_990_000 }));
    p.localizedTracks.zh!.push(asset({ baseKey: '002' }));
    expect(merge(p).entries.map((e) => [e.reasonCode, e.evidence.overlapUs])).toEqual([
      ['OVERLAP', 10_000],
      ['OVERLAP', 10_000],
    ]);
  });
  it('has deterministic language order, summary and stable evidence after rerun', () => {
    const p = example(),
      first = merge(p);
    p.localizedTracks = Object.fromEntries(Object.entries(p.localizedTracks).reverse());
    expect(merge(p)).toEqual(first);
    expect(first.summary).toMatchObject({ total: 27, needsReview: 12, reusable: 15 });
  });
});

describe('project format', () => {
  const invalid: [string, (p: Project) => void][] = [
    ['negative', (p) => (p.revisedMaster.cues[0]!.startUs = -1)],
    ['fractional', (p) => (p.revisedMaster.durationUs = 1.1)],
    ['unsafe', (p) => (p.revisedMaster.durationUs = Number.MAX_SAFE_INTEGER + 1)],
    ['bad sha', (p) => (p.localizedTracks.zh![0]!.wav!.sha256 = 'xx')],
    ['outside', (p) => (p.localizedTracks.zh![0]!.wav!.path = '../private.wav')],
    ['absolute', (p) => (p.localizedTracks.zh![0]!.wav!.path = '/tmp/test.wav')],
    ['empty', (p) => (p.localizedTracks.zh![0]!.translation = '  ')],
    ['extra fields', (p) => Object.assign(p, { approved: true })],
    ['bad language', (p) => (p.localizedTracks['../fr'] = [])],
    ['case collision', (p) => (p.localizedTracks.ZH = [])],
    ['duplicate asset', (p) => p.localizedTracks.zh!.push(asset())],
    ['dangling', (p) => (p.localizedTracks.zh![0]!.baseKey = 'bad')],
    ['duplicate key', (p) => p.baseMaster.cues.push(cue({ id: 'new' }))],
    ['duplicate ID', (p) => p.baseMaster.cues.push(cue({ key: 'new' }))],
    ['reverse', (p) => (p.baseMaster.cues[0]!.endUs = 1)],
    ['fade', (p) => (p.baseMaster.cues[0]!.fadeOutUs = 2_000_000)],
    [
      'bad history',
      (p) =>
        (p.localizedTracks.zh![0]!.history = [{ revision: 1, translation: 'before', reviewer: 'A' }]),
    ],
    [
      'subtitle injection',
      (p) => (p.localizedTracks.zh![0]!.translation = 'ok\n\n99\n00:00:01,000 --> 00:00:05,000'),
    ],
  ];
  it.each(invalid)('rejects %s', (_, edit) => {
    const p = project();
    edit(p);
    expect(() => parseProject(p)).toThrow();
  });
});
