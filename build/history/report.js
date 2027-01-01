const { createHash } = require('node:crypto');
const { expandLog } = require('../expand-log');
const { indexHistory, summarizeHistory } = require('../../src/diagnostics/format.mjs');

const digest = value => createHash('sha256').update(value).digest('hex');
const postId = url => String(url || '').match(/\/comments\/([a-z0-9]+)(?:\/|[?#]|$)/i)?.[1].toLowerCase() || null;

function indicator(name, data) {
    if (name === 'direct-gif-state' && data?.failedPreview) return 'failed-gif-preview';
    if (name === 'inline-playback') return 'inline-' + data?.phase;
    if (name === 'fallback-image-state' && data?.phase === 'error') return 'replacement-image-error';
    if (name === 'fetch-post-data-failed' && data?.request?.timedOut) return 'metadata-timeout';
    if (/(?:failed|error|timeout|layout-lost)$/.test(name) ||
        ['fallback-build-success', 'fallback-yielded-to-native','scroll-frame-gap','page-timer-lag','scan-slow'].includes(name)) return name;
    return null;
}

function parseReport(raw) {
    const text = expandLog(new TextDecoder('utf-8', { fatal: true }).decode(raw));
    if (!text.startsWith('RedditNSFW Combined Debug Log\n')) throw Error('Expected a RedditNSFW report');
    const header = text.split('\nSnapshots\n')[0];
    const field = key => header.split('\n').find(line => line.startsWith(key + ': '))?.slice(key.length + 2);
    const started = field('Session started'), generated = field('Generated');
    if (![started, generated].every(t => Number.isFinite(Date.parse(t)))) throw Error('Missing capture times');
    const [before, timeline] = text.split('\nEvents\n');
    const json = before.split('\n## image-recreation\n')[1]?.split('\n## ')[0]?.trim();
    if (!json) throw Error('Missing image snapshot');
    const snapshot = JSON.parse(json);
    const posts = new Set(), videoErrors = [];
    for (const post of snapshot.mediaDiagnostics?.posts || []) {
        const id = postId(post.normalizedPostUrl);
        if (id) posts.add(id);
        for (const player of [post.nativeOwner, post.fallbackVideo, ...(post.embed?.surfaces || [])]) {
            if (player?.tag === 'video' && player.error?.code) {
                videoErrors.push({ post: id, code: player.error.code, inViewport: post.inViewport });
            }
        }
    }

    // Intern identical bodies, never their occurrences. Offset and ordinal are independent.
    const bodies = new Map(), events = [];
    for (const row of timeline.trimEnd().split('\n\n')) {
        const match = row.match(/^\[([+-]?\d+)ms\] ([^\n]+)/);
        if (!match || !Number.isSafeInteger(+match[1])) throw Error('Invalid event timestamp');
        const body = row.slice(row.indexOf('] ') + 2);
        if (!bodies.has(body)) {
            const parts = body.match(/^([^:\n]+): ([^\n]+)(?:\n(.+))?$/);
            if (!parts) throw Error('Invalid event body');
            const [, source, name, details] = parts;
            const data = details ? JSON.parse(details) : null;
            const id = postId(data?.normalizedPostUrl || data?.postPath);
            if (id) posts.add(id);
            bodies.set(body, { body, key: digest(body), source, name, post: id, signal: indicator(name, data) });
        }
        events.push({ offset: +match[1], body: bodies.get(body) });
    }
    const version = snapshot.version;
    if (!version || events[0]?.body.name !== 'script-start' ||
        events.length !== Number(field('Events retained')?.split(';')[0])) throw Error('Incomplete report');
    const settings = JSON.stringify(snapshot.config ?? null);
    const origin = snapshot.timingClock?.timeOriginMs;
    // Without an independent clock origin keep separate captures rather than guessing.
    const identity = Number.isFinite(origin)
        ? digest(JSON.stringify([started, version, settings, origin, field('User agent')]))
        : digest(raw);
    const metrics = JSON.stringify({ scanTiming: snapshot.scanTiming, pagePerformance: snapshot.pagePerformance,
        integrityWork: snapshot.integrityWork, backdropUsage: snapshot.backdropUsage, videoErrors });
    return { started, generated, version, identity, settings, metrics, json, posts, bodies, events };
}

// Reuse the current summary rules even for reports recorded before summaries existed.
function summarizeCapture(raw) {
    const report = parseReport(raw);
    const start = Date.parse(report.started);
    const entries = report.events.map(({ offset, body }) => ({
        timestamp: new Date(start + offset).toISOString(),
        source: body.source, event: body.name,
        details: body.body.split('\n')[1] || ''
    }));
    return summarizeHistory(entries, indexHistory(entries), start, JSON.parse(report.json));
}

module.exports = { parseReport, digest, summarizeCapture };
