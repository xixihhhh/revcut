import type { Asset, Wav } from '../src/spec/types.js';
import { pcmLayout } from '../src/core/pcm.js';
import { durationUs } from '../src/core/time.js';
export type Segment = { startUs: number; endUs: number; asset: Asset };
export type Read = (name: string) => Promise<ArrayBuffer>;

async function digest(bytes: ArrayBuffer) {
  return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), (b) =>
    b.toString(16).padStart(2, '0'),
  ).join('');
}

export class Sound {
  private readonly waveforms = new Map<string, string>();
  private readonly pcm = new Map<string, string>();
  private ctx?: AudioContext;
  private active = new Set<AudioBufferSourceNode>();
  private animation = 0;
  private generation = 0;

  constructor(private readonly read: Read) {}

  async inspect(path: string): Promise<Wav> {
    const bytes = await this.read(path);
    const sha256 = await digest(bytes);
    const { offset, length, frames, channels, rate } = pcmLayout(new Uint8Array(bytes));
    const pcm = new DataView(bytes, offset, length);
    const points = [];
    let audible = false;
    for (let i = 0; i < 90; i++) {
      const left = Math.floor((i * frames) / 90),
        right = Math.floor(((i + 1) * frames) / 90);
      let peak = 0;
      for (let j = left; j < right; j++) {
        const sample = pcm.getInt16(j * channels * 2, true);
        const mono = channels === 2 ? (sample + pcm.getInt16(j * 4 + 2, true)) / 2 : sample;
        peak = Math.max(peak, Math.abs(mono));
      }
      if (peak) audible = true;
      const dy = Math.min(19, Math.max(0.5, Math.sqrt(peak / 32768) * 23)).toFixed(2);
      points.push('M' + (2 * i + 1) + ' ' + (20 - Number(dy)) + 'v' + Number(dy) * 2);
    }
    if (!audible) throw new Error('silent recording');
    this.pcm.set(sha256, await digest(bytes.slice(offset, offset + length)));
    this.waveforms.set(sha256, points.join(''));
    return { path, sha256, durationUs: durationUs(frames, rate) };
  }

  async load(assets: Asset[]) {
    const checked = new Map<string, Wav>();
    for (const { wav } of assets) {
      if (!wav) continue;
      const info = checked.get(wav.path) ?? (await this.inspect(wav.path));
      if (wav.sha256 !== info.sha256 || wav.durationUs !== info.durationUs)
        throw new Error('WAV mismatch');
      checked.set(wav.path, info);
    }
  }

  sameTake(a: string, b: string) {
    if (!this.pcm.has(a) || !this.pcm.has(b)) throw new Error('missing recording');
    return this.pcm.get(a) === this.pcm.get(b);
  }
  peaks(asset: Asset) {
    return asset.wav ? (this.waveforms.get(asset.wav.sha256) ?? '') : '';
  }
  stop() {
    this.generation++;
    cancelAnimationFrame(this.animation);
    this.active.forEach((s) => s.stop());
    this.active.clear();
  }
  dispose() {
    this.stop();
    void this.ctx?.close();
  }

  async play(
    clips: Segment[],
    fromUs: number,
    toUs: number,
    tick: (us: number) => void,
    finish: () => void,
  ) {
    this.stop();
    const generation = this.generation;
    const ctx = (this.ctx ??= new AudioContext());
    await ctx.resume();
    const queue = clips.filter(
      ({ asset, startUs, endUs }) =>
        asset.wav && startUs + asset.wav.durationUs > fromUs && startUs < toUs && endUs > fromUs,
    );
    let next = 0,
      base = 0,
      pending = false;
    // Long courses retain compact peaks only. Decode and schedule a rolling preview.
    const schedule = async (until: number) => {
      pending = true;
      const batch = [];
      while (next < queue.length && queue[next]!.startUs < until && generation === this.generation) {
        const clip = queue[next++]!;
        const wav = clip.asset.wav!;
        const bytes = await this.read(wav.path);
        if ((await digest(bytes)) !== wav.sha256) throw new Error('WAV mismatch');
        const buffer = await ctx.decodeAudioData(bytes);
        batch.push({ clip, buffer });
      }
      if (generation !== this.generation) return;
      if (!base) base = ctx.currentTime + 0.025;
      for (const { clip, buffer } of batch) {
        const offset = Math.max(fromUs - clip.startUs, 0);
        const node = ctx.createBufferSource();
        node.buffer = buffer;
        node.connect(ctx.destination);
        node.onended = () => this.active.delete(node);
        node.start(
          base + Math.max(clip.startUs - fromUs, 0) / 1e6,
          offset / 1e6,
          (Math.min(toUs, clip.endUs) - clip.startUs - offset) / 1e6,
        );
        this.active.add(node);
      }
      pending = false;
    };
    await schedule(fromUs + 30e6);
    const advance = () => {
      if (generation !== this.generation) return;
      const us = fromUs + Math.max(0, Math.round((ctx.currentTime - base) * 1e6));
      if (us >= toUs) {
        this.stop();
        tick(toUs);
        finish();
        return;
      }
      if (!pending && next < queue.length && queue[next]!.startUs < us + 10e6)
        void schedule(us + 30e6).catch(() => {
          if (generation === this.generation) finish();
        });
      tick(us);
      this.animation = requestAnimationFrame(advance);
    };
    advance();
  }
}
