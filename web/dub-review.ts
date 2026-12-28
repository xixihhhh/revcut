import audio from './dub-audio.json' with { type: 'json' };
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
  document.title = t('RevCut — 15-second multilingual dub review', 'RevCut — 15 秒多语配音审听');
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
  renderTrial();
  draw();
  playback();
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
document.querySelectorAll<HTMLElement>('[data-icon]').forEach((node) => {
  node.innerHTML = icon(node.dataset.icon!);
});
createLedger();
translate();
player.controls = false;
document.querySelectorAll<HTMLElement>('#locale,#studio,.trial,.ledger').forEach((node) => {
  node.hidden = false;
});
if ('serviceWorker' in navigator && location.protocol !== 'file:') {
  void navigator.serviceWorker.register('./sw.js').catch(() => {});
}
