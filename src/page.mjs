import { INTEGRITY_INTERVAL_MS, SCRIPT_VERSION } from './config.mjs';
import { recordDebug } from './diagnostics/reporter.mjs';
import { ensureLogControl } from './diagnostics/control.mjs';
import { measureScan, performanceDiagnostics } from './diagnostics/performance.mjs';
import { registerSnapshots, sessionCounts } from './diagnostics/snapshot.mjs';
import { resourceTimingDiagnostics } from './diagnostics/resources.mjs';
import { ensureBackdropStyle } from './native/reveal.mjs';
import { pruneCooldowns } from './media/metadata.mjs';
import { nativeImagePreloader } from './native/preloader.mjs';
import { handleEmbedVisibility, pruneInlinePlayback } from './native/playback.mjs';
import { handleNativeImageEvent } from './native/events.mjs';
import { pruneInstalledLayers } from './recovery/layers.mjs';
import { viewportFallback } from './recovery/viewport.mjs';
import { createScheduler } from './recovery/schedule.mjs';
import { checkFeed, feedSnapshot } from './recovery/feed.mjs';

let lastUrl = location.href;
registerSnapshots(() => lastUrl, feedSnapshot);
const { processBlurredContainer } = createScheduler();

function pruneReplacements() {
    pruneInstalledLayers();
    pruneInlinePlayback();
}

function scan(root = document, reason = 'scan') {
    if (!(root instanceof Element || root instanceof Document)) return;
    return measureScan(reason, () => {
        const blurred = root.querySelectorAll('shreddit-blurred-container[reason="nsfw"]');
        if (blurred.length || root instanceof Document) {
            recordDebug('scan-found-blurs', {
                count: blurred.length,
                currentUrl: location.href
            }, root);
        }
        blurred.forEach(processBlurredContainer);
        if (root === document) checkFeed(blurred.length, reason);
    });
}

const mo = new MutationObserver(mutations => measureScan('mutation', () => {
    const pending = new Set();
    let mayHaveLostTarget = false;
    for (const mutation of mutations) {
        if (mutation.type === 'attributes') {
            if (mutation.attributeName === 'reason') mayHaveLostTarget = true;
            pending.add(mutation.target);
            continue;
        }
        if (mutation.removedNodes.length) mayHaveLostTarget = true;
        for (const node of mutation.addedNodes) {
            if (!(node instanceof Element)) continue;
            const containing = node.closest('shreddit-blurred-container[reason]');
            if (containing) pending.add(containing);
            else nativeImagePreloader.visitForNode(node);
            const nested = node.querySelectorAll('shreddit-blurred-container[reason="nsfw"]');
            if (nested.length) recordDebug('scan-found-blurs', { count: nested.length, currentUrl: location.href }, node);
            for (const blur of nested) pending.add(blur);
        }
    }
    if (mayHaveLostTarget) pruneReplacements();
    for (const blur of pending) {
        if (blur.isConnected && blur.matches('shreddit-blurred-container[reason]')) processBlurredContainer(blur);
    }
}));

function start() {
    recordDebug('script-start', {
        version: SCRIPT_VERSION,
        visibility: document.visibilityState,
        exportFunction: 'log()',
        copyControl: 'Copy log'
    });
    ensureLogControl();
    ensureBackdropStyle();
    resourceTimingDiagnostics.start();
    scan(document, 'startup');
    performanceDiagnostics.start();
    document.addEventListener('visibilitychange', handleEmbedVisibility);
    document.addEventListener('visibilitychange', () => checkFeed(0, 'visibility'));
    if (document.readyState !== 'complete') {
        window.addEventListener('load', () => measureScan('feed-load', () => checkFeed(0, 'load')), { once: true });
    }
    document.addEventListener('load', handleNativeImageEvent, true);
    document.addEventListener('error', handleNativeImageEvent, true);

    if (document.body) {
        mo.observe(document.body, {
            childList: true,
            subtree: true,
            attributes: true,
            attributeFilter: ['blurred', 'reason']
        });
    }

    setInterval(() => {
        if (location.href !== lastUrl) {
            lastUrl = location.href;
            recordDebug('url-changed', { page: lastUrl });
            scan(document, 'navigation');
        }
    }, 500);

    setInterval(() => measureScan('integrity', () => {
        performanceDiagnostics.sampleTimer();
        pruneCooldowns();
        viewportFallback.prune();
        nativeImagePreloader.prune();
        pruneReplacements();
        ensureLogControl();
        ensureBackdropStyle();
        scan(document, 'integrity');
    }, sessionCounts), INTEGRITY_INTERVAL_MS);
}

if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', start, { once: true });
} else {
    start();
}
