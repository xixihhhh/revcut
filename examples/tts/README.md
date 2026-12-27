# Local speech candidates

Use a trusted local module. Node runs it with the current account's permissions. Do not open an adapter named by an untrusted project. Neither bundled adapter contacts a paid service.

- `reference.mjs` produces a deterministic acoustic test signal so a headless build can test timing and approval gates. It does not translate or speak.
- `local-speech.mjs` uses a locally installed macOS voice via `say`, or eSpeak NG on other systems. Select a voice with `REVCUT_VOICE`. Confirm the installed voice actually speaks the chosen language. The example does not fetch voices.

From a source checkout, create a draft and a separate set of previews.

```sh
revcut demo --out edit
revcut synthesize --plan edit/plan.json --tts-adapter ./examples/tts/reference.mjs --translations ./examples/tts/words.json
```

You can also generate previews while creating a new draft with `revcut plan --project edit/project.json --out draft.json --tts-adapter ./examples/tts/local-speech.mjs --candidates edit/previews --translations ./examples/tts/words.json`. Candidate directories must be new and inside the project. Keep synthesis and confirmation separate.

## Contract

Export a named `synthesize` or default function taking one frozen request. It receives `lang`, `key`, `text`, `sourceText`, `speaker`, `action`, `reasonCode`, `sampleRate` and `maxFrames`. Return PCM16 mono or stereo WAV bytes as a Buffer or Uint8Array, or return `{wav, translation}`. Async functions are supported. There is no voice-cloning input. Only unlocked `REVOKE_APPROVAL` and `ADD_REQUIRED` entries reach the adapter. The program skips `AUTO_REMAP`, unresolved identities, timing conflicts and archived lines.

`--translations` accepts a JSON array of `{lang,key,translation}` for eligible cues. When an entry is omitted, `text` defaults to the revised source text for preview. The adapter may supply a replacement translation. No translation is automatically approved.

## Review and sign back

Open the unconfirmed project and use the new WAVs as replacement recordings, or review a copy of `edit/candidates/decisions.json` manually. Each proposed decision starts unlocked. The replacement's text, voice, timing and lock fields are false. For every line check wording, speaker, the exact recording and window. Only after review, set the respective approval fields and both locks to true, include the remaining human decisions, and save the combined choices separately. Do not edit the original project or draft.

```sh
revcut plan --plan edit/plan.json --decisions edit/reviewed.json --confirm "Editor name" --out edit/signed.json
revcut apply --plan edit/signed.json --out edit/delivery
```

The CLI rechecks the project, decision digest, prior recordings, file hashes and available windows. A synthetic timing fixture is unsuitable for release.
