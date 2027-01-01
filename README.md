# RedditNSFW

Current: **1.22.0**

[Reddit Image Recreation](src/userscripts/reddit-image-recreation.user.js) is a Tampermonkey userscript for `www.reddit.com` and `sh.reddit.com`. It handles images, galleries and video in Reddit’s NSFW media containers.

## Current Scripts

<!-- SCRIPT_SUMMARY_START -->
- `Reddit Image Recreation` -> `src/userscripts/reddit-image-recreation.user.js`: Tries Reddit's native reveal first and recovers missing media inside the post.
<!-- SCRIPT_SUMMARY_END -->

Install or update the linked `.user.js` file in Tampermonkey, enable it and reload Reddit. Disable any old standalone Auto Unblur installation to avoid overlapping behavior. The [changelog](docs/CHANGELOG.md) tracks repository releases. The userscript has its own `@version`, currently `1.64`. **Copy log** reports the version running in the tab. Node.js and the build tools are only needed for development or local history analysis.

## Recovery behavior

Recovery should be seamless. The script keeps media in the original card, leaves native controls and gallery navigation available, and requires no recovery clicks or new tabs.

- **When a subreddit stays blurred, empty and unresponsive**, the script can show a [recovered feed](docs/ARCHITECTURE.md#empty-subreddit-feeds) in the same tab if Reddit returns the listing. Scroll for more posts or follow a title to the discussion. The feed closes automatically when the native page recovers. **Close** dismisses it for this visit.
- **While scrolling**, nearby sharp pictures can start loading early. Marked decorative backdrops are hidden by default. [Tuning](docs/TUNING.md) explains how to change either behavior.
- **When a post stays empty**, fully clipped slides and blurred copies no longer block reconstruction. Metadata requests time out after 10 seconds by default. Cards for the same post path share server backoff. Eligible transient failures get one silent retry. A denied request can still leave the card empty.
- **When a player is present**, Reddit keeps control. Two [specific failures](docs/ARCHITECTURE.md#seamless-inline-playback) can trigger an inline substitute for an empty RedGIFs embed or a failed GIF preview. Opening a tab or scrolling an empty RedGIFs player into view can start its 1.2-second confirmation wait immediately. Provider restrictions and unavailable originals can prevent playback.

## Field Logs

1. Keep the affected post in view. Click **Copy log** at the bottom right **in the affected tab before reloading**. Each tab has its own history.
2. If copying is blocked, press **Ctrl+C** or **⌘C** in the selected report, or choose **Download log**. The console command `log()` also downloads `reddit-nsfw-log.txt`.
3. Review the report before sharing. It includes visited pages, post links and media URLs. The script keeps the trace in memory and sends no log automatically.

**Copy log** and **Download log** now put a diagnostic summary before the complete snapshots and event history. Share the whole report when possible. The summary points to observations worth checking, including failures, recoveries and repeated empty embeds. It cannot confirm what appeared on screen.

If the whole feed stays blurred or missing, **Copy log** shows [what stopped recovery](docs/DEBUGGING.md#recovered-feed), including whether a content gate or verification frame prevented the request. [Prompt checks](docs/DEBUGGING.md#missing-reddit-prompts) look inside accessible web components for controls and clues about each dialog's purpose. They leave dialogs untouched and report listing refusals separately.

See [reading and expanding logs](docs/DEBUGGING.md#combined-export) for the compact timeline and offline decoder. The [first debugging pass](docs/DEBUGGING.md#first-debugging-pass) explains how to compare tabs.

The [private history](docs/DEBUGGING.md#private-local-history) lets you compare reports across captures and versions on this computer. The browser does not write to the archive. Reports supplied for this project are imported during analysis.

## Repo Layout

| Task | Start here |
| --- | --- |
| Find the script, hosts and settings | [Generated inventory](docs/SCRIPTS.md) and [catalog](src/script-catalog.js) |
| Edit the script | [Entry module](src/page.mjs), [configuration](src/config.mjs) and [module map](docs/ARCHITECTURE.md#runtime-modules) |
| Compare reports | [Private local history](docs/DEBUGGING.md#private-local-history) |
| Follow a post from discovery through recovery | [Architecture](docs/ARCHITECTURE.md) |
| Adjust loading, recovery or diagnostics | [Tuning](docs/TUNING.md) |
| Interpret reports or check a change | [Debugging](docs/DEBUGGING.md) |
| Review historical HTML examples | [Image failure](Image%20failure.txt) and [Video failure](Video%20Failure.txt) |
| Work on the repository | [Agent workflow](AGENTS.md) and [preferences](context.md) |

## Workflow

Use Node.js 24 and npm. Run `npm ci` on a fresh checkout or after the lockfile changes. The [bundler](build/bundle.js) uses the pinned esbuild development dependency. Edit the modules under `src/`. Run `npm run bundle` to refresh the tracked userscript. Verification also regenerates it automatically. Check freshness without writing with `npm run verify:extras`.

For documentation or a no-release check, run the following in PowerShell. For a release, choose the [release increment](AGENTS.md#releases) first.

```powershell
$env:BUMP = 'none'
npm.cmd run agent:verify
```

Verification regenerates the userscript, README summary and script inventory, runs [the checks](docs/DEBUGGING.md#repository-checks), synchronizes versions, checks generated output and shows Git status. `none` keeps the version and changelog unchanged. Without a valid override the verification build defaults to `patch`.

After verification succeeds, review the diff and outgoing history. The helper below stages all tracked edits and selected files and directories, **commits and pushes**. Use it only for [ordinary project changes](AGENTS.md#project-changes) ready for publication.

```powershell
$env:COMMIT_MSG = 'Describe the verified change'
npm.cmd run agent:commit
```

## Publication checks

Review `git status -sb` and `git log --oneline origin/main..HEAD` before a release. A clean working tree can still have local commits that a push would publish. A later revert leaves those earlier snapshots in history.

The [publication check](build/publication.js) requires the local `origin/main` reference as an ancestor. It checks every outgoing commit tree, the index and working files for Context Vault block markers. A version bump runs this check before writing release metadata. The changelog history comes from `origin/main`. Add the current change summary before committing.

If a checkout has private history, leave it intact and use a separate clean checkout based on `origin/main`. Apply only ordinary project changes there and verify that checkout. Local verification with `BUMP=none` remains available in either checkout.

The helper supports `main` and detached release checkouts. It rechecks after staging and after committing, then pushes the checked commit to the configured SSH destination. If a transport failure occurs after commit, repeat the check with `node -p "require('./build/publication').checkPublication()"` in the release checkout. Retry only that verified hash with `git push --no-follow-tags origin <hash>:refs/heads/main` and confirm `git rev-parse origin/main` matches. A failed safety check requires resolving the cause first. Manual pushes bypass the helper. Review unmarked private content separately.

## Hosting

[final221/RedditNSFW](https://github.com/final221/RedditNSFW) uses SSH origin `git@github.com:final221/RedditNSFW.git` and branch `main`.
