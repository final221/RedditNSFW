export function getReason(el) {
    return String(el?.getAttribute('reason') || '').trim().toLowerCase();
}

export function shouldHandleReason(reason) {
    return reason === 'nsfw';
}

export function getOverlayHost(blurContainer) {
    if (!(blurContainer instanceof Element)) return null;

    return (
        blurContainer.closest('[slot="post-media-container"]') ||
        blurContainer.parentElement
    );
}

export function extractPostIdToken(value) {
    if (!value) return null;

    const text = String(value);
    const fullnameMatch = text.match(/\bt3_([a-z0-9]+)\b/i);
    if (fullnameMatch) {
        return fullnameMatch[1].toLowerCase();
    }

    const commentsMatch = text.match(/\/comments\/([a-z0-9]+)(?:\/|$)/i);
    if (commentsMatch) {
        return commentsMatch[1].toLowerCase();
    }

    return null;
}

export function collectPostIdToken(blurContainer, host) {
    const candidates = [];

    if (blurContainer instanceof Element) {
        candidates.push(
            blurContainer.id,
            blurContainer.getAttribute('id'),
            blurContainer.getAttribute('for'),
            blurContainer.getAttribute('aria-controls')
        );
    }

    if (host instanceof Element) {
        candidates.push(
            host.id,
            host.getAttribute('id'),
            host.getAttribute('for'),
            host.getAttribute('aria-controls')
        );

        const scopedIdNode = host.querySelector('[id^="t3_"]');
        if (scopedIdNode instanceof Element) {
            candidates.push(scopedIdNode.id, scopedIdNode.getAttribute('id'));
        }
    }

    let cursor = host instanceof Element ? host : blurContainer;
    while (cursor instanceof Element) {
        candidates.push(
            cursor.id,
            cursor.getAttribute('id'),
            cursor.getAttribute('for'),
            cursor.getAttribute('aria-controls')
        );
        cursor = cursor.parentElement;
    }

    for (const value of candidates) {
        const token = extractPostIdToken(value);
        if (token) {
            return token;
        }
    }

    return null;
}

export function samePostLightbox(postUrl) {
    const postId = extractPostIdToken(postUrl);
    return Boolean(postId && location.href.endsWith('#lightbox') && extractPostIdToken(location.pathname) === postId);
}
