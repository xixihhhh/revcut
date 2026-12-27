import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { Asset, Cue, Decision, Project } from '../src/spec/types.js';
import { parseProject } from '../src/spec/check.js';

export const course = resolve('examples/course');
export const example = () => parseProject(JSON.parse(readFileSync(course + '/project.json', 'utf8')));
export const choices = (): Decision[] => JSON.parse(readFileSync(course + '/decisions.json', 'utf8'));
export const cue = (data: Partial<Cue> = {}): Cue => ({
  key: '001',
  id: 'welcome',
  startUs: 1_000_000,
  endUs: 3_000_000,
  text: 'Thank you',
  speaker: 'narrator',
  source: { uri: 'lesson.mp4', inUs: 7_000_000, outUs: 9_000_000 },
  ...data,
});
export const asset = (data: Partial<Asset> = {}): Asset => ({
  baseKey: '001',
  translation: '谢谢',
  revision: 1,
  speaker: 'narrator',
  wav: { path: 'hello.wav', sha256: 'a'.repeat(64), durationUs: 2_000_000 },
  textApproved: true,
  voiceApproved: true,
  timingApproved: true,
  lockedByHuman: false,
  ...data,
});
export function project(base = cue(), revised = cue(), take = asset()): Project {
  return {
    schema: 'revcut.project.v1',
    baseMaster: { version: 'A', durationUs: 6_000_000, cues: [base] },
    revisedMaster: { version: 'B', durationUs: 6_000_000, cues: [revised] },
    localizedTracks: { zh: [take] },
  };
}
