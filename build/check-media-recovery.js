const assert = require('node:assert/strict');
const installBrowser = require('./test-browser-env');
class Element {
    constructor(tag = 'div') {
        this.tag = tag;
        this.isConnected = true;
        this.className = '';
        this.attrs = {};
        this.style = { display: 'block', visibility: 'visible', opacity: '1' };
        this.children = [];
        this.dataset = {};
    }
    matches(selector) { return selector.split(',').map(s => s.trim()).some(s => s === this.tag ||
        (s === 'shreddit-blurred-container[reason="nsfw"]' && this.tag === 'shreddit-blurred-container' && this.attrs.reason === 'nsfw')); }
    closest(selector) {
        if (selector === '.tm-unblur-media-layer') return this.customLayer || null;
        if (selector === '[slot="revealed"]') return this.revealedSlot || null;
        return null;
    }
    remove() { this.parentElement = null; this.isConnected = false; }
    getAttribute(key) { return this.attrs[key] || null; }
    setAttribute(key, value) { this.attrs[key] = String(value); }
    hasAttribute(key) { return Object.hasOwn(this.attrs, key); }
    removeAttribute(key) { delete this.attrs[key]; }
    getBoundingClientRect() { return this.box || { width: 320, height: 240 }; }
    getRootNode() { return {}; }
    querySelectorAll(selector) { return this.children.filter(node => node.matches(selector)); }
    querySelector(selector) { return this.querySelectorAll(selector)[0] || null; }
    contains(node) { return this.children.includes(node); }
}
const timers = new Map();
let timerId = 0;
let clockMs = 0;
let lastImage;
class Image {
    constructor() { this.listeners = new Map(); lastImage = this; }
    addEventListener(event, fn) { this.listeners.set(event, fn); }
    removeEventListener(event) { this.listeners.delete(event); }
    removeAttribute() { this.src = ''; }
}
const context = {
    window: { devicePixelRatio: 1 }, Element, Image, Document: class {}, URL, AbortController, buildAttempts: [],
    HTMLMediaElement: { HAVE_CURRENT_DATA: 2 },
    location: { href: 'https://www.reddit.com/', origin: 'https://www.reddit.com', pathname: '/' },
    console: { log() {} },
    document: { createElement() { return { set innerHTML(value) { this.value = value.replace(/&amp;/g, '&'); } }; } },
    getComputedStyle: node => node.style,
    performance: { now: () => clockMs },
    setTimeout(fn, delay) { fn.dueAt = clockMs + delay; timers.set(++timerId, fn); return timerId; },
    clearTimeout(id) { timers.delete(id); }
};
installBrowser(context);
const { createScheduler } = require('../src/recovery/schedule.mjs');
const subject = {
    ...require('../src/config.mjs'),
    ...require('../src/media/metadata.mjs'),
    ...require('../src/media/sources.mjs'),
    ...require('../src/media/preload.mjs'),
    ...require('../src/render/layout.mjs'),
    ...require('../src/recovery/handoff.mjs'),
    ...require('../src/recovery/layers.mjs'),
    ...require('../src/recovery/viewport.mjs'),
    ...require('../src/diagnostics/reporter.mjs'),
    ...require('../src/native/owner.mjs'),
    ...require('../src/native/preloader.mjs'),
    ...require('../src/native/events.mjs'),
    ...require('../src/native/visibility.mjs'),
    ...createScheduler((...args) => context.buildAttempts.push(args))
};

function advanceTo(time) {
    clockMs = time;
    for (const [id, fn] of [...timers]) {
        if (fn.dueAt <= clockMs) { timers.delete(id); fn(); }
    }
}

function checkNativeImagePreloading() {
    timers.clear(); clockMs = 0; context.window.innerHeight = 900;
    let observer;
    context.IntersectionObserver = class {
        constructor(callback, options) { this.callback = callback; this.targets = new Set(); observer = this;
            assert.equal(options.rootMargin, '1000px 0px'); }
        observe(host) { this.targets.add(host); }
        unobserve(host) { this.targets.delete(host); }
    };
    const host = new Element(), blur = new Element('shreddit-blurred-container'), image = new Element('img');
    blur.attrs.reason = 'nsfw'; blur.parentElement = host; image.parentElement = host;
    image.className = 'media-lightbox-img'; image.complete = false;
    image.attrs = { src: 'https://preview.redd.it/signed.jpg?width=1080&s=signature',
        srcset: 'https://preview.redd.it/signed.jpg?width=640&s=other 640w', loading: 'lazy' };
    image.closest = selector => selector === '[slot="post-media-container"]' ? host :
        selector === '.tm-unblur-media-layer' ? image.customLayer || null : null;
    host.children = [blur, image];
    const setBoxes = top => { host.box = image.box = { left: 100, right: 800, top, bottom: top + 540, width: 700, height: 540 }; };
    const preloader = subject.createNativeImagePreloader();
    setBoxes(5000); preloader.visit(blur, host);
    assert.equal(image.attrs.loading, 'lazy', 'distant pictures retain native lazy loading');
    assert.equal(observer.targets.size, 1);
    setBoxes(1200); observer.callback([{ target: host, isIntersecting: true }]);
    assert.equal(image.attrs.loading, 'eager', 'nearby native pictures are requested before entering the viewport');
    assert.equal(image.attrs.src, 'https://preview.redd.it/signed.jpg?width=1080&s=signature');
    assert.equal(image.attrs.srcset, 'https://preview.redd.it/signed.jpg?width=640&s=other 640w', 'native source selection is preserved');
    preloader.visit(blur, host);
    assert.equal(preloader.snapshot().promotions, 1, 'repeated scans do not repeat a loading-hint change');
    image.attrs.loading = 'lazy'; preloader.visitForNode(image);
    assert.equal(image.attrs.loading, 'eager', 'new/rerendered image content is handled through the native media host');
    for (const kind of ['blurred', 'hidden', 'clipped', 'collapsed', 'fallback', 'background', 'loaded', 'video']) {
        setBoxes(1200); image.style.display = 'block'; image.customLayer = null; image.complete = false;
        image.className = 'media-lightbox-img'; image.attrs.loading = 'lazy'; delete image.attrs.role;
        image.attrs.src = 'https://preview.redd.it/signed.jpg'; host.children = [blur, image];
        if (kind === 'blurred') image.attrs.src += '?blur=40';
        if (kind === 'hidden') image.style.display = 'none';
        if (kind === 'clipped') image.box = { ...image.box, left: 900, right: 1600 };
        if (kind === 'collapsed') image.box = { ...image.box, height: 0 };
        if (kind === 'fallback') image.customLayer = new Element();
        if (kind === 'background') { image.className = ''; image.attrs.role = 'presentation'; }
        if (kind === 'loaded') image.complete = true;
        if (kind === 'video') host.children.push(new Element('video'));
        preloader.visit(blur, host);
        assert.equal(image.attrs.loading, 'lazy', kind + ' media is excluded from native preloading');
    }
    host.children = [blur, image]; image.complete = false; image.attrs.loading = 'lazy';
    const originalClosest = image.closest;
    image.closest = selector => selector.includes('gallery-carousel') ? host : originalClosest(selector);
    image.className = 'post-background-image-filter';
    preloader.visit(blur, host);
    assert.equal(image.attrs.loading, 'lazy', 'decorative gallery copies must never be promoted');
    image.complete = true; image.naturalWidth = 750; image.naturalHeight = 950;
    assert.equal(subject.hasNativeResolvedMedia(host, blur), false, 'a loaded background alone never owns playback');
    image.closest = originalClosest; image.className = 'media-lightbox-img'; image.complete = false;
    subject.CONFIG.preloadNativeImages = false; preloader.visit(blur, host);
    assert.equal(image.attrs.loading, 'lazy', 'native preloading can be disabled');
    subject.CONFIG.preloadNativeImages = true;
    host.isConnected = false; preloader.prune();
    assert.equal(observer.targets.size, 0, 'detached media hosts release observation');
    assert.equal(preloader.snapshot().trackedHosts, 0);
    host.isConnected = true; delete context.IntersectionObserver;
    const withoutObserver = subject.createNativeImagePreloader(); withoutObserver.visit(blur, host);
    assert.equal(image.attrs.loading, 'eager', 'existing scans provide preloading without observer support');
    subject.scheduleFallbackBuild(blur, image, '/comments/pending/');
    const before = context.buildAttempts.length; advanceTo(1200);
    assert.equal(context.buildAttempts.length, before + 1, 'unfinished native images no longer add an eight-second recovery delay');
    delete context.window.innerHeight;
}

function checkFallbackScheduling() {
    const host = new Element();
    const blur = new Element('shreddit-blurred-container');
    blur.attrs.reason = 'nsfw';
    blur.parentElement = host;
    host.children = [blur];
    const schedule = (href = '/comments/deadline/') => subject.scheduleFallbackBuild(blur, null, href);
    schedule();
    const firstTimer = [...timers.keys()][0];
    for (const time of [300, 600, 900, 1199]) {
        advanceTo(time);
        schedule();
        assert.equal([...timers.keys()][0], firstTimer, 'rescans preserve the first fallback deadline');
        assert.equal(context.buildAttempts.length, 0);
    }
    const freshImage = new Element('img');
    blur.children = [freshImage];
    advanceTo(1200);
    assert.equal(context.buildAttempts.length, 1, 'fallback starts at 1200ms despite frequent rescans');
    assert.equal(context.buildAttempts[0][1], freshImage, 'deadline reads the current image');
    const fired = subject.getSharedLogReporter().entries.find(entry => entry.event === 'fallback-timer-fired');
    assert.equal(JSON.parse(fired.details).waitMs, 1200);
    assert.equal(JSON.parse(fired.details).intendedWaitMs, 1200);

    schedule();
    host.children.push(new Element('video'));
    schedule();
    assert.equal(timers.size, 0, 'native arrival cancels a pending timer on rescan');
    host.children = [blur];
    schedule();
    host.children.push(new Element('video'));
    advanceTo(2400);
    assert.equal(context.buildAttempts.length, 1, 'native arrival also blocks a timer without a rescan');
    host.children = [blur];

    schedule();
    host.isConnected = false;
    advanceTo(3600);
    assert.equal(context.buildAttempts.length, 1, 'detached hosts cannot start fallback work');
    host.isConnected = true;
    schedule();
    blur.parentElement = new Element();
    advanceTo(4800);
    assert.equal(context.buildAttempts.length, 1, 'reparented containers invalidate the old timer');
    blur.parentElement = host;

    schedule();
    advanceTo(5100);
    schedule('/comments/reused/');
    advanceTo(6000);
    assert.equal(context.buildAttempts.length, 1, 'host reuse cancels the obsolete post deadline');
    advanceTo(6300);
    assert.equal(context.buildAttempts.length, 2);
    assert.equal(context.buildAttempts[1][2], '/comments/reused/');
    schedule();
    subject.clearPendingFallback(host);
    assert.equal(timers.size, 0);
}

function checkNativeResolutionDoesNotDelayFallback() {
    timers.clear(); clockMs = 0; context.window.innerHeight = 900;
    context.location.href = 'https://www.reddit.com/r/test/comments/native-gap/';
    context.location.pathname = '/r/test/comments/native-gap/';
    const host = new Element();
    host.box = { left: 100, right: 420, top: 100, bottom: 340, width: 320, height: 240 };
    const blur = new Element('shreddit-blurred-container');
    blur.attrs.reason = 'nsfw'; blur.parentElement = host;
    const image = new Element('img');
    image.attrs.src = 'https://preview.redd.it/native-grace.jpg?auto=webp';
    image.complete = true; image.naturalWidth = 750; image.naturalHeight = 1100;
    image.box = host.box; image.parentElement = host;
    image.closest = selector => selector === '[slot="post-media-container"]' ? host :
        selector === '.tm-unblur-media-layer' ? null : null;
    blur.closest = selector => selector === '[slot="post-media-container"]' ? host : null;
    host.children = [blur, image];

    const resolved = subject.findNativeMediaOwner(host, blur);
    assert.equal(resolved?.reason, 'visible-loaded-image');
    image.isConnected = false; host.children = [blur];
    assert.equal(subject.CONFIG.nativeResolutionGraceMs, undefined,
        'there is no extra native-resolution grace setting');
    assert.ok(!subject.collectFallbackBlockers(host, blur, null).includes('native-image-recently-resolved'),
        'a detached prior image does not create a time-based fallback blocker');
    const attempt = { blur, url: context.location.href, phase: 'loading' };
    subject.customTargets.set(host, attempt);
    assert.equal(subject.canContinueFallback(host, blur, attempt), true,
        'a detached prior image does not cancel fallback work already in progress');
    subject.customTargets.delete(host);
    const entryStart = subject.getSharedLogReporter().entries.length;
    const attemptCount = context.buildAttempts.length;
    subject.scheduleFallbackBuild(blur, image, context.location.href);
    assert.equal(subject.fallbackTimers.has(host), true, 'a detached image does not postpone the normal fallback timer');
    const scheduled = subject.getSharedLogReporter().entries.slice(entryStart)
        .find(entry => entry.event === 'schedule-fallback');
    const scheduleState = JSON.parse(scheduled.details);
    assert.ok(!scheduleState.blockers.includes('native-image-recently-resolved'));
    assert.equal(scheduleState.recentNativeImageResolution, undefined);
    advanceTo(1199);
    assert.equal(context.buildAttempts.length, attemptCount, 'the ordinary fallback deadline still applies');
    advanceTo(1200);
    assert.equal(context.buildAttempts.length, attemptCount + 1,
        'fallback starts at its configured 1200ms deadline with no extra grace');
    const timerState = JSON.parse(subject.getSharedLogReporter().entries
        .filter(entry => entry.event === 'fallback-timer-fired').at(-1).details);
    assert.equal(timerState.waitMs, 1200);
    assert.equal(timerState.blockers.length, 0);
    assert.equal(timerState.lastResolvedNativeImage.imageId,
        subject.describeLastNativeImageResolution(host, context.location.href).imageId);
    assert.equal(timerState.lastResolvedNativeImage.imageConnected, false,
        'the timer trace retains the prior image after Reddit removes its node');

    image.isConnected = true; image.complete = true;
    image.naturalWidth = 750; image.naturalHeight = 1100; host.children = [blur, image];
    assert.equal(subject.findNativeMediaOwner(host, blur)?.reason, 'visible-loaded-image');
    image.complete = false; image.naturalWidth = image.naturalHeight = 0;
    subject.handleNativeImageEvent({ type: 'error', target: image });
    assert.equal(subject.describeLastNativeImageResolution(host, context.location.href).invalidationReason,
        'native-image-error', 'an image error is retained as the reason the prior success stopped counting');
}

async function checkMetadataDeadlines() {
    timers.clear();
    for (const phase of ['response', 'body']) {
        let calls = 0, signal, finish;
        const href = '/comments/stalled' + phase + '/';
        const stalled = new Promise(resolve => { finish = resolve; });
        context.fetch = async (_, options) => {
            calls++;
            signal = options.signal;
            return phase === 'response' ? stalled : { ok: true, status: 200, json: () => stalled };
        };
        const lookup = {};
        const first = subject.fetchPostData(href, lookup);
        const second = subject.fetchPostData(href);
        await new Promise(resolve => setImmediate(resolve));
        assert.equal(calls, 1);
        assert.equal(timers.size, 1, 'one shared deadline covers the response and JSON body');
        advanceTo(clockMs + subject.CONFIG.metadataTimeoutMs);
        assert.equal(signal.aborted, true);
        assert.deepEqual(await Promise.all([first, second]), [null, null]);
        assert.equal(lookup.request.timedOut, true);
        const fresh = [{data:{children:[{data:{id:'fresh'}}]}}];
        context.fetch = async () => ({ ok: true, json: async () => fresh });
        assert.equal((await subject.fetchPostData(href)).id, 'fresh');
        finish(phase === 'response' ? { ok: true, json: async () => [] } : []);
        await new Promise(resolve => setImmediate(resolve));
        context.fetch = () => assert.fail('late responses must leave the new cache entry alone');
        assert.equal((await subject.fetchPostData(href)).id, 'fresh');
        assert.equal(timers.size, 0);
    }

    for (const [status, seconds, delay] of [[429, '30', 30000], [429, null, 30000], [503, '6', 6000]]) {
        let calls = 0;
        const href = '/comments/limited' + status + seconds + '/';
        context.fetch = async () => {
            calls++;
            return { ok:false, status, headers:{ get:key => key === 'retry-after' ? seconds : null } };
        };
        await subject.fetchPostData(href);
        advanceTo(clockMs + delay - 1);
        await subject.fetchPostData(href + '?other=1');
        assert.equal(calls, 1, 'honor backoff across cards');
        advanceTo(clockMs + 1);
        await Promise.all([subject.fetchPostData(href), subject.fetchPostData(href)]);
        assert.equal(calls, 2, 'resume with one shared request');
    }
}

function checkListingInputs() {
    const { listingRoute } = require('../src/recovery/feed.mjs');
    const { listingMedia } = require('../src/render/feed.mjs');
    for (const host of ['www.reddit.com', 'sh.reddit.com']) {
        const base = 'https://' + host;
        const route = listingRoute(base + '/r/test_name/?js_challenge=PRIVATE&solution=PRIVATE');
        assert.equal(route.listing.href, base + '/r/test_name/.json?raw_json=1');
        for (const suffix of ['/r/all/', '/r/test_name/comments/ab/', '/r/test_name/wiki/', '/r/test_name/#lightbox',
            '/r/test_name/?sort=invalid', '/r/test%2Fname/', '/user/x/', '/']) {
            assert.equal(listingRoute(base + suffix), null);
        }
    }
    const src = 'https://i.redd.it/example.jpg';
    const video = 'https://v.redd.it/example/DASH_720.mp4';
    const withUser = new URL(src);
    withUser.username = 'fixture';
    for (const url of ['http://i.redd.it/example.jpg', src + '?blur=5', 'https://i.redd.it.example.org/a.jpg',
        withUser.href, 'javascript:example.jpg', 'https://127.0.0.1/a.jpg']) {
        assert.equal(listingMedia({url}), null);
    }
    assert.equal(listingMedia({url:src}).src, src);
    assert.equal(listingMedia({media:{reddit_video:{fallback_url:video}}}).type, 'video');
    assert.equal(listingMedia({media:{reddit_video:{fallback_url:'https://example.org/a.mp4'}}}), null);
    const gallery = {gallery_data:{items:[{media_id:'a'}, {media_id:'b'}]},
        media_metadata:{a:{s:{u:src}}, b:{s:{u:src}}}};
    assert.equal(listingMedia(gallery).items.length, 2);
    gallery.media_metadata.b.s.u = 'https://example.org/a.jpg';
    assert.equal(listingMedia(gallery), null);
}

async function run() {
    checkListingInputs();
    await checkMetadataDeadlines();
    clockMs = 0;
    checkFallbackScheduling();
    checkNativeImagePreloading();
    checkNativeResolutionDoesNotDelayFallback();
    checkViewportFallback();
    const originalSrc = 'https://i.redd.it/large.jpg';
    const resolution = width => ({
        url: `https://preview.redd.it/large.jpg?width=${width}&format=pjpg&auto=webp&s=signed-${width}#image`,
        width, height: Math.round(width * 8192 / 5464)
    });
    const post = {
        url: originalSrc,
        preview: { images: [{ source: { url: originalSrc, width: 5464, height: 8192 },
            resolutions: [resolution(1080), resolution(320), resolution(960), resolution(640)] }] }
    };
    const media = subject.extractImageMediaFromPost(post);
    const layout = { width: 700, height: 540 };
    const collapsedHost = new Element();
    const cappedBlur = new Element();
    collapsedHost.box = cappedBlur.box = { width: 700, height: 0 };
    cappedBlur.style.maxHeight = '540px';
    const measuredLayout = subject.measureFallbackLayout(collapsedHost, cappedBlur, null,
        { naturalWidth: media.width, naturalHeight: media.height });
    assert.equal(measuredLayout.height, 540);
    assert.equal(subject.selectDisplayImageSource(media, measuredLayout).src, resolution(640).url,
        'source selection honors Reddit height caps on collapsed media hosts');
    assert.equal(subject.selectDisplayImageSource(media, layout).src, resolution(640).url,
        'portrait images use the smallest full-frame preview that fits the actual displayed box');
    const cdnResolution = { ...resolution(640), url: resolution(640).url.replace('preview.redd.it', 'cf.preview.redd.it').replace('&format=', '&crop=smart&format=') };
    const cdnSelected = subject.selectDisplayImageSource({ ...media, resolutions: [cdnResolution] }, layout);
    assert.equal(cdnSelected.src, cdnResolution.url, 'the Reddit CDN host observed in field logs supports sized previews');
    assert.equal(cdnSelected.previewCandidates.hosts['cf.preview.redd.it'], 1);
    assert.equal(cdnSelected.previewCandidates.eligible, 1);
    const impostor = { ...cdnResolution, url: cdnResolution.url.replace('cf.preview.redd.it', 'cf.preview.redd.it.example.test') };
    const rejectedHost = subject.selectDisplayImageSource({ ...media, resolutions: [impostor] }, layout);
    assert.equal(rejectedHost.src, originalSrc);
    assert.equal(rejectedHost.previewCandidates.rejected['unsupported-host'], 1);
    context.window.devicePixelRatio = 2;
    assert.equal(subject.selectDisplayImageSource(media, layout).src, resolution(960).url,
        'high-density screens receive enough image pixels');
    context.window.devicePixelRatio = 4;
    assert.equal(subject.selectDisplayImageSource(media, layout).src, originalSrc,
        'insufficient previews do not replace a sharper original');
    context.window.devicePixelRatio = 1;
    assert.equal(subject.selectDisplayImageSource(media, { width: 0, height: 0 }).src, originalSrc);
    assert.equal(subject.selectDisplayImageSource({ ...media, animated: true }, layout).src, originalSrc,
        'animation is never replaced by a still preview');
    assert.equal(subject.selectDisplayImageSource({ ...media, resolutions: [] }, layout).src, originalSrc);
    subject.CONFIG.useSizedImagePreviews = false;
    assert.equal(subject.selectDisplayImageSource(media, layout).src, originalSrc);
    subject.CONFIG.useSizedImagePreviews = true;
    const unsafe = [
        { ...resolution(640), url: resolution(640).url.replace('#image', '&blur=40') },
        { ...resolution(640), url: resolution(640).url.replace('#image', '&crop=faces') },
        { ...resolution(640), height: 640 },
        { ...resolution(640), width: NaN },
        { ...resolution(640), url: 'not-a-url' }
    ];
    const rejected = subject.selectDisplayImageSource({ ...media, resolutions: unsafe }, layout);
    assert.equal(rejected.src, originalSrc);
    for (const reason of ['blurred', 'cropped', 'aspect-ratio', 'invalid-dimensions', 'unsupported-host']) {
        assert.equal(rejected.previewCandidates.rejected[reason], 1);
    }
    const encoded = { ...resolution(640), url: resolution(640).url.replaceAll('&', '&amp;') };
    assert.equal(subject.selectDisplayImageSource({ ...media, resolutions: [encoded] }, layout).src, resolution(640).url,
        'advertised preview signatures and query/hash fields survive HTML decoding');
    const gif = subject.extractImageMediaFromPost({ ...post, url: 'https://i.redd.it/animation.gif' });
    assert.equal(gif.animated, true);
    assert.equal(subject.selectDisplayImageSource(gif, layout).src, gif.src);
    const metadata = subject.extractImageMediaFromPost({
        gallery_data: { items: [{ media_id: 'one' }] },
        media_metadata: { one: { s: { u: originalSrc, x: 5464, y: 8192 }, p: [
            { u: resolution(640).url, x: 640, y: resolution(640).height }
        ] } }
    });
    assert.equal(subject.selectDisplayImageSource(metadata, layout).src, resolution(640).url);

    Object.assign(context.window, { innerHeight: 720, innerWidth: 1280, scrollY: 0 });
    context.document.visibilityState = 'visible';
    const waitingHost = new Element();
    waitingHost.box = { width: 360, height: 540, top: 500, bottom: 1040, left: 0, right: 360 };
    const previewSuccess = subject.preloadFallbackImage(media, layout, () => true, '/comments/preview/', waitingHost);
    const selectedEvent = subject.getSharedLogReporter().entries.filter(entry => entry.event === 'image-source-selected').at(-1);
    assert.equal(JSON.parse(selectedEvent.details).viewport.intersectsViewport, true);
    assert.equal(lastImage.src, resolution(640).url);
    lastImage.naturalWidth = 640; lastImage.naturalHeight = 960;
    clockMs += 75;
    waitingHost.box.top = -600;
    waitingHost.box.bottom = -60;
    context.window.scrollY = 1100;
    lastImage.listeners.get('load')();
    assert.equal((await previewSuccess).src, resolution(640).url);
    const preloadEvent = subject.getSharedLogReporter().entries.filter(entry => entry.event === 'image-preload').at(-1);
    assert.equal(JSON.parse(preloadEvent.details).elapsedMs, 75);
    assert.equal(JSON.parse(preloadEvent.details).viewport.intersectsViewport, false,
        'completion records that the user has already scrolled past an image which started loading on screen');
    assert.equal(JSON.parse(preloadEvent.details).viewport.scrollY, 1100);
    const retryOriginal = subject.preloadFallbackImage(media, layout, () => true, '/comments/retry/');
    lastImage.listeners.get('error')();
    for (let i = 0; i < 4; i++) await Promise.resolve();
    assert.equal(lastImage.src, originalSrc, 'a failed signed preview retries the original');
    lastImage.listeners.get('load')();
    assert.equal((await retryOriginal).src, originalSrc);
    assert.equal(timers.size, 0);
    const croppedPixels = subject.preloadFallbackImage({ ...media, resolutions: [cdnResolution] }, layout, () => true, '/comments/cropped/');
    lastImage.naturalWidth = 640; lastImage.naturalHeight = 640;
    lastImage.listeners.get('load')();
    for (let i = 0; i < 4; i++) await Promise.resolve();
    assert.equal(lastImage.src, originalSrc, 'a smart-crop preview with mismatched loaded dimensions retries the original');
    lastImage.listeners.get('load')();
    assert.equal((await croppedPixels).src, originalSrc);
    const obsolete = subject.preloadFallbackImage(media, layout, () => false, '/comments/obsolete/');
    const abandonedImage = lastImage;
    lastImage.listeners.get('error')();
    assert.equal(await obsolete, null);
    assert.equal(lastImage, abandonedImage, 'native handoff prevents an obsolete retry of the original');
    const bothFailed = subject.preloadFallbackImage(media, layout, () => true, '/comments/broken/');
    lastImage.listeners.get('error')();
    for (let i = 0; i < 4; i++) await Promise.resolve();
    lastImage.listeners.get('error')();
    assert.equal(await bothFailed, null, 'two failed sources settle without repeated probing');
    assert.equal(timers.size, 0);
    for (const failure of ['http', 'network', 'json', 'empty']) {
        let calls = 0;
        context.fetch = async () => {
            calls++;
            if (calls === 1) {
                if (failure === 'network') throw new Error('offline');
                return { ok: failure !== 'http', status: 503, json: async () => {
                    if (failure === 'json') throw new Error('invalid JSON');
                    return [];
                } };
            }
            return { ok: true, json: async () => [{ data: { children: [{ data: { id: failure } }] } }] };
        };
        const href = '/comments/' + failure + '/';
        assert.equal(await subject.fetchPostData(href), null);
        assert.equal((await subject.fetchPostData(href)).id, failure);
        await subject.fetchPostData(href);
        assert.equal(calls, 2, failure + ' retries once, then caches success');
    }
    let completeFetch;
    context.fetch = async () => ({ ok: false, status: 403, redirected: true,
        url: 'https://www.reddit.com/denied?solution=PRIVATE_SOLUTION',
        headers: { get: name => name === 'content-type' ? 'text/html' : '60' } });
    assert.equal(await subject.fetchPostData('/comments/denied/'), null);
    const denial = JSON.parse(subject.getSharedLogReporter().entries.filter(entry => entry.event === 'fetch-post-data-failed').at(-1).details);
    assert.equal(denial.request.status, 403);
    assert.equal(denial.request.contentType, 'text/html');
    assert.equal(denial.request.retryAfter, '60');
    assert.ok(!denial.request.responseUrl.includes('PRIVATE_'), 'response diagnostics redact challenge parameters');
    let concurrentCalls = 0;
    context.fetch = () => { concurrentCalls++; return new Promise(resolve => { completeFetch = resolve; }); };
    const first = subject.fetchPostData('/comments/shared/');
    const second = subject.fetchPostData('/comments/shared/');
    assert.equal(concurrentCalls, 1);
    completeFetch({ ok: true, json: async () => [] });
    await Promise.all([first, second]);

    const plain = subject.buildRankedVideoSources('https://v.redd.it/id/DASH_480.mp4');
    const queried = subject.buildRankedVideoSources('https://v.redd.it/id/DASH_480.mp4?source=fallback#fragment');
    assert.equal(queried.length, plain.length);
    queried.forEach((url, i) => assert.equal(url, plain[i] + '?source=fallback#fragment'));

    const host = new Element();
    const video = new Element('video');
    host.children = [video];
    video.readyState = 0;
    assert.equal(subject.hasNativeResolvedMedia(host, host), true, 'loading native video retains ownership');
    video.readyState = 2;
    assert.equal(subject.hasNativeResolvedMedia(host, host), true);
    video.parentElement = new Element();
    video.parentElement.style.opacity = '0';
    assert.equal(subject.hasNativeResolvedMedia(host, host), true, 'temporarily hidden native video retains ownership');
    video.parentElement = null;
    video.assignedSlot = new Element();
    video.assignedSlot.style.display = 'none';
    assert.equal(subject.hasNativeResolvedMedia(host, host), true, 'native playback is not replaced during slot reveal');
    video.assignedSlot = null;
    video.customLayer = new Element();
    assert.equal(subject.hasNativeResolvedMedia(host, host), false);
    const img = new Element('img');
    img.attrs.src = 'https://preview.redd.it/id.jpg';
    img.className = 'media-lightbox-img';
    host.children = [img];
    assert.equal(subject.hasNativeResolvedMedia(host, host), false);
    img.complete = true; img.naturalWidth = 320; img.naturalHeight = 240;
    assert.equal(subject.hasNativeResolvedMedia(host, host), true);
    img.attrs.src += '?blur=40';
    assert.equal(subject.hasNativeResolvedMedia(host, host), false);

    const blurredContainer = new Element('shreddit-blurred-container');
    const nativePicture = new Element('img');
    nativePicture.attrs.src = 'https://preview.redd.it/native-without-alt.jpg?auto=webp&s=signed';
    nativePicture.complete = true; nativePicture.naturalWidth = 750; nativePicture.naturalHeight = 1000;
    nativePicture.box = { width: 700, height: 540, top: 0, bottom: 540, left: 0, right: 700 };
    nativePicture.parentElement = blurredContainer;
    blurredContainer.contains = node => node === nativePicture;
    host.children = [nativePicture];
    assert.equal(subject.hasNativeResolvedMedia(host, blurredContainer), true,
        'a visible, loaded Reddit media image inside the blur wrapper is native media even without alt text');
    nativePicture.style.filter = 'blur(12px)';
    assert.equal(subject.hasNativeResolvedMedia(host, blurredContainer), false,
        'a sharp source with an applied CSS blur is not treated as a usable native image');
    nativePicture.style.filter = 'none';
    nativePicture.attrs.src += '&blur=40';
    assert.equal(subject.hasNativeResolvedMedia(host, blurredContainer), false,
        'a blurred Reddit preview is not mistaken for the resolved native image');

    host.children = [new Element('shreddit-async-loader')];
    assert.equal(subject.hasNativeResolvedMedia(host, host), false);

    const loader = new Element('shreddit-async-loader');
    loader.revealedSlot = new Element();
    host.children = [loader];
    assert.equal(subject.hasNativeResolvedMedia(host, host), true, 'revealed embed loader retains ownership');
    host.children = [];
    const blur = new Element();
    blur.parentElement = host;
    blur.attrs.reason = 'nsfw';
    context.location.href = 'https://www.reddit.com/r/test/comments/abc/';
    context.location.pathname = '/r/test/comments/abc/';
    const attempt = { blur, url: context.location.href, phase: 'loading' };
    subject.customTargets.set(host, attempt);
    assert.equal(subject.canContinueFallback(host, blur, attempt), true);
    host.children = [new Element('video')];
    assert.equal(subject.canContinueFallback(host, blur, attempt), false);
    assert.ok(!subject.customTargets.has(host), 'native player releases the attempt');
    host.children = [];
    assert.equal(subject.canContinueFallback(host, blur, attempt), false, 'retired attempt cannot restart');
    subject.customTargets.set(host, attempt);
    host.isConnected = false;
    assert.equal(subject.canContinueFallback(host, blur, attempt), false, 'navigation invalidates attempt');
    host.isConnected = true;
    subject.customTargets.set(host, attempt);
    blur.parentElement = new Element();
    assert.equal(subject.canContinueFallback(host, blur, attempt), false, 'host replacement invalidates attempt');

    const timeout = subject.preloadImage('https://example.test/stalled.jpg');
    [...timers.values()].forEach(fn => fn());
    assert.equal(await timeout, null);
    assert.equal(lastImage.listeners.size, 0);
    assert.equal(lastImage.src, '');
    const loaded = subject.preloadImage('https://example.test/loaded.jpg');
    lastImage.listeners.get('load')();
    assert.equal(await loaded, lastImage);
    assert.equal(timers.size, 0);
    const error = subject.preloadImage('https://example.test/broken.jpg');
    lastImage.listeners.get('error')();
    assert.equal(await error, null);
    assert.equal(timers.size, 0);
    console.log('[check-media-recovery] Passed nearby native loading hints/exclusions, restored recovery deadlines, viewport deferral/retirement, HTTP response metadata, stable fallback deadlines, display-sized image selection/recovery, request retries/cache, video URLs, native playback ownership, stale attempts, and image preload checks.');
}

function checkViewportFallback() {
    const observed = new Set();
    let onIntersection;
    context.IntersectionObserver = class {
        constructor(callback, options) { onIntersection = callback; assert.equal(options.rootMargin, '1000px 0px'); }
        observe(host) { observed.add(host); }
        unobserve(host) { observed.delete(host); }
    };
    context.window.innerHeight = 720;
    const host = new Element();
    host.box = { width: 700, height: 540, top: 5000, bottom: 5540 };
    const blur = new Element('shreddit-blurred-container');
    blur.attrs.reason = 'nsfw';
    blur.parentElement = host;
    host.children = [blur];
    context.location.href = 'https://www.reddit.com/comments/viewport/';
    context.location.pathname = '/comments/viewport/';
    const count = context.buildAttempts.length;
    subject.scheduleFallbackBuild(blur, null, context.location.href);
    assert.equal(timers.size, 0, 'far-offscreen native loading cannot start the fallback grace period');
    assert.ok(observed.has(host));
    assert.equal(subject.viewportFallback.size(), 1);
    host.box.top = 1200; host.box.bottom = 1740;
    onIntersection([{ target: host, isIntersecting: true }]);
    assert.equal(observed.size, 0, 'entry releases the deferred host');
    const deadline = clockMs + 1200;
    advanceTo(deadline - 1);
    assert.equal(context.buildAttempts.length, count);
    advanceTo(deadline);
    assert.equal(context.buildAttempts.length, count + 1, 'viewport entry gets the full fallback delay');
    subject.scheduleFallbackBuild(blur, null, context.location.href);
    host.box.top = -5000; host.box.bottom = -4460;
    advanceTo(clockMs + 1200);
    assert.equal(context.buildAttempts.length, count + 1, 'scrolling away before the deadline defers reconstruction again');
    assert.ok(observed.has(host));
    host.isConnected = false;
    subject.viewportFallback.prune();
    assert.equal(observed.size, 0, 'detached hosts release observer references');
    assert.equal(subject.viewportFallback.size(), 0);
    onIntersection([{ target: host, isIntersecting: true }]);
    assert.equal(timers.size, 0, 'late callbacks cannot revive detached work');
    host.isConnected = true;
    subject.scheduleFallbackBuild(blur, null, context.location.href);
    host.children.push(new Element('video'));
    subject.scheduleFallbackBuild(blur, null, context.location.href);
    assert.equal(observed.size, 0, 'native playback ownership releases deferred work');
    delete context.IntersectionObserver;
    context.location.href = 'https://www.reddit.com/'; context.location.pathname = '/';
}
run().catch(err => { console.error(err); process.exitCode = 1; });
