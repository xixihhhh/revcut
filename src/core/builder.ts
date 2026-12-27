import {
  closeSync,
  linkSync,
  copyFileSync,
  openSync,
  writeSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import type { Plan, Project, Resolved } from '../spec/types.js';
import { validatePlan } from './plan.js';
import { serializeSrt, subtitles } from './srt.js';
import { frame } from './time.js';
import { wavHeader } from './wav.js';
import { normalizeBed, processMix, type MixOptions } from './mix.js';
import { checkMasters, checkedSelection, decode } from './wav.js';
import { verify } from './verify.js';

/** One output and one source at a time. Never accumulate rounded clip durations. */
function render(lang: string, lines: Resolved[], durationUs: number, root: string, stage: string) {
  const total = frame(durationUs);
  const fd = openSync(join(stage, lang + '.wav'), 'wx');
  const silence = Buffer.alloc(65536);
  let cursor = 0;
  function write(data: Buffer) {
    for (let offset = 0; offset < data.length;) {
      const n = writeSync(fd, data, offset, data.length - offset);
      if (!n) throw new Error('Could not write audio');
      offset += n;
    }
  }
  function pad(end: number) {
    if (end < cursor) throw new Error('Overlapping audio in ' + lang);
    while (cursor < end) {
      const frames = Math.min(end - cursor, silence.length / 2);
      write(silence.subarray(0, frames * 2));
      cursor += frames;
    }
  }
  try {
    write(wavHeader(total));
    for (const line of lines) {
      if (line.lang !== lang) continue;
      const pcm = decode(checkedSelection(root, line));
      pad(frame(line.startUs));
      cursor += pcm.length / 2;
      if (!pcm.length || pcm.length % 2 || cursor > frame(line.endUs))
        throw new Error('Take exceeds window: ' + line.key);
      write(pcm);
    }
    pad(total);
  } finally {
    closeSync(fd);
  }
  writeFileSync(join(stage, lang + '.srt'), serializeSrt(subtitles(lines, lang)), { flag: 'wx' });
}

export async function apply(
  project: Project,
  plan: Plan,
  root: string,
  directory: string,
  options: MixOptions = {},
) {
  if (project.reviewMode === 'subtitles')
    throw new Error(
      'This review covers subtitles only. Use export-srt or supply recordings in a new project.',
    );
  const lines = await validatePlan(project, plan);
  checkMasters(project, root);
  const out = resolve(directory);
  if (existsSync(out)) throw new Error('Use a new output directory. Existing deliveries are protected.');
  mkdirSync(dirname(out), { recursive: true });
  const stage = mkdtempSync(join(dirname(out), '.revcut-'));
  try {
    const duration = project.revisedMaster.durationUs;
    if (options.meTrack) normalizeBed(options.meTrack, stage, frame(duration));
    for (const lang of Object.keys(project.localizedTracks).sort()) {
      render(lang, lines, duration, root, stage);
      if (options.meTrack) {
        mkdirSync(join(stage, lang));
        // Preserve the original CLI path even on filesystems without hard links.
        const dry = join(stage, lang + '.wav');
        const stem = join(stage, lang, 'stem.wav');
        try {
          linkSync(dry, stem);
        } catch {
          copyFileSync(dry, stem);
        }
        processMix(
          stage,
          lang,
          lines.filter((l) => l.lang === lang),
          frame(duration),
          'write',
        );
      }
    }
    const receipt = await verify(project, plan, root, stage);
    writeFileSync(join(stage, 'verification.json'), JSON.stringify(receipt, null, 2) + '\n');
    if (existsSync(out)) throw new Error('Output already exists');
    renameSync(stage, out);
    return receipt;
  } finally {
    rmSync(stage, { recursive: true, force: true });
  }
}
