// Offline speech through an installed system voice. No credentials, network or shell expansion.
// macOS uses the default local voice unless REVCUT_VOICE is set. Other systems use eSpeak NG.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export function synthesize({ text, lang, sampleRate }) {
  const temp = mkdtempSync(join(tmpdir(), 'revcut-speech-'));
  try {
    const dest = join(temp, 'candidate.wav');
    const options = { input: text, timeout: 60000, windowsHide: true };
    const voice = process.env.REVCUT_VOICE;
    if (process.platform === 'darwin') {
      execFileSync(
        '/usr/bin/say',
        [
          ...(voice ? ['-v', voice] : []),
          '-o',
          dest,
          '--file-format=WAVE',
          '--data-format=LEI16@' + sampleRate,
          '-f',
          '-',
        ],
        options,
      );
    } else {
      execFileSync('espeak-ng', ['-v', voice || lang, '-w', dest, '--stdin'], options);
    }
    return readFileSync(dest);
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
}
