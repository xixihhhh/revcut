// A deterministic, offline acoustic slate for integration checks. It does not speak or translate.
// Production adapters can use the same contract with a local speech engine.
import { createHash } from 'node:crypto';

export function synthesize({ text, key, lang, sampleRate, maxFrames }) {
  const seed = createHash('sha256')
    .update(JSON.stringify([text, key, lang]))
    .digest();
  const n = Math.min(maxFrames - 1, Math.round(sampleRate * 0.6));
  if (n < 32) throw new Error('Too little room for a cue preview.');
  const b = Buffer.alloc(44 + n * 2);
  b.write('RIFF');
  b.writeUInt32LE(b.length - 8, 4);
  b.write('WAVEfmt ', 8);
  b.writeUInt32LE(16, 16);
  b.writeUInt16LE(1, 20);
  b.writeUInt16LE(1, 22);
  b.writeUInt32LE(sampleRate, 24);
  b.writeUInt32LE(sampleRate * 2, 28);
  b.writeUInt16LE(2, 32);
  b.writeUInt16LE(16, 34);
  b.write('data', 36);
  b.writeUInt32LE(n * 2, 40);
  let phase = 0;
  for (let i = 0; i < n; i++) {
    phase += ((100 + seed[Math.floor((i * seed.length) / n)]) * 2 * Math.PI) / sampleRate;
    const window = Math.min(i / 300, (n - i - 1) / 300, 1);
    b.writeInt16LE(Math.round(3800 * window * Math.sin(phase)), 44 + 2 * i);
  }
  return b;
}
