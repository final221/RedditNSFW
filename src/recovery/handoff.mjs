import { normalizePostHref, resolvePostHref } from '../post.mjs';
import { nowMs, recordDebug } from '../diagnostics/reporter.mjs';
import { collectNativeImageDiagnostics } from '../diagnostics/pictures.mjs';
import { hasNativeRevealControl } from '../native/reveal.mjs';
import { findPendingNativeImage, snapshotElementVisualState, snapshotHostViewport } from '../native/visibility.mjs';
import { describeLastNativeImageResolution, describeNativeOwner, findNativeMediaOwner } from '../native/owner.mjs';
import { customTargets, reconcileCustomLayer, removeCustomLayer } from './layers.mjs';
import { getOverlayHost, getReason, samePostLightbox, shouldHandleReason } from '../card.mjs';

export function canContinueFallback(host, blurContainer, target) {
    if (!target || customTargets.get(host) !== target || target.phase !== 'loading') return false;
    if (!host.isConnected || !blurContainer.isConnected || getOverlayHost(blurContainer) !== host ||
        !shouldHandleReason(getReason(blurContainer))) {
        customTargets.delete(host);
        recordDebug('fallback-suppressed', { normalizedPostUrl: target.url, reason: 'host-detached-or-replaced' });
        return false;
    }
    const currentUrl = normalizePostHref(resolvePostHref(blurContainer, host));
    if (target.blur !== blurContainer || currentUrl !== target.url) {
        reconcileCustomLayer(host, blurContainer, currentUrl);
        return false;
    }
    const owner = findNativeMediaOwner(host, blurContainer);
    const nativeRevealControl = hasNativeRevealControl(host);
    if (owner || nativeRevealControl) {
        recordDebug('fallback-suppressed', {
            normalizedPostUrl: target?.url ?? null,
            nativeResolved: Boolean(owner), nativeOwner: describeNativeOwner(owner, true), nativeRevealControl
        });
        customTargets.delete(host);
        return false;
    }
    return true;
}

export function observeNativeImageHandoff(host, blurContainer, previousOwner, postUrl) {
    if (!previousOwner?.node.matches('img')) return;
    const startedAt = nowMs();
    const checks = [];
    const expectedPostUrl = normalizePostHref(postUrl) || postUrl;
    let finished = false;
    const sample = (phase) => {
        if (finished) return;
        const connected = host.isConnected && blurContainer.isConnected && getOverlayHost(blurContainer) === host;
        const currentPostUrl = connected ? resolvePostHref(blurContainer, host) : null;
        const sameTarget = connected && (normalizePostHref(currentPostUrl) || currentPostUrl) === expectedPostUrl;
        const owner = sameTarget ? findNativeMediaOwner(host, blurContainer) : null;
        const box = sameTarget ? host.getBoundingClientRect() : null;
        checks.push({
            phase, elapsedMs: Math.round(nowMs() - startedAt),
            sameTarget, previousImageConnected: previousOwner.node.isConnected,
            nativeStillResolved: Boolean(owner),
            hostWidth: box ? Math.round(box.width) : null,
            hostHeight: box ? Math.round(box.height) : null,
            nativeOwner: describeNativeOwner(owner, true)
        });
    };
    if (typeof requestAnimationFrame === 'function' && document.visibilityState !== 'hidden') {
        requestAnimationFrame(() => {
            if (finished) return;
            sample('frame-1');
            requestAnimationFrame(() => sample('frame-2'));
        });
    }
    setTimeout(() => {
        sample('after-250ms');
        finished = true;
        recordDebug('native-handoff-followup', {
            normalizedPostUrl: expectedPostUrl, visibility: document.visibilityState, checks
        });
    }, 250);
}

export function yieldToNativeMedia(host, blurContainer) {
    if (!(host instanceof Element) || !(blurContainer instanceof Element)) return false;

    const target = customTargets.get(host);
    const hasCustomLayer = target || host.dataset.tmMediaBuilt === '1' || host.querySelector(':scope > .tm-unblur-media-layer');
    if (!hasCustomLayer) return false;
    const nativeOwner = findNativeMediaOwner(host, blurContainer);
    if (!nativeOwner) return false;

    if (target?.failure) recordRecoveryState(host, target, nativeOwner);
    const handoff = {
        normalizedPostUrl: resolvePostHref(blurContainer, host),
        hadOverlay: false, recoveryPhase: target?.phase ?? null,
        hadMediaLayer: host.dataset.tmMediaBuilt === '1',
        nativeOwner: describeNativeOwner(nativeOwner),
        hostHeightBefore: Math.round(host.getBoundingClientRect().height)
    };

    removeCustomLayer(host);
    const nativeAfter = findNativeMediaOwner(host, blurContainer);
    recordDebug('fallback-yielded-to-native', {
        ...handoff,
        hostHeightAfter: Math.round(host.getBoundingClientRect().height),
        nativeStillResolved: Boolean(nativeAfter)
    });
    if (!nativeAfter) recordDebug('native-handoff-layout-lost', handoff);
    observeNativeImageHandoff(host, blurContainer, nativeOwner, handoff.normalizedPostUrl);
    return true;
}

export function collectFallbackBlockers(host, blurContainer, nativeOwner = findNativeMediaOwner(host, blurContainer)) {
    const blockers = [];
    if (!(host instanceof Element)) blockers.push('missing-host');
    if (!(blurContainer instanceof Element)) blockers.push('missing-blur-container');
    if (blockers.length) return blockers;
    if ((blurContainer.getAttribute('reason') || '').toLowerCase() !== 'nsfw') blockers.push('non-nsfw');
    const target = customTargets.get(host);
    if (target && !target.layer) blockers.push('fallback-' + target.phase);
    if (host.dataset.tmMediaBuilt === '1') blockers.push('media-built');
    if (nativeOwner) blockers.push('native-resolved');
    if (hasNativeRevealControl(host)) blockers.push('native-reveal-control');
    return blockers;
}

export function shouldBuildFallback(host, blurContainer) {
    return collectFallbackBlockers(host, blurContainer).length === 0;
}

export function recordRecoveryState(host, target, owner = findNativeMediaOwner(host, target.blur)) {
    const { blur, url, attempt, failure, phase, retryAt } = target;
    const pending = owner ? null : findPendingNativeImage(host, blur);
    const hostBox = host.getBoundingClientRect();
    recordDebug('fallback-recovery-state', {
        normalizedPostUrl: url, attempt, failure, phase, retryAt,
        samePostLightbox: samePostLightbox(url),
        nativeImagePending: Boolean(pending),
        pendingImageSrc: pending ? pending.currentSrc || pending.getAttribute('src') : null,
        nativeOwner: describeNativeOwner(owner, true),
        hostBox: { width: Math.round(hostBox.width), height: Math.round(hostBox.height) },
        hostViewport: snapshotHostViewport(host),
        hostVisualState: snapshotElementVisualState(host),
        blurVisualState: snapshotElementVisualState(blur),
        lastResolvedNativeImage: describeLastNativeImageResolution(host, url),
        nativeImages: collectNativeImageDiagnostics(host, false, new Map(), true, blur)
    }, target);
}
