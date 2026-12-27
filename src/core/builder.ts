import { existsSync, mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import type { Plan, Project, Resolved } from '../spec/types.js';
import { validatePlan } from './plan.js';
import { serializeSrt, subtitles } from './srt.js';
import { frame, RATE } from './time.js';
import { checkMasters, checkedAudio, media } from './wav.js';
import { verify } from './verify.js';

function render(lang: string, lines: Resolved[], durationUs: number, root: string, stage: string) {
  const output = join(stage, lang + '.wav');
  const total = frame(durationUs);
  const args = ['-nostdin', '-n'];
  const filters: string[] = [];
  const labels: string[] = [];
  const takes = lines.filter((l) => l.lang === lang);
  if (!takes.length) {
    args.push('-f', 'lavfi', '-i', 'anullsrc=channel_layout=mono:sample_rate=' + RATE);
    filters.push('[0:a]atrim=end_sample=' + total + '[mix]');
  } else {
    takes.forEach((line, i) => {
      // Snapshot only verified PCM containers. No user filenames reach a filter expression.
      const source = join(stage, 'take-' + i + '.wav');
      writeFileSync(source, checkedAudio(root, line.asset.wav), { flag: 'wx' });
      args.push('-protocol_whitelist', 'file', '-f', 'wav', '-i', source);
      const first = i === 0 ? 0 : frame(line.startUs);
      const next = takes[i + 1];
      const until = next ? frame(next.startUs) : total;
      const label = '[take' + i + ']';
      const delay = i === 0 ? ',adelay=' + frame(line.startUs) + 'S:all=1' : '';
      // Each section ends exactly at the next start sample. apad never shortens speech.
      filters.push(
        '[' +
          i +
          ':a]aresample=' +
          RATE +
          ',aformat=sample_fmts=s16:channel_layouts=mono,asetpts=PTS-STARTPTS' +
          delay +
          ',apad=whole_len=' +
          (until - first) +
          label,
      );
      labels.push(label);
    });
    filters.push(labels.join('') + 'concat=n=' + takes.length + ':v=0:a=1[mix]');
  }
  media('ffmpeg', [
    ...args,
    '-filter_complex',
    filters.join(';'),
    '-map',
    '[mix]',
    '-c:a',
    'pcm_s16le',
    output,
  ]);
  takes.forEach((_, i) => rmSync(join(stage, 'take-' + i + '.wav')));
  writeFileSync(join(stage, lang + '.srt'), serializeSrt(subtitles(lines, lang)), { flag: 'wx' });
}

export async function apply(project: Project, plan: Plan, root: string, directory: string) {
  const lines = await validatePlan(project, plan);
  checkMasters(project, root);
  const out = resolve(directory);
  if (existsSync(out)) throw new Error('Use a new output directory. Existing deliveries are protected.');
  mkdirSync(dirname(out), { recursive: true });
  const stage = mkdtempSync(join(dirname(out), '.revcut-'));
  try {
    for (const lang of Object.keys(project.localizedTracks).sort())
      render(lang, lines, project.revisedMaster.durationUs, root, stage);
    const receipt = await verify(project, plan, root, stage);
    writeFileSync(join(stage, 'verification.json'), JSON.stringify(receipt, null, 2) + '\n');
    if (existsSync(out)) throw new Error('Output already exists');
    renameSync(stage, out);
    return receipt;
  } finally {
    rmSync(stage, { recursive: true, force: true });
  }
}
