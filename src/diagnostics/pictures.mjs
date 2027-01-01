import { recordDebug } from './reporter.mjs';
import { observeNativeImageSource, resourceTimingDiagnostics } from './resources.mjs';
import { describeNativeImageRenderState } from '../native/visibility.mjs';
import { viewportFallback } from '../recovery/viewport.mjs';

export function collectNativeImageDiagnostics(host, includeResourceTiming = false, resourceCache = new Map(), includeRenderState = false, blurContainer = null) {
    const images = host instanceof Element ? [...host.querySelectorAll('img')]
        .filter(node => !node.closest('.tm-unblur-media-layer')) : [];
    const blur = blurContainer || (host instanceof Element
        ? host.querySelector('shreddit-blurred-container[reason="nsfw"]') || host.querySelector('shreddit-blurred-container')
        : null);
    return {
        total: images.length,
        images: images.map(node => {
            const box = node.getBoundingClientRect();
            const src = node.currentSrc || node.getAttribute('src') || null;
            const observation = observeNativeImageSource(node, src);
            const renderState = includeRenderState ? describeNativeImageRenderState(node, host, blur) : null;
            if (includeResourceTiming && !resourceCache.has(src)) {
                resourceCache.set(src, resourceTimingDiagnostics.read(src));
            }
            return {
                src, imageId: observation.imageId, firstSeenMs: observation.firstSeenMs,
                ...(observation.backdrop ? { decorativeBackground: true, visibility: getComputedStyle(node).visibility } : {}),
                complete: node.complete ?? null,
                naturalWidth: node.naturalWidth ?? null, naturalHeight: node.naturalHeight ?? null,
                loading: node.getAttribute('loading'), decoding: node.getAttribute('decoding'),
                renderedBox: { width: Math.round(box.width), height: Math.round(box.height) },
                ...(renderState ? { renderState } : {}),
                resourceTimings: includeResourceTiming ? resourceCache.get(src) : undefined
            };
        })
    };
}

export function recordNativeImageState(host, normalizedPostUrl) {
    if (!viewportFallback.near(host)) return;
    const box = host.getBoundingClientRect();
    recordDebug('native-image-state', {
        normalizedPostUrl,
        hostBox: { width: Math.round(box.width), height: Math.round(box.height) },
        fallbackSizingApplied: host.dataset.tmFallbackMinHeightApplied === '1',
        nativeImages: collectNativeImageDiagnostics(host)
    }, host);
}
