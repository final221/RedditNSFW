import { recordDebug } from './diagnostics/reporter.mjs';
import { collectPostIdToken, extractPostIdToken } from './card.mjs';

export function normalizePostHref(postHref) {
    if (!postHref || typeof postHref !== 'string') return null;

    try {
        const postUrl = new URL(postHref, location.origin);
        const parts = postUrl.pathname.split('/').filter(Boolean);
        const commentsIndex = parts.indexOf('comments');
        if (commentsIndex >= 0 && parts.length >= commentsIndex + 2) {
            postUrl.pathname = `/${parts.slice(0, commentsIndex + 2).join('/')}/`;
        }
        postUrl.search = '';
        postUrl.hash = '';
        return postUrl.toString();
    } catch (err) {
        recordDebug('normalize-post-href-failed', { postHref, error: err?.message || String(err) });
        return null;
    }
}

export function resolvePostHref(blurContainer, host) {
    const postIdToken = collectPostIdToken(blurContainer, host);
    const scopeCandidates = [
        blurContainer,
        host,
        host?.parentElement,
        host?.closest('article'),
        host?.closest('shreddit-post'),
        host?.closest('faceplate-tracker'),
        host?.closest('[id^="t3_"]'),
        document
    ].filter(Boolean);

    for (const scope of scopeCandidates) {
        const found = scope.querySelectorAll?.('a[href*="/comments/"]');
        if (!found?.length) continue;
        // A reconstructed image links back to the old post even after Reddit reuses the card.
        const anchors = [...found].filter(anchor => !anchor.closest('.tm-unblur-media-layer'));

        if (postIdToken) {
            for (const anchor of anchors) {
                const href = anchor.getAttribute('href');
                if (extractPostIdToken(href) === postIdToken) {
                    return normalizePostHref(href) || href;
                }
            }
        }

        if (!postIdToken && anchors.length === 1) {
            const href = anchors[0].getAttribute('href');
            return normalizePostHref(href) || href;
        }
    }

    if (location.pathname.includes('/comments/')) {
        if (!postIdToken || extractPostIdToken(location.pathname) === postIdToken) {
            return normalizePostHref(location.href) || location.href;
        }
    }

    return null;
}
