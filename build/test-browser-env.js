// Each test suite runs in its own Node process. Install only its browser doubles
// before importing runtime modules. Late changes (fetch, observers) stay visible.
module.exports = function installBrowser(context) {
    context.window.console = context.console;
    const keys = new Set([...Object.keys(context), 'fetch', 'IntersectionObserver',
        'PerformanceObserver', 'requestAnimationFrame', 'MutationObserver', 'ResizeObserver']);
    for (const key of keys) {
        if (key === 'console' || key === 'buildAttempts') continue;
        Object.defineProperty(globalThis, key, { configurable: true, get: () => context[key] });
    }
};
