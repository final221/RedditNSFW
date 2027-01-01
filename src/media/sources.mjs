import { CONFIG } from '../config.mjs';

function decodeHtml(str) {
    if (!str) return str;
    const txt = document.createElement('textarea');
    txt.innerHTML = str;
    return txt.value;
}

function decodeUrl(raw) {
    if (!raw || typeof raw !== 'string') return null;
    return decodeHtml(raw);
}

export function isDirectImageUrl(url) {
    if (!url || typeof url !== 'string') return false;

    try {
        const u = new URL(decodeHtml(url), location.origin);
        const path = u.pathname.toLowerCase();

        return (
            u.hostname === 'i.redd.it' ||
            (
                u.hostname !== 'preview.redd.it' &&
                u.hostname !== 'external-preview.redd.it' &&
                (
                    path.endsWith('.jpg') ||
                    path.endsWith('.jpeg') ||
                    path.endsWith('.png') ||
                    path.endsWith('.webp') ||
                    path.endsWith('.gif')
                )
            )
        );
    } catch {
        return false;
    }
}

function previewToDirect(url) {
    if (!url || typeof url !== 'string') return null;

    try {
        const u = new URL(decodeHtml(url), location.origin);

        if (u.hostname !== 'preview.redd.it') {
            return null;
        }

        return `https://i.redd.it${u.pathname}`;
    } catch {
        return null;
    }
}

export function isPreviewImageUrl(url) {
    if (!url || typeof url !== 'string') return false;

    try {
        const u = new URL(decodeHtml(url), location.origin);
        return u.hostname === 'preview.redd.it' || u.hostname === 'cf.preview.redd.it' || u.hostname === 'external-preview.redd.it';
    } catch {
        return false;
    }
}

function getPosterUrl(post) {
    return decodeUrl(post?.preview?.images?.[0]?.source?.url) || null;
}

function collectImageCandidates(mediaMeta) {
    const candidates = [];

    if (mediaMeta?.s?.u) {
        candidates.push(mediaMeta.s.u);
    }

    if (mediaMeta?.s?.gif) {
        candidates.push(mediaMeta.s.gif);
    }

    if (Array.isArray(mediaMeta?.p)) {
        candidates.push(...mediaMeta.p.map((entry) => entry?.u).filter(Boolean));
    }

    return candidates;
}

function resolveImageSource(candidates, preview) {
    for (const raw of candidates) {
        const decoded = decodeUrl(raw);
        if (isDirectImageUrl(decoded)) {
            return decoded;
        }
    }

    for (const raw of candidates) {
        const decoded = decodeUrl(raw);
        if (isPreviewImageUrl(decoded)) {
            return decoded;
        }
    }

    if (preview) {
        const decodedPreview = decodeHtml(preview);
        if (isPreviewImageUrl(decodedPreview)) {
            return decodedPreview;
        }
    }

    for (const raw of candidates) {
        const direct = previewToDirect(raw);
        if (direct) {
            return direct;
        }
    }

    if (preview) {
        return decodeHtml(preview);
    }

    return null;
}

function extractGalleryMediaFromPost(post) {
    if (!post) return null;

    const galleryItems = Array.isArray(post?.gallery_data?.items) ? post.gallery_data.items : [];
    if (galleryItems.length < 2) {
        return null;
    }

    const items = [];
    for (const galleryItem of galleryItems) {
        const mediaId = galleryItem?.media_id;
        const mediaMeta = mediaId ? post?.media_metadata?.[mediaId] : null;
        const src = resolveImageSource(collectImageCandidates(mediaMeta), null);
        if (!src) continue;
        items.push({
            src,
            alt: post?.title || ''
        });
    }

    if (items.length < 2) {
        return null;
    }

    return {
        type: 'gallery',
        items
    };
}

export function extractImageMediaFromPost(post) {
    if (!post) return null;

    const candidates = [];

    if (typeof post.url_overridden_by_dest === 'string') {
        candidates.push(post.url_overridden_by_dest);
    }

    if (typeof post.url === 'string') {
        candidates.push(post.url);
    }

    const firstGalleryItem = post?.gallery_data?.items?.[0];
    const mediaId = firstGalleryItem?.media_id;
    const mediaMeta = mediaId ? post?.media_metadata?.[mediaId] : null;
    candidates.push(...collectImageCandidates(mediaMeta));

    const previewGif = post?.preview?.images?.[0]?.variants?.gif?.source?.url;
    if (previewGif) {
        candidates.push(previewGif);
    }

    const previewImage = post?.preview?.images?.[0];
    const preview = previewImage?.source?.url;
    if (preview) {
        candidates.push(preview);
    }

    const src = resolveImageSource(candidates, preview);
    if (!src) {
        return null;
    }

    return {
        type: 'image',
        src,
        width: previewImage?.source?.width || mediaMeta?.s?.x || 0,
        height: previewImage?.source?.height || mediaMeta?.s?.y || 0,
        animated: Boolean(previewGif || mediaMeta?.s?.gif || /\.gif(?:[?#]|$)/i.test(src)),
        resolutions: previewImage?.resolutions || mediaMeta?.p || []
    };
}

export function selectDisplayImageSource(media, layout) {
    const original = { src: media.src, reason: 'original', targetWidth: null, targetHeight: null };
    if (!CONFIG.useSizedImagePreviews) return { ...original, reason: 'original-sizing-disabled' };
    if (media.animated) return { ...original, reason: 'original-animation' };
    if (!(media.width > 0 && media.height > 0)) return { ...original, reason: 'original-missing-dimensions' };
    if (!(layout?.width > 0 && layout?.height > 0)) return { ...original, reason: 'original-missing-layout' };

    const ratio = media.width / media.height;
    const cssWidth = Math.min(layout.width, layout.height * ratio, media.width);
    const pixelRatio = Math.max(1, window.devicePixelRatio || 1);
    const targetWidth = Math.ceil(cssWidth * pixelRatio);
    const targetHeight = Math.ceil(cssWidth / ratio * pixelRatio);
    const resolutions = Array.isArray(media.resolutions) ? media.resolutions : [];
    const previewCandidates = { total: resolutions.length, eligible: 0, hosts: Object.create(null), rejected: Object.create(null) };
    const candidates = resolutions.map(entry => ({
        src: decodeUrl(entry?.url || entry?.u),
        width: Number(entry?.width || entry?.x),
        height: Number(entry?.height || entry?.y)
    })).filter(entry => {
        let url;
        try { url = new URL(entry.src); } catch {}
        const hostname = url?.hostname || 'invalid-url';
        previewCandidates.hosts[hostname] = (previewCandidates.hosts[hostname] || 0) + 1;
        let rejection = null;
        // Use advertised, signed full-frame previews; never fabricate or unblur their URLs.
        if (!isPreviewImageUrl(entry.src)) rejection = 'unsupported-host';
        else if (!Number.isFinite(entry.width) || !Number.isFinite(entry.height) || entry.width <= 0 || entry.height <= 0) rejection = 'invalid-dimensions';
        else if (url.searchParams.has('blur')) rejection = 'blurred';
        else if (url.searchParams.has('crop') && url.searchParams.get('crop') !== 'smart') rejection = 'cropped';
        else if (entry.width + 1 < targetWidth || entry.height + 1 < targetHeight) rejection = 'too-small';
        else if (entry.width * entry.height >= media.width * media.height) rejection = 'not-smaller-than-original';
        else if (Math.abs(entry.width / entry.height / ratio - 1) > 0.02) rejection = 'aspect-ratio';
        if (rejection) {
            previewCandidates.rejected[rejection] = (previewCandidates.rejected[rejection] || 0) + 1;
            return false;
        }
        previewCandidates.eligible += 1;
        return true;
    }).sort((a, b) => a.width * a.height - b.width * b.height);
    const selected = candidates[0];
    return {
        src: selected?.src || media.src,
        reason: selected ? 'display-sized-preview' : 'original-no-suitable-preview',
        targetWidth, targetHeight,
        sourceWidth: selected?.width || media.width,
        sourceHeight: selected?.height || media.height,
        previewCandidates
    };
}

export function buildRankedVideoSources(...rawSources) {
    const seen = new Set();
    const ranked = [];
    const add = (value) => {
        const decoded = decodeUrl(value);
        if (!decoded || seen.has(decoded)) return;
        seen.add(decoded);
        ranked.push(decoded);
    };

    for (const raw of rawSources) {
        const decoded = decodeUrl(raw);
        if (!decoded) continue;

        let addedStructuredOrder = false;

        try {
            const url = new URL(decoded, location.origin);
            const match = url.pathname.match(/\/(CMAF|DASH)_(\d+)\.mp4$/i);
            if (match) {
                const family = match[1].toUpperCase();
                const alternateFamily = family === 'CMAF' ? 'DASH' : 'CMAF';
                const current = Number(match[2]);
                const highProbeHeights = [1080, 720].filter((value) => value > current);
                const lowerHeights = [360, 240].filter((value) => value < current);
                const swapVariant = (nextFamily, nextHeight) => {
                    const variant = new URL(url.href);
                    variant.pathname = variant.pathname.replace(/\/(CMAF|DASH)_\d+\.mp4$/i, `/${nextFamily}_${nextHeight}.mp4`);
                    return variant.href;
                };

                for (const height of highProbeHeights) {
                    add(swapVariant(family, height));
                }

                for (const height of highProbeHeights) {
                    add(swapVariant(alternateFamily, height));
                }

                add(decoded);
                add(swapVariant(alternateFamily, current));

                for (const height of lowerHeights) {
                    add(swapVariant(family, height));
                }

                for (const height of lowerHeights) {
                    add(swapVariant(alternateFamily, height));
                }

                addedStructuredOrder = true;
            }
        } catch {
            // Keep the raw candidate even if URL parsing fails.
        }

        if (!addedStructuredOrder) {
            add(decoded);
        }
    }

    return ranked;
}

function extractVideoMediaFromPost(post) {
    if (!post) return null;

    const poster = getPosterUrl(post);
    const redditVideo = post?.secure_media?.reddit_video || post?.media?.reddit_video;
    if (redditVideo?.fallback_url) {
        return {
            type: 'video',
            src: decodeHtml(redditVideo.fallback_url),
            sources: buildRankedVideoSources(redditVideo.fallback_url),
            poster,
            loop: Boolean(redditVideo.is_gif),
            controls: !redditVideo.is_gif
        };
    }

    const previewVideo = post?.preview?.reddit_video_preview;
    const previewMp4 =
        previewVideo?.fallback_url ||
        post?.preview?.images?.[0]?.variants?.mp4?.source?.url;
    if (previewMp4) {
        const gifLike = Boolean(previewVideo) || post?.post_hint === 'image';
        return {
            type: 'video',
            src: decodeHtml(previewMp4),
            sources: buildRankedVideoSources(previewMp4),
            poster,
            loop: gifLike,
            controls: !gifLike
        };
    }

    return null;
}

export function resolveMediaFromPost(post) {
    return extractGalleryMediaFromPost(post) || extractVideoMediaFromPost(post) || extractImageMediaFromPost(post);
}
