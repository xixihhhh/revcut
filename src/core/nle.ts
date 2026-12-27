import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { basename, dirname, extname, join, resolve } from 'node:path';
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import type { Plan, Project } from '../spec/types.js';
import { canonical, validatePlan } from './plan.js';
import { verify } from './verify.js';
import { media, readInside } from './wav.js';
import { frame } from './time.js';
import { writeFcpxml, writeManifest, writeOtio, type NleTimeline } from './nle-formats.js';

export type NleFormat = 'fcpxml' | 'otio' | 'manifest';
export interface NleOptions {
  to: NleFormat;
  out: string;
  delivery: string;
  lang?: string;
  source?: string;
}

function frameRate(n: number) {
  for (const num of [24000, 30000, 60000, 120000]) {
    if (Math.abs(n - num / 1001) < 0.0002) return { num, den: 1001, dropFrame: false };
  }
  if (Number.isInteger(n)) return { num: n, den: 1, dropFrame: false };
  const num = Math.round(n * 1000);
  if (!num) throw new Error('Invalid project frame rate.');
  return { num, den: 1000, dropFrame: false };
}
const gcd = (a: number, b: number): number => (b ? gcd(b, a % b) : a);
function dimensions(
  source: string | undefined,
  aspect: string | undefined,
  durationUs: number,
  fps: number,
) {
  if (!source) {
    const [w, h] = (aspect ?? '16:9').split(':').map(Number);
    const scale = Math.max(1, Math.round(1920 / Math.max(w!, h!) / 2)) * 2;
    return { width: w! * scale, height: h! * scale, aspect: aspect ?? '16:9' };
  }
  if (!statSync(source).isFile()) throw new Error('Choose a regular revised master.');
  const file = JSON.parse(
    media('ffprobe', [
      '-protocol_whitelist',
      'file',
      '-format_whitelist',
      'mov,matroska,webm,avi,mpeg,mpegts,mxf',
      '-select_streams',
      'v:0',
      '-show_entries',
      'stream=width,height,duration:format=duration',
      '-of',
      'json',
      source,
    ]).toString(),
  );
  const stream = file.streams?.[0];
  if (!stream?.width || !stream.height) throw new Error('No video in the revised master.');
  const seconds = Number(stream.duration ?? file.format?.duration);
  if (!Number.isFinite(seconds) || seconds + 1 / fps < durationUs / 1e6)
    throw new Error('The source video is shorter than the approved program.');
  const { width, height } = stream;
  const divisor = gcd(width, height);
  return { width, height, aspect: width / divisor + ':' + height / divisor };
}
async function checkCopy(file: string, expected: string) {
  const h = createHash('sha256');
  for await (const chunk of createReadStream(file)) h.update(chunk);
  if (h.digest('hex') !== expected) throw new Error('Media changed during export: ' + basename(file));
}

/** A filename links to checked delivery files. A new directory packages the media for handoff. */
export async function exportNle(project: Project, plan: Plan, root: string, options: NleOptions) {
  const { to } = options;
  if (!['fcpxml', 'otio', 'manifest'].includes(to))
    throw new Error('Choose --to fcpxml, otio or manifest.');
  const lines = await validatePlan(project, plan);
  const delivery = resolve(options.delivery);
  const receipt = await verify(project, plan, root, delivery);
  const published = JSON.parse(readInside(delivery, 'verification.json').toString('utf8'));
  if (canonical(published) !== canonical(receipt))
    throw new Error('The delivery does not match this confirmed build. Run apply again.');
  const main = options.lang ?? receipt.tracks[0]!.lang;
  if (!Object.hasOwn(project.localizedTracks, main)) throw new Error('Unknown language: ' + main);
  const out = resolve(options.out);
  if (existsSync(out)) throw new Error('Use a new export path. Existing files are protected.');
  const suffix = extname(out).toLowerCase();
  const bundle = suffix === '.fcpxmld';
  const isFile = ['.otio', '.fcpxml', '.json'].includes(suffix);
  const expected = { otio: '.otio', fcpxml: '.fcpxml', manifest: '.json' }[to];
  if ((isFile && suffix !== expected) || (bundle && to !== 'fcpxml'))
    throw new Error('The output extension must match --to.');
  const m = project.revisedMaster;
  const picture = m.media
    ? resolve(root, m.media.path)
    : options.source
      ? resolve(options.source)
      : undefined;
  if (m.media && options.source && resolve(options.source) !== picture)
    throw new Error('This project is bound to its approved master.');
  const fps = frameRate(m.fps ?? 24);
  const size = dimensions(picture, m.aspectRatio, m.durationUs, fps.num / fps.den);
  const destination = bundle
    ? 'Info.fcpxml'
    : to === 'manifest'
      ? 'timeline.shot-manifest.json'
      : 'timeline' + expected;
  mkdirSync(dirname(out), { recursive: true });
  const stage = isFile ? undefined : mkdtempSync(join(dirname(out), '.revcut-nle-'));
  try {
    if (stage) mkdirSync(join(stage, 'Media'));
    async function link(source: string, name: string, sha?: string) {
      if (!stage) return source;
      const dest = join(stage, 'Media', name);
      copyFileSync(source, dest);
      if (sha) await checkCopy(dest, sha);
      return to === 'fcpxml' && !bundle ? join(out, 'Media', name) : 'Media/' + name;
    }
    const timeline: NleTimeline = {
      name: 'RevCut · ' + m.version,
      version: m.version,
      durationUs: m.durationUs,
      frames: frame(m.durationUs),
      ...size,
      fps,
      digest: plan.confirmation!.digest,
      tracks: [],
      markers: [],
    };
    if (picture) timeline.picture = await link(picture, 'master' + extname(picture), m.media?.sha256);
    const entries = new Map(plan.entries.map((e) => [e.lang + '/' + e.key, e]));
    for (const tr of receipt.tracks) {
      const lang = tr.lang;
      const selected = lines.filter((l) => l.lang === lang);
      const audio = await link(
        join(delivery, tr.mix?.mix ?? lang + '.wav'),
        lang + '.wav',
        tr.mix?.sha256 ?? tr.sha256,
      );
      const srt = await link(join(delivery, lang + '.srt'), lang + '.srt', tr.srtSha256);
      const captions = selected.map((l, i) => {
        const entry = entries.get(lang + '/' + l.key)!;
        if (entry.action !== 'AUTO_REMAP')
          timeline.markers.push({
            id: 'review-' + lang + '-' + i,
            name: lang + ' · ' + l.key + ' · ' + entry.action,
            note:
              'Reviewed by ' +
              plan.confirmation!.reviewer +
              ' · ' +
              l.reasonCode +
              ' · revision ' +
              l.asset.revision,
            startUs: l.startUs,
            endUs: l.endUs,
          });
        return {
          id: 'local-' + lang + '-' + i,
          key: l.key,
          startUs: l.startUs,
          endUs: l.endUs,
          text: l.asset.translation.replace(/\r\n?/g, '\n').trim(),
          speaker: l.asset.speaker,
          revision: l.asset.revision,
        };
      });
      timeline.tracks.push({
        lang,
        enabled: lang === main,
        audio,
        srt,
        channels: tr.mix?.channels ?? 1,
        captions,
      });
    }
    timeline.markers.sort((a, b) => a.startUs - b.startUs || a.endUs - b.endUs);
    const text =
      to === 'fcpxml'
        ? writeFcpxml(timeline)
        : JSON.stringify(to === 'manifest' ? writeManifest(timeline) : writeOtio(timeline), null, 2) +
          '\n';
    writeFileSync(stage ? join(stage, destination) : out, text, { flag: 'wx' });
    if (stage) {
      if (existsSync(out)) throw new Error('Export path already exists.');
      renameSync(stage, out);
    }
    return {
      path: stage ? join(out, destination) : out,
      format: to,
      activeLanguage: main,
      languages: timeline.tracks.map((t) => t.lang),
      captions: lines.length,
      markers: timeline.markers.length,
      confirmationDigest: timeline.digest,
    };
  } finally {
    if (stage) rmSync(stage, { recursive: true, force: true });
  }
}
