import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

describe('static distribution', () => {
  it('has visible copy, independent links and both structured data types before JS', () => {
    const html = readFileSync('docs/index.html', 'utf8');
    for (const token of [
      '<h1',
      '<h2',
      '<a ',
      'rel="canonical"',
      'viewport-fit=cover',
      'application/ld+json',
      'SoftwareApplication',
      'SoftwareSourceCode',
    ])
      expect(html).toContain(token);
    const data = JSON.parse(html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/)![1]!);
    expect(data['@graph'].map((o: { '@type': string }) => o['@type'])).toEqual([
      'SoftwareApplication',
      'SoftwareSourceCode',
    ]);
    const body = html
      .split('<body>')[1]!
      .split('</body>')[0]!
      .replace(/<script\b[^>]*>[\s\S]*?<\/script>/g, '');
    const text = body.replace(/<[^>]+>/g, '').replace(/&amp;/g, '&');
    expect(text.replace(/\s/g, '').length).toBeGreaterThanOrEqual(900);
    const faq = Array.from(
      html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g),
      (m) => JSON.parse(m[1]!),
    ).find((item) => item['@type'] === 'FAQPage');
    expect(faq.mainEntity).toHaveLength(8);
    for (const q of faq.mainEntity) {
      expect(text).toContain(q.name);
      expect(text).toContain(q.acceptedAnswer.text);
    }
    expect(readFileSync('docs/404.html', 'utf8')).toContain('noindex');
  });
  it('deletes only stale RevCut caches even on a shared GitHub Pages origin', async () => {
    const removed: string[] = [];
    let activate: ((ev: { waitUntil: (p: Promise<void>) => void }) => void) | undefined;
    const code = readFileSync('docs/sw.js', 'utf8');
    const current = 'revcut-pwa-' + code.match(/PREFIX\s*\+\s*['"]([0-9a-f]+)['"]/)![1]!;
    runInNewContext(code, {
      self: {
        clients: { claim: async () => {} },
        addEventListener: (name: string, callback: typeof activate) => {
          if (name === 'activate') activate = callback;
        },
      },
      caches: {
        keys: async () => ['clipforge-v1', 'other-revcut-pwa-1', 'revcut-pwa-old', current],
        delete: async (k: string) => {
          removed.push(k);
        },
      },
    });
    let settled: Promise<void> | undefined;
    activate!({
      waitUntil: (p) => {
        settled = p;
      },
    });
    await settled;
    expect(removed).toEqual(['revcut-pwa-old']);
  });
  it('ships correctly sized artwork and an animated capture', () => {
    for (const [file, width, height] of [
      ['social-preview', 1280, 640],
      ['icon-192', 192, 192],
      ['icon-512', 512, 512],
    ] as const) {
      const png = readFileSync('docs/assets/' + file + '.png');
      expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([width, height]);
    }
    const gif = readFileSync('docs/assets/demo.gif');
    expect(gif.toString('ascii', 0, 3)).toBe('GIF');
    expect(gif.toString('binary').split('\x21\xf9\x04').length).toBeGreaterThan(10);
  });
});
