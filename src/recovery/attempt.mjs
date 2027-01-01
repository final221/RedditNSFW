import { normalizePostHref } from '../post.mjs';
import { nowMs, recordDebug } from '../diagnostics/reporter.mjs';
import { resolveMediaFromPost } from '../media/sources.mjs';
import { fetchPostData, retryDelayMs } from '../media/metadata.mjs';
import { customTargets, installedHosts, removeCustomLayer } from './layers.mjs';
import { canContinueFallback, recordRecoveryState, shouldBuildFallback } from './handoff.mjs';
import { installFallbackMedia } from '../render/layers.mjs';
import { getOverlayHost } from '../card.mjs';

function failFallback(host, target, failure, request) {
    const delay = target.attempt === 1 ? retryDelayMs(failure, request) : null;
    target.failure = failure;
    target.phase = delay == null ? 'stopped' : 'retry-wait';
    target.retryAt = delay == null ? null : nowMs() + delay;
    recordDebug('fallback-build-failed', {
        normalizedPostUrl: target.url, failure, attempt: target.attempt,
        status: request?.status ?? null, retryDelayMs: delay
    });
    recordRecoveryState(host, target);
}

export function buildFallback(blur, image, postHref) {
    const host = getOverlayHost(blur);
    if (!host || !shouldBuildFallback(host, blur)) return;
    const target = { blur, url: normalizePostHref(postHref), layer: null, attempt: 0 };
    customTargets.set(host, target);
    return attemptFallback(host, target, image);
}

export async function attemptFallback(host, target, img) {
    const { blur: blurContainer, url: normalizedPostUrl } = target;
    target.phase = 'loading';
    target.failure = null;
    target.attempt++;
    const attemptStartedAt = nowMs();
    const canContinue = () => canContinueFallback(host, blurContainer, target);
    try {
        if (!canContinue()) return;
        if (!normalizedPostUrl) {
            recordDebug('missing-post-href', { currentUrl: location.href });
            failFallback(host, target, 'missing-href');
            return;
        }
        const lookup = {};
        const post = await fetchPostData(normalizedPostUrl, lookup);
        if (!canContinue()) return;
        if (lookup.deferredUntil != null) {
            // Waiting on another card's cooldown consumes no attempt.
            target.attempt--;
            target.phase = 'retry-wait';
            target.failure = 'shared-backoff';
            target.retryAt = lookup.deferredUntil;
            recordRecoveryState(host, target);
            return;
        }
        const media = resolveMediaFromPost(post);
        recordDebug('resolved-media', {
            normalizedPostUrl, mediaType: media?.type || null, attempt: target.attempt,
            fetchElapsedMs: Math.round(nowMs() - attemptStartedAt)
        });
        if (!media) {
            failFallback(host, target, post ? 'no-media' : 'lookup', lookup.request);
            return;
        }
        const built = await installFallbackMedia(host, blurContainer, img, media, normalizedPostUrl, canContinue);
        if (customTargets.get(host) !== target) return;
        if (!built) {
            if (canContinue()) failFallback(host, target, 'preload');
            return;
        }
        target.phase = 'built';
        target.layer = host.querySelector(':scope > .tm-unblur-media-layer');
        installedHosts.add(host);
        recordDebug('fallback-build-success', {
            normalizedPostUrl, mediaType: media.type, attempt: target.attempt,
            elapsedMs: Math.round(nowMs() - attemptStartedAt)
        });
    } catch (err) {
        recordDebug('fallback-build-error', { normalizedPostUrl, error: err?.message || String(err) });
        if (customTargets.get(host) === target) {
            removeCustomLayer(host);
            customTargets.set(host, target);
            target.layer = null;
            failFallback(host, target, 'build-error');
        }
    }
}
