import { CONFIG } from '../config.mjs';
import { normalizePostHref } from '../post.mjs';
import { nowMs, recordDebug } from '../diagnostics/reporter.mjs';

export const mediaCache = new Map();

export const metadataCooldowns = new Map();

function postPathFor(url) {
    return new URL(url, location.origin).pathname.replace(/\/+$/, '');
}

function sharedRetryAt(path) {
    const deadline = metadataCooldowns.get(path);
    if (deadline > nowMs()) return deadline;
    if (deadline != null) metadataCooldowns.delete(path);
    return null;
}

async function readPostMetadata(url, request) {
    const controller = new AbortController();
    let timer;
    const deadline = new Promise((_, reject) => {
        timer = setTimeout(() => {
            request.timedOut = true;
            controller.abort();
            reject(new Error('Post metadata timeout'));
        }, CONFIG.metadataTimeoutMs);
    });
    async function read() {
        const res = await fetch(url, { credentials: 'same-origin', signal: controller.signal });
        if (controller.signal.aborted) return null;
        Object.assign(request, {
            status: res.status ?? null, responseUrl: res.url || null,
            redirected: res.redirected ?? null,
            contentType: res.headers?.get('content-type') || null,
            retryAfter: res.headers?.get('retry-after') || null
        });
        if (!res.ok) throw new Error('Post JSON HTTP ' + res.status);
        const json = await res.json();
        return json?.[0]?.data?.children?.[0]?.data || null;
    }
    try {
        return await Promise.race([read(), deadline]);
    } finally {
        clearTimeout(timer);
    }
}

export async function fetchPostData(postHref, lookup = {}) {
    try {
        const normalizedHref = normalizePostHref(postHref) || postHref;
        const postPath = postPathFor(normalizedHref);
        const existing = mediaCache.get(postPath);
        const retryAt = sharedRetryAt(postPath);
        if (retryAt != null) {
            lookup.deferredUntil = retryAt;
            recordDebug('metadata-cooldown', { postPath, retryAt, remainingMs: Math.ceil(retryAt - nowMs()) });
            return null;
        }
        recordDebug('fetch-post-data', { inputHref: postHref, normalizedHref, postPath, shared: !!existing });
        if (existing) {
            lookup.request = existing.request;
            return existing.promise;
        }

        const jsonUrl = postPath + '/.json?raw_json=1';
        const startedAt = nowMs();
        const request = { url: new URL(jsonUrl, location.origin).href };
        const cached = readPostMetadata(jsonUrl, request).then(post => {
            if (!post) mediaCache.delete(postPath);
            return post;
        }, err => {
            mediaCache.delete(postPath);
            const delay = retryDelayMs('lookup', request);
            if (delay != null && (request.status === 429 || request.retryAfter)) {
                request.retryAt = nowMs() + delay;
                metadataCooldowns.set(postPath, request.retryAt);
            }
            recordDebug('fetch-post-data-failed', { postPath, error: err?.message || String(err),
                request: { ...request, elapsedMs: Math.round(nowMs() - startedAt) } });
            return null;
        });
        lookup.request = request;
        mediaCache.set(postPath, { promise: cached, request });
        return cached;
    } catch (err) {
        recordDebug('fetch-post-url-failed', { postHref, error: err?.message || String(err) });
        return null;
    }
}

export function retryDelayMs(failure, request) {
    const status = request?.status;
    if (failure === 'preload') return 3000;
    if (failure !== 'lookup' || !request) return null;
    if (request.timedOut) return 3000;
    if (status && status !== 408 && status !== 429 && !(status >= 500 && status < 600)) return null;
    const after = request.retryAfter;
    if (!after) return status === 429 ? 30000 : 3000;
    const delay = /^\d+$/.test(after) ? Number(after) * 1000 : Date.parse(after) - Date.now();
    return Number.isFinite(delay) ? Math.max(3000, delay) : null;
}

export function pruneCooldowns() {
    for (const path of metadataCooldowns.keys()) sharedRetryAt(path);
}
