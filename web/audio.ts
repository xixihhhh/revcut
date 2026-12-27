import type { Asset } from '../src/spec/types.js';
export type Segment = { startUs: number; endUs: number; asset: Asset };
export type Read = (name: string) => Promise<ArrayBuffer>;
export class Sound {
  private pool = new Map<string, AudioBuffer>();
  private ctx?: AudioContext;
  private active: AudioBufferSourceNode[] = [];
  private animation = 0;
  async load(assets: Asset[], read: Read) {
    const decode = new OfflineAudioContext(1, 1, 48_000);
    const unique = new Map(assets.map((a) => [a.wav.path, a]));
    for (const asset of unique.values()) {
      const { path, sha256, durationUs } = asset.wav;
      const bytes = await read(path);
      const digest = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), (b) =>
        b.toString(16).padStart(2, '0'),
      ).join('');
      if (digest !== sha256) throw new Error('hash');
      const buffer = await decode.decodeAudioData(bytes);
      if (
        Math.abs(buffer.duration * 1e6 - durationUs) > 50 ||
        !buffer.getChannelData(0).some((v) => Math.abs(v) > 1e-6)
      )
        throw new Error('audio');
      this.pool.set(sha256, buffer);
    }
    for (const a of assets) if (!this.pool.has(a.wav.sha256)) throw new Error('missing take');
  }
  sameTake(a: string, b: string) {
    const x = this.pool.get(a)!,
      y = this.pool.get(b)!;
    if (x.length !== y.length || x.numberOfChannels !== y.numberOfChannels) return false;
    for (let i = 0; i < x.numberOfChannels; i++) {
      const other = y.getChannelData(i);
      if (x.getChannelData(i).some((value, j) => value !== other[j])) return false;
    }
    return true;
  }
  peaks(asset: Asset): string {
    const audio = this.pool.get(asset.wav.sha256);
    if (!audio) return '';
    const data = audio.getChannelData(0);
    const points = [];
    for (let i = 0; i < 90; i++) {
      const left = Math.floor((i * data.length) / 90),
        right = Math.floor(((i + 1) * data.length) / 90);
      let peak = 0;
      for (let j = left; j < right; j++) peak = Math.max(peak, Math.abs(data[j]!));
      const dy = Math.min(19, Math.max(0.5, Math.sqrt(peak) * 23)).toFixed(2);
      points.push('M' + (2 * i + 1) + ' ' + (20 - Number(dy)) + 'v' + Number(dy) * 2);
    }
    return points.join('');
  }
  stop() {
    cancelAnimationFrame(this.animation);
    this.active.forEach((s) => s.stop());
    this.active = [];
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
    const ctx = (this.ctx ??= new AudioContext());
    await ctx.resume();
    const base = ctx.currentTime + 0.025;
    for (const clip of clips) {
      const buffer = this.pool.get(clip.asset.wav.sha256);
      if (!buffer) throw new Error('missing take');
      const offset = Math.max(fromUs - clip.startUs, 0);
      if (offset >= clip.asset.wav.durationUs || clip.startUs >= toUs || clip.endUs <= fromUs) continue;
      const node = ctx.createBufferSource();
      node.buffer = buffer;
      node.connect(ctx.destination);
      node.start(
        base + Math.max(clip.startUs - fromUs, 0) / 1e6,
        offset / 1e6,
        (Math.min(toUs, clip.endUs) - clip.startUs - offset) / 1e6,
      );
      this.active.push(node);
    }
    const advance = () => {
      const us = fromUs + Math.max(0, Math.round((ctx.currentTime - base) * 1e6));
      if (us >= toUs) {
        this.stop();
        tick(toUs);
        finish();
        return;
      }
      tick(us);
      this.animation = requestAnimationFrame(advance);
    };
    advance();
  }
}
