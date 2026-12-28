import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { createPlan, confirmPlan } from '../src/core/plan.js';
import { review, tryExport, voices } from '../web/dub-trial.js';
import audio from '../web/dub-audio.json' with { type: 'json' };

describe('15-second listening exercise', () => {
  it('keeps two shot fragments together and revokes only the fourth ledger take', async () => {
    const original = review('keys', false);
    expect(original.summary).toMatchObject({ total: 27, reusable: 15, needsReview: 12 });
    expect(original.rows[3]).toMatchObject({ key: '2', lang: 'en', action: 'AUTO_REMAP' });
    for (const row of original.rows) {
      const { startUs, endUs } = row.window!;
      expect(audio.cuts.filter((cut) => cut * 1e6 > startUs && cut * 1e6 < endUs)).toHaveLength(1);
    }
    const revoked = review('keys', true);
    expect(revoked.summary).toMatchObject({ reusable: 14, needsReview: 13 });
    expect(revoked.rows[3]).toMatchObject({ action: 'REVOKE_APPROVAL', reasonCode: 'UNAPPROVED' });
    expect(revoked.rows.filter((row, i) => row.action !== original.rows[i]!.action)).toEqual([
      revoked.rows[3],
    ]);
    expect(tryExport(original)).toBe(7);
    expect(tryExport(revoked)).toBe(4);
    const plan = await createPlan(revoked.project);
    await expect(confirmPlan(revoked.project, plan, 'Test editor', [])).rejects.toThrow(
      'Unresolved REVOKE_APPROVAL: en/2',
    );
    expect(review('keys', false)).toEqual(original);
  });

  it('requires all three tracks to be heard after a bed change, in either order', () => {
    expect(audio.beds.rain.bedSha256).not.toBe(audio.beds.keys.bedSha256);
    for (const revoked of [false, true]) {
      const changed = review('rain', revoked);
      expect(changed.summary).toMatchObject({ total: 27, reusable: 0, needsReview: 27 });
      expect(changed.rows.every((row) => row.action !== 'AUTO_REMAP')).toBe(true);
      expect(tryExport(changed)).toBe(1);
    }
    expect(review('keys', false).summary.reusable).toBe(15);
  });

  it('ships ten non-silent 15-second local Opus clips in the offline shell', () => {
    const worker = readFileSync('docs/sw.js', 'utf8');
    const html = readFileSync('docs/index.html', 'utf8');
    expect(html).toContain('href="./dub-review-demo.html"');
    for (const file of ['dub-review-demo.html', 'dub-review.js', 'dub-review.css'])
      expect(worker).toContain('./' + file);
    expect(voices).toEqual(['en', 'ja', 'zh']);
    let bytes = 0;
    for (const [bed, data] of Object.entries(audio.beds)) {
      expect(data).toMatchObject({ duckDb: -12, attackFrames: 960, releaseFrames: 5760 });
      expect(data.raw).toHaveLength(750);
      for (const cue of audio.project.revisedMaster.cues) {
        const i = Math.floor((cue.startUs + cue.endUs) / 40000);
        expect(Math.abs(data.duck[i]! - data.raw[i]! * 10 ** (-12 / 20))).toBeLessThan(1);
      }
      for (const track of [...voices, 'duck', 'raw']) {
        const file = 'assets/dub/' + bed + '-' + track + '.ogg';
        expect(worker).toContain('./' + file);
        const encoded = readFileSync('docs/' + file);
        bytes += encoded.length;
        expect(encoded.equals(readFileSync('web/' + file))).toBe(true);
        const pcm = execFileSync(
          'ffmpeg',
          ['-v', 'error', '-i', 'docs/' + file, '-f', 's16le', '-ar', '48000', '-ac', '1', 'pipe:1'],
          { maxBuffer: 2000000 },
        );
        expect(pcm.length).toBe(15 * 48000 * 2);
        expect(pcm.some((b) => b !== 0)).toBe(true);
      }
    }
    expect(bytes).toBeLessThan(600_000);
  }, 60000);
});
