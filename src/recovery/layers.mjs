import { recordDebug } from '../diagnostics/reporter.mjs';
import { noteIntegrity } from '../diagnostics/performance.mjs';
import { getOverlayHost, getReason, shouldHandleReason } from '../card.mjs';

export const customTargets = new WeakMap();
export const installedHosts = new Set();
const positionedHosts = new WeakMap();

// A separate shadow tree keeps the substitute out of native player and image queries.
// Only confirmed, visible failures enter the map. The integrity pass retires detached hosts.
export const inlinePlayback = new Map();

export function forceRelative(host) {
    if (getComputedStyle(host).position === 'static') {
        positionedHosts.set(host, host.style.position || '');
        host.style.position = 'relative';
    }
}

export function restorePosition(host) {
    if (!positionedHosts.has(host) || installedHosts.has(host) || inlinePlayback.get(host)?.layer) return;
    if (host.style.position === 'relative') host.style.position = positionedHosts.get(host);
    positionedHosts.delete(host);
}

export function removeCustomLayer(host) {
    if (!(host instanceof Element)) return;
    const target = customTargets.get(host);
    target?.layer?.remove();
    host.querySelectorAll(':scope > .tm-unblur-media-layer').forEach(el => el.remove());
    if (installedHosts.delete(host)) noteIntegrity('retireLayer');
    restorePosition(host);
    if (host.dataset.tmFallbackMinHeightApplied === '1') {
        if (!target?.appliedHeight || host.style.minHeight === target.appliedHeight) {
            host.style.minHeight = host.dataset.tmFallbackPrevMinHeight || '';
        }
        delete host.dataset.tmFallbackMinHeightApplied;
        delete host.dataset.tmFallbackPrevMinHeight;
    }
    delete host.dataset.tmMediaBuilt;
    customTargets.delete(host);
}

export function reconcileCustomLayer(host, blur, normalizedPostUrl) {
    const target = customTargets.get(host);
    if (!target && host.dataset.tmMediaBuilt !== '1') return;
    const changed = target && (target.blur !== blur || target.url !== normalizedPostUrl);
    if (!changed && target && !target.layer) return;
    const layer = host.querySelector(':scope > .tm-unblur-media-layer');
    if (!changed && layer && (!target || target.layer === layer)) return;
    recordDebug(changed ? 'fallback-target-changed' : 'fallback-layer-lost', {
        normalizedPostUrl, previousPostUrl: target?.url ?? null,
        layer: target?.phase || 'media', currentUrl: location.href
    });
    removeCustomLayer(host);
}

export function pruneInstalledLayers() {
    // The wrapper may have disappeared entirely, so discovery cannot own teardown.
    for (const host of installedHosts) {
        const target = customTargets.get(host);
        const blur = target?.blur;
        if (!host.isConnected || !blur?.isConnected || getOverlayHost(blur) !== host ||
            !shouldHandleReason(getReason(blur)) || target.layer?.parentElement !== host) {
            recordDebug('fallback-retired', { normalizedPostUrl: target?.url, reason: 'lost-target-or-layer' });
            removeCustomLayer(host);
        }
    }
}
