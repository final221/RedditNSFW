import { measureScan } from '../diagnostics/performance.mjs';

// Only the canonical provider address is reused. Never transplant Reddit's HTML.
export function redgifsFrameUrl(node) {
    for (const name of node.getAttributeNames?.() || []) {
        if (!/html|embed/i.test(name)) continue;
        const html = node.getAttribute(name) || '';
        const match = html.match(/<iframe\b[^>]*?\ssrc\s*=\s*["']https:\/\/(?:www\.)?redgifs\.com\/ifr\/([a-z0-9-]+)\/?(?:\?[^"'<>]*)?["']/i);
        if (match) return 'https://www.redgifs.com/ifr/' + match[1];
    }
    return null;
}

// Keep a wake-up path even when a newly opened tab has a zero-size embed.
// Only foreground cards in range need individual layout and content observers.
export function createEmbedWatch(recheck) {
    const targets = new Map();
    const hosts = new WeakMap();
    let viewport;

    function track(host, node) {
        if (typeof IntersectionObserver !== 'function') return;
        if (!viewport) viewport = new IntersectionObserver(entries => measureScan('inline-playback', () => {
            const changed = new Set(entries.map(({ target }) => hosts.get(target) || target));
            for (const host of changed) {
                const current = targets.get(host);
                if (current) recheck(current, 'intersection');
            }
        }));
        // The card can already intersect while its player is still below the fold.
        hosts.set(node, host);
        viewport.observe(host);
        viewport.observe(node);
    }

    function forget(host) {
        const entry = targets.get(host);
        if (!entry) return;
        targets.delete(host);
        viewport?.unobserve(host);
        if (hosts.get(entry.node) === host) {
            hosts.delete(entry.node);
            viewport.unobserve(entry.node);
        }
        entry.resize?.disconnect();
        entry.changes?.disconnect();
    }

    function watch(entry) {
        const { host, blur, node, owner, root } = entry;
        const wake = trigger => {
            if (targets.get(host) === entry) measureScan('inline-playback', () => recheck(entry, trigger));
        };
        if (typeof ResizeObserver === 'function') {
            entry.resize = new ResizeObserver(() => wake('resize'));
            entry.resize.observe(node);
        }
        if (typeof MutationObserver === 'function') {
            const changes = entry.changes = new MutationObserver(records => {
                // Ignore our own layer being attached to, or removed from, the host.
                if (records.every(record => record.target === host &&
                    [...record.addedNodes, ...record.removedNodes].every(el => el.className === 'tm-inline-playback'))) return;
                wake('mutation');
            });
            changes.observe(host, { childList: true, subtree: true });
            const attributeFilter = ['aria-busy', 'hidden', 'class', 'style', 'slot', 'embed-html'];
            for (const element of new Set([blur, owner, node])) {
                changes.observe(element, { attributeFilter });
            }
            if (root) changes.observe(root, { childList: true, characterData: true, subtree: true });
            if (owner !== node && owner.shadowRoot) changes.observe(owner.shadowRoot, { childList: true, subtree: true });
        }
    }

    function update(host, blur, postUrl, owner, active) {
        if (!postUrl || owner?.reason !== 'revealed-embed-present') return forget(host);
        const nodes = host.querySelectorAll('shreddit-embed');
        if (nodes.length !== 1 || !redgifsFrameUrl(nodes[0])) return forget(host);
        const node = nodes[0];
        const root = node.shadowRoot;
        const previous = targets.get(host);
        if (previous && previous.node === node && previous.root === root && previous.active === active &&
            previous.owner === owner.node && previous.blur === blur && previous.postUrl === postUrl) return;
        if (previous?.node === node) {
            previous.resize?.disconnect();
            previous.changes?.disconnect();
        } else {
            forget(host);
            track(host, node);
        }
        const entry = { host, blur, postUrl, node, owner: owner.node, root, active };
        targets.set(host, entry);
        if (active) watch(entry);
    }

    function visibility() {
        if (!targets.size) return;
        measureScan('inline-playback', () => {
            // A recheck can replace its entry as observers are enabled or disabled.
            for (const entry of [...targets.values()]) recheck(entry, 'visibility');
        });
    }

    function prune(connected, retire) {
        for (const [host, entry] of targets) {
            if (connected(host, entry) && host.contains(entry.node) && host.contains(entry.owner)) continue;
            forget(host);
            retire(host, 'detached');
        }
    }

    return { update, forget, visibility, prune };
}
