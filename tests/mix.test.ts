import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import {
  apply,
  confirmPlan,
  createPlan,
  inspectTake,
  verify,
  type Plan,
  type Project,
} from '../src/index.js';
import { readPcm, wavHeader } from '../src/core/wav.js';
import { duckingGain } from '../src/core/mix.js';
import { asset, cue, project } from './fixtures.js';

function audio(frames: number, left: number, right?: number) {
  const channels = right === undefined ? 1 : 2;
  const data = Buffer.alloc(frames * 2 * channels);
  for (let i = 0; i < frames; i++) {
    data.writeInt16LE(left, i * channels * 2);
    if (right !== undefined) data.writeInt16LE(right, i * 4 + 2);
  }
  return Buffer.concat([wavHeader(frames, channels), data]);
}
describe('integer M&E envelope', () => {
  let root: string, out: string, meTrack: string, p: Project, plan: Plan;
  beforeEach(async () => {
    root = mkdtempSync(join(tmpdir(), 'revcut-duck-'));
    out = join(root, 'delivery');
    meTrack = join(root, 'music.wav');
    writeFileSync(meTrack, audio(300000, 10000, -5000));
    writeFileSync(join(root, 'dry.wav'), audio(24000, 1000));
    p = project(cue(), cue(), asset({ wav: inspectTake(root, 'dry.wav') }));
    plan = await confirmPlan(p, await createPlan(p), 'Editor', []);
  });
  afterEach(() => rmSync(root, { recursive: true, force: true }));
  it('preserves both channels, smooths before the line and releases after it without changing the dry take', async () => {
    const receipt = await apply(p, plan, root, out, { meTrack });
    expect(await verify(p, plan, root, out, { meTrack })).toEqual(receipt);
    const dry = readFileSync(join(out, 'zh/stem.wav'));
    expect(dry.equals(readFileSync(join(out, 'zh.wav')))).toBe(true);
    const mix = readPcm(readFileSync(join(out, 'zh/mix.wav')));
    expect(mix).toMatchObject({ frames: 288000, rate: 48000, channels: 2 });
    const pair = (i: number) => [mix.pcm.readInt16LE(i * 4), mix.pcm.readInt16LE(i * 4 + 2)];
    expect(pair(0)).toEqual([10000, -5000]);
    expect(pair(47040)).toEqual([10000, -5000]);
    expect(pair(47520)).toEqual([6256, -3128]);
    expect(pair(48000)).toEqual([3512, -256]);
    expect(pair(72000)).toEqual([2512, -1256]);
    expect(pair(144000)).toEqual([2512, -1256]);
    expect(pair(146880)).toEqual([6256, -3128]);
    expect(pair(149760)).toEqual([10000, -5000]);
    expect(receipt.tracks[0]!.mix).toMatchObject({
      channels: 2,
      duckDb: -12,
      attackFrames: 960,
      releaseFrames: 5760,
      clippedSamples: 0,
    });
    expect(receipt.tracks[0]!.mix!.stemSha256).toBe(receipt.tracks[0]!.sha256);
  }, 15000);
  it('merges overlapping ramps by minimum gain and does not pump at adjacent cues', () => {
    const gain = duckingGain([
      { startUs: 0, endUs: 1000000 },
      { startUs: 1001000, endUs: 1300000 },
    ]);
    const first = gain(0);
    for (let i = 47999; i <= 48048; i++) expect(gain(i) - first).toBeLessThan(200);
  });
  it('saturates rather than wrapping, and pads a short mono bed to program length', async () => {
    writeFileSync(meTrack, audio(50000, 32767));
    writeFileSync(join(root, 'dry.wav'), audio(24000, 32000));
    p.localizedTracks.zh![0]!.wav = inspectTake(root, 'dry.wav');
    plan = await confirmPlan(p, await createPlan(p), 'Editor', []);
    const receipt = await apply(p, plan, root, out, { meTrack });
    expect(receipt.tracks[0]!.mix).toMatchObject({ channels: 1, clippedSamples: 2000 });
    const { pcm } = readPcm(readFileSync(join(out, 'zh/mix.wav')));
    expect(pcm.readInt16LE(48000 * 2)).toBe(32767);
    expect(pcm.readInt16LE(50000 * 2)).toBe(32000);
    expect(pcm.readInt16LE(72000 * 2)).toBe(0);
  });
  it.each(['zh/mix.wav', '_me/bed.wav', 'zh/stem.wav'])(
    'rejects tampered or missing %s',
    async (part) => {
      await apply(p, plan, root, out, { meTrack });
      const path = join(out, part);
      const bytes = readFileSync(path);
      bytes[bytes.length - 1] = 19;
      writeFileSync(path, bytes);
      await expect(verify(p, plan, root, out)).rejects.toThrow();
      unlinkSync(path);
      await expect(verify(p, plan, root, out)).rejects.toThrow();
    },
  );
  it('rejects substitution of the original bed and cleans up a failed staging folder', async () => {
    await apply(p, plan, root, out, { meTrack });
    writeFileSync(meTrack, audio(20000, 52));
    await expect(verify(p, plan, root, out, { meTrack })).rejects.toThrow('Changed M&E');
    writeFileSync(meTrack, 'not a WAV');
    const other = join(root, 'other');
    await expect(apply(p, plan, root, other, { meTrack })).rejects.toThrow();
    expect(existsSync(other)).toBe(false);
  });
});
