const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { expandLog: restoreReferences } = require('./expand-log');

// Run the real reporting/UI helpers without starting Reddit media observation.
const source = fs.readFileSync(path.join(__dirname, '../src/userscripts/reddit-image-recreation.user.js'), 'utf8');
const boundary = source.indexOf('    const mo = new MutationObserver');
assert.ok(boundary > 0);
const instrumented = source.slice(0, boundary) + `
globalThis.subject = { sharedLog, createLogControl, ensureLogControl, recordDebug, measureScan, collectPageSnapshot,
    findNativeMediaOwner, describeNativeOwner, describeLastNativeImageResolution, collectMediaDiagnostics,
    scheduleFallbackBuild, hasNativeResolvedMedia,
    attachImageRenderDebug, yieldToNativeMedia, observeNativeImageHandoff, snapshotHostViewport, performanceDiagnostics,
    handleNativeImageEvent, recordNativeImageState, collectNativeImageDiagnostics, customTargets, retryDelayMs, compactLogUrls,
    createResourceTimingDiagnostics, resourceTimingDiagnostics, compactSnapshotImageRows, buildFallback };
})();`;
const timers = new Map();
const downloads = [];
const blobs = new Map();
const revoked = [];
let timerId = 0;
let activeElement;
let clockMs = 0;
const pageListeners = new Map();

class Element {
    constructor(tag = 'div') {
        this.tagName = tag.toUpperCase();
        this.listeners = new Map();
        this.children = [];
        this.style = { display: 'block', visibility: 'visible', opacity: '1' };
        this.attrs = {};
        this.dataset = {};
        this.isConnected = false;
        this.hidden = false;
        this.textContent = '';
    }
    addEventListener(event, listener, options = {}) {
        const listeners = this.listeners.get(event) || new Map();
        listeners.set(listener, options);
        this.listeners.set(event, listeners);
    }
    removeEventListener(event, listener) { this.listeners.get(event)?.delete(listener); }
    getAttribute(key) { return this.attrs[key] || null; }
    hasAttribute(key) { return Object.hasOwn(this.attrs, key); }
    setAttribute(key, value) { this.attrs[key] = String(value); }
    matches(selector) { return selector.split(',').some(part => part.trim() === this.tagName.toLowerCase() ||
        (part.trim().startsWith(':scope > .') && this.className === part.trim().slice(':scope > .'.length)) ||
        (part.trim() === 'shreddit-blurred-container[reason="nsfw"]' && this.tagName === 'SHREDDIT-BLURRED-CONTAINER' && this.attrs.reason === 'nsfw')); }
    closest(selector) {
        if (selector === '.tm-unblur-media-layer') return this.customLayer || null;
        if (selector === '[slot="revealed"]') return this.revealedSlot || null;
        return null;
    }
    querySelectorAll(selector) { return this.children.filter(node => node.matches(selector)); }
    querySelector(selector) {
        if (selector === '.tm-unblur-media-layer video') return this.children.find(node => node.customLayer && node.matches('video'));
        return this.querySelectorAll(selector)[0] || null;
    }
    getRootNode() { return {}; }
    getBoundingClientRect() { return this.box || { width: 320, height: 240, top: 0, bottom: 240 }; }
    contains(node) { return this.children.includes(node) || this.children.some(child => child.contains?.(node)); }
    async emit(event, details = {}) {
        const listeners = this.listeners.get(event);
        if (!listeners) return;
        const results = [];
        for (const [listener, options] of [...listeners]) {
            if (options.once) listeners.delete(listener);
            results.push(listener(details));
        }
        await Promise.all(results);
    }
    appendChild(child) { this.children.push(child); child.isConnected = true; child.parentElement = this; }
    remove() {
        if (this.parentElement) this.parentElement.children = this.parentElement.children.filter(child => child !== this);
        this.isConnected = false;
    }
    attachShadow() { this.shadowRoot = new ShadowRoot(); return this.shadowRoot; }
    focus() { activeElement = this; }
    select() { this.selectionStart = 0; this.selectionEnd = this.value.length; }
    click() {
        if (this.tagName === 'A') downloads.push({ name: this.download, blob: blobs.get(this.href) });
    }
}
class ShadowRoot extends Element {
    set innerHTML(markup) {
        this.markup = markup;
        this.nodes = new Map();
        for (const match of markup.matchAll(/<(section|button|textarea|span)\b([^>]*?)id="([^"]+)"([^>]*)>/g)) {
            const node = new Element(match[1]);
            node.hidden = /\bhidden\b/.test(match[2] + match[4]);
            this.nodes.set(match[3], node);
        }
    }
    getElementById(id) { return this.nodes.get(id); }
}
class HTMLImageElement extends Element {
    constructor() { super('img'); }
}
class BrowserURL extends URL {
    static createObjectURL(blob) { const key = 'blob:test-' + blobs.size; blobs.set(key, blob); return key; }
    static revokeObjectURL(url) { revoked.push(url); }
}
class FixedDate extends Date {
    constructor(...args) { super(...(args.length ? args : ['2026-10-01T10:00:00Z'])); }
}
const document = {
    body: new Element('body'),
    documentElement: new Element('html'),
    readyState: 'complete',
    visibilityState: 'visible',
    addEventListener(event, listener) { pageListeners.set(event, listener); },
    createElement(tag) { return new Element(tag); },
    querySelectorAll() { return []; }
};
const context = {
    window: { innerWidth: 1280, innerHeight: 720, scrollY: 1200,
        addEventListener(event, listener, options) { pageListeners.set(event, listener); if (event === 'scroll') assert.equal(options.passive, true); } },
    navigator: { userAgent: 'Diagnostic test browser' },
    location: { href: 'https://www.reddit.com/r/test/comments/abc/', origin: 'https://www.reddit.com', pathname: '/r/test/comments/abc/' },
    document, Element, HTMLImageElement, Document: class {}, URL: BrowserURL, Blob, Date: FixedDate, AbortController,
    console: { log() { throw new Error('Console diagnostics must be gated by default'); } },
    performance: { now: () => clockMs },
    getComputedStyle: node => node.style,
    setTimeout(fn) { timers.set(++timerId, fn); return timerId; },
    clearTimeout(id) { timers.delete(id); }
};
vm.createContext(context);
vm.runInContext(instrumented, context);
const { subject } = context;

async function checkDiagnostics(reporter) {
    const image = new HTMLImageElement();
    Object.assign(image, { isConnected: true, src: 'https://i.redd.it/render.jpg', complete: true,
        naturalWidth: 640, naturalHeight: 960, clientWidth: 360, clientHeight: 540 });
    image.box = { width: 360, height: 540 };
    subject.attachImageRenderDebug(image, 'render-check');
    const sampleTimers = [...timers.entries()].slice(-3);
    const repeatedBeforeImage = reporter.repeatedEntries;
    for (const [id, fn] of sampleTimers) { timers.delete(id); fn(); }
    assert.equal(reporter.entries.filter(entry => entry.event === 'render-check').length, 3,
        'identical image observations retain all three timestamps');
    assert.equal(reporter.repeatedEntries, repeatedBeforeImage + 2);
    image.box = { width: 0, height: 0 };
    image.isConnected = false;
    await image.emit('load');
    const detached = reporter.entries.filter(entry => entry.event === 'render-check').at(-1);
    assert.equal(JSON.parse(detached.details).connected, false);
    assert.equal(JSON.parse(detached.details).rectHeight, 0);
    const beforeErrors = reporter.entries.length;
    await image.emit('error');
    await image.emit('error');
    assert.equal(reporter.entries.length, beforeErrors + 2, 'all error notifications remain even with identical state');

    const handoffHost = new Element();
    handoffHost.isConnected = true;
    handoffHost.dataset.tmMediaBuilt = '1';
    handoffHost.dataset.tmFallbackMinHeightApplied = '1';
    handoffHost.style.minHeight = '540px';
    const handoffBlur = new Element('shreddit-blurred-container');
    handoffBlur.attrs.reason = 'nsfw';
    const nativeImage = new Element('img');
    Object.assign(nativeImage, { complete: true, naturalWidth: 640, naturalHeight: 960 });
    nativeImage.attrs.src = 'https://cf.preview.redd.it/render.jpg';
    nativeImage.getBoundingClientRect = () => ({ width: 360, height: handoffHost.style.minHeight ? 540 : 0 });
    handoffHost.getBoundingClientRect = nativeImage.getBoundingClientRect;
    handoffHost.appendChild(handoffBlur);
    handoffHost.appendChild(nativeImage);
    assert.equal(subject.yieldToNativeMedia(handoffHost, handoffBlur), true);
    const handoff = reporter.entries.filter(entry => entry.event === 'fallback-yielded-to-native').at(-1);
    assert.equal(JSON.parse(handoff.details).hostHeightBefore, 540);
    assert.equal(JSON.parse(handoff.details).hostHeightAfter, 0);
    assert.equal(JSON.parse(handoff.details).nativeStillResolved, false);
    assert.ok(reporter.entries.some(entry => entry.event === 'native-handoff-layout-lost'),
        'handoff diagnostics detect native layout relying on removed fallback sizing');
    handoffHost.dataset.tmMediaBuilt = '1';
    nativeImage.getBoundingClientRect = () => ({ width: 360, height: 540 });
    handoffHost.getBoundingClientRect = nativeImage.getBoundingClientRect;
    const lostBefore = reporter.entries.filter(entry => entry.event === 'native-handoff-layout-lost').length;
    subject.yieldToNativeMedia(handoffHost, handoffBlur);
    assert.equal(reporter.entries.filter(entry => entry.event === 'native-handoff-layout-lost').length, lostBefore,
        'stable native handoffs do not report layout loss');

    const frames = [];
    context.requestAnimationFrame = fn => frames.push(fn);
    const followupCount = () => reporter.entries.filter(entry => entry.event === 'native-handoff-followup').length;
    const readFollowup = () => JSON.parse(reporter.entries.filter(entry => entry.event === 'native-handoff-followup').at(-1).details);
    const finishFollowup = () => {
        const [id, fn] = [...timers.entries()].at(-1);
        timers.delete(id);
        fn();
    };
    const owner = subject.findNativeMediaOwner(handoffHost, handoffBlur);
    const countBefore = followupCount();
    subject.observeNativeImageHandoff(handoffHost, handoffBlur, owner, context.location.href);
    nativeImage.getBoundingClientRect = () => ({ width: 360, height: 0 });
    handoffHost.getBoundingClientRect = nativeImage.getBoundingClientRect;
    clockMs = 16;
    frames.shift()();
    nativeImage.getBoundingClientRect = () => ({ width: 360, height: 540 });
    handoffHost.getBoundingClientRect = nativeImage.getBoundingClientRect;
    clockMs = 32;
    frames.shift()();
    clockMs = 250;
    finishFollowup();
    assert.equal(followupCount(), countBefore + 1, 'one event retains all observed followup samples');
    let followup = readFollowup();
    assert.deepEqual(followup.checks.map(check => check.phase), ['frame-1', 'frame-2', 'after-250ms']);
    assert.equal(followup.checks[0].sameTarget, true);
    assert.equal(followup.checks[0].nativeStillResolved, false, 'a transient frame collapse is captured even if final layout recovers');
    assert.equal(followup.checks[0].hostHeight, 0);
    assert.equal(followup.checks[2].nativeStillResolved, true);
    assert.equal(followup.checks[2].elapsedMs, 250);

    subject.observeNativeImageHandoff(handoffHost, handoffBlur, owner, context.location.href);
    handoffHost.isConnected = false;
    finishFollowup();
    followup = readFollowup();
    assert.equal(followup.checks[0].sameTarget, false, 'detached or replaced targets are distinguished from layout failures');
    assert.equal(followup.checks[0].hostHeight, null);
    const countAfter = followupCount();
    frames.shift()();
    assert.equal(frames.length, 0, 'late frame callbacks do not schedule further work after final sample');
    assert.equal(followupCount(), countAfter);
    handoffHost.isConnected = true;

    document.visibilityState = 'hidden';
    subject.observeNativeImageHandoff(handoffHost, handoffBlur, owner, context.location.href);
    assert.equal(frames.length, 0, 'hidden tabs skip animation-frame observations');
    finishFollowup();
    assert.equal(readFollowup().checks.length, 1);
    assert.equal(readFollowup().visibility, 'hidden');
    document.visibilityState = 'visible';
    const timersBeforeVideo = timers.size;
    subject.observeNativeImageHandoff(handoffHost, handoffBlur, { node: new Element('video') }, context.location.href);
    assert.equal(timers.size, timersBeforeVideo, 'video handoffs add no image followup work');
    delete context.requestAnimationFrame;

    handoffHost.box = { width: 360, height: 540, top: 500, bottom: 1040, left: 10, right: 370 };
    delete handoffHost.getBoundingClientRect;
    assert.equal(subject.snapshotHostViewport(handoffHost).intersectsViewport, true);
    handoffHost.box.top = 721;
    handoffHost.box.bottom = 1261;
    assert.equal(subject.snapshotHostViewport(handoffHost).intersectsViewport, false, 'offscreen image waits are distinguishable');
    handoffHost.box.top = 500;
    handoffHost.isConnected = false;
    assert.equal(subject.snapshotHostViewport(handoffHost).intersectsViewport, false);
    assert.equal(subject.snapshotHostViewport(null), null);

    const before = reporter.entries.length;
    const payloadsBefore = reporter.payloads.size;
    const repeatedBefore = reporter.repeatedEntries;
    const scopes = Array.from({ length: 49 }, () => new Element());
    for (let pass = 0; pass < 60; pass++) {
        scopes.forEach((scope, i) => {
            subject.recordDebug('process-blurred-container', { post: i, imgFound: true }, scope);
            subject.recordDebug('schedule-fallback', { post: i, blockers: ['native-resolved'] }, scope);
        });
    }
    assert.equal(reporter.entries.length - before, 49 * 2 * 60, 'all repeated post observations are retained');
    assert.equal(reporter.payloads.size - payloadsBefore, 98, 'repeat payloads share storage without dropping observations');
    assert.equal(reporter.repeatedEntries - repeatedBefore, 49 * 2 * 59);
    assert.equal(subject.recordDebug('schedule-fallback', { post: 0, blockers: [] }, scopes[0]), true, 'state changes are retained');
    assert.equal(subject.recordDebug('schedule-fallback', { post: 0, blockers: [] }, scopes[0]), false);
    subject.recordDebug('fallback-build-failed', { post: 0, error: 'keep this failure' });
    subject.recordDebug('fallback-yielded-to-native', { post: 0 });
    const beforeFlood = reporter.entries.length;
    for (let i = 0; i < 1600; i++) {
        subject.recordDebug('schedule-fallback', { state: i }, scopes[0]);
    }
    assert.equal(reporter.entries.length, beforeFlood + 1600);
    assert.ok(reporter.entries.some(entry => entry.event === 'fallback-build-failed'));
    assert.ok(reporter.entries.some(entry => entry.event === 'fallback-yielded-to-native'));
    assert.ok(!('maxEntries' in reporter), 'the reporter has no retention cap');

    assert.equal(subject.measureScan('fast', () => { clockMs += 7; return 'result'; }), 'result');
    subject.measureScan('outer', () => subject.measureScan('nested', () => { clockMs += 90; }));
    let snapshot = subject.collectPageSnapshot();
    assert.equal(snapshot.scanTiming.batches, 2, 'nested scans are measured as one batch');
    assert.equal(snapshot.scanTiming.last.reason, 'outer');
    assert.equal(snapshot.scanTiming.maxMs, 90);
    assert.equal(snapshot.scanTiming.averageMs, 48.5);
    assert.equal(snapshot.scanTiming.slowBatches, 1);
    assert.ok(reporter.entries.some(entry => entry.event === 'scan-slow' && entry.details.includes('90')));
    assert.throws(() => subject.measureScan('throws', () => { throw new Error('scan test'); }), /scan test/);
    subject.measureScan('after-throw', () => { clockMs += 1; });
    assert.equal(subject.collectPageSnapshot().scanTiming.batches, 4, 'failed work restores scan measurement');

    const host = new Element();
    const blur = new Element('shreddit-blurred-container');
    blur.attrs.reason = 'nsfw';
    const video = new Element('video');
    Object.assign(video, { readyState: 0, networkState: 2, paused: true, ended: false, currentTime: 9.875 });
    video.attrs.src = 'https://v.redd.it/test/DASH_720.mp4?source=fallback#part';
    host.appendChild(blur);
    host.appendChild(video);
    assert.equal(subject.findNativeMediaOwner(host, blur).reason, 'native-video-present');
    assert.equal(subject.hasNativeResolvedMedia(host, blur), true, 'diagnostics preserve loading native-player ownership');
    const status = subject.describeNativeOwner(subject.findNativeMediaOwner(host, blur));
    assert.equal(status.readyState, 0);
    assert.equal(status.networkState, 2);
    assert.equal(status.currentTime, undefined, 'playback progress does not defeat state deduplication');
    assert.equal(subject.describeNativeOwner(subject.findNativeMediaOwner(host, blur), true).currentTime, 9.88);
    subject.scheduleFallbackBuild(blur, null, '/comments/abc/');
    const afterFirstSchedule = reporter.entries.length;
    const repeatedBeforeProgress = reporter.repeatedEntries;
    video.currentTime = 30;
    subject.scheduleFallbackBuild(blur, null, '/comments/abc/');
    assert.equal(reporter.entries.length, afterFirstSchedule + 2);
    assert.equal(reporter.repeatedEntries, repeatedBeforeProgress + 2, 'repeat observations are counted and retained without playback-time churn');
    video.error = { code: 3, message: 'native decode error' };
    subject.scheduleFallbackBuild(blur, null, '/comments/abc/');
    const nativeError = reporter.entries.find(entry => entry.event === 'native-media-error');
    assert.ok(nativeError, 'native player errors are retained');
    assert.ok(nativeError.details.includes('native decode error'));
    assert.equal(subject.hasNativeResolvedMedia(host, blur), true, 'error diagnostics do not replace native playback');
    video.customLayer = new Element();
    assert.equal(subject.findNativeMediaOwner(host, blur), null, 'fallback video is not reported as the native owner');
    video.customLayer = null;
    host.children = [new Element('iframe')];
    assert.equal(subject.findNativeMediaOwner(host, blur).reason, 'native-iframe-present');
    assert.equal(subject.describeNativeOwner(subject.findNativeMediaOwner(host, blur), true).playbackState, 'not-inspected');

    const samples = Array.from({ length: 20 }, (_, i) => {
        const mediaHost = new Element();
        mediaHost.box = { width: 320, height: 240, top: i === 19 ? 0 : -1000, bottom: i === 19 ? 240 : -760 };
        const mediaBlur = new Element('shreddit-blurred-container');
        mediaBlur.attrs.reason = 'nsfw';
        mediaHost.appendChild(mediaBlur);
        mediaHost.appendChild(new Element('iframe'));
        return mediaBlur;
    });
    const media = subject.collectMediaDiagnostics(samples);
    assert.equal(media.totalContainers, 20);
    assert.equal(media.posts.length, 20, 'exports include every matching post');
    assert.equal(media.posts[0].inViewport, true, 'visible posts are sampled before old feed entries');
    assert.equal(media.posts[0].nativeOwner.reason, 'native-iframe-present');

    const challengeUrl = 'https://www.reddit.com/r/test/?solution=PRIVATE_SOLUTION&JSC%5Ftoken=PRIVATE_TOKEN&js_challenge=1&jsc_orig_r=PRIVATE_ORIGIN&cf_chl_test=PRIVATE_CF&sort=new#top';
    context.location.href = challengeUrl;
    subject.recordDebug('url-example', { nested: [{ url: challengeUrl }], error: 'Fetch failed at ' + challengeUrl, media: video.attrs.src });
    reporter.registerSource('redaction-test', () => ({ page: challengeUrl }));
    const report = reporter.format();
    assert.ok(!report.includes('PRIVATE_'), 'challenge tokens are stripped from headers, snapshots, events, and error text');
    assert.ok(report.includes('https://www.reddit.com/r/test/?sort=new#top'));
    assert.ok(report.includes(video.attrs.src), 'media source query/hash diagnostics remain intact');
    assert.equal(context.location.href, challengeUrl, 'redaction never changes the actual page URL');
    assert.ok(reporter.entries.at(-1).details.includes('sort=new') && !reporter.entries.at(-1).details.includes('PRIVATE_'));
    context.window.log();
    assert.ok(!(await downloads.at(-1).blob.text()).includes('PRIVATE_'), 'downloads use the sanitized report');
}

async function run() {
    const reporter = subject.sharedLog;
    const oldLog = [
        'Events retained: 2; retention: complete session', '',
        'URL dictionary (substitute tokens to recover full URLs):',
        '@url_1 = https://i.redd.it/example.jpg', '',
        'Repeated event details (substitute tokens to recover JSON):',
        '@detail1 = {"src":"@url_1","literal":"@url1"}', '',
        'Events', '[+2ms] test: old', '@detail1', '', '[+2ms] test: old', '@detail1'
    ].join('\r\n');
    assert.equal(restoreReferences(oldLog).split('{"src":"https://i.redd.it/example.jpg","literal":"@url1"}').length, 3);
    assert.throws(() => restoreReferences(oldLog.replace('retained: 2', 'retained: 3')), /Incomplete/);
    const repeated={src:'https://preview.redd.it/repeated.jpg?width=1080&s=SIGNED#fragment',nested:{complete:true,naturalWidth:750},literal:'@detail1 #1 @url1'};
    for(let i=0;i<12;i++) subject.recordDebug('repeat-format-test',repeated);
    reporter.entries[0].timestamp = new Date(Date.parse(reporter.startedAt) + 123).toISOString();
    reporter.entries[1].timestamp = new Date(Date.parse(reporter.startedAt) - 10).toISOString();
    reporter.record('@detail_1','reference-like-name',{literal:'preserve this source name'});
    const repeatReport=reporter.format();
    assert.ok(repeatReport.includes('Repeated events (ordered references in Events)'));
    assert.ok(repeatReport.includes('Diagnostic summary'));
    assert.ok(repeatReport.includes('#1 #1'), 'references at the same millisecond keep their multiplicity');
    assert.throws(() => restoreReferences(repeatReport.replace('#1 = ', '#9 = ')), /Missing event/);
    const restoredReport=restoreReferences(repeatReport);
    assert.ok(restoredReport.includes('@detail_1: reference-like-name'),'reference-like source/event names remain literal');
    const restoredLines=restoredReport.split('\n');
    const events=restoredLines.flatMap((line,i)=>line.includes('image-recreation: repeat-format-test')?[i]:[]);
    assert.equal(events.length,12,'payload references retain every event and timestamp');
    for(const [position,index] of events.entries()) {
        assert.deepEqual(JSON.parse(restoredLines[index+1]),repeated,'nested payloads and literal reference-like strings round-trip');
        const offset=Number(restoredLines[index].match(/^\[([+-]?\d+)ms\]/)[1]);
        assert.equal(new Date(Date.parse(reporter.startedAt)+offset).toISOString(), reporter.entries[position].timestamp,
            'compact timestamps restore exact millisecond UTC time, including negative offsets');
    }
    subject.recordDebug('test-media-failure', { error: 'Post JSON HTTP 503', source: 'https://v.redd.it/test/DASH_720.mp4' });
    const formatted = reporter.format();
    const eventLines = formatted.split('\n');
    const failureLine = eventLines.findIndex(line => line.includes('image-recreation: test-media-failure'));
    assert.deepEqual(JSON.parse(eventLines[failureLine + 1]), {
        error: 'Post JSON HTTP 503', source: 'https://v.redd.it/test/DASH_720.mp4'
    }, 'compact event JSON preserves every field');
    assert.ok(!eventLines[failureLine + 1].includes('\n'));
    for (const origin of ['a','b','a','b']) reporter.record(origin, 'same-body', repeated);
    const replay = restoreReferences(reporter.format()).split('\nEvents\n')[1].split('\n');
    assert.deepEqual(replay.filter(line => line.endsWith(': same-body')).map(line => line.split('] ')[1]),
        ['a: same-body','b: same-body','a: same-body','b: same-body']);
    assert.ok(eventLines[failureLine + 1].includes('"error":"Post JSON HTTP 503"'), 'events use compact JSON');
    const version = source.match(/@version\s+(\S+)/)[1];
    assert.ok(formatted.includes('"version": "' + version + '"'));
    assert.ok(formatted.includes('"debugConsole": false'));
    assert.ok(formatted.includes('"scrollY": 1200'));
    assert.ok(formatted.includes(context.location.href));
    assert.ok(formatted.includes(context.navigator.userAgent));
    assert.ok(formatted.includes('test-media-failure'));
    assert.ok(formatted.includes('Post JSON HTTP 503'));
    reporter.registerSource('broken-snapshot', () => { throw new Error('snapshot unavailable'); });
    assert.ok(reporter.format().includes('snapshot unavailable'), 'one failed snapshot does not block log export');

    assert.equal(context.window.log(), 'reddit-nsfw-log.txt');
    assert.equal(downloads[0].name, 'reddit-nsfw-log.txt');
    assert.equal(await downloads[0].blob.text(), reporter.format(), 'download uses the shared report formatter');
    assert.equal(context.window.redditNSFWExportLog, context.window.log);
    assert.equal(context.window.redditImageRecreationExportLog(), 'reddit-nsfw-log.txt');
    for (const callback of timers.values()) callback();
    timers.clear();
    assert.equal(revoked.length, 2, 'download object URLs are released');

    subject.ensureLogControl();
    subject.ensureLogControl();
    assert.equal(document.body.children.length, 1, 'rescans retain one log control');
    const host = document.body.children[0];
    const root = host.shadowRoot;
    const button = root.getElementById('copy');
    const panel = root.getElementById('panel');
    const text = root.getElementById('text');
    const status = root.getElementById('status');
    assert.ok(root.markup.includes('position: fixed !important'));
    assert.ok(root.markup.includes('calc(100vw - 32px)'));
    assert.ok(root.markup.includes('aria-label="Diagnostic log" readonly'));
    host.remove();
    subject.ensureLogControl();
    assert.equal(document.body.children[0], host, 'Reddit rerender reattaches the existing control');

    let copied;
    let completeCopy;
    context.navigator.clipboard = { writeText(value) {
        copied = value;
        return new Promise(resolve => { completeCopy = resolve; });
    } };
    const copying = button.emit('click');
    assert.equal(button.disabled, true, 'copy feedback covers a pending clipboard write');
    completeCopy();
    await copying;
    assert.equal(copied, reporter.format(), 'clipboard contains the same diagnostics as a download');
    assert.equal(button.disabled, false);
    assert.equal(button.textContent, 'Copied!');
    assert.equal(panel.hidden, true);
    assert.ok(status.textContent.includes('Log copied'));
    for (const callback of timers.values()) callback();
    timers.clear();
    assert.equal(button.textContent, 'Copy log');

    context.navigator.clipboard.writeText = async () => { throw new Error('Clipboard permission denied'); };
    await button.emit('click');
    assert.equal(panel.hidden, false);
    assert.equal(text.value, reporter.format());
    assert.ok(text.value.includes('Clipboard permission denied'));
    assert.equal(activeElement, text);
    assert.equal(text.selectionStart, 0);
    assert.equal(text.selectionEnd, text.value.length, 'the full log is selected for manual copying');
    assert.equal(button.disabled, false);
    assert.equal(button.textContent, 'Copy log');
    await root.getElementById('download').emit('click');
    assert.equal(downloads.at(-1).name, 'reddit-nsfw-log.txt');
    let prevented = false;
    await root.emit('keydown', { key: 'Escape', preventDefault() { prevented = true; } });
    assert.equal(prevented, true);
    assert.equal(panel.hidden, true);
    assert.equal(activeElement, button, 'closing the panel restores button focus');

    delete context.navigator.clipboard;
    await button.emit('click');
    assert.equal(panel.hidden, false, 'browsers without a clipboard API also get manual copying');
    await root.getElementById('close').emit('click');
    assert.equal(panel.hidden, true);

    context.location.href = 'https://sh.reddit.com/r/another/';
    context.navigator.clipboard = { writeText: async value => { copied = value; } };
    await button.emit('click');
    assert.ok(copied.includes(context.location.href), 'copy takes a fresh snapshot after client-side navigation');
    assert.equal(panel.hidden, true, 'successful retry closes the manual fallback');
    await checkDiagnostics(reporter);
    checkCompactUrls();
    checkSnapshotImageRows();
    checkNativeLoading(reporter);
    context.location.href = context.location.origin + context.location.pathname;
    await checkSilentRecovery(reporter);
    await checkRecoveryTargets(reporter);
    checkExternalOwnership(reporter);
    checkEmbedDiagnostics(reporter);
    await checkInlinePlayback(reporter);
    checkDirectGif(reporter);
    checkIncidentSummary(reporter);
    checkBackdropSharing();
    checkPerformanceDiagnostics(reporter);
    checkResourceTiming(reporter);
    await button.emit('click');
    assert.ok(!copied.includes('PRIVATE_'), 'clipboard writes use the sanitized report');
    context.navigator.clipboard.writeText = async () => { throw new Error('Clipboard permission denied'); };
    await button.emit('click');
    assert.ok(!text.value.includes('PRIVATE_'), 'manual-copy text also strips challenge tokens');
    const beforeUncapped = reporter.entries.length;
    for (let i = 0; i < 5000; i++) reporter.record('test', 'uncapped-event', { i });
    assert.equal(reporter.entries.length, beforeUncapped + 5000, 'history is preserved beyond the old cap');
    assert.deepEqual(Array.from(reporter.entries.slice(beforeUncapped),entry=>JSON.parse(entry.details).i),
        Array.from({length:5000},(_,i)=>i), 'every payload remains in its original order');
    const compressed = reporter.format();
    const expanded = restoreReferences(compressed);
    assert.ok(compressed.length < expanded.length * 0.8, 'repeated scans substantially shrink the timeline');
    assert.ok(compressed.indexOf('Diagnostic summary') < compressed.indexOf('\nSnapshots\n'));
    assert.ok(compressed.includes('HTTP 403') && compressed.includes('direct GIF preview failure'));
    const expected = reporter.entries.map(entry => {
        const offset = Date.parse(entry.timestamp) - Date.parse(reporter.startedAt);
        const stamp = '[' + (offset < 0 ? '' : '+') + offset + 'ms] ';
        return stamp + entry.source + ': ' + entry.event + (entry.details ? '\n' + entry.details : '');
    });
    const actual = expanded.split('\nEvents\n')[1].trimEnd().split('\n\n');
    assert.equal(actual.length, expected.length);
    expected.forEach((value, index) => assert.equal(actual[index], value, 'timeline row ' + index));
    assert.match(expanded.slice(0, 1000), /Export metrics: .*formatMs.*reportChars/);
    const counters = subject.collectPageSnapshot().sessionCounts;
    assert.equal(counters.events, reporter.entries.length);
    assert.equal(counters.uniquePayloads, reporter.payloads.size);
    assert.ok(counters.uniquePayloadChars > 0 && counters.tracedImageSources > 0);
    assert.equal(expanded.split('test: uncapped-event').length - 1, 5000, 'all exported events retain their timestamps');
    assert.ok(expanded.includes('{"i":0}') && expanded.includes('{"i":4999}'));
    assert.ok(!reporter.format().includes('events discarded'));
    console.log('[check-log-controls] Passed automatic inline embed and GIF recovery, backdrop source sharing, card reuse, media retirement, lightboxes, moved images, nested player diagnostics, bounded silent retry and native handoff, copy/download controls, complete-session retention, shared repeat payloads, lossless report references, coalesced native callbacks, complete observed request timing, compact event details, scan timing, foreground timer/frame gaps, native load handoff/sizing, native-player diagnostics, complete snapshots, and URL redaction checks.');
}


async function checkSilentRecovery(reporter) {
    const host = new Element(); host.isConnected = true;
    const blur = new Element('shreddit-blurred-container'); blur.attrs.reason = 'nsfw';
    const image = new Element('img'); image.attrs.src = 'https://preview.redd.it/pending-native.jpg?s=signed';
    image.box = { width: 700, height: 540, top: 80, bottom: 620, left: 40, right: 740 };
    image.complete = false; image.naturalWidth = image.naturalHeight = 0;
    image.closest = selector => selector === '[slot="post-media-container"]' ? host : null;
    host.appendChild(blur); host.appendChild(image);
    let requests = 0;
    context.fetch = async () => { requests++; return { ok: false, status: 403, headers: { get: () => null } }; };
    subject.buildFallback(blur, image, context.location.href);
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(host.querySelector(':scope > .tm-nsfw-overlay'), null);
    assert.equal(host.querySelector('button'), null);
    assert.equal(subject.customTargets.get(host).phase, 'stopped', 'do not retry a 403');
    assert.ok(reporter.entries.some(e => e.event === 'fetch-post-data-failed' && e.details.includes('403')),
        'the recovery failure remains in the complete log');
    const recoveryState = JSON.parse(reporter.entries.filter(e => e.event === 'fallback-recovery-state').at(-1).details);
    assert.equal(recoveryState.nativeOwner, null, 'recovery logging records why no native image owner was accepted');
    assert.ok(recoveryState.nativeImages.images[0].renderState, JSON.stringify(recoveryState));
    assert.equal(recoveryState.nativeImages.images[0].renderState.candidate, true);
    assert.equal(recoveryState.nativeImages.images[0].renderState.visible, true);
    assert.equal(recoveryState.nativeImages.images[0].renderState.sourceBlurred, false);
    assert.equal(recoveryState.nativeImages.images[0].renderState.intersectsViewport, true,
        'recovery logging records the image itself in the viewport');
    assert.equal(recoveryState.hostVisualState.backgroundImage, 'none',
        'recovery logging records host background imagery that may not be represented by an img element');
    assert.equal(recoveryState.blurVisualState.filter, 'none',
        'recovery logging records visual styles on Reddit\'s blur wrapper');
    image.complete = true;
    subject.handleNativeImageEvent({ type: 'error', target: image });
    assert.equal(recoveryState.nativeImagePending, true);
    const latest = () => JSON.parse(reporter.entries.filter(e => e.event === 'fallback-recovery-state').at(-1).details);
    assert.equal(latest().nativeImagePending, false, 'native failure is tracked silently');
    subject.scheduleFallbackBuild(blur, image, context.location.href);
    assert.equal(requests, 1, 'scans never repeat rejected requests');
    image.naturalWidth = 750; image.naturalHeight = 900;
    subject.scheduleFallbackBuild(blur, image, context.location.href);
    assert.ok(!subject.customTargets.has(host));
    const suppressedState = latest();
    assert.equal(suppressedState.nativeOwner.reason, 'visible-loaded-image');
    assert.equal(suppressedState.hostVisualState.backgroundImage, 'none');
    assert.equal(suppressedState.blurVisualState.tag, 'shreddit-blurred-container');
    assert.equal(suppressedState.lastResolvedNativeImage.imageConnected, true);
    assert.equal(suppressedState.lastResolvedNativeImage.sourceMatches, true);
    context.performance.getEntriesByName = () => [{ startTime: 200, duration: 150, responseEnd: 350,
        requestStart: 80, responseStart: 100, transferSize: 1024, decodedBodySize: 800, initiatorType: 'img' }];
    subject.handleNativeImageEvent({ type: 'load', target: image });
    const loaded = JSON.parse(reporter.entries.filter(entry => entry.event === 'native-image-load').at(-1).details);
    const loadedState = loaded.imageState;
    assert.ok(Number.isFinite(loadedState.sourceObservedWaitMs), 'native load logs source-observation-to-load wait');
    assert.equal(loaded.imageViewport.intersectsViewport, true);
    assert.equal(loaded.resourceTimings[0].durationMs, 150,
        'native load directly links the matching request phases and duration to its image ID');
    const recentHost = new Element(); recentHost.isConnected = true;
    const recentBlur = new Element('shreddit-blurred-container'); recentBlur.attrs.reason = 'nsfw';
    const recentImage = new Element('img'); recentImage.attrs.src = 'https://preview.redd.it/recently-resolved.jpg';
    recentImage.complete = true; recentImage.naturalWidth = 750; recentImage.naturalHeight = 1100;
    recentHost.appendChild(recentBlur); recentHost.appendChild(recentImage);
    assert.equal(subject.findNativeMediaOwner(recentHost, recentBlur)?.reason, 'visible-loaded-image');
    recentImage.remove();
    await subject.buildFallback(recentBlur, recentImage, context.location.href);
    assert.equal(recentHost.querySelector('button'), null);
    const detachedState = JSON.parse(reporter.entries.filter(entry =>
        entry.event === 'fallback-recovery-state').at(-1).details);
    assert.equal(detachedState.lastResolvedNativeImage.src, 'https://preview.redd.it/recently-resolved.jpg');
    assert.equal(detachedState.lastResolvedNativeImage.imageConnected, false,
        'failed-recovery diagnostics retain whether Reddit detached the last usable image');
    assert.equal(detachedState.lastResolvedNativeImage.imageInHost, false);
    assert.equal(subject.describeLastNativeImageResolution(recentHost, context.location.href).imageId,
        detachedState.lastResolvedNativeImage.imageId,
        'the same compact image observation is available to timer and control traces');
    delete context.performance.getEntriesByName;
    delete context.fetch;
}

function mediaCard() {
    const host = new Element();
    host.isConnected = true;
    host.box = { top: 40, bottom: 654, left: 20, right: 752, width: 732, height: 614 };
    const blur = new Element('shreddit-blurred-container');
    blur.attrs.reason = 'nsfw';
    host.appendChild(blur);
    return { host, blur };
}

async function checkRecoveryTargets(reporter) {
    const { host, blur } = mediaCard();
    const href = context.location.href;
    const flush = () => new Promise(resolve => setImmediate(resolve));
    const active = () => subject.customTargets.get(host);

    let complete;
    context.fetch = () => new Promise(resolve => { complete = resolve; });
    subject.buildFallback(blur, null, href);
    assert.equal(active().phase, 'loading');
    assert.equal(host.querySelector('button'), null);
    const previousPath = context.location.pathname;
    context.location.pathname = '/r/test/comments/other/';
    context.location.href = context.location.origin + context.location.pathname;
    complete({ ok: true, json: async () => [{ data: { children: [{ data: { url: 'https://i.redd.it/old.jpg' } }] } }] });
    await flush();
    assert.equal(active(), undefined, 'old metadata cannot populate a reused card');
    assert.equal(host.dataset.tmOverlayBuilt, undefined);
    assert.equal(reporter.entries.at(-1).event, 'fallback-target-changed');

    subject.buildFallback(blur, null, context.location.href);
    const stale = active();
    context.location.pathname = '/r/test/comments/third/';
    context.location.href = context.location.origin + context.location.pathname;
    subject.scheduleFallbackBuild(blur, null, context.location.href);
    assert.equal(active(), undefined, 'card reuse releases the old attempt');
    context.fetch = async () => ({ ok: false, status: 403 });
    await subject.buildFallback(blur, null, context.location.href);
    const retry = active();
    assert.notEqual(retry, stale);
    complete({ ok: false, status: 503 });
    await flush();
    assert.equal(active(), retry, 'late completion leaves the newer attempt alone');
    assert.equal(retry.phase, 'stopped');

    // Integrity scans recheck native ownership, viewport and Retry-After before one retry.
    const before = clockMs;
    const card = mediaCard();
    const rescan = () => subject.scheduleFallbackBuild(card.blur, null, context.location.href);
    let requests = 0;
    context.fetch = async () => {
        requests++;
        return {ok:false, status:503, headers:{get: name => name === 'retry-after' ? '6' : null}};
    };
    await subject.buildFallback(card.blur, null, context.location.href);
    assert.equal(subject.retryDelayMs('lookup', {status:429}), 30000);
    assert.equal(subject.retryDelayMs('lookup', {}), 3000);
    assert.equal(subject.retryDelayMs('lookup', { status: 200, timedOut: true }), 3000);
    assert.equal(subject.retryDelayMs('lookup', {status:404}), null);
    assert.equal(subject.retryDelayMs('preload'), 3000);
    const duplicate = mediaCard();
    clockMs += 1200;
    await subject.buildFallback(duplicate.blur, null, context.location.href);
    const waiting = subject.customTargets.get(duplicate.host);
    assert.equal(waiting.attempt, 0, 'a shared cooldown consumes no attempt on the second card');
    assert.equal(waiting.retryAt, subject.customTargets.get(card.host).retryAt);
    clockMs += 4799; rescan();
    assert.equal(requests, 1);
    clockMs++;
    document.visibilityState = 'hidden';
    rescan();
    document.visibilityState = 'visible';
    card.host.box.top = 4000; rescan();
    assert.equal(requests, 1);
    card.host.box.top = 40;
    rescan(); rescan();
    subject.scheduleFallbackBuild(duplicate.blur, null, context.location.href);
    await flush();
    assert.equal(waiting.attempt, 1, 'both cards join the same request at expiry');
    assert.equal(requests, 2);
    clockMs += 60000; rescan();
    assert.equal(requests, 2, 'at most one silent retry, even after repeated scans');
    assert.equal(card.host.querySelector('button'), null);
    const recovered = mediaCard();
    await subject.buildFallback(recovered.blur, null, context.location.href);
    const player = new Element('video');
    recovered.host.appendChild(player);
    clockMs += 6001;
    subject.scheduleFallbackBuild(recovered.blur, null, context.location.href);
    assert.equal(requests, 3, 'native arrival prevents a due retry');
    assert.ok(!subject.customTargets.has(recovered.host));
    clockMs = before;
    context.location.href = href;
    context.location.pathname = previousPath;
    delete context.fetch;
}

function checkExternalOwnership(reporter) {
    const { host, blur } = mediaCard();
    const viewer = new Element('div');
    const image = new Element('img');
    image.className = 'media-lightbox-img';
    image.attrs.src = 'https://preview.redd.it/visible.jpg';
    Object.assign(image, { complete: true, naturalWidth: 750, naturalHeight: 1326, box: host.box });
    host.appendChild(image);
    assert.equal(subject.findNativeMediaOwner(host, blur).reason, 'visible-loaded-image');
    const observed = subject.describeLastNativeImageResolution(host, context.location.href);
    clockMs += 40;
    subject.collectMediaDiagnostics([blur]);
    assert.equal(subject.describeLastNativeImageResolution(host, context.location.href).lastUsableAtMs,
        observed.lastUsableAtMs, 'export cannot refresh recovery state');
    const parent = new Element();
    parent.appendChild(host);
    parent.style.filter = 'blur(10px)';
    assert.equal(subject.findNativeMediaOwner(host, blur), null);
    assert.equal(subject.collectNativeImageDiagnostics(host, false, new Map(), true, blur)
        .images[0].renderState.usable, false, 'diagnostics and ownership agree above the host');
    parent.style.filter = 'none';
    image.box = { ...host.box, left: 850, right: 1582 };
    assert.equal(subject.findNativeMediaOwner(host, blur), null, 'off-card slide is not a displayed image');
    image.box = host.box;
    image.className = '';
    image.attrs.src += '?blur=40';
    assert.equal(subject.findNativeMediaOwner(host, blur), null, 'blurred siblings do not qualify');
    image.attrs.src = 'https://preview.redd.it/visible.jpg';
    image.className = 'media-lightbox-img';
    image.remove(); viewer.appendChild(image);
    assert.equal(subject.findNativeMediaOwner(host, blur).reason, 'moved-native-image');
    image.style.display = 'none';
    assert.equal(subject.findNativeMediaOwner(host, blur), null, 'hidden moved image does not buy time');
    const copy = new Element('img');
    Object.assign(copy, { complete: true, naturalWidth: 750, naturalHeight: 1326, box: host.box });
    copy.attrs.src = image.attrs.src;
    viewer.appendChild(copy);
    host.closest = selector => selector === 'shreddit-post, article' ? viewer : null;
    assert.equal(subject.findNativeMediaOwner(host, blur).reason, 'visible-post-image-copy');
    copy.attrs.src = 'https://i.redd.it/full.jpg';
    assert.equal(subject.findNativeMediaOwner(host, blur), null, 'unrelated article image is ignored');
    const original = document.querySelectorAll;
    const href = context.location.href;
    document.querySelectorAll = selector => selector.includes('zoomable-img') ? [copy] : [];
    context.location.href = href + '#lightbox';
    subject.scheduleFallbackBuild(blur, null, href);
    const state = JSON.parse(reporter.entries.filter(e => e.event === 'schedule-fallback').at(-1).details);
    assert.equal(state.nativeOwner.reason, 'same-post-lightbox');
    assert.ok(state.nativeOwner.imageId && state.samePostLightbox);
    copy.style.display = 'none';
    assert.equal(subject.findNativeMediaOwner(host, blur), null, 'URL alone cannot suppress a missing image');
    context.location.href = href;
    document.querySelectorAll = original;
}

function checkEmbedDiagnostics(reporter) {
    const { host, blur } = mediaCard();
    const loader = new Element('shreddit-async-loader');
    loader.box = host.box;
    loader.revealedSlot = new Element();
    host.appendChild(loader);
    const sample = () => {
        subject.scheduleFallbackBuild(blur, null, context.location.href);
        return JSON.parse(reporter.entries.filter(e => e.event === 'native-embed-state').at(-1).details);
    };
    const empty = sample();
    assert.equal(empty.surfaces.length, 1, 'record loader even without a player');
    const video = new Element('video');
    Object.assign(video, { readyState: 3, currentTime: 1, paused: false, videoWidth: 1080, videoHeight: 720 });
    loader.attachShadow().appendChild(video);
    video.parentElement = loader;
    const nested = sample();
    assert.equal(nested.ownerId, empty.ownerId);
    assert.equal(nested.openShadowRoots, 1);
    assert.equal(nested.surfaces[1].currentTime, 1);
    video.currentTime = 3;
    video.getVideoPlaybackQuality = () => ({totalVideoFrames: 84, droppedVideoFrames: 3});
    video.error = { code: 3, message: 'decode failed' };
    const frame = new Element('iframe');
    frame.attrs.src = 'https://example.test/stream?cf_chl_tk=PRIVATE_EMBED';
    loader.appendChild(frame);
    const post = subject.collectMediaDiagnostics([blur]).posts[0];
    assert.equal(post.nativeOwner.reason, 'revealed-embed-present', 'inspection never takes ownership from a player');
    assert.equal(post.embed.surfaces[1].nodeId, nested.surfaces[1].nodeId);
    assert.equal(post.embed.surfaces[1].currentTime, 3);
    assert.equal(post.embed.surfaces[1].error.code, 3);
    assert.equal(post.embed.surfaces[1].totalVideoFrames, 84);
    assert.equal(post.embed.surfaces[1].droppedVideoFrames, 3);
    assert.equal(post.embed.surfaces[2].playbackState, 'not-inspected');
    assert.equal(sample().surfaces[1].videoWidth, 1080);
    const count = () => reporter.entries.filter(e => e.event === 'native-embed-state').length;
    const before = count();
    document.visibilityState = 'hidden';
    sample();
    document.visibilityState = 'visible';
    host.box = { ...host.box, top: 2000, bottom: 2614 };
    sample();
    assert.equal(count(), before + 1, 'a hidden permalink keeps sampling its in-view embed, distant cards do not');
    const hidden = JSON.parse(reporter.entries.filter(e => e.event === 'native-embed-state').at(-1).details);
    assert.equal(hidden.visibility, 'hidden');
    host.box = { ...host.box, top: 40, bottom: 654 };
    const previousPath = context.location.pathname;
    context.location.pathname = '/comments/unrelated/';
    document.visibilityState = 'hidden';
    sample();
    assert.equal(count(), before + 1, 'hidden unrelated posts retain the cheap path');
    context.location.pathname = previousPath;
    document.visibilityState = 'visible';
    const embed = new Element('shreddit-embed');
    embed.attrs['embed-html'] = '<iframe src="https://example.test/PRIVATE_RAW"></iframe>';
    embed.getAttributeNames = () => Object.keys(embed.attrs);
    loader.appendChild(embed);
    const root = embed.attachShadow();
    const emptyRoot = sample().surfaces.at(-1);
    assert.equal(emptyRoot.children, 0);
    assert.equal(emptyRoot.shadowContent.directChildren, 0);
    assert.equal(emptyRoot.configuredFrame, true);
    const message = new Element('div');
    message.attrs.role = 'alert';
    message.childNodes = [{nodeType: 3, nodeValue: 'PRIVATE_ERROR'}];
    message.appendChild(new Element('button'));
    root.appendChild(message);
    const populated = sample().surfaces.at(-1);
    assert.equal(populated.nodeId, emptyRoot.nodeId);
    assert.equal(populated.children, 0, 'light DOM stays empty when Reddit renders into its shadow root');
    assert.equal(populated.shadowContent.directChildren, 1);
    assert.equal(populated.shadowContent.tags.button, 1);
    assert.equal(populated.shadowContent.alerts, 1);
    assert.equal(populated.shadowContent.hasText, true);
    assert.equal(subject.collectMediaDiagnostics([blur]).posts[0].embed.surfaces.at(-1).shadowContent.alerts, 1);
    assert.ok(!JSON.stringify(populated).includes('PRIVATE_'));
    assert.ok(subject.collectMediaDiagnostics([blur]).posts[0].embed);
    assert.equal(host.dataset.tmOverlayBuilt, undefined);
}

async function checkInlinePlayback(reporter) {
    const savedClock = clockMs;
    const { host, blur } = mediaCard();
    const embed = new Element('shreddit-embed');
    const loader = new Element('shreddit-async-loader');
    loader.box = embed.box = host.box;
    loader.revealedSlot = new Element();
    host.appendChild(loader);
    loader.appendChild(embed);
    const find = host.querySelectorAll.bind(host);
    host.querySelectorAll = selector => selector === 'shreddit-embed' ? loader.querySelectorAll(selector) : find(selector);
    const shadow = embed.attachShadow();
    const frameUrl = 'https://www.redgifs.com/ifr/example';
    embed.getAttributeNames = () => ['embed-html'];
    embed.attrs['embed-html'] = '<iframe src="' + frameUrl + '"></iframe>';
    const opened = [];
    context.window.open = (...args) => opened.push(args);
    const layer = () => host.querySelector(':scope > .tm-inline-playback');
    const scan = ms => {
        clockMs += ms;
        subject.scheduleFallbackBuild(blur, null, context.location.href);
        assert.equal(host.querySelector('button'), null, 'no scripted playback button');
        return layer()?.shadowRoot.children[0] ?? null;
    };
    document.visibilityState = 'hidden';
    assert.equal(scan(1500), null);
    document.visibilityState = 'visible';
    assert.equal(scan(1500), null, 'background startup cannot count as visible failure');
    assert.equal(scan(1199), null);
    const frame = scan(301);
    assert.equal(frame.tagName, 'IFRAME');
    assert.equal(frame.src, frameUrl);
    assert.equal(frame.referrerPolicy, 'no-referrer');
    assert.ok(!frame.getAttribute('sandbox').includes('allow-popups'));
    assert.equal(shadow.children.length, 0, 'Reddit owns its own shadow tree');
    assert.equal(scan(100), frame, 'our own iframe does not cancel or duplicate recovery');
    await frame.emit('load');
    assert.equal(layer().style.visibility, 'visible');
    assert.equal(scan(1500), frame);
    const snapshot = subject.collectMediaDiagnostics([blur]).posts[0];
    assert.equal(snapshot.embed.surfaces.some(s => s.tag === 'iframe'), false);
    assert.equal(snapshot.inlinePlayback.phase, 'frame-load');
    const nativeFrame = new Element('iframe');
    shadow.appendChild(nativeFrame);
    assert.equal(scan(1500), null, 'native frame takes over');
    assert.equal(nativeFrame.isConnected, true);
    await frame.emit('load');
    assert.equal(layer(), null, 'late load cannot resurrect retired recovery');
    nativeFrame.remove();
    scan(1500);
    const pending = scan(1500);
    shadow.appendChild(nativeFrame);
    await pending.emit('load');
    assert.equal(layer(), null, 'native arrival before completion prevents display');
    nativeFrame.remove();
    for (const bad of ['https://www.redgifs.com.other.test/ifr/id', 'javascript:alert(1)', 'https://www.redgifs.com/ifr/id/extra']) {
        embed.attrs['embed-html'] = '<iframe src="' + bad + '"></iframe>';
        scan(1500);
        assert.equal(scan(1500), null);
    }
    embed.attrs['embed-html'] = '<iframe src="' + frameUrl + '"></iframe>';
    shadow.textContent = 'PRIVATE_MESSAGE';
    scan(1500);
    assert.equal(scan(1500), null, 'a visible text-only response is not empty');
    shadow.textContent = '';
    embed.attrs['aria-busy'] = 'true';
    scan(1500);
    assert.equal(scan(1500), null, 'a busy embed is not a failure');
    embed.remove();
    const video = new Element('video');
    Object.assign(video, { readyState: 0, networkState: 3, paused: true, currentTime: 0, box: host.box,
        error: { code: 4, message: 'Failed to open media' }, videoWidth: 0, videoHeight: 0 });
    video.attrs.src = 'https://preview.redd.it/example.gif?width=360&format=mp4&s=signed';
    loader.attachShadow().appendChild(video);
    assert.equal(scan(1500), null);
    const gif = scan(1500);
    assert.equal(gif.tagName, 'IMG');
    assert.equal(gif.src, 'https://i.redd.it/example.gif');
    assert.equal(layer().style.visibility, 'hidden');
    Object.assign(gif, { naturalWidth: 480, naturalHeight: 640 });
    await gif.emit('load');
    assert.equal(layer().style.visibility, 'visible');
    assert.equal(scan(1500), gif, 'the same GIF is not requested twice');
    video.error = null;
    assert.equal(scan(1500), null, 'a paused or loading video stays native');
    video.error = { code: 4 };
    scan(1500);
    const stale = scan(1500);
    video.attrs.src = 'https://preview.redd.it/other.gif?format=mp4';
    await stale.emit('load');
    assert.equal(layer(), null, 'replaced sources invalidate the completion');
    scan(1500);
    const broken = scan(1500);
    await broken.emit('error');
    assert.equal(scan(1500), null);
    assert.equal(scan(1500), null, 'a failed original does not create a request loop');
    video.attrs.src = 'https://preview.redd.it/timeout.gif?format=mp4';
    const oldTimers = new Set(timers.keys());
    scan(1500);
    const stalled = scan(1500);
    const added = [...timers].filter(([id]) => !oldTimers.has(id));
    assert.equal(added.length, 1);
    added[0][1]();
    assert.equal(layer(), null, 'timeout removes the substitute');
    await stalled.emit('load');
    assert.equal(scan(1500), null, 'late load cannot revive a timed out attempt');
    video.getVideoPlaybackQuality = () => ({totalVideoFrames: 12, droppedVideoFrames: 0});
    scan(1500);
    assert.equal(scan(1500), null, 'a player with frames is left alone');
    delete video.getVideoPlaybackQuality;
    video.attrs.src = 'https://preview.redd.it/example.gif?format=mp4&blur=40';
    scan(1500);
    assert.equal(scan(1500), null, 'never derive a recovery URL from a blurred source');
    assert.equal(host.dataset.tmOverlayBuilt, undefined);
    assert.equal(opened.length, 0, 'neither recovery opens a tab');
    assert.ok(reporter.entries.some(e => e.event === 'inline-playback' && e.details.includes('image-load')));
    assert.ok(reporter.entries.some(e => e.event === 'inline-playback' && e.details.includes('error')));
    delete context.window.open;
    clockMs = savedClock;
}

function checkIncidentSummary(reporter) {
    const url = 'https://www.reddit.com/comments/probe/';
    const emit = (event, data) => subject.recordDebug(event, {normalizedPostUrl: url, ...data});
    const image = { imageId: 46, src: 'https://i.redd.it/example.gif' };
    const embed = { visibility: 'visible', viewport: {intersectsViewport:true},
        surfaces:[{tag:'shreddit-embed',nodeId:8,visible:true,configuredFrame:true,children:0,shadowContent:{directChildren:0}}] };
    emit('native-embed-state', embed);
    emit('native-image-load', { src:image.src, imageState:{imageId:46,usable:true},
        imageViewport:{visibility:'visible',intersectsViewport:true} });
    emit('native-image-preload', { ...image, viewport: {intersectsViewport:false} });
    emit('native-embed-state', embed);
    emit('native-image-load', { src:image.src, imageState:{imageId:46,usable:true},
        imageViewport:{visibility:'visible',intersectsViewport:true} });
    emit('native-embed-state', { ...embed, visibility:'hidden' });
    const original = reporter.snapshots['image-recreation'];
    reporter.snapshots['image-recreation'] = () => ({mediaDiagnostics:{posts:[
        {normalizedPostUrl:url, inViewport:false, embed:{surfaces:[{tag:'video',error:{code:4}}]}}
    ]}});
    const text = reporter.format().split('\nSnapshots\n')[0];
    reporter.snapshots['image-recreation'] = original;
    assert.ok(text.includes('probe / configured embed with no child elements (node 8) | 2 at'));
    assert.ok(text.includes('probe / promoted offscreen, loaded in view | 1 at'), 'earlier identical load preceded promotion');
    assert.ok(text.includes('probe / video error 4 at export (offscreen)'));
}

function checkDirectGif(reporter) {
    const { host, blur } = mediaCard();
    const video = new Element('video');
    Object.assign(video, { readyState: 0, networkState: 3, paused: true, currentTime: 0, box: host.box,
        error: { code: 4 }, videoWidth: 0, videoHeight: 0 });
    video.attrs.src = 'https://preview.redd.it/direct.gif?format=mp4';
    host.appendChild(video);
    const samples = () => reporter.entries.filter(entry => entry.event === 'direct-gif-state')
        .map(entry => JSON.parse(entry.details));
    const scan = () => subject.scheduleFallbackBuild(blur, null, context.location.href);
    document.visibilityState = 'hidden';
    scan();
    document.visibilityState = 'visible';
    assert.equal(samples().length, 0);
    scan();
    clockMs += 1500;
    scan();
    assert.equal(samples().at(-1).observations, 2);
    assert.equal(samples().at(-1).elapsedMs, 1500);
    assert.equal(samples().at(-1).failedPreview, true);
    video.error = null;
    video.currentTime = 3;
    scan();
    assert.equal(samples().at(-1).failedPreview, false);
    assert.equal(samples().at(-1).currentTime, 3);
    assert.equal(host.children.length, 2, 'direct players remain untouched');
    assert.equal(subject.customTargets.has(host), false);
}

function checkBackdropSharing() {
    const { host } = mediaCard();
    const src = 'https://preview.redd.it/backdrop.gif?auto=webp';
    context.performance.getEntriesByName = name => name === src ? [
        { startTime: 50, duration: 132, responseEnd: 182, transferSize: 321, initiatorType: 'img' },
        { startTime: 100, duration: 66, responseEnd: 166, transferSize: 0, initiatorType: 'fetch' }
    ] : [];
    const bg = new Element('img');
    bg.attrs.src = src;
    bg.className = 'post-background-image-filter';
    host.appendChild(bg);
    const read = () => subject.collectPageSnapshot().backgroundRequests.find(r => r.src === src);
    subject.collectNativeImageDiagnostics(host);
    assert.equal(read().otherImageIds.length, 0);
    const breakdown = () => subject.collectPageSnapshot().backdropUsage;
    assert.equal(breakdown().backgroundOnly.sources, 1);
    assert.equal(breakdown().backgroundOnly.imageRequests, 1, 'exclude non-image timings from the image summary');
    assert.equal(breakdown().backgroundOnly.reportedTransferBytes, 321);
    const foreground = new Element('img');
    foreground.attrs.src = 'https://i.redd.it/backdrop.gif';
    host.appendChild(foreground);
    subject.collectNativeImageDiagnostics(host);
    assert.equal(read().otherImageIds.length, 0, 'distinct preview and original URLs stay separate');
    foreground.attrs.src = src;
    subject.collectNativeImageDiagnostics(host);
    subject.collectNativeImageDiagnostics(host);
    foreground.remove();
    assert.equal(read().otherImageIds.length, 1, 'exact reuse survives removal and repeated sampling');
    assert.equal(read().backgroundImageIds.length, 1);
    assert.notEqual(read().backgroundImageIds[0], read().otherImageIds[0]);
    assert.equal(bg.attrs.src, src);
    assert.equal(read().requestCount, 2, 'all matching timeline entries stay available in the raw rows');
    assert.equal(breakdown().backgroundOnly.sources, 0, 'later sharing reclassifies the URL');
    assert.equal(breakdown().shared.sources, 1);
    assert.equal(breakdown().shared.imageRequests, 1);
    assert.equal(read().durationsMs[0], 132);
    delete context.performance.getEntriesByName;
    assert.equal(breakdown().shared.untimedSources, 1, 'unavailable timing cannot imply an avoided request');
}

function checkNativeLoading(reporter) {
    const host = new Element(); host.isConnected = true;
    const overlay = new Element();
    subject.customTargets.set(host, { phase: 'loading' });
    const blur = new Element('shreddit-blurred-container'); blur.attrs.reason = 'nsfw';
    const image = new Element('img');
    image.attrs.src = 'https://preview.redd.it/native.jpg?width=1080&auto=webp&s=signed';
    image.box = { width: 700, height: 900 };
    image.closest = selector => selector === '[slot="post-media-container"]' ? host : null;
    host.appendChild(blur); host.appendChild(image);
    const queryAll = host.querySelectorAll.bind(host);
    let nativeImageReads = 0;
    host.querySelectorAll = selector => {
        if (selector === 'img') nativeImageReads++;
        return queryAll(selector);
    };
    subject.recordNativeImageState(host, context.location.href);
    const before = reporter.entries.filter(entry => entry.event === 'native-image-state').length;
    subject.recordNativeImageState(host, context.location.href);
    assert.equal(reporter.entries.filter(entry => entry.event === 'native-image-state').length, before + 1,
        'unchanged native image/layout observations retain timestamps');
    Object.assign(image, { complete: true, naturalWidth: 750, naturalHeight: 1105 });
    subject.handleNativeImageEvent({ type: 'load', target: image });
    assert.ok(!subject.customTargets.has(host), 'native load cancels silent recovery immediately');
    const loaded = reporter.entries.filter(entry => entry.event === 'native-image-load').at(-1);
    assert.ok(loaded.details.includes('native.jpg'));
    const timerCount = timers.size;
    const readsBeforeBurst = nativeImageReads;
    for (let i=0;i<20;i++) subject.handleNativeImageEvent({ type: 'load', target: image });
    assert.equal(nativeImageReads, readsBeforeBurst, 'load bursts avoid rescanning all host images');
    assert.equal(timers.size, timerCount, 'duplicate native loads share one follow-up per host');
    assert.ok(subject.collectPageSnapshot().scanTiming.byReason['native-image-event'].batches >= 21,
        'native event work contributes to measured script cost');
    image.box.height = 540;
    for (const [id, callback] of [...timers]) { timers.delete(id); callback(); }
    const state = JSON.parse(reporter.entries.filter(entry => entry.event === 'native-image-state').at(-1).details);
    assert.equal(state.nativeImages.images[0].renderedBox.height, 540, 'post-load sizing changes are retained');
    const signedSrc = image.attrs.src;
    subject.handleNativeImageEvent({ type: 'error', target: image });
    assert.ok(reporter.entries.some(entry => entry.event === 'native-image-error'));
    assert.equal(image.attrs.src, signedSrc, 'diagnostics never rewrite native signed image sources');
    const beforeFallback = reporter.entries.length;
    image.closest = selector => selector === '.tm-unblur-media-layer' ? overlay : host;
    subject.handleNativeImageEvent({ type: 'load', target: image });
    assert.equal(reporter.entries.length, beforeFallback, 'fallback images do not enter native loading diagnostics');
    const inventoryHost = new Element();
    for (let i=0;i<10;i++) inventoryHost.appendChild(new Element('img'));
    assert.equal(subject.collectNativeImageDiagnostics(inventoryHost).images.length, 10);
    assert.equal(subject.collectNativeImageDiagnostics(inventoryHost).total, 10);
    image.closest = selector => selector === '[slot="post-media-container"]' ? host : null;
    let resourceReads = 0;
    context.performance.getEntriesByName = () => {
        resourceReads++;
        return [{ startTime: 200, duration: 150, responseEnd: 350, requestStart: 0, responseStart: 0,
            transferSize: 0, decodedBodySize: 0, initiatorType: 'img' },
            { startTime: 400, duration: 10, responseEnd: 410, initiatorType: 'img' }];
    };
    subject.collectNativeImageDiagnostics(host);
    assert.equal(resourceReads, 0, 'resource timing is queried only on export');
    const timed = subject.collectNativeImageDiagnostics(host, true).images[0];
    const clone = new Element('img'); clone.attrs.src = image.attrs.src; host.appendChild(clone);
    const identity = subject.collectNativeImageDiagnostics(host).images;
    assert.notEqual(identity[0].imageId, identity[1].imageId, 'same-source native clones have distinct identities');
    assert.equal(subject.collectNativeImageDiagnostics(host).images[0].imageId, identity[0].imageId,
        'image identity remains stable across snapshots');
    subject.handleNativeImageEvent({ type: 'load', target: image });
    const identifiedLoad = JSON.parse(reporter.entries.filter(e => e.event === 'native-image-load').at(-1).details);
    assert.equal(identifiedLoad.imageState.imageId, identity[0].imageId, 'native event identity matches its snapshot element');
    assert.equal(identifiedLoad.imageState.firstSeenMs, identity[0].firstSeenMs);
    const originalClock = clockMs; clockMs += 10;
    image.attrs.src = 'https://preview.redd.it/replaced-source.jpg';
    const changedSource = subject.collectNativeImageDiagnostics(host).images[0];
    assert.equal(changedSource.imageId, identity[0].imageId, 'source changes preserve element identity');
    assert.equal(changedSource.firstSeenMs, clockMs, 'new sources reset only their first observation time');
    clockMs = originalClock; image.attrs.src = signedSrc;
    assert.equal(timed.resourceTimings.length, 2, 'every matching browser timing entry is included');
    assert.equal(timed.resourceTimings[1].startTimeMs, 400);
    assert.equal(timed.resourceTimings[0].startTimeMs, 200);
    assert.equal(timed.resourceTimings[0].durationMs, 150);
    assert.equal(timed.resourceTimings[0].requestStartMs, 0, 'restricted/cached zero fields are preserved without inventing latency');
    delete context.performance.getEntriesByName;
}

function checkSnapshotImageRows() {
    const snapshot = { viewport: { width: 700, height: 540 }, nativeImages: { total: 20,
        images: Array.from({ length: 20 }, (_, i) => ({ src: 'https://preview.redd.it/image.jpg?width=1080&s=signed',
            imageId: i + 1, firstSeenMs: 1, complete: false, naturalWidth: 0, naturalHeight: 0,
            literal: '@snapshotImage0 with "quotes" and } brackets',
            renderedBox: { width: 700, height: 540 }, resourceTimings: [{ startTimeMs: 0, durationMs: 123.45 }] })) } };
    const original = JSON.stringify(snapshot, null, 2);
    const compact = subject.compactSnapshotImageRows(original);
    assert.ok(compact.length < original.length * .65, 'complete image rows reduce snapshot whitespace substantially');
    assert.deepEqual(JSON.parse(compact), snapshot, 'all images, fields, timings, strings, and dictionary-like literals survive');
    assert.deepEqual(JSON.parse(subject.compactSnapshotImageRows(original.replaceAll('@snapshotImage', '\\u0040snapshotImage'))), snapshot,
        'escaped literal marker prefixes also round-trip without replacement');
    assert.equal(subject.compactSnapshotImageRows(JSON.stringify(snapshot)), JSON.stringify(snapshot),
        'already compact snapshots never grow');
    assert.ok(compact.includes('"viewport": {\n'), 'outer snapshot structure remains readable');
    assert.equal(subject.compactSnapshotImageRows('snapshot unavailable'), 'snapshot unavailable');
}

function checkResourceTiming(reporter) {
    const src = 'https://preview.redd.it/observed.jpg?width=1080&s=signed';
    const timing = (startTime, name = src) => ({ name, entryType: 'resource', initiatorType: 'img',
        startTime, duration: 150, responseEnd: startTime + 150, requestStart: 0, responseStart: 0,
        transferSize: 0, decodedBodySize: 0 });
    let observer;
    context.PerformanceObserver = class {
        constructor(callback) { this.callback = callback; this.pending = []; observer = this; }
        observe(options) { assert.equal(options.type, 'resource'); assert.equal(options.buffered, true); }
        takeRecords() { return this.pending.splice(0); }
    };
    context.performance.getEntriesByType = () => Array(250).fill({ initiatorType: 'script' });
    const resourceListeners = new Map();
    context.performance.addEventListener = (type, fn) => resourceListeners.set(type, fn);
    context.performance.getEntriesByName = () => []; // Browser buffer filled before these images.
    const diagnostics = subject.resourceTimingDiagnostics;
    diagnostics.start();
    diagnostics.start(); // A repeated start must not replace the live observer.
    const initial = observer;
    observer.callback({ getEntries: () => [timing(200)] });
    assert.equal(diagnostics.read(src)[0].startTimeMs, 200,
        'image timing survives even when the browser timeline has no matching entry');
    observer.pending.push(timing(400));
    const before = reporter.entries.filter(e => e.event === 'image-resource-timing').length;
    const report = restoreReferences(reporter.format());
    assert.equal(observer, initial);
    assert.equal(diagnostics.read(src).length, 2, 'copy drains queued observer entries before taking the snapshot');
    assert.equal(reporter.entries.filter(e => e.event === 'image-resource-timing').length, before + 1);
    assert.ok(report.includes('"startTimeMs":400'), 'requests survive in event history even without a matching live post');
    assert.ok(report.includes(`Events retained: ${reporter.entries.length};`), 'header counts include entries drained during snapshot collection');
    context.performance.getEntriesByName = () => [timing(200), timing(400), timing(600)];
    assert.equal(diagnostics.read(src).length, 3, 'observer and timeline overlap does not duplicate requests');
    observer.callback({ getEntries: () => [timing(800), timing(800)] });
    context.performance.getEntriesByName = () => [timing(800), timing(800)];
    assert.equal(diagnostics.read(src).filter(t => t.startTimeMs === 800).length, 2,
        'distinct identical entries retain their multiplicity when merging data sources');
    const retained = diagnostics.snapshot().imageEntries;
    observer.callback({ getEntries: () => Array.from({ length: 1200 }, (_, i) => timing(1000 + i)) });
    assert.equal(diagnostics.snapshot().imageEntries, retained + 1200, 'resource history has no retention cap');
    assert.ok(subject.collectPageSnapshot().scanTiming.byReason['resource-timing'].batches > 0,
        'resource observer work is included in script timing');
    assert.equal(diagnostics.read(src)[0].requestStartMs, 0, 'restricted timing fields remain explicit zeros');
    observer.callback({ getEntries: () => [{ ...timing(2500), initiatorType: 'script' }] });
    assert.equal(diagnostics.snapshot().imageEntries, retained + 1200, 'unrelated resource types add no image observations');
    resourceListeners.get('resourcetimingbufferfull')();
    assert.equal(diagnostics.snapshot().bufferFullEvents, 1, 'browser buffer exhaustion remains observable');
    assert.equal(diagnostics.snapshot().bufferedResourceEntries, 250);
    delete context.PerformanceObserver;
    delete context.performance.getEntriesByName;
    delete context.performance.getEntriesByType;
    const unavailable = subject.createResourceTimingDiagnostics(); unavailable.start();
    assert.equal(unavailable.snapshot().observing, false);
    assert.equal(unavailable.read(src), null, 'unavailable timing is distinguished from an empty match');
    context.PerformanceObserver = class { observe() { throw new Error('blocked'); } };
    const blocked = subject.createResourceTimingDiagnostics(); blocked.start();
    assert.equal(blocked.snapshot().error, 'blocked', 'observer initialization failure is reported without stopping the userscript');
    context.PerformanceObserver = class {
        static supportedEntryTypes = ['mark'];
        observe() { throw new Error('Unsupported resource type must not be observed'); }
    };
    const unsupportedType = subject.createResourceTimingDiagnostics(); unsupportedType.start();
    assert.equal(unsupportedType.snapshot().observerSupported, false, 'observer availability requires resource support');
    assert.equal(unsupportedType.snapshot().observing, false);
    delete context.PerformanceObserver;
    delete context.performance.addEventListener;
}

function checkCompactUrls() {
    const url='https://preview.redd.it/image.jpg?width=1080&auto=webp&s=SIGNED#image';
    const original='RedditNSFW Combined Debug Log\nPage: '+url+'\n\nSnapshots\n'+JSON.stringify({src:url, literal:'@url1'})+'\n\nEvents\n'+url+'\n';
    const compact=subject.compactLogUrls(original);
    assert.ok(compact.length < original.length, 'URL dictionary includes its overhead and still saves space');
    const marker='URL dictionary (substitute tokens to recover full URLs):\n';
    const start=compact.indexOf(marker), end=compact.indexOf('\n\n',start);
    const dictionary=new Map(compact.slice(start+marker.length,end).split('\n').map(line=>{
        const split=line.indexOf(' = ');return [line.slice(0,split),line.slice(split+3)];
    }));
    let restored=compact.slice(0,start)+compact.slice(end+2);
    const tokens=[...dictionary.keys()].sort((a,b)=>b.length-a.length);
    restored=restored.replace(new RegExp(tokens.join('|'),'g'),token=>dictionary.get(token));
    assert.equal(restored,original,'full URLs, signatures, fragments, literal token text, and all other bytes round-trip');
    assert.equal(subject.compactLogUrls('one '+url),'one '+url,'unique URLs remain literal');
}

function checkPerformanceDiagnostics(reporter) {
    const frames = [];
    context.requestAnimationFrame = fn => frames.push(fn);
    const diagnostics = subject.performanceDiagnostics;
    clockMs = 10000;
    diagnostics.start();
    pageListeners.get('scroll')();
    pageListeners.get('scroll')();
    assert.equal(frames.length, 1, 'scroll bursts share one pending frame callback');
    clockMs += 16;
    frames.shift()();
    clockMs += 160;
    frames.shift()();
    let snapshot = subject.collectPageSnapshot().pagePerformance;
    assert.equal(snapshot.frames.samples, 2);
    assert.equal(snapshot.frames.slowSamples, 1);
    assert.equal(snapshot.frames.maxGapMs, 160);
    assert.ok(reporter.entries.some(entry => entry.event === 'scroll-frame-gap' && JSON.parse(entry.details).gapMs === 160));
    clockMs += 160;
    frames.shift()();
    assert.equal(frames.length, 0, 'frame sampling stops after the scroll burst');
    assert.equal(reporter.entries.filter(entry => entry.event === 'scroll-frame-gap').length, 2, 'every detected slow-frame event is retained');
    clockMs = 11620;
    diagnostics.sampleTimer();
    snapshot = subject.collectPageSnapshot().pagePerformance;
    assert.equal(snapshot.timer.samples, 1);
    assert.equal(snapshot.timer.maxLagMs, 120);
    const lag = reporter.entries.find(entry => entry.event === 'page-timer-lag');
    assert.equal(JSON.parse(lag.details).lagMs, 120);
    assert.equal(JSON.parse(lag.details).scrollY, context.window.scrollY);
    assert.ok(JSON.parse(lag.details).lastScan, 'page stalls retain scan context without attributing the cause');
    const count = reporter.entries.length;
    document.visibilityState = 'hidden';
    pageListeners.get('visibilitychange')();
    clockMs += 60000;
    diagnostics.sampleTimer();
    pageListeners.get('scroll')();
    assert.equal(frames.length, 0, 'hidden pages do no frame sampling');
    document.visibilityState = 'visible';
    pageListeners.get('visibilitychange')();
    clockMs += 1500;
    diagnostics.sampleTimer();
    assert.deepEqual(Array.from(reporter.entries.slice(count), e => [e.event, JSON.parse(e.details).visibility]),
        [['page-visibility', 'hidden'], ['page-visibility', 'visible']],
        'background throttling and resume record only visibility transitions');
    assert.equal(subject.collectPageSnapshot().pagePerformance.timer.samples, 2);
    pageListeners.get('scroll')();
    document.visibilityState = 'hidden';
    pageListeners.get('visibilitychange')();
    clockMs += 60000;
    document.visibilityState = 'visible';
    pageListeners.get('visibilitychange')();
    const beforeResume = subject.collectPageSnapshot().pagePerformance.frames.samples;
    pageListeners.get('scroll')();
    clockMs += 16;
    frames.shift()();
    assert.equal(subject.collectPageSnapshot().pagePerformance.frames.samples, beforeResume + 1,
        'a queued frame resumes sampling from the fresh foreground scroll');
    clockMs += 250;
    frames.shift()();
    assert.equal(frames.length, 0);
    delete context.requestAnimationFrame;
    pageListeners.get('scroll')();
    assert.equal(frames.length, 0, 'missing frame APIs do not schedule callbacks');
    assert.equal(subject.collectPageSnapshot().pagePerformance.frameSupported, false);
}
run().catch(err => { console.error(err); process.exitCode = 1; });
