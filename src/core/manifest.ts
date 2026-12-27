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

function integer(value: unknown): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0)
    throw new Error('Expected non-negative integer microseconds in dialogues.v1');
  return value;
}

const portableKey = (id: string, index: number) =>
  /^[A-Za-z0-9_.-]{1,120}$/.test(id) && !['.', '..'].includes(id) ? id : 'line-' + (index + 1);
const audioKinds = new Set([
  'audio',
  'bgm',
  'music',
  'sfx',
  'dialogue',
  'voiceover',
  'narration',
  'subtitle',
  'subtitles',
  'caption',
  'captions',
  'text',
  'overlay',
  'overlays',
  'graphics',
  'sticker',
]);
function visual(shot: ObjectMap, tracks: Map<string, ObjectMap>) {
  const ref = shot.track_id ?? shot.trackId ?? shot.track;
  const track = ref === undefined ? undefined : tracks.get(String(ref));
  if (ref !== undefined && tracks.size && !track) throw new Error('Unknown track: ' + String(ref));
  for (const layer of [shot, track]) {
    if (!layer) continue;
    for (const field of ['kind', 'track_kind', 'track_type', 'type', 'media_kind']) {
      if (layer[field] === undefined) continue;
      const kind = string(layer[field]).trim().toLowerCase();
      if (audioKinds.has(kind)) return false;
      if (!['video', 'visual', 'still', 'image', 'photo'].includes(kind))
        throw new Error('Unknown track kind: ' + kind);
    }
  }
  return true;
}

/** One row per logical utterance. Fragment clocks are program clocks, never source offsets. */
function importDialogues(table: ObjectMap, version: string, shots: ObjectMap[]): Master {
  if (table.schema !== 'cutbridge.dialogues.v1' || !Array.isArray(table.cues))
    throw new Error('Expected cutbridge.dialogues.v1 with cues');
  const durationUs = integer(table.durationUs);
  const fps = record(table.fps);
  const num = integer(fps.num),
    den = integer(fps.den);
  if (!num || !den || !durationUs) throw new Error('Invalid dialogue time base');
  const byId = new Map<string, Cue>();
  const cues = table.cues.map((value, i) => {
    const data = record(value);
    const dialogueId = string(data.dialogueId);
    const startUs = integer(data.startUs),
      endUs = integer(data.endUs);
    if (byId.has(dialogueId) || startUs >= endUs || endUs > durationUs)
      throw new Error('Invalid or duplicate dialogue: ' + dialogueId);
    const cue: Cue = {
      key: portableKey(dialogueId, i),
      ...(data.identity !== 'local' && !dialogueId.startsWith('local-') ? { id: dialogueId } : {}),
      text: string(data.text),
      speaker: string(data.speaker ?? 'narrator'),
      startUs,
      endUs,
      semanticRevision: integer(data.semanticRevision ?? 1),
    };
    if (!cue.semanticRevision) throw new Error('Invalid dialogue revision');
    byId.set(dialogueId, cue);
    return cue;
  });
  for (const shot of shots) {
    const start = seconds(shot.timeline_in_s),
      end = seconds(shot.timeline_out_s);
    if (start >= end || end > durationUs) throw new Error('Invalid shot window');
    for (const value of Array.isArray(shot.subtitles) ? shot.subtitles : []) {
      const part = record(value);
      const a = seconds(part.start_s),
        b = seconds(part.end_s);
      const matching =
        part.dialogue_id !== undefined
          ? byId.get(string(part.dialogue_id))
          : cues.find((c) => c.startUs === a && c.endUs === b && c.text === part.text);
      if (
        !matching ||
        part.text !== matching.text ||
        a !== Math.max(start, matching.startUs) ||
        b !== Math.min(end, matching.endUs) ||
        b <= a ||
        (part.speaker !== undefined && part.speaker !== matching.speaker)
      )
        throw new Error('Stale dialogue projection at shot ' + String(shot.id));
    }
  }
  cues.sort((a, b) => a.startUs - b.startUs || a.endUs - b.endUs);
  return { version, durationUs, fps: num / den, cues };
}

/** Interop accepts the public shot-manifest v1.0 clock in seconds.
 * Positional shot/SRT numbers are never promoted to cross-master identities. */
export function importMaster(input: string, version: string): Master {
  if (!input.trimStart().startsWith('{')) {
    const cues = parseSrt(input).map((s, i) => ({ ...s, key: 'line-' + (i + 1), speaker: 'narrator' }));
    return { version, durationUs: cues.at(-1)?.endUs ?? 0, cues };
  }
  const manifest = record(JSON.parse(input));
  if (manifest.schema === 'cutbridge.dialogues.v1') return importDialogues(manifest, version, []);
  if (manifest.schema_version !== '1.0' || !Array.isArray(manifest.shots) || !manifest.shots.length)
    throw new Error('Expected shot manifest schema_version 1.0 with shots');
  const ext = record(record(manifest.extensions ?? {}).revcut ?? {});
  const tracks = new Map<string, ObjectMap>();
  for (const raw of Array.isArray(manifest.tracks) ? manifest.tracks : []) {
    const track = record(raw);
    const id = string(track.id ?? track.track_id);
    if (tracks.has(id)) throw new Error('Duplicate track: ' + id);
    tracks.set(id, track);
  }
  const shots = manifest.shots.map(record).filter((s) => visual(s, tracks));
  if (!shots.length) throw new Error('Missing primary visual shots');
  const ids = new Set<string>();
  for (const shot of shots) {
    if (shot.id === undefined) continue;
    const id = string(shot.id);
    if (ids.has(id)) throw new Error('Duplicate shot: ' + id);
    ids.add(id);
  }
  const table = manifest.dialogues ?? manifest['dialogues.v1'];
  // RevCut's own visual export can contain localized text alongside original dialogue.
  if (table !== undefined && !(manifest.source_tool === 'revcut' && shots.some((s) => s.dialogue))) {
    const master = importDialogues(record(table), version, shots);
    if (typeof manifest.aspect_ratio === 'string') master.aspectRatio = manifest.aspect_ratio;
    if (ext.media)
      master.media = { path: string(record(ext.media).path), sha256: string(record(ext.media).sha256) };
    return master;
  }
  const cues: Cue[] = [];
  const fragments = new Map<string, Cue>();
  let durationUs = 0;
  for (const [i, value] of shots.entries()) {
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
      const key = portableKey(
        String(shot.id ?? 'shot-' + (i + 1)) + (lines.length > 1 ? '-' + (j + 1) : ''),
        cues.length,
      );
      const id = caption.dialogue_id ?? (lines.length === 1 ? shot.dialogue_id : undefined);
      const startUs = caption.start_s !== undefined ? seconds(caption.start_s) : start;
      const endUs = caption.end_s !== undefined ? seconds(caption.end_s) : end;
      if (startUs >= endUs || startUs >= end || endUs <= start)
        throw new Error('Subtitle outside shot: ' + key);
      // Legacy CutBridge placed the identical *full* cue on each intersected shot.
      // Adjacent lines with equal words alone are never enough evidence to join.
      const logicalId = id === undefined ? undefined : string(id);
      const text = string(caption.dialogue ?? caption.text);
      const speaker = string(caption.speaker ?? shot.speaker ?? 'narrator');
      const crosses = startUs < start || endUs > end;
      const previous = logicalId
        ? fragments.get(logicalId)
        : crosses
          ? cues.find(
              (c) =>
                !c.id &&
                c.startUs === startUs &&
                c.endUs === endUs &&
                c.text === text &&
                c.speaker === speaker,
            )
          : undefined;
      if (previous) {
        if (
          previous.text !== text ||
          previous.speaker !== speaker ||
          previous.endUs < startUs ||
          previous.startUs > endUs ||
          (logicalId && caption === shot)
        )
          throw new Error('Inconsistent dialogue fragments: ' + key);
        previous.startUs = Math.min(previous.startUs, startUs);
        previous.endUs = Math.max(previous.endUs, endUs);
        delete previous.source;
        continue;
      }
      cues.push({
        key,
        ...(logicalId && !logicalId.startsWith('local-') ? { id: logicalId } : {}),
        startUs,
        endUs,
        text,
        speaker,
        ...(src && !crosses ? { source: src } : {}),
        ...(typeof info.fadeInUs === 'number' ? { fadeInUs: info.fadeInUs } : {}),
        ...(typeof info.fadeOutUs === 'number' ? { fadeOutUs: info.fadeOutUs } : {}),
        ...(typeof info.semanticRevision === 'number' ? { semanticRevision: info.semanticRevision } : {}),
      });
      if (logicalId) fragments.set(logicalId, cues.at(-1)!);
    }
  }
  cues.sort((a, b) => a.startUs - b.startUs || a.endUs - b.endUs);
  if (cues.some((cue) => cue.endUs > (typeof ext.durationUs === 'number' ? ext.durationUs : durationUs)))
    throw new Error('Subtitle outside master');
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
          ...(cue.id ? { dialogue_id: cue.id } : {}),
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
