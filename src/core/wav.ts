import { createHash } from 'node:crypto';
import { closeSync, fstatSync, openSync, readSync, readFileSync, realpathSync, statSync } from 'node:fs';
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
    timeout: 120_000,
  });
  if (result.error) throw new Error(tool + ' unavailable or failed: ' + result.error.message);
  if (result.status !== 0) throw new Error(tool + ' failed: ' + result.stderr.toString().trim());
  return result.stdout;
}
export function decode(bytes: Buffer) {
  const source = readPcm(bytes);
  if (source.channels === 1 && source.rate === RATE) return source.pcm;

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

/** The delivery reader skips ancillary RIFF chunks, including LIST from older FFmpeg builds.
 * Only the caller's current comparison block is resident. Reject partial or duplicate data. */
export function openStem(root: string, file: string) {
  const path = inside(root, file);
  const fd = openSync(path, 'r');
  try {
    const size = fstatSync(fd).size;
    function read(start: number, length: number) {
      if (start < 0 || start + length > size) throw new Error('Truncated delivery');
      const data = Buffer.allocUnsafe(length);
      for (let offset = 0; offset < length;) {
        const n = readSync(fd, data, offset, length - offset, start + offset);
        if (!n) throw new Error('Truncated delivery');
        offset += n;
      }
      return data;
    }
    const header = read(0, 12);
    if (
      header.toString('ascii', 0, 4) !== 'RIFF' ||
      header.toString('ascii', 8) !== 'WAVE' ||
      header.readUInt32LE(4) + 8 !== size
    )
      throw new Error('Invalid delivery header');
    let format = false;
    let dataOffset = 0;
    let bytes = 0;
    for (let offset = 12; offset < size;) {
      const chunk = read(offset, 8);
      const id = chunk.toString('ascii', 0, 4);
      const length = chunk.readUInt32LE(4);
      offset += 8;
      if (id === 'fmt ') {
        const fmt = read(offset, 16);
        if (
          format ||
          length < 16 ||
          fmt.readUInt16LE(0) !== 1 ||
          fmt.readUInt16LE(2) !== 1 ||
          fmt.readUInt32LE(4) !== RATE ||
          fmt.readUInt32LE(8) !== RATE * 2 ||
          fmt.readUInt16LE(12) !== 2 ||
          fmt.readUInt16LE(14) !== 16
        )
          throw new Error('Expected a 48 kHz mono 16-bit PCM delivery');
        format = true;
      } else if (id === 'data') {
        if (dataOffset || !length || length % 2) throw new Error('Invalid delivery data');
        dataOffset = offset;
        bytes = length;
      }
      offset += length + (length % 2);
      if (offset > size) throw new Error('Truncated delivery chunk');
    }
    if (!format || !dataOffset) throw new Error('Missing delivery PCM');
    const hash = createHash('sha256');
    let cursor = 0;
    function advance(end: number, compare?: (part: Buffer, offset: number) => void) {
      while (cursor < end) {
        const part = read(cursor, Math.min(65536, end - cursor));
        hash.update(part);
        compare?.(part, cursor - dataOffset);
        cursor += part.length;
      }
    }
    advance(dataOffset);
    return {
      path,
      frames: bytes / 2,
      compareUntil(end: number, check: (part: Buffer, offset: number) => void) {
        if (end < cursor - dataOffset || end > bytes) throw new Error('Overlapping or truncated PCM');
        advance(dataOffset + end, check);
      },
      digest() {
        if (cursor !== dataOffset + bytes) throw new Error('Unverified PCM tail');
        advance(size);
        return hash.digest('hex');
      },
      close: () => closeSync(fd),
    };
  } catch (error) {
    closeSync(fd);
    throw error;
  }
}
