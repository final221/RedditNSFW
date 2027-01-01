import { CONFIG } from '../config.mjs';
import { resolvePostHref } from '../post.mjs';
import { recordDebug } from '../diagnostics/reporter.mjs';
import { measureScan } from '../diagnostics/performance.mjs';
import { snapshotHostViewport } from '../native/visibility.mjs';
import { getOverlayHost } from '../card.mjs';

export const fallbackTimers = new WeakMap();

export function clearPendingFallback(host) {
    if (!(host instanceof Element)) return;
    const pending = fallbackTimers.get(host);
    if (pending) {
        clearTimeout(pending.timer);
        fallbackTimers.delete(host);
    }
}

function createViewportFallbackGate() {
    // Own deferred hosts and release observer references on entry or retirement.
    const deferred = new Map();
    let observer;
    const forget = (host) => {
        observer?.unobserve(host);
        deferred.delete(host);
    };
    const near = (host) => {
        const box = host.getBoundingClientRect();
        // Preserve collapsed-host recovery and environments without viewport geometry.
        if (!Number.isFinite(box.top) || !Number.isFinite(box.bottom) || !Number.isFinite(window.innerHeight)) return true;
        const margin = CONFIG.fallbackViewportMarginPx;
        return box.bottom >= -margin && box.top <= window.innerHeight + margin;
    };
    return {
        near,
        forget,
        size: () => deferred.size,
        has: host => deferred.has(host),
        defer(host, blurContainer, normalizedPostUrl, onEntry) {
            if (near(host)) { forget(host); return false; }
            recordDebug('fallback-deferred', { normalizedPostUrl, reason: 'outside-preload-range', marginPx: CONFIG.fallbackViewportMarginPx }, host);
            if (!observer && typeof IntersectionObserver === 'function') {
                observer = new IntersectionObserver((entries) => measureScan('viewport', () => {
                    for (const entry of entries) {
                        if (!entry.isIntersecting) continue;
                        const pending = deferred.get(entry.target);
                        if (!pending) continue;
                        const { blur, onEntry } = pending;
                        forget(entry.target);
                        if (entry.target.isConnected && blur.isConnected && getOverlayHost(blur) === entry.target) {
                            recordDebug('fallback-viewport-entered', {
                                normalizedPostUrl: resolvePostHref(blur, entry.target),
                                viewport: snapshotHostViewport(entry.target)
                            });
                            onEntry(blur);
                        }
                    }
                }), { rootMargin: `${CONFIG.fallbackViewportMarginPx}px 0px`, threshold: 0 });
            }
            deferred.set(host, { blur: blurContainer, onEntry });
            observer?.observe(host);
            return true;
        },
        prune() {
            for (const [host, { blur }] of deferred) {
                if (!host.isConnected || !blur.isConnected || getOverlayHost(blur) !== host) forget(host);
            }
        }
    };
}

export const viewportFallback = createViewportFallbackGate();
