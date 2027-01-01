import { CONFIG } from '../config.mjs';
import { recordDebug, sharedLog } from '../diagnostics/reporter.mjs';
import { applyFallbackLayout, measureFallbackLayout } from './layout.mjs';
import { preloadFallbackImage, preloadImage, resolvePlayableVideoSource } from '../media/preload.mjs';

function snapshotImageState(img, extra = {}) {
    if (!(img instanceof HTMLImageElement)) {
        return extra;
    }

    const rect = typeof img.getBoundingClientRect === 'function' ? img.getBoundingClientRect() : null;
    const computed = typeof getComputedStyle === 'function' ? getComputedStyle(img) : null;

    return {
        ...extra,
        connected: img.isConnected,
        src: img.currentSrc || img.src || null,
        complete: img.complete,
        naturalWidth: img.naturalWidth || 0,
        naturalHeight: img.naturalHeight || 0,
        clientWidth: img.clientWidth || 0,
        clientHeight: img.clientHeight || 0,
        rectWidth: rect ? Math.round(rect.width) : 0,
        rectHeight: rect ? Math.round(rect.height) : 0,
        display: computed?.display || null,
        visibility: computed?.visibility || null,
        opacity: computed?.opacity || null
    };
}

export function attachImageRenderDebug(img, eventName, details = {}) {
    if (!(img instanceof HTMLImageElement)) return;

    let lastState = null;
    const record = (phase, extra = {}) => {
        const state = snapshotImageState(img, {
            ...details,
            ...extra
        });
        const fingerprint = JSON.stringify(state);
        if (phase !== 'error' && fingerprint === lastState) {
            sharedLog.repeatedEntries += 1;
        }
        lastState = fingerprint;
        recordDebug(eventName, { phase, ...state });
    };

    const load = () => record('load');
    const error = () => record('error');
    img.addEventListener('load', load);
    img.addEventListener('error', error);
    const samples = [0, 500, 1500].map(delay =>
        setTimeout(() => record(delay ? 'after-' + delay + 'ms' : 'after-insert'), delay));
    return () => {
        img.removeEventListener('load', load);
        img.removeEventListener('error', error);
        samples.forEach(clearTimeout);
    };
}

function createMediaLayer(host) {
    host.querySelectorAll(':scope > .tm-unblur-media-layer').forEach(el => el.remove());

    const layer = document.createElement('div');
    layer.className = 'tm-unblur-media-layer';
    layer.style.cssText = `
        position:absolute;
        inset:0;
        z-index:9998;
        display:flex;
        align-items:center;
        justify-content:center;
        pointer-events:auto;
        background:#000;
        overflow:hidden;
    `;
    return layer;
}

function createSharpLayer(host, imageUrl, clickHref, altText, layout = null) {
    if (!(host instanceof Element) || !imageUrl) return false;

    const layer = createMediaLayer(host);

    const anchor = document.createElement('a');
    anchor.href = clickHref || imageUrl;
    anchor.style.cssText = `
        display:flex;
        align-items:center;
        justify-content:center;
        width:100%;
        height:100%;
        text-decoration:none;
    `;

    const img = document.createElement('img');
    img.src = imageUrl;
    img.alt = altText || '';
    img.loading = 'eager';
    img.decoding = 'sync';
    img.style.cssText = `
        display:block;
        max-width:100%;
        max-height:100%;
        width:auto;
        height:auto;
        object-fit:contain;
        filter:none !important;
        -webkit-filter:none !important;
        opacity:1 !important;
        visibility:visible !important;
    `;

    attachImageRenderDebug(img, 'fallback-image-state', {
        mode: 'single',
        clickHref: clickHref || null
    });

    applyFallbackLayout(host, layer, anchor, layout, 'single');

    anchor.appendChild(img);
    layer.appendChild(anchor);
    host.appendChild(layer);

    host.dataset.tmMediaBuilt = '1';
    return true;
}

function createGalleryLayer(host, media, clickHref, altText, layout = null) {
    if (!(host instanceof Element) || !Array.isArray(media?.items) || media.items.length === 0) return false;

    const layer = createMediaLayer(host);

    const frame = document.createElement('div');
    frame.style.cssText = `
        position:relative;
        width:100%;
        height:100%;
        display:flex;
        align-items:center;
        justify-content:center;
        overflow:hidden;
    `;

    const image = document.createElement('img');
    image.loading = 'eager';
    image.decoding = 'sync';
    image.style.cssText = `
        display:block;
        max-width:100%;
        max-height:100%;
        width:auto;
        height:auto;
        object-fit:contain;
        filter:none !important;
        -webkit-filter:none !important;
        opacity:1 !important;
        visibility:visible !important;
        cursor:${clickHref ? 'pointer' : 'default'};
    `;

    const counter = document.createElement('div');
    counter.style.cssText = `
        position:absolute;
        left:50%;
        bottom:12px;
        transform:translateX(-50%);
        padding:6px 10px;
        border-radius:999px;
        background:rgba(0,0,0,0.72);
        color:#fff;
        font:600 12px/1 sans-serif;
        pointer-events:none;
    `;

    const makeNavButton = (label, direction) => {
        const button = document.createElement('button');
        button.type = 'button';
        button.textContent = label;
        button.style.cssText = `
            position:absolute;
            top:50%;
            ${direction}:12px;
            transform:translateY(-50%);
            appearance:none;
            border:none;
            border-radius:999px;
            width:40px;
            height:40px;
            background:rgba(0,0,0,0.72);
            color:#fff;
            font:700 18px/1 sans-serif;
            cursor:pointer;
            box-shadow:0 4px 14px rgba(0,0,0,0.35);
        `;
        return button;
    };

    const prevButton = makeNavButton('<', 'left');
    const nextButton = makeNavButton('>', 'right');
    let currentIndex = 0;
    let stopObserving;

    const renderIndex = (index) => {
        stopObserving?.();
        currentIndex = (index + media.items.length) % media.items.length;
        const item = media.items[currentIndex];
        image.alt = item.alt || altText || '';
        counter.textContent = `${currentIndex + 1} / ${media.items.length}`;
        recordDebug('gallery-render-index', {
            index: currentIndex,
            total: media.items.length,
            src: item.src
        });
        stopObserving = attachImageRenderDebug(image, 'fallback-image-state', {
            mode: 'gallery',
            index: currentIndex,
            total: media.items.length,
            requestedSrc: item.src,
            clickHref: clickHref || null
        });
        image.src = item.src;
    };

    prevButton.addEventListener('click', (event) => {
        event.preventDefault();
        event.stopPropagation();
        renderIndex(currentIndex - 1);
    });

    nextButton.addEventListener('click', (event) => {
        event.preventDefault();
        event.stopPropagation();
        renderIndex(currentIndex + 1);
    });

    if (clickHref) {
        image.addEventListener('dblclick', (event) => {
            event.preventDefault();
            window.open(clickHref, '_blank', 'noopener');
        });
    }

    renderIndex(0);
    applyFallbackLayout(host, layer, frame, layout, 'gallery');
    frame.appendChild(image);
    if (media.items.length > 1) {
        frame.appendChild(prevButton);
        frame.appendChild(nextButton);
        frame.appendChild(counter);
    }
    layer.appendChild(frame);
    host.appendChild(layer);

    host.dataset.tmMediaBuilt = '1';
    return true;
}

function createVideoLayer(host, media, clickHref, layout = null) {
    if (!(host instanceof Element) || !media?.src) return false;

    const layer = createMediaLayer(host);

    const video = document.createElement('video');
    video.src = media.src;
    video.poster = media.poster || '';
    video.preload = 'auto';
    video.autoplay = true;
    video.loop = Boolean(media.loop);
    video.muted = true;
    video.defaultMuted = true;
    video.playsInline = true;
    video.controls = Boolean(media.controls);
    video.setAttribute('playsinline', '');
    video.style.cssText = `
        display:block;
        max-width:100%;
        max-height:100%;
        width:auto;
        height:auto;
        object-fit:contain;
        background:#000;
        opacity:1 !important;
        visibility:visible !important;
    `;

    const promoteVideoRecovery = () => {
        video.controls = true;
        video.setAttribute('controls', '');
        video.dataset.tmVideoRecovery = '1';
    };

    if (clickHref) {
        video.dataset.tmClickHref = clickHref;
        video.addEventListener('dblclick', (event) => {
            event.preventDefault();
            window.open(clickHref, '_blank', 'noopener');
        });
    }

    video.addEventListener('click', () => {
        if (!video.paused) return;
        const clickPlayAttempt = video.play();
        if (clickPlayAttempt && typeof clickPlayAttempt.catch === 'function') {
            clickPlayAttempt.catch(() => promoteVideoRecovery());
        }
    });

    let playbackRecovered = false;
    let recoveryTimer = 0;
    const clearRecovery = () => {
        playbackRecovered = true;
        clearTimeout(recoveryTimer);
    };

    video.addEventListener('playing', clearRecovery, { once: true });
    video.addEventListener('error', promoteVideoRecovery, { once: true });

    applyFallbackLayout(host, layer, null, layout, 'video');

    layer.appendChild(video);
    host.appendChild(layer);

    recoveryTimer = setTimeout(() => {
        if (playbackRecovered) return;
        if (video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA || video.paused) {
            promoteVideoRecovery();
        }
    }, CONFIG.videoRecoveryTimeoutMs);

    const playAttempt = video.play();
    if (playAttempt && typeof playAttempt.catch === 'function') {
        playAttempt.catch(() => promoteVideoRecovery());
    }

    host.dataset.tmMediaBuilt = '1';
    return true;
}

export async function installFallbackMedia(host, blur, img, media, url, canContinue) {
    const alt = img?.alt || '';
    if (media.type === 'gallery') {
        const src = media.items?.[0]?.src;
        const preloaded = src ? await preloadImage(src) : null;
        if (!canContinue()) return false;
        recordDebug('gallery-preload', { normalizedPostUrl: url, firstItem: src || null, ok: Boolean(preloaded) });
        return preloaded && createGalleryLayer(host, media, url, alt, measureFallbackLayout(host, blur, img, preloaded));
    }
    if (media.type === 'image') {
        const size = measureFallbackLayout(host, blur, img, { naturalWidth: media.width, naturalHeight: media.height });
        const loaded = await preloadFallbackImage(media, size, canContinue, url, host);
        if (!loaded || !canContinue()) return false;
        return createSharpLayer(host, loaded.src, url, alt, measureFallbackLayout(host, blur, img, loaded.image));
    }
    if (media.type === 'video') {
        const src = await resolvePlayableVideoSource({ ...media, debugPostUrl: url }, canContinue);
        if (!src || !canContinue()) return false;
        return createVideoLayer(host, { ...media, src }, url, measureFallbackLayout(host, blur, img, null));
    }
    return false;
}
