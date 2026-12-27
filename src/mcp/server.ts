import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import type { Plan } from '../spec/types.js';

export async function serve(plan: Plan) {
  const server = new McpServer({ name: 'revcut', version: '0.2.0' });
  const annotations = {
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
      annotations,
      inputSchema: z.strictObject({}),
    },
    async () => result(plan),
  );
  server.registerTool(
    'revcut_explain',
    {
      description:
        'Inspect original approvals, candidates, timing evidence and legal remedies for one revised cue.',
      annotations,
      inputSchema: z.strictObject(selector),
    },
    async (input) => result(find(input)),
  );
  server.registerTool(
    'revcut_propose_shorter',
    {
      description:
        'Check a shorter translation and return a suggestion only. A new recording and human review are still required.',
      annotations,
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
  await server.connect(new StdioServerTransport());
}
