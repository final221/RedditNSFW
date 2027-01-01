const assert = require('node:assert/strict');
const { subject, Element, document, context, clock, timers, pageListeners, mediaCard } = require('./fixture');
const { expandLog: restoreReferences } = require('../expand-log');

async function checkDenialDiagnostics(reporter) {
    const { inspectDenial } = require('../../src/diagnostics/denial.mjs');
    const response = (body, type = 'application/json') => new Response(body, {
        status: 403, headers: { 'Content-Type': type, 'X-Message': 'PRIVATE_HEADER' }
    });
    const details = await inspectDenial(response('{"reason":"private","message":"PRIVATE_MESSAGE"}'));
    assert.deepEqual(details, { format:'json', retryAfter:false, sample:'complete', hints:['private-community'] });
    const prefix = await inspectDenial(response('Log in to continue ' + 'x'.repeat(17000) + ' verify your age', 'text/plain'));
    assert.equal(prefix.sample, 'prefix');
    assert.deepEqual(prefix.hints, ['login'], 'do not read unbounded error pages');
    const head = '<html><head><style>' + ' '.repeat(19000) + '</style></head>';
    const html = await inspectDenial(new Response(head + '<body>Verify&nbsp;your <b>age</b> PRIVATE_TEXT</body>', {
        status:403, headers:{'Content-Type':'text/html; charset=UTF-8', 'Retry-After':'0'}
    }));
    assert.equal(html.sample, 'complete');
    assert.equal(html.bodySeen, true);
    assert.equal(html.retryAfterSeconds, 0);
    assert.deepEqual(html.hints, ['age-check']);
    const limited = await inspectDenial(response(head + ' '.repeat(256 * 1024) + '<body>Log in to continue', 'text/html'));
    assert.equal(limited.sample, 'prefix');
    assert.equal(limited.bodySeen, false);
    assert.deepEqual(limited.hints, []);
    const unreadable = new ReadableStream({ start(controller) { controller.error(Error('PRIVATE_NETWORK')); } });
    assert.equal((await inspectDenial(response(unreadable))).sample, 'unavailable');
    assert.equal((await inspectDenial(response('PRIVATE_DATA', 'application/octet-stream'))).format, 'other');
    subject.recordDebug('feed-denial', details);
    subject.recordDebug('feed-denial', html);
    const report = restoreReferences(reporter.format());
    assert.ok(report.includes('listing 403 / json / private-community'));
    assert.ok(report.includes('listing 403 / html / age-check / Retry-After 0s'));
    assert.ok(!report.includes('PRIVATE_'), 'never export denial headers or raw body');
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
    for (const extra of [{viewport:{intersectsViewport:false}}, {hasText:true},
        {shadowContent:{directChildren:0,hasText:true}}]) {
        emit('native-embed-state', { ...embed, surfaces:[{...embed.surfaces[0], ...extra}] });
    }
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
    const originalClock = clock.ms; clock.ms += 10;
    image.attrs.src = 'https://preview.redd.it/replaced-source.jpg';
    const changedSource = subject.collectNativeImageDiagnostics(host).images[0];
    assert.equal(changedSource.imageId, identity[0].imageId, 'source changes preserve element identity');
    assert.equal(changedSource.firstSeenMs, clock.ms, 'new sources reset only their first observation time');
    clock.ms = originalClock; image.attrs.src = signedSrc;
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
    context.performance.getEntriesByType = () => [
        { initiatorType: 'script', responseStatus: 0 },
        { initiatorType: 'script', responseStatus: 200 },
        { initiatorType: 'fetch', name: 'https://example.org/PRIVATE_PATH', responseStatus: 403 },
        { initiatorType: 'xmlhttprequest', responseStatus: 403 },
        { initiatorType: 'img', responseStatus: 404 }
    ];
    assert.deepEqual(diagnostics.snapshot().bufferedStatuses, {
        script: { unknown: 1, 200: 1 }, data: { 403: 2 }
    });
    assert.ok(!reporter.format().includes('PRIVATE_PATH'), 'status counts omit request URLs');
    delete context.PerformanceObserver;
    delete context.performance.getEntriesByName;
    delete context.performance.getEntriesByType;
    const unavailable = subject.createResourceTimingDiagnostics(); unavailable.start();
    assert.equal(unavailable.snapshot().observing, false);
    assert.equal(unavailable.snapshot().bufferedStatuses, null);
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
    clock.ms = 10000;
    diagnostics.start();
    pageListeners.get('scroll')();
    pageListeners.get('scroll')();
    assert.equal(frames.length, 1, 'scroll bursts share one pending frame callback');
    clock.ms += 16;
    frames.shift()();
    clock.ms += 160;
    frames.shift()();
    let snapshot = subject.collectPageSnapshot().pagePerformance;
    assert.equal(snapshot.frames.samples, 2);
    assert.equal(snapshot.frames.slowSamples, 1);
    assert.equal(snapshot.frames.maxGapMs, 160);
    assert.ok(reporter.entries.some(entry => entry.event === 'scroll-frame-gap' && JSON.parse(entry.details).gapMs === 160));
    clock.ms += 160;
    frames.shift()();
    assert.equal(frames.length, 0, 'frame sampling stops after the scroll burst');
    assert.equal(reporter.entries.filter(entry => entry.event === 'scroll-frame-gap').length, 2, 'every detected slow-frame event is retained');
    clock.ms = 11620;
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
    clock.ms += 60000;
    diagnostics.sampleTimer();
    pageListeners.get('scroll')();
    assert.equal(frames.length, 0, 'hidden pages do no frame sampling');
    document.visibilityState = 'visible';
    pageListeners.get('visibilitychange')();
    clock.ms += 1500;
    diagnostics.sampleTimer();
    assert.deepEqual(Array.from(reporter.entries.slice(count), e => [e.event, JSON.parse(e.details).visibility]),
        [['page-visibility', 'hidden'], ['page-visibility', 'visible']],
        'background throttling and resume record only visibility transitions');
    assert.equal(subject.collectPageSnapshot().pagePerformance.timer.samples, 2);
    pageListeners.get('scroll')();
    document.visibilityState = 'hidden';
    pageListeners.get('visibilitychange')();
    clock.ms += 60000;
    document.visibilityState = 'visible';
    pageListeners.get('visibilitychange')();
    const beforeResume = subject.collectPageSnapshot().pagePerformance.frames.samples;
    pageListeners.get('scroll')();
    clock.ms += 16;
    frames.shift()();
    assert.equal(subject.collectPageSnapshot().pagePerformance.frames.samples, beforeResume + 1,
        'a queued frame resumes sampling from the fresh foreground scroll');
    clock.ms += 250;
    frames.shift()();
    assert.equal(frames.length, 0);
    delete context.requestAnimationFrame;
    pageListeners.get('scroll')();
    assert.equal(frames.length, 0, 'missing frame APIs do not schedule callbacks');
    assert.equal(subject.collectPageSnapshot().pagePerformance.frameSupported, false);
}

module.exports = { checkIncidentSummary, checkDenialDiagnostics, checkBackdropSharing, checkNativeLoading, checkSnapshotImageRows, checkResourceTiming, checkCompactUrls, checkPerformanceDiagnostics };
