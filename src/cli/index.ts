#!/usr/bin/env node
import { cpSync, existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import {
  apply,
  confirmPlan,
  createPlan,
  exportManifest,
  importProject,
  parseProject,
  serializeSrt,
  subtitles,
  report,
  validatePlan,
  verify,
} from '../index.js';
import type { Plan, Project } from '../spec/types.js';
import { checkMasters, checkedAudio, checkedSelection } from '../core/wav.js';

const course = fileURLToPath(new URL('../../examples/course/', import.meta.url));
const help = `RevCut 0.2.0 · three-way merge for multilingual video revisions

  revcut demo [--out revcut-demo] [--confirm NAME]
  revcut import --base OLD --revised NEW --track en=en.srt [--wav-dir . | --subtitles-only] [--cutbridge PATH] [--approved] [--project project.json]
  revcut plan [--project project.json] [--out plan.json] [--report diff.md]
              [--plan DRAFT --decisions decisions.json --confirm NAME]
  revcut apply --plan confirmed.json [--project project.json] [--out delivery]
  revcut verify --plan confirmed.json [--project project.json] [--out delivery]
  revcut export-srt --plan confirmed.json --lang en [--out en.srt]
  revcut export-manifest --plan confirmed.json --lang en [--source VIDEO] [--out shot-manifest.json]
  revcut mcp [--project project.json] [--plan confirmed.json]
  revcut --version | --help

Import accepts shot-manifest v1.0, dialogues.v1 or SRT. For CapCut, FCPXML and OTIO, install CutBridge 0.5.
Use --subtitles-only for text review without WAV files. This cannot approve dubbing. Repeat --track for more languages.
Put individual PCM WAV files under WAV-DIR/LANG/KEY.wav. Only attest --approved
for previously reviewed source assets. Plan never confirms without --confirm NAME.
Use a fresh output path. Apply and verify need FFmpeg and ffprobe in PATH.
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
      base: { type: 'string' },
      revised: { type: 'string' },
      track: { type: 'string', multiple: true },
      'wav-dir': { type: 'string' },
      'subtitles-only': { type: 'boolean' },
      'text-only': { type: 'boolean' },
      cutbridge: { type: 'string' },
      approved: { type: 'boolean' },
    },
    allowPositionals: true,
    strict: true,
  });
  const [command] = positionals;
  if (options.version) return console.log('0.2.0');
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
    plan: ['project', 'out', 'report', 'plan', 'decisions', 'confirm'],
    apply: ['project', 'out', 'plan'],
    verify: ['project', 'out', 'plan'],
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
  if (!options.plan && command !== 'plan' && command !== 'mcp')
    throw new Error('Pass --plan with a confirmed review');
  const project = parseProject(read(projectPath));
  const input: Plan = options.plan ? read(options.plan) : await createPlan(project);
  if (command === 'mcp') {
    if (options.plan) await validatePlan(project, input);
    const { serve } = await import('../mcp/server.js');
    return serve(input);
  }
  if (command === 'plan') {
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
  const result = await (command === 'apply' ? apply : verify)(project, input, root, out);
  console.log(json(result).trimEnd());
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  main(process.argv.slice(2)).catch((error: unknown) => {
    console.error('RevCut: ' + (error instanceof Error ? error.message : String(error)));
    process.exitCode = 1;
  });
}
