# RevCut 0.5.0 · local MCP server

Install the exact [GitHub release](https://github.com/xixihhhh/revcut/releases/tag/v0.5.0) with Node.js 22.14+. Compare the SHA-256 of the downloaded archive with the release checksum before installing.

```sh
curl -fLO https://github.com/xixihhhh/revcut/releases/download/v0.5.0/revcut-0.5.0.tgz
curl -fLO https://github.com/xixihhhh/revcut/releases/download/v0.5.0/revcut-0.5.0.tgz.sha256
shasum -a 256 -c revcut-0.5.0.tgz.sha256
npm install --global --ignore-scripts ./revcut-0.5.0.tgz
revcut --version
```

Configure a **stdio** server in a trusted local client. The command must resolve to the reviewed installation.

```json
{
  "mcpServers": {
    "revcut": { "command": "revcut", "args": ["mcp"] }
  }
}
```

The default project is the included synthetic example. To review your own local project append `--project` and an absolute path to `project.json` to the arguments. All 5 tools are read-only with complete MCP 2026 annotations. `revcut_plan` returns a draft, `revcut_explain` shows the evidence for one cue, `revcut_propose_shorter` checks a suggestion, `plan_isochronous_dub` analyzes dub-to-slot timing ratios, guard-gap intrusions, pitch-preserving `atempo` chains (`0.85x`–`1.25x`) and `needs_script_trim` copy-trim guidance for red cues, and `export_timeline_patch` deterministically compiles Isochronous Dub Fit results into standard `cutbridge.timeline-patch.v1` JSON (`attach_dub_track` + red `needs_script_trim` review flags) for `cutbridge patch` or `cutstudio`. Human confirmation, audio assembly and independent verification stay outside MCP.

The client receives project data. Choose a client whose data policy permits the material. No hosted endpoint or public npm package is required. The root `server.json` points to these manual installation instructions.
