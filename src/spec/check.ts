import validate from './validate.cjs';
import type { Asset, Cue, Master, Project } from './types.js';

function assertMaster(master: Master) {
  if (
    master.media &&
    (master.media.path.split('/').some((part) => !part || part === '..' || part === '.') ||
      /[\\:\0]/.test(master.media.path))
  )
    throw new Error('Video path must stay inside the project');
  const keys = new Set<string>();
  const ids = new Set<string>();
  let last = -1;
  for (const cue of master.cues) {
    if (keys.has(cue.key) || (cue.id && ids.has(cue.id)))
      throw new Error('Duplicate cue key or stable id: ' + cue.key);
    keys.add(cue.key);
    if (cue.id) ids.add(cue.id);
    if (
      cue.startUs < last ||
      cue.endUs > master.durationUs ||
      cue.endUs <= cue.startUs ||
      (cue.fadeInUs ?? 0) + (cue.fadeOutUs ?? 0) >= cue.endUs - cue.startUs ||
      (cue.source && cue.source.outUs <= cue.source.inUs)
    )
      throw new Error('Invalid interval: ' + cue.key);
    last = cue.startUs;
  }
  return keys;
}

export function checkAsset(asset: Asset) {
  // The SRT timing delimiter cannot appear inside a subtitle block.
  const text = asset.translation.replace(/\r\n?/g, '\n');
  if (!text.trim() || /\n\s*\n|\0/.test(text) || text.includes('-->'))
    throw new Error('Unsafe subtitle: ' + asset.baseKey);
  if (
    asset.wav &&
    (asset.wav.path.split('/').some((part) => !part || part === '..' || part === '.') ||
      /[\\:\0]/.test(asset.wav.path))
  )
    throw new Error('WAV path must stay inside the project');
  let revision = 0;
  for (const old of asset.history ?? []) {
    if (old.revision <= revision || old.revision >= asset.revision)
      throw new Error('Invalid translation history: ' + asset.baseKey);
    revision = old.revision;
  }
}

export function parseProject(value: unknown): Project {
  if (!validate(value)) {
    const problem = validate.errors?.[0];
    throw new Error('Invalid project ' + (problem?.instancePath ?? '') + ' ' + (problem?.message ?? ''));
  }
  const keys = assertMaster(value.baseMaster);
  assertMaster(value.revisedMaster);
  const langs = new Set<string>();
  for (const [lang, assets] of Object.entries(value.localizedTracks)) {
    if (langs.has(lang.toLowerCase()) || /^(con|aux|prn|nul|com[0-9]|lpt[0-9])$/i.test(lang))
      throw new Error('Unsafe or duplicate language: ' + lang);
    langs.add(lang.toLowerCase());
    const visited = new Set<string>();
    for (const asset of assets) {
      if (!keys.has(asset.baseKey) || visited.has(asset.baseKey))
        throw new Error('Unknown or duplicate base key: ' + asset.baseKey);
      visited.add(asset.baseKey);
      checkAsset(asset);
    }
  }
  return value;
}

/** Reuse the same closed schema for externally supplied replacement takes. */
export function validateTake(asset: Asset, cue: Cue, textOnly = false) {
  const master = { version: 'review', durationUs: cue.endUs, cues: [{ ...cue, key: asset.baseKey }] };
  parseProject({
    schema: 'revcut.project.v1',
    ...(textOnly ? { reviewMode: 'subtitles' } : {}),
    baseMaster: master,
    revisedMaster: master,
    localizedTracks: { en: [asset] },
  });
}
