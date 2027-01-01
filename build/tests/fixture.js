const assert = require('node:assert/strict');
const installBrowser = require('../test-browser-env');
const timers = new Map();
const downloads = [];
const blobs = new Map();
const revoked = [];
let timerId = 0;
let activeElement;
const clock = { ms: 0 };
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
    performance: { now: () => clock.ms },
    getComputedStyle: node => node.style,
    setTimeout(fn) { timers.set(++timerId, fn); return timerId; },
    clearTimeout(id) { timers.delete(id); }
};
installBrowser(context);
const { createScheduler } = require('../../src/recovery/schedule.mjs');
const subject = {
    ...require('../../src/diagnostics/format.mjs'),
    ...require('../../src/diagnostics/reporter.mjs'),
    ...require('../../src/diagnostics/control.mjs'),
    ...require('../../src/diagnostics/performance.mjs'),
    ...require('../../src/diagnostics/snapshot.mjs'),
    ...require('../../src/diagnostics/pictures.mjs'),
    ...require('../../src/diagnostics/resources.mjs'),
    ...require('../../src/native/visibility.mjs'),
    ...require('../../src/native/owner.mjs'),
    ...require('../../src/native/events.mjs'),
    ...require('../../src/recovery/attempt.mjs'),
    ...require('../../src/recovery/layers.mjs'),
    ...require('../../src/recovery/handoff.mjs'),
    ...require('../../src/render/layers.mjs'),
    ...require('../../src/media/metadata.mjs'),
    ...createScheduler()
};
subject.registerSnapshots(() => context.location.href);

function mediaCard() {
    const host = new Element();
    host.isConnected = true;
    host.box = { top: 40, bottom: 654, left: 20, right: 752, width: 732, height: 614 };
    const blur = new Element('shreddit-blurred-container');
    blur.attrs.reason = 'nsfw';
    host.appendChild(blur);
    return { host, blur };
}

module.exports = {
    subject, Element, HTMLImageElement, document, context, clock, timers,
    pageListeners, mediaCard, downloads, revoked, focused: () => activeElement
};
