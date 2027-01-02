import { chromium } from 'playwright-core';
import { strict as assert } from 'node:assert';
import { cpSync, mkdirSync, readFileSync, writeFileSync, mkdtempSync } from 'node:fs';
import { resolve, join } from 'node:path';
import { apply, verify, validatePlan, parseProject, serializeSrt, subtitles } from '../dist/index.js';

const local = process.env.REVCUT_URL ? null : await import('./serve.mjs');
const url = process.env.REVCUT_URL ?? local.url;
const host = local?.server;
mkdirSync('output/playwright', { recursive: true });
const root = mkdtempSync(resolve('output/playwright/run-'));
const browser = await chromium.launch({
  channel: 'chrome',
  headless: true,
  args: ['--use-mock-keychain'],
});
const errors = [];
const report = { url, chrome: browser.version(), checks: [] };
const log = (msg) => {
  report.checks.push(msg);
  console.log(msg);
};
const project = parseProject(JSON.parse(readFileSync('examples/course/project.json', 'utf8')));
const save = async (page, selector, name) => {
  const pending = page.waitForEvent('download');
  await page.locator(selector).click();
  const download = await pending;
  assert.equal(download.suggestedFilename(), name);
  await download.saveAs(join(root, name));
  return readFileSync(join(root, name), 'utf8');
};
async function ready(page) {
  await page.locator('.wave').first().waitFor({ timeout: 25000 });
  assert.equal(await page.locator('.wave').count(), 27);
  await page.waitForFunction(() => navigator.serviceWorker.controller !== null, undefined, {
    timeout: 45000,
  });
}
const checkWidth = async (page) => {
  const widths = await page.evaluate(() => [document.documentElement.scrollWidth, window.innerWidth]);
  assert.ok(widths[0] <= widths[1], 'Overflow ' + widths);
};
async function localReview(page, width, textOnly) {
  const folder = join(root, (textOnly ? 'subtitles-' : 'recordings-') + width);
  mkdirSync(folder);
  const working = structuredClone(project);
  working.localizedTracks = { en: working.localizedTracks.en };
  if (textOnly) {
    working.reviewMode = 'subtitles';
    delete working.baseMaster.media;
    delete working.revisedMaster.media;
    for (const asset of working.localizedTracks.en) {
      delete asset.wav;
      asset.voiceApproved = false;
    }
  } else {
    for (const item of ['en', 'course.mp4', 'revised.mp4'])
      cpSync(join('examples/course', item), join(folder, item), { recursive: true });
  }
  const local = parseProject(working);
  writeFileSync(join(folder, 'project.json'), JSON.stringify(local));
  // Mobile directory pickers are not portable. Exercise the actual single-file picker there.
  await page.click('#open');
  const picker = page.waitForEvent('filechooser');
  const single = textOnly && width < 600;
  await page.click(single ? '#chooseText' : '#chooseFolder');
  await (await picker).setFiles(single ? join(folder, 'project.json') : folder);
  const form = page.locator('#resolution');
  await form.waitFor({ timeout: 15000 });
  await page.waitForFunction(
    (kind) => document.getElementById('projectName').textContent.includes(kind),
    textOnly ? '9 subtitles' : '9 takes',
  );
  assert.equal(await page.locator('#notice').isVisible(), false);
  await checkWidth(page);
  if (!textOnly) {
    await page.click('#monitorToggle');
    await page.waitForFunction(() =>
      [...document.querySelectorAll('video')].every((v) => v.readyState >= 2),
    );
    await page.click('#monitorToggle');
  }
  const lock = async () => {
    await page.click('#lockChoice');
    await page.locator('#approveGroup').waitFor({ timeout: 5000 });
  };
  const words = form.locator('[name=translation]');
  const audio = form.locator('[name=path]');
  assert.equal(await audio.count(), textOnly ? 0 : 1);
  await page.click('#lockChoice');
  await page.locator('.choiceError:not(:empty)').waitFor({ timeout: 5000 });
  await words.fill('Save twenty percent.');
  if (!textOnly) {
    await audio.selectOption('en/11.wav');
    const count = await page.evaluate(() => window.scheduled.length);
    await page.click('#hearChoice');
    await page.waitForFunction((n) => window.scheduled.length > n, count);
  }
  await lock();
  if (!textOnly) {
    await page.click('[data-select="4"]');
    await words.fill('Check details.');
    await audio.selectOption('en/10.wav');
    await lock();
  }
  await page.click('[data-select="3"]');
  const candidate = form.locator('select[name=baseKey]');
  assert.equal(await candidate.inputValue(), '');
  await candidate.selectOption('6');
  assert.equal(await words.inputValue(), 'Thanks.');
  await checkWidth(page);
  await page.screenshot({
    path: join(root, 'choices-' + width + '-' + (textOnly ? 'text' : 'audio') + '.png'),
    fullPage: true,
  });
  await lock();
  await page.click('[data-select="6"]');
  await candidate.selectOption('6');
  await page.click('#lockChoice');
  await page.locator('.choiceError:not(:empty)').waitFor({ timeout: 5000 });
  await candidate.selectOption('3');
  await lock();
  await page.click('#clearChoice');
  assert.equal(await candidate.inputValue(), '');
  assert.equal(await page.locator('#approveGroup').count(), 0);
  await candidate.selectOption('3');
  await lock();
  await page.click('[data-select="7"]');
  await words.fill('Unconfirmed wording');
  await page.click('#export');
  assert.equal(await page.locator('#sign').count(), 0);
  await page.click('#downloads .close');
  await words.fill('Save twenty percent.');
  await lock();
  await page.click('#export');
  await page.fill('#reviewer', 'Offline editor');
  await page.click('#sign button');
  await page.locator('[data-save="en"]').waitFor({ timeout: 5000 });
  const plan = JSON.parse(await save(page, '#savePlan', 'confirmed.json'));
  const lines = await validatePlan(local, plan);
  assert.equal(lines.length, 9);
  assert.ok(plan.confirmation.decisions.every((d) => d.lockedByHuman === true));
  assert.equal(await save(page, '[data-save="en"]', 'en.srt'), serializeSrt(subtitles(lines, 'en')));
  const out = join(folder, 'delivery');
  if (textOnly) {
    assert.equal(plan.reviewMode, 'subtitles');
    assert.ok(lines.every((line) => !line.asset.voiceApproved && !line.asset.wav));
    await assert.rejects(() => apply(local, plan, folder, out), /subtitles only/);
  } else {
    await apply(local, plan, folder, out);
    const verified = await verify(local, plan, folder, out);
    assert.equal(verified.tracks[0].cues.length, 9);
  }
  await page.click('#downloads .close');
  assert.equal(await form.count(), 0);
  log(
    width +
      ' offline project without decisions.json → edit, choose, lock, export and verify ' +
      (textOnly ? 'subtitles only' : 'audio and text'),
  );
}
try {
  for (const [w, h] of [
    [1440, 1024],
    [390, 844],
    [320, 720],
  ]) {
    const context = await browser.newContext({
      viewport: { width: w, height: h },
      locale: 'en-US',
      acceptDownloads: true,
      isMobile: w < 600,
      hasTouch: w < 600,
    });
    const page = await context.newPage();
    page.on('pageerror', (error) => {
      errors.push(error.message);
      console.error(error);
    });
    page.on('console', (msg) => {
      if (msg.type() === 'error') {
        const text = msg.text();
        // Offline fetch test deliberately requests an uncached .flac to verify HTTP 503.
        if (!text.includes('uncached-sound.flac') && !text.includes('503')) {
          errors.push('console.error: ' + text);
          console.error(text);
        }
      }
    });
    await page.addInitScript(() => {
      // Observe the real buffer sources. Do not replace playback or alter audio levels.
      window.scheduled = [];
      const start = AudioBufferSourceNode.prototype.start;
      AudioBufferSourceNode.prototype.start = function (...args) {
        const samples = this.buffer.getChannelData(0);
        window.scheduled.push({
          length: this.buffer.length,
          rate: this.buffer.sampleRate,
          nonzero: samples.some((s) => Math.abs(s) > 0.01),
        });
        return start.apply(this, args);
      };
    });
    await page.goto(url + (w === 390 ? '?webview=1' : ''), { waitUntil: 'domcontentloaded' });
    await ready(page);
    assert.equal(
      await page.locator('link[rel="canonical"]').getAttribute('href'),
      'https://xixihhhh.github.io/revcut/',
    );
    await checkWidth(page);
    assert.equal(await page.locator('html').getAttribute('lang'), 'en');
    assert.equal(await page.locator('#webview').isVisible(), w === 390);
    if (w === 390) await page.click('#dismiss');
    assert.equal(await page.locator('.issue').count(), 4);
    assert.equal(await page.locator('.wave.uncertain').count(), 6);
    assert.equal(
      await page
        .locator('.discount .clipName')
        .last()
        .evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
      true,
    );
    await page.screenshot({ path: join(root, 'desktop-' + w + '.png'), fullPage: true });
    await page.click('#locale');
    assert.equal(await page.locator('html').getAttribute('lang'), 'zh-CN');
    await checkWidth(page);
    await page.screenshot({ path: join(root, 'zh-' + w + '.png'), fullPage: true });
    await page.click('#locale');
    log(w + '×' + h + ' bilingual layout and real peaks');
    if (w === 320) {
      await context.close();
      continue;
    }
    await page.click('#export');
    assert.equal(await page.locator('#sign').count(), 0);
    assert.equal(JSON.parse(await save(page, '#savePlan', 'plan.json')).summary.needsReview, 12);
    await page.click('#downloads .close');
    await page.click('#monitorToggle');
    await page.waitForFunction(() =>
      Array.from(document.querySelectorAll('video')).every((v) => v.readyState >= 2),
    );
    assert.deepEqual(
      await page.locator('video').evaluateAll((nodes) => nodes.map((v) => v.duration)),
      [22, 19.4],
    );
    await checkWidth(page);
    await page.click('[data-sample="en-old"]');
    await page.waitForFunction(() => window.scheduled.length > 0);
    const before = await page.locator('.wave').first().getAttribute('style');
    await page.click('[data-sample="en-new"]');
    await page.waitForFunction(() => window.scheduled.length >= 2);
    const after = await page.locator('.wave').first().getAttribute('style');
    assert.notEqual(before, after);
    const samples = await page.evaluate(() => window.scheduled);
    assert.ok(samples.every((s) => s.nonzero));
    assert.notEqual(samples[0].length, samples[1].length);
    await page.click('#rewind');
    await page.click('#monitorToggle');
    await page.click('[data-version="old"]');
    await page.click('#play');
    await page.waitForFunction(() => window.scheduled.length >= 11);
    await page.click('[data-version="new"]');
    await page.click('#play');
    await page.waitForFunction(() => window.scheduled.length >= 20);
    await page.click('#rewind');
    await page.locator('.wave[data-lang="ja"]').first().click();
    await page.waitForFunction(() => window.scheduled.length > 20);
    log(w + ' old/new Web Audio, full tracks and selected wave');
    await page.click('[data-select="7"]');
    await page.check('[data-approve="zh"]');
    assert.match(await page.locator('#stats').textContent(), /11 to review/);
    await page.click('#approveGroup');
    assert.match(await page.locator('.reason').textContent(), /0.6/);
    await page.click('#approveGroup');
    await page.click('[data-swap="no"]');
    assert.equal(
      await page.locator('[data-sample="en-new"] .words').textContent(),
      'Thank you very much.',
    );
    await page.click('[data-swap="yes"]');
    assert.equal(await page.locator('[data-sample="en-new"] .words').textContent(), 'Thanks.');
    await page.click('#approveGroup');
    await page.click('#approveGroup');
    await page.fill('#reviewer', 'Browser reviewer');
    await page.click('#sign button');
    await page.locator('[data-save="zh"]').waitFor();
    const plan = JSON.parse(await save(page, '#savePlan', 'confirmed.json'));
    const lines = await validatePlan(project, plan);
    assert.equal(lines.length, 27);
    for (const lang of ['en', 'ja', 'zh']) {
      const data = await save(page, '[data-save="' + lang + '"]', lang + '.srt');
      assert.equal(data, serializeSrt(subtitles(lines, lang)));
    }
    await page.click('#downloads .close');
    assert.equal(await page.locator('[data-approve]:enabled').count(), 0);
    if (w === 1440) {
      const out = join(root, 'render');
      await apply(project, plan, resolve('examples/course'), out);
      const receipt = await verify(project, plan, resolve('examples/course'), out);
      assert.equal(receipt.tracks.length, 3);
      for (const t of receipt.tracks) assert.equal(t.frames, 931200);
      log('Browser confirmation → FFmpeg → ffprobe and sample-by-sample verification');
      await page.setInputFiles('#files', resolve('examples/course'));
      await page.waitForFunction(() =>
        document.getElementById('projectName').textContent.includes('Local project'),
      );
      assert.equal(await page.locator('#notice').isVisible(), false);
      assert.equal(await page.locator('[data-select="3"] small').textContent(), '谢谢。');
      assert.equal(await page.locator('.sourceText').textContent(), '现在打八折。');
      log('Opened local folder without an upload');
    }
    await context.setOffline(true);
    await page.reload({ waitUntil: 'domcontentloaded' });
    await ready(page);
    await page.click('#monitorToggle');
    await page.waitForFunction(() =>
      Array.from(document.querySelectorAll('video')).every((v) => v.readyState >= 2),
    );
    const status = await page.evaluate(async () => {
      const response = await fetch('./uncached-sound.flac');
      return [response.status, await response.text()];
    });
    assert.deepEqual(status, [503, 'Offline']);
    await page.click('[data-sample="ja-new"]');
    await page.waitForFunction(() => window.scheduled[0]?.nonzero === true);
    await page.screenshot({ path: join(root, 'offline-' + w + '.png') });
    log(w + ' offline reload, offline audio, 503 for non-navigation');
    if (w === 1440) await localReview(page, w, false);
    await localReview(page, w, true);
    await page.click('.dub-link');
    await page.locator('.take').first().waitFor();
    assert.equal(
      await page.locator('link[rel="canonical"]').getAttribute('href'),
      'https://xixihhhh.github.io/revcut/dub-review-demo.html',
    );
    assert.equal(await page.locator('.take').count(), 27);
    const counts = async () => page.locator('#reuse, #hold').allTextContents();
    assert.deepEqual(await counts(), ['15', '12']);
    await checkWidth(page);
    // Exercise Isochronous Dub Fit across zh->en/ja/es in English, then bilingual Chinese
    for (const fitLang of ['en', 'ja', 'es']) {
      await page.click('[data-fit-lang="' + fitLang + '"]');
      assert.deepEqual(
        await page
          .locator('#fit-count-green, #fit-count-amber, #fit-count-red, #fit-collisions')
          .allTextContents(),
        ['1', '2', '1', '2'],
      );
      await page.click('#fit-apply');
      assert.equal(await page.locator('#fit-collisions').textContent(), '0');
      assert.equal(await page.locator('#fit-collision-box.clear').count(), 1);
      assert.equal(await page.locator('.fit-card.red').count(), 1);
      await page.click('#fit-play');
      await page.waitForFunction(() => {
        const audio = document.getElementById('fit-player');
        return audio && !audio.paused && audio.currentTime > 0.05 && Math.abs(audio.duration - 10) < 0.25;
      });
      await page.click('#fit-play');
      if (fitLang === 'en') {
        const previewText = await page.locator('#fit-patch-preview').textContent();
        assert.ok(previewText && previewText.includes('cutbridge.timeline-patch.v1'));
        const exported = JSON.parse(
          await save(page, '#fit-export-patch', 'revcut-dub-fit-en.timeline-patch.v1.json'),
        );
        assert.equal(exported.schema, 'cutbridge.timeline-patch.v1');
        assert.equal(exported.operations[0].op, 'attach_dub_track');
        assert.equal(exported.operations[0].language, 'en');
        assert.equal(exported.operations[0].segments.length, 3);
        assert.equal(exported.operations[0].metadata.needsScriptTrim.length, 1);
      }
      await page.click('#fit-reset');
      assert.equal(await page.locator('#fit-collisions').textContent(), '2');
    }
    await checkWidth(page);
    await page.click('#locale');
    assert.equal(await page.locator('html').getAttribute('lang'), 'zh-CN');
    await checkWidth(page);
    await page.click('#fit-apply');
    assert.equal(await page.locator('#fit-collisions').textContent(), '0');
    await checkWidth(page);
    await page.click('#fit-reset');
    await page.click('#revoke');
    assert.deepEqual(await counts(), ['14', '13']);
    await page.click('#replace');
    assert.deepEqual(await counts(), ['0', '27']);
    await page.click('#force-export');
    assert.equal(await page.locator('#result.blocked').count(), 1);
    await page.click('#reset');
    for (const lang of ['en', 'ja', 'zh']) {
      await page.click('[data-voice="' + lang + '"]');
      await page.click('#play');
      await page.waitForFunction(() => {
        const audio = document.querySelector('audio');
        return !audio.paused && audio.currentTime > 0.05 && Math.abs(audio.duration - 15) < 0.1;
      });
      await page.click('#play');
    }
    await checkWidth(page);
    log(w + ' offline dub review, Isochronous Dub Fit (en/ja/es), three languages and export guard');
    await context.close();
  }
  assert.deepEqual(errors, []);
  writeFileSync(join(root, 'results.json'), JSON.stringify(report, null, 2));
  console.log(root);
} finally {
  host?.close();
  host?.closeAllConnections();
  await browser.close();
}
