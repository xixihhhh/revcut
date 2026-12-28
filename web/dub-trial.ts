import { merge } from '../src/core/merge.js';
import { resolveEntries } from '../src/core/plan.js';
import { parseProject } from '../src/spec/check.js';
import type { Entry } from '../src/spec/types.js';
import audio from './dub-audio.json' with { type: 'json' };

export type Bed = keyof typeof audio.beds;
export type Voice = keyof typeof audio.voices;
export const voices = Object.keys(audio.voices).sort() as Voice[];
const source = parseProject(audio.project);
const ordered = (entries: Entry[]) =>
  [...entries].sort((a, b) => a.window!.startUs - b.window!.startUs || a.lang.localeCompare(b.lang));
const fourth = ordered(merge(source).entries)[3]!;

// The CLI verifies the normalized bed against the delivery receipt. This exercise
// goes one step further and requires a fresh listen to every mix on a new bed.
// Never change the course's actual takes, locks or previously signed decisions.
export function review(bed: Bed, revoked: boolean) {
  const project = structuredClone(source);
  const changedBed = audio.beds[bed].bedSha256 !== audio.beds.keys.bedSha256;
  for (const [lang, takes] of Object.entries(project.localizedTracks)) {
    for (const take of takes) {
      if (changedBed || (revoked && lang === fourth.lang && take.baseKey === fourth.key)) {
        take.voiceApproved = false;
      }
    }
  }
  const { entries, summary } = merge(project);
  // Keep the engine's per-language ordering for resolution. Only the ledger interleaves tracks.
  return { project, entries, summary, changedBed, rows: ordered(entries) };
}

// Present the actual first failure from the same resolver used for confirmation.
// No example decisions are injected and no file is ever written by the demo.
export function tryExport({ project, entries, rows }: ReturnType<typeof review>) {
  try {
    resolveEntries(project, entries, []);
  } catch (error) {
    const row = rows.find(
      (entry) =>
        error instanceof Error &&
        error.message === 'Unresolved ' + entry.action + ': ' + entry.lang + '/' + entry.key,
    );
    if (!row) throw error;
    return rows.indexOf(row) + 1;
  }
  return null;
}
