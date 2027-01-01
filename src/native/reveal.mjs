import { CONFIG } from '../config.mjs';
import { log, recordDebug } from '../diagnostics/reporter.mjs';
import { noteIntegrity } from '../diagnostics/performance.mjs';
import { getReason, shouldHandleReason } from '../card.mjs';

function tryClickReveal(...scopes) {
    if (!CONFIG.useClickFallback) return false;

    for (const scope of scopes) {
        if (!(scope instanceof Element || scope instanceof Document)) continue;

        const candidates = scope.querySelectorAll('button, [role="button"]');
        for (const node of candidates) {
            if (!(node instanceof Element)) continue;
            if (node.closest('.tm-nsfw-overlay') || node.closest('.tm-unblur-media-layer')) continue;

            const text = (node.textContent || '').trim().toLowerCase();
            if (
                text.includes('view') ||
                text.includes('reveal') ||
                text.includes('show') ||
                text.includes('continue') ||
                text.includes('yes') ||
                text.includes('nsfw')
            ) {
                log('Fallback click:', text || node);
                node.click();
                return true;
            }
        }
    }

    return false;
}

export function unblurElement(blurContainer, host) {
    if (!(blurContainer instanceof Element)) return false;

    const reason = getReason(blurContainer);
    if (!shouldHandleReason(reason)) {
        return false;
    }

    let changed = false;

    try {
        if (blurContainer.blurred !== false) {
            blurContainer.blurred = false;
            changed = true;
        }
    } catch (err) {
        recordDebug('unblur-property-failed', { error: err?.message || String(err) });
    }

    if (blurContainer.hasAttribute('blurred')) {
        blurContainer.removeAttribute('blurred');
        changed = true;
    }

    if (!changed) {
        changed = tryClickReveal(host, blurContainer, document) || changed;
    }

    log('Processed blurred container:', { reason, changed, blurContainer });
    return changed;
}

export function hasNativeRevealControl(host) {
    if (!(host instanceof Element) || !CONFIG.preferNativeReveal) return false;

    const candidates = host.querySelectorAll('button, [role="button"]');
    for (const node of candidates) {
        if (!(node instanceof Element)) continue;
        if (node.closest('.tm-nsfw-overlay') || node.closest('.tm-unblur-media-layer')) continue;

        const text = (node.textContent || '').trim().toLowerCase();
        if (
            text.includes('view') ||
            text.includes('reveal') ||
            text.includes('show') ||
            text.includes('continue') ||
            text.includes('yes') ||
            text.includes('nsfw')
        ) {
            return true;
        }
    }

    return false;
}

// Hide only Reddit's marked backdrop. Keep its box and the native image sources intact.
let backdropStyle;
export function ensureBackdropStyle() {
    if (!CONFIG.hideDecorativeBackgrounds || backdropStyle?.isConnected) return;
    backdropStyle = document.createElement('style');
    const scope = 'shreddit-blurred-container[reason="nsfw"]';
    const backdrop = 'img.post-background-image-filter';
    backdropStyle.textContent = [
        scope + ' ' + backdrop + ' { visibility: hidden !important; }',
        scope + ' :has(> ' + backdrop + ') { background-color: #000 !important; }'
    ].join('\n');
    (document.head || document.documentElement).appendChild(backdropStyle);
    noteIntegrity('backdropStyle');
}
