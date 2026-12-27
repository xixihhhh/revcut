import { createHash } from 'node:crypto';
import { readFileSync, statSync } from 'node:fs';
import { dirname } from 'node:path';
import { createPlan } from '../src/core/plan.ts';
import { pcmLayout } from '../src/core/pcm.ts';
import { durationUs } from '../src/core/time.ts';
import { regular, request, text } from './local.mjs';

async function check() {
  const { mode, input, base } = request();
  if (mode !== 'plan' || base || !/\.json$/i.test(input)) throw new Error();
  const file = regular(process.cwd(), input);
  const project = JSON.parse(text(file));
  const { summary } = await createPlan(project);
  const { total, reusable, needsReview, archived } = summary;
  const counts = { total, reusable, needsReview, archived };
  if (needsReview) return { status: 'fail', counts };
  if (!total || project.reviewMode) return { status: 'unverified', counts };
  // Check only the project-bound bytes. No FFmpeg, renderer, confirmation or upload.
  try {
    let remaining = 1024 * 1024 * 1024;
    const items = [
      project.baseMaster.media,
      project.revisedMaster.media,
      ...Object.values(project.localizedTracks)
        .flat()
        .map((a) => a.wav),
    ].filter(Boolean);
    for (const item of items) {
      const path = regular(dirname(file), item.path, Math.min(remaining, 64 * 1024 * 1024));
      remaining -= statSync(path).size;
      const bytes = readFileSync(path);
      if (createHash('sha256').update(bytes).digest('hex') !== item.sha256) throw new Error();
      if (item.durationUs !== undefined) {
        const pcm = pcmLayout(bytes);
        if (
          durationUs(pcm.frames, pcm.rate) !== item.durationUs ||
          !bytes.subarray(pcm.offset, pcm.offset + pcm.length).some((b) => b !== 0)
        )
          throw new Error();
      }
    }
  } catch {
    return { status: 'unverified', counts };
  }
  return { status: 'pass', counts };
}
check().then((report) => process.stdout.write(JSON.stringify(report)));
