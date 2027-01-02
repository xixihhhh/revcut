---
name: revcut
description: Compare two video master timelines against approved multilingual subtitles and PCM WAV takes. Explain changed prices, shifted cues, timing conflicts and ambiguous identities, then verify a human-approved local rebuild.
---

# RevCut

Use this skill for revision work with an old master, a new cut and reviewed language assets. Keep the originals and human decisions immutable. Never submit project audio to a remote service.

## Install

Use Node.js 22.14 or newer. FFmpeg and ffprobe must be on PATH for rendering and verification. Use either the versioned release or the Homebrew tap.

```sh
npm install --global https://github.com/xixihhhh/revcut/releases/download/v0.5.0/revcut-0.5.0.tgz
revcut --version
```

```sh
brew install xixihhhh/tap/revcut
```

## Deliver approved tracks

Use `revcut apply --plan confirmed.json --me-track me.wav` only with an authorized bed. Recheck both mixes and independent stems via `verify`, then use `export-nle --to fcpxml|otio|manifest --plan confirmed.json`. Review clipping counts and language selection. A TTS adapter runs as local code. Only use a trusted module explicitly selected by the user. Keep candidate translations and recordings pending until independently reviewed.

## Inspect

1. Work inside a local project directory. For a disposable example run `revcut demo`, then open `revcut-demo/plan.md`.
2. Run `revcut plan --project project.json --out review.json`. Choose a fresh name. The command also creates `review.md`.
3. Report the reuse denominator, changed source wording, affected language and cue, reason code, evidence and exact overrun. A short translation is a proposal. Changing text or voice requires independent approval.
4. Treat `lockedByHuman` as immutable. Leave revoked, ambiguous or missing takes unresolved. Do not infer which duplicate belongs where, alter approval flags, forge a reviewer identity, change playback speed or bypass a stale hash.
5. For a blocked price or term, request a reviewed new translation and recording. For timing, compare a re-recording against explicitly available silence. Preserve the earlier revisions.

## Build only after explicit review

Read CutBridge 1.0 and standalone dialogue tables directly. For native CapCut, FCPXML or OTIO inputs, use the installed CutBridge 0.6 converter via `--cutbridge PATH`. For a text-only comparison, import with `--subtitles-only` and use `export-srt` after the reviewer signs. Never treat a text review as voice approval.

A human can select candidates, edit translations, adjust timing and lock individual choices without a prewritten decision file. A human can export `confirmed.json` from the [offline review desk](https://xixihhhh.github.io/revcut/) or confirm a reviewed decisions file with the CLI. Never self-confirm. When the user has provided the approved plan and requested a local build, use a fresh destination.

```sh
revcut apply --project project.json --plan confirmed.json --out delivery
revcut verify --project project.json --plan confirmed.json --out delivery
revcut export-manifest --project project.json --plan confirmed.json --lang en --out shot-manifest.json
```

Check every requested language, duration, subtitle interval and verification result. Report failed checks directly. Preserve earlier deliveries.

## Isochronous Dub Fit & CutBridge Timeline Patch v1

Run `revcut fit --project project.json` (or `--slots slots.json`) to compare localized dub durations against source speech slots and neighboring guard gaps. Each cue is classified as `green` (`<=1.05x`), `amber` (`1.05x`–`1.25x`, fitted with pitch-preserving FFmpeg `atempo` within `0.85x`–`1.25x`), or `red` (`>1.25x` or severe collision, marked `needs_script_trim` with target seconds and suggested trim counts; never chipmunk-accelerated). Add `--apply --out fitted` (and optional `--me-track me.wav`) to render aligned 48 kHz `-16 LUFS` WAVs and `fit-report.json`.

Run `revcut patch --fit-report fitted/fit-report.json --fps 24 --out dub.timeline-patch.v1.json` (or `--project project.json` / `--slots slots.json`) to deterministically compile the green/amber fitted tracks, exact slot timecodes, 48 kHz channel metadata and red `needs_script_trim` markers into a standard `cutbridge.timeline-patch.v1` JSON (`attach_dub_track`) ready for `cutbridge patch` or `cutstudio`.

## MCP

Start `revcut mcp --project project.json` over stdio. The host chooses the project. `revcut_plan` reads the plan, `revcut_explain` accepts a language and cue key, `revcut_propose_shorter` checks an unapproved shorter suggestion for a timing conflict, `plan_isochronous_dub` evaluates multilingual dub-slot ratios, guard-gap collisions, `atempo` chains and copy-trim advice, and `export_timeline_patch` compiles deterministic `cutbridge.timeline-patch.v1` JSON (`attach_dub_track`). All 5 tools are strictly read-only; the MCP server cannot confirm or write a plan, modify a lock or render media.
