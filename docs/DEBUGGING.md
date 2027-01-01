# Debugging

## Image Recreation script

Capture the affected tab **before reloading**. Start with what was visible, then use the report to identify which decision the script made and what the browser could observe.

| Symptom | Start with |
| --- | --- |
| The whole feed is blurred or missing | [Page state](#page-state) |
| Black player or missing animation | [Black embeds and GIFs](#black-embeds-and-gifs) |
| Images appear after scrolling past | [Image timing](#images-loading-behind-scrolling) |
| An image appears twice, flickers or changes size | [Picture checks](#picture-and-recovery-checks) and [handoff](#flicker-and-native-handoff) |
| A card stays empty after a lookup | [Recovery failures](#recovery-failures) |
| Scrolling stalls | [Timing and native blockers](#interpreting-hiccups-and-native-blockers) |

## Combined export

1. Keep the affected post in view and click **Copy log** at the bottom right. **Copied!** confirms a clipboard write.
2. If the clipboard is unavailable, the panel selects the report. Press **Ctrl+C** or **⌘C**, or choose **Download log**. **Close** or **Escape** returns focus to the button.
3. Review the report before sharing. Include the symptom, whether it occurred in the feed or a separate tab, and the post ID if known.

The console commands `log()`, `window.redditNSFWExportLog()` and `window.redditImageRecreationExportLog()` download `reddit-nsfw-log.txt`. They use the same formatter as the clipboard. Console messages use `[Reddit External Unblur]` and require `debugConsole`. The trace runs independently.

**Scope and privacy.** The script keeps all recorded events, repeats and timestamps in memory across same-page navigation. Copying and downloading leave history intact. A reload starts over. Reports include visited pages, posts and media addresses. Known challenge parameters are stripped, but other query values, signatures and fragments can remain. No automatic log upload occurs.

**Diagnostic summary.** Start with the post ID and the signal. Counts refer to observations. For example, `3 at 1505..4505` means three matching observations from +1505 through +4505 ms in recorded order. There may be changes between them. Check for an earlier error, a later native handoff and a different state at export. An offscreen player error is marked separately. The summary flags selected signals and cannot rule out other problems.

**Reading a report.** Check the header, `script-start`, version, settings, document state, scroll position and viewport. The snapshot lists every current matching card, with viewport cards first, and the native image rows collected for each. The event history can include posts that have since left the page.

- Add each signed millisecond offset to the UTC session start to recover event time. Retain the recorded order, including events with identical times.
- In 1.55 and later, `[+1505ms] #7 #2 #7` represents three observations at one time, in that exact order. Look up each number under **Repeated events**. Single events can appear inline. Match references only in timeline rows. Keep literal numbers inside payloads intact.
- Expand `@url` tokens after restoring event bodies. Earlier reports may use `@detail` tokens instead of numbered events. Each snapshot image still occupies one complete JSON row.
- Match tabs by normalized post URL. Element IDs, dictionary tokens and performance clocks are local to each session.

**Offline expansion.** From the repository root, run `node build/expand-log.js "path/to/reddit-nsfw-log.txt"` with Node.js. The [decoder](../build/expand-log.js) reads a file or standard input, expands the dictionaries and writes the readable timeline and snapshots to standard output. It checks the event count and rejects missing event IDs. Keep this output local unless you intend to share the URLs and browsing history it contains.

## Private local history

The [history CLI](../build/history/cli.js) stores reports supplied for analysis in one local file. On Windows the path is `AppData/Local/RedditNSFW/RedditNSFW.history.sqlite` under the user's home directory. On other platforms it uses `~/.local/share/RedditNSFW/`. The archive contains sensitive browsing history. Compression is reversible and the file is unencrypted. Keep it and any backups private. The userscript has no access to the database. There is no folder watcher, upload or background collection.

A project agent imports a complete report you provide unless you opt out. For manual use, pass explicit paths to the importer. Use `-` for standard input. Run from the repository root with Node.js 24. Node 24.13 reports an experimental warning for its built-in SQLite interface.

| Command | Result |
| --- | --- |
| `npm run history -- import "path/to/log.txt"` | Import one or more files as a transaction. The receipt gives the capture ID and number of new events. An identical file returns its existing ID. |
| `npm run history -- verify` | Check SQLite integrity, original checksums, compressed bodies, complete capture timelines, snapshot contents, post links and session metadata. |
| `npm run history -- stats` | List sessions and versions, event counts, repeat posts and per-capture timing indicators. A missing measurement appears as null. |
| `npm run history -- post abc123` | Compare captures and indexed incident observations for one post, including snapshot video errors. Use the capture summaries for other signals. |
| `npm run history -- summary 1` | Apply the current diagnostic summary rules to capture 1, including reports predating the summary feature. |
| `npm run history -- export 1` | Restore the exact input as `capture-1.txt` beside the archive. Existing files are protected from overwrite. |

The [reader](../build/history/report.js) accepts the complete combined reports with signed millisecond offsets and an Image Recreation snapshot, including the earlier detail dictionaries and the newer numbered events. The [store](../build/history/store.js) keeps compressed originals, individual snapshots, post links and shared event bodies. Each capture records the length of its session timeline. Compare cumulative counters within a session by differences. Repeated observations, including identical timestamps, keep separate ordinals.

An overlap requires matching session start, performance time origin, script version, settings and user agent plus an exact event prefix. Earlier captures can arrive late. Missing clock origins, divergent timelines or ambiguous matches stay separate. A failed batch rolls back. Preserve incomplete input separately for investigation. The tests use an in-memory database and never touch personal reports.

## First debugging pass

1. Confirm the installed version and [supported host](ARCHITECTURE.md#shared-assumptions). Disable old standalone Auto Unblur copies. Check `scan-found-blurs` and `process-blurred-container` for the expected NSFW wrapper and host.
2. Follow the post's `normalizedPostUrl` from `schedule-fallback` to a native owner, deferral, timer or build attempt. A cleared blur property alone cannot establish that the media appeared.
3. Match the reported symptom to the post’s viewport position and tab visibility at the time. A successful request, preload or nonzero layout box cannot confirm that the user saw the media.
4. If a black card has a native owner, check [picture ownership](#picture-and-recovery-checks) or [embed samples](#black-embeds-and-gifs). If reconstruction started, follow the [recovery attempt](#recovery-failures).

## Page state

If the header is readable but the feed or sidebar stays blurred, copy the log **while the problem is visible**. Compare it with a working load of the same address. Avoid sharing address-bar tokens in screenshots.

1. Follow `scan-found-blurs` from startup. Zero through export means the scans found no matching NSFW wrappers. Check `scanTiming.processedContainers` for work between scans. A complete document can still lack a feed.
2. Read **Page at export** and `pageState` in the snapshot. Compare `posts` (shreddit-post elements), `articles`, `mediaSlots` and `allBlurWrappers` with `matchingContainers`. These counts can overlap. Posts without matching wrappers call for checking the markup. Zero across all counts leaves no evidence of the usual feed structure.
3. Check `blur` for CSS filters and backdrop filters on the main area, first post, center of the viewport and their ancestors. Shared ancestors appear once. Open modal dialog backdrops are sampled separately. Dialog candidates can be hidden. A clean sample can miss other overlays, closed shadow trees and already blurred images.
4. `challengeParams` records only the presence of a known challenge key on the current URL. `documentStatus` is the original navigation response status when available, even after same-document navigation. Neither establishes that a challenge is active or that subsequent feed requests succeeded. A null `pageState` means the probe failed.

**Blurred main without recognized posts** means the main area has a CSS blur filter and all four feed counts are zero. From 1.59, `pageState.blurredMain` counts links, links containing `/comments/`, images, loaded images and videos under that element. Look for an explicit `inert` attribute on the main area or an ancestor, disabled pointer events and an `aria-busy` flag. These clues can distinguish an empty area from alternate markup. They cannot establish that the links work or the images contain post content.

Compare `resourceTiming.bufferedStatuses` between loads. It groups script and data (fetch and XMLHttpRequest) entries by HTTP status across all origins still in the browser buffer. A zero or unavailable status appears as `unknown`. A null breakdown means the timeline was unavailable. Missing entries, unrelated requests and same-document navigation limit comparisons. A 403 alone cannot identify a failed feed request.

### Recovered feed

From 1.61, `feedRecovery.lastCheck` gives the trigger, reason and performance clock time of the last check before a request. During `idle` or `waiting`, `atExport` reevaluates eligibility without starting recovery. A change from `loading` to `eligible` means the document became ready between observations. Check `busy-main`, `main-form`, `dialog` or `gate` before diagnosing a network problem. A null value in 1.60 gives no reason for the missing attempt.

From 1.64, a `gate` decision includes `lastCheck.gate`. `content` identifies Reddit's content gate, `in-feed-frame` identifies a verification frame inside the main area and `verification-frame` identifies an external frame that may need the page. A qualifying check records `hiddenExternalFrames` when an ancestor hides a frame outside the feed. A frame's presence cannot establish why Reddit left the feed empty. Check for a separate `request` event before attributing a failure to a listing refusal.

On 1.60 and later, look for `feed-recovery` in the summary and timeline. `waiting` means the main area matched once. `request` starts a listing read. `shown` counts appended pages and posts. `pageState` still describes Reddit's underlying document, so its counts may remain zero. Check `feedRecovery.mounted` and `feedRecovery.cards` for the separate feed and media states. `feed-media-failed` leaves a discussion link.

An `unavailable`, `timeout`, `non-json` or `no-matching-posts` result stops the read. Check the listing status separately from the document status. `superseded` means the target no longer qualified. `dismissed` and `navigation` record other reasons for teardown. No reload is needed to copy the full trace.

The browser fixture checks a synthetic empty feed with local media, paging, refusal, timeout, dismissal and native return. Only a live report can establish whether Reddit returned a usable listing in the affected session.

### Missing Reddit prompts

From 1.62, compare `feed-prompts` at the first qualifying observation, first listing request and first-page HTTP 403 with `pageState.prompts` at export. The export check runs when a blurred main area is inert and no shreddit-post elements were found. The ordinary `dialogs` count covers only the document. These checks also inspect open shadow roots and exclude the script's own controls and feed.

- A candidate can be a dialog, a component host, a verification frame or a marker. Several candidates can belong to one prompt. Compare `id` within the tab. `depth` counts shadow boundaries, `defined` indicates element registration and `controls` counts controls in the candidate and its immediate open root.
- From 1.63, the export summary uses `composedControls`. It follows nested open roots and assigned slots, using fallback children only for slots without an assignment. A dialog with zero direct controls can still have actions. Check `assignedSlots`, `hasText`, surrounding `context` and fixed `hints` from wording or labels. A menu can have a dialog role. An age-related component can wrap ordinary post media. Neither alone identifies a missing prompt.
- Check `block` and `ancestor` for closed dialogs, hidden parents, missing boxes or offscreen placement. `inert`, `ariaHidden` and `pointerEventsNone` are separate clues. A center hit tests one point inside the visible portion of a box. It cannot prove the prompt is usable.
- Zero candidates leaves closed roots, frame contents, unfamiliar markup and changes between samples unresolved. An unavailable probe is reported separately.

For a listing 403, check `feed-denial` and `feedRecovery.denial`. These record the response format, presence of Retry-After and fixed wording categories. Version 1.62 examined up to 16 KiB. From 1.63 the HTML limit is 256 KiB to reach past long headers. JSON and plain text keep the 16 KiB limit. `bodySeen` indicates whether the HTML sample reached a body tag. A prefix can miss the message. `retryAfterSeconds` records a numeric delay when supplied. It never schedules a retry. A hint can match incidental text and cannot establish why the original page was empty. These diagnostics exclude prompt text, form values, raw headers and response bodies.

## Interpreting hiccups and native blockers

| Signal | Interpretation |
| --- | --- |
| `scanTiming` and `scan-slow` | Synchronous script batches, total, average, maximum and processed containers. Nested scans count once. Inspect `byReason` for mutation, integrity, native image events, follow-ups, loading hints, resource timing, fallback timers and inline playback. |
| `pagePerformance.frames` and `scroll-frame-gap` | Foreground animation callback gaps during scroll bursts. No samples can mean no scrolling or no supported frame API. |
| `pagePerformance.timer` and `page-timer-lag` | Lateness of the existing integrity interval. Coarse sampling can miss brief stalls. |
| `page-visibility` | Visibility transitions reset timing baselines. Hidden intervals do not count as foreground stalls. |

Compare the page, scroll position and last scan around a gap. A nearby scan can be unrelated to the gap. Account for work outside the main scan before attributing a stall or clearing the script. These probes cannot isolate decoding, GPU work, Reddit code, extensions or asynchronous waits. See [thresholds and cadence](TUNING.md#diagnostic-thresholds).

`schedule-fallback` retains **every** decision. A `native-resolved` blocker means Reddit has priority. Check the owner reason.

- `visible-loaded-image` passed the script's image checks. See [external copies](#picture-and-recovery-checks) for pictures outside the card.
- `native-video-present` and `native-iframe-present` reserve playback even while hidden or loading. A changed owner state with a video error emits `native-media-error`. Regular scheduling comparisons omit video time.
- `revealed-embed-present` can describe a loader. Check [embed samples](#black-embeds-and-gifs) for nested player progress and errors. A reserved player can still be blank.

## Long sessions

Compare `session-sample` events from the first integrity scan and every twentieth scan. Check tab visibility, scroll position, processed card count and scan duration together. `scanTiming.byReason.integrity` retains the last and highest card counts. Compare these with foreground frame gaps before attributing a stall to scanning.

**What did polling do?** Check `integrityWork` in the snapshot. `passes` counts all integrity scans. `active` counts those with a tracked action. `repairs` counts the subset that restored a log control or backdrop style, performed a reveal action or retired a layer. `actions` counts operations, so one pass can contribute several. A pass without a tracked action may still have inspected a player or recorded a diagnostic observation.

Each active pass emits `integrity-actions` with its pass number, visibility, scan cost and action counts. Loading promotions, new deadlines, retry checks and inline attempts are tracked separately from repairs. Follow `fallback-timer-fired.scheduledByIntegrity` to see which deadlines survived. A scheduled deadline can be cancelled, and a retry check can hit shared backoff. An action during a poll cannot prove another observer would have missed it.

`sessionCounts` at export and the periodic samples separate retained events, unique payloads and their character count, cached posts, cooldowns, observed image sources, resource timing entries and active replacements. Counts indicate growth. They cannot establish browser heap usage.

The report header gives `formatMs` through URL compaction, `beforeUrlCompactionChars` after event grouping and `reportChars` before the metrics line is inserted. Lengths use JavaScript string units. Clipboard time is separate. Compare two exports in the same session to see whether formatting time grows faster than the report.

## Images loading behind scrolling

Follow the same post and `imageId` through these observations.

| Stage | What to compare |
| --- | --- |
| Discovery | `native-image-state` records nearby host size, fallback sizing, sources, loading and decoding attributes, completeness, natural dimensions and rendered boxes. An element keeps its ID across source changes. A different element can reuse the same URL. |
| Promotion | `native-image-preload` marks a real lazy-to-eager change. Compare its source and viewport with the later load. Reddit can still change its selection. `nativePreloading` reports support, tracked hosts and promotion count. |
| Request | `image-resource-timing` and matching `resourceTimings` show start, duration, response end and available sizes. Use `timingClock` to compare `firstSeenMs` and `startTimeMs`. Event offsets use the session start instead of the performance clock origin. |
| Completion | `native-image-load` and `native-image-error` include the target, candidate and blur checks, dimensions and image and host positions. `sourceObservedWaitMs` starts when the script first observed that source, which can be after the request started. |
| Follow-up | Nearby loads share a delayed sample per host. A source change, detached target or distant load can cancel it. A GIF can have natural dimensions before completion. Neither dimensions nor completion identifies the first painted frame. |

**Timing coverage.** The passive resource observer retains delivered image entries even if the [browser timeline fills](https://developer.mozilla.org/en-US/docs/Web/API/PerformanceResourceTiming#managing_resource_buffer_sizes) or a post leaves the page. Export drains queued observations and merges matching timeline entries, preserving distinct requests without double-counting overlap. Check `resourceTiming` for observer support, startup errors, retained entries, buffer counts and full-buffer notifications.

A null list means the timing API or source was unavailable. An empty list means no match was available. Restricted or cached values can be zero. Entries already missing at startup cannot be recovered. `decodedBodySize` measures response bytes. A small display box can still require a large transfer or decoded image allocation.

**Ordinary fallback.** Compare `fallback-deferred`, `fallback-viewport-entered` and `deferredFallbacks` with the [reconstruction margin](TUNING.md#recovery-and-reveal). Check `fallback-timer-fired.waitMs` against `intendedWaitMs`. The timer rechecks range, so firing alone does not establish a fetch. `fallback-timer-cancelled` identifies an obsolete target at the deadline.

Compare the viewport at timer firing, `image-source-selected` and `image-preload`. Starting on screen and finishing above it suggests the user scrolled past during loading. These are isolated samples. Preload precedes insertion.

- `resolved-media.fetchElapsedMs` covers lookup and resolution up to the event. `image-preload.elapsedMs` covers the load wait. `fallback-build-success.elapsedMs` covers that whole attempt. Avoid adding overlapping intervals.
- `image-source-selected` records the selection reason, original and selected addresses, target size and dimensions when known. `previewCandidates` counts hosts, eligible candidates and rejection reasons such as blur, crop, aspect ratio or insufficient size. See [selection rules](ARCHITECTURE.md#ordinary-reconstruction).
- `image-preload.ok` reports loading. `usable` also checks the frame. `image-preview-failed` distinguishes a load failure from a loaded aspect mismatch before the original is tried.

## Black embeds and GIFs

For a `native-video-present` owner, check `direct-gif-state` for recognized GIF previews requested as MP4. Compare visible observations of the same post, node and source. Look for repeated `failedPreview` samples, then changes to the error, dimensions, time or frame count. Elapsed time spans observations and cannot establish continuous visibility. Direct players remain under Reddit's control. The following embed checks apply when a revealed wrapper owns playback.

Leave the affected tab in front for about ten seconds if possible. Copy while the area is black. If playback returns, another copy in the same tab includes the transition. A second report from the same post in its feed or a foreground tab makes a useful comparison.

1. Check `script-start.visibility`, `page-visibility` and each sample's viewport. A long session can include little foreground time. A matching permalink can also supply hidden-tab samples.
2. Compare `native-embed-state.surfaces` with `mediaDiagnostics.posts[].embed` at export. A stable node ID lets you compare readiness, dimensions, current time, paused state, frame counters and errors. A changed ID indicates a replacement.
3. Distinguish wrapper configuration from real content. `children` counts light DOM children. `shadowContent` summarizes an accessible open root, including direct children, tags, slot assignments, alerts, progress markers and text presence. Null means no open root was accessible. `busy` reflects the wrapper's busy attribute.
4. `hasEmbedData` and `configuredFrame` indicate configuration, including literal iframe markup. Look for an actual iframe or video. The report omits raw markup and message text. Closed roots and frame contents remain inaccessible. Even an advancing clock does not prove what the user saw.

A January 1 capture showed two loaded, blurred previews shrinking to zero inside a stable container. The loader reserved playback, so ordinary reconstruction never ran. A separate lightbox report recorded HTTP 403 for a different post. Keep those failure paths separate.

## Inline playback and background requests

**Inline recovery.** Compare `native-embed-state.recovery`, the exported post's `inlinePlayback` and `inline-playback` events. The substitute stays separate from the native surfaces. See [qualifying failures](ARCHITECTURE.md#seamless-inline-playback).

**RedGIFs startup in 1.57 and later.** Compare `page-visibility` with the first `inline-playback` event in phase `waiting`. A sized card can still contain a zero-size player. Check the embed's `renderedBox`, `visible` and `viewport` in `native-embed-state`. The `trigger` identifies a scan, integrity pass, tab visibility change, intersection, resize or mutation.

Compare `intendedWaitMs` on `waiting` with `elapsedMs` on the matching `loading` event. A `confirmation` trigger means the dedicated timer ran the final check. Follow the same post and node ID, starting over after `retired`. Subtract `elapsedMs` at `loading` from its value at `frame-load` to isolate the iframe load interval. Cross-origin player startup and the first visible frame remain unknown.

| Signal | Meaning |
| --- | --- |
| `empty-redgifs-frame` | An empty configured wrapper had a recognized provider address. Check `recognizedRedgifsFrame` when present. |
| `failed-gif-preview` | The native MP4 preview failed without playback. The script tries an inferred original GIF address. |
| `waiting` → `loading` | Matching visible observations met the minimum separation and the target still qualified. |
| `frame-load` or `image-load` | The iframe reported a load or the GIF loaded with positive dimensions. Verify playback and sizing visually. |
| `failed` or `retired` | Inspect the cause for timeout, error, changed target, viewport exit or native return. |

**Background requests.** In `backgroundRequests`, compare `backgroundImageIds` with `otherImageIds` for the exact URL. Other elements can share a source even if they never complete. Match IDs to load events for visibility and timing. `requestCount` and `durationsMs` reflect matching browser entries. A zero count means no matching entries. A null count means unavailable timing. Do not infer which element initiated a shared request or add overlapping durations as user wait time.

In `backdropUsage`, `backgroundOnly` means only decorative image IDs have been observed for that exact URL so far. `shared` includes any other observed image role. Each group counts distinct sources, matching image-initiated timings, sources without such timings, reported positive transfer bytes, zero or unknown sizes and maximum duration. A zero size can reflect caching or unavailable timing. These measurements cannot establish which transfers could safely be avoided.

## Picture and recovery checks

Check `imageState.rejection` in native load and error events and `renderState.rejection` in recovery samples. A `clipped` image can have positive dimensions outside a carousel's visible area. A `blur-filter` can come from an ancestor above the host. A snapshot no longer refreshes the last usable timestamp.

- Scroll continuously. Check readiness at viewport entry, stable dimensions and gallery navigation. With backdrop hiding enabled, inspect `decorativeBackground` and computed `visibility`.
- Open a sharp picture in the same post's lightbox and return. Look for `samePostLightbox` and owner reasons `same-post-lightbox`, `moved-native-image` or `visible-post-image-copy`. A visible qualifying picture should suppress recovery. A hidden or detached one alone should leave the ordinary deadline intact.
- Check `fallback-target-changed` for recycled cards and `fallback-layer-lost` or `fallback-retired` for lost layers or ineligible wrappers. Confirm the old layer and any temporary host sizing disappear even if there is no replacement wrapper.
- Verify that recovery happens inside the card without a prompt or new tab. Test a working player alongside a failing one to detect accidental replacement.

## Flicker and native handoff

Compare `fallback-layout-seeded` with `fallback-image-state`. The layout event records measured and natural dimensions, aspect ratio and whether the script seeded the host height. It does **not** export the calculated numeric height cap. Compare actual boxes with [layout rules](ARCHITECTURE.md#ordinary-reconstruction). Check insertion, load, error and delayed samples. A zero box after `connected: false` can reflect removal.

`fallback-yielded-to-native` records the owner and host heights before and after removal. `native-handoff-layout-lost` flags immediate loss of native usability. For image handoffs, `native-handoff-followup.checks` groups up to two frame samples and a delayed check. Inspect `sameTarget`, elapsed time, connection and dimensions. A changed target makes null dimensions inconclusive. Hidden tabs can skip frames, and these checks can miss intermediate changes.

## Recovery failures

Look for `fetch-post-data-failed.request.timedOut` even after a successful HTTP status. The body can stall after headers arrive. `metadata-cooldown` records a delayed lookup for an already limited path. A waiting card can show `shared-backoff` with attempt zero. Compare `requestedSrc`, index and observed source for gallery slide events.

- **Post identity.** Check `missing-overlay-host`, `missing-post-href`, `normalize-post-href-failed` and `fetch-post-url-failed`. Confirm a comment link resolved to its parent post. If login prompts appear, check the [reveal options](TUNING.md#recovery-and-reveal).
- **Metadata.** `fetch-post-data-failed.request` contains the request and response URLs, status, redirects, content type, Retry-After and elapsed time when available. A 403 establishes rejection of the auxiliary lookup. It cannot explain the rejection or show that the native picture failed.
- **Resolution.** Check `resolved-media.mediaType` against the expected post. For galleries compare `gallery-preload` and `gallery-render-index`. For timeouts check `image-preload-timeout`. `unblur-property-failed` and `fallback-build-error` identify different stages.
- **Retry.** `fallback-build-failed` gives the attempt, category, status and retry delay. `fallback-recovery-state` includes pending native source, owner, phase, retry deadline, viewport, visual styles, individual image render paths and last usable image. `retry-wait` permits one [eligible retry](TUNING.md#silent-retries). `stopped` keeps the same target quiet. Check for `fallback-build-success`, `fallback-suppressed` or native handoff afterward.

### Native image replacement

On 2026-11-12, images 421 and 422 loaded at +15 s. After a URL change at +17.5 s, the nodes left the post host. They were usable again before the old controls disappeared at +27.5 s and +36.1 s. The trace establishes DOM removal and return. It cannot show whether the browser continued painting the images.

The former grace period added 2.2 s to ordinary recovery and still missed the longer gap. Keep `lastResolvedNativeImage` as evidence only. Compare its ID, source, age, connection, host membership, source match, dimensions, readiness, visibility and error invalidation at timer and recovery decisions. See [recovery safeguards](ARCHITECTURE.md#recovery-safeguards).

### Video recovery

Check `video-candidates` in probe order, `video-candidate-failed` and `video-candidate-selected` or `video-candidate-none-playable`. Preload success cannot establish autoplay. Inspect native and fallback player state separately.

Version 1.29 weakened native priority and could cover a stream with a preview. Version 1.30 added an opaque clipped video layer to prevent edge bleed but did not solve ownership. Version 1.31 restored native priority and stale-work checks. Preserve that protection when investigating an apparently stuck player.

## Repository checks

`npm test` runs five local suites. Use the [README workflow](../README.md#workflow) for full verification, including generated documentation and version handling.

| Check | Coverage |
| --- | --- |
| [Userscript](../build/check-userscripts.js) | Generated output freshness, catalog name and host agreement, header boundaries, grants, launch timing, diagnostic version and JavaScript syntax |
| [History](../build/check-history.js) | Current and legacy reports, overlap in both directions, conflicting histories, duplicate and failed imports, corruption and byte-exact restoration |
| [Publication](../build/check-publication.js) | Disposable Git history with staged, unstaged, reverted and merged protected content, plus a clean detached release |
| [Media recovery](../build/check-media-recovery.js) | Native loading hints, scheduling and deferral, stale targets, ownership, preview sizing, video URLs, preload cleanup, caching and HTTP diagnostics |
| [Log controls](../build/check-log-controls.js) | Clipboard and downloads, redaction, full history, timing, image identity, backdrop sharing, lightboxes, embed inspection, inline recovery, silent retries and handoff |

The media and log suites load source modules directly with [browser doubles](../build/test-browser-env.js). The log suite shares one [fixture](../build/tests/fixture.js) across [handoff](../build/tests/handoff.js), [playback](../build/tests/playback.js), [embed timing](../build/tests/embed-watch.js) and [observation](../build/tests/observations.js) scenarios so the final export includes the entire test session.

Run `npm run test:browser` separately with Chrome installed. Set `CHROME_BIN` to the executable if needed. The [runner](../build/check-browser.js) serves a [synthetic feed](../build/fixture.html) on loopback and runs the full userscript in a temporary headless profile. It checks startup, real clipping, gallery event attribution, mutation processing, navigation, layer retirement, sizing and native handoff. It also times an initially hidden RedGIFs embed through the frame request in virtual time, substitutes a local blank frame and checks immediate native takeover. Live Reddit markup, installed versions, cross-origin playback and visible results still require field evidence.
