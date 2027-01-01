import { DIALOG_SELECTOR } from '../native/page.mjs';

const promptIds = new WeakMap();
let nextId = 1;

// Only emit fixed categories. Never retain the identifying attributes, labels,
// form contents, page text or markup which may be present around a prompt.
function promptKind(node) {
    if (node.localName === 'dialog') return 'dialog';
    if (node.matches(DIALOG_SELECTOR)) return 'aria-dialog';
    const name = node.localName;
    if (/^(shreddit|faceplate|reddit)-/.test(name)) {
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
