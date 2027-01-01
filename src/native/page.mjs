export const DIALOG_SELECTOR = 'dialog[open], [role="dialog"], [role="alertdialog"], [aria-modal="true"]';

export function hasBlur(value) {
    return /(?:^|\s)blur\((?!0(?:px)?\))/.test(value);
}

// Require the entire empty, disabled shell. An ordinary slow feed or a blurred
// card alone is never a page recovery target.
export function inspectFeedMain() {
    if (document.readyState !== 'complete' || !document.body) return { reason: 'loading' };
    if (document.body.closest('[inert]')) return { reason: 'inert-body' };
    const main = document.querySelector('main, [role="main"]');
    if (!main) return { reason: 'no-main' };
    if (!main.closest('[inert]')) return { reason: 'interactive-main' };
    if (main.closest('[aria-busy="true"]') || main.querySelector('shreddit-async-loader[aria-busy="true"]'))
        return { reason: 'busy-main' };
    if (window.performance?.getEntriesByType?.('navigation')[0]?.responseStatus >= 400)
        return { reason: 'document-error' };
    if (document.querySelector(DIALOG_SELECTOR)) return { reason: 'dialog' };
    if (document.querySelector('shreddit-content-gate, iframe[src*="captcha" i]')) return { reason: 'gate' };
    // Buttons inside an inert main cannot be used. Keep forms, actual media
    // and post links as blockers even if they are temporarily inert.
    const content = main.querySelector('a[href], img, video, iframe, canvas, object, embed, form');
    if (content) return { reason: 'main-' + content.localName };
    if (document.querySelector('shreddit-post, article, [slot="post-media-container"], shreddit-blurred-container'))
        return { reason: 'native-feed' };
    const style = getComputedStyle(main);
    if (style.pointerEvents !== 'none') return { reason: 'pointer-enabled' };
    if (!hasBlur(style.filter)) return { reason: 'no-blur' };
    if (style.visibility !== 'visible' || !main.getClientRects().length) return { reason: 'hidden-main' };
    return { reason: 'eligible', main };
}
