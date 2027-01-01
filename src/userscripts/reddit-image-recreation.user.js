// ==UserScript==
// @name         Reddit Image Recreation
// @namespace    https://tampermonkey.net/
// @version      1.55
// @match        https://www.reddit.com/*
// @match        https://sh.reddit.com/*
// @grant        none
// @run-at       document-idle
// ==/UserScript==

(function () {
    'use strict';

    const SCRIPT_VERSION = '1.55';
    const CONFIG = {
        fallbackDelayMs: 1200,
        preloadNativeImages: true,
        hideDecorativeBackgrounds: true,
        nativeImagePreloadMarginPx: 1000,
        fallbackViewportMarginPx: 1000,
        preferNativeReveal: false,
        useClickFallback: false,
        videoRecoveryTimeoutMs: 1800,
        imagePreloadTimeoutMs: 8000,
        metadataTimeoutMs: 10000,
        useSizedImagePreviews: true,
        debugSlowScanMs: 50,
        debugFrameGapMs: 100,
        debugTimerLagMs: 100,
        debugConsole: false
    };
    const REPORTER_KEY = '__redditNSFWLogReporter';
    const INTEGRITY_INTERVAL_MS = 1500;
    let lastUrl = location.href;
    const mediaCache = new Map();
    const fallbackTimers = new WeakMap();
    const customTargets = new WeakMap();
    const installedHosts = new Set();
    const positionedHosts = new WeakMap();
    const nativeImageFollowups = new WeakMap();
    const nativeImageObservations = new WeakMap();
    const lastNativeImageResolutions = new WeakMap();
    let nextNativeImageId = 0;
    const viewportFallback = createViewportFallbackGate();
    const scanMetrics = { batches: 0, processedContainers: 0, totalMs: 0, maxMs: 0, slowBatches: 0, byReason: {}, last: null };
    let measuringScan = false;
    const performanceDiagnostics = createPerformanceDiagnostics();
    const resourceTimingDiagnostics = createResourceTimingDiagnostics();
    const nativeImagePreloader = createNativeImagePreloader();

    function sanitizeLogText(text) {
        return String(text).replace(/https?:\/\/[^\s"'<>\\]+/gi, (raw) => {
            try {
                const url = new URL(raw);
                let changed = false;
                for (const key of [...url.searchParams.keys()]) {
                    if (/^(solution|js_challenge|jsc_token|jsc_orig_r)$/i.test(key) || /^cf_chl_/i.test(key)) {
                        url.searchParams.delete(key);
                        changed = true;
                    }
                }
                return changed ? url.href : raw;
            } catch {
                return raw;
            }
        });
    }

    function compactLogUrls(report) {
        // Export-only, lossless references; stored events and runtime URLs stay literal.
        const pattern = /https?:\/\/[^\s"'<>\\]+/gi;
        const counts = new Map();
        for (const [url] of report.matchAll(pattern)) counts.set(url, (counts.get(url) || 0) + 1);
        let prefix = '@url';
        while (report.includes(prefix)) prefix += '_';
        const aliases = new Map();
        for (const [url, count] of counts) {
            const token = prefix + (aliases.size + 1);
            if (count > 1 && count * (url.length - token.length) > url.length + token.length + 4) aliases.set(url, token);
        }
        if (!aliases.size) return report;
        const dictionary = 'URL dictionary (substitute tokens to recover full URLs):\n' +
            [...aliases].map(([url, token]) => `${token} = ${url}`).join('\n');
        const compact = report.replace(pattern, url => aliases.get(url) || url);
        const divider = compact.indexOf('\n\nSnapshots\n');
        const result = divider >= 0
            ? compact.slice(0, divider) + '\n\n' + dictionary + compact.slice(divider)
            : compact + '\n\n' + dictionary;
        return result.length < report.length ? result : report;
    }

    function compactSnapshotImageRows(serialized) {
        // One complete image per row; outer structure stays indented. Temporary
        // markers never enter the report and cannot collide with literal content.
        try {
            const snapshot = JSON.parse(serialized);
            const rows = [];
            const literal = JSON.stringify(snapshot);
            let prefix = '@snapshotImage';
            while (literal.includes(prefix)) prefix += '_';
            const marked = JSON.stringify(snapshot, (key, value) => key === 'images' && Array.isArray(value)
                ? value.map(image => { const token = prefix + rows.length; rows.push(JSON.stringify(image)); return token; })
                : value, 2);
            const compact = marked.replace(new RegExp('"' + prefix + '(\\d+)"', 'g'), (_, index) => rows[Number(index)]);
            return compact.length < serialized.length ? compact : serialized;
        } catch {
            return serialized;
        }
    }

    function describeElement(el) {
        if (!(el instanceof Element)) return String(el);

        return {
            tag: el.tagName.toLowerCase(),
            id: el.id || null,
            className: el.className || null,
            reason: el.getAttribute('reason'),
            hasBlurredAttribute: el.hasAttribute('blurred'),
            blurredProperty: typeof el.blurred === 'undefined' ? null : el.blurred,
            ariaLabel: el.getAttribute('aria-label'),
            text: (el.textContent || '').trim()
        };
    }

    function describeLogValue(value) {
        if (value instanceof Element) return describeElement(value);
        if (value instanceof Document) return '[document]';
        if (value instanceof Error) {
            return {
                name: value.name,
                message: value.message,
                stack: value.stack
            };
        }
        return value;
    }

    function indexHistory(entries) {
        // Separate maps avoid constructing a large composite key for every observation.
        const sources = new Map(), groups = [];
        const order = new Uint32Array(entries.length);
        for (let i = 0; i < entries.length; i++) {
            const entry = entries[i];
            if (!sources.has(entry.source)) sources.set(entry.source, new Map());
            const names = sources.get(entry.source);
            if (!names.has(entry.event)) names.set(entry.event, new Map());
            const bodies = names.get(entry.event);
            if (!bodies.has(entry.details)) {
                bodies.set(entry.details, groups.length);
                groups.push({ entry, first: i, last: i, count: 0 });
            }
            order[i] = bodies.get(entry.details);
            const group = groups[order[i]];
            group.last = i;
            group.count++;
        }
        return { groups, order };
    }

    function appendTimeline(lines, entries, history, start) {
        let id = 0;
        for (const group of history.groups) {
            const { source, event, details } = group.entry;
            if (group.count < 2 || !details.startsWith('{') || /[\r\n]/.test(details)) continue;
            if (!id) lines.push('', 'Repeated events (ordered references in Events)');
            group.key = '#' + (++id);
            lines.push(group.key + ' = ' + source + ': ' + event, details);
        }
        lines.push('', 'Events');
        let previousTime = null, stamp;
        let batch = [];
        const flush = () => {
            if (!batch.length) return;
            lines.push(stamp + ' ' + batch.join(' '));
            batch.length = 0;
        };
        for (let i = 0; i < entries.length; i++) {
            const { timestamp, source, event, details } = entries[i];
            if (timestamp !== previousTime) {
                flush();
                previousTime = timestamp;
                const offset = Date.parse(timestamp) - start;
                stamp = '[' + (offset >= 0 ? '+' : '') + offset + 'ms]';
            }
            const key = history.groups[history.order[i]].key;
            if (key) {
                batch.push(key);
            } else {
                flush();
                lines.push(stamp + ' ' + source + ': ' + event);
                if (details) lines.push(details);
                lines.push('');
            }
        }
        flush();
    }

    function diagnosticSignal(event, data, promotions) {
        switch (event) {
            case 'fetch-post-data-failed':
                return data.request?.timedOut ? 'metadata timeout' :
                    data.request?.status ? 'metadata HTTP ' + data.request.status : 'metadata lookup failed';
            case 'fallback-build-failed':
                return data.retryDelayMs != null ? 'recovery retry scheduled' : 'recovery attempt failed';
            case 'fallback-timer-fired':
                if (data.lastResolvedNativeImage?.imageConnected && data.lastResolvedNativeImage.imageInHost === false)
                    return 'previous image outside card at deadline';
                break;
            case 'fallback-build-success': return 'replacement installed';
            case 'fallback-build-error': return 'reconstruction exception';
            case 'metadata-cooldown': return 'post lookup deferred by backoff';
            case 'fallback-yielded-to-native': return 'returned to native media';
            case 'native-handoff-layout-lost': return 'layout lost at handoff';
            case 'native-media-error': return 'native player error';
            case 'native-image-error': return 'native image error';
            case 'image-preload-timeout': return 'image preload timeout';
            case 'fallback-image-state': if (data.phase === 'error') return 'replacement image error'; break;
            case 'direct-gif-state': if (data.failedPreview) return 'direct GIF preview failure'; break;
            case 'native-embed-state': {
                if (data.visibility !== 'visible' || !data.viewport?.intersectsViewport) break;
                if (!Array.isArray(data.surfaces)) break;
                const embed = data.surfaces.find(s => s?.tag === 'shreddit-embed' && s.visible &&
                    s.configuredFrame && !s.children && s.shadowContent?.directChildren === 0);
                if (embed) return 'configured embed with no child elements (node ' + embed.nodeId + ')';
                break;
            }
            case 'inline-playback': return 'inline ' + data.phase + ' (' + data.reason + ')';
            case 'native-image-state': {
                const images = data.nativeImages?.images;
                if (images?.length && Array.isArray(images) && data.hostBox?.height > 0 &&
                    images.every(img => img?.complete && /[?&]blur=/i.test(img.src) && img.renderedBox?.height === 0))
                    return 'only zero-height blurred images in a sized card';
                break;
            }
            case 'native-image-preload':
                if (data.imageId && data.src && data.normalizedPostUrl) promotions.set(data.imageId, data);
                break;
            case 'native-image-load': {
                if (!data.imageState?.usable || !data.imageViewport?.intersectsViewport || data.imageViewport.visibility !== 'visible') break;
                const hint = promotions.get(data.imageState.imageId);
                if (hint?.viewport?.intersectsViewport === false && hint.src === data.src &&
                    hint.normalizedPostUrl === data.normalizedPostUrl) return 'promoted offscreen, loaded in view';
                return 'usable image load in viewport';
            }
            case 'scan-slow': case 'scroll-frame-gap': case 'page-timer-lag': return event;
        }
    }

    function summarizeHistory(entries, history, start, snapshot) {
        const signals = new Map();
        const promotions = new Map();
        // Most labels depend only on an event body. Promotion and load pairs also
        // depend on ordering, so process those in timeline order even on repeats.
        for (let i = 0; i < entries.length; i++) {
            const { entry, count, first, last } = history.groups[history.order[i]];
            const paired = entry.event === 'native-image-preload' || entry.event === 'native-image-load';
            if (!paired && i !== first) continue;
            if (!/^(fetch-post-data-failed|fallback-|native-|metadata-cooldown|direct-gif-state|image-preload-timeout|inline-playback|scan-slow|scroll-frame-gap|page-timer-lag)/.test(entry.event)) continue;
            let data;
            try { data = JSON.parse(entry.details); } catch { continue; }
            if (!data || typeof data !== 'object') continue;
            const signal = diagnosticSignal(entry.event, data, promotions);
            if (!signal) continue;
            const post = signal === 'usable image load in viewport' ? null : extractPostIdToken(data.normalizedPostUrl || data.postPath);
            const key = (post ? post + ' / ' : '') + signal;
            if (!signals.has(key)) signals.set(key, { first: i, last: i, count: 0 });
            const item = signals.get(key);
            item.last = Math.max(paired ? i : last, item.last);
            item.count += paired ? 1 : count;
        }
        const offset = index => Date.parse(entries[index].timestamp) - start;
        const lines = ['Diagnostic summary', 'Observed counts and first/last offsets in ms. Samples do not prove playback.'];
        const polls = snapshot?.integrityWork;
        if (polls) lines.push('Integrity passes | ' + polls.passes + ' total, ' + polls.active +
            ' with tracked actions, ' + polls.repairs + ' with repairs');
        const usage = snapshot?.backdropUsage;
        if (usage) lines.push('Backdrop URLs | ' + usage.backgroundOnly.sources + ' seen only on backdrops, ' +
            usage.shared.sources + ' shared with other images. See backdropUsage for timing coverage.');
        for (const post of snapshot?.mediaDiagnostics?.posts || []) {
            const id = extractPostIdToken(post.normalizedPostUrl) || 'unknown post';
            const players = [post.nativeOwner, post.fallbackVideo, ...(post.embed?.surfaces || [])];
            for (const player of players) {
                if (player?.tag !== 'video' || !player.error?.code) continue;
                lines.push('- ' + id + ' / video error ' + player.error.code + ' at export (' +
                    (post.inViewport ? 'card in view' : 'offscreen') + ')');
            }
        }
        if (!signals.size) lines.push('No highlighted timeline events. Check snapshots for other symptoms.');
        for (const [label, { count, first, last }] of signals) {
            const range = first === last ? offset(first) : offset(first) + '..' + offset(last);
            lines.push('- ' + label + ' | ' + count + ' at ' + range);
        }
        return lines;
    }

    function getSharedLogReporter() {
        if (window[REPORTER_KEY]) return window[REPORTER_KEY];

        const reporter = {
            entries: [],
            payloads: new Map(),
            uniquePayloadChars: 0,
            startedAt: new Date().toISOString(),
            repeatedEntries: 0,
            lastStates: new WeakMap(),
            snapshots: {},
            stringify(details, pretty = false) {
                if (details == null) return '';
                if (typeof details === 'string') return sanitizeLogText(details);

                try {
                    return JSON.stringify(details, (key, value) => {
                        const described = describeLogValue(value);
                        return typeof described === 'string' ? sanitizeLogText(described) : described;
                    }, pretty ? 2 : undefined);
                } catch (err) {
                    return sanitizeLogText(err?.message || details);
                }
            },
            registerSource(source, snapshotFn) {
                this.snapshots[source] = snapshotFn;
            },
            record(source, event, details) {
                return this.append(source, event, this.stringify(details));
            },
            append(source, event, serialized) {
                // Share identical payload storage while retaining every observation.
                if (!this.payloads.has(serialized)) {
                    this.payloads.set(serialized, serialized);
                    this.uniquePayloadChars += serialized.length;
                }
                const now = new Date();
                if (now.getTime() !== this.lastTime) {
                    this.lastTime = now.getTime();
                    this.lastTimestamp = now.toISOString();
                }
                this.entries.push({
                    timestamp: this.lastTimestamp,
                    source,
                    event,
                    details: this.payloads.get(serialized)
                });
                return true;
            },
            recordState(source, event, details, scope) {
                let states = this.lastStates.get(scope);
                if (!states) {
                    states = new Map();
                    this.lastStates.set(scope, states);
                }
                const key = source + ':' + event;
                const state = this.stringify(details);
                const changed = states.get(key) !== state;
                if (!changed) this.repeatedEntries += 1;
                states.set(key, state);
                this.append(source, event, state);
                // Keep change-triggered error reporting and console output quiet.
                return changed;
            },
            format() {
                const started = nowMs();
                // Snapshot collectors may drain observations queued by the browser.
                // Capture them before counting or formatting the complete history.
                const snapshotLines = [];
                let mediaSnapshot;
                for (const [source, snapshotFn] of Object.entries(this.snapshots)) {
                    let snapshot;
                    try {
                        snapshot = snapshotFn();
                    } catch (err) {
                        snapshot = { error: err?.message || String(err) };
                    }
                    if (source === 'image-recreation') mediaSnapshot = snapshot;
                    snapshotLines.push(`## ${source}`, compactSnapshotImageRows(this.stringify(snapshot, true)));
                }
                const history = indexHistory(this.entries);
                const start = Date.parse(this.startedAt);
                let summary;
                try {
                    summary = summarizeHistory(this.entries, history, start, mediaSnapshot);
                } catch {
                    summary = ['Diagnostic summary unavailable. See snapshots and complete event timeline.'];
                }
                const lines = [
                    'RedditNSFW Combined Debug Log',
                    `Generated: ${new Date().toISOString()}`,
                    `Session started: ${this.startedAt}`,
                    `Page: ${sanitizeLogText(location.href)}`,
                    `User agent: ${navigator.userAgent}`,
                    `Events retained: ${this.entries.length}; retention: complete session`,
                    `Repeated status observations: ${this.repeatedEntries} (all retained)`,
                    'Event timestamps: signed milliseconds from Session started. Read #IDs left to right at each offset.',
                    '',
                    ...summary,
                    '',
                    'Snapshots',
                    ...snapshotLines
                ];

                appendTimeline(lines, this.entries, history, start);

                const expanded = lines.join('\n');
                const report = compactLogUrls(sanitizeLogText(expanded));
                const metrics = {
                    formatMs: Math.round((nowMs() - started) * 100) / 100,
                    beforeUrlCompactionChars: expanded.length,
                    reportChars: report.length
                };
                return report.replace('\nEvent timestamps:', '\nExport metrics: ' + JSON.stringify(metrics) + '\nEvent timestamps:');
            },
            export() {
                this.record('reporter', 'export-log', {
                    page: location.href,
                    entries: this.entries.length
                });
                const blob = new Blob([this.format()], { type: 'text/plain;charset=utf-8' });
                const objectUrl = URL.createObjectURL(blob);
                const anchor = document.createElement('a');
                anchor.href = objectUrl;
                anchor.download = 'reddit-nsfw-log.txt';
                anchor.style.display = 'none';
                (document.body || document.documentElement).appendChild(anchor);
                anchor.click();
                anchor.remove();
                setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
                return 'reddit-nsfw-log.txt';
            }
        };

        window[REPORTER_KEY] = reporter;
        window.redditNSFWExportLog = () => reporter.export();
        window.log = window.redditNSFWExportLog;
        return reporter;
    }

    const sharedLog = getSharedLogReporter();
    let logControlHost;

    // Keep diagnostic UI isolated from Reddit styles and the media recovery path.
    function createLogControl(reporter) {
        const host = document.createElement('div');
        host.id = 'tm-reddit-nsfw-log-control';
        const root = host.attachShadow({ mode: 'open' });
        root.innerHTML = `
            <style>
                :host { all: initial; position: fixed !important; right: 16px !important;
                    bottom: 24px !important; z-index: 2147483647 !important;
                    font: 14px/1.5 system-ui, sans-serif; color: #f6f6fa; color-scheme: dark; }
                * { box-sizing: border-box; }
                [hidden] { display: none !important; }
                button { font: inherit; cursor: pointer; border: 1px solid #646478;
                    border-radius: 8px; padding: 9px 14px; background: #282835; color: #fff; }
                button:hover { background: #3d3d50; }
                button:focus-visible, textarea:focus-visible { outline: 3px solid #b8acff; outline-offset: 3px; }
                button:disabled { cursor: wait; opacity: .7; }
                #copy { display: block; margin-left: auto; background: #55439e;
                    box-shadow: 0 3px 16px #0006; }
                #panel { width: min(420px, calc(100vw - 32px)); margin-bottom: 12px;
                    padding: 16px; border: 1px solid #646478; border-radius: 12px;
                    background: #1c1c27; box-shadow: 0 6px 24px #0008;
                    max-height: calc(100vh - 110px); overflow: auto; }
                h2 { font: 600 16px/1.4 system-ui, sans-serif; margin: 0 0 8px; }
                p { margin: 0 0 12px; }
                textarea { display: block; width: 100%; height: min(240px, 40vh);
                    margin-bottom: 12px; padding: 10px; resize: vertical; max-height: 50vh;
                    background: #11111a; color: #f6f6fa; border: 1px solid #646478;
                    border-radius: 6px; font: 12px/1.5 monospace; }
                .actions { display: flex; gap: 8px; justify-content: flex-end; }
                #status { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); }
            </style>
            <section id="panel" role="dialog" aria-labelledby="title" hidden>
                <h2 id="title">RedditNSFW log</h2>
                <p>Clipboard access is unavailable. Copy the selected text (Ctrl+C / ⌘C), then paste it into chat.</p>
                <textarea id="text" aria-label="Diagnostic log" readonly spellcheck="false"></textarea>
                <div class="actions">
                    <button id="download" type="button">Download log</button>
                    <button id="close" type="button">Close</button>
                </div>
            </section>
            <button id="copy" type="button" title="Copy RedditNSFW diagnostics to paste into chat">Copy log</button>
            <span id="status" role="status" aria-live="polite"></span>`;
        const button = root.getElementById('copy');
        const panel = root.getElementById('panel');
        const text = root.getElementById('text');
        const status = root.getElementById('status');
        let feedbackTimer;

        const closePanel = () => {
            panel.hidden = true;
            button.focus();
        };
        root.getElementById('close').addEventListener('click', closePanel);
        root.addEventListener('keydown', (event) => {
            if (event.key === 'Escape' && !panel.hidden) {
                event.preventDefault();
                closePanel();
            }
        });
        root.getElementById('download').addEventListener('click', () => reporter.export());
        button.addEventListener('click', async () => {
            clearTimeout(feedbackTimer);
            button.disabled = true;
            button.textContent = 'Copying…';
            panel.hidden = true;
            reporter.record('reporter', 'copy-log', { page: location.href });
            try {
                // Call during the click to retain the browser's clipboard user activation.
                await navigator.clipboard.writeText(reporter.format());
                button.textContent = 'Copied!';
                status.textContent = 'Log copied. Paste it into chat.';
            } catch (err) {
                reporter.record('reporter', 'copy-log-failed', { error: err?.message || String(err) });
                text.value = reporter.format();
                panel.hidden = false;
                text.focus();
                text.select();
                button.textContent = 'Copy log';
                status.textContent = 'Copy the selected diagnostic log manually.';
            } finally {
                button.disabled = false;
            }
            feedbackTimer = setTimeout(() => { button.textContent = 'Copy log'; }, 2200);
        });
        return host;
    }

    function ensureLogControl() {
        if (!logControlHost) logControlHost = createLogControl(sharedLog);
        if (!logControlHost.isConnected) {
            (document.body || document.documentElement).appendChild(logControlHost);
            noteIntegrity('logControl');
        }
    }

    function recordDebug(event, details, scope = null) {
        const recorded = scope
            ? sharedLog.recordState('image-recreation', event, details, scope)
            : sharedLog.record('image-recreation', event, details);
        if (recorded) log(event, details);
        return recorded;
    }

    function nowMs() {
        return typeof performance === 'undefined' ? Date.now() : performance.now();
    }

    // Count work done synchronously by the existing integrity pass. Scheduling
    // and successful repairs are distinct, and neither proves what the user saw.
    const integrityWork = { passes: 0, active: 0, repairs: 0, actions: {} };
    let pollActions = null;

    function noteIntegrity(action) {
        if (pollActions) pollActions[action] = (pollActions[action] || 0) + 1;
    }

    function finishIntegrityPass() {
        const actions = pollActions;
        pollActions = null;
        integrityWork.passes++;
        if (!Object.keys(actions).length) return;
        integrityWork.active++;
        if (actions.logControl || actions.backdropStyle || actions.reveal || actions.retireLayer)
            integrityWork.repairs++;
        const totals = integrityWork.actions;
        for (const [action, count] of Object.entries(actions)) totals[action] = (totals[action] || 0) + count;
        recordDebug('integrity-actions', { ...scanMetrics.last, pass: integrityWork.passes,
            visibility: document.visibilityState, actions });
    }

    function measureScan(reason, work) {
        // Mutation batches can call scan() many times; measure the outer batch once.
        if (measuringScan) return work();
        const started = nowMs();
        const before = scanMetrics.processedContainers;
        measuringScan = true;
        if (reason === 'integrity') pollActions = {};
        try {
            return work();
        } finally {
            measuringScan = false;
            const durationMs = Math.round((nowMs() - started) * 100) / 100;
            scanMetrics.batches += 1;
            scanMetrics.totalMs += durationMs;
            scanMetrics.maxMs = Math.max(scanMetrics.maxMs, durationMs);
            const reasonMetrics = scanMetrics.byReason[reason] ||= { batches: 0, totalMs: 0, maxMs: 0 };
            reasonMetrics.batches += 1;
            reasonMetrics.totalMs = Math.round((reasonMetrics.totalMs + durationMs) * 100) / 100;
            reasonMetrics.maxMs = Math.max(reasonMetrics.maxMs, durationMs);
            scanMetrics.last = {
                reason,
                durationMs,
                processedContainers: scanMetrics.processedContainers - before
            };
            if (reason === 'integrity') {
                finishIntegrityPass();
                const cards = scanMetrics.last.processedContainers;
                reasonMetrics.lastCards = cards;
                reasonMetrics.maxCards = Math.max(reasonMetrics.maxCards || 0, cards);
                if (reasonMetrics.batches === 1 || reasonMetrics.batches % 20 === 0) {
                    recordDebug('session-sample', { ...scanMetrics.last, visibility: document.visibilityState,
                        scrollY: window.scrollY, ...sessionCounts() });
                }
            }
            if (durationMs >= CONFIG.debugSlowScanMs) {
                scanMetrics.slowBatches += 1;
                recordDebug('scan-slow', { ...scanMetrics.last, visibility: document.visibilityState });
            }
        }
    }

    function createPerformanceDiagnostics() {
        // Observe page-wide stalls separately from measured userscript work.
        // No DOM reads, extra interval, or idle animation-frame loop.
        const frames = { samples: 0, slowSamples: 0, maxGapMs: 0 };
        const timer = { samples: 0, slowSamples: 0, maxLagMs: 0 };
        let previousTick = null;
        let previousFrame = null;
        let lastScroll = -Infinity;
        let framePending = false;
        let started = false;
        const frameSupported = () => typeof requestAnimationFrame === 'function';
        const context = () => ({ scrollY: window.scrollY, page: location.href, lastScan: scanMetrics.last });
        const sampleFrame = () => {
            framePending = false;
            if (document.visibilityState === 'hidden') return;
            const current = nowMs();
            // A queued frame can resume after visibility changes and a fresh scroll.
            if (previousFrame === null) {
                if (!Number.isFinite(lastScroll)) return;
                previousFrame = lastScroll;
            }
            const gapMs = Math.round(current - previousFrame);
            frames.samples += 1;
            frames.maxGapMs = Math.max(frames.maxGapMs, gapMs);
            if (gapMs >= CONFIG.debugFrameGapMs) {
                frames.slowSamples += 1;
                recordDebug('scroll-frame-gap', { gapMs, ...context() });
            }
            if (current - lastScroll < 250) {
                previousFrame = current;
                framePending = true;
                requestAnimationFrame(sampleFrame);
            } else {
                previousFrame = null;
            }
        };
        return {
            start() {
                if (started) return;
                started = true;
                previousTick = nowMs();
                window.addEventListener('scroll', () => {
                    if (document.visibilityState === 'hidden' || !frameSupported()) return;
                    lastScroll = nowMs();
                    if (!framePending) {
                        previousFrame = lastScroll;
                        framePending = true;
                        requestAnimationFrame(sampleFrame);
                    }
                }, { passive: true });
                document.addEventListener('visibilitychange', () => {
                    previousTick = nowMs();
                    recordDebug('page-visibility', { visibility: document.visibilityState, page: location.href });
                    previousFrame = null;
                    lastScroll = -Infinity;
                });
            },
            sampleTimer() {
                const current = nowMs();
                if (previousTick !== null && document.visibilityState !== 'hidden') {
                    const lagMs = Math.max(0, Math.round(current - previousTick - INTEGRITY_INTERVAL_MS));
                    timer.samples += 1;
                    timer.maxLagMs = Math.max(timer.maxLagMs, lagMs);
                    if (lagMs >= CONFIG.debugTimerLagMs) {
                        timer.slowSamples += 1;
                        recordDebug('page-timer-lag', { lagMs, ...context() });
                    }
                }
                previousTick = current;
            },
            snapshot() {
                return { started, frameSupported: frameSupported(), frames: { ...frames }, timer: { ...timer } };
            }
        };
    }

    function collectMediaDiagnostics(containers) {
        const resourceCache = new Map();
        // Read render boxes only on export, and prioritize the posts near the viewport.
        const posts = [...containers].map((blur) => {
            const host = getOverlayHost(blur);
            const rect = (host || blur).getBoundingClientRect();
            return { blur, host, inViewport: rect.width > 0 && rect.height > 0 && rect.bottom > 0 && rect.top < window.innerHeight };
        });
        posts.sort((a, b) => Number(b.inViewport) - Number(a.inViewport));
        return {
            totalContainers: posts.length,
            posts: posts.map(({ blur, host, inViewport }) => {
                const owner = findNativeMediaOwner(host, blur, false);
                return {
                    normalizedPostUrl: normalizePostHref(resolvePostHref(blur, host)),
                    inViewport,
                    hasBlurredAttribute: blur.hasAttribute('blurred'),
                    blurredProperty: typeof blur.blurred === 'undefined' ? null : blur.blurred,
                    blockers: collectFallbackBlockers(host, blur, owner),
                    nativeOwner: describeNativeOwner(owner, true),
                    embed: inspectNativeEmbed(host, blur, owner),
                    inlinePlayback: describeInlinePlayback(inlinePlayback.get(host)),
                    nativeImages: collectNativeImageDiagnostics(host, true, resourceCache),
                    fallbackVideo: describeNativeOwner({ node: host?.querySelector('.tm-unblur-media-layer video'), reason: 'fallback-video' }, true)
                };
            })
        };
    }

    function sessionCounts() {
        return {
            events: sharedLog.entries.length, uniquePayloads: sharedLog.payloads.size,
            uniquePayloadChars: sharedLog.uniquePayloadChars, cachedPosts: mediaCache.size,
            metadataCooldowns: metadataCooldowns.size, tracedImageSources: imageRolesBySource.size,
            installedLayers: installedHosts.size, inlineTargets: inlinePlayback.size,
            ...resourceTimingDiagnostics.counts()
        };
    }

    function collectPageSnapshot() {
        resourceTimingDiagnostics.flush();
        const containers = document.querySelectorAll('shreddit-blurred-container[reason="nsfw"]');
        return {
            version: SCRIPT_VERSION,
            config: { ...CONFIG },
            page: location.href,
            lastUrl,
            readyState: document.readyState,
            timingClock: { timeOriginMs: typeof performance === 'undefined' ? null : performance.timeOrigin ?? null, nowMs: Math.round(nowMs()) },
            viewport: { width: window.innerWidth, height: window.innerHeight, scrollY: window.scrollY },
            cachedPosts: mediaCache.size,
            deferredFallbacks: viewportFallback.size(),
            matchingContainers: containers.length,
            fallbackLayers: document.querySelectorAll('.tm-unblur-media-layer').length,
            overlays: document.querySelectorAll('.tm-nsfw-overlay').length,
            scanTiming: {
                ...scanMetrics,
                totalMs: Math.round(scanMetrics.totalMs * 100) / 100,
                averageMs: scanMetrics.batches ? Math.round(scanMetrics.totalMs / scanMetrics.batches * 100) / 100 : 0
            },
            pagePerformance: performanceDiagnostics.snapshot(),
            resourceTiming: resourceTimingDiagnostics.snapshot(),
            nativePreloading: nativeImagePreloader.snapshot(),
            integrityWork: { ...integrityWork, actions: { ...integrityWork.actions } },
            mediaDiagnostics: collectMediaDiagnostics(containers),
            ...collectBackgroundRequests(),
            sessionCounts: sessionCounts()
        };
    }

    function exportCombinedLog() {
        return sharedLog.export();
    }

    sharedLog.registerSource('image-recreation', collectPageSnapshot);
    window.redditImageRecreationExportLog = exportCombinedLog;

    function log(...args) {
        if (CONFIG.debugConsole) console.log('[Reddit External Unblur]', ...args);
    }

    function getReason(el) {
        return String(el?.getAttribute('reason') || '').trim().toLowerCase();
    }

    function shouldHandleReason(reason) {
        return reason === 'nsfw';
    }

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

    function unblurElement(blurContainer, host) {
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

    function isDirectImageUrl(url) {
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

    function isExternalPreviewUrl(url) {
        if (!url || typeof url !== 'string') return false;

        try {
            const u = new URL(decodeHtml(url), location.origin);
            return u.hostname === 'external-preview.redd.it';
        } catch {
            return false;
        }
    }

    function isPreviewImageUrl(url) {
        if (!url || typeof url !== 'string') return false;

        try {
            const u = new URL(decodeHtml(url), location.origin);
            return u.hostname === 'preview.redd.it' || u.hostname === 'cf.preview.redd.it' || u.hostname === 'external-preview.redd.it';
        } catch {
            return false;
        }
    }

    function normalizePostHref(postHref) {
        if (!postHref || typeof postHref !== 'string') return null;

        try {
            const postUrl = new URL(postHref, location.origin);
            const parts = postUrl.pathname.split('/').filter(Boolean);
            const commentsIndex = parts.indexOf('comments');
            if (commentsIndex >= 0 && parts.length >= commentsIndex + 2) {
                postUrl.pathname = `/${parts.slice(0, commentsIndex + 2).join('/')}/`;
            }
            postUrl.search = '';
            postUrl.hash = '';
            return postUrl.toString();
        } catch (err) {
            recordDebug('normalize-post-href-failed', { postHref, error: err?.message || String(err) });
            return null;
        }
    }

    const metadataCooldowns = new Map();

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

    async function fetchPostData(postHref, lookup = {}) {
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

    function extractImageMediaFromPost(post) {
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

    function selectDisplayImageSource(media, layout) {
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

    function snapshotHostViewport(host) {
        if (!host) return null;
        const box = host.getBoundingClientRect();
        return {
            connected: host.isConnected,
            intersectsViewport: host.isConnected && box.width > 0 && box.height > 0 &&
                box.bottom > 0 && box.top < window.innerHeight &&
                box.right > 0 && box.left < window.innerWidth,
            top: Math.round(box.top), bottom: Math.round(box.bottom),
            scrollY: Math.round(window.scrollY), visibility: document.visibilityState
        };
    }

    function snapshotElementVisualState(node) {
        if (!(node instanceof Element)) return null;
        const style = getComputedStyle(node);
        const box = node.getBoundingClientRect();
        return {
            tag: String(node.tagName || node.tag || '').toLowerCase(),
            backgroundImage: style.backgroundImage || 'none',
            filter: style.filter || 'none',
            backdropFilter: style.backdropFilter || style.webkitBackdropFilter || 'none',
            display: style.display || null,
            visibility: style.visibility || null,
            opacity: style.opacity || null,
            renderedBox: { width: Math.round(box.width), height: Math.round(box.height) },
            viewport: snapshotHostViewport(node)
        };
    }

    async function preloadFallbackImage(media, layout, canContinue, normalizedPostUrl, host) {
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

    function buildRankedVideoSources(...rawSources) {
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

    function resolveMediaFromPost(post) {
        return extractGalleryMediaFromPost(post) || extractVideoMediaFromPost(post) || extractImageMediaFromPost(post);
    }

    function getOverlayHost(blurContainer) {
        if (!(blurContainer instanceof Element)) return null;

        return (
            blurContainer.closest('[slot="post-media-container"]') ||
            blurContainer.parentElement
        );
    }

    function extractPostIdToken(value) {
        if (!value) return null;

        const text = String(value);
        const fullnameMatch = text.match(/\bt3_([a-z0-9]+)\b/i);
        if (fullnameMatch) {
            return fullnameMatch[1].toLowerCase();
        }

        const commentsMatch = text.match(/\/comments\/([a-z0-9]+)(?:\/|$)/i);
        if (commentsMatch) {
            return commentsMatch[1].toLowerCase();
        }

        return null;
    }

    function collectPostIdToken(blurContainer, host) {
        const candidates = [];

        if (blurContainer instanceof Element) {
            candidates.push(
                blurContainer.id,
                blurContainer.getAttribute('id'),
                blurContainer.getAttribute('for'),
                blurContainer.getAttribute('aria-controls')
            );
        }

        if (host instanceof Element) {
            candidates.push(
                host.id,
                host.getAttribute('id'),
                host.getAttribute('for'),
                host.getAttribute('aria-controls')
            );

            const scopedIdNode = host.querySelector('[id^="t3_"]');
            if (scopedIdNode instanceof Element) {
                candidates.push(scopedIdNode.id, scopedIdNode.getAttribute('id'));
            }
        }

        let cursor = host instanceof Element ? host : blurContainer;
        while (cursor instanceof Element) {
            candidates.push(
                cursor.id,
                cursor.getAttribute('id'),
                cursor.getAttribute('for'),
                cursor.getAttribute('aria-controls')
            );
            cursor = cursor.parentElement;
        }

        for (const value of candidates) {
            const token = extractPostIdToken(value);
            if (token) {
                return token;
            }
        }

        return null;
    }

    function resolvePostHref(blurContainer, host) {
        const postIdToken = collectPostIdToken(blurContainer, host);
        const scopeCandidates = [
            blurContainer,
            host,
            host?.parentElement,
            host?.closest('article'),
            host?.closest('shreddit-post'),
            host?.closest('faceplate-tracker'),
            host?.closest('[id^="t3_"]'),
            document
        ].filter(Boolean);

        for (const scope of scopeCandidates) {
            const found = scope.querySelectorAll?.('a[href*="/comments/"]');
            if (!found?.length) continue;
            // A reconstructed image links back to the old post even after Reddit reuses the card.
            const anchors = [...found].filter(anchor => !anchor.closest('.tm-unblur-media-layer'));

            if (postIdToken) {
                for (const anchor of anchors) {
                    const href = anchor.getAttribute('href');
                    if (extractPostIdToken(href) === postIdToken) {
                        return normalizePostHref(href) || href;
                    }
                }
            }

            if (!postIdToken && anchors.length === 1) {
                const href = anchors[0].getAttribute('href');
                return normalizePostHref(href) || href;
            }
        }

        if (location.pathname.includes('/comments/')) {
            if (!postIdToken || extractPostIdToken(location.pathname) === postIdToken) {
                return normalizePostHref(location.href) || location.href;
            }
        }

        return null;
    }

    function forceRelative(host) {
        if (getComputedStyle(host).position === 'static') {
            positionedHosts.set(host, host.style.position || '');
            host.style.position = 'relative';
        }
    }

    function restorePosition(host) {
        if (!positionedHosts.has(host) || installedHosts.has(host) || inlinePlayback.get(host)?.layer) return;
        if (host.style.position === 'relative') host.style.position = positionedHosts.get(host);
        positionedHosts.delete(host);
    }

    function pruneReplacements() {
        // The wrapper may have disappeared entirely, so discovery cannot own teardown.
        for (const host of installedHosts) {
            const target = customTargets.get(host);
            const blur = target?.blur;
            if (!host.isConnected || !blur?.isConnected || getOverlayHost(blur) !== host ||
                !shouldHandleReason(getReason(blur)) || target.layer?.parentElement !== host) {
                recordDebug('fallback-retired', { normalizedPostUrl: target?.url, reason: 'lost-target-or-layer' });
                removeCustomLayer(host);
            }
        }
        for (const [host, state] of inlinePlayback) {
            if (!playbackTargetConnected(host, state)) retireInlinePlayback(host, 'detached');
        }
    }

    function removeCustomLayer(host) {
        if (!(host instanceof Element)) return;
        const target = customTargets.get(host);
        target?.layer?.remove();
        host.querySelectorAll(':scope > .tm-unblur-media-layer').forEach(el => el.remove());
        if (installedHosts.delete(host)) noteIntegrity('retireLayer');
        restorePosition(host);
        if (host.dataset.tmFallbackMinHeightApplied === '1') {
            if (!target?.appliedHeight || host.style.minHeight === target.appliedHeight) {
                host.style.minHeight = host.dataset.tmFallbackPrevMinHeight || '';
            }
            delete host.dataset.tmFallbackMinHeightApplied;
            delete host.dataset.tmFallbackPrevMinHeight;
        }
        delete host.dataset.tmMediaBuilt;
        customTargets.delete(host);
    }

    function reconcileCustomLayer(host, blur, normalizedPostUrl) {
        const target = customTargets.get(host);
        if (!target && host.dataset.tmMediaBuilt !== '1') return;
        const changed = target && (target.blur !== blur || target.url !== normalizedPostUrl);
        if (!changed && target && !target.layer) return;
        const layer = host.querySelector(':scope > .tm-unblur-media-layer');
        if (!changed && layer && (!target || target.layer === layer)) return;
        recordDebug(changed ? 'fallback-target-changed' : 'fallback-layer-lost', {
            normalizedPostUrl, previousPostUrl: target?.url ?? null,
            layer: target?.phase || 'media', currentUrl: location.href
        });
        removeCustomLayer(host);
    }

    function hasNativeRevealControl(host) {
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

    function hiddenStyle(style) {
        return style.display === 'none' || style.visibility === 'hidden' ||
            style.visibility === 'collapse' || Number(style.opacity) === 0 || style.contentVisibility === 'hidden';
    }

    function isVisibleNativeMedia(node) {
        if (!node.isConnected) return false;
        const rect = node.getBoundingClientRect();
        if (rect.width <= 0 || rect.height <= 0) return false;
        // Follow slots and shadow hosts as well as ordinary parents.
        let current = node;
        while (current instanceof Element) {
            if (hiddenStyle(getComputedStyle(current))) return false;
            current = current.assignedSlot || current.parentElement || current.getRootNode()?.host;
        }
        return true;
    }


    // Hide only Reddit's marked backdrop. Keep its box and the native image sources intact.
    let backdropStyle;
    function ensureBackdropStyle() {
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

    function isBackdrop(node) {
        return String(node.className || '').split(/\s+/).includes('post-background-image-filter');
    }

    function nativeImageCandidateState(node, blurContainer) {
        if (!(node instanceof Element)) return { candidate: false, reason: 'not-image-element' };
        if (node.closest('.tm-unblur-media-layer')) return { candidate: false, reason: 'fallback-layer' };
        const src = node.currentSrc || node.getAttribute('src') || '';
        const loweredSrc = src.toLowerCase();
        const sourceBlurred = loweredSrc.includes('blur=');
        const className = node.className || '';
        const alt = (node.getAttribute('alt') || '').trim();
        const role = (node.getAttribute('role') || '').toLowerCase();

        if (isBackdrop(node) || role === 'presentation') {
            return { candidate: false, reason: 'decorative-or-background-image' };
        }

        if (sourceBlurred) return { candidate: false, reason: 'blurred-source' };
        if (!src) return { candidate: false, reason: 'missing-source' };
        if (className.includes('media-lightbox-img')) return { candidate: true, reason: 'media-lightbox-image' };

        if (node.closest('gallery-carousel, shreddit-gallery-carousel, faceplate-carousel, figure')) {
            return { candidate: true, reason: 'gallery-or-figure-image' };
        }

        if (alt) return { candidate: true, reason: 'described-image' };

        if (!(blurContainer instanceof Element) || !blurContainer.contains(node)) {
            return { candidate: true, reason: 'outside-blur-container' };
        }

        if (isDirectImageUrl(src) || isPreviewImageUrl(src)) {
            return { candidate: true, reason: 'reddit-media-source' };
        }

        return { candidate: false, reason: 'unidentified-image-inside-blur-container' };
    }

    // Clip to the media box and nested scrollports, never to the page viewport.
    // Nearby offscreen cards must retain ownership and remain eligible for preloading.
    function inspectPicture(node, host, blurContainer, { detailed = false, renderPath } = {}) {
        const candidate = nativeImageCandidateState(node, blurContainer);
        if (!candidate.candidate && !detailed) {
            return { candidate, usable: false, rejection: candidate.reason };
        }
        const box = node.getBoundingClientRect();
        let { left, right, top, bottom } = box;
        let clipped = false;
        const clips = value => /^(hidden|clip|scroll|auto)$/.test(value);
        const intersect = (bounds, x, y) => {
            if (x && Number.isFinite(bounds.left) && Number.isFinite(bounds.right)) {
                left = Math.max(left, bounds.left);
                right = Math.min(right, bounds.right);
            }
            if (y && Number.isFinite(bounds.top) && Number.isFinite(bounds.bottom)) {
                top = Math.max(top, bounds.top);
                bottom = Math.min(bottom, bounds.bottom);
            }
            clipped = right <= left || bottom <= top;
        };
        if (host) intersect(host.getBoundingClientRect(), true, true);
        const blurFilters = [];
        let inCard = Boolean(host);
        let visible = node.isConnected && box.width > 0 && box.height > 0;
        for (let current = node; current instanceof Element;
            current = current.assignedSlot || current.parentElement || current.getRootNode()?.host) {
            const style = getComputedStyle(current);
            if (hiddenStyle(style)) visible = false;
            if (inCard && renderPath) renderPath.push({
                tag: String(current.tagName || current.tag || '').toLowerCase(),
                className: typeof current.className === 'string' ? current.className : '',
                display: style.display || null,
                visibility: style.visibility || null,
                opacity: style.opacity || null,
                filter: style.filter || null,
                backdropFilter: style.backdropFilter || style.webkitBackdropFilter || null,
                clipPath: style.clipPath || null,
                overflow: style.overflow || null
            });
            if (current === host) inCard = false;
            if (current !== node && inCard) {
                const x = clips(style.overflowX || style.overflow);
                const y = clips(style.overflowY || style.overflow);
                if (x || y) intersect(current.getBoundingClientRect(), x, y);
            }
            const filter = style.filter || 'none';
            const backdropFilter = style.backdropFilter || style.webkitBackdropFilter || 'none';
            if (/\bblur\s*\(/i.test(filter) || /\bblur\s*\(/i.test(backdropFilter)) {
                blurFilters.push({ tag: String(current.tagName || current.tag || '').toLowerCase(), filter, backdropFilter });
            }
        }
        const complete = node.complete === true && node.naturalWidth > 0 && node.naturalHeight > 0;
        const rejection = !candidate.candidate ? candidate.reason : !visible ? 'hidden' :
            clipped ? 'clipped' : blurFilters.length ? 'blur-filter' : !complete ? 'unfinished' : null;
        return { candidate, blurFilters, clipped, visible: visible && !clipped, rejection, usable: !rejection };
    }

    function describeNativeImageRenderState(node, host, blurContainer) {
        const source = node.currentSrc || node.getAttribute('src') || null;
        const renderPath = [];
        const { candidate, blurFilters, visible, clipped, rejection, usable } =
            inspectPicture(node, host, blurContainer, { detailed: true, renderPath });
        const box = node.getBoundingClientRect();
        const imageViewport = snapshotHostViewport(node);
        return {
            candidate: candidate.candidate,
            candidateReason: candidate.reason,
            sourceBlurred: String(source || '').toLowerCase().includes('blur='),
            alt: (node.getAttribute('alt') || '').trim() || null,
            role: node.getAttribute('role') || null,
            objectFit: getComputedStyle(node).objectFit || null,
            complete: node.complete ?? null,
            naturalWidth: node.naturalWidth ?? null,
            naturalHeight: node.naturalHeight ?? null,
            visible,
            intersectsViewport: imageViewport?.intersectsViewport ?? null,
            usable, clipped, rejection,
            renderedBox: { width: Math.round(box.width), height: Math.round(box.height) },
            imageViewport,
            blurFilters,
            renderPath
        };
    }

    function findPendingNativeImage(host, blurContainer) {
        if (!(host instanceof Element)) return null;
        for (const node of host.querySelectorAll('img')) {
            const src = node.currentSrc || node.getAttribute('src') || '';
            if (node.complete !== false || !src || src.toLowerCase().includes('blur=') ||
                node.closest('.tm-unblur-media-layer')) continue;
            if (inspectPicture(node, host, blurContainer).rejection === 'unfinished') return node;
        }
        return null;
    }

    function getNativeMediaHost(node) {
        return node.closest('[slot="post-media-container"]') || node.closest('shreddit-blurred-container')?.parentElement;
    }

    function createNativeImagePreloader() {
        const targets = new Map();
        let observer = null;
        let promotions = 0;
        const promote = (blur, host) => {
            const box = host.getBoundingClientRect();
            const margin = CONFIG.nativeImagePreloadMarginPx;
            if (![box.top, box.bottom, box.left, box.right, window.innerHeight].every(Number.isFinite) ||
                box.width <= 0 || box.height <= 0 || box.bottom < -margin || box.top > window.innerHeight + margin ||
                host.querySelector('video, iframe, shreddit-player')) return;
            for (const image of host.querySelectorAll('img')) {
                const src = image.currentSrc || image.getAttribute('src') || '';
                if (image.complete !== false || image.getAttribute('loading') !== 'lazy' || !src ||
                    inspectPicture(image, host, blur).rejection !== 'unfinished') continue;
                image.setAttribute('loading', 'eager');
                promotions += 1;
                noteIntegrity('promoteImage');
                recordDebug('native-image-preload', {
                    normalizedPostUrl: resolvePostHref(blur, host), ...observeNativeImageSource(image, src),
                    loadingBefore: 'lazy', loadingAfter: 'eager', viewport: snapshotHostViewport(host)
                });
            }
        };
        const visit = (blur, host) => {
            if (!CONFIG.preloadNativeImages || !(host instanceof Element) || !(blur instanceof Element) ||
                !host.isConnected || !blur.isConnected || getOverlayHost(blur) !== host) return;
            if (!targets.has(host) && typeof IntersectionObserver === 'function') {
                if (!observer) observer = new IntersectionObserver(entries => measureScan('native-image-preload', () => {
                    for (const entry of entries) {
                        const current = targets.get(entry.target);
                        if (entry.isIntersecting && CONFIG.preloadNativeImages && current?.isConnected && entry.target.isConnected &&
                            getOverlayHost(current) === entry.target) promote(current, entry.target);
                    }
                }), { rootMargin: `${CONFIG.nativeImagePreloadMarginPx}px 0px`, threshold: 0 });
                observer.observe(host);
            }
            targets.set(host, blur);
            promote(blur, host);
        };
        return {
            visit,
            visitForNode(node) {
                const host = getNativeMediaHost(node);
                const blur = host?.querySelector('shreddit-blurred-container[reason="nsfw"]');
                if (blur) visit(blur, host);
            },
            prune() {
                for (const [host, blur] of targets) {
                    if (!host.isConnected || !blur.isConnected || getOverlayHost(blur) !== host) {
                        observer?.unobserve(host); targets.delete(host);
                    }
                }
            },
            snapshot() { return { enabled: CONFIG.preloadNativeImages, observerSupported: typeof IntersectionObserver === 'function',
                trackedHosts: targets.size, promotions }; }
        };
    }

    function samePostLightbox(postUrl) {
        const postId = extractPostIdToken(postUrl);
        return Boolean(postId && location.href.endsWith('#lightbox') && extractPostIdToken(location.pathname) === postId);
    }

    // Only a currently visible foreground image can take ownership outside the feed card.
    // The URL and previous image identify where to look, never a reason to wait on their own.
    function findExternalImageOwner(host, blur) {
        const previous = lastNativeImageResolutions.get(host);
        if (!previous && !location.href.endsWith('#lightbox')) return null;
        const postUrl = resolvePostHref(blur, host);
        if (!postUrl) return null;
        const lightbox = samePostLightbox(postUrl);
        const known = previous?.normalizedPostUrl === normalizePostHref(postUrl) ? previous : null;
        if (!lightbox && !known) return null;
        const rect = host.getBoundingClientRect();
        const matches = (image, viewer) => {
            if (host.contains(image) || !image.isConnected) return false;
            const src = image.currentSrc || image.getAttribute('src');
            if (!src || /blur=/i.test(src) || (!viewer && src !== known?.src)) return false;
            const otherHost = getNativeMediaHost(image);
            if (otherHost && otherHost !== host) return false;
            const post = image.closest('shreddit-post, article');
            const id = post && collectPostIdToken(null, post);
            if (id && id !== extractPostIdToken(postUrl)) return false;
            if (!snapshotHostViewport(image).intersectsViewport || !inspectPicture(image, null, blur).usable) return false;
            const box = image.getBoundingClientRect();
            return viewer || (box.right > rect.left && box.left < rect.right && box.bottom > rect.top && box.top < rect.bottom);
        };
        if (lightbox) {
            for (const image of document.querySelectorAll('zoomable-img img, .lightboxed-content img, dialog[open] img.media-lightbox-img')) {
                if (matches(image, true)) return { node: image, reason: 'same-post-lightbox' };
            }
        }
        if (known && !known.invalidationReason) {
            if (matches(known.image, false)) return { node: known.image, reason: 'moved-native-image' };
            const post = host.closest('shreddit-post, article');
            for (const image of post?.querySelectorAll('img') || []) {
                if (matches(image, false)) return { node: image, reason: 'visible-post-image-copy' };
            }
        }
        return null;
    }

    function findNativeMediaOwner(host, blurContainer, remember = true) {
        if (!(host instanceof Element)) return null;

        // Reserve native playback before it has loaded. Replacing a loading player
        // with its JSON preview can cover the actual stream and prevent playback.
        const players = host.querySelectorAll('video, iframe, embed, object, shreddit-embed, shreddit-async-loader');
        for (const player of players) {
            if (player.closest('.tm-unblur-media-layer')) continue;
            if (player.matches('video, iframe')) {
                return { node: player, reason: player.matches('video') ? 'native-video-present' : 'native-iframe-present' };
            }
            if (player.closest('[slot="revealed"]')) return { node: player, reason: 'revealed-embed-present' };
        }

        // All players were considered above. Picture eligibility also drives diagnostics.
        for (const node of host.querySelectorAll('img')) {
            if (!node.complete || !inspectPicture(node, host, blurContainer).usable) continue;
            if (remember) rememberNativeImageResolution(host, blurContainer, node);
            return { node, reason: 'visible-loaded-image' };
        }

        return findExternalImageOwner(host, blurContainer);
    }

    function rememberNativeImageResolution(host, blurContainer, image) {
        if (!(host instanceof Element) || !(blurContainer instanceof Element) || !(image instanceof Element)) return null;
        const normalizedPostUrl = normalizePostHref(resolvePostHref(blurContainer, host));
        const src = image.currentSrc || image.getAttribute('src') || null;
        if (!normalizedPostUrl || !src) return null;
        const observation = observeNativeImageSource(image, src);
        const resolution = {
            normalizedPostUrl, src, imageId: observation.imageId, image,
            seenAtMs: nowMs()
        };
        lastNativeImageResolutions.set(host, resolution);
        return resolution;
    }

    function describeLastNativeImageResolution(host, postHref) {
        if (!(host instanceof Element)) return null;
        const resolution = lastNativeImageResolutions.get(host);
        if (!resolution) return null;
        const normalizedPostUrl = normalizePostHref(postHref) || postHref;
        if (!normalizedPostUrl || normalizedPostUrl !== resolution.normalizedPostUrl) return null;
        const image = resolution.image;
        const imageConnected = Boolean(image?.isConnected);
        const imageBox = imageConnected ? image.getBoundingClientRect() : null;
        const currentSrc = image ? image.currentSrc || image.getAttribute('src') || null : null;
        const now = nowMs();
        return {
            imageId: resolution.imageId,
            src: resolution.src,
            lastUsableAtMs: Math.round(resolution.seenAtMs),
            ageSinceLastUsableMs: Math.max(0, Math.round(now - resolution.seenAtMs)),
            imageConnected,
            imageInHost: imageConnected && (image === host || host.contains(image)),
            samePostLightbox: samePostLightbox(normalizedPostUrl),
            viewport: imageConnected ? snapshotHostViewport(image) : null,
            sourceMatches: currentSrc === resolution.src,
            currentSrc,
            complete: image?.complete ?? null,
            naturalWidth: image?.naturalWidth ?? null,
            naturalHeight: image?.naturalHeight ?? null,
            visibleNow: imageConnected ? isVisibleNativeMedia(image) : false,
            renderedBox: imageBox
                ? { width: Math.round(imageBox.width), height: Math.round(imageBox.height) }
                : null,
            invalidationReason: resolution.invalidationReason || null,
            invalidatedAtMs: Number.isFinite(resolution.invalidatedAtMs)
                ? Math.round(resolution.invalidatedAtMs)
                : null,
            invalidationSource: resolution.invalidationSource || null
        };
    }

    function invalidateNativeImageResolution(host, postHref, image) {
        if (!(host instanceof Element)) return false;
        const resolution = lastNativeImageResolutions.get(host);
        const normalizedPostUrl = normalizePostHref(postHref) || postHref;
        if (!resolution || resolution.image !== image ||
            (normalizedPostUrl && resolution.normalizedPostUrl !== normalizedPostUrl)) return false;
        resolution.invalidationReason = 'native-image-error';
        resolution.invalidatedAtMs = nowMs();
        resolution.invalidationSource = image.currentSrc || image.getAttribute('src') || null;
        return true;
    }

    function hasNativeResolvedMedia(host, blurContainer) {
        return Boolean(findNativeMediaOwner(host, blurContainer));
    }

    function describeNativeOwner(owner, includeProgress = false) {
        const node = owner?.node;
        if (!(node instanceof Element)) return null;
        const state = {
            tag: String(node.tagName || node.tag || '').toLowerCase(),
            reason: owner.reason,
            src: node.currentSrc || node.getAttribute('src') || node.src || null
        };
        if (node.matches('video')) {
            Object.assign(state, {
                readyState: node.readyState ?? null,
                networkState: node.networkState ?? null,
                paused: node.paused ?? null,
                ended: node.ended ?? null,
                error: node.error ? { code: node.error.code, message: node.error.message || null } : null
            });
            // Playback progress changes constantly; sample it only when the user copies a log.
            if (includeProgress) state.currentTime = Math.round((node.currentTime || 0) * 100) / 100;
        } else if (node.matches('img')) {
            Object.assign(state, { complete: node.complete, naturalWidth: node.naturalWidth, naturalHeight: node.naturalHeight });
        } else {
            state.playbackState = 'not-inspected';
        }
        if (includeProgress) {
            state.visible = isVisibleNativeMedia(node);
            const rect = node.getBoundingClientRect();
            state.renderedBox = { width: Math.round(rect.width), height: Math.round(rect.height) };
        }
        return state;
    }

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

    function inspectNativeEmbed(host, blur, owner) {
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

    // Only the canonical provider address is reused. Never transplant Reddit's HTML.
    function redgifsFrameUrl(node) {
        for (const name of node.getAttributeNames?.() || []) {
            if (!/html|embed/i.test(name)) continue;
            const html = node.getAttribute(name) || '';
            const match = html.match(/<iframe\b[^>]*?\ssrc\s*=\s*["']https:\/\/(?:www\.)?redgifs\.com\/ifr\/([a-z0-9-]+)\/?(?:\?[^"'<>]*)?["']/i);
            if (match) return 'https://www.redgifs.com/ifr/' + match[1];
        }
        return null;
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
            if (!item.configuredFrame || item.children || item.shadowContent?.directChildren !== 0 ||
                nodes.some(s => s.tag === 'shreddit-player')) return null;
            const node = [...host.querySelectorAll('shreddit-embed')].find(el => embedNodeIds.get(el) === item.nodeId);
            if (!node || node.shadowRoot?.textContent?.trim()) return null;
            const url = redgifsFrameUrl(node);
            item.recognizedRedgifsFrame = Boolean(url);
            if (url) return { ...identity, reason: 'empty-redgifs-frame', nativeRoot: node.shadowRoot, url };
        } else if (failedGifPreview(item)) {
            const url = originalGifUrl(item.src);
            if (url) return { ...identity, reason: 'failed-gif-preview', url };
        }
        return null;
    }

    // A separate shadow tree keeps the substitute out of native player and image queries.
    // Only confirmed, visible failures enter the map. The integrity pass retires detached hosts.
    const inlinePlayback = new Map();

    function describeInlinePlayback(state) {
        if (!state) return null;
        return { reason: state.reason, nodeId: state.nodeId, phase: state.phase };
    }

    function logInlinePlayback(state, phase, cause) {
        state.phase = phase;
        recordDebug('inline-playback', {
            normalizedPostUrl: state.postUrl, ...describeInlinePlayback(state), cause,
            elapsedMs: Math.round(nowMs() - state.since)
        });
    }

    function releaseInlineLayer(state) {
        clearTimeout(state.timer);
        state.observer?.disconnect();
        state.layer?.remove();
        state.observer = state.layer = null;
        restorePosition(state.host);
    }

    function retireInlinePlayback(host, cause) {
        const state = inlinePlayback.get(host);
        if (!state) return;
        inlinePlayback.delete(host);
        if (state.layer) noteIntegrity('retireLayer');
        releaseInlineLayer(state);
        logInlinePlayback(state, 'retired', cause);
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

    function checkInlineTarget(host, state) {
        if (inlinePlayback.get(host) !== state) return false;
        const { blur, postUrl } = state;
        if (playbackTargetConnected(host, state) && normalizePostHref(resolvePostHref(blur, host)) === postUrl) {
            const owner = findNativeMediaOwner(host, blur);
            const sample = inspectNativeEmbed(host, blur, owner);
            if (samePlaybackIssue(state, playbackIssue(host, sample, postUrl), blur, postUrl)) return true;
        }
        retireInlinePlayback(host, 'target-or-native-state-changed');
        return false;
    }

    function mountInlinePlayback(host, state) {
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
        logInlinePlayback(state, 'loading');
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
        if (frame && typeof MutationObserver === 'function') {
            state.observer = new MutationObserver(() => measureScan('inline-playback', () => checkInlineTarget(host, state)));
            state.observer.observe(state.nativeRoot, { childList: true });
        }
        forceRelative(host);
        media.src = state.url;
        root.appendChild(media);
        host.appendChild(layer);
    }

    function refreshInlinePlayback(host, blur, postUrl, sample) {
        const issue = playbackIssue(host, sample, postUrl);
        let state = inlinePlayback.get(host);
        if (!samePlaybackIssue(state, issue, blur, postUrl) || !playbackTargetConnected(host, state)) {
            retireInlinePlayback(host, 'issue-changed-or-layer-lost');
            if (!issue) return null;
            state = { ...issue, host, blur, postUrl, since: nowMs(), phase: 'waiting' };
            inlinePlayback.set(host, state);
        }
        if (state.phase === 'waiting' && nowMs() - state.since >= CONFIG.fallbackDelayMs &&
            checkInlineTarget(host, state)) {
            try {
                mountInlinePlayback(host, state);
            } catch (error) {
                releaseInlineLayer(state);
                logInlinePlayback(state, 'failed', error?.name || 'mount-error');
            }
        }
        return describeInlinePlayback(inlinePlayback.get(host));
    }

    function describeResourceTiming(resource) {
        return {
            startTimeMs: resource.startTime, durationMs: resource.duration, responseEndMs: resource.responseEnd,
            requestStartMs: resource.requestStart, responseStartMs: resource.responseStart,
            transferSize: resource.transferSize, decodedBodySize: resource.decodedBodySize,
            initiatorType: resource.initiatorType
        };
    }

    function createResourceTimingDiagnostics() {
        // The browser's resource timeline can fill before a long feed reaches these
        // images. Observe completions without changing its buffer or querying DOM.
        const imagesBySource = new Map();
        let observer = null;
        let started = false;
        let startedAtMs = null;
        let error = null;
        let imageEntries = 0;
        let bufferFullEvents = 0;
        const observerSupported = () => typeof PerformanceObserver === 'function' &&
            (!PerformanceObserver.supportedEntryTypes || PerformanceObserver.supportedEntryTypes.includes('resource'));
        const retain = resources => measureScan('resource-timing', () => {
            for (const resource of resources) {
                if (resource.initiatorType !== 'img') continue;
                const timing = describeResourceTiming(resource);
                if (!imagesBySource.has(resource.name)) imagesBySource.set(resource.name, []);
                imagesBySource.get(resource.name).push(timing);
                imageEntries += 1;
                recordDebug('image-resource-timing', { src: resource.name, ...timing });
            }
        });
        return {
            start() {
                if (started) return;
                started = true;
                startedAtMs = Math.round(nowMs());
                if (observerSupported()) {
                    try {
                        observer = new PerformanceObserver(list => retain(list.getEntries()));
                        observer.observe({ type: 'resource', buffered: true });
                    } catch (err) {
                        observer?.disconnect?.();
                        observer = null;
                        error = err?.message || String(err);
                    }
                }
                if (typeof performance !== 'undefined') {
                    performance.addEventListener?.('resourcetimingbufferfull', () => measureScan('resource-timing', () => {
                        bufferFullEvents += 1;
                        recordDebug('resource-timing-buffer-full', { bufferFullEvents });
                    }));
                }
            },
            flush() {
                const pending = observer?.takeRecords() || [];
                if (pending.length) retain(pending);
            },
            read(src) {
                if (!src) return null;
                const hasTimeline = typeof performance !== 'undefined' && typeof performance.getEntriesByName === 'function';
                if (!observer && !hasTimeline) return null;
                const retained = imagesBySource.get(src) || [];
                const timeline = hasTimeline ? performance.getEntriesByName(src, 'resource').map(describeResourceTiming) : [];
                // Merge overlapping sources by multiplicity, not a set: identical
                // real requests must stay distinct, but two views of one do not.
                const overlaps = new Map();
                for (const timing of retained) {
                    const key = JSON.stringify(timing);
                    overlaps.set(key, (overlaps.get(key) || 0) + 1);
                }
                const result = [...retained];
                for (const timing of timeline) {
                    const key = JSON.stringify(timing);
                    const count = overlaps.get(key) || 0;
                    if (count) overlaps.set(key, count - 1);
                    else result.push(timing);
                }
                return result.sort((a, b) => a.startTimeMs - b.startTimeMs);
            },
            counts() { return { imageEntries, timedImageSources: imagesBySource.size }; },
            snapshot() {
                const buffered = typeof performance !== 'undefined' && typeof performance.getEntriesByType === 'function'
                    ? performance.getEntriesByType('resource') : null;
                return {
                    startedAtMs, observerSupported: observerSupported(), observing: !!observer, error,
                    imageEntries, bufferFullEvents, bufferedResourceEntries: buffered?.length ?? null,
                    bufferedImageEntries: buffered?.filter(entry => entry.initiatorType === 'img').length ?? null
                };
            }
        };
    }

    // Index exact source observations, including clones and posts later removed.
    // Avoid counting the same resource once per image element.
    const imageRolesBySource = new Map();
    function collectBackgroundRequests() {
        const rows = [];
        const bucket = () => ({ sources: 0, imageRequests: 0, untimedSources: 0,
            reportedTransferBytes: 0, unknownOrZeroTransfers: 0, maxDurationMs: null });
        const backdropUsage = { backgroundOnly: bucket(), shared: bucket() };
        for (const [src, roles] of imageRolesBySource) {
            if (!roles.background.size) continue;
            const timings = resourceTimingDiagnostics.read(src);
            const group = roles.other.size ? backdropUsage.shared : backdropUsage.backgroundOnly;
            group.sources++;
            const requests = timings?.filter(t => t.initiatorType === 'img') || [];
            if (!requests.length) group.untimedSources++;
            group.imageRequests += requests.length;
            for (const t of requests) {
                if (t.transferSize > 0) group.reportedTransferBytes += t.transferSize;
                else group.unknownOrZeroTransfers++;
                if (Number.isFinite(t.durationMs)) group.maxDurationMs = Math.max(group.maxDurationMs ?? 0, t.durationMs);
            }
            rows.push({
                src, backgroundImageIds: [...roles.background], otherImageIds: [...roles.other],
                requestCount: timings?.length ?? null,
                durationsMs: timings?.map(timing => timing.durationMs) ?? null
            });
        }
        return { backgroundRequests: rows, backdropUsage };
    }

    function observeNativeImageSource(node, src) {
        let observation = nativeImageObservations.get(node);
        const backdrop = isBackdrop(node);
        if (!observation || observation.src !== src || observation.backdrop !== backdrop) {
            const firstSeenMs = observation && observation.src === src ? observation.firstSeenMs : Math.round(nowMs());
            observation = { imageId: observation?.imageId ?? ++nextNativeImageId, src, firstSeenMs, backdrop };
            nativeImageObservations.set(node, observation);
            if (src) {
                if (!imageRolesBySource.has(src)) imageRolesBySource.set(src, { background: new Set(), other: new Set() });
                const roles = imageRolesBySource.get(src);
                (backdrop ? roles.background : roles.other).add(observation.imageId);
            }
        }
        return observation;
    }

    function collectNativeImageDiagnostics(host, includeResourceTiming = false, resourceCache = new Map(), includeRenderState = false, blurContainer = null) {
        const images = host instanceof Element ? [...host.querySelectorAll('img')]
            .filter(node => !node.closest('.tm-unblur-media-layer')) : [];
        const blur = blurContainer || (host instanceof Element
            ? host.querySelector('shreddit-blurred-container[reason="nsfw"]') || host.querySelector('shreddit-blurred-container')
            : null);
        return {
            total: images.length,
            images: images.map(node => {
                const box = node.getBoundingClientRect();
                const src = node.currentSrc || node.getAttribute('src') || null;
                const observation = observeNativeImageSource(node, src);
                const renderState = includeRenderState ? describeNativeImageRenderState(node, host, blur) : null;
                if (includeResourceTiming && !resourceCache.has(src)) {
                    resourceCache.set(src, resourceTimingDiagnostics.read(src));
                }
                return {
                    src, imageId: observation.imageId, firstSeenMs: observation.firstSeenMs,
                    ...(observation.backdrop ? { decorativeBackground: true, visibility: getComputedStyle(node).visibility } : {}),
                    complete: node.complete ?? null,
                    naturalWidth: node.naturalWidth ?? null, naturalHeight: node.naturalHeight ?? null,
                    loading: node.getAttribute('loading'), decoding: node.getAttribute('decoding'),
                    renderedBox: { width: Math.round(box.width), height: Math.round(box.height) },
                    ...(renderState ? { renderState } : {}),
                    resourceTimings: includeResourceTiming ? resourceCache.get(src) : undefined
                };
            })
        };
    }

    function recordNativeImageState(host, normalizedPostUrl) {
        if (!viewportFallback.near(host)) return;
        const box = host.getBoundingClientRect();
        recordDebug('native-image-state', {
            normalizedPostUrl,
            hostBox: { width: Math.round(box.width), height: Math.round(box.height) },
            fallbackSizingApplied: host.dataset.tmFallbackMinHeightApplied === '1',
            nativeImages: collectNativeImageDiagnostics(host)
        }, host);
    }

    function handleNativeImageEvent(event) {
        return measureScan('native-image-event', () => processNativeImageEvent(event));
    }

    function processNativeImageEvent(event) {
        const image = event.target;
        if (!(image instanceof Element) || !image.matches('img') || image.closest('.tm-unblur-media-layer')) return;
        const host = getNativeMediaHost(image);
        const blur = host?.querySelector('shreddit-blurred-container[reason="nsfw"]');
        if (!host?.isConnected || !image.isConnected || !blur?.isConnected || getOverlayHost(blur) !== host) return;
        const normalizedPostUrl = resolvePostHref(blur, host);
        const imageBox = image.getBoundingClientRect();
        const src = image.currentSrc || image.getAttribute('src') || null;
        const observation = observeNativeImageSource(image, src);
        const renderState = describeNativeImageRenderState(image, host, blur);
        if (src) resourceTimingDiagnostics.flush();
        recordDebug(`native-image-${event.type}`, {
            normalizedPostUrl, src,
            imageState: {
                imageId: observation.imageId, firstSeenMs: observation.firstSeenMs,
                sourceObservedWaitMs: Math.max(0, Math.round(nowMs() - observation.firstSeenMs)),
                decorativeBackground: observation.backdrop, loading: image.getAttribute('loading'),
                complete: image.complete ?? null, naturalWidth: image.naturalWidth ?? null, naturalHeight: image.naturalHeight ?? null,
                renderedBox: { width: Math.round(imageBox.width), height: Math.round(imageBox.height) },
                candidate: renderState.candidate, candidateReason: renderState.candidateReason,
                rejection: renderState.rejection, clipped: renderState.clipped,
                sourceBlurred: renderState.sourceBlurred, visible: renderState.visible,
                intersectsViewport: renderState.intersectsViewport, usable: renderState.usable,
                blurFilters: renderState.blurFilters
            },
            imageViewport: renderState.imageViewport,
            viewport: snapshotHostViewport(host),
            resourceTimings: src ? resourceTimingDiagnostics.read(src) : null
        });
        if (event.type === 'load' && renderState.usable) {
            rememberNativeImageResolution(host, blur, image);
        } else if (event.type === 'error') {
            invalidateNativeImageResolution(host, normalizedPostUrl, image);
        }
        const hasFallbackWork = fallbackTimers.has(host) || viewportFallback.has(host) ||
            customTargets.has(host) || host.dataset.tmMediaBuilt === '1';
        if (event.type === 'load' && hasFallbackWork && hasNativeResolvedMedia(host, blur)) {
            clearPendingFallback(host);
            viewportFallback.forget(host);
            yieldToNativeMedia(host, blur);
        }
        if (event.type !== 'load') {
            recordNativeImageState(host, normalizedPostUrl);
            const target = customTargets.get(host);
            if (target?.failure) recordRecoveryState(host, target);
        }
        if (event.type === 'load') {
            const pending = nativeImageFollowups.get(host);
            if (pending) clearTimeout(pending);
            nativeImageFollowups.delete(host);
            if (!viewportFallback.near(host)) return;
            const expectedSrc = image.currentSrc || image.getAttribute('src');
            const timer = setTimeout(() => measureScan('native-image-followup', () => {
                if (nativeImageFollowups.get(host) !== timer) return;
                nativeImageFollowups.delete(host);
                if (host.isConnected && image.isConnected && blur.isConnected && getOverlayHost(blur) === host &&
                    resolvePostHref(blur, host) === normalizedPostUrl &&
                    (image.currentSrc || image.getAttribute('src')) === expectedSrc) {
                    recordNativeImageState(host, normalizedPostUrl);
                }
            }), 250);
            nativeImageFollowups.set(host, timer);
        }
    }

    function canContinueFallback(host, blurContainer, target) {
        if (!target || customTargets.get(host) !== target || target.phase !== 'loading') return false;
        if (!host.isConnected || !blurContainer.isConnected || getOverlayHost(blurContainer) !== host ||
            !shouldHandleReason(getReason(blurContainer))) {
            customTargets.delete(host);
            recordDebug('fallback-suppressed', { normalizedPostUrl: target.url, reason: 'host-detached-or-replaced' });
            return false;
        }
        const currentUrl = normalizePostHref(resolvePostHref(blurContainer, host));
        if (target.blur !== blurContainer || currentUrl !== target.url) {
            reconcileCustomLayer(host, blurContainer, currentUrl);
            return false;
        }
        const owner = findNativeMediaOwner(host, blurContainer);
        const nativeRevealControl = hasNativeRevealControl(host);
        if (owner || nativeRevealControl) {
            recordDebug('fallback-suppressed', {
                normalizedPostUrl: target?.url ?? null,
                nativeResolved: Boolean(owner), nativeOwner: describeNativeOwner(owner, true), nativeRevealControl
            });
            customTargets.delete(host);
            return false;
        }
        return true;
    }

    function observeNativeImageHandoff(host, blurContainer, previousOwner, postUrl) {
        if (!previousOwner?.node.matches('img')) return;
        const startedAt = nowMs();
        const checks = [];
        const expectedPostUrl = normalizePostHref(postUrl) || postUrl;
        let finished = false;
        const sample = (phase) => {
            if (finished) return;
            const connected = host.isConnected && blurContainer.isConnected && getOverlayHost(blurContainer) === host;
            const currentPostUrl = connected ? resolvePostHref(blurContainer, host) : null;
            const sameTarget = connected && (normalizePostHref(currentPostUrl) || currentPostUrl) === expectedPostUrl;
            const owner = sameTarget ? findNativeMediaOwner(host, blurContainer) : null;
            const box = sameTarget ? host.getBoundingClientRect() : null;
            checks.push({
                phase, elapsedMs: Math.round(nowMs() - startedAt),
                sameTarget, previousImageConnected: previousOwner.node.isConnected,
                nativeStillResolved: Boolean(owner),
                hostWidth: box ? Math.round(box.width) : null,
                hostHeight: box ? Math.round(box.height) : null,
                nativeOwner: describeNativeOwner(owner, true)
            });
        };
        if (typeof requestAnimationFrame === 'function' && document.visibilityState !== 'hidden') {
            requestAnimationFrame(() => {
                if (finished) return;
                sample('frame-1');
                requestAnimationFrame(() => sample('frame-2'));
            });
        }
        setTimeout(() => {
            sample('after-250ms');
            finished = true;
            recordDebug('native-handoff-followup', {
                normalizedPostUrl: expectedPostUrl, visibility: document.visibilityState, checks
            });
        }, 250);
    }

    function yieldToNativeMedia(host, blurContainer) {
        if (!(host instanceof Element) || !(blurContainer instanceof Element)) return false;

        const target = customTargets.get(host);
        const hasCustomLayer = target || host.dataset.tmMediaBuilt === '1' || host.querySelector(':scope > .tm-unblur-media-layer');
        if (!hasCustomLayer) return false;
        const nativeOwner = findNativeMediaOwner(host, blurContainer);
        if (!nativeOwner) return false;

        if (target?.failure) recordRecoveryState(host, target, nativeOwner);
        const handoff = {
            normalizedPostUrl: resolvePostHref(blurContainer, host),
            hadOverlay: false, recoveryPhase: target?.phase ?? null,
            hadMediaLayer: host.dataset.tmMediaBuilt === '1',
            nativeOwner: describeNativeOwner(nativeOwner),
            hostHeightBefore: Math.round(host.getBoundingClientRect().height)
        };

        removeCustomLayer(host);
        const nativeAfter = findNativeMediaOwner(host, blurContainer);
        recordDebug('fallback-yielded-to-native', {
            ...handoff,
            hostHeightAfter: Math.round(host.getBoundingClientRect().height),
            nativeStillResolved: Boolean(nativeAfter)
        });
        if (!nativeAfter) recordDebug('native-handoff-layout-lost', handoff);
        observeNativeImageHandoff(host, blurContainer, nativeOwner, handoff.normalizedPostUrl);
        return true;
    }

    function collectFallbackBlockers(host, blurContainer, nativeOwner = findNativeMediaOwner(host, blurContainer)) {
        const blockers = [];
        if (!(host instanceof Element)) blockers.push('missing-host');
        if (!(blurContainer instanceof Element)) blockers.push('missing-blur-container');
        if (blockers.length) return blockers;
        if ((blurContainer.getAttribute('reason') || '').toLowerCase() !== 'nsfw') blockers.push('non-nsfw');
        const target = customTargets.get(host);
        if (target && !target.layer) blockers.push('fallback-' + target.phase);
        if (host.dataset.tmMediaBuilt === '1') blockers.push('media-built');
        if (nativeOwner) blockers.push('native-resolved');
        if (hasNativeRevealControl(host)) blockers.push('native-reveal-control');
        return blockers;
    }

    function shouldBuildFallback(host, blurContainer) {
        return collectFallbackBlockers(host, blurContainer).length === 0;
    }

    function clearPendingFallback(host) {
        if (!(host instanceof Element)) return;
        const pending = fallbackTimers.get(host);
        if (pending) {
            clearTimeout(pending.timer);
            fallbackTimers.delete(host);
        }
    }

    function createViewportFallbackGate() {
        // Own deferred hosts and release observer references on entry or retirement.
        const deferred = new Map();
        let observer;
        const forget = (host) => {
            observer?.unobserve(host);
            deferred.delete(host);
        };
        const near = (host) => {
            const box = host.getBoundingClientRect();
            // Preserve collapsed-host recovery and environments without viewport geometry.
            if (!Number.isFinite(box.top) || !Number.isFinite(box.bottom) || !Number.isFinite(window.innerHeight)) return true;
            const margin = CONFIG.fallbackViewportMarginPx;
            return box.bottom >= -margin && box.top <= window.innerHeight + margin;
        };
        return {
            near,
            forget,
            size: () => deferred.size,
            has: host => deferred.has(host),
            defer(host, blurContainer, normalizedPostUrl) {
                if (near(host)) { forget(host); return false; }
                recordDebug('fallback-deferred', { normalizedPostUrl, reason: 'outside-preload-range', marginPx: CONFIG.fallbackViewportMarginPx }, host);
                if (!observer && typeof IntersectionObserver === 'function') {
                    observer = new IntersectionObserver((entries) => measureScan('viewport', () => {
                        for (const entry of entries) {
                            if (!entry.isIntersecting) continue;
                            const blur = deferred.get(entry.target);
                            if (!blur) continue;
                            forget(entry.target);
                            if (entry.target.isConnected && blur.isConnected && getOverlayHost(blur) === entry.target) {
                                recordDebug('fallback-viewport-entered', {
                                    normalizedPostUrl: resolvePostHref(blur, entry.target),
                                    viewport: snapshotHostViewport(entry.target)
                                });
                                processBlurredContainer(blur);
                            }
                        }
                    }), { rootMargin: `${CONFIG.fallbackViewportMarginPx}px 0px`, threshold: 0 });
                }
                deferred.set(host, blurContainer);
                observer?.observe(host);
                return true;
            },
            prune() {
                for (const [host, blur] of deferred) {
                    if (!host.isConnected || !blur.isConnected || getOverlayHost(blur) !== host) forget(host);
                }
            }
        };
    }

    function measureFallbackLayout(host, blurContainer, sourceImg, preloadedImg) {
        const hostRect = host instanceof Element ? host.getBoundingClientRect() : null;
        const blurRect = blurContainer instanceof Element ? blurContainer.getBoundingClientRect() : null;
        const sourceRect = sourceImg instanceof Element ? sourceImg.getBoundingClientRect() : null;
        const naturalWidth = preloadedImg?.naturalWidth || sourceImg?.naturalWidth || 0;
        const naturalHeight = preloadedImg?.naturalHeight || sourceImg?.naturalHeight || 0;
        const width = Math.max(
            0,
            host?.clientWidth || 0,
            Math.round(hostRect?.width || 0),
            blurContainer?.clientWidth || 0,
            Math.round(blurRect?.width || 0),
            sourceImg?.clientWidth || 0,
            Math.round(sourceRect?.width || 0)
        );
        const hostHeight = Math.max(host?.clientHeight || 0, Math.round(hostRect?.height || 0));
        const measuredHeight = Math.max(
            0,
            hostHeight,
            blurContainer?.clientHeight || 0,
            Math.round(blurRect?.height || 0),
            sourceImg?.clientHeight || 0,
            Math.round(sourceRect?.height || 0)
        );

        const collectHeightCaps = () => {
            const caps = [];
            const tryAdd = (raw) => {
                if (raw == null || raw === '' || raw === 'none') return;
                const match = String(raw).match(/([0-9]+(?:\.[0-9]+)?)px/i);
                if (!match) return;
                const value = Math.round(Number(match[1]));
                if (Number.isFinite(value) && value > 0) {
                    caps.push(value);
                }
            };

            if (sourceImg instanceof Element) {
                tryAdd(sourceImg.style.maxHeight);
                tryAdd(getComputedStyle(sourceImg).maxHeight);
            }

            let current = sourceImg instanceof Element ? sourceImg.parentElement : null;
            while (current instanceof Element) {
                tryAdd(current.style.maxHeight);
                tryAdd(getComputedStyle(current).maxHeight);
                if (current === blurContainer || current === host) break;
                current = current.parentElement;
            }

            if (blurContainer instanceof Element) {
                tryAdd(blurContainer.style.maxHeight);
                tryAdd(getComputedStyle(blurContainer).maxHeight);
            }

            return caps;
        };

        let height = measuredHeight;
        if (!height && width > 0 && naturalWidth > 0 && naturalHeight > 0) {
            height = Math.round(width * naturalHeight / naturalWidth);
        }
        if (!height && naturalHeight > 0) {
            height = naturalHeight;
        }

        const heightCaps = collectHeightCaps();
        const heightCap = heightCaps.length ? Math.min(...heightCaps) : 0;
        if (heightCap > 0 && height > heightCap) {
            height = heightCap;
        }

        return {
            width,
            height,
            naturalWidth,
            naturalHeight,
            hostHeight,
            seededHostHeight: hostHeight === 0 && height > 0,
            aspectRatio: naturalWidth > 0 && naturalHeight > 0 ? `${naturalWidth} / ${naturalHeight}` : null,
            heightCap: heightCap || null
        };
    }

    function applyFallbackLayout(host, layer, frame, layout, kind) {
        if (!(host instanceof Element) || !(layer instanceof Element) || !layout) return;

        forceRelative(host);

        if (layout.seededHostHeight) {
            if (host.dataset.tmFallbackMinHeightApplied !== '1') {
                host.dataset.tmFallbackPrevMinHeight = host.style.minHeight || '';
                host.dataset.tmFallbackMinHeightApplied = '1';
            }
            host.style.minHeight = `${Math.max(layout.height, 180)}px`;
            const target = customTargets.get(host);
            if (target) target.appliedHeight = host.style.minHeight;
        }

        const target = frame instanceof Element ? frame : layer;
        if (layout.height > 0) {
            target.style.minHeight = `${Math.max(layout.height, 180)}px`;
        }
        if (frame instanceof Element && layout.aspectRatio) {
            frame.style.aspectRatio = layout.aspectRatio;
        }

        recordDebug('fallback-layout-seeded', {
            kind,
            width: layout.width,
            height: layout.height,
            naturalWidth: layout.naturalWidth,
            naturalHeight: layout.naturalHeight,
            seededHostHeight: layout.seededHostHeight,
            aspectRatio: layout.aspectRatio
        });
    }

    async function preloadImage(url) {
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

    function attachImageRenderDebug(img, eventName, details = {}) {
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

    async function resolvePlayableVideoSource(media, canContinue) {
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

    function createSharpLayer(host, imageUrl, clickHref, altText, layout = null) {
        if (!(host instanceof Element) || !imageUrl) return false;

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

    function recordRecoveryState(host, target, owner = findNativeMediaOwner(host, target.blur)) {
        const { blur, url, attempt, failure, phase, retryAt } = target;
        const pending = owner ? null : findPendingNativeImage(host, blur);
        const hostBox = host.getBoundingClientRect();
        recordDebug('fallback-recovery-state', {
            normalizedPostUrl: url, attempt, failure, phase, retryAt,
            samePostLightbox: samePostLightbox(url),
            nativeImagePending: Boolean(pending),
            pendingImageSrc: pending ? pending.currentSrc || pending.getAttribute('src') : null,
            nativeOwner: describeNativeOwner(owner, true),
            hostBox: { width: Math.round(hostBox.width), height: Math.round(hostBox.height) },
            hostViewport: snapshotHostViewport(host),
            hostVisualState: snapshotElementVisualState(host),
            blurVisualState: snapshotElementVisualState(blur),
            lastResolvedNativeImage: describeLastNativeImageResolution(host, url),
            nativeImages: collectNativeImageDiagnostics(host, false, new Map(), true, blur)
        }, target);
    }

    function retryDelayMs(failure, request) {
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

    function failFallback(host, target, failure, request) {
        const delay = target.attempt === 1 ? retryDelayMs(failure, request) : null;
        target.failure = failure;
        target.phase = delay == null ? 'stopped' : 'retry-wait';
        target.retryAt = delay == null ? null : nowMs() + delay;
        recordDebug('fallback-build-failed', {
            normalizedPostUrl: target.url, failure, attempt: target.attempt,
            status: request?.status ?? null, retryDelayMs: delay
        });
        recordRecoveryState(host, target);
    }

    function buildFallback(blur, image, postHref) {
        const host = getOverlayHost(blur);
        if (!host || !shouldBuildFallback(host, blur)) return;
        const target = { blur, url: normalizePostHref(postHref), layer: null, attempt: 0 };
        customTargets.set(host, target);
        return attemptFallback(host, target, image);
    }

    async function attemptFallback(host, target, img) {
        const { blur: blurContainer, url: normalizedPostUrl } = target;
        target.phase = 'loading';
        target.failure = null;
        target.attempt++;
        const attemptStartedAt = nowMs();
        const canContinue = () => canContinueFallback(host, blurContainer, target);
        try {
            if (!canContinue()) return;
            if (!normalizedPostUrl) {
                recordDebug('missing-post-href', { currentUrl: location.href });
                failFallback(host, target, 'missing-href');
                return;
            }
            const lookup = {};
            const post = await fetchPostData(normalizedPostUrl, lookup);
            if (!canContinue()) return;
            if (lookup.deferredUntil != null) {
                // Waiting on another card's cooldown consumes no attempt.
                target.attempt--;
                target.phase = 'retry-wait';
                target.failure = 'shared-backoff';
                target.retryAt = lookup.deferredUntil;
                recordRecoveryState(host, target);
                return;
            }
            const media = resolveMediaFromPost(post);
            recordDebug('resolved-media', {
                normalizedPostUrl, mediaType: media?.type || null, attempt: target.attempt,
                fetchElapsedMs: Math.round(nowMs() - attemptStartedAt)
            });
            if (!media) {
                failFallback(host, target, post ? 'no-media' : 'lookup', lookup.request);
                return;
            }
            const built = await installFallbackMedia(host, blurContainer, img, media, normalizedPostUrl, canContinue);
            if (customTargets.get(host) !== target) return;
            if (!built) {
                if (canContinue()) failFallback(host, target, 'preload');
                return;
            }
            target.phase = 'built';
            target.layer = host.querySelector(':scope > .tm-unblur-media-layer');
            installedHosts.add(host);
            recordDebug('fallback-build-success', {
                normalizedPostUrl, mediaType: media.type, attempt: target.attempt,
                elapsedMs: Math.round(nowMs() - attemptStartedAt)
            });
        } catch (err) {
            recordDebug('fallback-build-error', { normalizedPostUrl, error: err?.message || String(err) });
            if (customTargets.get(host) === target) {
                removeCustomLayer(host);
                customTargets.set(host, target);
                target.layer = null;
                failFallback(host, target, 'build-error');
            }
        }
    }

    async function installFallbackMedia(host, blur, img, media, url, canContinue) {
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

    function scheduleFallbackBuild(el, img, postHref) {
        const host = getOverlayHost(el);
        if (!host) {
            recordDebug('missing-overlay-host', {
                currentUrl: location.href,
                reason: getReason(el)
            }, el);
            return;
        }

        const normalizedPostUrl = normalizePostHref(postHref) || postHref || null;
        reconcileCustomLayer(host, el, normalizedPostUrl);
        recordNativeImageState(host, normalizedPostUrl);
        const nativeOwner = findNativeMediaOwner(host, el);
        const initialBlockers = collectFallbackBlockers(host, el, nativeOwner);
        observeDirectGif(host, nativeOwner, normalizedPostUrl);
        if (nativeOwner?.reason === 'revealed-embed-present' && shouldSampleEmbed(host, normalizedPostUrl)) {
            const sample = inspectNativeEmbed(host, el, nativeOwner);
            const recovery = refreshInlinePlayback(host, el, normalizedPostUrl, sample);
            recordDebug('native-embed-state', { normalizedPostUrl, ...sample, recovery }, host);
        } else {
            retireInlinePlayback(host, 'native-owner-or-viewport-changed');
        }
        const externalImage = nativeOwner?.node.matches('img') && !host.contains(nativeOwner.node);
        const nativeState = describeNativeOwner(nativeOwner, externalImage);
        if (externalImage) {
            nativeState.imageId = observeNativeImageSource(nativeOwner.node, nativeState.src).imageId;
            nativeState.viewport = snapshotHostViewport(nativeOwner.node);
        }
        const changed = recordDebug('schedule-fallback', {
            normalizedPostUrl,
            blockers: initialBlockers,
            samePostLightbox: samePostLightbox(normalizedPostUrl),
            nativeOwner: nativeState,
            imgFound: Boolean(img)
        }, host);
        if (changed && nativeState?.error) {
            recordDebug('native-media-error', { normalizedPostUrl: normalizePostHref(postHref), nativeOwner: nativeState });
        }

        if (initialBlockers.length) {
            const target = customTargets.get(host);
            if (target?.failure && !nativeOwner) {
                recordRecoveryState(host, target);
                if (target.phase === 'retry-wait' && nowMs() >= target.retryAt &&
                    initialBlockers.length === 1 && document.visibilityState === 'visible' && viewportFallback.near(host)) {
                    noteIntegrity('retryCheck');
                    attemptFallback(host, target, el.querySelector('img') || img);
                }
            }
            clearPendingFallback(host);
            viewportFallback.forget(host);
            yieldToNativeMedia(host, el);
            return;
        }

        if (viewportFallback.defer(host, el, normalizedPostUrl)) {
            clearPendingFallback(host);
            return;
        }

        const previous = fallbackTimers.get(host);
        // Rescans preserve the first eligible fallback deadline for this target.
        if (previous?.blurContainer === el && previous.normalizedPostUrl === normalizedPostUrl) return;
        clearPendingFallback(host);
        noteIntegrity('deadline');
        const pending = { blurContainer: el, normalizedPostUrl, startedAt: nowMs(), timer: null,
            scheduledByIntegrity: Boolean(pollActions) };
        pending.timer = setTimeout(() => measureScan('fallback-timer', () => {
            if (fallbackTimers.get(host) !== pending) return;
            clearTimeout(pending.timer);
            const currentPostUrl = normalizePostHref(resolvePostHref(el, host));
            const postChanged = normalizedPostUrl && currentPostUrl && currentPostUrl !== normalizedPostUrl;
            if (!host.isConnected || !el.isConnected || getOverlayHost(el) !== host ||
                postChanged) {
                fallbackTimers.delete(host);
                recordDebug('fallback-timer-cancelled', {
                    normalizedPostUrl, reason: postChanged ? 'post-changed' : 'host-detached-or-replaced'
                });
                return;
            }
            const timerNativeOwner = findNativeMediaOwner(host, el);
            const timerBlockers = collectFallbackBlockers(host, el, timerNativeOwner);
            const lastResolvedNativeImage = describeLastNativeImageResolution(host, normalizedPostUrl);
            recordDebug('fallback-timer-fired', {
                normalizedPostUrl,
                blockers: timerBlockers,
                samePostLightbox: samePostLightbox(normalizedPostUrl),
                nativeOwner: describeNativeOwner(timerNativeOwner, true),
                ...(lastResolvedNativeImage ? { lastResolvedNativeImage } : {}),
                imgFound: Boolean(img),
                waitMs: Math.round(nowMs() - pending.startedAt),
                intendedWaitMs: CONFIG.fallbackDelayMs,
                scheduledByIntegrity: pending.scheduledByIntegrity,
                viewport: snapshotHostViewport(host)
            });
            if (timerBlockers.length) {
                fallbackTimers.delete(host);
                yieldToNativeMedia(host, el);
                return;
            }
            if (viewportFallback.defer(host, el, normalizedPostUrl)) {
                fallbackTimers.delete(host);
                return;
            }
            fallbackTimers.delete(host);
            buildFallback(el, el.querySelector('img') || img, postHref);
        }), CONFIG.fallbackDelayMs);

        fallbackTimers.set(host, pending);
    }

    function processBlurredContainer(el) {
        if (!(el instanceof Element)) return;
        const reason = getReason(el);
        if (!shouldHandleReason(reason)) return;
        scanMetrics.processedContainers += 1;

        const host = getOverlayHost(el);
        if (unblurElement(el, host)) noteIntegrity('reveal');
        nativeImagePreloader.visit(el, host);

        const img = el.querySelector('img');
        const postHref = resolvePostHref(el, host);

        recordDebug('process-blurred-container', {
            reason,
            hostFound: Boolean(host),
            imgFound: Boolean(img),
            hasBlurredAttribute: el.hasAttribute('blurred'),
            blurredProperty: typeof el.blurred === 'undefined' ? null : el.blurred,
            normalizedPostUrl: normalizePostHref(postHref) || postHref || null
        }, el);

        scheduleFallbackBuild(el, img, postHref);
    }

    function scan(root = document, reason = 'scan') {
        if (!(root instanceof Element || root instanceof Document)) return;
        return measureScan(reason, () => {
            const blurred = root.querySelectorAll('shreddit-blurred-container[reason="nsfw"]');
            if (blurred.length || root instanceof Document) {
                recordDebug('scan-found-blurs', {
                    count: blurred.length,
                    currentUrl: location.href
                }, root);
            }
            blurred.forEach(processBlurredContainer);
        });
    }


    const mo = new MutationObserver(mutations => measureScan('mutation', () => {
        const pending = new Set();
        let mayHaveLostTarget = false;
        for (const mutation of mutations) {
            if (mutation.type === 'attributes') {
                if (mutation.attributeName === 'reason') mayHaveLostTarget = true;
                pending.add(mutation.target);
                continue;
            }
            if (mutation.removedNodes.length) mayHaveLostTarget = true;
            for (const node of mutation.addedNodes) {
                if (!(node instanceof Element)) continue;
                const containing = node.closest('shreddit-blurred-container[reason]');
                if (containing) pending.add(containing);
                else nativeImagePreloader.visitForNode(node);
                const nested = node.querySelectorAll('shreddit-blurred-container[reason="nsfw"]');
                if (nested.length) recordDebug('scan-found-blurs', { count: nested.length, currentUrl: location.href }, node);
                for (const blur of nested) pending.add(blur);
            }
        }
        if (mayHaveLostTarget) pruneReplacements();
        for (const blur of pending) {
            if (blur.isConnected && blur.matches('shreddit-blurred-container[reason]')) processBlurredContainer(blur);
        }
    }));

    function start() {
        recordDebug('script-start', {
            version: SCRIPT_VERSION,
            visibility: document.visibilityState,
            exportFunction: 'log()',
            copyControl: 'Copy log'
        });
        ensureLogControl();
        ensureBackdropStyle();
        resourceTimingDiagnostics.start();
        scan(document, 'startup');
        performanceDiagnostics.start();
        document.addEventListener('load', handleNativeImageEvent, true);
        document.addEventListener('error', handleNativeImageEvent, true);

        if (document.body) {
            mo.observe(document.body, {
                childList: true,
                subtree: true,
                attributes: true,
                attributeFilter: ['blurred', 'reason']
            });
        }

        setInterval(() => {
            if (location.href !== lastUrl) {
                lastUrl = location.href;
                recordDebug('url-changed', { page: lastUrl });
                scan(document, 'navigation');
            }
        }, 500);

        setInterval(() => measureScan('integrity', () => {
            performanceDiagnostics.sampleTimer();
            for (const path of metadataCooldowns.keys()) sharedRetryAt(path);
            viewportFallback.prune();
            nativeImagePreloader.prune();
            pruneReplacements();
            ensureLogControl();
            ensureBackdropStyle();
            scan(document, 'integrity');
        }), INTEGRITY_INTERVAL_MS);
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', start, { once: true });
    } else {
        start();
    }
})();










