# RevCut read-only check

Use the released composite action from a trusted commit. For production, replace the example version with its reviewed 40-character Git commit. This action needs a GitHub-hosted Linux runner, read-only checkout and a workspace-relative input path. Do not use a pull request's own checkout as the action implementation.

```yaml
name: RevCut review
on: [pull_request]
permissions:
  contents: read
jobs:
  check:
    runs-on: ubuntu-24.04
    timeout-minutes: 5
    steps:
      - uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1
        with:
          persist-credentials: false
      - uses: xixihhhh/revcut@v0.5.0
        with:
          mode: plan
          input: fixtures/project.json
```

Only `mode: plan` is accepted. Review conflicts fail the check. A subtitle-only project or missing or changed recording cannot pass the audio delivery gate. Referenced WAVs and any bound masters are checked relative to the project file, limited to 64 MiB per file and 1 GiB in total. This check never confirms a plan or renders the audio. Verify delivered stems separately.

The `status` output is `pass`, `fail`, `unverified` or `error`. Only pass exits zero. Inputs must be regular files within the checkout, up to 16 MiB, without symlinks, hard links or traversal. The parser has a 30-second limit and receives a blank environment and read-only access under Node's permission model. No PR scripts or installation hooks execute. The stable summary template includes the verdict and allowlisted nonnegative counts only. No paths, names, customer dialogue, raw errors or artifacts are published. Use synthetic inputs for public PRs. A hosted runner still receives any files you check out.

Rebuild the committed bundle with `npm ci && npm run build:action` using Node 24 and verify with `npm run test:action`. CI rejects changes between the source and the shipped bundle.
