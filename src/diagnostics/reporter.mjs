import { CONFIG } from '../config.mjs';
import { appendTimeline, compactLogUrls, compactSnapshotImageRows, describeLogValue, indexHistory, sanitizeLogText, summarizeHistory } from './format.mjs';

const REPORTER_KEY = '__redditNSFWLogReporter';

export function getSharedLogReporter() {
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

export const sharedLog = getSharedLogReporter();

export function recordDebug(event, details, scope = null) {
    const recorded = scope
        ? sharedLog.recordState('image-recreation', event, details, scope)
        : sharedLog.record('image-recreation', event, details);
    if (recorded) log(event, details);
    return recorded;
}

export function nowMs() {
    return typeof performance === 'undefined' ? Date.now() : performance.now();
}

export function log(...args) {
    if (CONFIG.debugConsole) window.console.log('[Reddit External Unblur]', ...args);
}
