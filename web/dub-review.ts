import audio from './dub-audio.json' with { type: 'json' };
import fitData from './dub-fit-demo.json' with { type: 'json' };
import { planIsochronousDub, type DubFitItem, type DubFitSlotInput } from '../src/core/dub-fit-core.js';
import {
  compileDubFitToTimelinePatch,
  type DubFitPatchSource,
} from '../src/core/timeline-patch-export.js';
import { review, tryExport, voices, type Bed, type Voice } from './dub-trial.js';
import { icon } from './icons.js';

const el = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const button = (id: string) => el<HTMLButtonElement>(id);
const player = el<HTMLAudioElement>('player');
const seek = el<HTMLInputElement>('seek');
const { cues, durationUs } = audio.project.revisedMaster;
const duration = durationUs / 1e6;
const labels = { en: 'English', ja: '日本語', zh: '中文' };
const number = (n: number) => String(n).padStart(2, '0');
const stamp = (seconds: number) => '0:' + seconds.toFixed(1).padStart(4, '0');
const params = new URLSearchParams(location.search);
let zh = params.has('lang') ? params.get('lang') === 'zh' : navigator.language.startsWith('zh');
const t = (en: string, chinese: string) => (zh ? chinese : en);
let voice: Voice = 'en';
let mode: 'mix' | 'duck' | 'raw' = 'mix';
let bed: Bed = 'keys';
let revoked = false;
let blocked: number | null = null;
let trial = review(bed, revoked);
let stopAt: number | undefined;
let animation = 0;
let previousLine = -2;
const ledger: HTMLButtonElement[] = [];

type FitLang = keyof typeof fitData.languages;
const fitPlayer = el<HTMLAudioElement>('fit-player');
const fitSeek = el<HTMLInputElement>('fit-seek');
const fitDuration = fitData.timelineDurationUs / 1e6;
let fitLang: FitLang = 'en';
let fitApplied = false;
let fitStopAt: number | undefined;
let fitAnimation = 0;

function fitPlanFor(lang: FitLang) {
  const entry = fitData.languages[lang];
  return planIsochronousDub(entry.slots as DubFitSlotInput[], {
    guardGapUs: fitData.guardGapUs,
    targetLufs: fitData.targetLufs,
  });
}

function buildFitTimelinePatch(lang: FitLang) {
  const langData = fitData.languages[lang];
  const plan = fitPlanFor(lang);
  const patchSource: DubFitPatchSource = {
    schema: 'revcut.dub-fit.v1',
    mode: fitApplied ? 'apply' : 'plan',
    options: plan.options,
    summary: plan.summary,
    tracks: [
      {
        lang,
        stemWav: `dub-fit/fit-${lang}-${fitApplied ? 'fitted' : 'raw'}.wav`,
        durationUs: fitData.timelineDurationUs,
        sampleRate: 48_000,
      },
    ],
    items: plan.items.map((item, idx) => {
      const loud = langData.loudness[idx];
      return {
        ...item,
        rendered: fitApplied && item.status !== 'red',
        ...(fitApplied && item.status !== 'red'
          ? { outputWav: `dub-fit/cues/${lang}/${item.key}.wav` }
          : {}),
        ...(loud
          ? {
              loudness: {
                targetLufs: plan.options.targetLufs,
                measuredLufs: loud.measuredLufs,
                measuredTruePeakDb: loud.measuredTruePeakDb,
                clippedSamples: loud.clippedSamples,
              },
            }
          : {}),
      };
    }),
  };
  return compileDubFitToTimelinePatch(patchSource, {
    lang,
    fps: 24,
    channels: 1,
    sampleRate: 48_000,
    timelineDurationUs: fitData.timelineDurationUs,
    timelineName: `RevCut Isochronous Dub Fit (${langData.label})`,
    duckOriginalDb: -12,
  });
}

function downloadJsonFile(filename: string, payload: unknown) {
  const blob = new Blob([JSON.stringify(payload, null, 2) + '\n'], {
    type: 'application/json;charset=utf-8',
  });
  const href = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = href;
  anchor.download = filename;
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(href), 1500);
}

function fitPercent(us: number) {
  return ((Math.max(0, Math.min(fitData.timelineDurationUs, us)) / fitData.timelineDurationUs) * 100).toFixed(4) + '%';
}

function fitWidthPercent(startUs: number, durationUs: number) {
  const clampedEnd = Math.min(fitData.timelineDurationUs, startUs + durationUs);
  return ((Math.max(0, clampedEnd - startUs) / fitData.timelineDurationUs) * 100).toFixed(4) + '%';
}

function drawFitWave() {
  const langData = fitData.languages[fitLang];
  const peaks = fitApplied ? langData.fittedPeaks : langData.rawPeaks;
  const max = Math.max(1, ...peaks);
  const svg = document.getElementById('fit-wave')!;
  const shade = fitData.sourceSlots
    .map(
      ({ startUs, endUs }) =>
        `<rect x="${(startUs / 20000).toFixed(2)}" width="${((endUs - startUs) / 20000).toFixed(2)}" height="80" />`,
    )
    .join('');
  const bars = peaks.map((peak, i) => {
    const height = Math.max(0.4, (peak * 36) / max);
    return `M${i + 0.5} ${(40 - height).toFixed(1)}v${(2 * height).toFixed(1)}`;
  });
  svg.innerHTML = shade + '<path d="' + bars.join('') + '"/>';
}

function formatTrimAdvice(item: DubFitItem) {
  const advice = item.trimAdvice;
  if (!advice) return '';
  if (advice.unit === 'chars') {
    return t(
      `Trim ~${advice.suggestedTrimChars} chars (${advice.dubSeconds.toFixed(2)}s → ≤${advice.targetSeconds.toFixed(2)}s)`,
      `建议删减约 ${advice.suggestedTrimChars} 字（${advice.dubSeconds.toFixed(2)}s → ≤${advice.targetSeconds.toFixed(2)}s）`,
    );
  }
  return t(
    `Trim ~${advice.suggestedTrimWords ?? advice.suggestedTrimCount} words (${advice.dubSeconds.toFixed(2)}s → ≤${advice.targetSeconds.toFixed(2)}s)`,
    `建议删减约 ${advice.suggestedTrimWords ?? advice.suggestedTrimCount} 词 / ${advice.suggestedTrimChars} 字符（${advice.dubSeconds.toFixed(2)}s → ≤${advice.targetSeconds.toFixed(2)}s）`,
  );
}

function renderFitPanel() {
  const langData = fitData.languages[fitLang];
  const plan = fitPlanFor(fitLang);
  const collisions = fitApplied ? plan.summary.collisionsAfter : plan.summary.collisionsBefore;

  document.querySelectorAll<HTMLButtonElement>('[data-fit-lang]').forEach((control) => {
    control.setAttribute('aria-pressed', String(control.dataset.fitLang === fitLang));
  });

  el('fit-count-green').textContent = String(plan.summary.green);
  el('fit-count-amber').textContent = String(plan.summary.amber);
  el('fit-count-red').textContent = String(plan.summary.red);
  el('fit-collisions').textContent = String(collisions);
  el('fit-collision-box').classList.toggle('clear', collisions === 0);

  button('fit-apply').disabled = fitApplied;
  button('fit-reset').disabled = !fitApplied;

  const badge = el('fit-mode-badge');
  badge.classList.toggle('fitted', fitApplied);
  badge.textContent = fitApplied
    ? t('Fitted · −16 LUFS', '已拟合 · −16 LUFS')
    : t('Raw dub · unaligned', '原始配音 · 存在撞轨');

  el('fit-dub-track-label').textContent =
    langData.label +
    ' · ' +
    (fitApplied ? t('Pitch-preserving atempo fit', '无变调拟合后') : t('Original unaligned takes', '未拟合原始配音'));
  el('fit-slot-meta').textContent = t('4 slots · 10.0s', '4 个槽位 · 10.0s');

  // Render Track 1: source speech slots + 120 ms guard gaps
  const sourceLane = el('fit-source-lane');
  sourceLane.replaceChildren();
  for (const slot of fitData.sourceSlots) {
    const box = document.createElement('div');
    box.className = 'fit-slot-box';
    box.style.left = fitPercent(slot.startUs);
    box.style.width = fitWidthPercent(slot.startUs, slot.endUs - slot.startUs);
    box.innerHTML = `<span class="slot-tag">#0${slot.key}</span><span class="slot-dur">${((slot.endUs - slot.startUs) / 1e6).toFixed(2)}s</span>`;
    sourceLane.append(box);
    if (slot.key !== '4') {
      const guard = document.createElement('div');
      guard.className = 'fit-guard-box';
      guard.style.left = fitPercent(slot.endUs);
      guard.style.width = fitWidthPercent(slot.endUs, fitData.guardGapUs);
      guard.title = t('120 ms guard gap', '120 ms 缓冲间距');
      sourceLane.append(guard);
    }
  }

  // Render Track 2: reuse existing clip elements for the same language so width animates smoothly
  const dubLane = el('fit-dub-lane');
  const rebuildDub = dubLane.dataset.lang !== fitLang || dubLane.children.length !== plan.items.length;
  if (rebuildDub) {
    dubLane.replaceChildren();
    dubLane.dataset.lang = fitLang;
  }
  plan.items.forEach((item, index) => {
    const activeDurationUs =
      fitApplied && item.status !== 'red' ? item.fittedDurationUs : item.dubDurationUs;
    let clip = dubLane.children[index] as HTMLButtonElement | undefined;
    if (!clip) {
      clip = document.createElement('button');
      clip.type = 'button';
      clip.innerHTML = '<span class="clip-label"></span><span class="fit-overflow" hidden></span>';
      dubLane.append(clip);
    }
    clip.className = `fit-clip ${item.status}`;
    clip.dataset.fitCue = item.key;
    clip.style.left = fitPercent(item.startUs);
    clip.style.width = fitWidthPercent(item.startUs, activeDurationUs);

    const loud = langData.loudness[index];
    const labelText =
      item.status === 'red'
        ? t(`#0${item.key} ${item.ratio.toFixed(2)}× · Trim`, `#0${item.key} ${item.ratio.toFixed(2)}× · 需删减`)
        : fitApplied && item.status === 'amber'
          ? `#0${item.key} ${(loud?.appliedTempo ?? item.ratio).toFixed(2)}×`
          : `#0${item.key} ${item.ratio.toFixed(2)}×`;
    clip.querySelector('.clip-label')!.textContent = labelText;

    // Show red-striped collision zone when raw audio exceeds the source slot boundary
    const shownOverrunUs = Math.max(0, activeDurationUs - item.slotDurationUs);
    const over = clip.querySelector<HTMLElement>('.fit-overflow')!;
    if (shownOverrunUs > 0 && activeDurationUs > 0) {
      over.hidden = false;
      over.style.width = ((shownOverrunUs / activeDurationUs) * 100).toFixed(2) + '%';
    } else {
      over.hidden = true;
      over.style.width = '0%';
    }

    clip.onclick = () => playFitCue(item, activeDurationUs);
  });

  drawFitWave();

  const statusEl = el('fit-status');
  statusEl.classList.toggle('resolved', fitApplied);
  if (fitApplied) {
    statusEl.textContent = t(
      `Applied pitch-preserving FFmpeg atempo (0.85×–1.25×) and −16 LUFS loudness normalization to ${plan.summary.amber} amber cues. Collisions dropped from ${plan.summary.collisionsBefore} to 0. Cue #04 (${plan.items[3]!.ratio.toFixed(2)}×) stays unsped with copy-trim guidance.`,
      `已对 ${plan.summary.amber} 条黄色超长句执行无变调 FFmpeg atempo（0.85×–1.25×）与 −16 LUFS 响度统一，撞轨数从 ${plan.summary.collisionsBefore} 归零为 0；红色第 #04 句（${plan.items[3]!.ratio.toFixed(2)}×）严禁粗暴加速，已给出删减建议。`,
    );
  } else {
    statusEl.textContent = t(
      `${plan.summary.collisionsBefore} amber cues overrun their speech slots and collide with the next cue. Click “Apply pitch-preserving fit” to clear collisions and compare the −16 LUFS audio.`,
      `当前有 ${plan.summary.collisionsBefore} 条黄色超长句冲出槽位并撞进下一句开口。点击「一键应用无变调拟合」即可看到撞轨归零并试听 −16 LUFS 对齐音频。`,
    );
  }

  // Render cue cards
  const cards = el('fit-cards');
  cards.replaceChildren();
  plan.items.forEach((item, index) => {
    const loud = langData.loudness[index];
    const activeDurationUs =
      fitApplied && item.status !== 'red' ? item.fittedDurationUs : item.dubDurationUs;
    const card = document.createElement('button');
    card.type = 'button';
    card.className = `fit-card ${item.status}`;
    card.dataset.fitCard = item.key;

    const statusBadge =
      item.status === 'green'
        ? t(`GREEN · ${item.ratio.toFixed(2)}×`, `绿 · ${item.ratio.toFixed(2)}×`)
        : item.status === 'amber'
          ? t(`AMBER · ${item.ratio.toFixed(2)}×`, `黄 · ${item.ratio.toFixed(2)}×`)
          : t(`RED · ${item.ratio.toFixed(2)}×`, `红 · ${item.ratio.toFixed(2)}×`);

    let detail: string;
    if (item.status === 'red') {
      detail =
        t('needs_script_trim · No chipmunk speedup · ', '需精简台词 · 拒绝花栗鼠加速 · ') +
        formatTrimAdvice(item);
    } else if (fitApplied) {
      const lufsText =
        loud?.measuredLufs !== null && loud?.measuredLufs !== undefined
          ? `${loud.measuredLufs.toFixed(1)} LUFS`
          : '−16.0 LUFS';
      detail =
        item.status === 'amber'
          ? t(
              `atempo ${(loud?.appliedTempo ?? item.ratio).toFixed(2)}× · 0 ms collision · ${lufsText}`,
              `无变调 ${(loud?.appliedTempo ?? item.ratio).toFixed(2)}× 拟合 · 0 撞轨 · ${lufsText}`,
            )
          : t(
              `Native 1.00× + silence pad · ${lufsText}`,
              `原速 1.00× 精准补静音 · ${lufsText}`,
            );
    } else if (item.collidesNext) {
      detail = t(
        `Overruns slot by ${Math.round(item.overrunMs)} ms · collides next cue by ${Math.round(item.nextOverlapMs)} ms`,
        `超出槽位 ${Math.round(item.overrunMs)} ms · 撞进下句 ${Math.round(item.nextOverlapMs)} ms`,
      );
    } else {
      detail = t(
        `Fits cleanly (${(item.dubDurationUs / 1e6).toFixed(2)}s in ${(item.slotDurationUs / 1e6).toFixed(2)}s slot)`,
        `自然落入槽位（${(item.dubDurationUs / 1e6).toFixed(2)}s / ${(item.slotDurationUs / 1e6).toFixed(2)}s）`,
      );
    }

    card.innerHTML =
      `<div class="fit-card-top">` +
      `<span class="fit-card-id">#0${item.key} · ${(item.startUs / 1e6).toFixed(2)}s–${(item.endUs / 1e6).toFixed(2)}s</span>` +
      `<span class="fit-pill ${item.status}">${statusBadge}</span>` +
      `</div>` +
      `<div class="fit-card-src" lang="zh-CN"></div>` +
      `<div class="fit-card-dub" lang="${item.lang}"></div>` +
      `<div class="fit-card-meta"></div>`;
    card.querySelector('.fit-card-src')!.textContent = item.sourceText ?? '';
    card.querySelector('.fit-card-dub')!.textContent = item.text ?? '';
    card.querySelector('.fit-card-meta')!.textContent = detail;
    card.onclick = () => playFitCue(item, activeDurationUs);
    cards.append(card);
  });

  // Render live CutBridge Timeline Patch v1 interop preview
  const patch = buildFitTimelinePatch(fitLang);
  const op = patch.operations[0]!;
  el('fit-patch-summary').textContent = t(
    `${op.segments?.length ?? 0} fitted slots attached · ${op.channels}ch ${op.channelLayout} @ ${Math.round(op.sampleRate / 1000)} kHz · ${op.metadata.needsScriptTrim.length} red needs_script_trim`,
    `已挂载 ${op.segments?.length ?? 0} 条绿/黄拟合槽位 · ${op.channels}ch ${op.channelLayout} @ ${Math.round(op.sampleRate / 1000)} kHz · ${op.metadata.needsScriptTrim.length} 条红牌待修`,
  );
  el('fit-patch-preview').textContent = JSON.stringify(patch, null, 2);

  fitPosition();
}

function fitPosition() {
  const time = Math.min(fitDuration, fitPlayer.currentTime || 0);
  fitSeek.value = String(time);
  el('fit-cursor').style.left = (time / fitDuration) * 100 + '%';
  el('fit-time').textContent = stamp(time);
  const timeUs = time * 1e6;
  const activeSlot = fitData.sourceSlots.find(
    ({ startUs, endUs }) => startUs <= timeUs && timeUs < endUs,
  );
  document.querySelectorAll<HTMLElement>('.fit-card').forEach((card) => {
    card.classList.toggle('playing', !fitPlayer.paused && card.dataset.fitCard === activeSlot?.key);
  });
}

function fitPlayback() {
  const paused = fitPlayer.paused;
  button('fit-play').innerHTML = icon(paused ? 'play' : 'pause');
  button('fit-play').ariaLabel = paused ? t('Play dub fit audio', '播放槽位拟合音频') : t('Pause', '暂停');
  cancelAnimationFrame(fitAnimation);
  function tick() {
    if (fitStopAt !== undefined && fitPlayer.currentTime >= fitStopAt) {
      fitPlayer.pause();
      fitPlayer.currentTime = fitStopAt;
      fitStopAt = undefined;
    }
    fitPosition();
    if (!fitPlayer.paused) fitAnimation = requestAnimationFrame(tick);
  }
  tick();
}

async function playFit() {
  if (!player.paused) player.pause();
  try {
    await fitPlayer.play();
  } catch (error) {
    if (!(error instanceof DOMException && error.name === 'AbortError'))
      el('fit-sound-error').hidden = false;
  }
}

function loadFitAudio(start = fitPlayer.ended ? 0 : fitPlayer.currentTime, autoplay = !fitPlayer.paused) {
  const src = `./assets/dub/fit-${fitLang}-${fitApplied ? 'fitted' : 'raw'}.ogg`;
  el('fit-sound-error').hidden = true;
  if (fitPlayer.getAttribute('src') !== src) {
    fitPlayer.src = src;
    fitPlayer.load();
  }
  const applySeek = () => {
    fitPlayer.currentTime = Math.min(fitDuration, Math.max(0, start));
    fitPosition();
    if (autoplay) void playFit();
  };
  if (fitPlayer.readyState >= 1) applySeek();
  else {
    fitPlayer.addEventListener('loadedmetadata', applySeek, { once: true });
    if (autoplay) void playFit();
  }
}

function playFitCue(item: DubFitItem, activeDurationUs: number) {
  const endSec = Math.min(fitDuration, (item.startUs + activeDurationUs) / 1e6 + 0.08);
  fitStopAt = endSec;
  loadFitAudio(item.startUs / 1e6, true);
}

// These are 20 ms PCM peaks from the checked 48 kHz stems, not generated decorations.
function track(id: string, peaks: number[], scale: number) {
  const svg = document.getElementById(id)!;
  const shade =
    mode === 'raw'
      ? ''
      : cues
          .map(
            ({ startUs, endUs }) =>
              `<rect x="${startUs / 20000}" width="${(endUs - startUs) / 20000}" height="100" />`,
          )
          .join('');
  const bars = peaks.map((peak, i) => {
    const height = Math.max(0.45, (peak * 47) / scale);
    return `M${i + 0.5} ${(50 - height).toFixed(1)}v${(2 * height).toFixed(1)}`;
  });
  svg.innerHTML = shade + '<path d="' + bars.join('') + '"/>';
}

function draw() {
  const sample = audio.beds[bed];
  const voicePeaks = audio.voices[voice].peaks;
  track('dialogue', voicePeaks, Math.max(...voicePeaks));
  track('ambience', mode === 'raw' ? sample.raw : sample.duck, Math.max(...sample.raw));
  el('track-name').textContent = labels[voice];
  el('bed-name').textContent = 'M&E · ' + (bed === 'keys' ? t('Key taps', '按键声') : t('Rain', '雨声'));
  el('amount').textContent = mode === 'raw' ? '0 dB' : '−' + Math.abs(sample.duckDb) + ' dB';
  el('studio').classList.toggle('solo', mode !== 'mix');
  document.querySelector<HTMLElement>('.highlight')!.hidden = mode === 'raw';
  document.querySelectorAll<HTMLButtonElement>('[data-voice], [data-mode]').forEach((control) => {
    control.setAttribute(
      'aria-pressed',
      String(control.dataset.voice === voice || control.dataset.mode === mode),
    );
  });
  previousLine = -2;
  position();
}

function position() {
  const time = Math.min(duration, player.currentTime);
  seek.value = String(time);
  el('cursor').style.left = (time / duration) * 100 + '%';
  el('time').textContent = stamp(time);
  const line = cues.findIndex(({ startUs, endUs }) => startUs <= time * 1e6 && time * 1e6 < endUs);
  // Do not flash the idle label between closely spaced captions.
  if (previousLine === line && time !== 0) return;
  previousLine = line;
  const caption = el('caption');
  caption.lang = mode === 'mix' && line >= 0 ? voice : document.documentElement.lang;
  caption.textContent =
    mode === 'mix'
      ? (audio.voices[voice].lines[line] ?? (time === 0 ? t('Reference mix', '参考混音') : ''))
      : mode === 'raw'
        ? t('Original background at full level', '原始底轨，音量保持不变')
        : t('Background only, with dialogue ducking', '只听闪避后的背景声');
  const active = mode === 'mix' ? line * voices.length + voices.indexOf(voice) : -1;
  ledger.forEach((row, index) => row.classList.toggle('playing', index === active));
}

function playback() {
  const paused = player.paused;
  previousLine = -2;
  button('play').innerHTML = icon(paused ? 'play' : 'pause');
  button('play').ariaLabel = paused ? t('Play', '播放') : t('Pause', '暂停');
  cancelAnimationFrame(animation);
  function tick() {
    if (stopAt !== undefined && player.currentTime >= stopAt) {
      player.pause();
      player.currentTime = stopAt;
      stopAt = undefined;
    }
    position();
    if (!player.paused) animation = requestAnimationFrame(tick);
  }
  tick();
}

async function play() {
  if (!fitPlayer.paused) fitPlayer.pause();
  try {
    await player.play();
  } catch (error) {
    if (!(error instanceof DOMException && error.name === 'AbortError')) el('sound-error').hidden = false;
  }
}

function load(start = player.ended ? 0 : player.currentTime, autoplay = !player.paused) {
  const src = './assets/dub/' + bed + '-' + (mode === 'mix' ? voice : mode) + '.ogg';
  el('sound-error').hidden = true;
  if (player.getAttribute('src') !== src) player.src = src;
  player.currentTime = start;
  draw();
  if (autoplay) void play();
}

function reason(index: number) {
  const entry = trial.rows[index]!;
  if (trial.changedBed) return t('New bed', '底轨已换');
  switch (entry.reasonCode) {
    case 'UNAPPROVED':
      return t('Approval revoked', '审批已撤销');
    case 'REPEATED_OR_UNCERTAIN':
      return t('Check pairing', '核对重复句');
    case 'WINDOW_TOO_SHORT':
      return t('Old take too long', '旧录音过长');
    case 'NUMBER_OR_DATE_CHANGED':
      return t('Discount changed', '折扣已改');
    default:
      return entry.action === 'AUTO_REMAP' ? t('Reusable', '可复用') : t('Review', '待审听');
  }
}

function createLedger() {
  for (const [i, cue] of cues.entries()) {
    const group = document.createElement('div');
    group.className = 'shot';
    const index = document.createElement('div');
    index.className = 'shot-time';
    const first = audio.cuts.filter((cut) => cut <= cue.startUs / 1e6).length + 1;
    const last = audio.cuts.filter((cut) => cut < cue.endUs / 1e6).length + 1;
    index.innerHTML = '<span></span><time>' + stamp(cue.startUs / 1e6) + '</time>';
    index.dataset.shots = number(first) + ' → ' + number(last);
    group.append(index);
    for (const lang of voices) {
      const row = document.createElement('button');
      row.className = 'take';
      row.innerHTML =
        '<span class="take-id">#' +
        number(ledger.length + 1) +
        ' ' +
        lang.toUpperCase() +
        '</span><span class="text" lang="' +
        lang +
        '"></span><span class="reason"></span>';
      row.querySelector('.text')!.textContent = audio.voices[lang].lines[i]!;
      row.onclick = () => {
        voice = lang;
        mode = 'mix';
        stopAt = cue.endUs / 1e6;
        load(cue.startUs / 1e6, true);
      };
      group.append(row);
      ledger.push(row);
    }
    el('ledger').append(group);
  }
}

function renderTrial() {
  const { reusable, needsReview, total } = trial.summary;
  el('reuse').textContent = String(reusable);
  el('hold').textContent = String(needsReview);
  button('revoke').disabled = revoked || trial.changedBed;
  button('replace').disabled = trial.changedBed;
  el('strip').replaceChildren();
  document.querySelectorAll<HTMLElement>('.shot-time').forEach((item) => {
    item.firstElementChild!.textContent = t('Shots ', '镜头 ') + item.dataset.shots;
  });
  trial.rows.forEach((entry, index) => {
    const held = entry.action !== 'AUTO_REMAP';
    const mark = document.createElement('i');
    mark.classList.toggle('held', held);
    el('strip').append(mark);
    const row = ledger[index]!;
    row.classList.toggle('held', held);
    row.dataset.action = entry.action;
    row.querySelector('.reason')!.textContent = reason(index);
    row.ariaLabel =
      t('Play ', '试听 ') + Array.from(row.children, (part) => part.textContent).join(' · ');
  });
  const result = el('result');
  result.classList.toggle('blocked', blocked !== null);
  if (blocked !== null) {
    result.textContent = t(
      `Export blocked at #${number(blocked)}. Review all ${needsReview} pending takes before delivery. No files written.`,
      `导出已拦停，首条未确认记录是第 ${blocked} 句。请先审完剩余 ${needsReview} 句，未写出文件。`,
    );
  } else if (trial.changedBed) {
    result.textContent = t(
      `Rain replaced the key taps. The previous mix no longer matches. Listen to all ${total} takes again.`,
      `雨声替换了按键声，旧混音已无法通过校验。请重新审听全部 ${total} 句。`,
    );
  } else if (revoked) {
    result.textContent = t(
      'English #04 lost its voice approval. Its words still match, but the recording needs another listen.',
      '第 4 句英文的录音审批已撤销。即使文案没变，也要重新审听这条配音。',
    );
  } else {
    result.textContent = t(
      'Repeated lines, shorter timing and a new discount need a human decision.',
      '两句重复对白、缩短的镜头和变更的折扣，都需要人工确认。',
    );
  }
}

function translate() {
  document.documentElement.lang = t('en', 'zh-CN');
  document.title = t(
    'RevCut — Multilingual dub review & isochronous dub fit',
    'RevCut — 多语配音审听与槽位自适应拟合',
  );
  document.querySelectorAll<HTMLElement>('[data-zh]').forEach((node) => {
    node.dataset.en ??= node.textContent;
    node.textContent = t(node.dataset.en, node.dataset.zh!);
  });
  document.querySelectorAll<HTMLAnchorElement>('.home').forEach((node) => {
    node.href = './index.html?lang=' + t('en', 'zh');
  });
  button('locale').textContent = t('中文', 'EN');
  button('locale').lang = t('zh-CN', 'en');
  el('voice').ariaLabel = t('Dubbing language', '配音语言');
  el('mode').ariaLabel = t('Listen to', '试听轨道');
  seek.ariaLabel = t('Seek audio', '选择试听位置');
  el('fit-lang').ariaLabel = t('Target dub language', '目标配音语言');
  fitSeek.ariaLabel = t('Seek dub fit timeline', '选择槽位拟合播放位置');
  renderTrial();
  renderFitPanel();
  draw();
  playback();
  fitPlayback();
}

player.onplay = player.onpause = playback;
player.onseeked = player.ontimeupdate = position;
player.onerror = () => {
  el('sound-error').hidden = false;
};
button('play').onclick = () => {
  stopAt = undefined;
  if (player.paused) void play();
  else player.pause();
};
seek.oninput = () => {
  stopAt = undefined;
  player.currentTime = seek.valueAsNumber;
  position();
};
document.querySelectorAll<HTMLButtonElement>('[data-voice], [data-mode]').forEach((control) => {
  control.onclick = () => {
    stopAt = undefined;
    if (control.dataset.voice) {
      voice = control.dataset.voice as Voice;
      mode = 'mix';
    } else mode = control.dataset.mode as typeof mode;
    load();
  };
});
button('revoke').onclick = () => {
  revoked = true;
  blocked = null;
  trial = review(bed, revoked);
  renderTrial();
};
button('replace').onclick = () => {
  bed = 'rain';
  blocked = null;
  trial = review(bed, revoked);
  renderTrial();
  load();
};
button('force-export').onclick = () => {
  blocked = tryExport(trial);
  renderTrial();
};
button('reset').onclick = () => {
  player.pause();
  stopAt = undefined;
  bed = 'keys';
  mode = 'mix';
  revoked = false;
  blocked = null;
  trial = review(bed, revoked);
  renderTrial();
  load(0, false);
};
button('locale').onclick = () => {
  zh = !zh;
  translate();
};
fitPlayer.onplay = fitPlayer.onpause = fitPlayback;
fitPlayer.onseeked = fitPlayer.ontimeupdate = fitPosition;
fitPlayer.onerror = () => {
  el('fit-sound-error').hidden = false;
};
button('fit-play').onclick = () => {
  fitStopAt = undefined;
  if (fitPlayer.paused) void playFit();
  else fitPlayer.pause();
};
fitSeek.oninput = () => {
  fitStopAt = undefined;
  fitPlayer.currentTime = fitSeek.valueAsNumber;
  fitPosition();
};
document.querySelectorAll<HTMLButtonElement>('[data-fit-lang]').forEach((control) => {
  control.onclick = () => {
    fitPlayer.pause();
    fitStopAt = undefined;
    fitLang = control.dataset.fitLang as FitLang;
    fitApplied = false;
    renderFitPanel();
    loadFitAudio(0, false);
  };
});
button('fit-apply').onclick = () => {
  fitStopAt = undefined;
  const wasPlaying = !fitPlayer.paused;
  fitApplied = true;
  renderFitPanel();
  loadFitAudio(0, wasPlaying);
};
button('fit-reset').onclick = () => {
  fitStopAt = undefined;
  const wasPlaying = !fitPlayer.paused;
  fitApplied = false;
  renderFitPanel();
  loadFitAudio(0, wasPlaying);
};
button('fit-export-patch').onclick = () => {
  const patch = buildFitTimelinePatch(fitLang);
  const filename = `revcut-dub-fit-${fitLang}.timeline-patch.v1.json`;
  downloadJsonFile(filename, patch);
  el('fit-status').textContent = t(
    `Downloaded ${filename} (${patch.metadata.totalAttachedSegments} fitted slots attached, ${patch.metadata.totalNeedsScriptTrim} red needs_script_trim). Ready for cutbridge patch or CutStudio.`,
    `已本地导出 ${filename}（挂载 ${patch.metadata.totalAttachedSegments} 条绿/黄拟合槽位，标记 ${patch.metadata.totalNeedsScriptTrim} 条红牌待修），可直接喂给 cutbridge patch 或 CutStudio 合轨。`,
  );
};
document.querySelectorAll<HTMLElement>('[data-icon]').forEach((node) => {
  node.innerHTML = icon(node.dataset.icon!);
});
createLedger();
translate();
player.controls = false;
fitPlayer.controls = false;
document.querySelectorAll<HTMLElement>('#locale,#studio,.trial,.fit-studio,.ledger').forEach((node) => {
  node.hidden = false;
});
if ('serviceWorker' in navigator && location.protocol !== 'file:') {
  void navigator.serviceWorker.register('./sw.js').catch(() => {});
}
