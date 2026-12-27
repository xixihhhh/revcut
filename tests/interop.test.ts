import { describe, it, expect } from 'vitest';
import {
  importProject,
  importMaster,
  exportManifest,
  parseSrt,
  serializeSrt,
  confirmPlan,
  createPlan,
  validatePlan,
} from '../src/index.js';
import { frame, formatTime, units } from '../src/core/time.js';
import { choices, course, example } from './fixtures.js';

describe('interchange', () => {
  it('normalizes a single CRLF line break and refuses injected subtitle blocks', () => {
    const cue = { startUs: 0, endUs: 1_000_000, text: 'First\r\nsecond' };
    expect(parseSrt(serializeSrt([cue]))[0]!.text).toBe('First\nsecond');
    expect(() => serializeSrt([{ ...cue, text: 'First\r\n\r\nsecond' }])).toThrow('Invalid SRT text');
    expect(() => serializeSrt([{ ...cue, text: '00:00:01,000 --> 00:00:02,000' }])).toThrow(
      'Invalid SRT text',
    );
  });
  it('imports three SRT tracks, two manifests and hashed PCM assets in one pass', () => {
    const p = importProject(
      course + '/v1.shot-manifest.json',
      course + '/v2.shot-manifest.json',
      ['zh', 'en', 'ja'].map((lang) => lang + '=' + course + '/' + lang + '.srt'),
      course,
      course,
      true,
    );
    expect(p.baseMaster).toEqual(example().baseMaster);
    expect(p.revisedMaster).toEqual(example().revisedMaster);
    expect(p.localizedTracks.en![4]?.wav).toEqual(example().localizedTracks.en![4]?.wav);
  });
  it('never implicitly approves imported takes', () => {
    const p = importProject(
      course + '/v1.shot-manifest.json',
      course + '/v2.shot-manifest.json',
      ['en=' + course + '/en.srt'],
      course,
      course,
      false,
    );
    expect(
      p.localizedTracks.en!.every((a) => !a.textApproved && !a.voiceApproved && !a.timingApproved),
    ).toBe(true);
  });
  it('round-trips source and program clocks, source dialogue, localized subtitles and provenance', async () => {
    const p = example();
    const lines = await validatePlan(p, await confirmPlan(p, await createPlan(p), 'M', choices()));
    const m = exportManifest(p.revisedMaster, lines, 'en');
    expect(m).toMatchObject({
      source_tool: 'revcut',
      schema_version: '1.0',
      tracks: [{ id: 'v1', kind: 'video' }],
    });
    expect(m.shots[6]).toMatchObject({
      dialogue: '现在打八折。',
      subtitles: [{ text: 'Save twenty percent.', start_s: 12.9 }],
    });
    expect(m.shots[2]!.source_in_s).not.toEqual(m.shots[2]!.timeline_in_s);
    expect(importMaster(JSON.stringify(m), 'B')).toEqual(p.revisedMaster);
    expect(() => exportManifest(p.revisedMaster, lines, 'de')).toThrow('Missing language');
  });
  it('imports SRT-only files as local keys, never stable IDs', () => {
    const master = importMaster('\uFEFF1\r\n00:00:00,020 --> 00:00:01,020\r\nHello\r\nworld\r\n', 'A');
    expect(master.cues[0]?.id).toBeUndefined();
    expect(master.cues[0]?.text).toBe('Hello\nworld');
    expect(() => exportManifest(master, [], 'en')).toThrow('source');
    expect(exportManifest(master, [], 'en', 'media.mp4').shots[0]!.source_uri).toBe('media.mp4');
  });
  it('only quantizes at export, including a carry to the next hour', () => {
    expect(formatTime(3_599_999_500)).toBe('01:00:00,000');
    expect(frame(3_599_999_500)).toBe(172_799_976);
    expect(units(8_000_000_000_001, 48_000)).toBe(384000000000);
    expect(() => units(0.125, 1000)).toThrow();
  });
  it('rejects sub-millisecond collapsed ranges and reversed SRT cues', () => {
    expect(() => serializeSrt([{ startUs: 20, endUs: 21, text: 'a' }])).toThrow();
    expect(() => parseSrt('1\n00:00:01,000 --> 00:00:00,001\nx')).toThrow();
    expect(() => parseSrt('1\n00:61:01,000 --> 00:62:00,001\nx')).toThrow();
  });
  it('catches cues outside shots and non-numeric master clocks', () => {
    const shot = {
      timeline_in_s: 0,
      timeline_out_s: 1,
      subtitles: [{ start_s: 2, end_s: 3, text: 'No' }],
    };
    const master = (extra: object) =>
      JSON.stringify({ schema_version: '1.0', shots: [{ ...shot, ...extra }] });
    expect(() => importMaster(master({}), 'v1')).toThrow('outside');
    expect(() => importMaster(master({ timeline_in_s: '0' }), 'v1')).toThrow('seconds');
  });
});
