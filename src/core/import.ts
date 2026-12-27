import { readFileSync } from 'node:fs';
import { relative, resolve, sep } from 'node:path';
import { parseProject } from '../spec/check.js';
import type { Asset } from '../spec/types.js';
import { importMaster } from './manifest.js';
import { parseSrt } from './srt.js';
import { ms } from './time.js';
import { inspectTake } from './wav.js';

const read = (file: string) => readFileSync(file, 'utf8');

export function importProject(
  base: string,
  revised: string,
  tracks: string[],
  directory: string,
  root: string,
  approved: boolean,
) {
  const baseMaster = importMaster(read(base), 'v1');
  const revisedMaster = importMaster(read(revised), 'v2');
  const localizedTracks: Record<string, Asset[]> = Object.create(null);
  for (const spec of tracks) {
    const index = spec.indexOf('=');
    const lang = spec.slice(0, index);
    if (
      index < 1 ||
      !/^[a-zA-Z]{2,3}(-[a-zA-Z0-9]{1,8})*$/.test(lang) ||
      Object.hasOwn(localizedTracks, lang)
    )
      throw new Error('Use one --track lang=path.srt per language');
    const captions = parseSrt(read(spec.slice(index + 1)));
    if (captions.length !== baseMaster.cues.length)
      throw new Error('Base subtitle count differs: ' + lang);
    localizedTracks[lang] = captions.map((line, i) => {
      const original = baseMaster.cues[i]!;
      if (
        !/^[a-zA-Z0-9_.-]+$/.test(original.key) ||
        ms(original.startUs) !== ms(line.startUs) ||
        ms(original.endUs) !== ms(line.endUs)
      )
        throw new Error('Subtitle does not match base cue: ' + original.key);
      const path = relative(root, resolve(directory, lang, original.key + '.wav'))
        .split(sep)
        .join('/');
      const wav = inspectTake(root, path);
      return {
        baseKey: original.key,
        translation: line.text,
        revision: 1,
        speaker: original.speaker,
        wav,
        textApproved: approved,
        voiceApproved: approved,
        timingApproved: approved,
        lockedByHuman: false,
      };
    });
  }
  return parseProject({ schema: 'revcut.project.v1', baseMaster, revisedMaster, localizedTracks });
}
