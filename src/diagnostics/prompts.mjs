import { DIALOG_SELECTOR } from '../native/page.mjs';

const promptIds = new WeakMap();
let nextId = 1;

// Only emit fixed categories. Never retain the identifying attributes, labels,
// form contents, page text or markup which may be present around a prompt.
function promptKind(node) {
    if (node.localName === 'dialog') return 'dialog';
    if (node.matches(DIALOG_SELECTOR)) return 'aria-dialog';
    const name = node.localName;
    if (/^(shreddit|faceplate|reddit|xpromo)-/.test(name)) {
        if (/nsfw|mature|adult|age-(gate|check|verif)/.test(name)) return 'maturity-component';
        if (/login|log-in|sign-in|auth-modal/.test(name)) return 'login-component';
        if (/dialog|modal|interstitial|content-gate|blocking-prompt/.test(name)) return 'prompt-component';
    }
    if (node.matches('iframe[src*="captcha" i], iframe[src*="challenge" i]')) return 'verification-frame';
    if (node.matches('[data-testid*="modal" i], [data-testid*="dialog" i], [data-testid*="content-gate" i], ' +
        '[id*="content-gate" i], [id*="nsfw-modal" i], [slot*="dialog" i]'))
        return 'prompt-marker';
    return null;
}

function parentOf(node) {
    return node.assignedSlot || node.parentElement || (node.parentNode instanceof ShadowRoot ? node.parentNode.host : null);
}

// A role="dialog" can be the shell of a menu or search box. Describe its
// surroundings with categories, never IDs, classes or arbitrary tag names.
function contextOf(node) {
    const context = new Set();
    for (let part = node; part; part = parentOf(part)) {
        const tag = part.localName;
        if (part.matches('header, [role="banner"]')) context.add('header');
        if (part.matches('nav, [role="navigation"]')) context.add('navigation');
        if (part.matches('main, [role="main"]')) context.add('main');
        if (part.matches('[slot="post-media-container"], article, shreddit-post')) context.add('post');
        if (part.matches('[role="search"]') || /search/.test(tag)) context.add('search');
        if (part.matches('[role="menu"]') || /menu|dropdown/.test(tag)) context.add('menu');
        if (/nsfw|mature|adult|age-(gate|check|verif)/.test(tag)) context.add('maturity');
        if (/login|log-in|sign-in|auth-modal/.test(tag)) context.add('login');
        if (/cookie|consent/.test(tag)) context.add('consent');
    }
    return [...context];
}

const wording = {
    'age-check': /over (?:the age of )?18|18\+|at least 18|(?:confirm|verify) your age|mature content|volljährig|mindestens 18|alter bestätigen/i,
    login: /\blog ?in\b|\bsign ?in\b|anmelden|einloggen/i,
    'open-app': /open (?:in |the )?app|in der app öffnen/i,
    consent: /cookie preferences|accept all cookies|alle cookies akzeptieren/i,
    verification: /verify (?:that )?you(?:'re| are) human|captcha/i
};

function composedContent(node, controls) {
    const stack = [node];
    let composedControls = 0, assignedSlots = 0;
    const words = [];
    while (stack.length) {
        const part = stack.pop();
        if (part.nodeType === Node.TEXT_NODE) {
            if (part.data.trim()) words.push(part.data);
            continue;
        }
        if (part.nodeType !== Node.ELEMENT_NODE) continue;
        if (part !== node && part.matches(controls)) composedControls++;
        if (part.matches('script, style, template, input, textarea, select, [contenteditable], article, shreddit-post')) continue;
        const label = part.getAttribute('aria-label');
        if (label) words.push(label);
        let children = (part.shadowRoot || part).childNodes;
        if (part.localName === 'slot' && part.assignedNodes) {
            const assigned = part.assignedNodes();
            if (assigned.length) {
                children = assigned;
                assignedSlots++;
            }
        }
        for (let i = children.length - 1; i >= 0; i--) stack.push(children[i]);
    }
    const text = words.join(' ').replace(/\s+/g, ' ');
    const hints = Object.keys(wording).filter(key => wording[key].test(text));
    return { composedControls, assignedSlots, hasText: !!text.trim(), hints };
}

// A hit inside a shadow root can still be covered outside that root.
function centerHit(node, x, y) {
    let known = true;
    for (let target = node; target;) {
        const root = target.getRootNode();
        if (root.elementFromPoint) {
            let hit = root.elementFromPoint(x, y);
            while (hit && hit !== target) hit = parentOf(hit);
            if (!hit) return false;
        } else known = false;
        target = root instanceof ShadowRoot ? root.host : null;
    }
    return known ? true : null;
}

function describePrompt(node, kind, depth) {
    const controls = 'button, [role="button"], a[href], input:not([type="hidden"]), select';
    const rect = node.getBoundingClientRect();
    if (!promptIds.has(node)) promptIds.set(node, nextId++);
    const result = {
        id: promptIds.get(node),
        kind, depth, defined: node.matches(':defined'), openRoot: !!node.shadowRoot,
        context: contextOf(node),
        ...composedContent(node, controls),
        controls: node.querySelectorAll(controls).length + (node.shadowRoot?.querySelectorAll(controls).length || 0),
        width: Math.round(rect.width), height: Math.round(rect.height),
        block: null, ancestor: false, inert: false, ariaHidden: false,
        pointerEventsNone: getComputedStyle(node).pointerEvents === 'none'
    };
    for (let part = node; part; part = parentOf(part)) {
        result.inert ||= part.hasAttribute('inert');
        result.ariaHidden ||= part.getAttribute('aria-hidden') === 'true';
        if (result.block) continue;
        const style = getComputedStyle(part);
        if (part.matches('dialog:not([open])')) result.block = 'closed';
        else if (part.hasAttribute('hidden') && style.display === 'none') result.block = 'hidden';
        else if (style.display === 'none') result.block = 'display-none';
        else if (style.contentVisibility === 'hidden') result.block = 'content-hidden';
        else if (Number(style.opacity) === 0) result.block = 'transparent';
        if (result.block) result.ancestor = part !== node;
    }
    if (result.block) return result;
    if (getComputedStyle(node).visibility !== 'visible') result.block = 'visibility';
    else if (!rect.width || !rect.height) result.block = 'no-box';
    else if (rect.bottom <= 0 || rect.top >= window.innerHeight || rect.right <= 0 || rect.left >= window.innerWidth)
        result.block = 'offscreen';
    else {
        const x = (Math.max(0, rect.left) + Math.min(window.innerWidth, rect.right)) / 2;
        const y = (Math.max(0, rect.top) + Math.min(window.innerHeight, rect.bottom)) / 2;
        result.centerHit = centerHit(node, x, y);
    }
    return result;
}

export function inspectPrompts() {
    try {
        const roots = [{ root: document, depth: 0 }];
        const candidates = [];
        let frames = 0;
        for (const { root, depth } of roots) {
            for (const node of root.querySelectorAll('*')) {
                if (node.id === 'tm-reddit-nsfw-log-control' || node.id === 'tm-recovered-feed') continue;
                if (node.localName === 'iframe') frames++;
                if (node.shadowRoot instanceof ShadowRoot) roots.push({ root: node.shadowRoot, depth: depth + 1 });
                const kind = promptKind(node);
                if (kind) candidates.push(describePrompt(node, kind, depth));
            }
        }
        return { openRoots: roots.length - 1, frames, candidates };
    } catch {
        return { unavailable: true };
    }
}
