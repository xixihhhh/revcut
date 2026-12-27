import { chromium } from 'playwright-core';
import { mkdirSync, mkdtempSync } from 'node:fs';
import { resolve, join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { server } from './serve.mjs';

mkdirSync('output/playwright', { recursive: true });
const folder = mkdtempSync(resolve('output/playwright/media-'));
const browser = await chromium.launch({
  channel: 'chrome',
  headless: true,
  args: ['--use-mock-keychain'],
});
try {
  const page = await browser.newPage({ viewport: { width: 1360, height: 985 }, locale: 'en-US' });
  await page.goto('http://127.0.0.1:4288/revcut/');
  await page.locator('.wave').first().waitFor();
  await page.waitForFunction(() => navigator.serviceWorker.controller);
  const timeline = await page.locator('#desk').screenshot();
  const promo = await browser.newPage({ viewport: { width: 1280, height: 640 } });
  await promo.setContent(`<!doctype html><html lang="en"><meta charset="utf-8">
  <style>
  body{margin:0;background:#0e1116;color:#edf3fa;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;padding:38px 57px;}
  header{display:flex;align-items:center;gap:12px;font-weight:700;font-size:38px;letter-spacing:-1.5px}
  header img{width:54px;height:54px;margin-left:-3px}
  header span{margin-left:auto;color:#8ea7bc;font:21px monospace;letter-spacing:0}
  h1{font-size:54px;letter-spacing:-2px;line-height:1.14;margin:20px 0 26px;font-weight:630}
  section img{width:1166px;border-radius:12px;display:block}
  footer{margin-top:21px;display:flex;justify-content:space-between;color:#b0c2d3;font-size:21px}
  b{color:#4bddad;font-weight:520}
  </style>
  <header><img src="http://127.0.0.1:4288/revcut/assets/favicon.svg">RevCut<span>v0.1.0</span></header>
  <h1>Three-way merge for multilingual video</h1>
  <section><img src="data:image/png;base64,${timeline.toString('base64')}"></section>
  <footer>Review subtitles and dubbing across master edits.<b>github.com/xixihhhh/revcut</b></footer></html>`);
  await promo.screenshot({ path: 'web/assets/social-preview.png' });
  await promo.close();
  let frame = 0;
  const capture = async (count = 1) => {
    for (let n = 0; n < count; n++) {
      await page.screenshot({ path: join(folder, String(frame++).padStart(4, '0') + '.png') });
      await page.waitForTimeout(98);
    }
  };
  const step = async (selector, count = 6) => {
    await page.locator(selector).click();
    await capture(count);
  };
  await capture(6);
  await step('[data-sample="en-old"]', 10);
  await step('[data-sample="en-new"]', 10);
  await step('#approveGroup');
  await step('[data-sample="zh-new"]', 10);
  await step('#approveGroup', 9);
  await step('[data-sample="ja-new"]', 7);
  await step('#approveGroup', 8);
  await step('#approveGroup', 5);
  await page.fill('#reviewer', 'Course editor');
  await capture(4);
  await step('#sign button', 10);
  await step('.close', 7);
  console.log('Captured', frame, 'real browser frames');
} finally {
  await browser.close();
  server.close();
}
execFileSync('ffmpeg', [
  '-v',
  'error',
  '-y',
  '-framerate',
  '7',
  '-i',
  join(folder, '%04d.png'),
  '-filter_complex',
  'scale=960:-2:flags=lanczos,split[a][b];[a]palettegen=stats_mode=full[p];[b][p]paletteuse=dither=bayer:bayer_scale=4:diff_mode=rectangle',
  '-loop',
  '0',
  'web/assets/demo.gif',
]);
