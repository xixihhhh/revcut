// Optional authoring step. Normal web builds need neither FFmpeg nor a speech model.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  apply,
  confirmPlan,
  createPlan,
  importMaster,
  parseProject,
  validatePlan,
  verify,
} from '../dist/index.js';
import { openStem, wavHeader } from '../dist/core/wav.js';

const course = 'examples/course';
const read = (name) => JSON.parse(readFileSync(join(course, name), 'utf8'));
const original = read('project.json');
const rate = 48000;
const frames = rate * 15;
const destination = 'web/assets/dub';
const windows = [
  [160, 2080],
  [2160, 3800],
  [4140, 5190],
  [5270, 6700],
  [6780, 8300],
  [8640, 10220],
  [10300, 11800],
  [11880, 13270],
  [13350, 14910],
];
// Nine cuts inside nine utterances. Use the same shot-fragment importer as actual projects.
const cuts = [1, 3, 4.6, 6, 7.5, 9.4, 11, 12.5, 14];
function master(source, revised) {
  const cues = source.cues.map((cue, i) => ({
    dialogueId: cue.key,
    ...(cue.id ? {} : { identity: 'local' }),
    text: cue.text,
    speaker: cue.speaker,
    startUs: revised ? windows[i][0] * 1000 : cue.startUs,
    endUs: revised ? windows[i][1] * 1000 : cue.endUs,
  }));
  const dialogues = {
    schema: 'cutbridge.dialogues.v1',
    durationUs: revised ? 15_000_000 : source.durationUs,
    fps: { num: 30, den: 1 },
    cues,
  };
  if (!revised) return importMaster(JSON.stringify(dialogues), 'course');
  const shots = [...cuts, 15].map((end, i) => {
    const start = cuts[i - 1] ?? 0;
    const subtitles = cues
      .filter((cue) => cue.startUs < end * 1e6 && cue.endUs > start * 1e6)
      .map((cue) => ({
        dialogue_id: cue.dialogueId,
        text: cue.text,
        start_s: Math.max(start, cue.startUs / 1e6),
        end_s: Math.min(end, cue.endUs / 1e6),
      }));
    return { id: String(i + 1), timeline_in_s: start, timeline_out_s: end, subtitles };
  });
  return importMaster(JSON.stringify({ schema_version: '1.0', shots, dialogues }), 'short');
}

// Original, seeded Foley. No music, samples, external services or model weights.
function ambience(rain) {
  const pcm = Buffer.alloc(frames * 2);
  let seed = rain ? 73 : 11;
  const noise = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2 ** 31 - 1;
  let low = 0,
    mid = 0,
    next = 0,
    age = 0,
    frequency = 0;
  for (let i = 0; i < frames; i++) {
    if (i === next) {
      age = 0;
      frequency = (rain ? 1200 : 520) + 260 * noise();
      next += Math.round(rate * (rain ? 0.12 : 0.19) * (1 + 0.58 * noise()));
    }
    const t = age++ / rate;
    const white = noise();
    mid += 0.32 * (white - mid);
    low += 0.035 * (white - low);
    const strike = Math.sin(2 * Math.PI * frequency * t * (rain ? 1 + 6 * t : 1 - t));
    const effect = rain
      ? (mid - low) * 0.16 + strike * Math.exp(-55 * t) * 0.11
      : low * 0.35 + (strike + white) * Math.exp(-115 * t) * 0.16;
    const fade = Math.min(1, i / 2400, (frames - 1 - i) / 2400);
    pcm.writeInt16LE(Math.round(Math.max(-0.42, Math.min(0.42, effect)) * fade * 32767), i * 2);
  }
  return pcm;
}
function samples(dir, name) {
  const file = openStem(dir, name);
  try {
    assert.equal(file.frames, frames);
    return file.readFrames(0, frames);
  } finally {
    file.close();
  }
}
// Absolute peaks in consecutive 20 ms bins. Keep both bed envelopes on the same scale.
function peaks(pcm) {
  return Array.from({ length: 750 }, (_, index) => {
    let peak = 0;
    const start = index * 960;
    for (let f = start; f < start + 960; f++) peak = Math.max(peak, Math.abs(pcm.readInt16LE(2 * f)));
    return Math.round((peak * 255) / 32768);
  });
}
function encode(name, pcm, bitrate) {
  execFileSync(
    'ffmpeg',
    [
      '-v',
      'error',
      '-y',
      '-f',
      's16le',
      '-ar',
      String(rate),
      '-ac',
      '1',
      '-i',
      'pipe:0',
      '-c:a',
      'libopus',
      '-b:a',
      bitrate,
      '-vbr',
      'constrained',
      '-fflags',
      '+bitexact',
      '-flags:a',
      '+bitexact',
      '-map_metadata',
      '-1',
      join(destination, name + '.ogg'),
    ],
    { input: pcm },
  );
}

const project = parseProject({
  schema: original.schema,
  baseMaster: master(original.baseMaster, false),
  revisedMaster: master(original.revisedMaster, true),
  localizedTracks: original.localizedTracks,
});
const plan = await createPlan(project);
assert.equal(plan.summary.reusable, 15);
assert.equal(plan.summary.needsReview, 12);
// Only the listening reference is signed here. Never send these decisions to the trial review.
const reference = await confirmPlan(project, plan, 'Course reference', read('decisions.json'));
const lines = await validatePlan(project, reference);
const audio = { project, cuts, voices: {}, beds: {} };
mkdirSync(destination, { recursive: true });
mkdirSync('output', { recursive: true });
const work = mkdtempSync('output/dub-');
try {
  for (const bed of ['keys', 'rain']) {
    const out = join(work, bed);
    const meTrack = out + '.wav';
    writeFileSync(meTrack, Buffer.concat([wavHeader(frames), ambience(bed === 'rain')]));
    await apply(project, reference, course, out, { meTrack });
    const { tracks } = await verify(project, reference, course, out, { meTrack });
    if (bed === 'rain') {
      await assert.rejects(
        verify(project, reference, course, join(work, 'keys'), { meTrack }),
        /Changed M&E/,
      );
    }
    const raw = samples(out, '_me/bed.wav');
    let duck;
    for (const { lang, mix } of tracks) {
      assert.equal(mix.duckDb, -12);
      assert.equal(mix.clippedSamples, 0);
      const stem = samples(out, lang + '/stem.wav');
      const mixed = samples(out, lang + '/mix.wav');
      const difference = Buffer.alloc(raw.length);
      for (let i = 0; i < raw.length; i += 2)
        difference.writeInt16LE(mixed.readInt16LE(i) - stem.readInt16LE(i), i);
      if (duck) assert.ok(difference.equals(duck));
      duck = difference;
      audio.voices[lang] = {
        peaks: peaks(stem),
        lines: lines.filter((l) => l.lang === lang).map((l) => l.asset.translation),
      };
      encode(bed + '-' + lang, mixed, '32k');
      console.log(bed, lang, mix.frames, mix.duckDb, mix.clippedSamples, mix.sha256);
    }
    const { bedSha256, duckDb, attackFrames, releaseFrames } = tracks[0].mix;
    audio.beds[bed] = {
      bedSha256,
      duckDb,
      attackFrames,
      releaseFrames,
      raw: peaks(raw),
      duck: peaks(duck),
    };
    encode(bed + '-raw', raw, '24k');
    encode(bed + '-duck', duck, '24k');
  }
  assert.notEqual(audio.beds.keys.bedSha256, audio.beds.rain.bedSha256);
  writeFileSync('web/dub-audio.json', JSON.stringify(audio) + '\n');
} finally {
  rmSync(work, { recursive: true, force: true });
}
