// Render original silent lesson masters. Voices stay separate for independent approval.
import { spawn, execFileSync } from 'node:child_process';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import { chromium } from 'playwright-core';

const root = 'examples/course/';
const { baseMaster: a, revisedMaster: b } = JSON.parse(readFileSync(root + 'project.json'));
const visual = [
  ['A short course', 'Checkout', '01'],
  ['The lesson', 'Welcome', '▶'],
  ['Step one', 'Choose a course', '+'],
  ['Course selected', 'Thank you', '✓'],
  ['Step two', 'Check the details', '≡'],
  ['Step three', 'Enter a code', '#'],
  ['Code accepted', 'Thank you', '✓'],
  ['Step four', 'Apply the discount', '%'],
  ['Step five', 'Confirm your order', '→'],
  ['Ready to go', 'Enjoy the course', '▶'],
];
const browser = await chromium.launch({
  channel: 'chrome',
  headless: true,
  args: ['--use-mock-keychain'],
});
const encoder = spawn(
  'ffmpeg',
  [
    '-loglevel',
    'error',
    '-y',
    '-f',
    'image2pipe',
    '-framerate',
    '30',
    '-vcodec',
    'png',
    '-i',
    'pipe:0',
    '-c:v',
    'libx264',
    '-preset',
    'fast',
    '-crf',
    '20',
    '-pix_fmt',
    'yuv420p',
    '-movflags',
    '+faststart',
    root + 'course.mp4',
  ],
  { stdio: ['pipe', 'ignore', 'inherit'] },
);
const exit = once(encoder, 'exit');
try {
  const page = await browser.newPage();
  await page.setContent('<canvas width="1280" height="720"></canvas>');
  for (let frame = 0; frame < (a.durationUs * 30) / 1e6; frame++) {
    const now = (frame * 1e6) / 30;
    const i = a.cues.filter((c) => c.startUs <= now).length;
    const elapsed = (now - (a.cues[i - 1]?.startUs ?? 0)) / 1e6;
    const png = await page.evaluate(
      ({ texts, i, elapsed }) => {
        const canvas = document.querySelector('canvas');
        const ctx = canvas.getContext('2d');
        const [title, copy, mark] = texts;
        const ink = '#102b32',
          paper = '#f6f6e9',
          accent = i === 7 ? '#ffbf68' : i === 3 ? '#abd3fc' : '#4bdfae';
        const rect = (x, y, w, h, r, fill) => {
          ctx.fillStyle = fill;
          ctx.beginPath();
          ctx.roundRect(x, y, w, h, r);
          ctx.fill();
        };
        const text = (value, x, y, size, color, weight = 600) => {
          ctx.font = weight + ' ' + size + 'px -apple-system,BlinkMacSystemFont,Arial,sans-serif';
          ctx.fillStyle = color;
          ctx.fillText(value, x, y);
        };
        ctx.textAlign = 'start';
        rect(0, 0, 1280, 720, 0, paper);
        text('RevCut', 75, 86, 34, ink, 730);
        text('Checkout course', 909, 84, 25, ink, 500);
        rect(75, 120, 1130, 2, 0, '#cbd5c9');
        const progress = Math.min(1, elapsed / 0.44);
        const easing = 1 - (1 - progress) ** 3;
        ctx.save();
        ctx.translate(0, 28 * (1 - easing));
        text(title, 75, 316, 33, '#26775f');
        text(copy, 75, 414, 66, ink, 690);
        ctx.restore();
        ctx.save();
        ctx.translate(994, 360);
        ctx.rotate((1 - easing) * 0.18 - 0.055);
        rect(-168, -145, 340, 297, 24, ink);
        rect(-174, -164, 340, 297, 24, accent);
        ctx.fillStyle = paper;
        for (const x of [-174, 166]) {
          ctx.beginPath();
          ctx.arc(x, 70, 19, 0, Math.PI * 2);
          ctx.fill();
        }
        for (let x = -140; x < 140; x += 17) rect(x, 69, 8, 2, 0, ink);
        ctx.textAlign = 'center';
        text(mark, 0, 4, 126, ink, 700);
        text('Studio pass', 0, 113, 21, ink, 600);
        ctx.restore();
        for (let step = 0; step < 9; step++)
          rect(75 + step * 126, 600, 113, 8, 4, step < i ? ink : '#cbd5c9');
        return canvas.toDataURL().split(',')[1];
      },
      { texts: visual[i], i, elapsed },
    );
    if (!encoder.stdin.write(Buffer.from(png, 'base64'))) await once(encoder.stdin, 'drain');
  }
} finally {
  encoder.stdin.end();
  await browser.close();
}
if ((await exit)[0] !== 0) throw new Error('Course encoder failed');
const clips = b.cues.map((c, i) => {
  const start = (c.source.inUs * 30) / 1e6;
  const length = (((b.cues[i + 1]?.startUs ?? b.durationUs) - c.startUs) * 30) / 1e6;
  return (
    '[0:v]trim=start_frame=' +
    start +
    ':end_frame=' +
    (start + length) +
    ',setpts=PTS-STARTPTS[c' +
    i +
    ']'
  );
});
const filter =
  clips.join(';') +
  ';' +
  clips.map((_, i) => '[c' + i + ']').join('') +
  'concat=n=' +
  clips.length +
  ':v=1:a=0[v]';
execFileSync('ffmpeg', [
  '-v',
  'error',
  '-y',
  '-i',
  root + 'course.mp4',
  '-filter_complex',
  filter,
  '-map',
  '[v]',
  '-c:v',
  'libx264',
  '-crf',
  '20',
  '-pix_fmt',
  'yuv420p',
  '-movflags',
  '+faststart',
  root + 'revised.mp4',
]);
for (const [file, master] of [
  ['course.mp4', a],
  ['revised.mp4', b],
]) {
  const frames = Number(
    execFileSync('ffprobe', [
      '-v',
      'error',
      '-select_streams',
      'v:0',
      '-show_entries',
      'stream=nb_frames',
      '-of',
      'csv=p=0',
      root + file,
    ]),
  );
  if (frames !== (master.durationUs * 30) / 1e6) throw new Error('Unexpected frame count ' + frames);
  console.log(file, frames, 'frames');
}
