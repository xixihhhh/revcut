# RevCut v0.4.1

[Open the offline review desk](https://xixihhhh.github.io/revcut/) · [Try Isochronous Dub Fit](https://xixihhhh.github.io/revcut/dub-review-demo.html#dub-fit) · [中文指南](https://github.com/xixihhhh/revcut/blob/v0.4.1/README.zh-CN.md)

- **Full MCP 2026 Tool Annotations (4/4 tools)**: Every read-only MCP tool (`revcut_plan`, `revcut_explain`, `revcut_propose_shorter`, `plan_isochronous_dub`) now exposes explicit `annotations` (`title`, `readOnlyHint: true`, `destructiveHint: false`, `idempotentHint: true`, `openWorldHint: false`), verified by stdio `tools/list` integration tests.
- **Official Plugin Directory Manifest & Brand Icon**: Added `.claude-plugin/plugin.json` and a bespoke 512×512 PNG brand icon (`.claude-plugin/icon.png`), passing `claude plugin validate --strict .` with 0 `ICON_MISSING` and 0 `MANIFEST_NOT_FOUND`.
- **Preserved v0.4.0 Isochronous Dub Fit & M&E Guarantees**: Pitch-preserving FFmpeg `atempo` (`0.85x`–`1.25x`), `-16 LUFS` normalization, integer 48 kHz M&E ducking, multilingual FCPXML / OTIO / manifest export, and read-only PR conflict gating remain unchanged and verified.
