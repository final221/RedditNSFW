import { CONFIG } from '../config.mjs';
import { nowMs, recordDebug } from '../diagnostics/reporter.mjs';
import { measureScan, noteIntegrity } from '../diagnostics/performance.mjs';
import { inspectFeedMain } from '../native/page.mjs';
import { createFeedView } from '../render/feed.mjs';
import { inspectPrompts } from '../diagnostics/prompts.mjs';
import { inspectDenial } from '../diagnostics/denial.mjs';

let current;
let lastCheck;

export function listingRoute(href) {
    const url = new URL(href);
    const match = url.pathname.match(/^\/r\/([a-z0-9_]+)(?:\/(hot|new|rising|top|controversial))?\/?$/i);
    if (!match || /^(all|popular|friends|mod)$/i.test(match[1]) || url.hash) return null;
    const sort = match[2] || url.searchParams.get('sort');
    if (sort && !/^(hot|new|rising|top|controversial)$/i.test(sort)) return null;
    const path = '/r/' + match[1] + (sort ? '/' + sort : '') + '/';
    const listing = new URL(path + '.json', url.origin);
    listing.searchParams.set('raw_json', '1');
    const period = url.searchParams.get('t');
    if (/^(hour|day|week|month|year|all)$/.test(period)) listing.searchParams.set('t', period);
    return { name: match[1], listing };
}

function feedStatus() {
    if (!current) return null;
    const { phase, status, pages, ids, view } = current;
    return { phase, status, pages, posts: ids.size, mounted: !!view?.host.isConnected };
}

export function feedSnapshot() {
    const status = feedStatus() || { phase: 'idle' };
    status.lastCheck = lastCheck;
    if (current?.denial) status.denial = current.denial;
    if (status.phase === 'idle' || status.phase === 'waiting') {
        status.atExport = eligibility(0).reason;
    }
    if (status.mounted) status.cards = current.view.snapshot();
    return status;
}

function report(state, phase) {
    state.phase = phase;
    recordDebug('feed-recovery', feedStatus());
}

function samplePrompts(stage) {
    recordDebug('feed-prompts', { stage, ...inspectPrompts() });
}

function retire(state, reason) {
    clearTimeout(state.confirmation);
    state.request?.abort();
    state.view?.remove();
    state.view = null;
    report(state, reason);
    state.main = null;
}

function stillEmpty(state) {
    return current === state && location.href === state.href && state.main?.isConnected &&
        state.main === inspectFeedMain().main && (!state.view || state.view.host.isConnected);
}

function validPosts(state, json) {
    if (json?.kind !== 'Listing' || !Array.isArray(json.data?.children)) return [];
    const posts = [];
    const seen = new Set();
    for (const child of json.data.children) {
        const post = child?.data;
        if (child?.kind !== 't3' || typeof post?.id !== 'string' || !/^[a-z0-9]+$/i.test(post.id) ||
            typeof post.title !== 'string' || !post.title.trim() || typeof post.subreddit !== 'string' ||
            post.subreddit.toLowerCase() !== state.name.toLowerCase() || post.promoted ||
            state.ids.has(post.id) || seen.has(post.id)) continue;
        seen.add(post.id);
        posts.push(post);
    }
    return posts;
}

async function loadPage(state) {
    if (state.request || !stillEmpty(state) || document.hidden) return;
    const controller = new AbortController();
    state.request = controller;
    const timer = setTimeout(() => controller.abort(), CONFIG.metadataTimeoutMs);
    const url = new URL(state.listing);
    if (state.after) url.searchParams.set('after', state.after);
    state.status = null;
    report(state, 'request');
    try {
        if (!state.pages) samplePrompts('request');
        const response = await fetch(url.href, {
            mode: 'same-origin', credentials: 'same-origin', redirect: 'error',
            referrerPolicy: 'no-referrer', signal: controller.signal
        });
        if (state !== current || !state.main) return;
        state.status = response.status;
        if (response.status === 403 && !state.pages) {
            report(state, 'unavailable');
            if (location.href === state.href) samplePrompts('denied');
            const denial = await inspectDenial(response);
            if (state === current && state.main && location.href === state.href) {
                state.denial = denial;
                recordDebug('feed-denial', denial);
            }
            return;
        }
        if (!response.ok || response.redirected) throw Error('listing unavailable');
        if (!/^application\/json\s*(;|$)/i.test(response.headers.get('content-type'))) {
            report(state, 'non-json');
            state.view?.end();
            return;
        }
        const json = await response.json();
        if (controller.signal.aborted) throw Error('aborted');
        if (!stillEmpty(state)) {
            if (state === current && state.main) retire(state, 'superseded');
            return;
        }
        const posts = validPosts(state, json);
        if (!posts.length) {
            report(state, 'no-matching-posts');
            state.view?.end();
            return;
        }
        const next = json.data.after;
        state.after = typeof next === 'string' && /^t3_[a-z0-9]+$/i.test(next) && !state.cursors.has(next) ? next : null;
        if (state.after) state.cursors.add(state.after);
        state.view ??= createFeedView(state.name, () => retire(state, 'dismissed'), () => loadPage(state));
        state.view.append(posts, !!state.after);
        for (const post of posts) state.ids.add(post.id);
        state.pages++;
        report(state, 'shown');
    } catch {
        if (state !== current || !state.main) return;
        if (!state.pages && state.view) {
            state.view.remove();
            state.view = null;
        }
        state.view?.end();
        report(state, controller.signal.aborted ? 'timeout' : 'unavailable');
    } finally {
        clearTimeout(timer);
        state.request = null;
    }
}

function eligibility(matches) {
    if (window.top !== window.self) return { reason: 'frame' };
    if (matches) return { reason: 'native-feed' };
    if (document.hidden) return { reason: 'hidden-tab' };
    const route = listingRoute(location.href);
    if (!route) return { reason: 'unsupported-route' };
    return { route, ...inspectFeedMain() };
}

// Only a qualifying main gets a one-shot confirmation. Earlier scans must
// neither postpone it nor let an obsolete timer act on another target.
function scheduleConfirmation(state) {
    const remaining = CONFIG.fallbackDelayMs - (nowMs() - state.since);
    state.confirmation = setTimeout(() => {
        if (current !== state || state.phase !== 'waiting') return;
        state.confirmation = null;
        measureScan('feed-confirmation', () => checkFeed(0, 'confirmation'));
    }, Math.ceil(remaining));
}

export function checkFeed(matches = 0, trigger = 'scan') {
    if (current && current.href !== location.href) {
        if (current.main) retire(current, 'navigation');
        current = null;
    }
    if (current && current.phase !== 'waiting') {
        if ((current.view || current.request) && current.main && !stillEmpty(current)) retire(current, 'superseded');
        return;
    }
    const { route, main, reason, gate, hiddenExternalFrames } = eligibility(matches);
    lastCheck = { trigger, reason, atMs: Math.round(nowMs()) };
    if (gate) lastCheck.gate = gate;
    if (hiddenExternalFrames) lastCheck.hiddenExternalFrames = hiddenExternalFrames;
    if (route && !main && reason !== 'interactive-main' && reason !== 'no-main')
        recordDebug('feed-check', lastCheck);
    if (current && current.main !== main) clearTimeout(current.confirmation);
    if (!main) {
        current = null;
        return;
    }
    if (current?.main !== main) {
        current = { ...route, href: location.href, main, since: nowMs(), pages: 0,
            ids: new Set(), cursors: new Set(), status: null };
        report(current, 'waiting');
        scheduleConfirmation(current);
        samplePrompts('waiting');
    } else if (nowMs() - current.since >= CONFIG.fallbackDelayMs) {
        clearTimeout(current.confirmation);
        noteIntegrity('feedRequest');
        void loadPage(current);
    } else if (current.confirmation == null) scheduleConfirmation(current);
}
