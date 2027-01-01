import { nowMs, recordDebug } from './reporter.mjs';
import { measureScan } from './performance.mjs';
import { isBackdrop } from '../native/visibility.mjs';

const nativeImageObservations = new WeakMap();

let nextNativeImageId = 0;

function describeResourceTiming(resource) {
    return {
        startTimeMs: resource.startTime, durationMs: resource.duration, responseEndMs: resource.responseEnd,
        requestStartMs: resource.requestStart, responseStartMs: resource.responseStart,
        transferSize: resource.transferSize, decodedBodySize: resource.decodedBodySize,
        initiatorType: resource.initiatorType
    };
}

// Aggregate only entries still in the browser buffer at export. A zero status
// can reflect limited timing access even for a successful response.
function bufferedStatuses(entries) {
    if (!entries) return null;
    const counts = { script: {}, data: {} };
    for (const { initiatorType, responseStatus } of entries) {
        let group;
        if (initiatorType === 'script') group = counts.script;
        else if (initiatorType === 'fetch' || initiatorType === 'xmlhttprequest') group = counts.data;
        else continue;
        const status = Number.isInteger(responseStatus) && responseStatus > 0 ? responseStatus : 'unknown';
        group[status] = (group[status] || 0) + 1;
    }
    return counts;
}

export function createResourceTimingDiagnostics() {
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
                bufferedStatuses: bufferedStatuses(buffered),
                imageEntries, bufferFullEvents, bufferedResourceEntries: buffered?.length ?? null,
                bufferedImageEntries: buffered?.filter(entry => entry.initiatorType === 'img').length ?? null
            };
        }
    };
}

// Index exact source observations, including clones and posts later removed.
// Avoid counting the same resource once per image element.
export const imageRolesBySource = new Map();
export function collectBackgroundRequests() {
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

export function observeNativeImageSource(node, src) {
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

export const resourceTimingDiagnostics = createResourceTimingDiagnostics();
