const assert = require('node:assert/strict');
const { subject, HTMLImageElement, Element, document, context, clock, timers, downloads } = require('./fixture');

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
    clock.ms = 16;
    frames.shift()();
    nativeImage.getBoundingClientRect = () => ({ width: 360, height: 540 });
    handoffHost.getBoundingClientRect = nativeImage.getBoundingClientRect;
    clock.ms = 32;
    frames.shift()();
    clock.ms = 250;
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

    assert.equal(subject.measureScan('fast', () => { clock.ms += 7; return 'result'; }), 'result');
    subject.measureScan('outer', () => subject.measureScan('nested', () => { clock.ms += 90; }));
    let snapshot = subject.collectPageSnapshot();
    assert.equal(snapshot.scanTiming.batches, 2, 'nested scans are measured as one batch');
    assert.equal(snapshot.scanTiming.last.reason, 'outer');
    assert.equal(snapshot.scanTiming.maxMs, 90);
    assert.equal(snapshot.scanTiming.averageMs, 48.5);
    assert.equal(snapshot.scanTiming.slowBatches, 1);
    assert.ok(reporter.entries.some(entry => entry.event === 'scan-slow' && entry.details.includes('90')));
    assert.throws(() => subject.measureScan('throws', () => { throw new Error('scan test'); }), /scan test/);
    subject.measureScan('after-throw', () => { clock.ms += 1; });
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

module.exports = { checkDiagnostics };
