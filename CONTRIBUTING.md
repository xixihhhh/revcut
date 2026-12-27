# Contributing to RevCut

Use Node.js 22.14+ with npm, a local FFmpeg and ffprobe. Browser tests also need Google Chrome.

```sh
npm ci
npm run check
npm run browser
```

The browser check starts its own loopback server on port 4288, uses Chrome with a mock keychain and closes it. To work interactively run `npm run serve` separately. Open [the local desk](http://127.0.0.1:4288/revcut/). Stop that server before running browser or capture scripts.

## Changes worth testing

1. Add a minimal, redistributable example that fails before the fix. Include exact cue identities, allowed results, violated permissions and expected timing.
2. Test the pure merge and the CLI or browser pathway that consumes it. For media changes, assert decoded output samples and subtitles. Include at least one corrupted delivery.
3. Keep JSON Schema, strict types, fixture and both READMEs consistent. Do not broaden automatic identity matches on text alone. Protect existing locks.
4. Run `npm run build` after website changes and commit the generated `docs/` tree alongside `web/`. Check a narrow screen and offline playback. Do not edit the generated bundle directly.
5. Submit a pull request with the change in review counts, compatibility implications and commands run. Remove private recordings, paths, tokens and customer names.

## Fixture and captures

The committed course contains all necessary assets. No TTS is used during CI or normal use. `npm run fixture` regenerates the project and proposed decisions from the committed media. `npm run course` rebuilds silent example masters in Chrome and FFmpeg. Run `npm run fixture` again after media changes to refresh SHA-256 records. `npm run media` records the real browser desk and renders social artwork from a current build. Finish with `npm run build:web`.

See [the course notes](examples/course/README.md) for optional voice authoring and [the protocol](src/spec/README.md) for extension rules. Report vulnerabilities privately according to [SECURITY.md](SECURITY.md).
