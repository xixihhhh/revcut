import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import {
  extractSlotsFromPlan,
  planIsochronousDub,
  type DubFitOptions,
  type DubFitSlotInput,
} from '../core/dub-fit.js';
import {
  compileDubFitToTimelinePatch,
  type TimelinePatchExportOptions,
} from '../core/timeline-patch-export.js';
import type { Plan } from '../spec/types.js';

export async function serve(plan: Plan) {
  const server = new McpServer({ name: 'revcut', version: '0.5.0' });
  const baseAnnotations = {
    readOnlyHint: true,
    destructiveHint: false,
    openWorldHint: false,
    idempotentHint: true,
  };
  const selector = { lang: z.string().min(2), key: z.string().min(1) };
  const result = (data: unknown) => ({
    content: [{ type: 'text' as const, text: JSON.stringify(data) }],
  });
  const find = ({ lang, key }: { lang: string; key: string }) => {
    const entry = plan.entries.find(
      (e) => e.lang === lang && e.key === key && e.action !== 'ORPHAN_ARCHIVED',
    );
    if (!entry) throw new Error('No matching revised line');
    return entry;
  };
  server.registerTool(
    'revcut_plan',
    {
      description:
        'Read the deterministic migration plan for the project chosen by the host. Does not confirm it or modify files.',
      annotations: { ...baseAnnotations, title: 'Read Migration Plan' },
      inputSchema: z.strictObject({}),
    },
    async () => result(plan),
  );
  server.registerTool(
    'revcut_explain',
    {
      description:
        'Inspect original approvals, candidates, timing evidence and legal remedies for one revised cue.',
      annotations: { ...baseAnnotations, title: 'Explain Revised Cue' },
      inputSchema: z.strictObject(selector),
    },
    async (input) => result(find(input)),
  );
  server.registerTool(
    'revcut_propose_shorter',
    {
      description:
        'Check a shorter translation and return a suggestion only. A new recording and human review are still required.',
      annotations: { ...baseAnnotations, title: 'Propose Shorter Translation' },
      inputSchema: z.strictObject({ ...selector, translation: z.string().trim().min(1).max(2000) }),
    },
    async (input) => {
      const entry = find(input);
      const before = entry.evidence.candidates[0]?.asset;
      if (plan.confirmation || entry.approvals.lockedByHuman)
        throw new Error('Human lock. No patch allowed.');
      if (
        !before ||
        entry.action !== 'TIMING_CONFLICT' ||
        [...input.translation].length >= [...before.translation].length
      )
        throw new Error(
          'Provide a shorter line for a timing conflict. Other approvals cannot be bypassed.',
        );
      return result({
        kind: 'suggestion',
        projectHash: plan.projectHash,
        lang: entry.lang,
        key: entry.key,
        translation: input.translation,
        revision: before.revision + 1,
        approved: false,
        requires: ['translation-review', 'new-recording', 'voice-review', 'timing-review'],
      });
    },
  );
  server.registerTool(
    'plan_isochronous_dub',
    {
      description:
        'Analyze localized dub durations against source speech slots and guard gaps, classifying each cue as green (<=1.05x), amber (1.05x-1.25x pitch-preserving atempo) or red (>1.25x or collision: needs_script_trim with copy-trim guidance). Read-only.',
      annotations: { ...baseAnnotations, title: 'Plan Isochronous Dub Fit' },
      inputSchema: z.strictObject({
        lang: z.string().min(2).optional(),
        guardGapMs: z.number().min(0).max(2000).optional(),
        greenMaxRatio: z.number().min(1).max(1.2).optional(),
        amberMaxRatio: z.number().min(1.05).max(1.5).optional(),
        targetLufs: z.number().min(-36).max(-6).optional(),
        slots: z
          .array(
            z.strictObject({
              key: z.string().min(1),
              lang: z.string().min(2),
              startUs: z.number().int().min(0),
              endUs: z.number().int().min(1),
              nextStartUs: z.number().int().min(0).optional(),
              dubDurationUs: z.number().int().min(1).optional(),
              text: z.string().max(2000).optional(),
              sourceText: z.string().max(2000).optional(),
            }),
          )
          .min(1)
          .max(500)
          .optional(),
      }),
    },
    async (input) => {
      const fitOptions: DubFitOptions = {};
      if (input.guardGapMs !== undefined) fitOptions.guardGapUs = Math.round(input.guardGapMs * 1000);
      if (input.greenMaxRatio !== undefined) fitOptions.greenMaxRatio = input.greenMaxRatio;
      if (input.amberMaxRatio !== undefined) fitOptions.amberMaxRatio = input.amberMaxRatio;
      if (input.targetLufs !== undefined) fitOptions.targetLufs = input.targetLufs;
      const slots: DubFitSlotInput[] = input.slots
        ? input.slots.map((s) => ({
            key: s.key,
            lang: s.lang,
            startUs: s.startUs,
            endUs: s.endUs,
            ...(s.nextStartUs !== undefined ? { nextStartUs: s.nextStartUs } : {}),
            ...(s.dubDurationUs !== undefined ? { dubDurationUs: s.dubDurationUs } : {}),
            ...(s.text !== undefined ? { text: s.text } : {}),
            ...(s.sourceText !== undefined ? { sourceText: s.sourceText } : {}),
          }))
        : extractSlotsFromPlan(plan, input.lang);
      return result(planIsochronousDub(slots, fitOptions));
    },
  );
  server.registerTool(
    'export_timeline_patch',
    {
      description:
        'Compile RevCut Isochronous Dub Fit results (green/amber fitted tracks, exact slot timecodes, channel metadata, and red needs_script_trim review markers) into a deterministic cutbridge.timeline-patch.v1 JSON document containing attach_dub_track operations for CutBridge or CutStudio. Read-only.',
      annotations: {
        title: 'Export CutBridge Timeline Patch v1',
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
      inputSchema: z.strictObject({
        lang: z.string().min(2).optional(),
        fps: z.number().positive().max(240).optional(),
        channels: z.number().int().min(1).max(8).optional(),
        sampleRate: z.number().int().min(8000).max(192000).optional(),
        muteOriginalVoiceover: z.boolean().optional(),
        duckOriginalDb: z.number().min(-60).max(0).optional(),
        timelineName: z.string().min(1).max(200).optional(),
        timelineDurationUs: z.number().int().positive().optional(),
        guardGapMs: z.number().min(0).max(2000).optional(),
        greenMaxRatio: z.number().min(1).max(1.2).optional(),
        amberMaxRatio: z.number().min(1.05).max(1.5).optional(),
        targetLufs: z.number().min(-36).max(-6).optional(),
        slots: z
          .array(
            z.strictObject({
              key: z.string().min(1),
              lang: z.string().min(2),
              startUs: z.number().int().min(0),
              endUs: z.number().int().min(1),
              nextStartUs: z.number().int().min(0).optional(),
              dubDurationUs: z.number().int().min(1).optional(),
              wavPath: z.string().max(500).optional(),
              text: z.string().max(2000).optional(),
              sourceText: z.string().max(2000).optional(),
            }),
          )
          .min(1)
          .max(500)
          .optional(),
      }),
    },
    async (input) => {
      const fitOptions: DubFitOptions = {};
      if (input.guardGapMs !== undefined) fitOptions.guardGapUs = Math.round(input.guardGapMs * 1000);
      if (input.greenMaxRatio !== undefined) fitOptions.greenMaxRatio = input.greenMaxRatio;
      if (input.amberMaxRatio !== undefined) fitOptions.amberMaxRatio = input.amberMaxRatio;
      if (input.targetLufs !== undefined) fitOptions.targetLufs = input.targetLufs;
      const slots: DubFitSlotInput[] = input.slots
        ? input.slots.map((s) => ({
            key: s.key,
            lang: s.lang,
            startUs: s.startUs,
            endUs: s.endUs,
            ...(s.nextStartUs !== undefined ? { nextStartUs: s.nextStartUs } : {}),
            ...(s.dubDurationUs !== undefined ? { dubDurationUs: s.dubDurationUs } : {}),
            ...(s.wavPath !== undefined ? { wavPath: s.wavPath } : {}),
            ...(s.text !== undefined ? { text: s.text } : {}),
            ...(s.sourceText !== undefined ? { sourceText: s.sourceText } : {}),
          }))
        : extractSlotsFromPlan(plan, input.lang);
      const fitPlan = planIsochronousDub(slots, fitOptions);
      const patchOptions: TimelinePatchExportOptions = {
        ...(input.lang ? { lang: input.lang } : {}),
        ...(input.fps !== undefined ? { fps: input.fps } : {}),
        ...(input.channels !== undefined ? { channels: input.channels } : {}),
        ...(input.sampleRate !== undefined ? { sampleRate: input.sampleRate } : {}),
        ...(input.muteOriginalVoiceover !== undefined
          ? { muteOriginalVoiceover: input.muteOriginalVoiceover }
          : {}),
        ...(input.duckOriginalDb !== undefined ? { duckOriginalDb: input.duckOriginalDb } : {}),
        ...(input.timelineName !== undefined ? { timelineName: input.timelineName } : {}),
        ...(input.timelineDurationUs !== undefined
          ? { timelineDurationUs: input.timelineDurationUs }
          : {}),
      };
      return result(compileDubFitToTimelinePatch(fitPlan, patchOptions));
    },
  );
  await server.connect(new StdioServerTransport());
}
