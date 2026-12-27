import type { Cue, Master, Resolved } from '../spec/types.js';
import { parseSrt } from './srt.js';

function seconds(value: unknown) {
  if (
    typeof value !== 'number' ||
    !Number.isFinite(value) ||
    value < 0 ||
    !Number.isSafeInteger(Math.round(value * 1e6))
  )
    throw new Error('Expected non-negative seconds in shot manifest');
  return Math.round(value * 1e6);
}
type ObjectMap = Record<string, unknown>;
function record(value: unknown): ObjectMap {
  if (value && typeof value === 'object' && !Array.isArray(value)) return value as ObjectMap;
  throw new Error('Expected shot-manifest.json object');
}
function string(value: unknown) {
  if (typeof value !== 'string' || !value.trim()) throw new Error('Missing dialogue or source URI');
  return value;
}

/** Interop accepts the public shot-manifest v1.0 clock in seconds.
 * Positional shot/SRT numbers are never promoted to cross-master identities. */
export function importMaster(input: string, version: string): Master {
  if (!input.trimStart().startsWith('{')) {
    const cues = parseSrt(input).map((s, i) => ({ ...s, key: 'line-' + (i + 1), speaker: 'narrator' }));
    return { version, durationUs: cues.at(-1)?.endUs ?? 0, cues };
  }
  const manifest = record(JSON.parse(input));
  if (manifest.schema_version !== '1.0' || !Array.isArray(manifest.shots) || !manifest.shots.length)
    throw new Error('Expected shot manifest schema_version 1.0 with shots');
  const ext = record(record(manifest.extensions ?? {}).revcut ?? {});
  const cues: Cue[] = [];
  let durationUs = 0;
  for (const [i, value] of manifest.shots.entries()) {
    const shot = record(value);
    const start = seconds(shot.timeline_in_s);
    const end = seconds(shot.timeline_out_s);
    if (start >= end) throw new Error('Invalid shot window');
    durationUs = Math.max(durationUs, end);
    const info = record(record(shot.extensions ?? {}).revcut ?? {});
    const subtitles = Array.isArray(shot.subtitles) ? shot.subtitles : [];
    const lines = shot.dialogue || shot.text ? [shot] : subtitles;
    const src =
      shot.source_uri !== undefined
        ? {
            uri: string(shot.source_uri),
            inUs: seconds(shot.source_in_s),
            outUs: seconds(shot.source_out_s),
          }
        : null;
    for (const [j, line] of lines.entries()) {
      const caption = record(line);
      const key = String(shot.id ?? 'shot-' + (i + 1)) + (lines.length > 1 ? '-' + (j + 1) : '');
      const id = caption.dialogue_id ?? (lines.length === 1 ? shot.dialogue_id : undefined);
      const startUs = caption.start_s !== undefined ? seconds(caption.start_s) : start;
      const endUs = caption.end_s !== undefined ? seconds(caption.end_s) : end;
      if (startUs < start || endUs > end || startUs >= endUs)
        throw new Error('Subtitle outside shot: ' + key);
      cues.push({
        key,
        ...(id !== undefined ? { id: string(id) } : {}),
        startUs,
        endUs,
        text: string(caption.dialogue ?? caption.text),
        speaker: string(caption.speaker ?? shot.speaker ?? 'narrator'),
        ...(src ? { source: src } : {}),
        ...(typeof info.fadeInUs === 'number' ? { fadeInUs: info.fadeInUs } : {}),
        ...(typeof info.fadeOutUs === 'number' ? { fadeOutUs: info.fadeOutUs } : {}),
        ...(typeof info.semanticRevision === 'number' ? { semanticRevision: info.semanticRevision } : {}),
      });
    }
  }
  return {
    version: typeof ext.version === 'string' ? ext.version : version,
    ...(ext.media
      ? { media: { path: string(record(ext.media).path), sha256: string(record(ext.media).sha256) } }
      : {}),
    ...(typeof manifest.fps === 'number' ? { fps: manifest.fps } : {}),
    ...(typeof manifest.aspect_ratio === 'string' ? { aspectRatio: manifest.aspect_ratio } : {}),
    durationUs: typeof ext.durationUs === 'number' ? ext.durationUs : durationUs,
    cues,
  };
}

export function exportManifest(master: Master, lines: Resolved[], lang: string, source?: string) {
  const byKey = new Map(lines.filter((l) => l.lang === lang).map((l) => [l.key, l]));
  if (lines.length && byKey.size !== master.cues.length)
    throw new Error('Missing language or incomplete stem: ' + lang);
  if (!master.cues.length) throw new Error('No dialogue to export');
  const shots = master.cues.map((cue) => {
    const origin =
      cue.source ?? (source ? { uri: source, inUs: cue.startUs, outUs: cue.endUs } : undefined);
    if (!origin)
      throw new Error('Missing source for ' + cue.key + '. Supply --source for an SRT-only timeline.');
    const take = byKey.get(cue.key);
    const { fadeInUs, fadeOutUs, semanticRevision } = cue;
    return {
      id: cue.key,
      track_id: 'v1',
      source_uri: origin.uri,
      source_in_s: origin.inUs / 1e6,
      source_out_s: origin.outUs / 1e6,
      timeline_in_s: cue.startUs / 1e6,
      timeline_out_s: cue.endUs / 1e6,
      ...(cue.id ? { dialogue_id: cue.id } : {}),
      dialogue: cue.text,
      speaker: cue.speaker,
      subtitles: [
        {
          start_s: (take?.startUs ?? cue.startUs) / 1e6,
          end_s: (take?.endUs ?? cue.endUs) / 1e6,
          text: take?.asset.translation ?? cue.text,
        },
      ],
      extensions: {
        revcut: {
          fadeInUs,
          fadeOutUs,
          semanticRevision,
          ...(take
            ? {
                revision: take.asset.revision,
                wav: take.asset.wav,
                reasonCode: take.reasonCode,
                baseKey: take.asset.baseKey,
              }
            : {}),
        },
      },
    };
  });
  return {
    schema_version: '1.0',
    source_tool: 'revcut',
    source: 'revcut',
    fps: master.fps ?? 24,
    aspect_ratio: master.aspectRatio ?? '16:9',
    metadata: { language: lang },
    tracks: [{ id: 'v1', kind: 'video' }],
    shots,
    extensions: {
      revcut: { version: master.version, durationUs: master.durationUs, media: master.media },
    },
  };
}
