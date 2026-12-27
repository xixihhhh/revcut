import { createHash } from 'node:crypto';
import { closeSync, openSync, readSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { isAbsolute, relative, resolve, sep } from 'node:path';
import { spawnSync } from 'node:child_process';
import { durationUs, RATE } from './time.js';
import type { Project, Resolved, Wav } from '../spec/types.js';

export const sha256 = (data: Buffer) => createHash('sha256').update(data).digest('hex');

/** Read the actual RIFF chunks. LIST and other ancillary chunks can precede data. */
export function readPcm(bytes: Buffer) {
  const name = (i: number) => bytes.toString('ascii', i, i + 4);
  if (
    bytes.length < 44 ||
    name(0) !== 'RIFF' ||
    name(8) !== 'WAVE' ||
    bytes.readUInt32LE(4) + 8 !== bytes.length
  )
    throw new Error('Invalid or truncated RIFF/WAVE');
  let rate = 0,
    channels = 0;
  let pcm: Buffer | undefined;
  for (let pos = 12; pos < bytes.length;) {
    if (pos + 8 > bytes.length) throw new Error('Truncated WAV chunk');
    const size = bytes.readUInt32LE(pos + 4);
    const data = pos + 8;
    if (data + size > bytes.length) throw new Error('Truncated WAV data');
    if (name(pos) === 'fmt ') {
      if (rate || size < 16 || bytes.readUInt16LE(data) !== 1 || bytes.readUInt16LE(data + 14) !== 16)
        throw new Error('Use 16-bit PCM WAV');
      channels = bytes.readUInt16LE(data + 2);
      rate = bytes.readUInt32LE(data + 4);
      if (
        ![1, 2].includes(channels) ||
        rate < 8000 ||
        rate > 192000 ||
        bytes.readUInt16LE(data + 12) !== channels * 2 ||
        bytes.readUInt32LE(data + 8) !== channels * 2 * rate
      )
        throw new Error('Invalid sample rate or channel layout');
    }
    if (name(pos) === 'data') {
      if (pcm) throw new Error('Multiple WAV data chunks');
      pcm = bytes.subarray(data, data + size);
    }
    pos = data + size + (size % 2);
  }
  if (!pcm?.length || !rate || pcm.length % (2 * channels))
    throw new Error('Missing PCM or partial sample');
  const frames = pcm.length / (channels * 2);
  return { rate, channels, frames, pcm, durationUs: durationUs(frames, rate) };
}

function inside(root: string, file: string) {
  const base = realpathSync(root);
  const path = realpathSync(resolve(base, file));
  const rel = relative(base, path);
  if (
    isAbsolute(file) ||
    isAbsolute(rel) ||
    rel === '..' ||
    rel.startsWith('..' + sep) ||
    !statSync(path).isFile()
  )
    throw new Error('File outside project: ' + file);
  return path;
}
export function readInside(root: string, file: string) {
  return readFileSync(inside(root, file));
}
export function checkMasters(project: Project, root: string) {
  const chunk = Buffer.allocUnsafe(1024 * 1024);
  for (const { media } of [project.baseMaster, project.revisedMaster]) {
    if (!media) continue;
    const fd = openSync(inside(root, media.path), 'r');
    const hash = createHash('sha256');
    try {
      for (;;) {
        const read = readSync(fd, chunk);
        if (!read) break;
        hash.update(chunk.subarray(0, read));
      }
    } finally {
      closeSync(fd);
    }
    if (hash.digest('hex') !== media.sha256) throw new Error('Master SHA-256 mismatch: ' + media.path);
  }
}
export function inspectTake(root: string, path: string): Wav {
  const bytes = readInside(root, path);
  return { path, sha256: sha256(bytes), durationUs: readPcm(bytes).durationUs };
}
export function checkedSelection(root: string, line: Resolved) {
  const bytes = checkedAudio(root, line.asset.wav);
  if (line.superseded) {
    const old = readPcm(checkedAudio(root, line.superseded));
    const next = readPcm(bytes);
    if (old.pcm.equals(next.pcm))
      throw new Error('Revoked recording reused: ' + line.lang + '/' + line.key);
  }
  return bytes;
}
export function checkedAudio(root: string, wav: Wav) {
  const bytes = readInside(root, wav.path);
  if (sha256(bytes) !== wav.sha256) throw new Error('WAV SHA-256 mismatch: ' + wav.path);
  if (readPcm(bytes).durationUs !== wav.durationUs) throw new Error('WAV duration mismatch: ' + wav.path);
  return bytes;
}
export function media(tool: 'ffmpeg' | 'ffprobe', args: string[], input?: Buffer): Buffer {
  const result = spawnSync(tool, ['-v', 'error', ...args], {
    input,
    windowsHide: true,
    maxBuffer: 256 * 1024 * 1024,
  });
  if (result.error) throw new Error(tool + ' unavailable or failed: ' + result.error.message);
  if (result.status !== 0) throw new Error(tool + ' failed: ' + result.stderr.toString().trim());
  return result.stdout;
}
export function decode(bytes: Buffer) {
  return media(
    'ffmpeg',
    [
      '-nostdin',
      '-protocol_whitelist',
      'pipe',
      '-f',
      'wav',
      '-i',
      'pipe:0',
      '-map',
      '0:a:0',
      '-ac',
      '1',
      '-ar',
      String(RATE),
      '-f',
      's16le',
      'pipe:1',
    ],
    bytes,
  );
}
