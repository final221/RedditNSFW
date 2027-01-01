import { CONFIG } from '../config.mjs';
import { nowMs, recordDebug } from '../diagnostics/reporter.mjs';
import { selectDisplayImageSource } from './sources.mjs';
import { snapshotHostViewport } from '../native/visibility.mjs';

export async function preloadImage(url) {
    return await new Promise((resolve) => {
        const img = new Image();
        let settled = false;
        const finish = (value) => {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            img.removeEventListener('load', onLoad);
            img.removeEventListener('error', onError);
            if (!value) img.removeAttribute('src');
            resolve(value);
        };
        const onLoad = () => finish(img);
        const onError = () => finish(null);
        const timer = setTimeout(() => {
            recordDebug('image-preload-timeout', { url });
            finish(null);
        }, CONFIG.imagePreloadTimeoutMs);
        img.addEventListener('load', onLoad);
        img.addEventListener('error', onError);
        img.src = url;
    });
}

export async function preloadFallbackImage(media, layout, canContinue, normalizedPostUrl, host) {
    const selected = selectDisplayImageSource(media, layout);
    recordDebug('image-source-selected', {
        normalizedPostUrl, originalSrc: media.src, ...selected, viewport: snapshotHostViewport(host)
    });
    for (const src of new Set([selected.src, media.src])) {
        const startedAt = nowMs();
        const image = await preloadImage(src);
        if (!canContinue()) return null;
        // Some previews advertise full-frame dimensions but load cropped pixels.
        const matchesFrame = src === media.src || (image?.naturalWidth > 0 && image?.naturalHeight > 0 &&
            Math.abs((image.naturalWidth / image.naturalHeight) / (media.width / media.height) - 1) <= 0.02);
        recordDebug('image-preload', {
            normalizedPostUrl, src, ok: Boolean(image),
            usable: Boolean(image) && matchesFrame,
            elapsedMs: Math.round(nowMs() - startedAt),
            naturalWidth: image?.naturalWidth || 0, naturalHeight: image?.naturalHeight || 0,
            viewport: snapshotHostViewport(host)
        });
        if (image && matchesFrame) return { image, src };
        if (src !== media.src) recordDebug('image-preview-failed', {
            normalizedPostUrl, src, retrySrc: media.src,
            reason: image ? 'loaded-aspect-ratio' : 'load-failed'
        });
    }
    return null;
}

async function preloadVideo(url) {
    return await new Promise((resolve) => {
        const video = document.createElement('video');
        let settled = false;

        const finish = (value) => {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            resolve(value);
        };

        const timer = setTimeout(() => finish(null), 8000);

        video.preload = 'auto';
        video.muted = true;
        video.playsInline = true;
        video.addEventListener('loadeddata', () => finish(video), { once: true });
        video.addEventListener('canplay', () => finish(video), { once: true });
        video.addEventListener('error', () => finish(null), { once: true });
        video.src = url;
        video.load();
    });
}

export async function resolvePlayableVideoSource(media, canContinue) {
    const candidates = Array.isArray(media?.sources) && media.sources.length ? media.sources : [media?.src];
    recordDebug('video-candidates', {
        normalizedPostUrl: media?.debugPostUrl || null,
        candidates
    });

    for (const candidate of candidates) {
        if (!candidate) continue;
        const preloaded = await preloadVideo(candidate);
        if (!canContinue()) return null;
        if (preloaded) {
            recordDebug('video-candidate-selected', {
                normalizedPostUrl: media?.debugPostUrl || null,
                selected: candidate
            });
            return candidate;
        }

        recordDebug('video-candidate-failed', {
            normalizedPostUrl: media?.debugPostUrl || null,
            candidate
        });
    }

    recordDebug('video-candidate-none-playable', {
        normalizedPostUrl: media?.debugPostUrl || null,
        candidates
    });
    return null;
}
