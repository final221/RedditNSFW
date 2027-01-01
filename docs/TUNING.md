# Tuning

For a local experiment, edit `CONFIG` near the top of [Image Recreation](../src/userscripts/reddit-image-recreation.user.js) in Tampermonkey. For a repository change, edit [config.mjs](../src/config.mjs) and rebuild with `npm run bundle`. A rebuild overwrites edits to the generated file. Save and reload the tab. **Copy log** includes the active settings. Keep a baseline report, change one setting and repeat the same browsing action. Compare readiness as posts enter view, card size and playback.

## Image Recreation script knobs

### Loading and appearance

| Setting | Default | Effect |
| --- | --- | --- |
| `preloadNativeImages` | `true` | Promote eligible nearby images from lazy to eager. Disable to leave Reddit's loading hints alone. |
| `nativeImagePreloadMarginPx` | `1000` | Vertical range in pixels for those hints. A larger range can start more transfers, including animations. |
| `hideDecorativeBackgrounds` | `true` | Hide Reddit's marked backdrops. Turning this off restores their appearance. They remain excluded from promotion and foreground ownership. |
| `useSizedImagePreviews` | `true` | For reconstructed single pictures, try the smallest adequate full-frame preview. Disable to use the original selection. |

Hiding a background does not stop its request. Check [source sharing](DEBUGGING.md#inline-playback-and-background-requests) before attributing a transfer to the backdrop. Reconstructed layers keep opaque margins regardless of the backdrop setting.

### Recovery and reveal

| Setting | Default | Effect |
| --- | --- | --- |
| `fallbackViewportMarginPx` | `1000` | Vertical range in pixels for ordinary reconstruction. Native reveal still runs for distant posts. |
| `fallbackDelayMs` | `1200` | Wait in milliseconds from the first eligible decision for the same card and post. Also sets the minimum separation between qualifying visible samples for [inline playback](ARCHITECTURE.md#seamless-inline-playback). An empty RedGIFs embed gets a dedicated check at this deadline. The browser can run it later. |
| `imagePreloadTimeoutMs` | `8000` | Deadline in milliseconds for each image preload and for loading an inline substitute, including the RedGIFs frame. |
| `metadataTimeoutMs` | `10000` | Shared time budget in milliseconds for a post lookup, from sending the request through reading the JSON body. A shorter budget can interrupt slow but working requests. |
| `videoRecoveryTimeoutMs` | `1800` | Check whether a reconstructed video needs controls if playback has not started. A playback error or rejected play request can expose controls earlier. |
| `preferNativeReveal` | `false` | When enabled, matching Reddit reveal controls can block ordinary reconstruction even if they lead to login. |
| `useClickFallback` | `false` | When enabled and the blur state already looks cleared, the script can click a matching control. The search can extend to the document and open login or registration prompts. Leave disabled for normal browsing. |

The two margins are independent. Changing a loading hint cannot force Reddit to create the media element. A shorter fallback delay cannot override native playback priority. Rescans preserve an eligible deadline. Reentry after deferral starts a new one.

### Diagnostic thresholds

| Setting | Default | What gets recorded |
| --- | --- | --- |
| `debugSlowScanMs` | `50` | `scan-slow` for a measured synchronous batch at or above this duration |
| `debugFrameGapMs` | `100` | `scroll-frame-gap` for gaps between sampled foreground frame callbacks during scroll bursts |
| `debugTimerLagMs` | `100` | `page-timer-lag` for foreground lateness relative to the integrity interval |
| `debugConsole` | `false` | Enable console messages prefixed with `[Reddit External Unblur]` |

All three thresholds are in milliseconds. They control which timing samples produce events. Counters still update. The full in-memory trace, **Copy log** and [download commands](DEBUGGING.md#combined-export) remain available with console output disabled. The summary and compact timeline are automatic. They add no polling, limits or request filters.

[Page state and buffered response counts](DEBUGGING.md#page-state) are sampled when generating a report. [Prompt checks](DEBUGGING.md#missing-reddit-prompts) also run at specific recovery stages. They add no interval, request, retry or automatic reload.

## Silent retries

Ordinary reconstruction permits one further attempt for an eligible failure on the same target. The next scan must find the tab visible, the host within reconstruction range, the deadline reached and no competing blocker. The retry requires no click or loading overlay.

| First failure | Earliest retry |
| --- | --- |
| Metadata timeout, network failure without a status, HTTP 408 or 5xx | 3 seconds, or later if required by `Retry-After` |
| HTTP 429 | 30 seconds if the header is absent. Otherwise use the server delay with a 3-second minimum. |
| Failed media preload | 3 seconds |
| HTTP 403, other ineligible responses, invalid backoff, missing media or build exception | Stop quietly |

The script accepts seconds or a date for `Retry-After`. A second failure stops that sequence. Trying an original after a sized preview fails stays within one build attempt. Inline playback has its own lifecycle and stops on a failed load for the current episode.

Cards in the same tab share a cooldown for the same normalized post path after HTTP 429 or an eligible error with a valid `Retry-After`. Waiting on another card's cooldown leaves the attempt budget intact. The same visibility and ownership checks apply when the delay expires.

## Fixed behavior

These values and mechanisms are outside `CONFIG`.

| Mechanism | Behavior |
| --- | --- |
| URL check | Compare the address every 500 ms. A change triggers a scan. |
| Integrity scan | Every 1500 ms, revisit matching cards, prune stale targets and restore missing diagnostic controls or backdrop styling. |
| [Empty subreddit feed](ARCHITECTURE.md#empty-subreddit-feeds) | Document scans, load completion and visibility changes check eligibility. A matching main area gets a confirmation at `fallbackDelayMs`. The listing uses `metadataTimeoutMs` per page with no automatic failure retry. Media uses `fallbackViewportMarginPx`. Scrolling within 600 px of the end can load the next page. |
| Native image follow-up | Nearby load bursts share one replaceable 250 ms check per host. |
| Handoff checks | Sample up to two animation frames and once after 250 ms. Hidden tabs skip frame checks. |
| Scroll probe | Stop sampling 250 ms after the last scroll event. Tab visibility changes reset the timing baselines. |
| Video preload | Each ranked video candidate has its own 8000 ms deadline. This is separate from the controls timeout. |
| `mediaCache` | Internal map sharing successful and pending post lookups. Failed or empty results leave the cache. |

## Tuning rule

More polling, wider scans or extra requests need evidence of a [visible improvement](DEBUGGING.md#first-debugging-pass). Preserve automatic recovery, stable sizing and working native playback. Compare [integrity work](DEBUGGING.md#long-sessions) with foreground stalls. Review [exact source sharing](DEBUGGING.md#inline-playback-and-background-requests) before considering any backdrop request changes.
