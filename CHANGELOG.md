# RevCut v0.5.0

Released 2027-01-02

- Add the deterministic **CutBridge Timeline Patch v1** compiler (`src/core/timeline-patch-export.ts`) and `revcut patch` CLI command to compile RevCut Isochronous Dub Fit plans and applied FFmpeg fit reports (green/amber fitted tracks, exact slot timecodes & frames, channel/sample-rate metadata, and red `needs_script_trim` markers) into standard `cutbridge.timeline-patch.v1` JSON (`attach_dub_track`) for direct ingestion by `cutbridge patch` or `cutstudio`.
- Add the 5th read-only MCP tool `export_timeline_patch` with complete MCP 2026 tool `annotations` (`title`, `readOnlyHint: true`, `destructiveHint: false`, `idempotentHint: true`, `openWorldHint: false`), verified over real stdio `tools/list` and `tools/call`.
- Add a live `cutbridge.timeline-patch.v1` JSON preview and 1-click browser-local download button to `dub-review-demo.html#dub-fit` across `zh→en`, `zh→ja`, and `zh→es`.

# RevCut v0.4.1

Released 2027-01-02

- Add full MCP 2026 tool `annotations` (`title`, `readOnlyHint`, `destructiveHint`, `idempotentHint`, `openWorldHint`) across all 4 read-only MCP tools (`revcut_plan`, `revcut_explain`, `revcut_propose_shorter`, `plan_isochronous_dub`) with explicit stdio `tools/list` assertions.
- Add `.claude-plugin/plugin.json` and a bespoke 512×512 PNG brand icon (`.claude-plugin/icon.png`) for Claude Plugin Directory readiness (`claude plugin validate --strict .` passes with 0 `ICON_MISSING`).

# RevCut v0.4.0

Released 2026-12-30

- Add the **Isochronous Dub Fit** engine (`src/core/dub-fit.ts`) with exact `ratio = dubDuration / slotDuration` analysis, guard-gap & next-cue collision detection, and three explicit status tiers: `green` (`<=1.05x`), `amber` (`1.05x`–`1.25x` pitch-preserving FFmpeg `atempo` bounded to `0.85x`–`1.25x`), and `red` (`>1.25x` or severe collision, marked `needs_script_trim` with target duration and copy-trim guidance — never chipmunk-accelerated).
- Add the `revcut fit` CLI command supporting read-only planning and `--apply` execution with pitch-preserving `atempo`, exact frame-level silence padding, two-pass `-16 LUFS` EBU R128 loudness normalization, M&E-ready aligned WAV stems and structured `fit-report.json`.
- Add the read-only `plan_isochronous_dub` MCP tool for evaluating project or custom multilingual dub slots over stdio.
- Add the interactive Isochronous Dub Fit slot-alignment & audition panel to the offline dub review page (`zh→en`, `zh→ja`, `zh→es`) with real FFmpeg-fitted Ogg Opus playback and live collision-to-zero visualization.

# RevCut v0.3.0

Released 2026-12-27

- Duck a mono or stereo M&E bed beneath the dialogue using an integer sample clock. Verify the dry stem and the complete mixed program independently.
- Package multilingual FCPXML, OTIO and visual manifest timelines, approved subtitle lanes and human review markers. Validate the published build before export.
- Generate unlocked, unapproved replacement candidates from trusted local modules. Preserve the existing review gates and every automatic remap.

# RevCut v0.2.0

Released 2026-12-27

- Stream verified PCM and independently check every sample and silence interval with bounded file handles. Added a 600-take, 30-minute regression under a 256-descriptor hard limit.
- Read CutBridge logical dialogues, cross-shot fragments and native edits via the installed converter. Stable dialogue IDs survive a 100 ms translation of the program clock.
- Review subtitles without WAVs and export approved SRT. Keep text-only approval separate from voice approval.
- Choose candidates, translations, project recordings and timing in the offline desk. Export locked choices or a confirmed plan. Compare bound local master videos.
- Add a read-only conflict gate, MCP installation metadata and contributor templates.

# RevCut v0.1.0

Released 2026-12-27 · [Review the sample](https://xixihhhh.github.io/revcut/) · [中文指南](https://github.com/xixihhhh/revcut/blob/main/README.zh-CN.md)

The first release compares two master timelines with existing language tracks and records the evidence behind each decision.

- Keep approved translations and recordings when the same cue moves. Revoke approvals on changed dialogue, prices, numbers, roles or negation.
- Preserve ambiguous candidates and orphaned work. Report overrun down to the microsecond without accelerating speech.
- Review a 22-second checkout course edited down to 19.4 seconds. Compare Chinese, English and Japanese speech and export confirmed plans and SRT offline.
- Rebuild mono 48 kHz PCM WAV stems locally. Read back the timing, sample content, silence, subtitle text and FFprobe stream metadata.
- Exchange shot-manifest v1.0 data, run the stdio MCP server or use the included Agent Skill.

The attached CLI archive includes the example and bundled runtime. Node.js 22.14+, FFmpeg and ffprobe are the local prerequisites. The course ZIP contains two silent master videos, per-line synthetic speech, the project and suggested decisions. The SHA-256 file covers the CLI archive.

A confirmed review is an integrity record. The reviewer name is self-attested. Stable dialogue IDs or unique source ranges are essential for automatic reuse. No reconstruction from flattened video, translation service, voice cloning or automatic voice acceleration is included.
