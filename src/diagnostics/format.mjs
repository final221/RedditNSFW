import { extractPostIdToken } from '../card.mjs';

export function isChallengeParameter(key) {
    return /^(solution|js_challenge|jsc_token|jsc_orig_r)$/i.test(key) || /^cf_chl_/i.test(key);
}

export function sanitizeLogText(text) {
    return String(text).replace(/https?:\/\/[^\s"'<>\\]+/gi, (raw) => {
        try {
            const url = new URL(raw);
            let changed = false;
            for (const key of [...url.searchParams.keys()]) {
                if (isChallengeParameter(key)) {
                    url.searchParams.delete(key);
                    changed = true;
                }
            }
            return changed ? url.href : raw;
        } catch {
            return raw;
        }
    });
}

export function compactLogUrls(report) {
    // Export-only, lossless references; stored events and runtime URLs stay literal.
    const pattern = /https?:\/\/[^\s"'<>\\]+/gi;
    const counts = new Map();
    for (const [url] of report.matchAll(pattern)) counts.set(url, (counts.get(url) || 0) + 1);
    let prefix = '@url';
    while (report.includes(prefix)) prefix += '_';
    const aliases = new Map();
    for (const [url, count] of counts) {
        const token = prefix + (aliases.size + 1);
        if (count > 1 && count * (url.length - token.length) > url.length + token.length + 4) aliases.set(url, token);
    }
    if (!aliases.size) return report;
    const dictionary = 'URL dictionary (substitute tokens to recover full URLs):\n' +
        [...aliases].map(([url, token]) => `${token} = ${url}`).join('\n');
    const compact = report.replace(pattern, url => aliases.get(url) || url);
    const divider = compact.indexOf('\n\nSnapshots\n');
    const result = divider >= 0
        ? compact.slice(0, divider) + '\n\n' + dictionary + compact.slice(divider)
        : compact + '\n\n' + dictionary;
    return result.length < report.length ? result : report;
}

export function compactSnapshotImageRows(serialized) {
    // One complete image per row; outer structure stays indented. Temporary
    // markers never enter the report and cannot collide with literal content.
    try {
        const snapshot = JSON.parse(serialized);
        const rows = [];
        const literal = JSON.stringify(snapshot);
        let prefix = '@snapshotImage';
        while (literal.includes(prefix)) prefix += '_';
        const marked = JSON.stringify(snapshot, (key, value) => key === 'images' && Array.isArray(value)
            ? value.map(image => { const token = prefix + rows.length; rows.push(JSON.stringify(image)); return token; })
            : value, 2);
        const compact = marked.replace(new RegExp('"' + prefix + '(\\d+)"', 'g'), (_, index) => rows[Number(index)]);
        return compact.length < serialized.length ? compact : serialized;
    } catch {
        return serialized;
    }
}

function describeElement(el) {
    if (!(el instanceof Element)) return String(el);

    return {
        tag: el.tagName.toLowerCase(),
        id: el.id || null,
        className: el.className || null,
        reason: el.getAttribute('reason'),
        hasBlurredAttribute: el.hasAttribute('blurred'),
        blurredProperty: typeof el.blurred === 'undefined' ? null : el.blurred,
        ariaLabel: el.getAttribute('aria-label'),
        text: (el.textContent || '').trim()
    };
}

export function describeLogValue(value) {
    if (value instanceof Element) return describeElement(value);
    if (value instanceof Document) return '[document]';
    if (value instanceof Error) {
        return {
            name: value.name,
            message: value.message,
            stack: value.stack
        };
    }
    return value;
}

export function indexHistory(entries) {
    // Separate maps avoid constructing a large composite key for every observation.
    const sources = new Map(), groups = [];
    const order = new Uint32Array(entries.length);
    for (let i = 0; i < entries.length; i++) {
        const entry = entries[i];
        if (!sources.has(entry.source)) sources.set(entry.source, new Map());
        const names = sources.get(entry.source);
        if (!names.has(entry.event)) names.set(entry.event, new Map());
        const bodies = names.get(entry.event);
        if (!bodies.has(entry.details)) {
            bodies.set(entry.details, groups.length);
            groups.push({ entry, first: i, last: i, count: 0 });
        }
        order[i] = bodies.get(entry.details);
        const group = groups[order[i]];
        group.last = i;
        group.count++;
    }
    return { groups, order };
}

export function appendTimeline(lines, entries, history, start) {
    let id = 0;
    for (const group of history.groups) {
        const { source, event, details } = group.entry;
        if (group.count < 2 || !details.startsWith('{') || /[\r\n]/.test(details)) continue;
        if (!id) lines.push('', 'Repeated events (ordered references in Events)');
        group.key = '#' + (++id);
        lines.push(group.key + ' = ' + source + ': ' + event, details);
    }
    lines.push('', 'Events');
    let previousTime = null, stamp;
    let batch = [];
    const flush = () => {
        if (!batch.length) return;
        lines.push(stamp + ' ' + batch.join(' '));
        batch.length = 0;
    };
    for (let i = 0; i < entries.length; i++) {
        const { timestamp, source, event, details } = entries[i];
        if (timestamp !== previousTime) {
            flush();
            previousTime = timestamp;
            const offset = Date.parse(timestamp) - start;
            stamp = '[' + (offset >= 0 ? '+' : '') + offset + 'ms]';
        }
        const key = history.groups[history.order[i]].key;
        if (key) {
            batch.push(key);
        } else {
            flush();
            lines.push(stamp + ' ' + source + ': ' + event);
            if (details) lines.push(details);
            lines.push('');
        }
    }
    flush();
}

function diagnosticSignal(event, data, promotions) {
    switch (event) {
        case 'fetch-post-data-failed':
            return data.request?.timedOut ? 'metadata timeout' :
                data.request?.status ? 'metadata HTTP ' + data.request.status : 'metadata lookup failed';
        case 'fallback-build-failed':
            return data.retryDelayMs != null ? 'recovery retry scheduled' : 'recovery attempt failed';
        case 'fallback-timer-fired':
            if (data.lastResolvedNativeImage?.imageConnected && data.lastResolvedNativeImage.imageInHost === false)
                return 'previous image outside card at deadline';
            break;
        case 'feed-recovery': return 'feed recovery ' + data.phase + (data.status ? ' (HTTP ' + data.status + ')' : '');
        case 'feed-denial': return 'listing 403 / ' + data.format + ' / ' +
            (data.sample === 'unavailable' ? 'sample unavailable' : data.hints.join(', ') || 'no recognized wording') +
            (data.sample === 'prefix' ? ' (prefix only)' : '') +
            (data.retryAfterSeconds != null ? ' / Retry-After ' + data.retryAfterSeconds + 's' : '');
        case 'feed-prompts': return 'prompt check at ' + data.stage + ' / ' + promptSummary(data);
        case 'feed-media-failed': return 'feed media unavailable';
        case 'fallback-build-success': return 'replacement installed';
        case 'fallback-build-error': return 'reconstruction exception';
        case 'metadata-cooldown': return 'post lookup deferred by backoff';
        case 'fallback-yielded-to-native': return 'returned to native media';
        case 'native-handoff-layout-lost': return 'layout lost at handoff';
        case 'native-media-error': return 'native player error';
        case 'native-image-error': return 'native image error';
        case 'image-preload-timeout': return 'image preload timeout';
        case 'fallback-image-state': if (data.phase === 'error') return 'replacement image error'; break;
        case 'direct-gif-state': if (data.failedPreview) return 'direct GIF preview failure'; break;
        case 'native-embed-state': {
            if (data.visibility !== 'visible' || !data.viewport?.intersectsViewport) break;
            if (!Array.isArray(data.surfaces)) break;
            const embed = data.surfaces.find(s => s?.tag === 'shreddit-embed' && s.visible &&
                s.viewport?.intersectsViewport !== false && s.configuredFrame && !s.children && !s.hasText &&
                s.shadowContent?.directChildren === 0 && !s.shadowContent.hasText);
            if (embed) return 'configured embed with no child elements (node ' + embed.nodeId + ')';
            break;
        }
        case 'inline-playback': return 'inline ' + data.phase + ' (' + data.reason + ')';
        case 'native-image-state': {
            const images = data.nativeImages?.images;
            if (images?.length && Array.isArray(images) && data.hostBox?.height > 0 &&
                images.every(img => img?.complete && /[?&]blur=/i.test(img.src) && img.renderedBox?.height === 0))
                return 'only zero-height blurred images in a sized card';
            break;
        }
        case 'native-image-preload':
            if (data.imageId && data.src && data.normalizedPostUrl) promotions.set(data.imageId, data);
            break;
        case 'native-image-load': {
            if (!data.imageState?.usable || !data.imageViewport?.intersectsViewport || data.imageViewport.visibility !== 'visible') break;
            const hint = promotions.get(data.imageState.imageId);
            if (hint?.viewport?.intersectsViewport === false && hint.src === data.src &&
                hint.normalizedPostUrl === data.normalizedPostUrl) return 'promoted offscreen, loaded in view';
            return 'usable image load in viewport';
        }
        case 'scan-slow': case 'scroll-frame-gap': case 'page-timer-lag': return event;
    }
}

function promptSummary(sample) {
    if (!Array.isArray(sample.candidates)) return 'unavailable';
    const counts = new Map();
    for (const item of sample.candidates) {
        const label = item.block || (item.inert ? 'inert' : item.centerHit == null ? 'untested' :
            item.centerHit ? 'center hit' : 'center missed');
        counts.set(label, (counts.get(label) || 0) + 1);
    }
    return sample.candidates.length + ' candidates in document and ' + sample.openRoots + ' open roots' +
        [...counts].map(([label, count]) => ', ' + count + ' ' + label).join('');
}

export function summarizeHistory(entries, history, start, snapshot) {
    const signals = new Map();
    const promotions = new Map();
    // Most labels depend only on an event body. Promotion and load pairs also
    // depend on ordering, so process those in timeline order even on repeats.
    for (let i = 0; i < entries.length; i++) {
        const { entry, count, first, last } = history.groups[history.order[i]];
        const paired = entry.event === 'native-image-preload' || entry.event === 'native-image-load';
        if (!paired && i !== first) continue;
        if (!/^(fetch-post-data-failed|feed-|fallback-|native-|metadata-cooldown|direct-gif-state|image-preload-timeout|inline-playback|scan-slow|scroll-frame-gap|page-timer-lag)/.test(entry.event)) continue;
        let data;
        try { data = JSON.parse(entry.details); } catch { continue; }
        if (!data || typeof data !== 'object') continue;
        const signal = diagnosticSignal(entry.event, data, promotions);
        if (!signal) continue;
        const post = signal === 'usable image load in viewport' ? null : extractPostIdToken(data.normalizedPostUrl || data.postPath);
        const key = (post ? post + ' / ' : '') + signal;
        if (!signals.has(key)) signals.set(key, { first: i, last: i, count: 0 });
        const item = signals.get(key);
        item.last = Math.max(paired ? i : last, item.last);
        item.count += paired ? 1 : count;
    }
    const offset = index => Date.parse(entries[index].timestamp) - start;
    const lines = ['Diagnostic summary', 'Observed counts and first/last offsets in ms. Samples do not prove playback.'];
    const page = snapshot?.pageState;
    if (page?.prompts) {
        lines.push('Prompt check at export | ' + promptSummary(page.prompts));
        for (const item of page.prompts.candidates || []) {
            if (item.composedControls == null) continue;
            const clues = [...new Set([...item.context, ...item.hints])];
            lines.push('  Candidate ' + item.id + ' | ' + item.kind + ', ' + (item.block || 'layout box present') +
                ', controls ' + item.composedControls + (item.hasText ? ', wording present' : ', no wording') +
                (clues.length ? ' | ' + clues.join(', ') : ''));
        }
    }
    if (page) lines.push('Page at export | ' + page.posts + ' posts, ' + snapshot.matchingContainers +
        ' NSFW wrappers, ' + page.dialogs + ' dialog candidates, ' + page.blur.length +
        ' sampled blur sources, challenge parameters ' + (page.challengeParams ? 'present' : 'absent'));
    if (page?.posts === 0 && page.articles === 0 && page.mediaSlots === 0 && page.allBlurWrappers === 0 &&
        page.blur.some(item => item.sample === 'main' && item.tag === page.main && item.filter)) {
        const main = page.blurredMain;
        lines.push('Blurred main without recognized posts | ' + (main
            ? main.commentLinks + ' links to comments, ' + main.loadedImages + '/' + main.images + ' images loaded'
            : 'No content counts in this capture'));
        const feed = snapshot.feedRecovery;
        if (feed?.lastCheck?.hiddenExternalFrames) {
            lines.push('Verification frames outside the feed hidden by a parent | ' + feed.lastCheck.hiddenExternalFrames);
        }
        if (feed?.atExport && feed.lastCheck) {
            lines.push('Feed recovery ' + feed.phase + ' | ' + feed.lastCheck.trigger + ' check: ' +
                feed.lastCheck.reason + (feed.lastCheck.gate ? ' (' + feed.lastCheck.gate + ')' : '') +
                ', at export: ' + feed.atExport);
        }
    }
    const polls = snapshot?.integrityWork;
    if (polls) lines.push('Integrity passes | ' + polls.passes + ' total, ' + polls.active +
        ' with tracked actions, ' + polls.repairs + ' with repairs');
    const usage = snapshot?.backdropUsage;
    if (usage) lines.push('Backdrop URLs | ' + usage.backgroundOnly.sources + ' seen only on backdrops, ' +
        usage.shared.sources + ' shared with other images. See backdropUsage for timing coverage.');
    for (const post of snapshot?.mediaDiagnostics?.posts || []) {
        const id = extractPostIdToken(post.normalizedPostUrl) || 'unknown post';
        const players = [post.nativeOwner, post.fallbackVideo, ...(post.embed?.surfaces || [])];
        for (const player of players) {
            if (player?.tag !== 'video' || !player.error?.code) continue;
            lines.push('- ' + id + ' / video error ' + player.error.code + ' at export (' +
                (post.inViewport ? 'card in view' : 'offscreen') + ')');
        }
    }
    if (!signals.size) lines.push('No highlighted timeline events. Check snapshots for other symptoms.');
    for (const [label, { count, first, last }] of signals) {
        const range = first === last ? offset(first) : offset(first) + '..' + offset(last);
        lines.push('- ' + label + ' | ' + count + ' at ' + range);
    }
    return lines;
}
