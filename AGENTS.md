# RedditNSFW agent workflow

## Start

Read and apply [context.md](context.md) at the start of every task. Preserve protected sections when maintaining preferences.

Read the [README](README.md), [architecture](docs/ARCHITECTURE.md), [script inventory](docs/SCRIPTS.md), [package scripts](package.json) and build entrypoints for [bundling](build/bundle.js), [verification](build/agent-verify.js), [commits](build/agent-commit.js), [versioning](build/build.js) and [documentation sync](build/sync-docs.js).

## Scope and permissions

- Skip builds for discussion, assessments, comparisons and proposals.
- An authorized performance or reliability investigation includes adding low-cost diagnostics in the same change when important questions remain. Follow the [first debugging pass](docs/DEBUGGING.md#first-debugging-pass).
- When the user supplies a complete RedditNSFW report for this project, import it into the [private local history](docs/DEBUGGING.md#private-local-history) and verify the import before analysis, unless they opt out. Use only supplied reports. Keep logs, database files and extracts outside Git. If import fails, preserve the original and report the gap.
- The user authorizes routine maintenance of durable preferences and project knowledge. If [context.md](context.md) stays unchanged, explain why before finishing.
- Keep repository process rules in this file.

## Project changes

1. Keep package scripts aligned with their build entrypoints.
2. Follow the [README workflow](README.md#workflow) even for documentation alone. Use the same no-bump mode for exploratory checks without a release. Aim for zero warnings and report every warning or skipped check.
3. After successful verification, commit and push ordinary project changes unless the user asks to hold publication. The user authorizes this through the [configured SSH origin](README.md#hosting) without per-commit confirmation. Use existing SSH authentication within the approval gates. Follow the [publication checks](README.md#publication-checks) on retries.

### Releases

| Increment | Use for |
| --- | --- |
| `patch` | Plumbing, documentation releases, refactors, tests, metadata and behavior-preserving maintenance |
| `minor` | New visible behavior, recovery paths or supported Reddit cases |
| `major` | Breaking changes to usage, installation, runtime expectations or the repository interface |

## Userscript safeguards

- Keep [Image Recreation](src/userscripts/reddit-image-recreation.user.js) as the sole generated installable file for the [supported hosts](docs/ARCHITECTURE.md#shared-assumptions). Preserve both [intake examples](docs/SCRIPTS.md#intake-references) unless the user explicitly requests edits.
- Make source changes in the [runtime modules](docs/ARCHITECTURE.md#runtime-modules). Increment `SCRIPT_VERSION` in [config](src/config.mjs) whenever the generated `.user.js` changes, including under `BUMP=none`. Commit the regenerated script alongside the sources.
- Flag proposals that mix direct unblurring with media reconstruction or hinder live debugging. Preserve the [recovery safeguards](docs/ARCHITECTURE.md#recovery-safeguards).
- Gate and document console output. Preserve the [full session trace](docs/DEBUGGING.md#combined-export).

## Documentation

Use the [README map](README.md#repo-layout) to choose the guide. Update README, Architecture, Debugging and Tuning together for public hooks or entrypoints.

Change the [catalog](src/script-catalog.js) for inventory edits. Include regenerated README and Scripts output, [changelog](docs/CHANGELOG.md) and [version](build/version.txt) when applicable.

## Tooling

After repeated Windows sandbox refresh errors from `apply_patch`, use direct shell edits for the rest of the turn. Run dependent Git setup steps in sequence.
