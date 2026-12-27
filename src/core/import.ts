import { mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join, relative, resolve, sep } from 'node:path';
import { parseProject } from '../spec/check.js';
import type { Asset } from '../spec/types.js';
import { importMaster } from './manifest.js';
import { parseSrt } from './srt.js';
import { ms } from './time.js';
import { inspectTake } from './wav.js';

const read = (file: string) => readFileSync(file, 'utf8');

export interface ImportOptions {
  subtitlesOnly?: boolean;
  cutbridge?: string;
}

/** Native timelines are delegated to an installed CutBridge, never to a command from a project. */
export function importMasterFile(file: string, version: string, command = 'cutbridge') {
  const input = resolve(file);
  const directory = statSync(input).isDirectory();
  const text = directory ? '' : read(input);
  const native =
    directory ||
    /\.(fcpxml|xml|otio|edl)$/i.test(file) ||
    /(?:draft_content|draft_info|template)\.json$/i.test(file) ||
    /^\s*<(?:\?xml|fcpxml|xmeml)/.test(text) ||
    (/^\s*\{/.test(text) &&
      !text.includes('"schema_version"') &&
      /"(?:OTIO_SCHEMA|materials)"\s*:/.test(text));
  if (!native) return importMaster(text, version);
  const stage = mkdtempSync(join(tmpdir(), 'revcut-import-'));
  try {
    const out = join(stage, 'master.shot-manifest.json');
    const script = /\.[cm]?js$/i.test(command);
    const result = spawnSync(
      script ? process.execPath : command,
      [
        ...(script ? [resolve(command)] : []),
        'convert',
        input,
        '--to',
        'manifest',
        '--no-markers',
        '-o',
        out,
      ],
      { windowsHide: true, timeout: 120000, maxBuffer: 8 * 1024 * 1024 },
    );
    if (result.error || result.status !== 0)
      throw new Error(
        'CutBridge could not convert the timeline. Install CutBridge 0.6 or pass --cutbridge PATH. ' +
          (result.stderr?.toString().trim().slice(0, 400) || ''),
      );
    return importMaster(read(out), version);
  } finally {
    rmSync(stage, { recursive: true, force: true });
  }
}

export function importProject(
  base: string,
  revised: string,
  tracks: string[],
  directory: string,
  root: string,
  approved: boolean,
  options: ImportOptions = {},
) {
  const baseMaster = importMasterFile(base, 'v1', options.cutbridge);
  const revisedMaster = importMasterFile(revised, 'v2', options.cutbridge);
  if (!baseMaster.cues.length)
    throw new Error('No source dialogue found. Add a caption track before import.');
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
      const wav = options.subtitlesOnly ? undefined : inspectTake(root, path);
      return {
        baseKey: original.key,
        translation: line.text,
        revision: 1,
        speaker: original.speaker,
        ...(wav ? { wav } : {}),
        textApproved: approved,
        voiceApproved: approved && !options.subtitlesOnly,
        timingApproved: approved,
        lockedByHuman: false,
      };
    });
  }
  return parseProject({
    schema: 'revcut.project.v1',
    baseMaster,
    revisedMaster,
    localizedTracks,
    ...(options.subtitlesOnly ? { reviewMode: 'subtitles' } : {}),
  });
}
