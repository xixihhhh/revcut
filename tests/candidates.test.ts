import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { copyFileSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { tmpdir } from 'node:os';
import {
  apply,
  confirmPlan,
  createPlan,
  generateCandidates,
  inspectTake,
  verify,
  type Project,
  type Decision,
} from '../src/index.js';
import { asset, course, cue, project } from './fixtures.js';

describe('local replacement candidates', () => {
  let root: string, out: string, adapter: string, p: Project;
  const reference = resolve('examples/tts/reference.mjs');
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'revcut-candidates-'));
    out = join(root, 'new');
    adapter = join(root, 'test.mjs');
    copyFileSync(join(course, 'en/1.wav'), join(root, 'old.wav'));
    const old = asset({ wav: inspectTake(root, 'old.wav'), translation: 'Old' });
    p = project(cue(), cue({ text: 'Updated' }), old);
    const same = cue({ key: 'same', id: 'stable', startUs: 3100000, endUs: 4800000 });
    p.baseMaster.cues.push(same);
    p.localizedTracks.zh!.push({ ...old, baseKey: 'same', lockedByHuman: true });
    p.revisedMaster.cues.push(same, cue({ key: 'added', id: 'extra', startUs: 4900000, endUs: 5900000 }));
    writeFileSync(
      adapter,
      "import {appendFileSync} from 'node:fs';import {synthesize as make} from " +
        JSON.stringify(pathToFileURL(reference).href) +
        ';' +
        "export default async req=>{appendFileSync(new URL('./calls',import.meta.url),req.key+' ');return {wav:make(req),lockedByHuman:true,textApproved:true,voiceApproved:true,timingApproved:true}}",
    );
  });
  afterEach(() => rmSync(root, { recursive: true, force: true }));
  it('calls only revoked and new cues, ignores adapter approvals and enforces an independent confirmation', async () => {
    const plan = await createPlan(p);
    expect(plan.entries.map((e) => e.action)).toEqual(['REVOKE_APPROVAL', 'AUTO_REMAP', 'ADD_REQUIRED']);
    const result = await generateCandidates(p, plan, root, out, adapter, [
      { lang: 'zh', key: '001', translation: '新词' },
    ]);
    expect(readFileSync(join(root, 'calls'), 'utf8')).toBe('001 added ');
    expect(result).toMatchObject({ generated: 2, skippedAutoRemap: 1, requiresHumanReview: true });
    const decisions: Decision[] = JSON.parse(readFileSync(join(out, 'decisions.json'), 'utf8'));
    expect(decisions[0]!.replacement).toMatchObject({
      translation: '新词',
      revision: 2,
      lockedByHuman: false,
      textApproved: false,
      voiceApproved: false,
      timingApproved: false,
    });
    await expect(apply(p, plan, root, join(root, 'draft'))).rejects.toThrow('not confirmed');
    await expect(confirmPlan(p, plan, 'Editor', decisions)).rejects.toThrow('unlocked');
    for (const d of decisions) {
      d.lockedByHuman = true;
      d.replacement!.lockedByHuman = true;
    }
    await expect(confirmPlan(p, plan, 'Editor', decisions)).rejects.toThrow('independent approvals');
    for (const d of decisions)
      Object.assign(d.replacement!, { voiceApproved: true, timingApproved: true, textApproved: true });
    const confirmed = await confirmPlan(p, plan, 'Editor', decisions);
    const delivery = join(root, 'signed');
    const built = await apply(p, confirmed, root, delivery);
    expect(await verify(p, confirmed, root, delivery)).toEqual(built);
    await expect(generateCandidates(p, confirmed, root, join(root, 'again'), adapter)).rejects.toThrow(
      'locked',
    );
  }, 15000);
  it('does not load an adapter when the only changed cue is locked', async () => {
    p.localizedTracks.zh![0]!.lockedByHuman = true;
    p.revisedMaster.cues.pop();
    writeFileSync(adapter, 'throw new Error("forbidden import")');
    const result = await generateCandidates(p, await createPlan(p), root, out, adapter);
    expect(result).toMatchObject({ generated: 0, skippedLocks: ['zh/001'], skippedAutoRemap: 1 });
  });
  it('validates the exact draft and paths before calling, and removes partial output on invalid bytes', async () => {
    const plan = await createPlan(p);
    await expect(generateCandidates(p, plan, root, root + '-outside', adapter)).rejects.toThrow('inside');
    await expect(
      generateCandidates(p, plan, root, out, adapter, [{ lang: 'zh', key: 'same', translation: 'x' }]),
    ).rejects.toThrow('unlocked');
    await expect(generateCandidates(p, { ...plan, entries: [] }, root, out, adapter)).rejects.toThrow(
      'Stale',
    );
    expect(existsSync(join(root, 'calls'))).toBe(false);
    writeFileSync(adapter, 'export const synthesize=()=>Buffer.from("broken")');
    await expect(generateCandidates(p, plan, root, out, adapter)).rejects.toThrow('RIFF');
    expect(existsSync(out)).toBe(false);
  });
});
