import { describe, it, expect } from 'vitest';
import { createPlan, confirmPlan, report, validatePlan } from '../src/core/plan.js';
import type { Decision } from '../src/spec/types.js';
import { asset, choices, cue, example, project } from './fixtures.js';

const decision = (extra: Partial<Decision> = {}): Decision => ({
  lang: 'zh',
  key: '001',
  lockedByHuman: true,
  ...extra,
});

describe('sealed review', () => {
  it('checks wording independently when both the speaker and price change', async () => {
    const p = project(
      cue({ text: '$49' }),
      cue({ text: '$99', speaker: 'new host' }),
      asset({ translation: '四十九美元' }),
    );
    const replacement = asset({
      translation: ' 四十九 美元 ',
      revision: 2,
      lockedByHuman: true,
      speaker: 'new host',
      wav: { ...asset().wav!, sha256: 'b'.repeat(64) },
    });
    await expect(confirmPlan(p, await createPlan(p), 'M', [decision({ replacement })])).rejects.toThrow(
      'translation',
    );
  });
  it('applies the example review, reuses the manually revised take and reports per cue', async () => {
    const p = example();
    const plan = await createPlan(p);
    const confirmed = await confirmPlan(p, plan, 'Editor', choices());
    expect(await createPlan(p)).toEqual(plan);
    expect(report(plan)).toContain('15/27 auto-reusable');
    expect(report(confirmed)).toContain('Confirmed by Editor');
    const lines = await validatePlan(p, confirmed);
    expect(lines).toHaveLength(27);
    expect(lines.find((l) => l.lang === 'en' && l.key === '6')?.asset.history?.[0]?.translation).toBe(
      'Thanks.',
    );
    expect(lines.find((l) => l.lang === 'zh' && l.key === '7')?.asset.translation).toContain('八折');
  });
  it('rejects an unconfirmed zero-conflict plan', async () => {
    const p = project();
    await expect(validatePlan(p, await createPlan(p))).rejects.toThrow('not confirmed');
  });
  it('requires a human reviewer', async () => {
    const p = project();
    await expect(confirmPlan(p, await createPlan(p), ' ', [])).rejects.toThrow('reviewer');
  });
  it('cannot confirm unresolved conflicts', async () => {
    const p = example();
    await expect(confirmPlan(p, await createPlan(p), 'Editor', [])).rejects.toThrow('Unresolved');
  });
  it('cannot edit a confirmed plan in place', async () => {
    const p = example();
    const plan = await confirmPlan(p, await createPlan(p), 'M', choices());
    await expect(confirmPlan(p, plan, 'Bot', choices())).rejects.toThrow('locked');
    plan.confirmation!.reviewer = 'Another name';
    await expect(validatePlan(p, plan)).rejects.toThrow('digest');
  });
  it.each(['baseMaster', 'revisedMaster', 'localizedTracks', 'evidence', 'summary', 'digest'])(
    'rejects stale %s',
    async (field) => {
      const p = project();
      const plan = await confirmPlan(p, await createPlan(p), 'M', []);
      if (field === 'baseMaster' || field === 'revisedMaster') p[field].version = 'different cut';
      if (field === 'localizedTracks') p.localizedTracks.zh![0]!.translation = 'Other';
      if (field === 'evidence') plan.entries[0]!.action = 'ADD_REQUIRED';
      if (field === 'summary') plan.summary.reusable = 100;
      if (field === 'digest') plan.confirmation!.digest = 'b'.repeat(64);
      await expect(validatePlan(p, plan)).rejects.toThrow();
    },
  );
  it('cannot edit auto remaps or locked inherited decisions with an agent patch', async () => {
    const p = project(cue(), cue(), asset({ lockedByHuman: true }));
    await expect(
      confirmPlan(p, await createPlan(p), 'Agent', [decision({ replacement: asset() })]),
    ).rejects.toThrow('cannot be overridden');
  });
  it('refuses a new take over a locked candidate after a mandatory revocation', async () => {
    const p = project(cue(), cue({ text: 'Changed' }), asset({ lockedByHuman: true }));
    await expect(
      confirmPlan(p, await createPlan(p), 'Bot', [
        decision({ replacement: asset({ revision: 2, lockedByHuman: true }) }),
      ]),
    ).rejects.toThrow('Human lock');
  });
  it('rejects a checked box without a new price recording', async () => {
    const p = project(cue({ text: '九折' }), cue({ text: '八折' }));
    await expect(confirmPlan(p, await createPlan(p), 'M', [decision()])).rejects.toThrow(
      'new translation',
    );
  });
  it('rejects old audio with a new path and translation', async () => {
    const p = example();
    const ds = choices();
    ds.find((d) => d.key === '7')!.replacement!.wav!.sha256 = p.localizedTracks.zh![6]!.wav!.sha256;
    await expect(confirmPlan(p, await createPlan(p), 'M', ds)).rejects.toThrow('recording');
  });
  it('rejects stale price text even with new audio', async () => {
    const p = example();
    const ds = choices();
    ds.find((d) => d.key === '7')!.replacement!.translation = p.localizedTracks.zh![6]!.translation;
    await expect(confirmPlan(p, await createPlan(p), 'M', ds)).rejects.toThrow('translation');
  });
  it('rejects changed text when ambiguity is resolved by selecting a candidate', async () => {
    const p = example();
    p.revisedMaster.cues[2]!.text = 'Thank you, save 10%';
    delete p.revisedMaster.cues[2]!.id;
    await expect(confirmPlan(p, await createPlan(p), 'M', choices())).rejects.toThrow();
  });
  it('does not claim one candidate twice', async () => {
    const p = example();
    const ds = choices();
    ds[0]!.baseKey = '3';
    await expect(confirmPlan(p, await createPlan(p), 'M', ds)).rejects.toThrow('already assigned');
  });
  it('refuses an unsupported field even on a plausible decision', async () => {
    const p = example();
    const ds = choices();
    Object.assign(ds[0]!, { autoApprove: true });
    await expect(confirmPlan(p, await createPlan(p), 'M', ds)).rejects.toThrow('fields');
  });
  it('allows explicit borrowing only inside genuine adjacent silence', async () => {
    const p = project(cue(), cue({ endUs: 2_400_000 }));
    const plan = await createPlan(p);
    const confirmed = await confirmPlan(p, plan, 'Editor', [
      decision({ window: { startUs: 1_000_000, endUs: 3_000_000 } }),
    ]);
    expect((await validatePlan(p, confirmed))[0]?.endUs).toBe(3_000_000);
    p.revisedMaster.durationUs = 2_900_000;
    await expect(
      confirmPlan(p, await createPlan(p), 'Editor', [
        decision({ window: { startUs: 1_000_000, endUs: 3_000_000 } }),
      ]),
    ).rejects.toThrow('window');
  });
  it('refuses borrowing over a protected fade', async () => {
    const p = project(cue(), cue({ fadeOutUs: 250_000 }));
    await expect(
      confirmPlan(p, await createPlan(p), 'M', [
        decision({ window: { startUs: 1_000_000, endUs: 3_000_000 } }),
      ]),
    ).rejects.toThrow('window');
  });
  it('requires explicit recording for a new line', async () => {
    const p = project(cue(), cue({ key: 'new', id: 'brand-new' }));
    const plan = await createPlan(p);
    await expect(confirmPlan(p, plan, 'M', [decision({ key: 'new' })])).rejects.toThrow('new recording');
    const confirmed = await confirmPlan(p, plan, 'M', [
      decision({
        key: 'new',
        replacement: asset({
          baseKey: 'new',
          lockedByHuman: true,
          wav: { ...asset().wav!, sha256: 'b'.repeat(64) },
        }),
      }),
    ]);
    expect((await validatePlan(p, confirmed))[0]?.asset.baseKey).toBe('new');
  });
});
