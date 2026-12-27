import { formatTime, ms } from './time.js';
import type { Resolved, Window } from '../spec/types.js';

export interface Subtitle extends Window {
  text: string;
}

function parseTime(value: string) {
  const match = /^(\d{2,}):([0-5]\d):([0-5]\d)[,.](\d{3})$/.exec(value);
  if (!match) throw new Error('Invalid SRT timestamp: ' + value);
  const us =
    Number(match[1]) * 3600000000 +
    Number(match[2]) * 60000000 +
    Number(match[3]) * 1000000 +
    Number(match[4]) * 1000;
  if (!Number.isSafeInteger(us)) throw new Error('SRT timestamp out of range');
  return us;
}

export function parseSrt(input: string): Subtitle[] {
  const clean = input
    .replace(/^\uFEFF/, '')
    .replace(/\r\n?/g, '\n')
    .trim();
  if (!clean) return [];
  let previous = 0;
  return clean.split(/\n[ \t]*\n+/).map((block, index) => {
    const [number, timing, ...lines] = block.split('\n');
    const times = timing?.split(/\s+-->\s+/);
    const text = lines.join('\n').trim();
    if (!number || !/^\d+$/.test(number) || times?.length !== 2 || !text || text.includes('-->'))
      throw new Error('Invalid SRT block ' + (index + 1));
    const startUs = parseTime(times[0]!);
    const endUs = parseTime(times[1]!);
    if (startUs < previous || endUs <= startUs)
      throw new Error('Overlapping or reversed SRT block ' + (index + 1));
    previous = endUs;
    return { startUs, endUs, text };
  });
}

export function serializeSrt(cues: Subtitle[]): string {
  let previous = 0;
  return cues
    .map(({ startUs, endUs, text }, i) => {
      const words = text.replace(/\r\n?/g, '\n').trim();
      if (!words || /\n\s*\n|\0/.test(words) || words.includes('-->'))
        throw new Error('Invalid SRT text');
      if (startUs < previous || ms(startUs) >= ms(endUs))
        throw new Error('SRT interval collapses or overlaps');
      previous = endUs;
      return [i + 1, formatTime(startUs) + ' --> ' + formatTime(endUs), words, ''].join('\n');
    })
    .join('\n');
}

export function subtitles(lines: Resolved[], lang: string) {
  return lines
    .filter((c) => c.lang === lang)
    .map((c) => ({ startUs: c.startUs, endUs: c.endUs, text: c.asset.translation }));
}
