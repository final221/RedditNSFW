# RedditNSFW

Current: **1.12.1**

[Reddit Image Recreation](src/userscripts/reddit-image-recreation.user.js) is a Tampermonkey userscript for `www.reddit.com` and `sh.reddit.com`. It handles images, galleries and video in Reddit’s NSFW media containers.

## Current Scripts

<!-- SCRIPT_SUMMARY_START -->
- `Reddit Image Recreation` -> `src/userscripts/reddit-image-recreation.user.js`: Tries Reddit's native reveal first and recovers missing media inside the post.
<!-- SCRIPT_SUMMARY_END -->

Install or update the linked `.user.js` file in Tampermonkey, enable it and reload Reddit. Disable any old standalone Auto Unblur installation to avoid overlapping behavior. The [changelog](docs/CHANGELOG.md) tracks repository releases. The userscript has its own `@version`, currently `1.53`. **Copy log** reports the version running in the tab.

## Recovery behavior

Recovery should be seamless. The script keeps media in the original card, leaves native controls and gallery navigation available, and requires no recovery clicks or new tabs.

- **While scrolling**, nearby sharp pictures can start loading early. Marked decorative backdrops are hidden by default. [Tuning](docs/TUNING.md) explains how to change either behavior.
- **When a post stays empty**, the script can rebuild it from post metadata. Eligible transient failures get one silent retry. A denied request can still leave the card empty.
- **When a player is present**, Reddit keeps control. Two [specific failures](docs/ARCHITECTURE.md#seamless-inline-playback) can trigger an inline substitute for an empty RedGIFs embed or a failed GIF preview. Provider restrictions and unavailable originals can prevent playback.

## Field Logs

1. Keep the affected post in view. Click **Copy log** at the bottom right **in the affected tab before reloading**. Each tab has its own history.
2. If copying is blocked, press **Ctrl+C** or **⌘C** in the selected report, or choose **Download log**. The console command `log()` also downloads `reddit-nsfw-log.txt`.
3. Review the report before sharing. It includes visited pages, post links and media URLs. The script keeps the trace in memory and sends no log automatically.

See [Debugging](docs/DEBUGGING.md#first-debugging-pass) for what to compare across tabs and what a log can establish.

## Repo Layout

| Task | Start here |
| --- | --- |
| Find the script, hosts and settings | [Generated inventory](docs/SCRIPTS.md) and [catalog](src/script-catalog.js) |
| Follow a post from discovery through recovery | [Architecture](docs/ARCHITECTURE.md) |
| Adjust loading, recovery or diagnostics | [Tuning](docs/TUNING.md) |
| Interpret reports or check a change | [Debugging](docs/DEBUGGING.md) |
| Review historical HTML examples | [Image failure](Image%20failure.txt) and [Video failure](Video%20Failure.txt) |
| Work on the repository | [Agent workflow](AGENTS.md) and [preferences](context.md) |

## Workflow

Run from the Git checkout with Node.js and npm. For a documentation-only change, use PowerShell as follows. For a release, choose the [release increment](AGENTS.md#releases) first.

```powershell
$env:BUMP = 'none'
npm.cmd run agent:verify
```

Verification regenerates the README summary and script inventory, runs [the checks](docs/DEBUGGING.md#repository-checks), synchronizes versions, checks generated output and shows Git status. `none` keeps the version and changelog unchanged. Without a valid override the verification build defaults to `patch`.

After verification succeeds, review the diff and outgoing history. The helper below stages all tracked edits and selected files and directories, **commits and pushes**. Use it only for [ordinary project changes](AGENTS.md#project-changes) ready for publication.

```powershell
$env:COMMIT_MSG = 'Describe the verified change'
npm.cmd run agent:commit
```

## Hosting

[final221/RedditNSFW](https://github.com/final221/RedditNSFW) uses SSH origin `git@github.com:final221/RedditNSFW.git` and branch `main`.
