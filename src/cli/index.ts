#!/usr/bin/env node
import { cpSync, existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import {
  apply,
  compileDubFitToTimelinePatch,
  generateCandidates,
  confirmPlan,
  createPlan,
  executeDubFit,
  exportManifest,
  exportNle,
  extractProjectSlots,
  importProject,
  parseProject,
  planIsochronousDub,
  serializeSrt,
  subtitles,
  report,
  validatePlan,
  verify,
  type DubFitOptions,
  type DubFitPatchSource,
  type DubFitSlotInput,
  type TimelinePatchExportOptions,
} from '../index.js';
import type { Plan, Project } from '../spec/types.js';
import { checkMasters, checkedAudio, checkedSelection } from '../core/wav.js';

const course = fileURLToPath(new URL('../../examples/course/', import.meta.url));
const help = `RevCut 0.5.0 · three-way merge for multilingual video revisions

  revcut demo [--out revcut-demo] [--confirm NAME]
  revcut import --base OLD --revised NEW --track en=en.srt [--wav-dir . | --subtitles-only] [--cutbridge PATH] [--approved] [--project project.json]
  revcut plan [--project project.json] [--out plan.json] [--report diff.md]
              [--tts-adapter file.mjs --candidates DIRECTORY --translations text.json]
              [--plan DRAFT --decisions decisions.json --confirm NAME]
  revcut fit [--project project.json [--plan plan.json] | --slots slots.json] [--lang en]
             [--apply --out dub-fit [--me-track me.wav]] [--report fit-report.json]
             [--guard-ms 120] [--target-lufs -16]
  revcut patch [--project project.json [--plan plan.json] | --slots slots.json | --fit-report fit-report.json]
               [--lang en] [--fps 24] [--channels 1] [--sample-rate 48000]
               [--mute-original] [--duck-db -12] [--guard-ms 120] [--target-lufs -16] [--out patch.json]
  revcut synthesize --plan draft.json --tts-adapter file.mjs [--translations text.json] [--out candidates]
  revcut apply --plan confirmed.json [--project project.json] [--out delivery] [--me-track me.wav]
  revcut verify --plan confirmed.json [--project project.json] [--out delivery] [--me-track me.wav]
  revcut export-nle --to fcpxml|otio|manifest --plan confirmed.json [--delivery delivery] [--lang en] [--source VIDEO] [--out PATH]
  revcut export-srt --plan confirmed.json --lang en [--out en.srt]
  revcut export-manifest --plan confirmed.json --lang en [--source VIDEO] [--out shot-manifest.json]
  revcut mcp [--project project.json] [--plan confirmed.json]
  revcut --version | --help

Import accepts shot-manifest v1.0, dialogues.v1 or SRT. For CapCut, FCPXML and OTIO, install CutBridge 0.6.
Use --subtitles-only for text review without WAV files. This cannot approve dubbing. Repeat --track for more languages.
Put individual PCM WAV files under WAV-DIR/LANG/KEY.wav. Only attest --approved
for previously reviewed source assets. Plan never confirms without --confirm NAME.
Fit classifies each dub slot as green (<=1.05x), amber (1.05x-1.25x pitch-preserving atempo) or red (>1.25x or collision: needs_script_trim).
Patch compiles Isochronous Dub Fit results into a deterministic cutbridge.timeline-patch.v1 JSON (attach_dub_track + needs_script_trim flags).
Use a fresh output path. Apply, verify and fit --apply need FFmpeg and ffprobe in PATH.
MCP is read-only and serves the bundled example unless --project is supplied.`;
const json = (v: unknown) => JSON.stringify(v, null, 2) + '\n';
const read = (file: string) => JSON.parse(readFileSync(file, 'utf8'));
const write = (file: string, value: string) => {
  mkdirSync(dirname(resolve(file)), { recursive: true });
  writeFileSync(file, value, { flag: 'wx' });
};
function writePlan(path: string, plan: Plan, review?: string) {
  const md = review ?? path.replace(/\.json$/i, '') + '.md';
  if (resolve(path) === resolve(md) || existsSync(path) || existsSync(md))
    throw new Error('Use new paths for the plan and report. Existing reviews are protected.');
  write(path, json(plan));
  write(md, report(plan));
}

function validateAudio(project: Project, root: string) {
  checkMasters(project, root);
  for (const list of Object.values(project.localizedTracks))
    for (const asset of list) if (asset.wav) checkedAudio(root, asset.wav);
}

export async function main(args: string[]) {
  const { values: options, positionals } = parseArgs({
    args,
    options: {
      help: { type: 'boolean', short: 'h' },
      version: { type: 'boolean', short: 'v' },
      out: { type: 'string', short: 'o' },
      project: { type: 'string', short: 'p' },
      plan: { type: 'string' },
      report: { type: 'string' },
      decisions: { type: 'string' },
      confirm: { type: 'string' },
      lang: { type: 'string' },
      source: { type: 'string' },
      to: { type: 'string' },
      delivery: { type: 'string' },
      base: { type: 'string' },
      revised: { type: 'string' },
      track: { type: 'string', multiple: true },
      'wav-dir': { type: 'string' },
      'me-track': { type: 'string' },
      'tts-adapter': { type: 'string' },
      candidates: { type: 'string' },
      translations: { type: 'string' },
      'subtitles-only': { type: 'boolean' },
      'text-only': { type: 'boolean' },
      cutbridge: { type: 'string' },
      approved: { type: 'boolean' },
      slots: { type: 'string' },
      'fit-report': { type: 'string' },
      apply: { type: 'boolean' },
      'guard-ms': { type: 'string' },
      'target-lufs': { type: 'string' },
      fps: { type: 'string' },
      channels: { type: 'string' },
      'sample-rate': { type: 'string' },
      'mute-original': { type: 'boolean' },
      'duck-db': { type: 'string' },
    },
    allowPositionals: true,
    strict: true,
  });
  const [command] = positionals;
  if (options.version) return console.log('0.5.0');
  if (options.help || !command || command === 'help') return console.log(help);
  const allowed: Record<string, string[]> = {
    demo: ['out', 'confirm'],
    import: [
      'base',
      'revised',
      'track',
      'wav-dir',
      'subtitles-only',
      'text-only',
      'cutbridge',
      'approved',
      'project',
    ],
    'export-srt': ['project', 'out', 'plan', 'lang'],
    plan: [
      'project',
      'out',
      'report',
      'plan',
      'decisions',
      'confirm',
      'tts-adapter',
      'candidates',
      'translations',
    ],
    fit: [
      'project',
      'plan',
      'slots',
      'lang',
      'out',
      'report',
      'apply',
      'me-track',
      'guard-ms',
      'target-lufs',
    ],
    patch: [
      'project',
      'plan',
      'slots',
      'fit-report',
      'lang',
      'fps',
      'channels',
      'sample-rate',
      'mute-original',
      'duck-db',
      'guard-ms',
      'target-lufs',
      'out',
    ],
    synthesize: ['project', 'plan', 'out', 'tts-adapter', 'translations'],
    apply: ['project', 'out', 'plan', 'me-track'],
    verify: ['project', 'out', 'plan', 'me-track'],
    'export-nle': ['project', 'plan', 'out', 'to', 'lang', 'delivery', 'source'],
    'export-manifest': ['project', 'out', 'plan', 'lang', 'source'],
    mcp: ['project', 'plan'],
  };
  if (positionals.length !== 1 || !Object.hasOwn(allowed, command))
    throw new Error('Unknown command. Run revcut --help');
  for (const flag of Object.keys(options))
    if (!allowed[command]!.includes(flag)) throw new Error('Unexpected --' + flag + ' for ' + command);
  if (command === 'demo') {
    const dest = resolve(options.out ?? 'revcut-demo');
    if (existsSync(dest)) throw new Error('Choose a new demo directory with --out');
    cpSync(course, dest, { recursive: true, errorOnExist: true, force: false });
    const project = parseProject(read(join(dest, 'project.json')));
    validateAudio(project, dest);
    const plan = await createPlan(project);
    writePlan(join(dest, 'plan.json'), plan);
    if (options.confirm) {
      const confirmed = await confirmPlan(
        project,
        plan,
        options.confirm,
        read(join(dest, 'decisions.json')),
      );
      writePlan(join(dest, 'confirmed.json'), confirmed);
      await apply(project, confirmed, dest, join(dest, 'delivery'));
    }
    console.log(json({ directory: dest, ...plan.summary, rendered: Boolean(options.confirm) }).trim());
    return;
  }
  const projectPath = resolve(
    options.project ??
      (command === 'mcp'
        ? join(course, 'project.json')
        : options.plan
          ? join(dirname(options.plan), 'project.json')
          : 'project.json'),
  );
  const root = dirname(projectPath);
  if (command === 'import') {
    if (!options.base || !options.revised || !options.track?.length)
      throw new Error('Pass --base, --revised and --track');
    const subtitlesOnly = options['subtitles-only'] || options['text-only'] || false;
    if (subtitlesOnly && options['wav-dir'])
      throw new Error('Choose either --wav-dir or --subtitles-only.');
    const project = importProject(
      options.base,
      options.revised,
      options.track,
      options['wav-dir'] ?? '.',
      root,
      options.approved ?? false,
      { subtitlesOnly, ...(options.cutbridge ? { cutbridge: options.cutbridge } : {}) },
    );
    write(projectPath, json(project));
    return console.log(projectPath);
  }
  if (command === 'fit') {
    if (options.slots && (options.project || options.plan))
      throw new Error('Choose either --slots or --project/--plan for fit.');
    if (options['me-track'] && !options.apply)
      throw new Error('Pass --apply when combining --me-track with revcut fit.');
    if (options.out && !options.apply)
      throw new Error('Pass --apply to render WAV outputs into --out, or use --report for JSON only.');
    const fitOptions: DubFitOptions = {};
    if (options['guard-ms'] !== undefined) {
      const guardMs = Number(options['guard-ms']);
      if (!Number.isFinite(guardMs) || guardMs < 0)
        throw new Error('Expected a non-negative number for --guard-ms.');
      fitOptions.guardGapUs = Math.round(guardMs * 1000);
    }
    if (options['target-lufs'] !== undefined) {
      const targetLufs = Number(options['target-lufs']);
      if (!Number.isFinite(targetLufs)) throw new Error('Expected a finite number for --target-lufs.');
      fitOptions.targetLufs = targetLufs;
    }

    let fitRoot: string;
    let fitSlots: DubFitSlotInput[];
    let timelineDurationUs: number | undefined;
    if (options.slots) {
      const slotsPath = resolve(options.slots);
      fitRoot = dirname(slotsPath);
      const raw = read(slotsPath) as
        | DubFitSlotInput[]
        | { slots?: DubFitSlotInput[]; timelineDurationUs?: number };
      const list = Array.isArray(raw) ? raw : raw?.slots;
      if (!Array.isArray(list) || !list.length)
        throw new Error('Expected a non-empty slots array in --slots.');
      fitSlots = options.lang ? list.filter((s) => s.lang === options.lang) : list;
      if (options.lang && !fitSlots.length) throw new Error('Unknown language: ' + options.lang);
      if (!Array.isArray(raw) && typeof raw?.timelineDurationUs === 'number')
        timelineDurationUs = raw.timelineDurationUs;
    } else {
      const fitProjectPath = resolve(
        options.project ?? (options.plan ? join(dirname(options.plan), 'project.json') : 'project.json'),
      );
      fitRoot = dirname(fitProjectPath);
      const project = parseProject(read(fitProjectPath));
      const plan = options.plan ? (read(options.plan) as Plan) : await createPlan(project);
      fitSlots = extractProjectSlots(project, plan, {
        root: fitRoot,
        ...(options.lang ? { lang: options.lang } : {}),
      });
      timelineDurationUs = project.revisedMaster.durationUs;
    }

    if (options.apply) {
      const meTrack = options['me-track'];
      if (meTrack !== undefined && !meTrack.trim()) throw new Error('Choose an M&E file.');
      const result = executeDubFit(fitSlots, {
        root: fitRoot,
        outDir: options.out ?? 'dub-fit',
        ...(timelineDurationUs !== undefined ? { timelineDurationUs } : {}),
        ...(meTrack ? { meTrack } : {}),
        fitOptions,
      });
      if (options.report) write(options.report, json(result));
      return console.log(json(result).trimEnd());
    }

    const fitPlan = planIsochronousDub(fitSlots, fitOptions);
    if (options.report) write(options.report, json(fitPlan));
    return console.log(json(fitPlan).trimEnd());
  }
  if (command === 'patch') {
    const sourceFlags = [
      Boolean(options['fit-report']),
      Boolean(options.slots),
      Boolean(options.project || options.plan),
    ].filter(Boolean).length;
    if (sourceFlags > 1)
      throw new Error('Choose one input source for patch: --fit-report, --slots, or --project/--plan.');

    const fitOptions: DubFitOptions = {};
    if (options['guard-ms'] !== undefined) {
      const guardMs = Number(options['guard-ms']);
      if (!Number.isFinite(guardMs) || guardMs < 0)
        throw new Error('Expected a non-negative number for --guard-ms.');
      fitOptions.guardGapUs = Math.round(guardMs * 1000);
    }
    if (options['target-lufs'] !== undefined) {
      const targetLufs = Number(options['target-lufs']);
      if (!Number.isFinite(targetLufs)) throw new Error('Expected a finite number for --target-lufs.');
      fitOptions.targetLufs = targetLufs;
    }

    const patchOptions: TimelinePatchExportOptions = {};
    if (options.lang) patchOptions.lang = options.lang;
    if (options.fps !== undefined) {
      const fps = Number(options.fps);
      if (!Number.isFinite(fps) || fps <= 0) throw new Error('Expected a positive number for --fps.');
      patchOptions.fps = fps;
    }
    if (options.channels !== undefined) {
      const channels = Number(options.channels);
      if (!Number.isInteger(channels) || channels < 1 || channels > 8)
        throw new Error('Expected an integer 1..8 for --channels.');
      patchOptions.channels = channels;
    }
    if (options['sample-rate'] !== undefined) {
      const sampleRate = Number(options['sample-rate']);
      if (!Number.isInteger(sampleRate) || sampleRate < 8000)
        throw new Error('Expected a valid Hz integer for --sample-rate.');
      patchOptions.sampleRate = sampleRate;
    }
    if (options['mute-original']) patchOptions.muteOriginalVoiceover = true;
    if (options['duck-db'] !== undefined) {
      const duckDb = Number(options['duck-db']);
      if (!Number.isFinite(duckDb)) throw new Error('Expected a finite number for --duck-db.');
      patchOptions.duckOriginalDb = duckDb;
    }

    let fitSource: DubFitPatchSource;
    if (options['fit-report']) {
      fitSource = read(resolve(options['fit-report'])) as DubFitPatchSource;
    } else if (options.slots) {
      const slotsPath = resolve(options.slots);
      const raw = read(slotsPath) as
        | DubFitSlotInput[]
        | { slots?: DubFitSlotInput[]; timelineDurationUs?: number };
      const list = Array.isArray(raw) ? raw : raw?.slots;
      if (!Array.isArray(list) || !list.length)
        throw new Error('Expected a non-empty slots array in --slots.');
      if (!Array.isArray(raw) && typeof raw?.timelineDurationUs === 'number')
        patchOptions.timelineDurationUs = raw.timelineDurationUs;
      fitSource = planIsochronousDub(list, fitOptions);
    } else {
      const patchProjectPath = resolve(
        options.project ?? (options.plan ? join(dirname(options.plan), 'project.json') : 'project.json'),
      );
      const patchRoot = dirname(patchProjectPath);
      const project = parseProject(read(patchProjectPath));
      const plan = options.plan ? (read(options.plan) as Plan) : await createPlan(project);
      const slots = extractProjectSlots(project, plan, {
        root: patchRoot,
        ...(options.lang ? { lang: options.lang } : {}),
      });
      patchOptions.timelineDurationUs = project.revisedMaster.durationUs;
      patchOptions.timelineName = `RevCut ${project.revisedMaster.version}`;
      if (patchOptions.fps === undefined && project.revisedMaster.fps)
        patchOptions.fps = project.revisedMaster.fps;
      fitSource = planIsochronousDub(slots, fitOptions);
    }

    const patch = compileDubFitToTimelinePatch(fitSource, patchOptions);
    const out = options.out;
    if (out && out !== '-') write(out, json(patch));
    return console.log(json(patch).trimEnd());
  }
  if (!options.plan && command !== 'plan' && command !== 'mcp')
    throw new Error('Pass --plan with a confirmed review');
  const project = parseProject(read(projectPath));
  const input: Plan = options.plan ? read(options.plan) : await createPlan(project);
  if (command === 'mcp') {
    if (options.plan) await validatePlan(project, input);
    const { serve } = await import('../mcp/server.js');
    return serve(input);
  }
  if (command === 'synthesize' || (command === 'plan' && options['tts-adapter'] !== undefined)) {
    if (!options['tts-adapter']) throw new Error('Pass --tts-adapter with a trusted local .mjs file.');
    if (options.confirm !== undefined || options.decisions !== undefined)
      throw new Error('Generate candidates first. Review and confirm in a separate step.');
    validateAudio(project, root);
    const draft = command === 'plan' ? (options.out ?? 'plan.json') : undefined;
    if (
      draft &&
      draft !== '-' &&
      (existsSync(draft) || existsSync(options.report ?? draft.replace(/\.json$/i, '') + '.md'))
    )
      throw new Error('Use new paths for the plan and report.');
    const directory = (command === 'plan' ? options.candidates : options.out) ?? join(root, 'candidates');
    const generated = await generateCandidates(
      project,
      input,
      root,
      directory,
      options['tts-adapter'],
      options.translations ? read(options.translations) : [],
    );
    if (draft && draft !== '-') writePlan(draft, input, options.report);
    return console.log(json(draft === '-' ? input : generated).trimEnd());
  }
  if (command === 'plan') {
    if (options.candidates || options.translations)
      throw new Error('Pass --tts-adapter for candidate generation.');
    validateAudio(project, root);
    if (options.decisions && !options.confirm) throw new Error('Decisions need --confirm NAME');
    if (options.plan && !options.confirm) await validatePlan(project, input);
    const plan = options.confirm
      ? await confirmPlan(
          project,
          input,
          options.confirm,
          options.decisions ? read(options.decisions) : [],
        )
      : input;
    if (plan.confirmation && !project.reviewMode)
      for (const line of await validatePlan(project, plan)) checkedSelection(root, line);
    const out = options.out ?? (plan.confirmation ? 'confirmed.json' : 'plan.json');
    if (out !== '-') writePlan(out, plan, options.report);
    return console.log(json(plan).trimEnd());
  }
  if (command === 'export-nle') {
    const to = options.to;
    if (to !== 'fcpxml' && to !== 'manifest' && to !== 'otio')
      throw new Error('Choose --to fcpxml, otio or manifest.');
    const out = options.out ?? (to === 'fcpxml' ? 'RevCut.fcpxmld' : 'revcut-' + to);
    const receipt = await exportNle(project, input, root, {
      to,
      out,
      delivery: options.delivery ?? 'delivery',
      ...(options.lang ? { lang: options.lang } : {}),
      ...(options.source ? { source: options.source } : {}),
    });
    return console.log(json(receipt).trimEnd());
  }
  if (command === 'export-srt' || command === 'export-manifest') {
    if (!options.lang) throw new Error('Choose a language with --lang');
    checkMasters(project, root);
    const lines = await validatePlan(project, input);
    if (!project.reviewMode) for (const line of lines) checkedSelection(root, line);
    if (!Object.hasOwn(project.localizedTracks, options.lang)) throw new Error('Unknown language');
    if (command === 'export-srt') {
      const content = serializeSrt(subtitles(lines, options.lang));
      const path = options.out ?? options.lang + '.srt';
      if (path === '-') process.stdout.write(content);
      else write(path, content);
      return;
    }
    const manifest = exportManifest(project.revisedMaster, lines, options.lang, options.source);
    const out = options.out ?? 'shot-manifest.json';
    if (out !== '-') write(out, json(manifest));
    return console.log(json(manifest).trimEnd());
  }
  const out = options.out ?? 'delivery';
  const meTrack = options['me-track'];
  if (meTrack !== undefined && !meTrack.trim()) throw new Error('Choose an M&E file.');
  const result = await (command === 'apply' ? apply : verify)(
    project,
    input,
    root,
    out,
    meTrack ? { meTrack } : {},
  );
  console.log(json(result).trimEnd());
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  main(process.argv.slice(2)).catch((error: unknown) => {
    console.error('RevCut: ' + (error instanceof Error ? error.message : String(error)));
    process.exitCode = 1;
  });
}
