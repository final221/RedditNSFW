const assert = require('node:assert/strict');
const { subject, Element, document, context, clock, timers, mediaCard } = require('./fixture');
const { handleEmbedVisibility, pruneInlinePlayback } = require('../../src/native/playback.mjs');

function observers() {
    const active = new Map();
    return {
        active,
        Observer: class {
            constructor(callback) { this.callback = callback; }
            observe(node) { active.set(node, this.callback); }
            unobserve(node) { active.delete(node); }
            disconnect() {
                for (const [node, callback] of active) if (callback === this.callback) active.delete(node);
            }
        }
    };
}

async function checkEmbedEvents(reporter) {
    const before = clock.ms;
    const resize = observers(), mutation = observers(), viewport = observers();
    context.ResizeObserver = resize.Observer;
    context.IntersectionObserver = viewport.Observer;
    context.MutationObserver = mutation.Observer;
    const schedule = context.setTimeout;
    const delays = new Map();
    context.setTimeout = (fn, delay) => {
        const id = schedule(fn);
        delays.set(id, delay);
        return id;
    };
    const pending = () => [...delays.keys()].filter(id => timers.has(id));
    const timer = delay => {
        const ids = pending();
        assert.equal(ids.length, 1, 'one outstanding deadline for this card');
        const [id] = ids;
        assert.equal(delays.get(id), delay);
        return id;
    };
    const fire = (id, elapsed) => {
        const callback = timers.get(id);
        timers.delete(id);
        clock.ms += elapsed;
        callback();
    };
    const { host, blur } = mediaCard();
    const embed = new Element('shreddit-embed');
    embed.revealedSlot = blur;
    embed.getAttributeNames = () => Object.keys(embed.attrs);
    embed.attrs['embed-html'] = '<iframe src="https://www.redgifs.com/ifr/example?token=PRIVATE_QUERY"></iframe>';
    embed.box = { ...host.box, width: 0, height: 0 };
    host.appendChild(embed);
    const root = embed.attachShadow();
    const scan = () => subject.scheduleFallbackBuild(blur, null, context.location.href);
    const visibility = value => { document.visibilityState = value; handleEmbedVisibility(); };
    const layer = () => host.querySelector(':scope > .tm-inline-playback');
    const last = () => JSON.parse(reporter.entries.findLast(e => e.event === 'inline-playback').details);
    const intersect = (target = host) => viewport.active.get(target)([{ target }]);
    const change = node => mutation.active.get(node)([{ target: node }]);

    document.visibilityState = 'hidden';
    scan();
    assert.equal(resize.active.size, 0);
    clock.ms += 2000;
    visibility('visible');
    assert.deepEqual(pending(), [], 'foreground alone cannot qualify an unsized embed');
    embed.box = { ...host.box };
    const firstResize = resize.active.get(embed);
    firstResize();
    assert.equal(last().trigger, 'resize');
    assert.equal(last().intendedWaitMs, 1200);
    const first = timer(1200);
    const stale = timers.get(first);
    clock.ms += 700;
    firstResize();
    scan();
    assert.equal(timer(1200), first, 'repeated checks leave the deadline alone');
    visibility('hidden');
    assert.deepEqual(pending(), []);
    assert.equal(mutation.active.size, 0);
    clock.ms += 5000;
    visibility('visible');
    assert.equal(last().trigger, 'visibility');
    const second = timer(1200);
    const count = reporter.entries.length;
    stale();
    firstResize();
    assert.equal(reporter.entries.length, count, 'callbacks from a previous wait are inert');
    fire(second, 1199);
    assert.equal(layer(), null, 'neither hidden time nor an early callback permits mounting');
    fire(timer(1), 1);
    assert.equal(last().phase, 'loading');
    assert.equal(last().trigger, 'confirmation');
    assert.equal(last().elapsedMs, 1200);
    const confirmation = JSON.parse(reporter.entries.findLast(e => e.event === 'native-embed-state').details);
    assert.equal(confirmation.trigger, 'confirmation');
    assert.equal(confirmation.surfaces[0].viewport.intersectsViewport, true);
    const frame = layer().shadowRoot.children[0];
    assert.equal(frame.src, 'https://www.redgifs.com/ifr/example');
    timer(8000);
    const native = new Element('iframe');
    root.appendChild(native);
    change(root);
    assert.equal(layer(), null, 'native arrival cancels a loading substitute before the next scan');
    assert.deepEqual(pending(), []);
    await frame.emit('load');
    assert.equal(layer(), null);
    native.remove();
    embed.textContent = 'PRIVATE_MESSAGE';
    change(embed);
    assert.deepEqual(pending(), [], 'a native message in light DOM is not an empty player');
    embed.textContent = '';
    change(root);
    timer(1200);
    root.appendChild(native);
    change(root);
    assert.deepEqual(pending(), [], 'native arrival also cancels a waiting substitute');
    native.remove();
    change(root);
    const box = host.box;
    host.box = { ...box, top: 2000, bottom: 2614 };
    intersect();
    assert.deepEqual(pending(), []);
    assert.equal(resize.active.size, 0);
    host.box = box;
    embed.box = { ...box, top: 800, bottom: 900 };
    intersect();
    assert.deepEqual(pending(), [], 'the card alone being in view does not qualify its player');
    embed.box = box;
    intersect(embed);
    assert.equal(last().trigger, 'intersection');
    const old = timer(1200);
    embed.attrs['embed-html'] = '<iframe src="https://www.redgifs.com/ifr/other"></iframe>';
    fire(old, 1200);
    assert.equal(layer(), null, 'the deadline independently checks the configured address');
    scan();
    const replacement = timer(1200);
    const href = context.location.href;
    context.location.href = context.location.origin + '/comments/reused/';
    fire(replacement, 1200);
    assert.equal(layer(), null, 'the current permalink must still match');
    context.location.href = href;
    scan();
    fire(timer(1200), 1200);
    await layer().shadowRoot.children[0].emit('error');
    resize.active.get(embed)();
    change(root);
    assert.deepEqual(pending(), [], 'a failed frame stays stopped for this episode');
    embed.attrs['aria-busy'] = 'true';
    change(embed);
    delete embed.attrs['aria-busy'];
    change(embed);
    timer(1200);
    blur.attrs.reason = 'spoiler';
    pruneInlinePlayback();
    assert.deepEqual(pending(), []);
    for (const { active } of [resize, mutation, viewport]) assert.equal(active.size, 0);
    assert.equal(subject.customTargets.has(host), false);
    assert.equal(layer(), null);
    context.setTimeout = schedule;
    delete context.ResizeObserver;
    delete context.IntersectionObserver;
    delete context.MutationObserver;
    clock.ms = before;
}

module.exports = { checkEmbedEvents };
