// Authoring script for the Isochronous Dub Fit interactive demo assets.
// Uses local macOS system voices + RevCut's real dub-fit FFmpeg engine (atempo + -16 LUFS loudnorm).
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { executeDubFit, planIsochronousDub } from '../dist/index.js';
import { decode, readPcm, wavHeader } from '../dist/core/wav.js';
import { frame, RATE } from '../dist/core/time.js';

const destination = 'web/assets/dub';
const timelineDurationUs = 10_000_000;
const totalFrames = frame(timelineDurationUs);

const sourceSlots = [
  { key: '1', startUs: 200_000, endUs: 1_800_000, sourceText: '打开结算设置。' },
  { key: '2', startUs: 1_950_000, endUs: 3_700_000, sourceText: '这里勾选限时八折优惠。' },
  { key: '3', startUs: 3_850_000, endUs: 5_850_000, sourceText: '确认金额无误后点击保存。' },
  { key: '4', startUs: 6_000_000, endUs: 8_100_000, sourceText: '系统马上同步全渠道库存。' },
];

const scenarios = {
  en: {
    voice: 'Samantha',
    label: '中 → English',
    lines: [
      'Open checkout settings.',
      'Check the twenty percent discount here.',
      'Confirm the total, then click save now.',
      'The system immediately syncs your live inventory across every channel.',
    ],
  },
  ja: {
    voice: 'Kyoko',
    label: '中 → 日本語',
    lines: [
      '決済を開く。',
      '二割引をここで選ぶ。',
      '合計確認して保存を押す。',
      'システムはすぐに全チャネルの在庫を自動で同期します。',
    ],
  },
  es: {
    voice: 'Mónica',
    label: '中 → Español',
    lines: [
      'Abre ajustes de pago.',
      'Activa el veinte por ciento de descuento.',
      'Confirma el importe final y pulsa guardar.',
      'El sistema sincronizará de inmediato el inventario en cada canal.',
    ],
  },
};

function trimSilence(pcm) {
  const frames = Math.floor(pcm.length / 2);
  const threshold = 220;
  let first = 0;
  while (first < frames && Math.abs(pcm.readInt16LE(first * 2)) < threshold) first++;
  let last = frames - 1;
  while (last > first && Math.abs(pcm.readInt16LE(last * 2)) < threshold) last--;
  const head = Math.max(0, first - 1440); // 30 ms natural lead-in
  const tail = Math.min(frames, last + 2400); // 50 ms natural tail
  return pcm.subarray(head * 2, tail * 2);
}

function synthesizeCue(voice, text, outWav) {
  const raw = outWav + '.raw.wav';
  execFileSync(
    '/usr/bin/say',
    ['-v', voice, '-o', raw, '--file-format=WAVE', '--data-format=LEI16@48000', '-f', '-'],
    { input: text },
  );
  const pcm = trimSilence(decode(readFileSync(raw)));
  const frames = Math.floor(pcm.length / 2);
  writeFileSync(outWav, Buffer.concat([wavHeader(frames, 1), pcm]));
  rmSync(raw, { force: true });
  return readPcm(readFileSync(outWav));
}

// Mix overlapping raw takes additively with saturation so listeners actually hear track collisions!
function buildRawCollisionTimeline(clips) {
  const mix = new Int32Array(totalFrames);
  for (const { startUs, pcm } of clips) {
    const startFrame = frame(startUs);
    const len = Math.floor(pcm.length / 2);
    for (let i = 0; i < len && startFrame + i < totalFrames; i++) {
      mix[startFrame + i] += pcm.readInt16LE(i * 2);
    }
  }
  const out = Buffer.alloc(totalFrames * 2);
  for (let i = 0; i < totalFrames; i++) {
    out.writeInt16LE(Math.max(-32768, Math.min(32767, mix[i])), i * 2);
  }
  return out;
}

// Build fitted playback timeline: green & amber use FFmpeg-fitted WAVs; red keeps natural unsped voice!
function buildFittedTimeline(items, workDir, fitDir, rawClips) {
  const mix = new Int32Array(totalFrames);
  for (let idx = 0; idx < items.length; idx++) {
    const item = items[idx];
    const startFrame = frame(item.startUs);
    const pcm = item.rendered
      ? decode(readFileSync(join(fitDir, item.outputWav)))
      : rawClips[idx].pcm;
    const len = Math.floor(pcm.length / 2);
    for (let i = 0; i < len && startFrame + i < totalFrames; i++) {
      mix[startFrame + i] += pcm.readInt16LE(i * 2);
    }
  }
  const out = Buffer.alloc(totalFrames * 2);
  for (let i = 0; i < totalFrames; i++) {
    out.writeInt16LE(Math.max(-32768, Math.min(32767, mix[i])), i * 2);
  }
  return out;
}

function peaks(pcm) {
  const bins = 500; // 20 ms per bin over 10 s
  const step = Math.floor(totalFrames / bins);
  return Array.from({ length: bins }, (_, index) => {
    let peak = 0;
    const start = index * step;
    for (let f = start; f < start + step; f++) {
      peak = Math.max(peak, Math.abs(pcm.readInt16LE(f * 2)));
    }
    return Math.round((peak * 255) / 32768);
  });
}

function encodeOgg(name, pcm) {
  execFileSync(
    'ffmpeg',
    [
      '-v',
      'error',
      '-y',
      '-f',
      's16le',
      '-ar',
      String(RATE),
      '-ac',
      '1',
      '-i',
      'pipe:0',
      '-c:a',
      'libopus',
      '-b:a',
      '28k',
      '-vbr',
      'constrained',
      '-fflags',
      '+bitexact',
      '-flags:a',
      '+bitexact',
      '-map_metadata',
      '-1',
      join(destination, name + '.ogg'),
    ],
    { input: pcm },
  );
}

mkdirSync(destination, { recursive: true });
mkdirSync('output', { recursive: true });
const work = mkdtempSync('output/fit-audio-');

try {
  const demo = {
    timelineDurationUs,
    guardGapUs: 120_000,
    targetLufs: -16,
    sourceSlots,
    languages: {},
  };

  for (const [lang, cfg] of Object.entries(scenarios)) {
    const langDir = join(work, lang);
    mkdirSync(langDir, { recursive: true });
    const rawClips = [];
    const slots = [];

    for (let i = 0; i < sourceSlots.length; i++) {
      const slot = sourceSlots[i];
      const text = cfg.lines[i];
      const wavRel = `${lang}/${slot.key}.wav`;
      const info = synthesizeCue(cfg.voice, text, join(work, wavRel));
      rawClips.push({ startUs: slot.startUs, pcm: info.pcm });
      slots.push({
        key: slot.key,
        lang,
        startUs: slot.startUs,
        endUs: slot.endUs,
        dubDurationUs: info.durationUs,
        durationSource: 'wav',
        wavPath: wavRel,
        text,
        sourceText: slot.sourceText,
      });
    }

    const planned = planIsochronousDub(slots);
    console.log(
      lang,
      planned.items.map((it) => `${it.key}:${it.status}(${it.ratio.toFixed(2)}x,col=${it.collidesNext})`).join(' | '),
    );

    const fitOut = join(work, `fit-${lang}`);
    const executed = executeDubFit(slots, {
      root: work,
      outDir: fitOut,
      timelineDurationUs,
    });

    assert.equal(executed.items[0].status, 'green', `${lang} slot 1 should be green`);
    assert.equal(executed.items[1].status, 'amber', `${lang} slot 2 should be amber`);
    assert.equal(executed.items[1].collidesNext, true, `${lang} slot 2 should collide before fit`);
    assert.equal(executed.items[1].fittedCollidesNext, false, `${lang} slot 2 should clear after fit`);
    assert.equal(executed.items[2].status, 'amber', `${lang} slot 3 should be amber`);
    assert.equal(executed.items[2].collidesNext, true, `${lang} slot 3 should collide before fit`);
    assert.equal(executed.items[2].fittedCollidesNext, false, `${lang} slot 3 should clear after fit`);
    assert.equal(executed.items[3].status, 'red', `${lang} slot 4 should be red`);
    assert.equal(executed.items[3].action, 'needs_script_trim', `${lang} slot 4 should need trim`);
    assert.equal(executed.summary.collisionsAfter, 0, `${lang} collisions after fit should be 0`);

    const rawPcm = buildRawCollisionTimeline(rawClips);
    const fittedPcm = buildFittedTimeline(executed.items, work, fitOut, rawClips);
    encodeOgg(`fit-${lang}-raw`, rawPcm);
    encodeOgg(`fit-${lang}-fitted`, fittedPcm);

    demo.languages[lang] = {
      label: cfg.label,
      voice: cfg.voice,
      slots: slots.map(({ wavPath: _ignored, ...rest }) => rest),
      loudness: executed.items.map((it) => ({
        key: it.key,
        appliedTempo: it.appliedTempo,
        atempoFilter: it.atempoFilter,
        measuredLufs: it.loudness?.measuredLufs ?? null,
        measuredTruePeakDb: it.loudness?.measuredTruePeakDb ?? null,
        clippedSamples: it.loudness?.clippedSamples ?? 0,
      })),
      rawPeaks: peaks(rawPcm),
      fittedPeaks: peaks(fittedPcm),
    };
  }

  writeFileSync('web/dub-fit-demo.json', JSON.stringify(demo) + '\n');
  console.log('Wrote web/dub-fit-demo.json and 6 Ogg Opus tracks in web/assets/dub/');
} finally {
  rmSync(work, { recursive: true, force: true });
}
