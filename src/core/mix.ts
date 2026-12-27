import { closeSync, mkdirSync, openSync, statSync, writeSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { Resolved } from '../spec/types.js';
import { frame, RATE } from './time.js';
import { media, openStem, wavHeader } from './wav.js';

export interface MixOptions {
  /** An explicit local mono or stereo WAV. No program or plan field may select this file. */
  meTrack?: string;
}

export const bedFile = '_me/bed.wav';
export const envelope = { duckDb: -12, attackFrames: 960, releaseFrames: 5760 } as const;
const unity = 1 << 20;
const duck = Math.round(unity * 10 ** (envelope.duckDb / 20));
const ramp = (frames: number) =>
  Int32Array.from({ length: frames + 1 }, (_, i) => {
    const t = i / frames;
    return duck + Math.round((unity - duck) * t * t * (3 - 2 * t));
  });
const attack = ramp(envelope.attackFrames);
const release = ramp(envelope.releaseFrames);

/** Evaluate a smoothstep envelope on absolute integer frames, independent of block boundaries.
 * The lower gain wins when the release of one line meets the attack of the next. */
export function duckingGain(lines: Pick<Resolved, 'startUs' | 'endUs'>[]) {
  const windows = lines.map((l) => ({ start: frame(l.startUs), end: frame(l.endUs) }));
  let next = 0;
  return (sample: number) => {
    while (next < windows.length && sample >= windows[next]!.end) next++;
    const active = windows[next];
    if (active && sample >= active.start) return duck;
    const prev = windows[next - 1];
    const fadeIn = prev ? (release[sample - prev.end] ?? unity) : unity;
    const fadeOut = active ? (attack[active.start - sample] ?? unity) : unity;
    return Math.min(fadeIn, fadeOut);
  };
}

export function normalizeBed(path: string, out: string, frames: number) {
  const input = resolve(path);
  if (!statSync(input).isFile()) throw new Error('Choose a local M&E WAV file.');
  const args = ['-protocol_whitelist', 'file', '-f', 'wav'];
  const probe = JSON.parse(
    media('ffprobe', [
      ...args,
      '-show_entries',
      'stream=channels,duration_ts',
      '-of',
      'json',
      input,
    ]).toString(),
  );
  const channels = probe.streams?.[0]?.channels;
  if (![1, 2].includes(channels) || !(Number(probe.streams[0].duration_ts) > 0))
    throw new Error('Choose a non-empty mono or stereo M&E WAV.');
  wavHeader(frames, channels);
  mkdirSync(join(out, '_me'));
  // Stream directly to disk. The order of trim and pad is defined on the 48 kHz clock.
  media('ffmpeg', [
    '-nostdin',
    '-n',
    '-xerror',
    ...args,
    '-i',
    input,
    '-map',
    '0:a:0',
    '-map_metadata',
    '-1',
    '-af',
    'aresample=' + RATE + ',apad=whole_len=' + frames + ',atrim=end_sample=' + frames,
    '-ar',
    String(RATE),
    '-ac',
    String(channels),
    '-c:a',
    'pcm_s16le',
    '-fflags',
    '+bitexact',
    '-f',
    'wav',
    join(out, bedFile),
  ]);
}

export function processMix(
  out: string,
  lang: string,
  lines: Resolved[],
  total: number,
  mode: 'write' | 'verify',
) {
  const stem = lang + '/stem.wav';
  const mix = lang + '/mix.wav';
  const gainAt = duckingGain(lines);
  const bed = openStem(out, bedFile, 'bed');
  let dry: ReturnType<typeof openStem> | undefined;
  let result: ReturnType<typeof openStem> | undefined;
  let fd: number | undefined;
  let clippedSamples = 0;
  try {
    dry = openStem(out, stem);
    if (mode === 'write') fd = openSync(join(out, mix), 'wx');
    else result = openStem(out, mix, bed.channels);
    if (bed.frames !== total || dry.frames !== total || (result && result.frames !== total))
      throw new Error('M&E, stem or mix length differs from the approved program: ' + lang);
    const write = (block: Buffer) => {
      for (let offset = 0; offset < block.length;) {
        const n = writeSync(fd!, block, offset, block.length - offset);
        if (!n) throw new Error('Could not write mixed audio');
        offset += n;
      }
    };
    if (mode === 'write') write(wavHeader(total, bed.channels));
    for (let start = 0; start < total; start += 16384) {
      const n = Math.min(total - start, 16384);
      const music = bed.readFrames(start, n);
      const voice = dry.readFrames(start, n);
      const actual = result?.readFrames(start, n);
      const block = Buffer.allocUnsafe(music.length);
      for (let i = 0, pos = 0; i < n; i++) {
        const gain = gainAt(start + i);
        const speech = voice.readInt16LE(i * 2);
        for (let c = 0; c < bed.channels; c++, pos += 2) {
          const value = speech + Math.round((music.readInt16LE(pos) * gain) / unity);
          if (value > 32767 || value < -32768) clippedSamples++;
          block.writeInt16LE(Math.max(-32768, Math.min(32767, value)), pos);
        }
      }
      if (actual) {
        if (!block.equals(actual))
          throw new Error('M&E mix mismatch at or after frame ' + start + ': ' + lang);
      } else write(block);
    }
    return {
      stem,
      mix,
      bed: bedFile,
      channels: bed.channels,
      frames: total,
      sampleRate: RATE,
      ...envelope,
      clippedSamples,
      stemSha256: dry.digest(),
      bedSha256: bed.digest(),
      sha256: result?.digest(),
    };
  } finally {
    if (fd !== undefined) closeSync(fd);
    result?.close();
    dry?.close();
    bed.close();
  }
}
