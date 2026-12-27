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
