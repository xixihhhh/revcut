import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import {
  inspectTake,
  parseProject,
  createPlan,
  confirmPlan,
  validatePlan,
  exportManifest,
  serializeSrt,
} from '../dist/index.js';

const root = 'examples/course';
const lines = JSON.parse(readFileSync(join(root, 'lines.json')));
const write = (name, value) =>
  writeFileSync(
    join(root, name),
    typeof value === 'string' ? value : JSON.stringify(value, null, 2) + '\n',
  );
const dialogue = [
  '欢迎来到结算课。',
  '请选择课程。',
  '谢谢。',
  '请仔细核对课程详情。',
  '输入优惠码。',
  '谢谢。',
  '现在打九折。',
  '确认订单。',
  '学习愉快。',
];
const lengths = [2200, 1900, 1900, 2600, 1800, 1900, 2000, 1800, 2100];
function master(revised = false) {
  let cursor = revised ? 0 : 2_000_000;
  const cues = dialogue.map((text, index) => {
    const number = index + 1;
    const length = (lengths[index] - (revised && number === 4 ? 600 : 0)) * 1000;
    const startUs = cursor;
    const endUs = startUs + length;
    cursor = endUs + 200_000;
    const old = revised ? projectBase.cues[number === 3 ? 5 : number === 6 ? 2 : index] : undefined;
    const inUs = old?.startUs ?? startUs;
    return {
      key: String(number),
      ...([3, 6].includes(number) ? {} : { id: 'course-' + number }),
      speaker: 'host',
      startUs,
      endUs,
      source: { uri: 'course.mp4', inUs, outUs: inUs + length },
      text: revised && number === 7 ? '现在打八折。' : text,
      ...(number === 1 ? { fadeInUs: 50_000, fadeOutUs: 50_000 } : {}),
    };
  });
  const path = revised ? 'revised.mp4' : 'course.mp4';
  const media = {
    path,
    sha256: createHash('sha256')
      .update(readFileSync(join(root, path)))
      .digest('hex'),
  };
  return {
    version: revised ? 'v2' : 'v1',
    fps: 30,
    aspectRatio: '16:9',
    durationUs: cursor,
    cues,
    media,
  };
}
const projectBase = master();
const tracks = {};
const decisions = [];
for (const [lang, translations] of Object.entries(lines)) {
  const take = (number, baseKey = String(number)) => ({
    baseKey,
    translation: translations[number - 1],
    revision: number === 3 || number > 9 ? 2 : 1,
    speaker: 'host',
    wav: inspectTake(root, lang + '/' + number + '.wav'),
    textApproved: true,
    voiceApproved: true,
    timingApproved: true,
    lockedByHuman: [2, 3, 10, 11].includes(number),
    ...(number === 3
      ? { history: [{ revision: 1, translation: translations[5], reviewer: 'Course editor' }] }
      : {}),
  });
  tracks[lang] = projectBase.cues.map((_, i) => take(i + 1));
  write(
    lang + '.srt',
    serializeSrt(projectBase.cues.map((cue, i) => ({ ...cue, text: translations[i] }))),
  );
  for (const [key, baseKey, recording] of [
    ['3', '6'],
    ['4', '4', 10],
    ['6', '3'],
    ['7', '7', 11],
  ]) {
    decisions.push({
      lang,
      key,
      baseKey,
      lockedByHuman: true,
      ...(recording ? { replacement: take(recording, baseKey) } : {}),
    });
  }
}
const project = parseProject({
  schema: 'revcut.project.v1',
  baseMaster: projectBase,
  revisedMaster: master(true),
  localizedTracks: tracks,
});
const plan = await createPlan(project);
const confirmed = await confirmPlan(project, plan, 'Fixture reviewer', decisions);
await validatePlan(project, confirmed);
write('project.json', project);
write('decisions.json', decisions);
write('v1.shot-manifest.json', exportManifest(project.baseMaster, [], 'zh'));
write('v2.shot-manifest.json', exportManifest(project.revisedMaster, [], 'zh'));
console.log(plan.summary);
