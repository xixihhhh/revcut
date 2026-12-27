/** Round only at the output boundary. BigInt avoids precision loss for long timelines. */
export const RATE = 48_000;
export function units(us: number, rate: number): number {
  if (!Number.isSafeInteger(us) || us < 0) throw new Error('Expected integer microseconds');
  return Number((BigInt(us) * BigInt(rate) + 500_000n) / 1_000_000n);
}
export const frame = (us: number) => units(us, RATE);
export const ms = (us: number) => units(us, 1000);
export function durationUs(frames: number, rate: number) {
  return Number((BigInt(frames) * 1_000_000n + BigInt(rate) - 1n) / BigInt(rate));
}
export function formatTime(us: number) {
  const total = ms(us);
  const two = (n: number) => String(n).padStart(2, '0');
  return (
    [
      two(Math.floor(total / 3600000)),
      two(Math.floor(total / 60000) % 60),
      two(Math.floor(total / 1000) % 60),
    ].join(':') +
    ',' +
    String(total % 1000).padStart(3, '0')
  );
}
