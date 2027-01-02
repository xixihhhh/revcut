# RevCut

**Three-way merge for multilingual video revisions.** Compare the old master, the revised cut and your approved translation and dubbing tracks. Find what can move, what needs a new recording and what only a human can decide.

**[Try the 15-second dub review & Isochronous Dub Fit](https://xixihhhh.github.io/revcut/dub-review-demo.html)** · Hear English, Japanese and Chinese over a ducked M&E bed, and test `zh→en/ja/es` Isochronous Dub Fit slot alignment with pitch-preserving `atempo` (`-16 LUFS`). No install needed.

[Try the offline review desk](https://xixihhhh.github.io/revcut/) · [Download the course](https://xixihhhh.github.io/revcut/course.zip) · [中文](README.zh-CN.md) · [Release](https://github.com/xixihhhh/revcut/releases/tag/v0.5.0) · [Project format](src/spec/README.md)

[![CI](https://github.com/xixihhhh/revcut/actions/workflows/ci.yml/badge.svg)](https://github.com/xixihhhh/revcut/actions/workflows/ci.yml)
[![Security](https://github.com/xixihhhh/revcut/actions/workflows/security.yml/badge.svg)](https://github.com/xixihhhh/revcut/actions/workflows/security.yml)

[![RevCut comparing timelines, playing original and revised takes, and confirming the review](docs/assets/demo.gif)](https://xixihhhh.github.io/revcut/)

## Isochronous Dub Fit, CutBridge Timeline Patch v1 & localized delivery in 0.5

```sh
revcut fit --project project.json --report fit-plan.json
revcut fit --project project.json --apply --out fitted --me-track me.wav
revcut patch --fit-report fitted/fit-report.json --fps 24 --out dub.timeline-patch.v1.json
revcut apply --plan confirmed.json --me-track me.wav --out delivery
revcut verify --plan confirmed.json --out delivery --me-track me.wav
revcut export-nle --plan confirmed.json --delivery delivery --to fcpxml --out Edit.fcpxmld --lang en
revcut export-nle --plan confirmed.json --delivery delivery --to otio --out Edit.otio
revcut export-nle --plan confirmed.json --delivery delivery --to manifest --out handoff
```

- **CutBridge Timeline Patch v1 (`revcut patch`).** Deterministically compile any Isochronous Dub Fit plan or applied FFmpeg `fit-report.json` into a standard `cutbridge.timeline-patch.v1` JSON document with `attach_dub_track` atomic operations (green/amber fitted segments, exact slot SMPTE timecodes & rational frame ranges, 48 kHz channel metadata, and isolated red `needs_script_trim` review flags). Feed the exported patch directly into `cutbridge patch` or `cutstudio` for zero-drift track assembly, or download it in one click from the [interactive Dub Fit demo](https://xixihhhh.github.io/revcut/dub-review-demo.html#dub-fit).

- **Isochronous Dub Fit (`revcut fit`).** Compare each localized dub take (real WAV or text-estimated duration) against its source speech slot and neighboring guard gap (`120 ms` default). Every cue lands in one of three tiers: **`green`** (`<=1.05x`, keep native speed or apply subtle micro-fit), **`amber`** (`1.05x`–`1.25x`, auto-fit into the exact slot via chained pitch-preserving FFmpeg `atempo` bounded to `0.85x`–`1.25x`), or **`red`** (`>1.25x` or severe collision, flagged `needs_script_trim` with target seconds and suggested trim counts — never sped into chipmunk speech). Pass `--apply --out fitted` to normalize voice loudness to **`-16 LUFS`** (`TP <= -1.5 dBTP`), pad trailing silence to exact 48 kHz frames, and write M&E-ready aligned stems plus `fit-report.json`. Pass `--slots slots.json` for standalone cue tables.

- **Mix.** Use a mono or stereo M&E WAV starting at program zero. RevCut resamples it to 48 kHz, trims excess or pads the tail with silence and keeps the result in `_me/bed.wav`. Each language retains the legacy dry `en.wav` plus `en/stem.wav` and `en/mix.wav`. A 20 ms smooth attack precedes each approved dialogue window. The bed stays 12 dB lower through the window and returns over 120 ms. Sums saturate at the PCM limits. Inspect `clippedSamples` for overloads. Verification rechecks every sample against the normalized bed and dry take. Pass the original `--me-track` to check its normalized content too.
- **Export.** RevCut validates the confirmed build again. A directory or Final Cut bundle packages the media and SRTs. A single .otio, .fcpxml or .json links to local files. The chosen language starts active, defaulting to the first sorted language. Switch its audio and subtitle lanes together. Markers record human decisions. OTIO uses text generators and Final Cut uses Basic Title. Check layout and rounding inside the target editor. A visual manifest needs the bound revised master or an explicit local `--source`.
- **Generate candidates.** Run `revcut synthesize --plan plan.json --tts-adapter ./examples/tts/local-speech.mjs --translations words.json` before confirmation. Only unlocked revoked and added cues are sent to the selected module. Keep generated recordings unapproved until a human reviews the translation, take and timing. See [the local adapter contract](examples/tts/README.md) for a deterministic offline fixture and review instructions.

## Review before recording

- Open a project without a decision file. In the [offline desk](https://xixihhhh.github.io/revcut/), choose the original take for each language, edit its translation, select a checked replacement WAV and adjust the window. **Lock this choice** records one decision. **Export review** confirms the complete set. Editing a draft clears the affected acceptance.
- Start with text alone. Translated SRTs still need to match the base cue count and millisecond windows. Use `--subtitles-only` to omit per-line WAVs. On phones, choose **Open project → Subtitle project file** for the resulting JSON without linked media. For bound media choose the whole folder. A confirmed text review exports subtitles and cannot authorize dubbing.
- Read a [CutBridge](https://github.com/xixihhhh/cutbridge) 1.0 manifest or standalone `cutbridge.dialogues.v1` table directly. One line spanning several shots stays whole. Install CutBridge 0.6 on PATH or pass `--cutbridge /path/to/dist/cli.js` to open readable Jianying/CapCut drafts, FCPXML, `.fcpxmld` and OTIO files.
- [Run the read-only PR check](action/README.md) or [connect the local MCP server](MCP.md). Neither approves a delivery.

```sh
revcut import --base old.fcpxmld --revised new.otio --track en=en.srt --subtitles-only
revcut plan --project project.json --out review.json
# Open the folder in the desk. Save confirmed.json beside project.json after human review.
revcut export-srt --plan confirmed.json --lang en --out revised.en.srt
```

## Hear the difference in 30 seconds

Open [the course](https://xixihhhh.github.io/revcut/), choose **Compare video** and play both English takes for cue 07. A 10% discount became 20%. The image can stay identical while the old translation becomes wrong. Now compare the shorter cue 04 and the two swapped thank-yous. The locked edit belongs to the original take 03.

The sample has **15 automatically reusable takes out of 27**. Twelve need review across Chinese, English and Japanese. These are fixture counts. No time savings are inferred. The 22 s and 19.4 s master videos are silent. Each spoken line has a separate, locally synthesized WAV. [See provenance](examples/course/README.md).

| Change | Plan action | What survives |
| --- | --- | --- |
| A two-second intro disappears | `AUTO_REMAP` | Translation, WAV, review history and independent permissions |
| Price, number, date, negation, role or other wording changes | `REVOKE_APPROVAL` | Original evidence only. A changed line needs fresh review |
| A shot loses 600 ms | `TIMING_CONFLICT` | Approved text and original take as candidates, with measured overrun |
| Repeated lines have no stable identity | `AMBIGUOUS_CONFLICT` | Both alternatives and their edit history |
| A cue appears or disappears | `ADD_REQUIRED` / `ORPHAN_ARCHIVED` | Deleted work remains in the plan |
| A human protects a decision | `lockedByHuman` | The original cannot be replaced by a proposal or rerun |

### How the listening demo works

The [15-second exercise](https://xixihhhh.github.io/revcut/dub-review-demo.html) fits the original synthetic takes across ten shots without speeding them up. The 27 rows are ordered by time and language. Row #04 is the second English line. Its revocation leaves 14 reusable and 13 on hold. The player uses a separate signed reference, so listening never approves a trial change.

The browser runs RevCut’s merge and confirmation checks. Changing from key taps to rain invalidates the old mix. This exercise also requires all 27 mixes to be heard again. In the CLI, verification checks the delivered bed against its receipt and optional source without changing voice approvals.

To reproduce the samples, run `npm ci` and `npm run demo:audio` with FFmpeg, libopus and ffprobe, then `npm run build:web`. The [authoring script](scripts/dub-review-audio.mjs) synthesizes the effects from scratch, renders and verifies both beds, and measures 20 ms waveform peaks from the 48 kHz PCM. The browser plays compressed Ogg Opus copies. Ordinary web builds use the checked-in samples.

## Command line

Use Node.js 22.14+ with FFmpeg and ffprobe on PATH. The versioned archive includes the runtime, example, JSON Schema and Agent Skill. Try a disposable example in a fresh directory.

```sh
npx -y --package https://github.com/xixihhhh/revcut/releases/download/v0.5.0/revcut-0.5.0.tgz revcut demo
```

For repeated use, install the [release archive](https://github.com/xixihhhh/revcut/releases/download/v0.5.0/revcut-0.5.0.tgz) or use the separately maintained [Homebrew tap](https://github.com/xixihhhh/homebrew-tap).

```sh
npm install --global https://github.com/xixihhhh/revcut/releases/download/v0.5.0/revcut-0.5.0.tgz
revcut --version
```

```sh
brew install xixihhhh/tap/revcut
```

The example starts with `plan.json`, `plan.md` and an explicit set of proposed choices in `decisions.json`. Inspect them before confirming. Replace the example reviewer with your own name.

```sh
cd revcut-demo
revcut plan --plan plan.json --decisions decisions.json --confirm "Course editor" --out confirmed.json
revcut apply --plan confirmed.json --out delivery
revcut verify --plan confirmed.json --out delivery
revcut export-manifest --plan confirmed.json --lang en --out shot-manifest.json
```

Alternatively, open the example folder in the desk, review each group and choose **Lock and confirm**. Save `confirmed.json` beside `project.json` and start at `apply`. If you only want to exercise the bundled example with its supplied choices, `revcut demo --out another-demo --confirm "Course editor"` also renders all three stems.

Each delivery contains per-language `.wav` and `.srt` files plus `verification.json`. RevCut streams one checked recording at a time at its absolute 48 kHz sample boundary and pads silence. FFmpeg resamples or downmixes when needed. The [600-take regression](scripts/stress-course.py) checks all 86,400,000 samples of a 30-minute stem under a hard 256-descriptor limit. Verification rereads SRT, probes stream duration and checks every decoded take, including energy and the silence between lines. Keep the original project and recordings for that check. A failed render stays out of the delivery directory. Use new output names for a new review or build.

## Bring your own project

Use the [closed JSON Schema](src/spec/project.schema.json) and [example project](examples/course/project.json), or import master timelines with base-aligned SRT translations. Audio mode requires one PCM WAV per cue.

```sh
revcut import --base v1.shot-manifest.json --revised v2.shot-manifest.json \
  --track en=en.srt --track ja=ja.srt --wav-dir . --project project.json
revcut plan --project project.json --out review.json
```

Place the audio under `en/KEY.wav` and `ja/KEY.wav` inside the project. Import defaults to unapproved. Add `--approved` only when the existing takes already have all three approvals. For mixed states, set each asset’s text, voice and timing approvals separately in the project. Track revisions and human locks explicitly. If the master inputs are SRT instead, keys are `line-1`, `line-2` and so on. Use `--source path/to/master.mp4` on manifest export when source ranges are absent.

- A stable dialogue ID or a unique matching source range is needed for automatic reuse. A position or equal sentence alone is insufficient. RevCut does not reconstruct edits from a flattened MP4.
- Times use half-open integer microseconds. Fade guards, available silence and neighboring lines constrain every take. Inputs are mono or stereo 16-bit PCM WAV. The local renderer targets one non-overlapping dialogue stem per language.
- A draft records `reasonCode` and `evidence` for every decision. `--out -` prints JSON without writing a plan. Provide a [decision list](examples/course/decisions.json) for all blocking entries. You can prepare these choices in the desk, with all candidate WAVs kept inside the opened project folder. The desk checks their hashes before auditioning them.
- All master timelines and project state are hashed. Add `media.path` and `media.sha256` to bind actual videos too. Approved plans are recomputed before use. The confirmation digest detects changes, while the reviewer identity is self-attested. Keep a trusted copy under version control.
- The [manifest exporter](src/core/manifest.ts) writes `source_tool=revcut`, original source ranges, absolute program subtitles and per-shot provenance. A compatible editor may ask you to relink local media. The export covers dialogue shots and does not preserve arbitrary effects or transitions.

## MCP and agents

Configure a stdio server with an explicit project. Without `--project` the server serves only the example.

```json
{
  "mcpServers": {
    "revcut": {
      "command": "revcut",
      "args": ["mcp", "--project", "/absolute/path/project.json"]
    }
  }
}
```

`revcut_plan` returns a draft, `revcut_explain` reports a language and cue’s evidence, `revcut_propose_shorter` checks a shorter suggestion for an unlocked timing conflict, `plan_isochronous_dub` evaluates dub-to-slot ratios, guard-gap collisions, pitch-preserving `atempo` chains and `needs_script_trim` copy guidance, and `export_timeline_patch` compiles deterministic `cutbridge.timeline-patch.v1` JSON (`attach_dub_track` + red `needs_script_trim` markers) for `cutbridge patch` or `cutstudio`. All 5 read-only tools declare complete MCP 2026 boolean annotations. Pass an existing `--plan confirmed.json` to inspect a locked review. The server never approves, edits, renders or calls a paid model. See [the Agent Skill](skills/revcut/SKILL.md) and [security boundary](SECURITY.md).

## Develop

```sh
npm ci
npm run check
npm run browser
```

The browser check requires Google Chrome. See [contributing](CONTRIBUTING.md) for the offline build, media fixture and regression tests. [MIT](LICENSE).
