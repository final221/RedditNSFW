import { isDirectImageUrl, isPreviewImageUrl } from '../media/sources.mjs';

export function snapshotHostViewport(host) {
    if (!host) return null;
    const box = host.getBoundingClientRect();
    return {
        connected: host.isConnected,
        intersectsViewport: host.isConnected && box.width > 0 && box.height > 0 &&
            box.bottom > 0 && box.top < window.innerHeight &&
            box.right > 0 && box.left < window.innerWidth,
        top: Math.round(box.top), bottom: Math.round(box.bottom),
        scrollY: Math.round(window.scrollY), visibility: document.visibilityState
    };
}

export function snapshotElementVisualState(node) {
    if (!(node instanceof Element)) return null;
    const style = getComputedStyle(node);
    const box = node.getBoundingClientRect();
    return {
        tag: String(node.tagName || node.tag || '').toLowerCase(),
        backgroundImage: style.backgroundImage || 'none',
        filter: style.filter || 'none',
        backdropFilter: style.backdropFilter || style.webkitBackdropFilter || 'none',
        display: style.display || null,
        visibility: style.visibility || null,
        opacity: style.opacity || null,
        renderedBox: { width: Math.round(box.width), height: Math.round(box.height) },
        viewport: snapshotHostViewport(node)
    };
}

function hiddenStyle(style) {
    return style.display === 'none' || style.visibility === 'hidden' ||
        style.visibility === 'collapse' || Number(style.opacity) === 0 || style.contentVisibility === 'hidden';
}

export function isVisibleNativeMedia(node) {
    if (!node.isConnected) return false;
    const rect = node.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return false;
    // Follow slots and shadow hosts as well as ordinary parents.
    let current = node;
    while (current instanceof Element) {
        if (hiddenStyle(getComputedStyle(current))) return false;
        current = current.assignedSlot || current.parentElement || current.getRootNode()?.host;
    }
    return true;
}

export function isBackdrop(node) {
    return String(node.className || '').split(/\s+/).includes('post-background-image-filter');
}

function nativeImageCandidateState(node, blurContainer) {
    if (!(node instanceof Element)) return { candidate: false, reason: 'not-image-element' };
    if (node.closest('.tm-unblur-media-layer')) return { candidate: false, reason: 'fallback-layer' };
    const src = node.currentSrc || node.getAttribute('src') || '';
    const loweredSrc = src.toLowerCase();
    const sourceBlurred = loweredSrc.includes('blur=');
    const className = node.className || '';
    const alt = (node.getAttribute('alt') || '').trim();
    const role = (node.getAttribute('role') || '').toLowerCase();

    if (isBackdrop(node) || role === 'presentation') {
        return { candidate: false, reason: 'decorative-or-background-image' };
    }

    if (sourceBlurred) return { candidate: false, reason: 'blurred-source' };
    if (!src) return { candidate: false, reason: 'missing-source' };
    if (className.includes('media-lightbox-img')) return { candidate: true, reason: 'media-lightbox-image' };

    if (node.closest('gallery-carousel, shreddit-gallery-carousel, faceplate-carousel, figure')) {
        return { candidate: true, reason: 'gallery-or-figure-image' };
    }

    if (alt) return { candidate: true, reason: 'described-image' };

    if (!(blurContainer instanceof Element) || !blurContainer.contains(node)) {
        return { candidate: true, reason: 'outside-blur-container' };
    }

    if (isDirectImageUrl(src) || isPreviewImageUrl(src)) {
        return { candidate: true, reason: 'reddit-media-source' };
    }

    return { candidate: false, reason: 'unidentified-image-inside-blur-container' };
}

// Clip to the media box and nested scrollports, never to the page viewport.
// Nearby offscreen cards must retain ownership and remain eligible for preloading.
export function inspectPicture(node, host, blurContainer, { detailed = false, renderPath } = {}) {
    const candidate = nativeImageCandidateState(node, blurContainer);
    if (!candidate.candidate && !detailed) {
        return { candidate, usable: false, rejection: candidate.reason };
    }
    const box = node.getBoundingClientRect();
    let { left, right, top, bottom } = box;
    let clipped = false;
    const clips = value => /^(hidden|clip|scroll|auto)$/.test(value);
    const intersect = (bounds, x, y) => {
        if (x && Number.isFinite(bounds.left) && Number.isFinite(bounds.right)) {
            left = Math.max(left, bounds.left);
            right = Math.min(right, bounds.right);
        }
        if (y && Number.isFinite(bounds.top) && Number.isFinite(bounds.bottom)) {
            top = Math.max(top, bounds.top);
            bottom = Math.min(bottom, bounds.bottom);
        }
        clipped = right <= left || bottom <= top;
    };
    if (host) intersect(host.getBoundingClientRect(), true, true);
    const blurFilters = [];
    let inCard = Boolean(host);
    let visible = node.isConnected && box.width > 0 && box.height > 0;
    for (let current = node; current instanceof Element;
        current = current.assignedSlot || current.parentElement || current.getRootNode()?.host) {
        const style = getComputedStyle(current);
        if (hiddenStyle(style)) visible = false;
        if (inCard && renderPath) renderPath.push({
            tag: String(current.tagName || current.tag || '').toLowerCase(),
            className: typeof current.className === 'string' ? current.className : '',
            display: style.display || null,
            visibility: style.visibility || null,
            opacity: style.opacity || null,
            filter: style.filter || null,
            backdropFilter: style.backdropFilter || style.webkitBackdropFilter || null,
            clipPath: style.clipPath || null,
            overflow: style.overflow || null
        });
        if (current === host) inCard = false;
        if (current !== node && inCard) {
            const x = clips(style.overflowX || style.overflow);
            const y = clips(style.overflowY || style.overflow);
            if (x || y) intersect(current.getBoundingClientRect(), x, y);
        }
        const filter = style.filter || 'none';
        const backdropFilter = style.backdropFilter || style.webkitBackdropFilter || 'none';
        if (/\bblur\s*\(/i.test(filter) || /\bblur\s*\(/i.test(backdropFilter)) {
            blurFilters.push({ tag: String(current.tagName || current.tag || '').toLowerCase(), filter, backdropFilter });
        }
    }
    const complete = node.complete === true && node.naturalWidth > 0 && node.naturalHeight > 0;
    const rejection = !candidate.candidate ? candidate.reason : !visible ? 'hidden' :
        clipped ? 'clipped' : blurFilters.length ? 'blur-filter' : !complete ? 'unfinished' : null;
    return { candidate, blurFilters, clipped, visible: visible && !clipped, rejection, usable: !rejection };
}

export function describeNativeImageRenderState(node, host, blurContainer) {
    const source = node.currentSrc || node.getAttribute('src') || null;
    const renderPath = [];
    const { candidate, blurFilters, visible, clipped, rejection, usable } =
        inspectPicture(node, host, blurContainer, { detailed: true, renderPath });
    const box = node.getBoundingClientRect();
    const imageViewport = snapshotHostViewport(node);
    return {
        candidate: candidate.candidate,
        candidateReason: candidate.reason,
        sourceBlurred: String(source || '').toLowerCase().includes('blur='),
        alt: (node.getAttribute('alt') || '').trim() || null,
        role: node.getAttribute('role') || null,
        objectFit: getComputedStyle(node).objectFit || null,
        complete: node.complete ?? null,
        naturalWidth: node.naturalWidth ?? null,
        naturalHeight: node.naturalHeight ?? null,
        visible,
        intersectsViewport: imageViewport?.intersectsViewport ?? null,
        usable, clipped, rejection,
        renderedBox: { width: Math.round(box.width), height: Math.round(box.height) },
        imageViewport,
        blurFilters,
        renderPath
    };
}

export function findPendingNativeImage(host, blurContainer) {
    if (!(host instanceof Element)) return null;
    for (const node of host.querySelectorAll('img')) {
        const src = node.currentSrc || node.getAttribute('src') || '';
        if (node.complete !== false || !src || src.toLowerCase().includes('blur=') ||
            node.closest('.tm-unblur-media-layer')) continue;
        if (inspectPicture(node, host, blurContainer).rejection === 'unfinished') return node;
    }
    return null;
}

export function getNativeMediaHost(node) {
    return node.closest('[slot="post-media-container"]') || node.closest('shreddit-blurred-container')?.parentElement;
}
