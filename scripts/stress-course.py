"""CLI regression: 600 distinct WAVs, 30 minutes, hard and soft descriptor limit of 256."""
import hashlib
import json
import os
from pathlib import Path
import resource
import struct
import subprocess
import tempfile
import wave

CLI = Path(__file__).resolve().parents[1] / 'dist/cli/index.js'
HZ = 48000
FRAMES = 1800 * HZ


def command(*args):
    result = subprocess.run(['node', str(CLI), *args], capture_output=True, text=True, timeout=300)
    if result.returncode:
        raise SystemExit(result.stderr[-1800:])
    return json.loads(result.stdout)


def run():
    resource.setrlimit(resource.RLIMIT_NOFILE, (256, 256))
    assert resource.getrlimit(resource.RLIMIT_NOFILE) == (256, 256)
    cues, takes = [], []
    reference = hashlib.sha256()
    cursor = 0
    for i in range(600):
        key = 'cue-' + str(i)
        start = 3000000 * i + 183257 + (i * 113) % 15000
        cues.append(dict(key=key, id=key, text='Line ' + str(i), speaker='host',
                         startUs=start, endUs=start + 2400000))
        path = Path(key + '.wav')
        # A unique integer waveform with a non-round duration, independent of FFmpeg.
        pcm = struct.pack('<hh', 900 + i, -800 - i) * (32000 + i)
        with wave.open(str(path), 'wb') as audio:
            audio.setparams((1, 2, HZ, 0, 'NONE', 'NONE'))
            audio.writeframes(pcm)
        sha = hashlib.sha256(path.read_bytes()).hexdigest()
        takes.append(dict(baseKey=key, translation='译文 ' + str(i), revision=1, speaker='host',
                          textApproved=True, voiceApproved=True, timingApproved=True, lockedByHuman=False,
                          wav=dict(path=str(path), sha256=sha, durationUs=(len(pcm)//2 * 1000000 + HZ-1)//HZ)))
        pos = ((start+100000)*HZ + 500000)//1000000
        reference.update(bytes((pos-cursor)*2))
        reference.update(pcm)
        cursor = pos + len(pcm)//2
    reference.update(bytes((FRAMES-cursor)*2))
    revised = [dict(c, startUs=c['startUs']+100000, endUs=c['endUs']+100000) for c in cues]
    project = dict(schema='revcut.project.v1', localizedTracks=dict(zh=takes),
                   baseMaster=dict(version='old', durationUs=1800000000, cues=cues),
                   revisedMaster=dict(version='new', durationUs=1800000000, cues=revised))
    Path('project.json').write_text(json.dumps(project), encoding='utf8')
    plan = command('plan', '--confirm', 'Regression test', '--out', 'confirmed.json')
    assert plan['summary']['reusable'] == 600
    args = ['--plan', 'confirmed.json', '--out', 'delivery']
    built = command('apply', *args)
    checked = command('verify', *args)
    assert checked == built
    track = checked['tracks'][0]
    assert len(track['cues']) == 600 and track['frames'] == FRAMES
    actual = hashlib.sha256()
    with wave.open('delivery/zh.wav', 'rb') as audio:
        assert (audio.getframerate(), audio.getnchannels(), audio.getnframes()) == (HZ, 1, FRAMES)
        while True:
            block = audio.readframes(65536)
            if not block:
                break
            actual.update(block)
    assert actual.digest() == reference.digest()
    print(json.dumps(dict(limit=resource.getrlimit(resource.RLIMIT_NOFILE), cues=len(cues), frames=FRAMES,
                          pcmSha256=actual.hexdigest(), driftSamples=0, apply=True, verify=True)))


if __name__ == '__main__':
    with tempfile.TemporaryDirectory() as tmp:
        os.chdir(tmp)
        run()
