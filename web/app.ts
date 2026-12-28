import { Session, id, needsReview } from './session.js';
import { renderDecision } from './decision.js';
import { icon } from './icons.js';
import type { Entry, Asset } from '../src/spec/types.js';
import { validatePlan } from '../src/core/plan.js';
import { serializeSrt, subtitles } from '../src/core/srt.js';

const $ = <T extends HTMLElement = HTMLElement>(selector: string) => document.querySelector<T>(selector)!;
const all = (selector: string) => Array.from(document.querySelectorAll<HTMLElement>(selector));
const params = new URLSearchParams(location.search);
let chinese = params.get('lang') === 'zh' || (!params.has('lang') && navigator.language.startsWith('zh'));
const t = (en: string, zh: string) => (chinese ? zh : en);
const escape = (s: string) =>
  s
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
const names: Record<string, string> = { zh: '中文', en: 'English', ja: '日本語' };
const label = (lang: string) => names[lang] ?? lang;
const sec = (us: number) => (us / 1e6).toFixed(1) + 's';
const number = (s: string) => s.padStart(2, '0');
const timestamp = (us: number) =>
  number(String(Math.floor(us / 60e6))) +
  ':' +
  number(String(Math.floor(us / 1e6) % 60)) +
  '.' +
  String(Math.floor(us / 1000) % 1000).padStart(3, '0');
const button = (selector: string) => $<HTMLButtonElement>(selector);
const dialog = $<HTMLDialogElement>('#downloads');
let session: Session;
let lang = 'en',
  key = '7',
  playing = false,
  old = false,
  position = 0,
  ready = false,
  offline = false,
  playingId = '';
let loading = 0;
const duration = () =>
  Math.max(session.project.baseMaster.durationUs, session.project.revisedMaster.durationUs);
const percent = (us: number) => ((100 * us) / duration()).toFixed(5) + '%';
const current = () => session.find(key, lang);
const blocked = (k: string) => session.byCue(k).filter(needsReview);
const complete = (k: string) => blocked(k).every((e) => session.accepted.has(id(e)));
const cueNumber = (k: string) =>
  number(String(session.project.revisedMaster.cues.findIndex((c) => c.key === k) + 1));

function describe(e: Entry) {
  if (session.subtitlesOnly && e.action === 'AUTO_REMAP')
    return {
      tone: 'green',
      symbol: 'check',
      title: t('Approved subtitle', '沿用已审字幕'),
      hint: t('The approved text fits the revised cut.', '已审译文适合新版时间。'),
    };
  if (session.subtitlesOnly && (e.action === 'REVOKE_APPROVAL' || e.action === 'ADD_REQUIRED'))
    return {
      tone: 'red',
      symbol: 'risk',
      title: t('Check the translation', '核对译文'),
      hint: t(
        'Confirm the revised words and timing. Voice approval stays separate.',
        '请确认新版译文和时间。配音需要另行审核。',
      ),
    };
  if (e.action === 'AUTO_REMAP')
    return {
      tone: 'green',
      symbol: 'check',
      title: t('Approved take', '沿用原录音'),
      hint: t('The same dialogue maps to the new timeline.', '台词没有变化，已对齐新版时间线。'),
    };
  if (e.action === 'TIMING_CONFLICT')
    return {
      tone: 'amber',
      symbol: 'time',
      title: t('Shorter window', '镜头缩短'),
      hint: session.demo
        ? t(
            'The shot lost 0.6 s. Compare shorter takes recorded at natural speed.',
            '镜头缩短 0.6 秒。试听自然语速重录的短译。',
          )
        : t(
            'Check the available time before recording a shorter take.',
            '请核对可用时间，必要时重录短译。',
          ),
    };
  if (e.action === 'AMBIGUOUS_CONFLICT')
    return {
      tone: 'amber',
      symbol: 'swap',
      title: t('Repeated line', '重复台词'),
      hint: session.demo
        ? t(
            'Two identical lines have no stable ID. Take 03 carries the editor’s locked revision.',
            '两句“谢谢”都没有稳定 ID。原第 03 句保留了编辑锁定的修订。',
          )
        : t('Choose the original line by its time and wording.', '请根据时间和译文选择对应的原句。'),
    };
  if (e.action === 'ADD_REQUIRED')
    return {
      tone: 'red',
      symbol: 'plus',
      title: t('New recording', '需要新录音'),
      hint: t('Supply a reviewed translation and recording.', '需要新译文和已审录音。'),
    };
  return {
    tone: 'red',
    symbol: 'risk',
    title: session.demo ? t('Discount changed', '折扣变化') : t('Approval revoked', '审批已撤销'),
    hint: session.demo
      ? t(
          '10% off became 20% off. The old translation and voice approval were revoked.',
          '九折改为八折。原译文和配音的审批已撤销。',
        )
      : t(
          'The old take is blocked. Check the wording and recording independently.',
          '原录音已停用，请分别核对译文和配音。',
        ),
  };
}
function notice(message = '') {
  $('#notice').hidden = !message;
  $('#notice').textContent = message;
}
function network() {
  $('#offline').textContent = !navigator.onLine
    ? t('Offline', '离线中')
    : offline
      ? t('Offline ready', '可离线使用')
      : t('Local audio', '本机音频');
}
function language() {
  document.documentElement.lang = chinese ? 'zh-CN' : 'en';
  document.title = t(
    'RevCut — Three-way merge for multilingual video revisions',
    'RevCut — 多语视频改版三方合并与审阅台',
  );
  all('[data-en]').forEach((node) => (node.textContent = chinese ? node.dataset.zh! : node.dataset.en!));
  $('#locale').textContent = chinese ? 'EN' : '中文';
  $('#locale').lang = chinese ? 'en' : 'zh-CN';
  $<HTMLAnchorElement>('.dub-link').href = './dub-review-demo.html?lang=' + t('en', 'zh');
  $('#faq').classList.add('localized');
  $('#listen').ariaLabel = t('Listening language', '试听语言');
  $('#rewind').ariaLabel = t('Return to start', '回到开头');
  $('#review').ariaLabel = t('Review queue', '待复核');
  $('#desk').ariaLabel = t('Timeline', '时间线');
  $('#dismiss').ariaLabel = t('Close', '关闭');
  all('.close').forEach((el) => (el.ariaLabel = t('Close', '关闭')));
  network();
  if (ready) render();
}
function player() {
  const play = button('#play');
  play.innerHTML = icon(playing ? 'pause' : 'play');
  play.ariaLabel = playing
    ? t('Pause', '暂停')
    : old
      ? t('Play old cut', '播放旧版')
      : t('Play revised cut', '播放新版');
  all('[data-version]').forEach((el) => {
    const active = (el.dataset.version === 'old') === old;
    el.classList.toggle('on', active);
    el.setAttribute('aria-pressed', String(active));
  });
  all('[data-sample]').forEach((el) => {
    const active = el.dataset.sample === playingId;
    el.classList.toggle('playing', active);
    el.querySelector('.sampleIcon')!.innerHTML = icon(active ? 'pause' : 'play');
  });
}
function tick(us: number) {
  position = us;
  $('#clock').textContent = timestamp(us);
  const line = $('#playhead');
  if (line) line.style.left = percent(us);
  monitor(us);
}
// The example contains a silent pair of cuts. Compare the same program slot in each,
// including the two deliberately swapped shots. Sound always follows the selected cut.
function monitor(us: number) {
  if (!session || $('#monitor').hidden) return;
  const { baseMaster, revisedMaster } = session.project;
  const active = old ? baseMaster : revisedMaster;
  const slot = active.cues.findLastIndex((c) => c.startUs <= us);
  for (const screen of all('[data-preview]')) {
    const previous = screen.dataset.preview === 'old';
    const master = previous ? baseMaster : revisedMaster;
    const activeCue = active.cues[slot];
    const entry = activeCue && session.entryFor(activeCue, lang, old);
    const other = entry && (previous ? session.before(entry)?.cue : entry.evidence.target);
    const at =
      previous === old
        ? us
        : !activeCue
          ? 0
          : (session.demo ? master.cues[slot]?.startUs : other?.startUs) !== undefined
            ? (session.demo ? master.cues[slot]!.startUs : other!.startUs) + us - activeCue.startUs
            : us;
    const video = screen.querySelector('video')!;
    const time = Math.min(at, master.durationUs) / 1e6;
    screen.classList.toggle('active', previous === old);
    if (Math.abs(video.currentTime - time) > (playing ? 0.085 : 0.015)) video.currentTime = time;
    if (playing && video.paused && at < master.durationUs && (slot >= 0 || previous))
      void video.play().catch(() => {});
    if (!playing && !video.paused) video.pause();
    const take = session.track(lang, previous).find((c) => c.startUs <= at && c.endUs > at);
    const caption = screen.querySelector('.caption')!;
    const words = take?.asset.translation ?? '';
    if (caption.textContent !== words) caption.textContent = words;
  }
}
function stop() {
  session?.sound.stop();
  playing = false;
  playingId = '';
  player();
  monitor(position);
}
function select(k: string, language = lang) {
  stop();
  key = k;
  lang = language;
  old = false;
  position = current().window!.startUs;
  render();
}
async function play(take?: Asset, sample = '', start = 0) {
  if (playing && sample === playingId) {
    stop();
    return;
  }
  stop();
  const end = old ? session.project.baseMaster.durationUs : session.project.revisedMaster.durationUs;
  const from = take ? start : position >= end ? 0 : position;
  const to = take?.wav ? start + take.wav.durationUs : end;
  const clips = take ? [{ startUs: start, endUs: to, asset: take }] : session.track(lang, old);
  playing = true;
  playingId = sample;
  player();
  try {
    await session.sound.play(clips, from, to, tick, () => {
      stop();
      tick(take ? start : 0);
    });
  } catch {
    stop();
    notice(t('Playback failed. Enable audio and try again.', '试听失败，请允许浏览器播放音频后重试。'));
  }
}

const courseLabels = () => [
  t('Welcome', '开场'),
  t('Course', '选课'),
  t('Thanks', '谢谢'),
  t('Details', '核对'),
  t('Code', '优惠码'),
  t('Thanks', '谢谢'),
  '',
  t('Order', '下单'),
  t('Finish', '结束'),
];
function timeline() {
  const { baseMaster, revisedMaster } = session.project;
  const interval =
    duration() > 60e6 ? Math.ceil(duration() / 10 / 1e6) * 1e6 : duration() > 25e6 ? 5e6 : 2e6;
  let ticks = '';
  for (let at = 0; at < duration(); at += interval) {
    if (at / duration() > 0.97) break;
    ticks += `<span style="left:${percent(at)}">${String(at / 1e6).padStart(2, '0')}s</span>`;
  }
  function masterRow(previous: boolean) {
    const master = previous ? baseMaster : revisedMaster;
    const intro =
      previous && session.demo
        ? `<div class="clip introcut" style="left:0;width:${percent(2e6)}">${t('Intro', '片头')} 2s</div>`
        : '';
    const clips = master.cues
      .map((cue, i) => {
        const e = session.entryFor(cue, lang, previous);
        const tone =
          e && needsReview(e)
            ? describe(e).tone +
              (e.action === 'AMBIGUOUS_CONFLICT' && !complete(e.key) ? ' uncertain' : '')
            : '';
        const title = session.demo
          ? i === 6
            ? previous
              ? '−10%'
              : '−20%'
            : courseLabels()[i]
          : cue.text;
        return `<button class="clip ${tone} ${e?.key === key ? 'selected' : ''} ${i === 6 && session.demo ? 'discount' : ''}" data-master="${previous ? 'old' : 'new'}" data-index="${i}" ${e ? 'data-cue="' + e.key + '"' : 'disabled'}
          style="left:${percent(cue.startUs)};width:${percent(cue.endUs - cue.startUs)}" title="${escape(cue.text)}" aria-label="${previous ? 'v1' : 'v2'} ${i + 1} ${escape(cue.text)}">
          <span class="clipNumber">${number(String(i + 1))}</span><span class="clipName">${i === 6 && session.demo ? '<span class="minus">−</span>' + (previous ? '10%' : '20%') : escape(title ?? '')}</span></button>`;
      })
      .join('');
    return `<div class="track videoRow"><div class="trackLabel">${icon('film')}<strong>${previous ? 'v1' : 'v2'}</strong><small>${sec(master.durationUs)}</small></div><div class="lane">${intro}${clips}</div></div>`;
  }
  const waves = session.languages
    .map((l) => {
      const segments = (old ? baseMaster : revisedMaster).cues
        .map((c) => {
          const e = session.entryFor(c, l, old);
          if (!e) return '';
          const initial = old ? session.original(l, c) : null;
          const asset = old ? initial?.asset : session.candidate(e);
          const window = initial ?? session.decision(e)?.window ?? e.window!;
          const tone = session.accepted.has(id(e))
            ? 'green'
            : describe(e).tone + (e.action === 'AMBIGUOUS_CONFLICT' ? ' uncertain' : '');
          const wave = asset?.wav
            ? `<svg preserveAspectRatio="none" width="${Math.min(100, (100 * asset.wav.durationUs) / (window.endUs - window.startUs))}%" height="100%" viewBox="0 0 180 40" aria-hidden="true"><path stroke="currentColor" stroke-width="1.4" fill="none" d="${session.sound.peaks(asset)}"/></svg>`
            : session.subtitlesOnly
              ? '<span class="clipName">' +
                escape(asset?.translation ?? e.evidence.target?.text ?? '') +
                '</span>'
              : '—';
          return `<button class="wave ${tone} ${key === e.key ? 'selected' : ''}" data-cue="${e.key}" data-lang="${l}" data-origin="${c.key}" style="left:${percent(window.startUs)};width:${percent(window.endUs - window.startUs)}" aria-label="${label(l)} · ${cueNumber(e.key)} · ${describe(e).title}" title="${escape(asset?.translation ?? describe(e).title)}">${wave}</button>`;
        })
        .join('');
      return `<div class="track voiceRow"><button class="trackLabel ${lang === l ? 'active' : ''}" data-listen="${l}" aria-pressed="${lang === l}">${icon(lang === l ? 'speaker' : 'mic')}<strong>${label(l)}</strong></button><div class="lane">${segments}</div></div>`;
    })
    .join('');
  $('#timeline').innerHTML =
    `<div class="track ruler"><div class="trackLabel">${t('Master', '母片')}</div><div class="lane" id="ticks">${ticks}</div></div>
    ${masterRow(true)}${masterRow(false)}${waves}<div class="cursorLane"><div id="playhead"></div></div>`;
  $('#ticks').onclick = (ev) => {
    const rect = $('#ticks').getBoundingClientRect();
    stop();
    tick(Math.round(Math.max(0, Math.min(1, (ev.clientX - rect.left) / rect.width)) * duration()));
  };
  all('[data-cue]').forEach(
    (el) =>
      (el.onclick = () => {
        const previous = el.dataset.master ? el.dataset.master === 'old' : old;
        stop();
        key = el.dataset.cue!;
        lang = el.dataset.lang ?? lang;
        old = previous;
        const source = el.dataset.origin
          ? baseMaster.cues.find((c) => c.key === el.dataset.origin)
          : baseMaster.cues[Number(el.dataset.index)];
        const segment = previous && source ? session.original(lang, source) : session.segment(current());
        position = segment?.startUs ?? current().window!.startUs;
        render();
        if (segment?.asset.wav)
          void play(segment.asset, lang + '-' + (previous ? 'old' : 'new'), segment.startUs);
      }),
  );
  all('[data-listen]').forEach(
    (el) =>
      (el.onclick = () => {
        stop();
        lang = el.dataset.listen!;
        render();
      }),
  );
  $('#legend').innerHTML =
    `<span class="green">${t('Reusable', '可复用')}</span><span class="red">${t('Revoked', '已撤审')}</span><span class="amber">${t('Timing or identity', '时长或归属')}</span>
    <span class="summaryHint">${session.demo ? t('Intro −2.0s · Shot 04 −0.6s', '片头 −2.0 秒 · 镜头 04 −0.6 秒') : t('Local project', '本地工程')}</span>`;
  tick(position);
}

function timingLabel(entries: Entry[]) {
  const overlap = Math.max(...entries.map((e) => e.evidence.overlapUs));
  if (overlap) return t('Overlap ', '重叠 ') + overlap / 1000 + ' ms';
  const overrun = Math.max(...entries.map((e) => e.evidence.overrunMs));
  return overrun ? '+' + overrun + ' ms' : t('Check timing', '需复核时间');
}
function queue() {
  const done = session.groups.filter(complete).length;
  $('#count').textContent = done + ' / ' + session.groups.length;
  $('#issues').innerHTML =
    session.groups
      .map((k) => {
        const e = blocked(k)[0]!;
        const d = describe(e),
          closed = complete(k);
        const extra =
          session.demo && e.action === 'REVOKE_APPROVAL'
            ? '10% → 20%'
            : e.action === 'TIMING_CONFLICT'
              ? timingLabel(blocked(k))
              : e.action === 'AMBIGUOUS_CONFLICT'
                ? session.demo
                  ? t('“Thank you”', '“谢谢”')
                  : escape(e.evidence.target!.text)
                : timestamp(e.window!.startUs);
        return `<button class="issue ${closed ? 'green' : d.tone} ${key === k ? 'chosen' : ''}" data-select="${k}" aria-pressed="${key === k}">
    ${icon(closed ? 'check' : d.symbol)}<span><strong>${d.title}</strong><small>${extra}</small></span><code>${cueNumber(k)}</code></button>`;
      })
      .join('') || `<p>${t('All lines remapped.', '所有台词均已重映射。')}</p>`;
  all('[data-select]').forEach((el) => (el.onclick = () => select(el.dataset.select!)));
}

function listening(e: Entry, previous: boolean) {
  const before = session.before(e);
  const asset = previous ? before?.asset : session.candidate(e);
  if (!asset)
    return `<span class="missing">${session.subtitlesOnly ? t('Pending', '待处理') : t('No take', '暂无录音')}</span>`;
  if (!asset.wav) return `<span class="words subtitleText">${escape(asset.translation)}</span>`;
  const sample = e.lang + '-' + (previous ? 'old' : 'new');
  const name = (previous ? t('Play old', '试听旧版') : t('Play new', '试听新版')) + ' ' + label(e.lang);
  return `<button data-sample="${sample}" class="audition ${previous ? 'before' : 'after'}" aria-label="${name}">
    <span class="sampleIcon">${icon('play')}</span><span class="words">${escape(asset.translation)}</span>
    ${asset.lockedByHuman && e.action === 'AMBIGUOUS_CONFLICT' ? icon('lock') : ''}
    <small>${sec(asset.wav.durationUs)}</small></button>`;
}

function inspector() {
  const focus = blocked(key)[0] ?? current();
  const d = describe(focus);
  const done = complete(key);
  const isGroup = blocked(key).length > 0;
  const readonly = Boolean(session.confirmed);
  const canApprove = (e: Entry) => Boolean(session.decision(e)) && !session.drafts.has(id(e));
  const groupReady = blocked(key).every(canApprove);
  const ambiguous = focus.action === 'AMBIGUOUS_CONFLICT' && session.demo;
  const swap = ambiguous && session.decision(focus)?.baseKey !== key;
  $('#inspector').innerHTML =
    `<div class="detailHead"><span class="badge ${done ? 'green' : d.tone}">${icon(done ? 'check' : d.symbol)}${t('Cue', '台词')} ${cueNumber(key)}</span>
    <h2>${d.title}</h2><code>${timestamp(focus.window!.startUs)}</code></div>
    <p class="reason">${d.hint}</p>
    ${!session.demo ? '<p class="sourceText">' + escape(focus.evidence.target!.text) + '</p>' : ''}
    ${ambiguous ? `<div class="pairing"><span>${t('Pair 03 and 06', '第 03 和 06 句')}</span><div class="toggle"><button data-swap="no" class="${!swap ? 'on' : ''}" ${readonly ? 'disabled' : ''}>${t('Keep order', '保留顺序')}</button><button data-swap="yes" class="${swap ? 'on' : ''}" ${readonly ? 'disabled' : ''}>${t('Swap takes', '互换录音')}</button></div></div>` : ''}
    <div class="comparison labels"><span>${t('Track', '音轨')}</span><span>v1 · ${t('Original', '旧版')}</span><span>v2 · ${t('Proposed', '候选')}</span><span>${t('OK', '确认')}</span></div>
    ${session.languages
      .map((l) => {
        const e = session.find(key, l);
        const checked = !needsReview(e) || session.accepted.has(id(e));
        return `<div class="comparison"><span class="localeName">${label(l)}${e.action === 'TIMING_CONFLICT' ? `<small>${timingLabel([e])}</small>` : ''}</span>
        ${listening(e, true)}${listening(e, false)}
        <input type="checkbox" data-approve="${l}" aria-label="${t('Approve', '确认')} ${label(l)}" ${checked ? 'checked' : ''} ${readonly || !needsReview(e) || !canApprove(e) ? 'disabled' : ''}></div>`;
      })
      .join('')}
    <div id="editor"></div>
    <div class="decision"><span>${done ? icon('check') + t('Reviewed', '已复核') : !groupReady ? t('Lock a choice for each language.', '请逐个语种锁定本句。') : session.subtitlesOnly ? t('Check wording and timing.', '请核对译文和时间。') : t('Review text, voice and timing.', '请核对译文、配音和时长。')}</span>
    ${isGroup && !readonly && groupReady ? `<button class="primary" id="approveGroup">${done ? t('Next', '下一步') : session.subtitlesOnly ? t('Confirm subtitles', '确认字幕') : t('Confirm these takes', '确认本组录音')}${icon('arrow')}</button>` : ''}</div>`;
  renderDecision($('#editor'), {
    session,
    entries: blocked(key),
    lang,
    t,
    escape,
    label,
    timestamp,
    play,
    render,
    choose: (selected) => select(key, selected),
    staged: () => {
      const entry = blocked(key).find((e) => e.lang === lang) ?? blocked(key)[0]!;
      const checkbox = $<HTMLInputElement>('[data-approve="' + entry.lang + '"]');
      checkbox.checked = false;
      checkbox.disabled = true;
      button('#approveGroup')?.remove();
      $('.decision > span').textContent = t('Lock the edit before confirming.', '请先锁定修改，再确认。');
      queue();
      stats();
    },
  });
  all('[data-sample]').forEach(
    (el) =>
      (el.onclick = () => {
        const sample = el.dataset.sample!;
        const previous = sample.endsWith('-old');
        const l = sample.slice(0, -4);
        const e = session.find(key, l);
        const before = session.before(e);
        const asset = previous ? before?.asset : session.candidate(e);
        if (!asset) return;
        const start = previous
          ? before!.cue.startUs + (before!.cue.fadeInUs ?? 0)
          : session.segment(e)!.startUs;
        old = previous;
        lang = l;
        render();
        void play(asset, sample, start);
      }),
  );
  all('[data-swap]').forEach(
    (el) =>
      (el.onclick = () => {
        if ((el.dataset.swap === 'yes') === swap) return;
        stop();
        session.reassign(el.dataset.swap === 'yes');
        render();
      }),
  );
  all('[data-approve]').forEach(
    (el) =>
      (el.onchange = () => {
        const e = session.find(key, el.dataset.approve!);
        if ((el as HTMLInputElement).checked) session.accepted.add(id(e));
        else session.accepted.delete(id(e));
        render();
        $('[data-approve="' + e.lang + '"]').focus({ preventScroll: true });
      }),
  );
  const approve = button('#approveGroup');
  if (approve)
    approve.onclick = () => {
      stop();
      blocked(key).forEach((e) => session.accepted.add(id(e)));
      const next = session.groups.find((k) => !complete(k));
      if (next) select(next);
      else {
        render();
        openDownloads();
      }
    };
}

function stats() {
  const summary = session.plan.summary;
  $('#stats').innerHTML =
    `<span class="green">${icon('check')} ${summary.reusable}/${summary.total} ${t('reused', '可复用')}</span><span class="${session.remaining ? 'amber' : 'green'}">${session.remaining} ${t('to review', '待复核')}</span>`;
}
function render() {
  const summary = session.plan.summary;
  $('#monitorToggle').hidden = !session.project.baseMaster.media || !session.project.revisedMaster.media;
  $('#projectName').textContent =
    (session.demo ? t('Checkout course', '结算课程') : t('Local project', '本地工程')) +
    ' · ' +
    session.languages.length +
    t(session.languages.length === 1 ? ' language' : ' languages', ' 种语言') +
    ' · ' +
    summary.total +
    (session.subtitlesOnly ? t(' subtitles', ' 条字幕') : t(' takes', ' 条录音'));
  stats();
  $('#listen').innerHTML = session.languages
    .map((l) => `<option value="${l}" ${lang === l ? 'selected' : ''}>${label(l)}</option>`)
    .join('');
  button('#export').disabled = false;
  button('#play').disabled = session.subtitlesOnly && !session.project.revisedMaster.media;
  timeline();
  queue();
  if (current()) inspector();
  else $('#inspector').textContent = t('All old takes archived.', '旧版录音已归档。');
  player();
}
function download(name: string, content: string) {
  const a = document.createElement('a');
  const url = URL.createObjectURL(
    new Blob([content], {
      type: name.endsWith('.json') ? 'application/json' : 'text/plain;charset=utf-8',
    }),
  );
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}
function openDownloads() {
  stop();
  const can = !session.remaining && session.canConfirm;
  const signed = session.confirmed;
  $('#dialogContent').innerHTML = `<h2>${t('Export review', '导出审阅结果')}</h2>
    <p>${
      signed
        ? t(
            'Your review is locked. Save the plan beside project.json.',
            '决议已锁定。请把计划和 project.json 放在同一目录。',
          )
        : can
          ? session.subtitlesOnly
            ? t(
                'Confirm text and timing only. No audio will be approved.',
                '只确认译文和时间，不会批准录音。',
              )
            : t(
                'Confirm the selected translations, recordings and timing. This locks the review for the local build.',
                '请确认所选译文、录音及时间。确认后将锁定这份决议，用于本地合成。',
              )
          : t(
              'Review the remaining takes to unlock subtitles and a confirmed plan.',
              '完成剩余复核后即可导出字幕和确认计划。',
            )
    }</p>
    ${!signed && can ? `<form id="sign"><label>${t('Reviewer name', '复核人姓名')}<input id="reviewer" required maxlength="100" autocomplete="off"></label><button type="submit" class="primary">${icon('lock')}${t('Lock and confirm', '锁定并确认')}</button></form>` : ''}
    <div class="links"><button id="savePlan">${icon('download')}${signed ? 'confirmed.json' : 'plan.json'}</button>
    ${!signed && !session.demo && session.decisions.length && !session.drafts.size ? '<button id="saveDecisions">decisions.json</button>' : ''}
    ${signed ? session.languages.map((l) => `<button data-save="${l}">${icon('download')}${l}.srt</button>`).join('') : ''}</div>
    <p id="exportError" role="status"></p>`;
  button('#savePlan').onclick = () =>
    download(
      signed ? 'confirmed.json' : 'plan.json',
      JSON.stringify(signed ?? session.plan, null, 2) + '\n',
    );
  if ($('#saveDecisions'))
    button('#saveDecisions').onclick = () =>
      download('decisions.json', JSON.stringify(session.decisions, null, 2) + '\n');
  if ($('#sign'))
    $('#sign').onsubmit = async (ev) => {
      ev.preventDefault();
      const name = $<HTMLInputElement>('#reviewer').value.trim();
      if (!name) {
        $('#exportError').textContent = t('Enter a reviewer name.', '请填写复核人。');
        return;
      }
      try {
        await session.sign(name);
        render();
        openDownloads();
      } catch {
        $('#exportError').textContent = t(
          'Recheck the recording choices before confirming.',
          '请先核对录音选择。',
        );
      }
    };
  all('[data-save]').forEach(
    (el) =>
      (el.onclick = async () => {
        const l = el.dataset.save!;
        download(l + '.srt', serializeSrt(subtitles(await validatePlan(session.project, signed!), l)));
      }),
  );
  if (!dialog.open) dialog.showModal();
}

async function open(files?: FileList, subtitleFile = false) {
  const request = ++loading;
  const items = new Map(
    Array.from(files ?? []).map((f) => [
      subtitleFile ? 'project.json' : f.webkitRelativePath.slice(f.webkitRelativePath.indexOf('/') + 1),
      f,
    ]),
  );
  const read = async (path: string) => {
    if (files) {
      const file = items.get(path);
      if (!file) throw new Error('missing');
      return file.arrayBuffer();
    }
    const response = await fetch('./course/' + path);
    if (!response.ok) throw new Error('offline');
    return response.arrayBuffer();
  };
  try {
    const next = await Session.load(
      read,
      !files,
      (p) => (files ? items.has(p) : p === 'decisions.json'),
      [...items.keys()],
    );
    if (subtitleFile && !next.subtitlesOnly) {
      next.sound.dispose();
      throw new Error('Choose the project folder for audio.');
    }
    if (request !== loading) {
      next.sound.dispose();
      return;
    }
    stop();
    session?.sound.dispose();
    for (const node of all('.screen video')) {
      const video = node as HTMLVideoElement;
      video.pause();
      if (video.src) URL.revokeObjectURL(video.src);
      video.removeAttribute('src');
      video.load();
    }
    $('#monitor').hidden = true;
    button('#monitorToggle').setAttribute('aria-expanded', 'false');
    session = next;
    ready = true;
    key = session.groups[0] ?? session.project.revisedMaster.cues[0]?.key ?? '';
    lang = session.languages.includes('en') ? 'en' : session.languages[0]!;
    old = false;
    position = 0;
    notice();
    render();
  } catch {
    notice(
      subtitleFile
        ? t(
            'Choose a subtitle-only project JSON. For bound video or audio, open the project folder.',
            '请选择纯字幕工程 JSON。有关联视频或录音时，请打开工程文件夹。',
          )
        : t(
            'Could not open the project. Check project.json, the master files, recordings and review decisions.',
            '无法打开工程。请检查 project.json、母片、录音文件和复核决议。',
          ),
    );
  }
}
all('[data-icon]').forEach((node) => (node.innerHTML = icon(node.dataset.icon!)));
$('#locale').onclick = () => {
  chinese = !chinese;
  language();
};
$('#monitorToggle').onclick = async () => {
  const toggle = button('#monitorToggle');
  if (!$('#monitor').hidden) {
    all('.screen video').forEach((v) => (v as HTMLVideoElement).pause());
    $('#monitor').hidden = true;
    toggle.setAttribute('aria-expanded', 'false');
    return;
  }
  toggle.disabled = true;
  try {
    await Promise.all(
      all('[data-preview]').map(async (screen) => {
        const video = screen.querySelector('video')!;
        if (video.src) return;
        const media = (
          screen.dataset.preview === 'old' ? session.project.baseMaster : session.project.revisedMaster
        ).media!;
        const owner = session;
        const bytes = await owner.read(media.path);
        if (session !== owner) throw new Error('Project changed');
        const url = URL.createObjectURL(new Blob([bytes], { type: 'video/mp4' }));
        await new Promise<void>((resolve, reject) => {
          video.onloadedmetadata = () => resolve();
          video.onerror = () => reject(new Error('video'));
          video.preload = 'auto';
          video.src = url;
        });
      }),
    );
    $('#monitor').hidden = false;
    toggle.setAttribute('aria-expanded', 'true');
    monitor(position);
  } catch {
    notice(t('Video preview unavailable. Audio is still available.', '画面暂时无法预览，仍可试听录音。'));
  } finally {
    toggle.disabled = false;
  }
};
all('[data-preview]').forEach(
  (screen) =>
    (screen.onclick = () => {
      const previous = screen.dataset.preview === 'old';
      const sample = lang + '-' + (previous ? 'old' : 'new');
      if (playing && playingId === sample) {
        stop();
        return;
      }
      const e = current();
      if (!e) return;
      const source = session.before(e)?.cue;
      const take = previous ? (source ? session.original(lang, source) : undefined) : session.segment(e);
      if (take) {
        old = previous;
        render();
        void play(take.asset, sample, take.startUs);
      }
    }),
);
const picker = $<HTMLDialogElement>('#chooseProject');
$('#open').onclick = () => {
  stop();
  picker.showModal();
};
for (const [trigger, selector] of [
  ['#chooseFolder', '#files'],
  ['#chooseText', '#subtitleFile'],
] as const) {
  const input = $<HTMLInputElement>(selector);
  $(trigger).onclick = () => {
    picker.close();
    input.click();
  };
  input.onchange = () => {
    if (input.files?.length) void open(input.files, selector === '#subtitleFile');
    input.value = '';
  };
}
$('#export').onclick = openDownloads;
$('#play').onclick = () => {
  if (playing) stop();
  else void play();
};
$('#rewind').onclick = () => {
  stop();
  tick(0);
};
$('#listen').onchange = () => {
  stop();
  lang = $<HTMLSelectElement>('#listen').value;
  render();
};
all('[data-version]').forEach(
  (el) =>
    (el.onclick = () => {
      if (!ready) return;
      stop();
      old = el.dataset.version === 'old';
      position = 0;
      render();
    }),
);
$('#dismiss').onclick = () => ($('#webview').hidden = true);
$('#webview').hidden = !(
  params.get('webview') === '1' || /MicroMessenger|XiaoHongShu|XHS/i.test(navigator.userAgent)
);
addEventListener('offline', network);
addEventListener('online', network);
addEventListener('keydown', (ev) => {
  if (ready && !dialog.open && !picker.open && ev.code === 'Space' && ev.target === document.body) {
    ev.preventDefault();
    button('#play').click();
  }
});
language();
void open();
if ('serviceWorker' in navigator) {
  navigator.serviceWorker
    .register('./sw.js')
    .then(() => navigator.serviceWorker.ready)
    .then(() => {
      offline = true;
      network();
    })
    .catch(() => network());
}
