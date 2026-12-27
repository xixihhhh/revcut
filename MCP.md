# RevCut 0.2.0 · local MCP server

Install the exact [GitHub release](https://github.com/xixihhhh/revcut/releases/tag/v0.2.0) with Node.js 22.14+. Compare the SHA-256 of the downloaded archive with the release checksum before installing.

```sh
curl -fLO https://github.com/xixihhhh/revcut/releases/download/v0.2.0/revcut-0.2.0.tgz
curl -fLO https://github.com/xixihhhh/revcut/releases/download/v0.2.0/revcut-0.2.0.tgz.sha256
shasum -a 256 -c revcut-0.2.0.tgz.sha256
npm install --global --ignore-scripts ./revcut-0.2.0.tgz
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

The default project is the included synthetic example. To review your own local project append `--project` and an absolute path to `project.json` to the arguments. Tools are read-only. `revcut_plan` returns a draft, `revcut_explain` shows the evidence for one cue and `revcut_propose_shorter` checks a suggestion. Human confirmation, audio assembly and independent verification stay outside MCP.

The client receives project data. Choose a client whose data policy permits the material. No hosted endpoint or public npm package is required. The root `server.json` points to these manual installation instructions.
