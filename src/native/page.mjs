export const DIALOG_SELECTOR = 'dialog[open], [role="dialog"], [role="alertdialog"], [aria-modal="true"]';

export function hasBlur(value) {
    return /(?:^|\s)blur\((?!0(?:px)?\))/.test(value);
}

// Require the entire empty, disabled shell. An ordinary slow feed or a blurred
// card alone is never a page recovery target.
export function emptyFeedMain() {
    if (document.readyState !== 'complete' || !document.body || document.body.closest('[inert]')) return null;
    const main = document.querySelector('main, [role="main"]');
    if (!main?.closest('[inert]') || main.closest('[aria-busy="true"]')) return null;
    if (window.performance?.getEntriesByType?.('navigation')[0]?.responseStatus >= 400) return null;
    if (main.querySelector('a[href], img, video, iframe, canvas, object, embed, form, button') ||
        document.querySelector('shreddit-post, article, [slot="post-media-container"], shreddit-blurred-container, ' +
            DIALOG_SELECTOR + ', shreddit-content-gate, shreddit-async-loader[aria-busy="true"], iframe[src*="captcha" i]')) return null;
    const style = getComputedStyle(main);
    return style.pointerEvents === 'none' && hasBlur(style.filter) &&
        style.visibility === 'visible' && main.getClientRects().length ? main : null;
}
