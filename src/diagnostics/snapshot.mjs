import { CONFIG, SCRIPT_VERSION } from '../config.mjs';
import { normalizePostHref, resolvePostHref } from '../post.mjs';
import { nowMs, sharedLog } from './reporter.mjs';
import { isChallengeParameter } from './format.mjs';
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
import { DIALOG_SELECTOR, hasBlur } from '../native/page.mjs';
import { inspectPrompts } from './prompts.mjs';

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

function describeBlurredMain(main, style) {
    const images = main.querySelectorAll('img');
    return {
        inert: !!main.closest('[inert]'),
        pointerEventsNone: style.pointerEvents === 'none',
        busy: main.getAttribute('aria-busy') === 'true',
        links: main.querySelectorAll('a[href]').length,
        commentLinks: main.querySelectorAll('a[href*="/comments/"]').length,
        images: images.length,
        loadedImages: [...images].filter(image => image.complete && image.naturalWidth > 0).length,
        videos: main.querySelectorAll('video').length
    };
}

// A page can look blurred before Reddit supplies any individual media wrappers.
// Sample both sides of a possible overlay without retaining text or CSS URLs.
function collectPageState() {
    try {
        const posts = document.querySelectorAll('shreddit-post');
        const main = document.querySelectorAll('main, [role="main"]')[0];
        const center = document.elementFromPoint?.(window.innerWidth / 2, window.innerHeight / 2);
        const dialogs = document.querySelectorAll(DIALOG_SELECTOR);
        const blur = [];
        let blurredMain = null;
        const seen = new Set();
        const blursBackdrop = style => hasBlur(style.backdropFilter || style.webkitBackdropFilter);
        for (const [sample, start] of [['main', main], ['post', posts[0]], ['center', center]]) {
            let node = start;
            while (node && !seen.has(node)) {
                seen.add(node);
                const style = getComputedStyle(node);
                const filter = hasBlur(style.filter);
                const backdrop = blursBackdrop(style);
                if (node === main && filter) blurredMain = describeBlurredMain(main, style);
                if (filter || backdrop) blur.push({ sample, tag: node.localName, filter, backdrop });
                node = node.assignedSlot || node.parentElement || node.getRootNode()?.host;
            }
        }
        for (const modal of document.querySelectorAll('dialog:modal')) {
            if (blursBackdrop(getComputedStyle(modal, '::backdrop'))) {
                blur.push({ sample: 'modal', tag: 'dialog::backdrop', filter: false, backdrop: true });
            }
        }
        return {
            challengeParams: [...new URL(location.href).searchParams.keys()].some(isChallengeParameter),
            documentStatus: window.performance?.getEntriesByType?.('navigation')[0]?.responseStatus || null,
            posts: posts.length,
            articles: document.querySelectorAll('article').length,
            mediaSlots: document.querySelectorAll('[slot="post-media-container"]').length,
            allBlurWrappers: document.querySelectorAll('shreddit-blurred-container').length,
            dialogs: dialogs.length,
            main: main?.localName || null,
            blurredMain,
            prompts: blurredMain?.inert && !posts.length ? inspectPrompts() : null,
            center: center?.localName || null,
            blur
        };
    } catch {
        // Never lose the media snapshot because a page probe failed.
        return null;
    }
}

export function collectPageSnapshot(lastUrl = location.href, feedRecovery = null) {
    resourceTimingDiagnostics.flush();
    const containers = document.querySelectorAll('shreddit-blurred-container[reason="nsfw"]');
    return {
        version: SCRIPT_VERSION,
        config: { ...CONFIG },
        page: location.href,
        lastUrl,
        readyState: document.readyState,
        pageState: collectPageState(),
        feedRecovery,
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

export function registerSnapshots(readUrl, readFeed) {
    sharedLog.registerSource('image-recreation', () => collectPageSnapshot(readUrl(), readFeed?.()));
    window.redditImageRecreationExportLog = exportCombinedLog;
}
