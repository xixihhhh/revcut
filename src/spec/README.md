# RevCut project v1

[JSON Schema](project.schema.json) · [TypeScript definitions](types.ts) · [Example](../../examples/course/project.json) · [Decisions](../../examples/course/decisions.json)

## Project

`schema` is `revcut.project.v1`. The three inputs are `baseMaster`, `revisedMaster` and `localizedTracks`. A language key maps to a list of assets keyed to base cues. A missing asset needs a new recording. Unknown project fields are rejected.

Time ranges are half-open, with integer microseconds from zero. All timestamps and durations must be safe integers. `startUs` and `endUs` use the program clock. `source.inUs` and `source.outUs` describe the source range. Cue order follows the program clock. The loader rejects reversed intervals and out-of-bounds fades. Overlapping usable windows require review. SRT rounds to the nearest millisecond and output WAV boundaries to the nearest 48 kHz sample using integer arithmetic. An input WAV duration is the ceiling of the exact sample count in microseconds.

A master has a version, duration and ordered cues. Optional `media` binds a local video path and SHA-256. Optional `fps` and `aspectRatio` are interchange metadata. A cue has a key, text, speaker and window. `key` is unique inside one cut. `id` is the optional editor-issued identity across cuts. A list index, filename or equal text does not establish identity. Source URIs are treated as opaque references.

An asset stores its `baseKey`, translation, increasing revision, speaker, WAV path, byte-level SHA-256, measured duration and four independent fields. `textApproved`, `voiceApproved` and `timingApproved` concern the current revision. `lockedByHuman` prevents replacement of a human decision. Prior approved wording and reviewer can be recorded in `history`. The original candidate and history remain in plan evidence.

## Review and replay

1. Prefer an exact stable ID. Otherwise use an unambiguous matching source range. Duplicate candidates and weak text matches are left for review. A new unrelated ID creates a new cue and archives any unused old candidate.
2. Compare source speaker, wording and semantic revision before considering reuse. Number and negation checks classify the reason. All other source text changes also revoke approval. Effective flags on a plan entry are separate from the retained original.
3. Exclude protected fades. Check the WAV length and neighboring windows. Keep integer `overrunUs` alongside readable `overrunMs`. Any human window change must overlap its original cue and cannot exceed available silence or cross another approved window.
4. For each unresolved language and cue, supply exactly one decision marked `lockedByHuman: true`. Use `baseKey` to disambiguate a candidate. A replacement is a complete asset with a higher revision, independent approvals and a lock. Changed dialogue needs a new recording and changed wording. A speaker-only change needs a new recording. New lines use the revised key for the new asset.
5. Never submit an override for an automatic remap or an archived item. To revise a protected original, the human owner must first deliberately release the lock in a new project revision. Generate a fresh plan. No command clears a lock.
6. Confirm against a freshly recomputed `revcut.plan.v1`. Its base and revised hashes cover the respective master JSON. The project hash also covers approvals and history. Canonicalization recursively sorts object keys, preserves array order and serializes UTF-8 JSON. SHA-256 binds the plan, reviewer label and decisions. Apply replays these checks and verifies selected WAVs. A review is a self-attested record, not a digital signature.

A candidate choice and an explicit silence loan look like this.

```json
[
  { "lang": "en", "key": "6", "baseKey": "3", "lockedByHuman": true },
  { "lang": "en", "key": "4", "baseKey": "4", "window": { "startUs": 6400000, "endUs": 8800000 }, "lockedByHuman": true }
]
```

Use the complete example file for playback. The short fragment above omits decisions for other conflicts.

## Interchange

Import reads `schema_version: "1.0"` shot manifests with absolute `timeline_in_s` and `timeline_out_s`, and optional `source_uri`, `source_in_s` and `source_out_s`. Use `dialogue` or `text` plus optional `dialogue_id` and `speaker`. When neither text field exists, per-shot `subtitles` provide absolute `start_s`, `end_s` and `text`. Silent shots affect program duration. SRT-only masters have local keys such as `line-1`. Their timestamps cannot prove cross-cut identity.

Export creates a dialogue-oriented video track with `source_tool` and `source` set to `revcut`, original source intervals, revised program intervals, absolute localized captions and `extensions.revcut` provenance. A master without frame metadata defaults to 24 fps and 16:9 for interchange. A purely SRT-based project must supply `--source` when exporting. Video effects, transitions, silent editorial layers and arbitrary NLE project structures are outside this format.

## Subtitle-only reviews and cross-shot identity

An optional `reviewMode: "subtitles"` on a project and its plan selects text-only validation. Every asset must omit `wav` and set `voiceApproved` to false. Confirmed translations and timings can be exported as SRT. Supply checked recordings in a new project before rendering or verifying audio. A changed plan, project, review mode, reviewer or decision invalidates the bound digest.

For a CutBridge manifest with a `dialogues` companion, read one cue per `dialogueId`, with integer program microseconds and its semantic revision. Compare display fragments against the intersection of the shot and utterance. Legacy complete cues repeated across two shots can also be recovered. Local fragment identities bind displays within the document only. Missing cross-version identity needs review unless an unambiguous source interval survives. Keep the original manifest for its multi-source segment mapping. Exporting a dialogue projection with `--source` needs a real flattened master with those program windows.
