import { recordDebug } from '../diagnostics/reporter.mjs';
import { customTargets, forceRelative } from '../recovery/layers.mjs';

export function measureFallbackLayout(host, blurContainer, sourceImg, preloadedImg) {
    const hostRect = host instanceof Element ? host.getBoundingClientRect() : null;
    const blurRect = blurContainer instanceof Element ? blurContainer.getBoundingClientRect() : null;
    const sourceRect = sourceImg instanceof Element ? sourceImg.getBoundingClientRect() : null;
    const naturalWidth = preloadedImg?.naturalWidth || sourceImg?.naturalWidth || 0;
    const naturalHeight = preloadedImg?.naturalHeight || sourceImg?.naturalHeight || 0;
    const width = Math.max(
        0,
        host?.clientWidth || 0,
        Math.round(hostRect?.width || 0),
        blurContainer?.clientWidth || 0,
        Math.round(blurRect?.width || 0),
        sourceImg?.clientWidth || 0,
        Math.round(sourceRect?.width || 0)
    );
    const hostHeight = Math.max(host?.clientHeight || 0, Math.round(hostRect?.height || 0));
    const measuredHeight = Math.max(
        0,
        hostHeight,
        blurContainer?.clientHeight || 0,
        Math.round(blurRect?.height || 0),
        sourceImg?.clientHeight || 0,
        Math.round(sourceRect?.height || 0)
    );

    const collectHeightCaps = () => {
        const caps = [];
        const tryAdd = (raw) => {
            if (raw == null || raw === '' || raw === 'none') return;
            const match = String(raw).match(/([0-9]+(?:\.[0-9]+)?)px/i);
            if (!match) return;
            const value = Math.round(Number(match[1]));
            if (Number.isFinite(value) && value > 0) {
                caps.push(value);
            }
        };

        if (sourceImg instanceof Element) {
            tryAdd(sourceImg.style.maxHeight);
            tryAdd(getComputedStyle(sourceImg).maxHeight);
        }

        let current = sourceImg instanceof Element ? sourceImg.parentElement : null;
        while (current instanceof Element) {
            tryAdd(current.style.maxHeight);
            tryAdd(getComputedStyle(current).maxHeight);
            if (current === blurContainer || current === host) break;
            current = current.parentElement;
        }

        if (blurContainer instanceof Element) {
            tryAdd(blurContainer.style.maxHeight);
            tryAdd(getComputedStyle(blurContainer).maxHeight);
        }

        return caps;
    };

    let height = measuredHeight;
    if (!height && width > 0 && naturalWidth > 0 && naturalHeight > 0) {
        height = Math.round(width * naturalHeight / naturalWidth);
    }
    if (!height && naturalHeight > 0) {
        height = naturalHeight;
    }

    const heightCaps = collectHeightCaps();
    const heightCap = heightCaps.length ? Math.min(...heightCaps) : 0;
    if (heightCap > 0 && height > heightCap) {
        height = heightCap;
    }

    return {
        width,
        height,
        naturalWidth,
        naturalHeight,
        hostHeight,
        seededHostHeight: hostHeight === 0 && height > 0,
        aspectRatio: naturalWidth > 0 && naturalHeight > 0 ? `${naturalWidth} / ${naturalHeight}` : null,
        heightCap: heightCap || null
    };
}

export function applyFallbackLayout(host, layer, frame, layout, kind) {
    if (!(host instanceof Element) || !(layer instanceof Element) || !layout) return;

    forceRelative(host);

    if (layout.seededHostHeight) {
        if (host.dataset.tmFallbackMinHeightApplied !== '1') {
            host.dataset.tmFallbackPrevMinHeight = host.style.minHeight || '';
            host.dataset.tmFallbackMinHeightApplied = '1';
        }
        host.style.minHeight = `${Math.max(layout.height, 180)}px`;
        const target = customTargets.get(host);
        if (target) target.appliedHeight = host.style.minHeight;
    }

    const target = frame instanceof Element ? frame : layer;
    if (layout.height > 0) {
        target.style.minHeight = `${Math.max(layout.height, 180)}px`;
    }
    if (frame instanceof Element && layout.aspectRatio) {
        frame.style.aspectRatio = layout.aspectRatio;
    }

    recordDebug('fallback-layout-seeded', {
        kind,
        width: layout.width,
        height: layout.height,
        naturalWidth: layout.naturalWidth,
        naturalHeight: layout.naturalHeight,
        seededHostHeight: layout.seededHostHeight,
        aspectRatio: layout.aspectRatio
    });
}
