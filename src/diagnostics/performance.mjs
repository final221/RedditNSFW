import { CONFIG, INTEGRITY_INTERVAL_MS } from '../config.mjs';
import { nowMs, recordDebug } from './reporter.mjs';

export const scanMetrics = { batches: 0, processedContainers: 0, totalMs: 0, maxMs: 0, slowBatches: 0, byReason: {}, last: null };
let measuringScan = false;

// Count work done synchronously by the existing integrity pass. Scheduling
// and successful repairs are distinct, and neither proves what the user saw.
export const integrityWork = { passes: 0, active: 0, repairs: 0, actions: {} };
let pollActions = null;

export function isIntegrityPass() {
    return pollActions !== null;
}

export function noteIntegrity(action) {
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

export function measureScan(reason, work, readCounts) {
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
                    scrollY: window.scrollY, ...readCounts() });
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

export const performanceDiagnostics = createPerformanceDiagnostics();
