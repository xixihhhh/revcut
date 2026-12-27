# RevCut

**Three-way merge for multilingual video revisions.** Compare the old master, the revised cut and your approved translation and dubbing tracks. Find what can move, what needs a new recording and what only a human can decide.

[Try the offline review desk](https://xixihhhh.github.io/revcut/) · [Download the course](https://xixihhhh.github.io/revcut/course.zip) · [中文](README.zh-CN.md) · [Release](https://github.com/xixihhhh/revcut/releases/tag/v0.2.0) · [Project format](src/spec/README.md)

[![CI](https://github.com/xixihhhh/revcut/actions/workflows/ci.yml/badge.svg)](https://github.com/xixihhhh/revcut/actions/workflows/ci.yml)
[![Security](https://github.com/xixihhhh/revcut/actions/workflows/security.yml/badge.svg)](https://github.com/xixihhhh/revcut/actions/workflows/security.yml)

[![RevCut comparing timelines, playing original and revised takes, and confirming the review](docs/assets/demo.gif)](https://xixihhhh.github.io/revcut/)

## New in 0.2

- Open a project without a decision file. In the [offline desk](https://xixihhhh.github.io/revcut/), choose the original take for each language, edit its translation, select a checked replacement WAV and adjust the window. **Lock this choice** records one decision. **Export review** confirms the complete set. Editing a draft clears the affected acceptance.
- Start with text alone. Translated SRTs still need to match the base cue count and millisecond windows. Use `--subtitles-only` to omit per-line WAVs. On phones, choose **Open project → Subtitle project file** for the resulting JSON without linked media. For bound media choose the whole folder. A confirmed text review exports subtitles and cannot authorize dubbing.
- Read a [CutBridge](https://github.com/xixihhhh/cutbridge) 1.0 manifest or standalone `cutbridge.dialogues.v1` table directly. One line spanning several shots stays whole. Install CutBridge 0.5 on PATH or pass `--cutbridge /path/to/dist/cli.js` to open readable Jianying/CapCut drafts, FCPXML, `.fcpxmld` and OTIO files.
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

## Command line

Use Node.js 22.14+ with FFmpeg and ffprobe on PATH. The versioned archive includes the runtime, example, JSON Schema and Agent Skill. Try a disposable example in a fresh directory.

```sh
npx -y --package https://github.com/xixihhhh/revcut/releases/download/v0.2.0/revcut-0.2.0.tgz revcut demo
```

For repeated use, install the [release archive](https://github.com/xixihhhh/revcut/releases/download/v0.2.0/revcut-0.2.0.tgz) or use the separately maintained [Homebrew tap](https://github.com/xixihhhh/homebrew-tap).

```sh
npm install --global https://github.com/xixihhhh/revcut/releases/download/v0.2.0/revcut-0.2.0.tgz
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

`revcut_plan` returns a draft, `revcut_explain` reports a language and cue’s evidence, and `revcut_propose_shorter` checks a shorter suggestion for an unlocked timing conflict. Pass an existing `--plan confirmed.json` to inspect a locked review. The server never approves, edits, renders or calls a paid model. See [the Agent Skill](skills/revcut/SKILL.md) and [security boundary](SECURITY.md).

## Develop

```sh
npm ci
npm run check
npm run browser
```

The browser check requires Google Chrome. See [contributing](CONTRIBUTING.md) for the offline build, media fixture and regression tests. [MIT](LICENSE).
