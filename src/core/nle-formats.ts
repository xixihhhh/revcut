import { pathToFileURL } from 'node:url';
import { isAbsolute } from 'node:path';
import { RATE } from './time.js';

export interface NleTrack {
  lang: string;
  audio: string;
  channels: number;
  srt: string;
  enabled: boolean;
  captions: {
    id: string;
    key: string;
    startUs: number;
    endUs: number;
    text: string;
    speaker: string;
    revision: number;
  }[];
}
export interface NleTimeline {
  name: string;
  version: string;
  durationUs: number;
  frames: number;
  width: number;
  height: number;
  aspect: string;
  fps: { num: number; den: number; dropFrame: boolean };
  digest: string;
  picture?: string;
  tracks: NleTrack[];
  markers: { id: string; name: string; note: string; startUs: number; endUs: number }[];
}

const uri = (path: string) =>
  isAbsolute(path) ? pathToFileURL(path).href : path.split('/').map(encodeURIComponent).join('/');
const xml = (value: string) => {
  if (/[\x00-\x08\x0b\x0c\x0e-\x1f\ufffe\uffff]/u.test(value))
    throw new Error('Text contains characters XML cannot represent.');
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('"', '&quot;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;');
};
const time = (us: number) => (us === 0 ? '0s' : us + '/1000000s');
const titleEffect = '.../Titles.localized/Bumper:Opener.localized/Basic Title.localized/Basic Title.moti';

/** Use the approved program as a single picture-only spine. Dialogue lives on connected audio and title lanes. */
export function writeFcpxml(t: NleTimeline) {
  const duration = time(t.durationUs);
  const audioDuration = t.frames + '/' + RATE + 's';
  const resources = [
    `<format id="r1" frameDuration="${t.fps.den}/${t.fps.num}s" width="${t.width}" height="${t.height}"/>`,
    `<effect id="title" name="Basic Title" uid="${titleEffect}"/>`,
  ];
  if (t.picture)
    resources.push(
      `<asset id="video" name="Revised master" start="0s" duration="${duration}" format="r1" hasVideo="1"><media-rep kind="original-media" src="${xml(uri(t.picture))}"/></asset>`,
    );
  const connected: string[] = [];
  for (const [i, tr] of t.tracks.entries()) {
    const enabled = tr.enabled ? '1' : '0';
    const lane = i + 1;
    resources.push(
      `<asset id="a${lane}" name="${tr.lang}" start="0s" duration="${audioDuration}" hasAudio="1" audioSources="1" audioChannels="${tr.channels}" audioRate="48000"><media-rep kind="original-media" src="${xml(uri(tr.audio))}"/></asset>`,
    );
    connected.push(
      `<asset-clip name="${tr.lang}" lane="-${lane}" ref="a${lane}" offset="0s" start="0s" duration="${audioDuration}" audioRole="dialogue.${tr.lang}" enabled="${enabled}"/>`,
    );
    for (const [j, c] of tr.captions.entries()) {
      const style = 'style-' + lane + '-' + j;
      connected.push(`<title ref="title" name="${tr.lang} · ${c.key}" role="titles.${tr.lang}" lane="${lane + 2}" enabled="${enabled}" start="0s" offset="${time(c.startUs)}" duration="${time(c.endUs - c.startUs)}">
        <text><text-style ref="${style}">${xml(c.text)}</text-style></text>
        <text-style-def id="${style}"><text-style font="Helvetica" fontSize="52" alignment="center" fontColor="1 1 1 1"/></text-style-def>
        <metadata><md key="io.github.xixihhhh.dialogueId" value="${c.id}"/><md key="io.github.xixihhhh.speaker" value="${xml(c.speaker)}"/><md key="io.github.xixihhhh.semanticRevision" value="${c.revision}"/></metadata>
      </title>`);
    }
  }
  for (const m of t.markers)
    connected.push(
      `<marker start="${time(m.startUs)}" duration="${time(m.endUs - m.startUs)}" value="${xml(m.name)}" note="${xml(m.note)}"/>`,
    );
  connected.push(
    `<metadata><md key="io.github.xixihhhh.revcut.confirmation" value="${t.digest}"/></metadata>`,
  );
  const anchor = t.picture ? 'asset-clip' : 'gap';
  const media = t.picture ? ' ref="video" srcEnable="video"' : '';
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE fcpxml>
<fcpxml version="1.10">
  <resources>
    ${resources.join('\n    ')}
  </resources>
  <library><event name="RevCut"><project name="${xml(t.name)}">
    <sequence format="r1" duration="${duration}" tcStart="0s" tcFormat="${t.fps.dropFrame ? 'DF' : 'NDF'}" audioLayout="stereo" audioRate="48k">
      <spine><${anchor}${media} name="Revised master" start="0s" offset="0s" duration="${duration}">
        ${connected.join('\n        ')}
      </${anchor}></spine>
    </sequence>
  </project></event></library>
</fcpxml>
`;
}

const tick = (value: number, rate = 1e6) => ({ OTIO_SCHEMA: 'RationalTime.1', value, rate });
const range = (duration: number, start = 0, rate = 1e6) => ({
  OTIO_SCHEMA: 'TimeRange.1',
  start_time: tick(start, rate),
  duration: tick(duration, rate),
});
const gap = (duration: number) => ({
  OTIO_SCHEMA: 'Gap.1',
  source_range: range(duration),
  markers: [],
  effects: [],
  metadata: {},
});
const external = (file: string, length: ReturnType<typeof range>) => ({
  OTIO_SCHEMA: 'ExternalReference.1',
  target_url: uri(file),
  available_range: length,
  metadata: {},
});
function clip(
  name: string,
  length: ReturnType<typeof range>,
  ref: object,
  enabled: boolean,
  metadata: object = {},
) {
  return {
    OTIO_SCHEMA: 'Clip.2',
    name,
    source_range: length,
    media_references: { DEFAULT_MEDIA: ref },
    active_media_reference_key: 'DEFAULT_MEDIA',
    enabled,
    effects: [],
    markers: [],
    metadata,
  };
}
function track(
  id: string,
  name: string,
  kind: 'audio' | 'subtitle' | 'video',
  index: number,
  enabled: boolean,
  children: object[],
) {
  return {
    OTIO_SCHEMA: 'Track.1',
    name,
    kind: kind === 'audio' ? 'Audio' : 'Video',
    enabled,
    children,
    effects: [],
    markers: [],
    metadata: { cutbridge: { id, kind, index } },
  };
}
export function writeOtio(t: NleTimeline) {
  const length = range(t.durationUs);
  const children = [
    track('v1', 'Revised master', 'video', 0, true, [
      t.picture ? clip('Revised master', length, external(t.picture, length), true) : gap(t.durationUs),
    ]),
  ];
  for (const [i, tr] of t.tracks.entries()) {
    const audioLength = range(t.frames, 0, RATE);
    children.push(
      track('a-' + tr.lang, tr.lang + ' audio', 'audio', i, tr.enabled, [
        clip(tr.lang, audioLength, external(tr.audio, audioLength), tr.enabled, {
          revcut: { lang: tr.lang, channels: tr.channels },
        }),
      ]),
    );
    const titles: object[] = [];
    let cursor = 0;
    for (const c of tr.captions) {
      if (c.startUs > cursor) titles.push(gap(c.startUs - cursor));
      titles.push(
        clip(
          tr.lang + ' · ' + c.key,
          range(c.endUs - c.startUs),
          {
            OTIO_SCHEMA: 'GeneratorReference.1',
            name: 'Text',
            generator_kind: 'Text',
            parameters: { text: c.text },
            metadata: {},
          },
          tr.enabled,
          {
            cutbridge: {
              id: c.id,
              text: c.text,
              dialogue: { dialogueId: c.id, speaker: c.speaker, semanticRevision: c.revision },
            },
            revcut: { lang: tr.lang, key: c.key },
          },
        ),
      );
      cursor = c.endUs;
    }
    if (cursor < t.durationUs) titles.push(gap(t.durationUs - cursor));
    children.push(track('s-' + tr.lang, tr.lang + ' subtitles', 'subtitle', i, tr.enabled, titles));
  }
  const markers = t.markers.map((m) => ({
    OTIO_SCHEMA: 'Marker.2',
    name: m.name,
    comment: m.note,
    color: 'YELLOW',
    marked_range: range(m.endUs - m.startUs, m.startUs),
    metadata: { id: m.id, note: m.note },
  }));
  return {
    OTIO_SCHEMA: 'Timeline.1',
    name: t.name,
    global_start_time: tick(0, t.fps.num / t.fps.den),
    tracks: { OTIO_SCHEMA: 'Stack.1', name: 'tracks', children, markers, effects: [], metadata: {} },
    metadata: {
      cutbridge: { width: t.width, height: t.height, fps: t.fps },
      revcut: { confirmation: t.digest },
    },
  };
}

/** The public visual array has one revised master. Each translation also has a discrete lane. */
export function writeManifest(t: NleTimeline) {
  if (!t.picture) throw new Error('A visual manifest needs a revised master. Pass --source FILE.');
  const sec = t.durationUs / 1e6;
  const captions = t.tracks.flatMap((tr) => tr.captions.map((c) => ({ ...c, lang: tr.lang })));
  const tracks = t.tracks.flatMap((tr) => [
    {
      id: 'a-' + tr.lang,
      kind: 'audio',
      name: tr.lang + ' audio',
      language: tr.lang,
      uri: tr.audio,
      muted: !tr.enabled,
    },
    {
      id: 's-' + tr.lang,
      kind: 'subtitle',
      name: tr.lang + ' subtitles',
      language: tr.lang,
      uri: tr.srt,
      muted: !tr.enabled,
    },
  ]);
  const extraTracks = t.tracks.flatMap((tr, i) => [
    {
      ...tracks[i * 2],
      index: i,
      clips: [
        {
          id: 'mix-' + tr.lang,
          name: tr.lang,
          sourcePath: tr.audio,
          sourceInSec: 0,
          sourceOutSec: t.frames / RATE,
          timelineInSec: 0,
          timelineOutSec: t.frames / RATE,
          enabled: tr.enabled,
        },
      ],
    },
    {
      ...tracks[i * 2 + 1],
      index: i,
      clips: tr.captions.map((c) => ({
        id: c.id,
        name: tr.lang + ' · ' + c.key,
        text: c.text,
        sourceInSec: 0,
        sourceOutSec: (c.endUs - c.startUs) / 1e6,
        timelineInSec: c.startUs / 1e6,
        timelineOutSec: c.endUs / 1e6,
        textStyle: { speaker: c.speaker, language: tr.lang },
        enabled: tr.enabled,
      })),
    },
  ]);
  const markers = t.markers.map((m) => ({
    id: m.id,
    name: m.name,
    note: m.note,
    color: 'yellow',
    timeSec: m.startUs / 1e6,
    durationSec: (m.endUs - m.startUs) / 1e6,
  }));
  return {
    schema_version: '1.0',
    source_tool: 'revcut',
    project_id: t.digest,
    title: t.name,
    aspect_ratio: t.aspect,
    fps: t.fps.num / t.fps.den,
    tracks: [{ id: 'v1', kind: 'video', name: 'Revised master' }, ...tracks],
    shots: [
      {
        id: 'master',
        track_id: 'v1',
        source_uri: t.picture,
        source_in_s: 0,
        source_out_s: sec,
        timeline_in_s: 0,
        timeline_out_s: sec,
        speed: 1,
        subtitles: captions.map((c) => ({
          dialogue_id: c.id,
          start_s: c.startUs / 1e6,
          end_s: c.endUs / 1e6,
          text: c.text,
          language: c.lang,
          speaker: c.speaker,
        })),
      },
    ],
    dialogues: {
      schema: 'cutbridge.dialogues.v1',
      projectId: t.digest,
      revision: t.version,
      fps: t.fps,
      durationUs: t.durationUs,
      cues: captions.map((c) => ({
        dialogueId: c.id,
        identity: 'local',
        text: c.text,
        speaker: c.speaker,
        startUs: c.startUs,
        endUs: c.endUs,
        semanticRevision: c.revision,
        segments: [
          {
            clipId: 'master',
            assetId: 'master',
            timelineUs: [c.startUs, c.endUs],
            sourceUs: [c.startUs, c.endUs],
          },
        ],
      })),
    },
    metadata: { cutbridge: { width: t.width, height: t.height, extraTracks, markers } },
    extensions: { revcut: { confirmation: t.digest, version: t.version, durationUs: t.durationUs } },
  };
}
