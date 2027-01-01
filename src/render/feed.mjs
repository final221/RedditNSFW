import { CONFIG } from '../config.mjs';
import { recordDebug } from '../diagnostics/reporter.mjs';
import { resolveMediaFromPost } from '../media/sources.mjs';
import { installFallbackMedia } from './layers.mjs';
import { describeNativeOwner } from '../native/owner.mjs';

// Listing destinations can be arbitrary outbound links. Only request Reddit
// assets, and build the comments links ourselves from validated identifiers.
function safeAsset(raw) {
    try {
        const url = new URL(raw);
        return url.protocol === 'https:' && !url.username && !url.password && !url.port &&
            /^(i|v|preview|cf\.preview|external-preview)\.redd\.it$/i.test(url.hostname) &&
            !url.searchParams.has('blur');
    } catch { return false; }
}

export function listingMedia(post) {
    let media = resolveMediaFromPost(post);
    if (!media) return null;
    if (media.type === 'gallery') return media.items.every(item => safeAsset(item.src)) ? media : null;
    if (media.type === 'video') {
        media.sources = media.sources.filter(safeAsset);
        if (!media.sources.length) return null;
        if (!safeAsset(media.poster)) media.poster = null;
        return media;
    }
    if (!safeAsset(media.src)) media = resolveMediaFromPost({ preview: post.preview });
    if (media?.type !== 'image' || !safeAsset(media.src)) return null;
    media.resolutions = media.resolutions.filter(item => safeAsset(item?.url || item?.u));
    return media;
}

const styles = `
    :host { all:initial; position:fixed; inset:64px 0 0; z-index:20; color-scheme:light dark;
        color:light-dark(#192127,#edf0f2); background:light-dark(#f5f7f8,#101316);
        font:15px/1.45 system-ui,sans-serif; }
    section { overflow:auto; height:100%; overscroll-behavior:contain; }
    header, article, footer { max-width:720px; margin:auto; padding:16px; }
    header { display:flex; align-items:center; gap:12px; }
    header strong { font-size:20px; overflow-wrap:anywhere; }
    small, footer { color:light-dark(#52616c,#b3c0c9); }
    button { font:inherit; background:light-dark(#e2e8ec,#303940); border:0; color:inherit;
        border-radius:20px; padding:8px 14px; cursor:pointer; }
    header button { margin-left:auto; }
    article { border-radius:15px; background:light-dark(white,#1d2226); margin-bottom:14px; }
    a { color:inherit; font-size:18px; font-weight:600; text-decoration:none; overflow-wrap:anywhere; }
    a:hover { text-decoration:underline; }
    p { white-space:pre-wrap; overflow-wrap:anywhere; }
    .media { margin-top:12px; position:relative; border-radius:12px; overflow:hidden;
        background:#151719; height:clamp(180px, min(75vh, 105vw), 740px); }
    footer { padding-bottom:84px; text-align:center; }
`;

function add(parent, tag, text) {
    const node = document.createElement(tag);
    if (text) node.textContent = text;
    parent.append(node);
    return node;
}

export function createFeedView(name, dismiss, more) {
    const host = document.createElement('div');
    host.id = 'tm-recovered-feed';
    const root = host.attachShadow({ mode: 'open' });
    add(root, 'style', styles);
    const section = add(root, 'section');
    section.setAttribute('aria-label', 'Recovered feed');
    const header = add(section, 'header');
    add(header, 'strong', 'r/' + name);
    add(header, 'small', 'Recovered feed');
    add(header, 'button', 'Close').onclick = dismiss;
    const cards = add(section, 'div');
    const footer = add(section, 'footer');
    const href = location.href;
    const pending = new WeakMap();
    async function render(box) {
        const { media, url, title } = pending.get(box);
        pending.delete(box);
        const live = () => box.isConnected && href === location.href;
        if (!live()) return;
        try {
            if (await installFallbackMedia(box, null, { alt: title }, media, url, live)) return;
        } catch { /* Leave the native comments link available. */ }
        if (live()) {
            box.remove();
            recordDebug('feed-media-failed', { normalizedPostUrl: url });
        }
    }
    const observer = typeof IntersectionObserver === 'function' ? new IntersectionObserver(entries => {
        for (const { target, isIntersecting } of entries) {
            if (!isIntersecting || !pending.has(target)) continue;
            observer.unobserve(target);
            void render(target);
        }
    }, { root: section, rootMargin: CONFIG.fallbackViewportMarginPx + 'px 0px' }) : null;

    let next;
    function advance() {
        if (!next || document.hidden) return;
        next = null;
        footer.textContent = 'Loading posts…';
        more();
    }
    section.addEventListener('scroll', () => {
        if (section.scrollHeight - section.scrollTop - section.clientHeight < 600) advance();
    }, { passive: true });

    return {
        host,
        append(posts, hasMore) {
            if (!host.isConnected) document.body.append(host);
            const boxes = [];
            for (const post of posts) {
                const card = add(cards, 'article');
                const url = location.origin + '/r/' + name + '/comments/' + post.id + '/';
                add(card, 'a', post.title).href = url;
                recordDebug('feed-post', { normalizedPostUrl: url });
                if (post.spoiler) continue;
                if (post.is_self && typeof post.selftext === 'string') add(card, 'p', post.selftext);
                let media;
                try { media = listingMedia(post); } catch { continue; }
                if (!media) continue;
                const box = add(card, 'div');
                box.className = 'media';
                pending.set(box, { media, url, title: post.title });
                boxes.push(box);
            }
            footer.textContent = hasMore ? '' : 'End of feed';
            if (hasMore) {
                next = add(footer, 'button', 'More posts');
                next.onclick = advance;
            }
            // Start the first screen immediately, even before observer delivery.
            const edge = section.getBoundingClientRect().bottom + CONFIG.fallbackViewportMarginPx;
            for (const box of boxes) {
                if (!observer || box.getBoundingClientRect().top <= edge) void render(box);
                else observer.observe(box);
            }
        },
        snapshot() {
            return [...cards.children].map(card => {
                const image = card.querySelector('img');
                const video = card.querySelector('video');
                return {
                    normalizedPostUrl: card.firstElementChild?.href,
                    pending: pending.has(card.querySelector('.media')),
                    image: image && describeNativeOwner({ node: image, reason: 'listing-image' }, true),
                    video: video && describeNativeOwner({ node: video, reason: 'listing-video' }, true)
                };
            });
        },
        end() { footer.textContent = 'No more posts available'; },
        remove() {
            observer?.disconnect();
            host.remove();
        }
    };
}
