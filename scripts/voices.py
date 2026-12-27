"""Optional fixture authoring tool. No model download or TTS at runtime."""
import json
from pathlib import Path
import numpy as np
import soundfile as sf
from kokoro_onnx import Kokoro
from misaki import ja, zh

course = Path('examples/course')
voices = {'zh': 'zf_xiaobei', 'en': 'af_heart', 'ja': 'jf_alpha'}
phonemes = {'zh': zh.ZHG2P(), 'ja': ja.JAG2P()}
model = Kokoro('output/speech/kokoro-v1.0.onnx', 'output/speech/voices-v1.0.bin')
for lang, lines in json.loads((course / 'lines.json').read_text()).items():
    directory = course / lang
    directory.mkdir(exist_ok=True)
    for i, line in enumerate(lines, start=1):
        text = phonemes[lang](line)[0] if lang in phonemes else line
        audio, rate = model.create(text, voice=voices[lang], is_phonemes=lang in phonemes)
        # Leave a short natural head and tail. No pitch or speed adjustment.
        audio = np.pad(audio / np.max(np.abs(audio)) * 0.78, (rate // 40, rate // 20))
        print(lang, i, line, text, round(len(audio) / rate, 3), flush=True)
        sf.write(directory / f'{i}.wav', audio, rate, subtype="PCM_16")
