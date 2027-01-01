import { CONFIG } from '../config.mjs';
import { resolvePostHref } from '../post.mjs';
import { recordDebug } from '../diagnostics/reporter.mjs';
import { measureScan, noteIntegrity } from '../diagnostics/performance.mjs';
import { getNativeMediaHost, inspectPicture, snapshotHostViewport } from './visibility.mjs';
import { getOverlayHost } from '../card.mjs';
import { observeNativeImageSource } from '../diagnostics/resources.mjs';

export function createNativeImagePreloader() {
    const targets = new Map();
    let observer = null;
    let promotions = 0;
    const promote = (blur, host) => {
        const box = host.getBoundingClientRect();
        const margin = CONFIG.nativeImagePreloadMarginPx;
        if (![box.top, box.bottom, box.left, box.right, window.innerHeight].every(Number.isFinite) ||
            box.width <= 0 || box.height <= 0 || box.bottom < -margin || box.top > window.innerHeight + margin ||
            host.querySelector('video, iframe, shreddit-player')) return;
        for (const image of host.querySelectorAll('img')) {
            const src = image.currentSrc || image.getAttribute('src') || '';
            if (image.complete !== false || image.getAttribute('loading') !== 'lazy' || !src ||
                inspectPicture(image, host, blur).rejection !== 'unfinished') continue;
            image.setAttribute('loading', 'eager');
            promotions += 1;
            noteIntegrity('promoteImage');
            recordDebug('native-image-preload', {
                normalizedPostUrl: resolvePostHref(blur, host), ...observeNativeImageSource(image, src),
                loadingBefore: 'lazy', loadingAfter: 'eager', viewport: snapshotHostViewport(host)
            });
        }
    };
    const visit = (blur, host) => {
        if (!CONFIG.preloadNativeImages || !(host instanceof Element) || !(blur instanceof Element) ||
            !host.isConnected || !blur.isConnected || getOverlayHost(blur) !== host) return;
        if (!targets.has(host) && typeof IntersectionObserver === 'function') {
            if (!observer) observer = new IntersectionObserver(entries => measureScan('native-image-preload', () => {
                for (const entry of entries) {
                    const current = targets.get(entry.target);
                    if (entry.isIntersecting && CONFIG.preloadNativeImages && current?.isConnected && entry.target.isConnected &&
                        getOverlayHost(current) === entry.target) promote(current, entry.target);
                }
            }), { rootMargin: `${CONFIG.nativeImagePreloadMarginPx}px 0px`, threshold: 0 });
            observer.observe(host);
        }
        targets.set(host, blur);
        promote(blur, host);
    };
    return {
        visit,
        visitForNode(node) {
            const host = getNativeMediaHost(node);
            const blur = host?.querySelector('shreddit-blurred-container[reason="nsfw"]');
            if (blur) visit(blur, host);
        },
        prune() {
            for (const [host, blur] of targets) {
                if (!host.isConnected || !blur.isConnected || getOverlayHost(blur) !== host) {
                    observer?.unobserve(host); targets.delete(host);
                }
            }
        },
        snapshot() { return { enabled: CONFIG.preloadNativeImages, observerSupported: typeof IntersectionObserver === 'function',
            trackedHosts: targets.size, promotions }; }
    };
}

export const nativeImagePreloader = createNativeImagePreloader();
