# RevCut v0.3.0

[Open the offline review desk](https://xixihhhh.github.io/revcut/) · [中文指南](https://github.com/xixihhhh/revcut/blob/v0.3.0/README.zh-CN.md)

- Run `revcut apply --plan confirmed.json --me-track me.wav` to keep separate dry and mixed programs at 48 kHz. Check the clipping count in the receipt.
- Run `revcut export-nle --plan confirmed.json --to fcpxml` for a Final Cut bundle. Choose `otio` or `manifest` for other editors. The [interchange tests](https://github.com/xixihhhh/revcut/blob/v0.3.0/tests/nle.test.ts) exercise CutBridge 0.6 and OpenTimelineIO 0.18.1. Validate layout in your own editor.
- Use [local TTS adapters](https://github.com/xixihhhh/revcut/tree/v0.3.0/examples/tts) only on pending revoked or new lines. Generated takes remain unlocked and unapproved.
- Open a project without a decisions file. Choose the original cue, edit the translation, select a project recording and adjust timing. Lock each reviewed choice before exporting a confirmed plan.
- Use `revcut import --subtitles-only` with aligned translated SRT files to review words before recording. Export approved subtitles with `revcut export-srt`. These approvals cannot produce audio.
- Import CutBridge visual manifests and standalone dialogue tables. An installed CutBridge 0.6 converts readable CapCut/Jianying, FCPXML bundles and OTIO for direct import.
- Build and independently check stems one take at a time. The included stress test verifies 600 takes over 30 minutes at a hard 256-descriptor limit against an independently computed pair of dry and mixed PCM digests.
- Use the [read-only Action](https://github.com/xixihhhh/revcut/tree/v0.3.0/action) to block unresolved deliveries. The [local MCP server](https://github.com/xixihhhh/revcut/blob/v0.3.0/MCP.md) never approves a plan.

Use Node.js 22.14+ with FFmpeg and ffprobe for audio delivery. The checksum covers the CLI archive. The course ZIP contains two silent videos and synthetic voice tracks. A confirmation binds the review to the inputs and a self-declared reviewer.
