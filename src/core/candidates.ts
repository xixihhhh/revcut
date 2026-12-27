import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { validateTake } from '../spec/check.js';
import type { Asset, Entry, Plan, Project } from '../spec/types.js';
import { canonical, createPlan } from './plan.js';
import { frame, RATE } from './time.js';
import { checkMasters, readPcm, sha256 } from './wav.js';

export interface SynthesisRequest {
  lang: string;
  key: string;
  text: string;
  sourceText: string;
  speaker: string;
  action: 'REVOKE_APPROVAL' | 'ADD_REQUIRED';
  reasonCode: Entry['reasonCode'];
  sampleRate: number;
  maxFrames: number;
}
export interface CandidateText {
  lang: string;
  key: string;
  translation: string;
}
type Result = Uint8Array | { wav: Uint8Array; translation?: string };
export type TtsAdapter = (request: Readonly<SynthesisRequest>) => Result | Promise<Result>;
const keyOf = (entry: { lang: string; key: string }) => entry.lang + '/' + entry.key;

// Candidate files become project-relative recording references. Never use cue IDs as paths.
function destination(root: string, directory: string) {
  const relativePath = relative(resolve(root), resolve(directory));
  if (
    !relativePath ||
    isAbsolute(relativePath) ||
    relativePath.split(sep).some((p) => p === '..' || /[\\:\0]/.test(p))
  )
    throw new Error('Choose a new candidate directory inside the project.');
  let out = realpathSync(root);
  for (const part of relativePath.split(sep)) {
    out = join(out, part);
    if (lstatSync(out, { throwIfNoEntry: false })?.isSymbolicLink())
      throw new Error('Choose a candidate directory without symbolic links.');
  }
  if (existsSync(out)) throw new Error('Candidate directory already exists. Choose a new directory.');
  return { out, prefix: relativePath.split(sep).join('/') };
}

/** Only a trusted, explicitly selected local module can synthesize. No approvals are copied from it. */
export async function generateCandidates(
  project: Project,
  plan: Plan,
  root: string,
  directory: string,
  adapterPath: string,
  translations: CandidateText[] = [],
) {
  if (project.reviewMode) throw new Error('Audio candidates require a dubbing project.');
  if (plan.confirmation) throw new Error('A confirmed plan is locked. Create a separate review.');
  const fresh = await createPlan(project);
  if (canonical(plan) !== canonical(fresh))
    throw new Error('Stale or edited draft. Regenerate the plan.');
  checkMasters(project, root);
  const { out, prefix } = destination(root, directory);
  const module = resolve(adapterPath);
  if (!module.endsWith('.mjs') || !lstatSync(module).isFile())
    throw new Error('Choose a trusted local .mjs adapter.');
  const invalid = fresh.entries.filter(
    (e) => e.action === 'REVOKE_APPROVAL' || e.action === 'ADD_REQUIRED',
  );
  const eligible = invalid.filter((e) => !e.approvals.lockedByHuman);
  const keys = new Set(eligible.map(keyOf));
  const words = new Map<string, string>();
  if (!Array.isArray(translations)) throw new Error('Expected an array of candidate translations.');
  for (const t of translations) {
    if (
      !t ||
      typeof t.lang !== 'string' ||
      typeof t.key !== 'string' ||
      !keys.has(keyOf(t)) ||
      words.has(keyOf(t)) ||
      typeof t.translation !== 'string' ||
      !t.translation.trim()
    )
      throw new Error('Each translation must match one unlocked, revoked or new cue.');
    words.set(keyOf(t), t.translation);
  }
  let synthesize: TtsAdapter | undefined;
  if (eligible.length) {
    const adapter = await import(pathToFileURL(module).href);
    synthesize = adapter.synthesize ?? adapter.default;
    if (typeof synthesize !== 'function')
      throw new Error('The TTS adapter must export synthesize(request).');
  }
  mkdirSync(dirname(out), { recursive: true });
  const stage = mkdtempSync(join(dirname(out), '.revcut-candidates-'));
  try {
    const decisions = [];
    for (const entry of eligible) {
      const target = entry.evidence.target!;
      const candidate = entry.evidence.candidates[0];
      const previous = candidate?.asset;
      const window = entry.window!;
      const request: SynthesisRequest = {
        lang: entry.lang,
        key: entry.key,
        action: entry.action as SynthesisRequest['action'],
        reasonCode: entry.reasonCode,
        speaker: target.speaker,
        sourceText: target.text,
        text: words.get(keyOf(entry)) ?? target.text,
        sampleRate: RATE,
        maxFrames: frame(window.endUs) - frame(window.startUs),
      };
      const result = await synthesize!(Object.freeze(request));
      const data = result instanceof Uint8Array ? result : result?.wav;
      if (!(data instanceof Uint8Array))
        throw new Error('Adapter must return PCM WAV bytes for ' + keyOf(entry));
      const bytes = Buffer.from(data);
      const pcm = readPcm(bytes);
      if (!pcm.pcm.some((n) => n !== 0)) throw new Error('Silent candidate: ' + keyOf(entry));
      const name = String(decisions.length + 1).padStart(5, '0') + '-' + entry.lang + '.wav';
      const baseKey = candidate?.cue.key ?? entry.key;
      const replacement: Asset = {
        baseKey,
        translation: result instanceof Uint8Array ? request.text : (result.translation ?? request.text),
        speaker: target.speaker,
        revision: (previous?.revision ?? 0) + 1,
        wav: { path: prefix + '/' + name, sha256: sha256(bytes), durationUs: pcm.durationUs },
        textApproved: false,
        voiceApproved: false,
        timingApproved: false,
        lockedByHuman: false,
      };
      validateTake(replacement, target);
      writeFileSync(join(stage, name), bytes, { flag: 'wx' });
      decisions.push({
        lang: entry.lang,
        key: entry.key,
        ...(candidate ? { baseKey } : {}),
        lockedByHuman: false,
        replacement,
      });
    }
    const summary = {
      schema: 'revcut.candidates.v1',
      projectHash: fresh.projectHash,
      adapter: basename(module),
      generated: decisions.length,
      skippedAutoRemap: fresh.entries.filter((e) => e.action === 'AUTO_REMAP').length,
      skippedLocks: invalid.filter((e) => e.approvals.lockedByHuman).map(keyOf),
      requiresHumanReview: true,
      decisions: prefix + '/decisions.json',
    };
    const write = (name: string, value: unknown) =>
      writeFileSync(join(stage, name), JSON.stringify(value, null, 2) + '\n', { flag: 'wx' });
    write('decisions.json', decisions);
    write('candidates.json', summary);
    if (existsSync(out)) throw new Error('Candidate path is already occupied.');
    renameSync(stage, out);
    return summary;
  } finally {
    rmSync(stage, { recursive: true, force: true });
  }
}
