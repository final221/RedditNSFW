import { resolvePostHref } from '../post.mjs';
import { nowMs, recordDebug } from '../diagnostics/reporter.mjs';
import { measureScan } from '../diagnostics/performance.mjs';
import { observeNativeImageSource, resourceTimingDiagnostics } from '../diagnostics/resources.mjs';
import { recordNativeImageState } from '../diagnostics/pictures.mjs';
import { describeNativeImageRenderState, getNativeMediaHost, snapshotHostViewport } from './visibility.mjs';
import { hasNativeResolvedMedia, invalidateNativeImageResolution, rememberNativeImageResolution } from './owner.mjs';
import { customTargets } from '../recovery/layers.mjs';
import { recordRecoveryState, yieldToNativeMedia } from '../recovery/handoff.mjs';
import { clearPendingFallback, fallbackTimers, viewportFallback } from '../recovery/viewport.mjs';
import { getOverlayHost } from '../card.mjs';

const nativeImageFollowups = new WeakMap();

export function handleNativeImageEvent(event) {
    return measureScan('native-image-event', () => processNativeImageEvent(event));
}

function processNativeImageEvent(event) {
    const image = event.target;
    if (!(image instanceof Element) || !image.matches('img') || image.closest('.tm-unblur-media-layer')) return;
    const host = getNativeMediaHost(image);
    const blur = host?.querySelector('shreddit-blurred-container[reason="nsfw"]');
    if (!host?.isConnected || !image.isConnected || !blur?.isConnected || getOverlayHost(blur) !== host) return;
    const normalizedPostUrl = resolvePostHref(blur, host);
    const imageBox = image.getBoundingClientRect();
    const src = image.currentSrc || image.getAttribute('src') || null;
    const observation = observeNativeImageSource(image, src);
    const renderState = describeNativeImageRenderState(image, host, blur);
    if (src) resourceTimingDiagnostics.flush();
    recordDebug(`native-image-${event.type}`, {
        normalizedPostUrl, src,
        imageState: {
            imageId: observation.imageId, firstSeenMs: observation.firstSeenMs,
            sourceObservedWaitMs: Math.max(0, Math.round(nowMs() - observation.firstSeenMs)),
            decorativeBackground: observation.backdrop, loading: image.getAttribute('loading'),
            complete: image.complete ?? null, naturalWidth: image.naturalWidth ?? null, naturalHeight: image.naturalHeight ?? null,
            renderedBox: { width: Math.round(imageBox.width), height: Math.round(imageBox.height) },
            candidate: renderState.candidate, candidateReason: renderState.candidateReason,
            rejection: renderState.rejection, clipped: renderState.clipped,
            sourceBlurred: renderState.sourceBlurred, visible: renderState.visible,
            intersectsViewport: renderState.intersectsViewport, usable: renderState.usable,
            blurFilters: renderState.blurFilters
        },
        imageViewport: renderState.imageViewport,
        viewport: snapshotHostViewport(host),
        resourceTimings: src ? resourceTimingDiagnostics.read(src) : null
    });
    if (event.type === 'load' && renderState.usable) {
        rememberNativeImageResolution(host, blur, image);
    } else if (event.type === 'error') {
        invalidateNativeImageResolution(host, normalizedPostUrl, image);
    }
    const hasFallbackWork = fallbackTimers.has(host) || viewportFallback.has(host) ||
        customTargets.has(host) || host.dataset.tmMediaBuilt === '1';
    if (event.type === 'load' && hasFallbackWork && hasNativeResolvedMedia(host, blur)) {
        clearPendingFallback(host);
        viewportFallback.forget(host);
        yieldToNativeMedia(host, blur);
    }
    if (event.type !== 'load') {
        recordNativeImageState(host, normalizedPostUrl);
        const target = customTargets.get(host);
        if (target?.failure) recordRecoveryState(host, target);
    }
    if (event.type === 'load') {
        const pending = nativeImageFollowups.get(host);
        if (pending) clearTimeout(pending);
        nativeImageFollowups.delete(host);
        if (!viewportFallback.near(host)) return;
        const expectedSrc = image.currentSrc || image.getAttribute('src');
        const timer = setTimeout(() => measureScan('native-image-followup', () => {
            if (nativeImageFollowups.get(host) !== timer) return;
            nativeImageFollowups.delete(host);
            if (host.isConnected && image.isConnected && blur.isConnected && getOverlayHost(blur) === host &&
                resolvePostHref(blur, host) === normalizedPostUrl &&
                (image.currentSrc || image.getAttribute('src')) === expectedSrc) {
                recordNativeImageState(host, normalizedPostUrl);
            }
        }), 250);
        nativeImageFollowups.set(host, timer);
    }
}
