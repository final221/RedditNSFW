# RedditNSFW agent workflow

## Start

Read and apply [context.md](context.md) at the start of every task. Preserve protected sections when maintaining preferences.

Read the [README](README.md), [architecture](docs/ARCHITECTURE.md), [script inventory](docs/SCRIPTS.md), [package scripts](package.json) and build entrypoints for [verification](build/agent-verify.js), [commits](build/agent-commit.js), [versioning](build/build.js) and [documentation sync](build/sync-docs.js).

## Scope and permissions

- Discussion, assessment, comparison and optional proposals stay read-only. Do not build until the user selects work for implementation.
- An authorized performance or reliability investigation includes adding low-cost diagnostics in the same change when important questions remain. Follow the [first debugging pass](docs/DEBUGGING.md#first-debugging-pass).
- The user authorizes routine maintenance of durable preferences and project knowledge. If [context.md](context.md) stays unchanged, explain why before finishing.
- Keep process rules here. Add tooling or process documentation only when it reduces upkeep without compromising userscript correctness or clarity.

## Project changes

1. Update tests for behavior changes. Keep package scripts aligned with their build entrypoints.
2. Follow the [README workflow](README.md#workflow) even for documentation alone. Use the same no-bump mode for exploratory checks without a release. Aim for zero warnings and report every warning or skipped check.
3. After successful verification, commit and push ordinary project changes unless the user asks to hold publication. The user authorizes this through the [configured SSH origin](README.md#hosting) without per-commit confirmation. Use existing SSH authentication within the approval gates. If the helper commits but its push fails, run `git push` directly and confirm `main` matches `origin/main`.

### Releases

| Increment | Use for |
| --- | --- |
| `patch` | Plumbing, documentation releases, refactors, tests, metadata and behavior-preserving maintenance |
| `minor` | New visible behavior, recovery paths or supported Reddit cases |
| `major` | Breaking changes to usage, installation, runtime expectations or the repository interface |

## Userscript safeguards

- Keep [Image Recreation](src/userscripts/reddit-image-recreation.user.js) as the sole maintained entrypoint for the [supported hosts](docs/ARCHITECTURE.md#shared-assumptions). Preserve both [intake examples](docs/SCRIPTS.md#intake-references) unless the user explicitly requests edits.
- Maintain a valid Tampermonkey header. Increment `@version` for every `.user.js` change, including under `BUMP=none`. Keep `SCRIPT_VERSION` in sync so field reports identify the installed script.
- Flag proposals that mix direct unblurring with media reconstruction or hinder live debugging. Preserve the [recovery safeguards](docs/ARCHITECTURE.md#recovery-safeguards). Extract helpers before extending difficult code.
- Gate and document console output. Preserve the [full session trace](docs/DEBUGGING.md#combined-export).

## Documentation

Update the affected guides in the same change as behavior, flags, hooks, layout or workflow. Use the [README map](README.md#repo-layout) to choose the guide. Update README, Architecture, Debugging and Tuning together for public hooks or entrypoints.

Change the [catalog](src/script-catalog.js) for inventory edits. Include regenerated README and Scripts output, [changelog](docs/CHANGELOG.md) and [version](build/version.txt) when applicable.

## Tooling

After repeated Windows sandbox refresh errors from `apply_patch`, use direct shell edits for the rest of the turn. Run dependent Git setup steps in sequence.
