import { Session, id, type ResolutionDraft } from './session.js';
import type { Entry, Asset } from '../src/spec/types.js';

interface Controls {
  session: Session;
  entries: Entry[];
  lang: string;
  choose: (lang: string) => void;
  render: () => void;
  staged: () => void;
  play: (take: Asset, sample: string, start: number) => Promise<void>;
  t: (en: string, zh: string) => string;
  escape: (s: string) => string;
  label: (s: string) => string;
  timestamp: (us: number) => string;
}

export function renderDecision(container: HTMLElement, controls: Controls) {
  const { session, entries, lang, choose, render, staged, play, t, escape, label, timestamp } = controls;
  const e = entries.find((entry) => entry.lang === lang) ?? entries[0];
  if (!e || session.confirmed || session.demo) return;
  const state = session.proposal(e);
  const textOnly = session.subtitlesOnly;
  const choices = e.evidence.candidates;
  const option = (value: string, title: string, current: string) =>
    `<option value="${escape(value)}" ${value === current ? 'selected' : ''}>${escape(title)}</option>`;
  const original = choices
    .map(({ cue, asset }) =>
      option(
        cue.key,
        cue.key +
          ' · ' +
          timestamp(cue.startUs) +
          ' · ' +
          (asset?.translation ?? cue.text) +
          (asset?.lockedByHuman ? t(' · Locked', ' · 已锁定') : ''),
        state.baseKey,
      ),
    )
    .join('');
  const recordings = session.recordingPaths.map((path) => option(path, path, state.path)).join('');
  const locked = session.accepted.has(id(e));
  container.innerHTML = `<form id="resolution" aria-label="${t('Resolve this line', '处理本句')}">
    <div class="resolveHead">
      <strong>${textOnly ? t('Review subtitle', '审阅字幕') : t('Review take', '审阅录音')}</strong>
      ${choices.length > 1 && session.decision(e) ? `<button id="clearChoice" type="button">${t('Clear pairing', '取消配对')}</button>` : ''}
      <select id="resolveLanguage" aria-label="${t('Review language', '复核语言')}">
        ${entries.map((entry) => option(entry.lang, label(entry.lang), e.lang)).join('')}
      </select>
    </div>
    ${
      choices.length > 1
        ? `<label>${t('Original line', '对应的旧版台词')}
      <select name="baseKey" required><option value="">${t('Choose a line…', '请选择原句')}</option>${original}</select></label>`
        : `<input type="hidden" name="baseKey" value="${escape(state.baseKey)}">`
    }
    <label>${t('Translation', '译文')}<textarea rows="2" required name="translation" maxlength="16384">${escape(state.translation)}</textarea></label>
    ${
      textOnly
        ? ''
        : `<label>${t('Recording in project', '工程内录音')}<span class="recording">
      <select name="path" required><option value="">${t('Choose a WAV…', '请选择录音')}</option>${recordings}</select>
      <button id="hearChoice" type="button">${t('Listen', '试听')}</button></span></label>`
    }
    <div class="resolveTimes">
      <label>${t('Start (s)', '开始秒数')}<input required type="number" name="start" min="0" step="0.000001" value="${state.startUs / 1e6}"></label>
      <label>${t('End (s)', '结束秒数')}<input required type="number" name="end" min="0" step="0.000001" value="${state.endUs / 1e6}"></label>
      <button id="lockChoice" class="primary" type="submit">${locked ? t('Locked', '已锁定') : t('Lock this choice', '锁定本句')}</button>
    </div>
    <p class="choiceError" role="status"></p>
  </form>`;
  const form = container.querySelector('form')!;
  const clearChoice = form.querySelector<HTMLButtonElement>('#clearChoice');
  if (clearChoice)
    clearChoice.onclick = () => {
      session.clearChoice(e);
      render();
    };
  const originalSelect = form.elements.namedItem('baseKey') as HTMLSelectElement;
  const words = form.elements.namedItem('translation') as HTMLTextAreaElement;
  const path = form.elements.namedItem('path') as HTMLSelectElement | null;
  const input = (name: string) => form.elements.namedItem(name) as HTMLInputElement;
  const time = (name: string) => Math.round(input(name).valueAsNumber * 1e6);
  const submit = form.querySelector<HTMLButtonElement>('#lockChoice')!;
  const error = form.querySelector<HTMLElement>('.choiceError')!;
  const fields = (): ResolutionDraft => ({
    baseKey: originalSelect.value,
    translation: words.value,
    path: path?.value ?? '',
    startUs: time('start'),
    endUs: time('end'),
  });
  const showError = (reason: unknown) => {
    const message = reason instanceof Error ? reason.message : '';
    error.textContent = /already assigned/.test(message)
      ? t('This original is already in use. Choose another line.', '原句已被使用，请选择另一句。')
      : /Human lock/.test(message)
        ? t(
            'The original is locked. Keep its approved wording and take.',
            '原句已锁定，请保留已审译文和录音。',
          )
        : /window|Overlapping/.test(message)
          ? t(
              'Check the time range. The take must fit without overlapping another line.',
              '请调整起止时间，录音要能放下，也不能和相邻台词重叠。',
            )
          : /translation|recording reused/.test(message)
            ? textOnly
              ? t('Update the translation for the revised line.', '原文已变化，请更新译文。')
              : t('Use the revised wording and a new recording.', '请核对新版译文并选择新录音。')
            : /original cue/.test(message)
              ? t('Choose an original line.', '请选择对应的旧版台词。')
              : /subtitle|Invalid project/.test(message)
                ? t(
                    'Remove empty lines and subtitle timestamps from the translation.',
                    '请去掉译文中的空行和字幕时间码。',
                  )
                : t(
                    'Choose a valid, audible 16-bit PCM WAV in the project folder.',
                    '请在工程目录中选择有声音的 16 位 PCM WAV 录音。',
                  );
  };
  function edit() {
    error.textContent = '';
    session.stage(e!, fields());
    submit.textContent = t('Lock this choice', '锁定本句');
    staged();
  }
  originalSelect.onchange = () => {
    const candidate = choices.find((c) => c.cue.key === originalSelect.value);
    words.value = candidate?.asset?.translation ?? '';
    if (path) path.value = candidate?.asset?.wav?.path ?? '';
    edit();
    render();
    document.querySelector<HTMLTextAreaElement>('#resolution textarea')?.focus({ preventScroll: true });
  };
  form.querySelector<HTMLSelectElement>('#resolveLanguage')!.onchange = (event) =>
    choose((event.target as HTMLSelectElement).value);
  words.oninput = edit;
  input('start').oninput = edit;
  input('end').oninput = edit;
  if (path) {
    path.onchange = edit;
    form.querySelector<HTMLButtonElement>('#hearChoice')!.onclick = async () => {
      try {
        if (!path.value) throw new Error('missing');
        const wav = await session.sound.inspect(path.value);
        if (!form.isConnected) return;
        await play(
          {
            baseKey: e.key,
            translation: words.value,
            speaker: e.evidence.target!.speaker,
            revision: 1,
            wav,
            textApproved: false,
            timingApproved: false,
            voiceApproved: false,
            lockedByHuman: false,
          },
          'choice',
          fields().startUs,
        );
      } catch (reason) {
        showError(reason);
      }
    };
  }
  form.onsubmit = async (event) => {
    event.preventDefault();
    submit.disabled = true;
    try {
      await session.lock(e, fields());
      if (!form.isConnected) return;
      const next = entries.find((entry) => !session.accepted.has(id(entry)));
      if (next) choose(next.lang);
      else render();
    } catch (reason) {
      staged();
      showError(reason);
    } finally {
      submit.disabled = false;
    }
  };
}
