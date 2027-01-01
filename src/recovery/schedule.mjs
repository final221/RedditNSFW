import { CONFIG } from '../config.mjs';
import { normalizePostHref, resolvePostHref } from '../post.mjs';
import { nowMs, recordDebug } from '../diagnostics/reporter.mjs';
import { isIntegrityPass, measureScan, noteIntegrity, scanMetrics } from '../diagnostics/performance.mjs';
import { recordNativeImageState } from '../diagnostics/pictures.mjs';
import { unblurElement } from '../native/reveal.mjs';
import { snapshotHostViewport } from '../native/visibility.mjs';
import { nativeImagePreloader } from '../native/preloader.mjs';
import { describeLastNativeImageResolution, describeNativeOwner, findNativeMediaOwner, recordNativeDecision } from '../native/owner.mjs';
import { refreshPlayback } from '../native/playback.mjs';
import { customTargets, reconcileCustomLayer } from './layers.mjs';
import { collectFallbackBlockers, recordRecoveryState, yieldToNativeMedia } from './handoff.mjs';
import { clearPendingFallback, fallbackTimers, viewportFallback } from './viewport.mjs';
import { attemptFallback, buildFallback } from './attempt.mjs';
import { getOverlayHost, getReason, samePostLightbox, shouldHandleReason } from '../card.mjs';

export function createScheduler(launch = buildFallback) {
    function scheduleFallbackBuild(el, img, postHref) {
        const host = getOverlayHost(el);
        if (!host) {
            recordDebug('missing-overlay-host', {
                currentUrl: location.href,
                reason: getReason(el)
            }, el);
            return;
        }

        const normalizedPostUrl = normalizePostHref(postHref) || postHref || null;
        reconcileCustomLayer(host, el, normalizedPostUrl);
        recordNativeImageState(host, normalizedPostUrl);
        const nativeOwner = findNativeMediaOwner(host, el);
        const initialBlockers = collectFallbackBlockers(host, el, nativeOwner);
        refreshPlayback(host, el, nativeOwner, normalizedPostUrl);
        recordNativeDecision(host, nativeOwner, normalizedPostUrl, initialBlockers, img);

        if (initialBlockers.length) {
            const target = customTargets.get(host);
            if (target?.failure && !nativeOwner) {
                recordRecoveryState(host, target);
                if (target.phase === 'retry-wait' && nowMs() >= target.retryAt &&
                    initialBlockers.length === 1 && document.visibilityState === 'visible' && viewportFallback.near(host)) {
                    noteIntegrity('retryCheck');
                    attemptFallback(host, target, el.querySelector('img') || img);
                }
            }
            clearPendingFallback(host);
            viewportFallback.forget(host);
            yieldToNativeMedia(host, el);
            return;
        }

        if (viewportFallback.defer(host, el, normalizedPostUrl, processBlurredContainer)) {
            clearPendingFallback(host);
            return;
        }

        const previous = fallbackTimers.get(host);
        // Rescans preserve the first eligible fallback deadline for this target.
        if (previous?.blurContainer === el && previous.normalizedPostUrl === normalizedPostUrl) return;
        clearPendingFallback(host);
        noteIntegrity('deadline');
        const pending = { blurContainer: el, normalizedPostUrl, startedAt: nowMs(), timer: null,
            scheduledByIntegrity: isIntegrityPass() };
        pending.timer = setTimeout(() => measureScan('fallback-timer', () => {
            onDeadline(host, pending, img, postHref);
        }), CONFIG.fallbackDelayMs);

        fallbackTimers.set(host, pending);
    }

    function onDeadline(host, pending, img, postHref) {
        const { blurContainer: el, normalizedPostUrl } = pending;
        if (fallbackTimers.get(host) !== pending) return;
        clearTimeout(pending.timer);
        const currentPostUrl = normalizePostHref(resolvePostHref(el, host));
        const postChanged = normalizedPostUrl && currentPostUrl && currentPostUrl !== normalizedPostUrl;
        if (!host.isConnected || !el.isConnected || getOverlayHost(el) !== host ||
            postChanged) {
            fallbackTimers.delete(host);
            recordDebug('fallback-timer-cancelled', {
                normalizedPostUrl, reason: postChanged ? 'post-changed' : 'host-detached-or-replaced'
            });
            return;
        }
        const timerNativeOwner = findNativeMediaOwner(host, el);
        const timerBlockers = collectFallbackBlockers(host, el, timerNativeOwner);
        const lastResolvedNativeImage = describeLastNativeImageResolution(host, normalizedPostUrl);
        recordDebug('fallback-timer-fired', {
            normalizedPostUrl,
            blockers: timerBlockers,
            samePostLightbox: samePostLightbox(normalizedPostUrl),
            nativeOwner: describeNativeOwner(timerNativeOwner, true),
            ...(lastResolvedNativeImage ? { lastResolvedNativeImage } : {}),
            imgFound: Boolean(img),
            waitMs: Math.round(nowMs() - pending.startedAt),
            intendedWaitMs: CONFIG.fallbackDelayMs,
            scheduledByIntegrity: pending.scheduledByIntegrity,
            viewport: snapshotHostViewport(host)
        });
        if (timerBlockers.length) {
            fallbackTimers.delete(host);
            yieldToNativeMedia(host, el);
            return;
        }
        if (viewportFallback.defer(host, el, normalizedPostUrl, processBlurredContainer)) {
            fallbackTimers.delete(host);
            return;
        }
        fallbackTimers.delete(host);
        launch(el, el.querySelector('img') || img, postHref);
    }

    function processBlurredContainer(el) {
        if (!(el instanceof Element)) return;
        const reason = getReason(el);
        if (!shouldHandleReason(reason)) return;
        scanMetrics.processedContainers += 1;

        const host = getOverlayHost(el);
        if (unblurElement(el, host)) noteIntegrity('reveal');
        nativeImagePreloader.visit(el, host);

        const img = el.querySelector('img');
        const postHref = resolvePostHref(el, host);

        recordDebug('process-blurred-container', {
            reason,
            hostFound: Boolean(host),
            imgFound: Boolean(img),
            hasBlurredAttribute: el.hasAttribute('blurred'),
            blurredProperty: typeof el.blurred === 'undefined' ? null : el.blurred,
            normalizedPostUrl: normalizePostHref(postHref) || postHref || null
        }, el);

        scheduleFallbackBuild(el, img, postHref);
    }

    return { scheduleFallbackBuild, processBlurredContainer };
}
