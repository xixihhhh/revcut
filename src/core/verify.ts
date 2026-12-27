import type { Plan, Project, Resolved } from '../spec/types.js';
import { validatePlan } from './plan.js';
import { frame, ms, RATE } from './time.js';
import { parseSrt } from './srt.js';
import { checkMasters, checkedSelection, decode, media, readInside, openStem, sha256 } from './wav.js';

function energy(pcm: Buffer) {
  let sum = 0;
  for (let index = 0; index < pcm.length; index += 2) sum += pcm.readInt16LE(index) ** 2;
  return Math.sqrt(sum / (pcm.length / 2));
}

function verifyLanguage(root: string, out: string, lang: string, lines: Resolved[], durationUs: number) {
  const srt = readInside(out, lang + '.srt');
  const cues = parseSrt(srt.toString('utf8'));
  if (lines.length !== cues.length) throw new Error('Subtitle count differs: ' + lang);
  const wav = openStem(out, lang + '.wav');
  try {
    const probe = JSON.parse(
      media('ffprobe', [
        '-f',
        'wav',
        '-show_entries',
        'stream=codec_name,sample_rate,channels,time_base,duration_ts',
        '-of',
        'json',
        wav.path,
      ]).toString(),
    );
    const stream = probe.streams[0];
    if (
      !stream ||
      stream.codec_name !== 'pcm_s16le' ||
      +stream.sample_rate !== RATE ||
      stream.channels !== 1 ||
      stream.time_base !== '1/' + RATE ||
      Number(stream.duration_ts) !== frame(durationUs) ||
      wav.frames !== frame(durationUs)
    )
      throw new Error('Wrong stream layout or duration: ' + lang);
    let cursor = 0;
    const silenceUntil = (end: number) => {
      wav.compareUntil(end, (block) => {
        if (block.some((b) => b !== 0))
          throw new Error('Unexpected audio outside approved take: ' + lang);
      });
    };
    const evidence = lines.map((line, i) => {
      const cue = cues[i]!;
      if (
        cue.startUs !== ms(line.startUs) * 1000 ||
        cue.endUs !== ms(line.endUs) * 1000 ||
        cue.text !== line.asset.translation.replace(/\r\n?/g, '\n').trim()
      )
        throw new Error('SRT mismatch: ' + lang + '/' + line.key);
      const expected = decode(checkedSelection(root, line));
      const start = frame(line.startUs) * 2;
      silenceUntil(start);
      cursor = start + expected.length;
      if (cursor > frame(line.endUs) * 2) throw new Error('Take exceeds window: ' + line.key);
      wav.compareUntil(cursor, (block, offset) => {
        if (!block.equals(expected.subarray(offset - start, offset - start + block.length)))
          throw new Error('Misaligned or changed audio: ' + lang + '/' + line.key);
      });
      const rms = energy(expected);
      if (!(rms > 0)) throw new Error('Silent cue: ' + lang + '/' + line.key);
      return { key: line.key, startFrame: start / 2, endFrame: cursor / 2, rms };
    });
    silenceUntil(wav.frames * 2);
    return {
      lang,
      frames: wav.frames,
      sampleRate: RATE,
      sha256: wav.digest(),
      srtSha256: sha256(srt),
      cues: evidence,
    };
  } finally {
    wav.close();
  }
}

/** No reliance on builder receipts. Read the published subtitles, probe every stem and compare PCM. */
export async function verify(project: Project, plan: Plan, root: string, out: string) {
  if (project.reviewMode === 'subtitles')
    throw new Error(
      'This review covers subtitles only. Use export-srt or supply recordings in a new project.',
    );
  const resolved = await validatePlan(project, plan);
  checkMasters(project, root);
  return {
    schema: 'revcut.verification.v1',
    projectHash: plan.projectHash,
    tracks: Object.keys(project.localizedTracks)
      .sort()
      .map((lang) =>
        verifyLanguage(
          root,
          out,
          lang,
          resolved.filter((l) => l.lang === lang),
          project.revisedMaster.durationUs,
        ),
      ),
  };
}
