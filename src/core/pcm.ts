/** Shared byte-level WAV inspection for the CLI and the offline review desk. */
export function pcmLayout(bytes: Uint8Array) {
  const data = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const name = (i: number) => String.fromCharCode(...bytes.subarray(i, i + 4));
  const u16 = (i: number) => data.getUint16(i, true);
  const u32 = (i: number) => data.getUint32(i, true);
  if (bytes.length < 44 || name(0) !== 'RIFF' || name(8) !== 'WAVE' || u32(4) + 8 !== bytes.length)
    throw new Error('Invalid or truncated RIFF/WAVE');
  let rate = 0,
    channels = 0,
    offset = 0,
    length = 0;
  for (let pos = 12; pos < bytes.length;) {
    if (pos + 8 > bytes.length) throw new Error('Truncated WAV chunk');
    const size = u32(pos + 4);
    const start = pos + 8;
    if (start + size + (size % 2) > bytes.length) throw new Error('Truncated WAV data');
    if (name(pos) === 'fmt ') {
      if (rate || size < 16 || u16(start) !== 1 || u16(start + 14) !== 16)
        throw new Error('Use 16-bit PCM WAV');
      channels = u16(start + 2);
      rate = u32(start + 4);
      if (
        ![1, 2].includes(channels) ||
        rate < 8000 ||
        rate > 192000 ||
        u16(start + 12) !== channels * 2 ||
        u32(start + 8) !== channels * 2 * rate
      )
        throw new Error('Invalid sample rate or channel layout');
    }
    if (name(pos) === 'data') {
      if (offset) throw new Error('Multiple WAV data chunks');
      offset = start;
      length = size;
    }
    pos = start + size + (size % 2);
  }
  if (!length || !rate || length % (2 * channels)) throw new Error('Missing PCM or partial sample');
  const frames = length / (channels * 2);
  return { rate, channels, frames, offset, length };
}
