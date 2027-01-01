import { CONFIG } from '../config.mjs';
import { normalizePostHref, resolvePostHref } from '../post.mjs';
import { nowMs, recordDebug } from '../diagnostics/reporter.mjs';
import { isIntegrityPass, measureScan, noteIntegrity } from '../diagnostics/performance.mjs';
import { createEmbedWatch, redgifsFrameUrl } from './embed-watch.mjs';
import { observeNativeImageSource } from '../diagnostics/resources.mjs';
import { inspectPicture, isVisibleNativeMedia, snapshotHostViewport } from './visibility.mjs';
import { describeNativeOwner, findNativeMediaOwner } from './owner.mjs';
import { forceRelative, inlinePlayback, restorePosition } from '../recovery/layers.mjs';
import { extractPostIdToken, getOverlayHost, getReason, shouldHandleReason } from '../card.mjs';

// Reservation protects a native stream, but tells us nothing about its progress.
// Inspect accessible descendants independently, including players behind a loader.
const embedNodeIds = new WeakMap();
let nextEmbedNodeId = 0;
function shouldSampleEmbed(host, postUrl) {
    // A newly opened permalink may spend most of its startup in a background tab.
    if (document.visibilityState === 'hidden') {
        const id = extractPostIdToken(location.pathname);
        if (!id || id !== extractPostIdToken(postUrl)) return false;
    }
    return snapshotHostViewport(host).intersectsViewport;
}

function describeEmbedWrapper(node) {
    // Summarize configuration without retaining HTML, query strings or messages.
    const attributes = node.getAttributeNames?.() || [];
    const markup = attributes.filter(name => /html|embed/i.test(name));
    return {
        configuredFrame: markup.some(name => /<iframe\b/i.test(node.getAttribute(name))),
        hasEmbedData: markup.some(name => Boolean(node.getAttribute(name))),
        busy: node.getAttribute('aria-busy') === 'true',
        shadowContent: node.shadowRoot ? {
            directChildren: node.shadowRoot.children.length, tags: Object.create(null),
            alerts: 0, progress: 0, hasText: false, assignedElements: 0
        } : null
    };
}

function countShadowContent(node, content) {
    const tag = node.tagName.toLowerCase();
    content.tags[tag] = (content.tags[tag] || 0) + 1;
    const role = node.getAttribute('role');
    if (role === 'alert') content.alerts++;
    if (tag === 'progress' || role === 'progressbar' || node.getAttribute('aria-busy') === 'true') content.progress++;
    if (tag === 'slot') content.assignedElements += node.assignedElements?.().length || 0;
    if (!content.hasText && !['style', 'script', 'template'].includes(tag)) {
        for (const child of node.childNodes || []) {
            if (child.nodeType === 3 && child.nodeValue.trim()) {
                content.hasText = true;
                break;
            }
        }
    }
}

export function inspectNativeEmbed(host, blur, owner) {
    if (owner?.reason !== 'revealed-embed-present') return null;
    const surfaces = [];
    let openShadowRoots = 0;
    function visit(node, depth, content = null) {
        if (node.matches('.tm-unblur-media-layer, .tm-nsfw-overlay, .tm-inline-playback') ||
            node === inlinePlayback.get(host)?.layer) return;
        if (content) countShadowContent(node, content);
        let shadowContent = null;
        if (node === owner.node || node.matches('video, iframe, embed, object, canvas, shreddit-player, shreddit-embed, shreddit-async-loader, img')) {
            if (!embedNodeIds.has(node)) embedNodeIds.set(node, ++nextEmbedNodeId);
            const state = describeNativeOwner({ node, reason: node === owner.node ? owner.reason : 'embed-surface' }, true);
            const item = {
                ...state, nodeId: embedNodeIds.get(node), shadowDepth: depth,
                openShadow: Boolean(node.shadowRoot), children: node.childElementCount ?? node.children.length
            };
            if (node.matches('shreddit-async-loader, shreddit-embed')) {
                Object.assign(item, describeEmbedWrapper(node));
                shadowContent = item.shadowContent;
                if (node.matches('shreddit-embed')) {
                    item.viewport = snapshotHostViewport(node);
                    item.hasText = !item.children && Boolean(node.textContent?.trim());
                    if (shadowContent?.directChildren === 0) shadowContent.hasText = Boolean(node.shadowRoot.textContent?.trim());
                }
            } else if (node.matches('video')) {
                item.videoWidth = node.videoWidth ?? null;
                item.videoHeight = node.videoHeight ?? null;
                item.poster = node.getAttribute('poster');
                item.muted = node.muted;
                const quality = node.getVideoPlaybackQuality?.();
                item.totalVideoFrames = quality?.totalVideoFrames ?? null;
                item.droppedVideoFrames = quality?.droppedVideoFrames ?? null;
            } else if (node.matches('img')) {
                const image = observeNativeImageSource(node, state.src);
                item.imageId = image.imageId;
                const picture = inspectPicture(node, host, blur, { detailed: true });
                item.candidateReason = picture.candidate.reason;
                item.usable = picture.usable;
                item.rejection = picture.rejection;
                item.blurFilters = picture.blurFilters;
            } else if (node.matches('iframe')) {
                item.hasSrcdoc = node.hasAttribute('srcdoc');
            }
            surfaces.push(item);
        }
        if (node.shadowRoot) {
            openShadowRoots++;
            for (const child of node.shadowRoot.children) visit(child, depth + 1, shadowContent);
        }
        for (const child of node.children) visit(child, depth, content);
    }
    visit(host, 0);
    return {
        viewport: snapshotHostViewport(host), openShadowRoots, surfaces,
        ownerId: embedNodeIds.get(owner.node), visibility: document.visibilityState
    };
}

function originalGifUrl(src) {
    let url;
    try { url = new URL(src); } catch { return null; }
    return url.origin === 'https://preview.redd.it' && /^\/[a-z0-9]+\.gif$/i.test(url.pathname) &&
        url.searchParams.get('format') === 'mp4' && !url.searchParams.has('blur')
        ? 'https://i.redd.it' + url.pathname : null;
}

function failedGifPreview(item) {
    return item.error?.code === 4 && item.readyState === 0 && item.networkState === 3 &&
        !item.totalVideoFrames && !item.videoWidth && !item.videoHeight && !item.currentTime && item.paused;
}

// Direct native players stay reserved. Samples measure persistence and return to playback.
const directGifSamples = new WeakMap();
function observeDirectGif(host, owner, postUrl) {
    const video = owner?.node;
    const src = video?.currentSrc || video?.getAttribute('src');
    if (owner?.reason !== 'native-video-present' || !originalGifUrl(src) ||
        document.visibilityState !== 'visible' || !snapshotHostViewport(host).intersectsViewport ||
        !snapshotHostViewport(video).intersectsViewport || !isVisibleNativeMedia(video)) {
        directGifSamples.delete(host);
        return;
    }
    let state = directGifSamples.get(host);
    if (!state || state.video !== video || state.src !== src || state.postUrl !== postUrl) {
        state = { video, src, postUrl, since: nowMs(), observations: 0 };
        directGifSamples.set(host, state);
    }
    if (!embedNodeIds.has(video)) embedNodeIds.set(video, ++nextEmbedNodeId);
    const item = { ...describeNativeOwner(owner, true), videoWidth: video.videoWidth, videoHeight: video.videoHeight,
        totalVideoFrames: video.getVideoPlaybackQuality?.()?.totalVideoFrames ?? null };
    recordDebug('direct-gif-state', { ...item, normalizedPostUrl: postUrl, nodeId: embedNodeIds.get(video),
        observations: ++state.observations, elapsedMs: Math.round(nowMs() - state.since),
        failedPreview: failedGifPreview(item), viewport: snapshotHostViewport(video) }, host);
}

function playbackIssue(host, sample, postUrl) {
    if (!sample || !postUrl || sample.visibility !== 'visible' || !sample.viewport.intersectsViewport) return null;
    const nodes = sample.surfaces;
    if (nodes.some(s => s.usable || s.busy || ['iframe', 'object', 'embed', 'canvas'].includes(s.tag))) return null;
    const targets = nodes.filter(s => s.tag === 'video' || s.tag === 'shreddit-embed');
    if (targets.length !== 1 || !targets[0].visible) return null;
    const item = targets[0];
    const identity = { nodeId: item.nodeId, ownerId: sample.ownerId, src: item.src };
    if (item.tag === 'shreddit-embed') {
        if (!item.configuredFrame || !item.viewport.intersectsViewport || item.children || item.hasText ||
            item.shadowContent?.directChildren !== 0 || item.shadowContent.hasText || nodes.some(s => s.tag === 'shreddit-player')) return null;
        const node = [...host.querySelectorAll('shreddit-embed')].find(el => embedNodeIds.get(el) === item.nodeId);
        if (!node) return null;
        const url = redgifsFrameUrl(node);
        item.recognizedRedgifsFrame = Boolean(url);
        if (url) return { ...identity, reason: 'empty-redgifs-frame', url };
    } else if (failedGifPreview(item)) {
        const url = originalGifUrl(item.src);
        if (url) return { ...identity, reason: 'failed-gif-preview', url };
    }
    return null;
}

export function describeInlinePlayback(state) {
    if (!state) return null;
    return { reason: state.reason, nodeId: state.nodeId, phase: state.phase };
}

function logInlinePlayback(state, phase, cause, trigger) {
    state.phase = phase;
    recordDebug('inline-playback', {
        normalizedPostUrl: state.postUrl, ...describeInlinePlayback(state), cause, trigger,
        intendedWaitMs: phase === 'waiting' ? CONFIG.fallbackDelayMs : undefined,
        elapsedMs: Math.round(nowMs() - state.since)
    });
}

function releaseInlineLayer(state) {
    clearTimeout(state.timer);
    clearTimeout(state.confirmation);
    state.layer?.remove();
    state.layer = null;
    restorePosition(state.host);
}

function retireInlinePlayback(host, cause, trigger) {
    const state = inlinePlayback.get(host);
    if (!state) return;
    inlinePlayback.delete(host);
    if (state.layer) noteIntegrity('retireLayer');
    releaseInlineLayer(state);
    logInlinePlayback(state, 'retired', cause, trigger);
}

function samePlaybackIssue(state, issue, blur, postUrl) {
    return Boolean(issue && state && state.blur === blur && state.postUrl === postUrl &&
        state.nodeId === issue.nodeId && state.ownerId === issue.ownerId &&
        state.src === issue.src && state.url === issue.url);
}

function playbackTargetConnected(host, state) {
    return host.isConnected && state.blur.isConnected && getOverlayHost(state.blur) === host &&
        shouldHandleReason(getReason(state.blur)) &&
        (!state.layer || (state.layer.parentElement === host && state.layer.isConnected));
}

function checkInlineTarget(host, state, trigger) {
    if (inlinePlayback.get(host) !== state) return false;
    const { blur, postUrl } = state;
    if (playbackTargetConnected(host, state) && normalizePostHref(resolvePostHref(blur, host)) === postUrl) {
        const owner = findNativeMediaOwner(host, blur);
        const sample = inspectNativeEmbed(host, blur, owner);
        const matches = samePlaybackIssue(state, playbackIssue(host, sample, postUrl), blur, postUrl);
        if (trigger === 'confirmation' && sample) {
            recordDebug('native-embed-state', { normalizedPostUrl: postUrl, trigger, ...sample,
                recovery: matches ? describeInlinePlayback(state) : null }, host);
        }
        if (matches) return true;
    }
    retireInlinePlayback(host, 'target-or-native-state-changed', trigger);
    return false;
}

function mountInlinePlayback(host, state, trigger) {
    const frame = state.reason === 'empty-redgifs-frame';
    const layer = document.createElement('div');
    layer.className = 'tm-inline-playback';
    layer.style.cssText = 'position:absolute;inset:0;z-index:9998;overflow:hidden;background:#000;';
    layer.style.visibility = 'hidden';
    const root = layer.attachShadow({ mode: 'open' });
    const media = document.createElement(frame ? 'iframe' : 'img');
    media.style.cssText = 'display:block;width:100%;height:100%;border:0;object-fit:contain;background:#000;';
    media.referrerPolicy = 'no-referrer';
    if (frame) {
        media.title = 'RedGIFs player';
        media.allow = 'autoplay; fullscreen; picture-in-picture';
        media.allowFullscreen = true;
        media.setAttribute('sandbox', 'allow-scripts allow-same-origin allow-presentation');
    } else {
        media.alt = 'Animated image';
    }
    state.layer = layer;
    noteIntegrity('inlineAttempt');
    logInlinePlayback(state, 'loading', undefined, trigger);
    const finish = cause => measureScan('inline-playback', () => {
        if (state.phase !== 'loading' || !checkInlineTarget(host, state)) return;
        clearTimeout(state.timer);
        if (cause !== 'load' || (!frame && !(media.naturalWidth > 0 && media.naturalHeight > 0))) {
            releaseInlineLayer(state);
            logInlinePlayback(state, 'failed', cause === 'load' ? 'empty-image' : cause);
            return;
        }
        layer.style.visibility = 'visible';
        // A cross-origin frame load cannot establish that the video played.
        logInlinePlayback(state, frame ? 'frame-load' : 'image-load');
    });
    media.addEventListener('load', () => finish('load'), { once: true });
    media.addEventListener('error', () => finish('error'), { once: true });
    state.timer = setTimeout(() => finish('timeout'), CONFIG.imagePreloadTimeoutMs);
    forceRelative(host);
    media.src = state.url;
    root.appendChild(media);
    host.appendChild(layer);
}

function confirmPlayback(state, trigger) {
    const { host } = state;
    if (inlinePlayback.get(host) !== state || state.phase !== 'waiting') return;
    const remaining = CONFIG.fallbackDelayMs - (nowMs() - state.since);
    if (remaining > 0) {
        if (state.reason === 'empty-redgifs-frame' && state.confirmation == null) {
            state.confirmation = setTimeout(() => measureScan('inline-playback', () => {
                state.confirmation = null;
                confirmPlayback(state, 'confirmation');
            }), Math.ceil(remaining));
        }
        return;
    }
    clearTimeout(state.confirmation);
    if (!checkInlineTarget(host, state, trigger)) return;
    try {
        mountInlinePlayback(host, state, trigger);
    } catch (error) {
        releaseInlineLayer(state);
        logInlinePlayback(state, 'failed', error?.name || 'mount-error');
    }
}

function refreshInlinePlayback(host, blur, postUrl, sample, trigger) {
    const issue = playbackIssue(host, sample, postUrl);
    let state = inlinePlayback.get(host);
    if (!samePlaybackIssue(state, issue, blur, postUrl) || !playbackTargetConnected(host, state)) {
        retireInlinePlayback(host, 'issue-changed-or-layer-lost', trigger);
        if (!issue) return null;
        state = { ...issue, host, blur, postUrl, since: nowMs(), phase: 'waiting' };
        inlinePlayback.set(host, state);
        if (issue.reason === 'empty-redgifs-frame') logInlinePlayback(state, 'waiting', undefined, trigger);
    }
    confirmPlayback(state, trigger);
    return describeInlinePlayback(inlinePlayback.get(host));
}

// These callbacks only revisit the reserved player. They cannot start ordinary
// reconstruction, perform another reveal or change the feed scan intervals.
const embedWatch = createEmbedWatch((entry, trigger) => {
    const { host, blur, postUrl } = entry;
    if (!entry.active && (document.visibilityState !== 'visible' ||
        !snapshotHostViewport(host).intersectsViewport)) return;
    if (!playbackTargetConnected(host, entry) || !host.contains(entry.node) ||
        normalizePostHref(resolvePostHref(blur, host)) !== postUrl) {
        embedWatch.forget(host);
        retireInlinePlayback(host, 'target-changed', trigger);
        return;
    }
    refreshEmbed(host, blur, findNativeMediaOwner(host, blur, false), postUrl, trigger);
});

export const handleEmbedVisibility = embedWatch.visibility;

export function pruneInlinePlayback() {
    embedWatch.prune(playbackTargetConnected, retireInlinePlayback);
    for (const [host, state] of inlinePlayback) {
        if (!playbackTargetConnected(host, state)) retireInlinePlayback(host, 'detached');
    }
}

export function refreshPlayback(host, el, nativeOwner, normalizedPostUrl) {
    observeDirectGif(host, nativeOwner, normalizedPostUrl);
    refreshEmbed(host, el, nativeOwner, normalizedPostUrl, isIntegrityPass() ? 'integrity' : 'scan');
}

function refreshEmbed(host, el, nativeOwner, normalizedPostUrl, trigger) {
    const sampleEmbed = nativeOwner?.reason === 'revealed-embed-present' && shouldSampleEmbed(host, normalizedPostUrl);
    embedWatch.update(host, el, normalizedPostUrl, nativeOwner, sampleEmbed && document.visibilityState === 'visible');
    if (sampleEmbed) {
        const sample = inspectNativeEmbed(host, el, nativeOwner);
        const recovery = refreshInlinePlayback(host, el, normalizedPostUrl, sample, trigger);
        recordDebug('native-embed-state', { normalizedPostUrl, trigger, ...sample, recovery }, host);
    } else {
        retireInlinePlayback(host, 'native-owner-or-viewport-changed', trigger);
    }
}
