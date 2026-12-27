# Security

Report vulnerabilities through [private vulnerability reporting](https://github.com/xixihhhh/revcut/security/advisories/new). Please include the RevCut, Node.js and FFmpeg versions, minimal reproduction steps and the expected guard. Use invented dialogue and test signals. Keep customer files, credentials, private voices and signed URLs out of public issues.

The active release line is 0.1.x. Use a patched local FFmpeg and a current supported Node.js release.

## Trust boundary

- A project names its relative WAV files and may explicitly bind local video masters by SHA-256. Resolved asset paths must remain inside the project directory. Source URIs are interchange metadata. RevCut never fetches them.
- Project paths and decision files are inputs to trusted local tools. Review a bundle in an isolated directory before processing it. Do not run untrusted media jobs with elevated privileges. The tool does not sandbox FFmpeg.
- Review digests detect changes to the plan, project and decisions. They do not authenticate the reviewer or protect files against a person with write access. Keep the original project, confirmed plan and delivery under appropriate access control.
- MCP provides read-only tools for a host-selected project. Its responses include local translations, filenames and evidence. Connect only to a model host trusted with this information.
- The web app caches its bundled example within the RevCut service worker scope. User-selected folders are read in memory. Use a trusted origin. Only caches with the `revcut-pwa-` prefix are rotated.

Current limitations and input requirements are described in the [README](README.md).
