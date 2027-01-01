import { CONFIG, SCRIPT_VERSION } from '../config.mjs';
import { normalizePostHref, resolvePostHref } from '../post.mjs';
import { nowMs, sharedLog } from './reporter.mjs';
import { integrityWork, performanceDiagnostics, scanMetrics } from './performance.mjs';
import { collectBackgroundRequests, imageRolesBySource, resourceTimingDiagnostics } from './resources.mjs';
import { collectNativeImageDiagnostics } from './pictures.mjs';
import { mediaCache, metadataCooldowns } from '../media/metadata.mjs';
import { nativeImagePreloader } from '../native/preloader.mjs';
import { describeNativeOwner, findNativeMediaOwner } from '../native/owner.mjs';
import { describeInlinePlayback, inspectNativeEmbed } from '../native/playback.mjs';
import { inlinePlayback, installedHosts } from '../recovery/layers.mjs';
import { collectFallbackBlockers } from '../recovery/handoff.mjs';
import { viewportFallback } from '../recovery/viewport.mjs';
import { getOverlayHost } from '../card.mjs';

export function collectMediaDiagnostics(containers) {
    const resourceCache = new Map();
    // Read render boxes only on export, and prioritize the posts near the viewport.
    const posts = [...containers].map((blur) => {
        const host = getOverlayHost(blur);
        const rect = (host || blur).getBoundingClientRect();
        return { blur, host, inViewport: rect.width > 0 && rect.height > 0 && rect.bottom > 0 && rect.top < window.innerHeight };
    });
    posts.sort((a, b) => Number(b.inViewport) - Number(a.inViewport));
    return {
        totalContainers: posts.length,
        posts: posts.map(({ blur, host, inViewport }) => {
            const owner = findNativeMediaOwner(host, blur, false);
            return {
                normalizedPostUrl: normalizePostHref(resolvePostHref(blur, host)),
                inViewport,
                hasBlurredAttribute: blur.hasAttribute('blurred'),
                blurredProperty: typeof blur.blurred === 'undefined' ? null : blur.blurred,
                blockers: collectFallbackBlockers(host, blur, owner),
                nativeOwner: describeNativeOwner(owner, true),
                embed: inspectNativeEmbed(host, blur, owner),
                inlinePlayback: describeInlinePlayback(inlinePlayback.get(host)),
                nativeImages: collectNativeImageDiagnostics(host, true, resourceCache),
                fallbackVideo: describeNativeOwner({ node: host?.querySelector('.tm-unblur-media-layer video'), reason: 'fallback-video' }, true)
            };
        })
    };
}

export function sessionCounts() {
    return {
        events: sharedLog.entries.length, uniquePayloads: sharedLog.payloads.size,
        uniquePayloadChars: sharedLog.uniquePayloadChars, cachedPosts: mediaCache.size,
        metadataCooldowns: metadataCooldowns.size, tracedImageSources: imageRolesBySource.size,
        installedLayers: installedHosts.size, inlineTargets: inlinePlayback.size,
        ...resourceTimingDiagnostics.counts()
    };
}

export function collectPageSnapshot(lastUrl = location.href) {
    resourceTimingDiagnostics.flush();
    const containers = document.querySelectorAll('shreddit-blurred-container[reason="nsfw"]');
    return {
        version: SCRIPT_VERSION,
        config: { ...CONFIG },
        page: location.href,
        lastUrl,
        readyState: document.readyState,
        timingClock: { timeOriginMs: typeof performance === 'undefined' ? null : performance.timeOrigin ?? null, nowMs: Math.round(nowMs()) },
        viewport: { width: window.innerWidth, height: window.innerHeight, scrollY: window.scrollY },
        cachedPosts: mediaCache.size,
        deferredFallbacks: viewportFallback.size(),
        matchingContainers: containers.length,
        fallbackLayers: document.querySelectorAll('.tm-unblur-media-layer').length,
        overlays: document.querySelectorAll('.tm-nsfw-overlay').length,
        scanTiming: {
            ...scanMetrics,
            totalMs: Math.round(scanMetrics.totalMs * 100) / 100,
            averageMs: scanMetrics.batches ? Math.round(scanMetrics.totalMs / scanMetrics.batches * 100) / 100 : 0
        },
        pagePerformance: performanceDiagnostics.snapshot(),
        resourceTiming: resourceTimingDiagnostics.snapshot(),
        nativePreloading: nativeImagePreloader.snapshot(),
        integrityWork: { ...integrityWork, actions: { ...integrityWork.actions } },
        mediaDiagnostics: collectMediaDiagnostics(containers),
        ...collectBackgroundRequests(),
        sessionCounts: sessionCounts()
    };
}

function exportCombinedLog() {
    return sharedLog.export();
}

export function registerSnapshots(readUrl) {
    sharedLog.registerSource('image-recreation', () => collectPageSnapshot(readUrl()));
    window.redditImageRecreationExportLog = exportCombinedLog;
}
