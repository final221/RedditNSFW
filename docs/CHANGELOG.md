# Changelog
## 1.22.0 - 2027-01-01T17:22:14.273Z
Previous: 1.21.1
Previous published commit: f4ebdf7faa9d
- Keep feed recovery available when a parent hides an external verification frame

Recent history before this release:
- Correct hidden dialog control counts and improve listing denial diagnostics
- Diagnose hidden Reddit prompts and report listing denial hints without logging response text
- Start empty feed recovery after page load and explain blocked attempts
- Recover empty blurred subreddit feeds in the same tab when Reddit returns a usable listing
- Flag blurred feeds with no recognized posts and report content counts and buffered response codes
- Add page structure and blur diagnostics to copied and downloaded reports
- Start empty RedGIFs recovery on visibility and layout changes while preserving the native playback delay
- Add private SQLite diagnostic history and bundle modular userscript sources with esbuild
- Summarize diagnostic reports, compress complete timelines and measure polling and backdrop use
- Harden media recovery, measure session costs and guard public releases

## 1.21.1 - 2027-01-01T17:00:27.614Z
Previous: 1.21.0
Previous published commit: 428cf963934f
- Correct hidden dialog control counts and improve listing denial diagnostics

Recent history before this release:
- Diagnose hidden Reddit prompts and report listing denial hints without logging response text
- Start empty feed recovery after page load and explain blocked attempts
- Recover empty blurred subreddit feeds in the same tab when Reddit returns a usable listing
- Flag blurred feeds with no recognized posts and report content counts and buffered response codes
- Add page structure and blur diagnostics to copied and downloaded reports
- Start empty RedGIFs recovery on visibility and layout changes while preserving the native playback delay
- Add private SQLite diagnostic history and bundle modular userscript sources with esbuild
- Summarize diagnostic reports, compress complete timelines and measure polling and backdrop use
- Harden media recovery, measure session costs and guard public releases
- Remove unused artifact build hook and skip message

## 1.21.0 - 2027-01-01T16:53:37.135Z
Previous: 1.20.0
Previous published commit: 9da9c31bb5e7
- Diagnose hidden Reddit prompts and report listing denial hints without logging response text

Recent history before this release:
- Start empty feed recovery after page load and explain blocked attempts
- Recover empty blurred subreddit feeds in the same tab when Reddit returns a usable listing
- Flag blurred feeds with no recognized posts and report content counts and buffered response codes
- Add page structure and blur diagnostics to copied and downloaded reports
- Start empty RedGIFs recovery on visibility and layout changes while preserving the native playback delay
- Add private SQLite diagnostic history and bundle modular userscript sources with esbuild
- Summarize diagnostic reports, compress complete timelines and measure polling and backdrop use
- Harden media recovery, measure session costs and guard public releases
- Remove unused artifact build hook and skip message
- Trim repeated workflow guidance and focus debugging on visible media

## 1.20.0 - 2027-01-01T16:38:49.055Z
Previous: 1.19.0
Previous published commit: 5d8560ffb2f8
- Start empty feed recovery after page load and explain blocked attempts

Recent history before this release:
- Recover empty blurred subreddit feeds in the same tab when Reddit returns a usable listing
- Flag blurred feeds with no recognized posts and report content counts and buffered response codes
- Add page structure and blur diagnostics to copied and downloaded reports
- Start empty RedGIFs recovery on visibility and layout changes while preserving the native playback delay
- Add private SQLite diagnostic history and bundle modular userscript sources with esbuild
- Summarize diagnostic reports, compress complete timelines and measure polling and backdrop use
- Harden media recovery, measure session costs and guard public releases
- Remove unused artifact build hook and skip message
- Trim repeated workflow guidance and focus debugging on visible media
- Align repository guides with recovery behavior, settings and workflow

## 1.19.0 - 2027-01-01T16:31:59.167Z
Previous: 1.18.0
Previous published commit: 497a27eb6665
- Recover empty blurred subreddit feeds in the same tab when Reddit returns a usable listing

Recent history before this release:
- Flag blurred feeds with no recognized posts and report content counts and buffered response codes
- Add page structure and blur diagnostics to copied and downloaded reports
- Start empty RedGIFs recovery on visibility and layout changes while preserving the native playback delay
- Add private SQLite diagnostic history and bundle modular userscript sources with esbuild
- Summarize diagnostic reports, compress complete timelines and measure polling and backdrop use
- Harden media recovery, measure session costs and guard public releases
- Remove unused artifact build hook and skip message
- Trim repeated workflow guidance and focus debugging on visible media
- Align repository guides with recovery behavior, settings and workflow
- Restore playback inline and replace recovery prompts with bounded silent retries

## 1.18.0 - 2027-01-01T16:12:59.439Z
Previous: 1.17.0
Previous published commit: af88eb4dd147
- Flag blurred feeds with no recognized posts and report content counts and buffered response codes

Recent history before this release:
- Add page structure and blur diagnostics to copied and downloaded reports
- Start empty RedGIFs recovery on visibility and layout changes while preserving the native playback delay
- Add private SQLite diagnostic history and bundle modular userscript sources with esbuild
- Summarize diagnostic reports, compress complete timelines and measure polling and backdrop use
- Harden media recovery, measure session costs and guard public releases
- Remove unused artifact build hook and skip message
- Trim repeated workflow guidance and focus debugging on visible media
- Align repository guides with recovery behavior, settings and workflow
- Restore playback inline and replace recovery prompts with bounded silent retries
- Offer validated playback alternatives and trace background request sharing

## 1.17.0 - 2027-01-01T15:49:19.020Z
Previous: 1.16.0
Previous published commit: 8e5a5634d125
- Add page structure and blur diagnostics to copied and downloaded reports

Recent history before this release:
- Start empty RedGIFs recovery on visibility and layout changes while preserving the native playback delay
- Add private SQLite diagnostic history and bundle modular userscript sources with esbuild
- Summarize diagnostic reports, compress complete timelines and measure polling and backdrop use
- Harden media recovery, measure session costs and guard public releases
- Remove unused artifact build hook and skip message
- Trim repeated workflow guidance and focus debugging on visible media
- Align repository guides with recovery behavior, settings and workflow
- Restore playback inline and replace recovery prompts with bounded silent retries
- Offer validated playback alternatives and trace background request sharing
- Trace hidden post startup and inspect embed shadow content

## 1.16.0 - 2027-01-01T14:48:49.068Z
Previous: 1.15.0
Previous published commit: 230788a08a5c
- Start empty RedGIFs recovery on visibility and layout changes while preserving the native playback delay

Recent history before this release:
- Add private SQLite diagnostic history and bundle modular userscript sources with esbuild
- Summarize diagnostic reports, compress complete timelines and measure polling and backdrop use
- Harden media recovery, measure session costs and guard public releases
- Remove unused artifact build hook and skip message
- Trim repeated workflow guidance and focus debugging on visible media
- Align repository guides with recovery behavior, settings and workflow
- Restore playback inline and replace recovery prompts with bounded silent retries
- Offer validated playback alternatives and trace background request sharing
- Trace hidden post startup and inspect embed shadow content
- Trace embedded playback and fix decorative layers, lightbox ownership and stale recovery

## 1.15.0 - 2027-01-01T14:21:41.058Z
Previous: 1.14.0
Previous published commit: 64697b2adeae

### Userscript 1.56 and private history

- Keep the existing install path, supported hosts and media policies. Assemble one readable userscript with esbuild from 27 ES modules. The development workflow now uses Node.js 24 and `npm ci`.
- Add an offline SQLite history for supplied reports, with exact original recovery, per-capture snapshots, overlap detection and post comparisons. No browser uploads or database access.
- Replace source slicing in tests with direct module imports. Check generated output against the source before publication.

<details>
<summary>Source and test responsibilities at migration</summary>

The former 3,605-line maintained userscript became generated output. Runtime modules keep separate ownership while the installed file stays self-contained. The former 1,309-line log suite now runs grouped scenarios against one shared simulated tab so full-session checks still cover their interaction. Counts below include comments and blank lines. The generated script is listed separately from authored module work.

| File | Lines | Responsibility |
| --- | ---: | --- |
| `build/agent-commit.js` | 36 | Check and publish an ordinary change |
| `build/agent-verify.js` | 48 | Coordinate verification |
| `build/build.js` | 161 | Synchronize release metadata |
| `build/bundle.js` | 42 | Generate and compare the installable script |
| `build/check-browser.js` | 40 | Launch the Chrome fixture |
| `build/check-history.js` | 50 | Exercise archive imports and restoration |
| `build/check-log-controls.js` | 194 | Check clipboard behavior and full-session replay |
| `build/check-media-recovery.js` | 620 | Test media selection, scheduling and retries |
| `build/check-publication.js` | 71 | Test outgoing history checks |
| `build/check-userscripts.js` | 26 | Verify header, configuration, syntax and freshness |
| `build/expand-log.js` | 50 | Decode report formats |
| `build/fixture.html` | 104 | Exercise the complete script in Chrome |
| `build/history/cli.js` | 80 | Operate the private store |
| `build/history/report.js` | 83 | Read and summarize reports |
| `build/history/store.js` | 119 | Store and verify captures and shared timelines |
| `build/publication.js` | 36 | Detect protected outgoing history |
| `build/sync-docs.js` | 91 | Regenerate documentation |
| `build/test-browser-env.js` | 11 | Install process-local browser doubles |
| `build/tests/fixture.js` | 149 | Share a simulated tab between scenarios |
| `build/tests/handoff.js` | 225 | Test native handoff and timing |
| `build/tests/observations.js` | 322 | Test summary, resource and frame evidence |
| `build/tests/playback.js` | 452 | Test silent recovery, ownership and inline playback |
| `src/card.mjs` | 85 | Identify cards and supported wrappers |
| `src/config.mjs` | 20 | Own version and defaults |
| `src/diagnostics/control.mjs` | 100 | Copy and download reports |
| `src/diagnostics/format.mjs` | 247 | Redact, compact and summarize evidence |
| `src/diagnostics/performance.mjs` | 151 | Measure scans and foreground stalls |
| `src/diagnostics/pictures.mjs` | 45 | Collect picture diagnostics |
| `src/diagnostics/reporter.mjs` | 162 | Retain and export the complete trace |
| `src/diagnostics/resources.mjs` | 147 | Track image timing and shared sources |
| `src/diagnostics/snapshot.mjs` | 93 | Capture the current page and media state |
| `src/media/metadata.mjs` | 107 | Share requests and enforce backoff |
| `src/media/preload.mjs` | 114 | Probe replacement candidates |
| `src/media/sources.mjs` | 351 | Resolve and rank media |
| `src/native/events.mjs` | 83 | Handle native image events |
| `src/native/owner.mjs` | 187 | Choose native ownership and track image identity |
| `src/native/playback.mjs` | 316 | Inspect embeds and manage inline recovery |
| `src/native/preloader.mjs` | 67 | Promote eligible pictures |
| `src/native/reveal.mjs` | 105 | Reveal native media and hide backdrops |
| `src/native/visibility.mjs` | 189 | Evaluate image eligibility and clipping |
| `src/page.mjs` | 113 | Wire startup, navigation and observers |
| `src/post.mjs` | 64 | Resolve post links |
| `src/recovery/attempt.mjs` | 87 | Manage the reconstruction lifecycle |
| `src/recovery/handoff.mjs` | 139 | Guard asynchronous work and native handoff |
| `src/recovery/layers.mjs` | 69 | Track replacements and restore host styles |
| `src/recovery/schedule.mjs` | 139 | Coordinate scans and fallback deadlines |
| `src/recovery/viewport.mjs` | 72 | Defer distant cards |
| `src/render/layers.mjs` | 361 | Render galleries, pictures and video |
| `src/render/layout.mjs` | 120 | Measure and apply sizing |
| `src/script-catalog.js` | 35 | Describe the script, its entry and output |
| `src/userscripts/reddit-image-recreation.user.js` | 3362 | Generated Tampermonkey output |

</details>

Recent history before this release:
- Summarize diagnostic reports, compress complete timelines and measure polling and backdrop use
- Harden media recovery, measure session costs and guard public releases
- Remove unused artifact build hook and skip message
- Trim repeated workflow guidance and focus debugging on visible media
- Align repository guides with recovery behavior, settings and workflow
- Restore playback inline and replace recovery prompts with bounded silent retries
- Offer validated playback alternatives and trace background request sharing
- Trace hidden post startup and inspect embed shadow content
- Trace embedded playback and fix decorative layers, lightbox ownership and stale recovery
- Remove native image grace and trace detached image state

## 1.14.0 - 2027-01-01T13:45:51.052Z
Previous: 1.13.0
Previous published commit: f45911b9013e

### Userscript 1.55

- Start copied and downloaded reports with a diagnostic summary. Preserve complete snapshots and every event in order with exact millisecond offsets.
- Share repeated event bodies and group adjacent references at the same time. Expand the compact timeline or earlier detail dictionaries offline with `node build/expand-log.js <file>`.
- Record work performed during integrity scans. Summarize backdrop request timing by observed source sharing. Polling frequency and media requests are unchanged.

Recent history before this release:
- Harden media recovery, measure session costs and guard public releases
- Remove unused artifact build hook and skip message
- Trim repeated workflow guidance and focus debugging on visible media
- Align repository guides with recovery behavior, settings and workflow
- Restore playback inline and replace recovery prompts with bounded silent retries
- Offer validated playback alternatives and trace background request sharing
- Trace hidden post startup and inspect embed shadow content
- Trace embedded playback and fix decorative layers, lightbox ownership and stale recovery
- Remove native image grace and trace detached image state
- Suppress fallback during native image replacement

## 1.13.0 - 2027-01-01T12:28:00.306Z
Previous: 1.12.1
Previous published commit: 453b8a72e904

### Userscript 1.54

- Reject clipped slides and blurred copies consistently. Retire obsolete layers and restore sizing when Reddit removes or repurposes a wrapper.
- Bound shared metadata reads and respect server backoff across cards. Recovery remains silent and inline.
- Attribute gallery events to the active slide, preserve recovery timestamps during export and process a wrapper once per mutation batch.
- Trace visible direct GIF previews and long-session costs without changing player ownership, polling frequency or history retention.

### Repository

- Check outgoing history for protected blocks and use published history for release notes. Simplify documentation sync and verify script identity against the catalog.
- Add disposable Git tests and a full userscript Chrome fixture alongside the recovery and reporting suites.

Recent history before this release:
- Remove unused artifact build hook and skip message
- Trim repeated workflow guidance and focus debugging on visible media
- Align repository guides with recovery behavior, settings and workflow
- Restore playback inline and replace recovery prompts with bounded silent retries
- Offer validated playback alternatives and trace background request sharing
- Trace hidden post startup and inspect embed shadow content
- Trace embedded playback and fix decorative layers, lightbox ownership and stale recovery
- Remove native image grace and trace detached image state
- Suppress fallback during native image replacement
- Fix false recovery controls and improve load diagnostics

## 1.12.1 - 2027-01-01T12:02:17.305Z
Previous: 1.12.0
Commit: ba06bcd
Changes:
- Remove the unused artifact build step and its skip message. The userscript remains at version 1.53.

Recent history before this release:
- Trim repeated workflow guidance and focus debugging on visible media
- Align repository guides with recovery behavior, settings and workflow
- Restore playback inline and replace recovery prompts with bounded silent retries
- Offer validated playback alternatives and trace background request sharing
- Trace hidden post startup and inspect embed shadow content
- Trace embedded playback and fix decorative layers, lightbox ownership and stale recovery
- Remove native image grace and trace detached image state
- Suppress fallback during native image replacement
- Fix false recovery controls and improve load diagnostics
- Restore fast recovery and preload nearby native pictures

## 1.12.0 - 2027-01-01T02:50:50.325Z
Previous: 1.11.0
Commit: 89d16fc
Changes:
- Restore empty recognized RedGIFs embeds and failed Reddit GIF previews automatically in place. Yield to returning native media.
- Remove playback buttons, loading overlays and manual recovery prompts. Retry transient metadata and media failures silently once with backoff and fresh ownership checks.
- Retain diagnostic evidence for inline playback, retries, failure and retirement.

Recent history before this release:
- Offer validated playback alternatives and trace background request sharing
- Trace hidden post startup and inspect embed shadow content
- Trace embedded playback and fix decorative layers, lightbox ownership and stale recovery
- Remove native image grace and trace detached image state
- Suppress fallback during native image replacement
- Fix false recovery controls and improve load diagnostics
- Restore fast recovery and preload nearby native pictures
- Wait for unfinished native pictures before automatic recovery
- Clarify native image identity and compact snapshot rows losslessly
- Retain observed image request timings beyond browser buffer

## 1.11.0 - 2027-01-01T02:36:18.629Z
Previous: 1.10.1
Commit: e728fc9
Changes:
- Offer click-only alternatives for an empty configured RedGIFs embed or failed Reddit GIF video preview after repeated visible evidence. Recheck the target before opening a new tab.
- Report exact backdrop URL reuse, image IDs and matching request durations across the session without changing loading behavior.

Recent history before this release:
- Trace hidden post startup and inspect embed shadow content
- Trace embedded playback and fix decorative layers, lightbox ownership and stale recovery
- Remove native image grace and trace detached image state
- Suppress fallback during native image replacement
- Fix false recovery controls and improve load diagnostics
- Restore fast recovery and preload nearby native pictures
- Wait for unfinished native pictures before automatic recovery
- Clarify native image identity and compact snapshot rows losslessly
- Retain observed image request timings beyond browser buffer
- Preserve complete diagnostic history without logging caps

## 1.10.1 - 2027-01-01T02:20:49.004Z
Previous: 1.10.0
Commit: 268a0db
Changes:
- Record tab visibility transitions and retain embed samples during background startup of a matching post.
- Summarize accessible shadow content, busy indicators and embed configuration without copying messages or raw markup.

Recent history before this release:
- Trace embedded playback and fix decorative layers, lightbox ownership and stale recovery
- Remove native image grace and trace detached image state
- Suppress fallback during native image replacement
- Fix false recovery controls and improve load diagnostics
- Restore fast recovery and preload nearby native pictures
- Wait for unfinished native pictures before automatic recovery
- Clarify native image identity and compact snapshot rows losslessly
- Retain observed image request timings beyond browser buffer
- Preserve complete diagnostic history without logging caps
- Reduce native diagnostic overhead and compact logs losslessly

## 1.10.0 - 2027-01-01T02:02:36.416Z
Previous: 1.9.1
Commit: 32de7a4
Changes:
- Hide decorative backdrops and prevent gallery backgrounds from being promoted or mistaken for primary images
- Preserve native playback while recording visible embed contents, open shadow roots, video progress, frame counts and errors
- Recognize visible same-post lightbox images and moved copies while preserving the original recovery deadline
- Discard stale work on reused cards and release missing media layers, loading overlays and retry buttons

Recent history before this release:
- Remove native image grace and trace detached image state
- Suppress fallback during native image replacement
- Fix false recovery controls and improve load diagnostics
- Restore fast recovery and preload nearby native pictures
- Wait for unfinished native pictures before automatic recovery
- Clarify native image identity and compact snapshot rows losslessly
- Retain observed image request timings beyond browser buffer
- Preserve complete diagnostic history without logging caps
- Reduce native diagnostic overhead and compact logs losslessly
- Defer distant fallback attempts and yield promptly to native images

## 1.9.1 - 2026-11-12T20:33:47.136Z
Previous: 1.9.0
Commit: 28c2d36
Changes:
- Suppress fallback during native image replacement
- Fix false recovery controls and improve load diagnostics
- Restore fast recovery and preload nearby native pictures
- Wait for unfinished native pictures before automatic recovery
- Clarify native image identity and compact snapshot rows losslessly
- Retain observed image request timings beyond browser buffer
- Preserve complete diagnostic history without logging caps
- Reduce native diagnostic overhead and compact logs losslessly
- Defer distant fallback attempts and yield promptly to native images
- Consolidate repository context into existing documentation

## 1.9.0 - 2026-11-12T19:46:47.464Z
Previous: 1.8.0
Commit: 1be11d1
Changes:
- Fix false recovery controls and improve load diagnostics
- Restore fast recovery and preload nearby native pictures
- Wait for unfinished native pictures before automatic recovery
- Clarify native image identity and compact snapshot rows losslessly
- Retain observed image request timings beyond browser buffer
- Preserve complete diagnostic history without logging caps
- Reduce native diagnostic overhead and compact logs losslessly
- Defer distant fallback attempts and yield promptly to native images
- Consolidate repository context into existing documentation
- Compact diagnostic events and measure foreground scrolling stalls

## 1.8.0 - 2026-11-12T18:05:38.713Z
Previous: 1.7.0
Commit: 3c92885
Changes:
- Restore fast recovery and preload nearby native pictures
- Wait for unfinished native pictures before automatic recovery
- Clarify native image identity and compact snapshot rows losslessly
- Retain observed image request timings beyond browser buffer
- Preserve complete diagnostic history without logging caps
- Reduce native diagnostic overhead and compact logs losslessly
- Defer distant fallback attempts and yield promptly to native images
- Consolidate repository context into existing documentation
- Compact diagnostic events and measure foreground scrolling stalls
- Improve late-image and delayed native-handoff diagnostics

## 1.7.0 - 2026-10-14T13:16:35.578Z
Previous: 1.6.0
Commit: 92c3f6c
Changes:
- Wait for unfinished native pictures before automatic recovery
- Clarify native image identity and compact snapshot rows losslessly
- Retain observed image request timings beyond browser buffer
- Preserve complete diagnostic history without logging caps
- Reduce native diagnostic overhead and compact logs losslessly
- Defer distant fallback attempts and yield promptly to native images
- Consolidate repository context into existing documentation
- Compact diagnostic events and measure foreground scrolling stalls
- Improve late-image and delayed native-handoff diagnostics
- Clarify proactive diagnostics preference

## 1.6.0 - 2026-10-14T12:37:20.135Z
Previous: 1.5.4
Commit: 00ae3d5
Changes:
- Clarify native image identity and compact snapshot rows losslessly
- Retain observed image request timings beyond browser buffer
- Preserve complete diagnostic history without logging caps
- Reduce native diagnostic overhead and compact logs losslessly
- Defer distant fallback attempts and yield promptly to native images
- Consolidate repository context into existing documentation
- Compact diagnostic events and measure foreground scrolling stalls
- Improve late-image and delayed native-handoff diagnostics
- Clarify proactive diagnostics preference
- Support Reddit CDN previews and diagnose picture handoffs

## 1.5.4 - 2026-10-14T00:18:51.999Z
Previous: 1.5.3
Commit: c28ded2
Changes:
- Retain observed image request timings beyond browser buffer
- Preserve complete diagnostic history without logging caps
- Reduce native diagnostic overhead and compact logs losslessly
- Defer distant fallback attempts and yield promptly to native images
- Consolidate repository context into existing documentation
- Compact diagnostic events and measure foreground scrolling stalls
- Improve late-image and delayed native-handoff diagnostics
- Clarify proactive diagnostics preference
- Support Reddit CDN previews and diagnose picture handoffs
- Reduce fallback image loading delays while scrolling

## 1.5.3 - 2026-10-14T00:08:11.898Z
Previous: 1.5.2
Commit: 01a5fce
Changes:
- Preserve complete diagnostic history without logging caps
- Reduce native diagnostic overhead and compact logs losslessly
- Defer distant fallback attempts and yield promptly to native images
- Consolidate repository context into existing documentation
- Compact diagnostic events and measure foreground scrolling stalls
- Improve late-image and delayed native-handoff diagnostics
- Clarify proactive diagnostics preference
- Support Reddit CDN previews and diagnose picture handoffs
- Reduce fallback image loading delays while scrolling
- Connect durable context to the agent workflow

## 1.5.2 - 2026-10-13T23:55:11.490Z
Previous: 1.5.1
Commit: f32948f
Changes:
- Reduce native diagnostic overhead and compact logs losslessly
- Defer distant fallback attempts and yield promptly to native images
- Consolidate repository context into existing documentation
- Compact diagnostic events and measure foreground scrolling stalls
- Improve late-image and delayed native-handoff diagnostics
- Clarify proactive diagnostics preference
- Support Reddit CDN previews and diagnose picture handoffs
- Reduce fallback image loading delays while scrolling
- Connect durable context to the agent workflow
- Improve log retention and targeted media diagnostics

## 1.5.1 - 2026-10-13T23:16:08.816Z
Previous: 1.5.0
Commit: 2600f55
Changes:
- Defer distant fallback attempts and yield promptly to native images
- Consolidate repository context into existing documentation
- Compact diagnostic events and measure foreground scrolling stalls
- Improve late-image and delayed native-handoff diagnostics
- Clarify proactive diagnostics preference
- Support Reddit CDN previews and diagnose picture handoffs
- Reduce fallback image loading delays while scrolling
- Connect durable context to the agent workflow
- Improve log retention and targeted media diagnostics
- Add fixed Copy log control and clipboard fallback

## 1.5.0 - 2026-10-13T22:56:39.151Z
Previous: 1.4.2
Commit: c6991c3
Changes:
- Consolidate repository context into existing documentation
- Compact diagnostic events and measure foreground scrolling stalls
- Improve late-image and delayed native-handoff diagnostics
- Clarify proactive diagnostics preference
- Support Reddit CDN previews and diagnose picture handoffs
- Reduce fallback image loading delays while scrolling
- Connect durable context to the agent workflow
- Improve log retention and targeted media diagnostics
- Add fixed Copy log control and clipboard fallback
- Restore userscript 1.31 behavior as version 1.33

## 1.4.2 - 2026-10-13T22:38:10.780Z
Previous: 1.4.1
Commit: 7a52e0d
Changes:
- Improve late-image and delayed native-handoff diagnostics
- Clarify proactive diagnostics preference
- Support Reddit CDN previews and diagnose picture handoffs
- Reduce fallback image loading delays while scrolling
- Connect durable context to the agent workflow
- Improve log retention and targeted media diagnostics
- Add fixed Copy log control and clipboard fallback
- Restore userscript 1.31 behavior as version 1.33
- Publish restored 1.28 code as userscript 1.32
- Revert media refinements and restore exact userscript 1.28

## 1.4.1 - 2026-10-01T18:47:18.562Z
Previous: 1.4.0
Commit: f9d88d5
Changes:
- Clarify proactive diagnostics preference
- Support Reddit CDN previews and diagnose picture handoffs
- Reduce fallback image loading delays while scrolling
- Connect durable context to the agent workflow
- Improve log retention and targeted media diagnostics
- Add fixed Copy log control and clipboard fallback
- Restore userscript 1.31 behavior as version 1.33
- Publish restored 1.28 code as userscript 1.32
- Revert media refinements and restore exact userscript 1.28
- Restore native playback priority and cancel obsolete fallbacks

## 1.4.0 - 2026-10-01T18:18:57.393Z
Previous: 1.3.0
Commit: 475f052
Changes:
- Reduce fallback image loading delays while scrolling
- Connect durable context to the agent workflow
- Improve log retention and targeted media diagnostics
- Add fixed Copy log control and clipboard fallback
- Restore userscript 1.31 behavior as version 1.33
- Publish restored 1.28 code as userscript 1.32
- Revert media refinements and restore exact userscript 1.28
- Restore native playback priority and cancel obsolete fallbacks
- Prevent native animation bleed-through around fallback videos
- Fix media recovery retries and native readiness checks

## 1.3.0 - 2026-10-01T15:48:29.740Z
Previous: 1.2.1
Commit: 6e1b2e2
Changes:
- Connect durable context to the agent workflow
- Improve log retention and targeted media diagnostics
- Add fixed Copy log control and clipboard fallback
- Restore userscript 1.31 behavior as version 1.33
- Publish restored 1.28 code as userscript 1.32
- Revert media refinements and restore exact userscript 1.28
- Restore native playback priority and cancel obsolete fallbacks
- Prevent native animation bleed-through around fallback videos
- Fix media recovery retries and native readiness checks
- Remove unused standalone Auto Unblur script

## 1.2.1 - 2026-10-01T14:08:34.242Z
Previous: 1.2.0
Commit: 9b18853
Changes:
- Add fixed Copy log control and clipboard fallback
- Restore userscript 1.31 behavior as version 1.33
- Publish restored 1.28 code as userscript 1.32
- Revert media refinements and restore exact userscript 1.28
- Restore native playback priority and cancel obsolete fallbacks
- Prevent native animation bleed-through around fallback videos
- Fix media recovery retries and native readiness checks
- Remove unused standalone Auto Unblur script
- Stop automated Reddit reveal clicks
- Combine RedditNSFW log export

## 1.2.0 - 2026-10-01T12:45:28.534Z
Previous: 1.1.2
Commit: 15edd5a
Changes:
- Restore userscript 1.31 behavior as version 1.33
- Publish restored 1.28 code as userscript 1.32
- Revert media refinements and restore exact userscript 1.28
- Restore native playback priority and cancel obsolete fallbacks
- Prevent native animation bleed-through around fallback videos
- Fix media recovery retries and native readiness checks
- Remove unused standalone Auto Unblur script
- Stop automated Reddit reveal clicks
- Combine RedditNSFW log export
- k

## 1.1.2 - 2026-09-12T22:07:05.972Z
Previous: 1.1.1
Commit: 820d0b1
Changes:
- Prevent native animation bleed-through around fallback videos
- Fix media recovery retries and native readiness checks
- Remove unused standalone Auto Unblur script
- Stop automated Reddit reveal clicks
- Combine RedditNSFW log export
- k
- Add direct unblur log export
- Clamp fallback layout to native height caps
- Seed collapsed fallback layout from media dimensions
- Add fallback image render-state export diagnostics

## 1.1.1 - 2026-09-12T22:00:15.783Z
Previous: 1.1.0
Commit: 06fa688
Changes:
- Fix media recovery retries and native readiness checks
- Remove unused standalone Auto Unblur script
- Stop automated Reddit reveal clicks
- Combine RedditNSFW log export
- k
- Add direct unblur log export
- Clamp fallback layout to native height caps
- Seed collapsed fallback layout from media dimensions
- Add fallback image render-state export diagnostics
- Prefer preview image sources before direct gallery rewrites

## 1.1.0 - 2026-09-12T21:53:21.511Z
Previous: 1.0.0
Commit: 6f9d69e
Changes:
- Remove unused standalone Auto Unblur script
- Stop automated Reddit reveal clicks
- Combine RedditNSFW log export
- k
- Add direct unblur log export
- Clamp fallback layout to native height caps
- Seed collapsed fallback layout from media dimensions
- Add fallback image render-state export diagnostics
- Prefer preview image sources before direct gallery rewrites
- Recover lost fallback layers after Reddit rerenders

## 1.0.0 - 2026-09-12T21:46:01.893Z
Previous: 0.15.0
Commit: 94f863e
Changes:
- Stop automated Reddit reveal clicks
- Combine RedditNSFW log export
- k
- Add direct unblur log export
- Clamp fallback layout to native height caps
- Seed collapsed fallback layout from media dimensions
- Add fallback image render-state export diagnostics
- Prefer preview image sources before direct gallery rewrites
- Recover lost fallback layers after Reddit rerenders
- Cap guessed video ladder before deeper discovery

## 0.15.0 - 2026-05-20T22:51:48.313Z
Previous: 0.14.0
Commit: 12c9985
Changes:
- Combine RedditNSFW log export
- k
- Add direct unblur log export
- Clamp fallback layout to native height caps
- Seed collapsed fallback layout from media dimensions
- Add fallback image render-state export diagnostics
- Prefer preview image sources before direct gallery rewrites
- Recover lost fallback layers after Reddit rerenders
- Cap guessed video ladder before deeper discovery
- Expand recreation trace for pre-build skip diagnosis

## 0.14.0 - 2026-05-20T22:44:04.087Z
Previous: 0.13.4
Commit: 5f9fedd
Changes:
- k
- Add direct unblur log export
- Clamp fallback layout to native height caps
- Seed collapsed fallback layout from media dimensions
- Add fallback image render-state export diagnostics
- Prefer preview image sources before direct gallery rewrites
- Recover lost fallback layers after Reddit rerenders
- Cap guessed video ladder before deeper discovery
- Expand recreation trace for pre-build skip diagnosis
- Prefer declared video source before lower guesses

## 0.13.4 - 2026-05-20T22:34:50.580Z
Previous: 0.13.3
Commit: 06f6703
Changes:
- Clamp fallback layout to native height caps
- Seed collapsed fallback layout from media dimensions
- Add fallback image render-state export diagnostics
- Prefer preview image sources before direct gallery rewrites
- Recover lost fallback layers after Reddit rerenders
- Cap guessed video ladder before deeper discovery
- Expand recreation trace for pre-build skip diagnosis
- Prefer declared video source before lower guesses
- Yield recreation fallback back to native media
- Add exportable debug trace for recreation diagnosis

## 0.13.3 - 2026-04-04T23:08:15.310Z
Previous: 0.13.2
Commit: 5581c40
Changes:
- Seed collapsed fallback layout from media dimensions
- Add fallback image render-state export diagnostics
- Prefer preview image sources before direct gallery rewrites
- Recover lost fallback layers after Reddit rerenders
- Cap guessed video ladder before deeper discovery
- Expand recreation trace for pre-build skip diagnosis
- Prefer declared video source before lower guesses
- Yield recreation fallback back to native media
- Add exportable debug trace for recreation diagnosis
- Improve recreation source quality and permalink normalization

## 0.13.2 - 2026-04-04T23:04:04.107Z
Previous: 0.13.1
Commit: dcfcd3d
Changes:
- Add fallback image render-state export diagnostics
- Prefer preview image sources before direct gallery rewrites
- Recover lost fallback layers after Reddit rerenders
- Cap guessed video ladder before deeper discovery
- Expand recreation trace for pre-build skip diagnosis
- Prefer declared video source before lower guesses
- Yield recreation fallback back to native media
- Add exportable debug trace for recreation diagnosis
- Improve recreation source quality and permalink normalization
- Require visible native media before suppressing recreation

## 0.13.1 - 2026-04-04T22:55:45.867Z
Previous: 0.13.0
Commit: 3e36d88
Changes:
- Prefer preview image sources before direct gallery rewrites
- Recover lost fallback layers after Reddit rerenders
- Cap guessed video ladder before deeper discovery
- Expand recreation trace for pre-build skip diagnosis
- Prefer declared video source before lower guesses
- Yield recreation fallback back to native media
- Add exportable debug trace for recreation diagnosis
- Improve recreation source quality and permalink normalization
- Require visible native media before suppressing recreation
- Integrate native auto-unblur into image recreation

## 0.13.0 - 2026-04-04T22:48:04.954Z
Previous: 0.12.0
Commit: 7030ab0
Changes:
- Recover lost fallback layers after Reddit rerenders
- Cap guessed video ladder before deeper discovery
- Expand recreation trace for pre-build skip diagnosis
- Prefer declared video source before lower guesses
- Yield recreation fallback back to native media
- Add exportable debug trace for recreation diagnosis
- Improve recreation source quality and permalink normalization
- Require visible native media before suppressing recreation
- Integrate native auto-unblur into image recreation
- Suppress recreation over native revealed embeds

## 0.12.0 - 2026-04-04T22:41:04.136Z
Previous: 0.11.0
Commit: b0a609d
Changes:
- Cap guessed video ladder before deeper discovery
- Expand recreation trace for pre-build skip diagnosis
- Prefer declared video source before lower guesses
- Yield recreation fallback back to native media
- Add exportable debug trace for recreation diagnosis
- Improve recreation source quality and permalink normalization
- Require visible native media before suppressing recreation
- Integrate native auto-unblur into image recreation
- Suppress recreation over native revealed embeds
- Add gallery reconstruction support to image recreation

## 0.11.0 - 2026-04-04T22:33:18.930Z
Previous: 0.10.0
Commit: fb1ee37
Changes:
- Expand recreation trace for pre-build skip diagnosis
- Prefer declared video source before lower guesses
- Yield recreation fallback back to native media
- Add exportable debug trace for recreation diagnosis
- Improve recreation source quality and permalink normalization
- Require visible native media before suppressing recreation
- Integrate native auto-unblur into image recreation
- Suppress recreation over native revealed embeds
- Add gallery reconstruction support to image recreation
- Harden image recreation media detection and video playback recovery

## 0.10.0 - 2026-04-04T22:17:50.352Z
Previous: 0.9.0
Commit: d6a8f66
Changes:
- Prefer declared video source before lower guesses
- Yield recreation fallback back to native media
- Add exportable debug trace for recreation diagnosis
- Improve recreation source quality and permalink normalization
- Require visible native media before suppressing recreation
- Integrate native auto-unblur into image recreation
- Suppress recreation over native revealed embeds
- Add gallery reconstruction support to image recreation
- Harden image recreation media detection and video playback recovery
- Skip recreation when Reddit gallery media is already usable

## 0.9.0 - 2026-04-04T22:13:53.142Z
Previous: 0.8.0
Commit: c551877
Changes:
- Yield recreation fallback back to native media
- Add exportable debug trace for recreation diagnosis
- Improve recreation source quality and permalink normalization
- Require visible native media before suppressing recreation
- Integrate native auto-unblur into image recreation
- Suppress recreation over native revealed embeds
- Add gallery reconstruction support to image recreation
- Harden image recreation media detection and video playback recovery
- Skip recreation when Reddit gallery media is already usable
- Prefer native Reddit media before fallback recreation

## 0.8.0 - 2026-04-04T22:06:59.434Z
Previous: 0.7.0
Commit: 9380bbc
Changes:
- Add exportable debug trace for recreation diagnosis
- Improve recreation source quality and permalink normalization
- Require visible native media before suppressing recreation
- Integrate native auto-unblur into image recreation
- Suppress recreation over native revealed embeds
- Add gallery reconstruction support to image recreation
- Harden image recreation media detection and video playback recovery
- Skip recreation when Reddit gallery media is already usable
- Prefer native Reddit media before fallback recreation
- Add inline video recovery for image recreation

## 0.7.0 - 2026-04-04T21:55:21.560Z
Previous: 0.6.0
Commit: f90d0f9
Changes:
- Improve recreation source quality and permalink normalization
- Require visible native media before suppressing recreation
- Integrate native auto-unblur into image recreation
- Suppress recreation over native revealed embeds
- Add gallery reconstruction support to image recreation
- Harden image recreation media detection and video playback recovery
- Skip recreation when Reddit gallery media is already usable
- Prefer native Reddit media before fallback recreation
- Add inline video recovery for image recreation
- Fix external preview image recreation fallback

## 0.6.0 - 2026-04-04T21:42:16.310Z
Previous: 0.5.1
Commit: 5c2c244
Changes:
- Require visible native media before suppressing recreation
- Integrate native auto-unblur into image recreation
- Suppress recreation over native revealed embeds
- Add gallery reconstruction support to image recreation
- Harden image recreation media detection and video playback recovery
- Skip recreation when Reddit gallery media is already usable
- Prefer native Reddit media before fallback recreation
- Add inline video recovery for image recreation
- Fix external preview image recreation fallback
- Harden agent commit push flow

## 0.5.1 - 2026-04-04T21:31:20.851Z
Previous: 0.5.0
Commit: 79bcc57
Changes:
- Integrate native auto-unblur into image recreation
- Suppress recreation over native revealed embeds
- Add gallery reconstruction support to image recreation
- Harden image recreation media detection and video playback recovery
- Skip recreation when Reddit gallery media is already usable
- Prefer native Reddit media before fallback recreation
- Add inline video recovery for image recreation
- Fix external preview image recreation fallback
- Harden agent commit push flow
- Harden agent commit remote detection

## 0.5.0 - 2026-04-04T21:21:02.158Z
Previous: 0.4.0
Commit: bd4bfc4
Changes:
- Suppress recreation over native revealed embeds
- Add gallery reconstruction support to image recreation
- Harden image recreation media detection and video playback recovery
- Skip recreation when Reddit gallery media is already usable
- Prefer native Reddit media before fallback recreation
- Add inline video recovery for image recreation
- Fix external preview image recreation fallback
- Harden agent commit push flow
- Harden agent commit remote detection
- Fix image recreation post resolution and enforce userscript version bumps

## 0.4.0 - 2026-04-04T21:10:13.079Z
Previous: 0.3.0
Commit: 74e1e00
Changes:
- Add gallery reconstruction support to image recreation
- Harden image recreation media detection and video playback recovery
- Skip recreation when Reddit gallery media is already usable
- Prefer native Reddit media before fallback recreation
- Add inline video recovery for image recreation
- Fix external preview image recreation fallback
- Harden agent commit push flow
- Harden agent commit remote detection
- Fix image recreation post resolution and enforce userscript version bumps
- x

## 0.3.0 - 2026-04-04T20:58:07.142Z
Previous: 0.2.1
Commit: 2b676b0
Changes:
- Harden image recreation media detection and video playback recovery
- Skip recreation when Reddit gallery media is already usable
- Prefer native Reddit media before fallback recreation
- Add inline video recovery for image recreation
- Fix external preview image recreation fallback
- Harden agent commit push flow
- Harden agent commit remote detection
- Fix image recreation post resolution and enforce userscript version bumps
- x
- Rename maintained userscript files

## 0.2.1 - 2026-04-04T20:47:33.469Z
Previous: 0.2.0
Commit: 3b4212f
Changes:
- Skip recreation when Reddit gallery media is already usable
- Prefer native Reddit media before fallback recreation
- Add inline video recovery for image recreation
- Fix external preview image recreation fallback
- Harden agent commit push flow
- Harden agent commit remote detection
- Fix image recreation post resolution and enforce userscript version bumps
- x
- Rename maintained userscript files
- Rename project surface to RedditNSFW

## 0.2.0 - 2026-04-04T20:38:01.152Z
Previous: 0.1.0
Commit: 6dd3067
Changes:
- Prefer native Reddit media before fallback recreation
- Add inline video recovery for image recreation
- Fix external preview image recreation fallback
- Harden agent commit push flow
- Harden agent commit remote detection
- Fix image recreation post resolution and enforce userscript version bumps
- x
- Rename maintained userscript files
- Rename project surface to RedditNSFW
- first commit
