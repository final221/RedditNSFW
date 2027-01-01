import { normalizePostHref, resolvePostHref } from '../post.mjs';
import { nowMs, recordDebug } from '../diagnostics/reporter.mjs';
import { observeNativeImageSource } from '../diagnostics/resources.mjs';
import { getNativeMediaHost, inspectPicture, isVisibleNativeMedia, snapshotHostViewport } from './visibility.mjs';
import { collectPostIdToken, extractPostIdToken, samePostLightbox } from '../card.mjs';

const lastNativeImageResolutions = new WeakMap();

// Only a currently visible foreground image can take ownership outside the feed card.
// The URL and previous image identify where to look, never a reason to wait on their own.
function findExternalImageOwner(host, blur) {
    const previous = lastNativeImageResolutions.get(host);
    if (!previous && !location.href.endsWith('#lightbox')) return null;
    const postUrl = resolvePostHref(blur, host);
    if (!postUrl) return null;
    const lightbox = samePostLightbox(postUrl);
    const known = previous?.normalizedPostUrl === normalizePostHref(postUrl) ? previous : null;
    if (!lightbox && !known) return null;
    const rect = host.getBoundingClientRect();
    const matches = (image, viewer) => {
        if (host.contains(image) || !image.isConnected) return false;
        const src = image.currentSrc || image.getAttribute('src');
        if (!src || /blur=/i.test(src) || (!viewer && src !== known?.src)) return false;
        const otherHost = getNativeMediaHost(image);
        if (otherHost && otherHost !== host) return false;
        const post = image.closest('shreddit-post, article');
        const id = post && collectPostIdToken(null, post);
        if (id && id !== extractPostIdToken(postUrl)) return false;
        if (!snapshotHostViewport(image).intersectsViewport || !inspectPicture(image, null, blur).usable) return false;
        const box = image.getBoundingClientRect();
        return viewer || (box.right > rect.left && box.left < rect.right && box.bottom > rect.top && box.top < rect.bottom);
    };
    if (lightbox) {
        for (const image of document.querySelectorAll('zoomable-img img, .lightboxed-content img, dialog[open] img.media-lightbox-img')) {
            if (matches(image, true)) return { node: image, reason: 'same-post-lightbox' };
        }
    }
    if (known && !known.invalidationReason) {
        if (matches(known.image, false)) return { node: known.image, reason: 'moved-native-image' };
        const post = host.closest('shreddit-post, article');
        for (const image of post?.querySelectorAll('img') || []) {
            if (matches(image, false)) return { node: image, reason: 'visible-post-image-copy' };
        }
    }
    return null;
}

export function findNativeMediaOwner(host, blurContainer, remember = true) {
    if (!(host instanceof Element)) return null;

    // Reserve native playback before it has loaded. Replacing a loading player
    // with its JSON preview can cover the actual stream and prevent playback.
    const players = host.querySelectorAll('video, iframe, embed, object, shreddit-embed, shreddit-async-loader');
    for (const player of players) {
        if (player.closest('.tm-unblur-media-layer')) continue;
        if (player.matches('video, iframe')) {
            return { node: player, reason: player.matches('video') ? 'native-video-present' : 'native-iframe-present' };
        }
        if (player.closest('[slot="revealed"]')) return { node: player, reason: 'revealed-embed-present' };
    }

    // All players were considered above. Picture eligibility also drives diagnostics.
    for (const node of host.querySelectorAll('img')) {
        if (!node.complete || !inspectPicture(node, host, blurContainer).usable) continue;
        if (remember) rememberNativeImageResolution(host, blurContainer, node);
        return { node, reason: 'visible-loaded-image' };
    }

    return findExternalImageOwner(host, blurContainer);
}

export function rememberNativeImageResolution(host, blurContainer, image) {
    if (!(host instanceof Element) || !(blurContainer instanceof Element) || !(image instanceof Element)) return null;
    const normalizedPostUrl = normalizePostHref(resolvePostHref(blurContainer, host));
    const src = image.currentSrc || image.getAttribute('src') || null;
    if (!normalizedPostUrl || !src) return null;
    const observation = observeNativeImageSource(image, src);
    const resolution = {
        normalizedPostUrl, src, imageId: observation.imageId, image,
        seenAtMs: nowMs()
    };
    lastNativeImageResolutions.set(host, resolution);
    return resolution;
}

export function describeLastNativeImageResolution(host, postHref) {
    if (!(host instanceof Element)) return null;
    const resolution = lastNativeImageResolutions.get(host);
    if (!resolution) return null;
    const normalizedPostUrl = normalizePostHref(postHref) || postHref;
    if (!normalizedPostUrl || normalizedPostUrl !== resolution.normalizedPostUrl) return null;
    const image = resolution.image;
    const imageConnected = Boolean(image?.isConnected);
    const imageBox = imageConnected ? image.getBoundingClientRect() : null;
    const currentSrc = image ? image.currentSrc || image.getAttribute('src') || null : null;
    const now = nowMs();
    return {
        imageId: resolution.imageId,
        src: resolution.src,
        lastUsableAtMs: Math.round(resolution.seenAtMs),
        ageSinceLastUsableMs: Math.max(0, Math.round(now - resolution.seenAtMs)),
        imageConnected,
        imageInHost: imageConnected && (image === host || host.contains(image)),
        samePostLightbox: samePostLightbox(normalizedPostUrl),
        viewport: imageConnected ? snapshotHostViewport(image) : null,
        sourceMatches: currentSrc === resolution.src,
        currentSrc,
        complete: image?.complete ?? null,
        naturalWidth: image?.naturalWidth ?? null,
        naturalHeight: image?.naturalHeight ?? null,
        visibleNow: imageConnected ? isVisibleNativeMedia(image) : false,
        renderedBox: imageBox
            ? { width: Math.round(imageBox.width), height: Math.round(imageBox.height) }
            : null,
        invalidationReason: resolution.invalidationReason || null,
        invalidatedAtMs: Number.isFinite(resolution.invalidatedAtMs)
            ? Math.round(resolution.invalidatedAtMs)
            : null,
        invalidationSource: resolution.invalidationSource || null
    };
}

export function invalidateNativeImageResolution(host, postHref, image) {
    if (!(host instanceof Element)) return false;
    const resolution = lastNativeImageResolutions.get(host);
    const normalizedPostUrl = normalizePostHref(postHref) || postHref;
    if (!resolution || resolution.image !== image ||
        (normalizedPostUrl && resolution.normalizedPostUrl !== normalizedPostUrl)) return false;
    resolution.invalidationReason = 'native-image-error';
    resolution.invalidatedAtMs = nowMs();
    resolution.invalidationSource = image.currentSrc || image.getAttribute('src') || null;
    return true;
}

export function hasNativeResolvedMedia(host, blurContainer) {
    return Boolean(findNativeMediaOwner(host, blurContainer));
}

export function describeNativeOwner(owner, includeProgress = false) {
    const node = owner?.node;
    if (!(node instanceof Element)) return null;
    const state = {
        tag: String(node.tagName || node.tag || '').toLowerCase(),
        reason: owner.reason,
        src: node.currentSrc || node.getAttribute('src') || node.src || null
    };
    if (node.matches('video')) {
        Object.assign(state, {
            readyState: node.readyState ?? null,
            networkState: node.networkState ?? null,
            paused: node.paused ?? null,
            ended: node.ended ?? null,
            error: node.error ? { code: node.error.code, message: node.error.message || null } : null
        });
        // Playback progress changes constantly; sample it only when the user copies a log.
        if (includeProgress) state.currentTime = Math.round((node.currentTime || 0) * 100) / 100;
    } else if (node.matches('img')) {
        Object.assign(state, { complete: node.complete, naturalWidth: node.naturalWidth, naturalHeight: node.naturalHeight });
    } else {
        state.playbackState = 'not-inspected';
    }
    if (includeProgress) {
        state.visible = isVisibleNativeMedia(node);
        const rect = node.getBoundingClientRect();
        state.renderedBox = { width: Math.round(rect.width), height: Math.round(rect.height) };
    }
    return state;
}

export function recordNativeDecision(host, nativeOwner, normalizedPostUrl, initialBlockers, img) {
    const externalImage = nativeOwner?.node.matches('img') && !host.contains(nativeOwner.node);
    const nativeState = describeNativeOwner(nativeOwner, externalImage);
    if (externalImage) {
        nativeState.imageId = observeNativeImageSource(nativeOwner.node, nativeState.src).imageId;
        nativeState.viewport = snapshotHostViewport(nativeOwner.node);
    }
    const changed = recordDebug('schedule-fallback', {
        normalizedPostUrl,
        blockers: initialBlockers,
        samePostLightbox: samePostLightbox(normalizedPostUrl),
        nativeOwner: nativeState,
        imgFound: Boolean(img)
    }, host);
    if (changed && nativeState?.error) {
        recordDebug('native-media-error', { normalizedPostUrl, nativeOwner: nativeState });
    }
}
