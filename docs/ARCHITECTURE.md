# Architecture

[Image Recreation](../src/userscripts/reddit-image-recreation.user.js) first asks Reddit to reveal native media. It then decides who controls the card. That decision separates ordinary reconstruction from the two cases where a reserved player can receive an inline substitute.

## Shared assumptions

Tampermonkey runs the script at `document-idle` on `https://www.reddit.com/*` and `https://sh.reddit.com/*`. The script depends on Reddit's element names, slots and post data. A change to any of them can affect detection even when the script loads normally.

## Runtime modules

[page.mjs](../src/page.mjs) connects startup, navigation, mutation batches and integrity scans. Each installed tab has its own module state inside one generated script. Importing a test module does not start the page observers. The application supplies the viewport callback and the snapshot collector to avoid circular dependencies.

| Responsibility | Source and ownership |
| --- | --- |
| Identity and configuration | [Card lookup](../src/card.mjs) and [permalink selection](../src/post.mjs) identify the target. [Config](../src/config.mjs) supplies settings and the version used by both header and logs. |
| Native media | [Reveal](../src/native/reveal.mjs), [visibility](../src/native/visibility.mjs), [preloading](../src/native/preloader.mjs) and [ownership](../src/native/owner.mjs) govern native pictures. [Events](../src/native/events.mjs) react to loads and errors. [Playback](../src/native/playback.mjs) handles the two inline exceptions. The [embed watcher](../src/native/embed-watch.mjs) tracks recognized RedGIFs players. |
| Reconstruction | [Scheduling](../src/recovery/schedule.mjs) coordinates [viewport deadlines](../src/recovery/viewport.mjs), [handoff](../src/recovery/handoff.mjs) and [attempts](../src/recovery/attempt.mjs). [Layer state](../src/recovery/layers.mjs) tracks active targets and restores host styles. |
| Media and layout | [Metadata](../src/media/metadata.mjs) owns shared lookups and backoff. [Source selection](../src/media/sources.mjs) ranks candidates. [Preloads](../src/media/preload.mjs) probe them. [Rendering](../src/render/layers.mjs) shares one layer constructor and [sizing rules](../src/render/layout.mjs). |
| Diagnostics | [Reporter](../src/diagnostics/reporter.mjs) retains the trace. [Snapshot](../src/diagnostics/snapshot.mjs), [pictures](../src/diagnostics/pictures.mjs), [timing](../src/diagnostics/performance.mjs) and [resources](../src/diagnostics/resources.mjs) gather evidence. [Formatting](../src/diagnostics/format.mjs) is shared with offline analysis. [Controls](../src/diagnostics/control.mjs) handle copy and download. |

## Media handling

### Empty subreddit feeds

On a single subreddit listing, the [page check](../src/native/page.mjs) looks for a complete document with a blurred, inert main area that ignores pointer events. Native posts, media, forms or links inside the main area, a busy main area or ancestor, a busy loader within it, a detected gate or a dialog disqualify it. An inert button or an unrelated busy widget elsewhere on the page cannot veto recovery. This path is independent of per-card reveal and reconstruction.

The [feed coordinator](../src/recovery/feed.mjs) confirms the same element and URL on two visible checks. It requests the same origin's subreddit listing with the current session, selected sort and time range. It sends no page referrer or challenge parameters. It rejects redirects, failed responses and non-JSON pages. It rechecks the target before displaying matching posts. Navigation, loss of eligibility or dismissal retires the view and cancels pending listing work.

The page check reserves the page for explicit Reddit content gates and for any verification frame in the main area. An external verification frame can coexist with recovery only when it has no layout boxes and an ancestor has `display: none`. The check considers every matching frame in the document. Zero size, transparency or offscreen position alone cannot qualify. If a frame becomes visible, the next check cancels pending work or removes the recovered view. The script never changes or interacts with a verification frame.

The [recovered feed](../src/render/feed.mjs) has its own scroll area and shadow tree. It leaves Reddit's original markup in place. Titles and self-post bodies use plain text. Links point to Reddit discussions. The existing renderer handles nearby Reddit images, galleries and video. Spoiler bodies and media are omitted. External players and native actions such as voting are unavailable in this view. Scrolling near the end or choosing **More posts** follows a new listing cursor once. Duplicate posts are skipped.

### Image Recreation

1. **Discover the card.** Startup and navigation scans find `shreddit-blurred-container[reason="nsfw"]`. A mutation observer handles added elements and changes to `blurred` or `reason`. The media host is the closest `[slot="post-media-container"]` or the container's parent.
2. **Ask Reddit to reveal the media.** `unblurElement()` clears the property and removes the attribute. The defaults leave reveal and login buttons alone. A cleared flag says nothing about whether a picture or player is ready.
3. **Identify the post.** `resolvePostHref()` looks for a matching post ID and comments link, ignoring reconstructed links. The current comments route can identify a matching post. Normalization removes the comment suffix, query and fragment to recover the parent permalink.
4. **Choose the path.** `findNativeMediaOwner()` checks players before pictures. `scheduleFallbackBuild()` records the owner and all blockers on every evaluation.

| Current evidence | What follows |
| --- | --- |
| Native video or iframe, even hidden or loading | Reserve playback. A reconstructed preview could cover the stream. |
| Embed or async loader in a revealed slot | Reserve playback and inspect accessible content. Only [inline recovery](#seamless-inline-playback) can supplement this path. |
| Usable foreground picture, including a verified external copy | Cancel pending work and yield any replacement to Reddit. |
| Active attempt, built layer or enabled native reveal guard | Avoid duplicate work. Recheck a pending retry on subsequent scans. |
| No blocker | Apply the viewport gate and start the ordinary recovery deadline when eligible. |

### Feed image loading

Two independent observers use the [configured margins](TUNING.md#image-recreation-script-knobs). Native reveal runs even when a card is distant.

- `createNativeImagePreloader()` visits hosts during scans, after child additions and on observer entry. It promotes a sourced, unfinished lazy image to eager when the box is visible and overlaps the host. It skips marked backgrounds, blurred URLs, custom layers, hidden or clipped slides and hosts containing a video, iframe or `shreddit-player`. Reddit retains source, `srcset`, decoding and layout decisions.
- `createViewportFallbackGate()` defers distant cards. On entry it checks the current post again. Rescans preserve the first deadline for an eligible host, container and post. Leaving range before execution defers the attempt until a fresh entry. Missing geometry allows recovery of collapsed cards.

Integrity scans prune detached or reparented targets, restore the log control and backdrop style, and revisit live containers. Existing scans handle eligibility when `IntersectionObserver` is unavailable. The separate URL poll triggers a navigation scan only when the URL changes.

### Native pictures and card reuse

The script accepts a native picture only when its element is connected, visible and loaded with positive natural and rendered dimensions. It checks the source, candidate type and CSS blur filters. Visibility checks follow assigned slots and shadow hosts. Inside a blur wrapper, an eligible Reddit image can qualify without alt text. Decorative markers take precedence over gallery membership.

`inspectPicture()` supplies the eligibility decision for native ownership, pending images, loading hints and diagnostics. It rejects blurred sources even outside the wrapper. For in-card images, intersect the image rectangle with the media box and clipping ancestors inside it, separately on each axis. A partially visible slide can qualify. This test is independent of page scrolling and cannot detect arbitrary masks or another element covering the image.

The scoped style hides marked backdrops and makes their immediate wrapper black. Hiding an image does not cancel its download. Even with the style disabled, decorative copies cannot claim ownership.

If no media inside the host qualifies, `findExternalImageOwner()` checks visible, loaded pictures intersecting the viewport. A same-post lightbox route allows a qualifying viewer image. Otherwise, a moved element or a copy in the same article must match the previous source and overlap the card. A different media host or conflicting post ID disqualifies it.

### Ordinary reconstruction

At the deadline, the script rechecks the host, container, post, native owner and range. `buildFallback()` registers the attempt in `customTargets` without inserting a loading overlay. `attemptFallback()` requests `/.json?raw_json=1` for the post. `mediaCache` shares pending and successful lookups by post path and evicts failed or empty results.

The shared read owns one deadline for the response and its JSON body. On timeout it aborts the request and settles all waiting callers. The next eligible attempt can start a fresh read. A separate per-path cooldown survives failed cache entries. Cards arriving during that delay wait without spending an attempt.

`resolveMediaFromPost()` tries the following paths in order.

| Path | Selection and rendering |
| --- | --- |
| Gallery | Keep the ordered metadata items with usable addresses. At least two must resolve. Preload the first and preserve gallery navigation. |
| Video | Prefer Reddit video metadata, then video previews or MP4 variants. Probe ranked sources sequentially. Start muted and expose controls if playback needs help. |
| Single image | Prefer direct candidates and advertised previews before inferring an `i.redd.it` address. Preload the selected source and try the original if a sized preview fails. |

**Video ranking.** For a recognized `DASH_` or `CMAF_` MP4 path, try higher 1080 and 720 variants in the original family and then its sibling. Try the declared address and its same-height sibling before lower 360 and 240 variants. Only heights above or below the declared height qualify for those respective groups. Path changes preserve queries and fragments. Other paths keep their supplied addresses.

**Preview selection.** `selectDisplayImageSource()` uses measured dimensions, aspect ratio and pixel density. It picks the smallest adequate advertised resolution smaller than the original. It accepts signed previews on `preview.redd.it`, `cf.preview.redd.it` and `external-preview.redd.it` after HTML decoding. It rejects blurred URLs and crop modes other than `smart`. Both advertised and loaded aspect ratios must be within 2% of the original. Animation, insufficient metadata or no suitable preview keeps the original selection.

**Layout.** `measureFallbackLayout()` considers host, wrapper, source and preloaded dimensions. It limits the calculated height using detected pixel caps. `applyFallbackLayout()` can seed a collapsed host and applies a 180 px floor to positive minimum heights. A measured cap below that floor may therefore be exceeded. The script restores the previous host minimum height on removal. Opaque, clipped layers keep underlying media out of letterboxed areas.

The attempt progresses from `loading` to `built`, `retry-wait` or `stopped`. The [silent retry policy](TUNING.md#silent-retries) applies to the whole attempt. Trying an original after a preview fails is part of the same attempt.

`installedHosts` tracks built layers independently of wrapper discovery. Removal and reason changes trigger cleanup, with the integrity scan as a backup. The script restores the previous position and seeded minimum height if its own values are still present. Gallery navigation cancels prior slide listeners and delayed samples before assigning the next source.

### Seamless inline playback

Ordinary JSON reconstruction stays blocked while a revealed embed owns the card. `inspectNativeEmbed()` examines accessible elements and open shadow roots. `playbackIssue()` requires one visible target and rejects competing media, a usable picture, a busy wrapper, an `iframe`, `object`, `embed` or `canvas`. Only this embed path qualifies for the substitutions below. A direct native video owner retains control even when a GIF preview fails. [Visible samples](DEBUGGING.md#black-embeds-and-gifs) track what follows.

| Failure | Additional evidence | Inline response |
| --- | --- | --- |
| Empty RedGIFs frame | A configured `shreddit-embed` with no light children, an empty accessible shadow root, no competing `shreddit-player` and a recognized HTTPS RedGIFs frame path | Build a sandboxed iframe using the validated provider address. Never insert the supplied HTML. |
| Failed GIF preview | A paused `preview.redd.it` GIF requested as MP4, error 4, network state 3, ready state 0, no dimensions, progress or known frames, and no blur parameter | Infer the original `i.redd.it` GIF from the simple filename and fit it inside the card. |

`refreshInlinePlayback()` requires matching foreground observations of the same failure, post, owner, node, source and destination separated by at least the fallback delay. It checks the current target again before mounting and on completion. The absolute layer has its own shadow tree, so native detection ignores the replacement. It stays hidden until load. An image also needs positive natural dimensions.

The watcher tracks a single configured RedGIFs embed per card, even when it initially has no size. Tab visibility and viewport entry trigger a check of that card. Only foreground cards in view get individual resize and content observers. They watch the embed, its open shadow root and the surrounding media for layout changes or native playback. These checks do not run ordinary reconstruction.

Once both card and empty player are in view, one timer requests confirmation at the end of the minimum wait. Repeated observations preserve the deadline. Hiding the tab, leaving view, losing the target or detecting native content cancels recovery. A newly eligible player starts a fresh wait. Native return also removes a mounted substitute. Pruning drops detached watches. Existing scans cover missed transitions and still drive failed GIF preview recovery. A failed load stops that attempt for the current episode. [Playback diagnostics](DEBUGGING.md#inline-playback-and-background-requests) distinguish a reported load from verified playback.

## Recovery safeguards

- Keep direct reveal separate from reconstruction. Preserve native playback even during startup. Do not cover a reserved player based on elapsed time alone.
- Keep the ordinary deadline when a previously usable image disappears. A previous sighting alone never delays recovery. Preserve identity, source, age, connection, host membership, readiness, rendered state and matching error invalidation for diagnosis. See the [replacement trace](DEBUGGING.md#native-image-replacement).
- Recheck ownership and target identity after metadata, image preloads and video probes. An obsolete attempt must leave newer work intact. Rescans release stale targets and detect removed media layers.
- Bound image preloads and clean up their listeners. Record build exceptions and stop quietly. Recovery must remain automatic in the existing card.

## Diagnostic controls

On a stalled feed, [prompt diagnostics](../src/diagnostics/prompts.mjs) inspect the document and open shadow roots. They follow slot assignments inside candidates and report control counts and fixed categories without exporting identifying attributes, labels or text. The original feed checks still decide whether to request a listing. Prompt observations never click, dismiss or restyle controls. A first-page HTTP 403 stops recovery immediately. [Denial diagnostics](../src/diagnostics/denial.mjs) classify a bounded sample of that response under the existing deadline. See [missing prompts](DEBUGGING.md#missing-reddit-prompts) for the limits of both signals.

At export, [the page snapshot](../src/diagnostics/snapshot.mjs) samples the feed structure, dialog candidates and CSS blur independently of card discovery. It counts content inside a filtered main area and uses the same challenge keys as URL redaction, retaining only a presence flag for those keys. The resource snapshot groups buffered script and data responses by status without storing their URLs. [Page state](DEBUGGING.md#page-state) is observational and never triggers recovery.

`getSharedLogReporter()` serves **Copy log** and all download aliases. `recordState()` compares the last serialized decision per live element in a weak map. A change can trigger console or error reporting. Every observation still enters the session history, including identical repeats. Payload sharing and export dictionaries reduce duplication without evicting events.

Native image observations use stable element IDs. Loads and errors record the target immediately. Nearby load bursts share a replaceable follow-up per host, guarded by timer, host, post and source identity. The resource observer retains image request entries without issuing requests or changing browser buffers. Export drains queued observations, joins matching timings and snapshots all current matching cards, with viewport cards first.

`measureScan()` counts an outer synchronous batch once. Foreground timer and scroll probes observe page scheduling independently. See [Debugging](DEBUGGING.md#interpreting-hiccups-and-native-blockers) for coverage and [Tuning](TUNING.md#diagnostic-thresholds) for thresholds.

Within one mutation delivery each affected blur wrapper is processed once. The existing integrity pass records [synchronous actions and costs](DEBUGGING.md#long-sessions). Its counters stop before asynchronous lookups complete. A pending deadline carries its origin to the timer event. Backdrop measurements group observed image resource timings by exact URL at export, so a later foreground observation can reclassify a previously background-only URL.

Export looks up owners without updating the last usable native image. After draining queued observations, `indexHistory()` groups identical source, event and serialized detail values and preserves an ordered index for every observation. The [summary](DEBUGGING.md#combined-export) aggregates signals by post and type. Promotion and load pairs use timeline order. The formatter shares repeated JSON event bodies and groups adjacent references at equal millisecond offsets. The [offline decoder](../build/expand-log.js) restores each occurrence. Neither a missing summary nor a change in grouping removes any underlying events.

## Repository support layer

The [catalog](../src/script-catalog.js) supplies the file list for [header and syntax checks](../build/check-userscripts.js). [Doc sync](../build/sync-docs.js) renders the README summary and [script inventory](SCRIPTS.md). The [workflow](../README.md#workflow) verifies generated output. The [esbuild step](../build/bundle.js) inserts the Tampermonkey header and emits a single readable browser script from the catalog entry. The [history CLI](../build/history/cli.js) runs separately in Node.js. The browser has no SQLite code or access to the private archive.
