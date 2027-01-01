# RedditNSFW preferences

## Local preferences

The user judges feed responsiveness by whether pictures are ready as they scroll into view during continuous browsing. Keep image sizes stable and native controls available. Recovery should happen automatically in the original media area without clicks, prompts or new tabs.

The user pastes reports into chat and wants a concise diagnostic summary followed by the complete, losslessly compressed evidence in the same report. Keep **Copy log** within reach while scrolling and downloads available as a backup. Preserve the entire session, including repeated observations, timestamps and complete post and image snapshots. Never cap or truncate the history. The user wants supplied reports incorporated into one private, local SQLite history outside the repository so later investigations can compare sessions and versions.

When a safe fix is unclear, the user welcomes a diagnostics-only update and can supply a fresh log from the affected tab. Include quiet, inexpensive diagnostics with each fix to verify it in live use.

For multi-step code reviews, lay out the steps in order and report progress as each finishes.

The user wants to weigh changes to how the userscript is maintained or installed, how much history survives, how often the feed is scanned and which media requests are suppressed. Explain practical trade-offs and evidence before changing those policies. They prefer standard modules with an established bundler and one readable, directly installable userscript at the existing path.

See [AGENTS.md](AGENTS.md#scope-and-permissions) for permissions, [Debugging](docs/DEBUGGING.md#first-debugging-pass) for interpreting reports and [Architecture](docs/ARCHITECTURE.md#recovery-safeguards) for recovery constraints.
