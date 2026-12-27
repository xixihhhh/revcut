# Checkout course

An original, synthetic editing exercise. The old `course.mp4` is 22 seconds long. The revised `revised.mp4` is 19.4 seconds long. Both are silent 30 fps masters. The associated speech is in `zh/`, `en/` and `ja/`. Each language includes nine old takes plus a shorter recording in `10.wav` and a new discount recording in `11.wav`.

Open this folder from [RevCut](https://xixihhhh.github.io/revcut/) or run `revcut plan --project project.json --out review.json` in the folder. The example `decisions.json` is an editable proposal until you explicitly confirm. Do not use its decisions on another project.

- The first two seconds were removed. A stable cue now starts at zero with a protected 50 ms fade.
- Cue 04 is 600 ms shorter. Each language has a different measured overrun.
- Cue 07 changed from 10% off to 20% off. Both old text and voice approval are revoked.
- Two source lines saying 谢谢 have no cross-cut ID. The locked revision originally at 03 is proposed for 06. Try the alternate assignment to see the effect.

## Provenance

The lesson text and vector motion graphics are part of this repository. The recordings were synthesized locally with [Kokoro-82M](https://huggingface.co/hexgrad/Kokoro-82M) via [kokoro-onnx](https://github.com/thewh1teagle/kokoro-onnx). Voices are zf_xiaobei, af_heart and jf_alpha. No cloned customer voices, hosted narration or music are included. The model and dictionaries are not redistributed.

Optional regeneration uses Python 3.12, kokoro-onnx 0.7.0, misaki 0.9.4 with ja and zh extras, unidic-lite 1.0.8 in place of unidic, and soundfile 0.14.0. Place the upstream v1.0 ONNX and voices files in `output/speech/`. Run `python scripts/voices.py` from the source checkout, then run `npm run fixture` to measure each WAV and refresh the hashes. An encoder or model change can produce different bytes. Review the regenerated takes.
