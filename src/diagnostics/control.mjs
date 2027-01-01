import { sharedLog } from './reporter.mjs';
import { noteIntegrity } from './performance.mjs';

let logControlHost;

// Keep diagnostic UI isolated from Reddit styles and the media recovery path.
export function createLogControl(reporter) {
    const host = document.createElement('div');
    host.id = 'tm-reddit-nsfw-log-control';
    const root = host.attachShadow({ mode: 'open' });
    root.innerHTML = `
        <style>
            :host { all: initial; position: fixed !important; right: 16px !important;
                bottom: 24px !important; z-index: 2147483647 !important;
                font: 14px/1.5 system-ui, sans-serif; color: #f6f6fa; color-scheme: dark; }
            * { box-sizing: border-box; }
            [hidden] { display: none !important; }
            button { font: inherit; cursor: pointer; border: 1px solid #646478;
                border-radius: 8px; padding: 9px 14px; background: #282835; color: #fff; }
            button:hover { background: #3d3d50; }
            button:focus-visible, textarea:focus-visible { outline: 3px solid #b8acff; outline-offset: 3px; }
            button:disabled { cursor: wait; opacity: .7; }
            #copy { display: block; margin-left: auto; background: #55439e;
                box-shadow: 0 3px 16px #0006; }
            #panel { width: min(420px, calc(100vw - 32px)); margin-bottom: 12px;
                padding: 16px; border: 1px solid #646478; border-radius: 12px;
                background: #1c1c27; box-shadow: 0 6px 24px #0008;
                max-height: calc(100vh - 110px); overflow: auto; }
            h2 { font: 600 16px/1.4 system-ui, sans-serif; margin: 0 0 8px; }
            p { margin: 0 0 12px; }
            textarea { display: block; width: 100%; height: min(240px, 40vh);
                margin-bottom: 12px; padding: 10px; resize: vertical; max-height: 50vh;
                background: #11111a; color: #f6f6fa; border: 1px solid #646478;
                border-radius: 6px; font: 12px/1.5 monospace; }
            .actions { display: flex; gap: 8px; justify-content: flex-end; }
            #status { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); }
        </style>
        <section id="panel" role="dialog" aria-labelledby="title" hidden>
            <h2 id="title">RedditNSFW log</h2>
            <p>Clipboard access is unavailable. Copy the selected text (Ctrl+C / ⌘C), then paste it into chat.</p>
            <textarea id="text" aria-label="Diagnostic log" readonly spellcheck="false"></textarea>
            <div class="actions">
                <button id="download" type="button">Download log</button>
                <button id="close" type="button">Close</button>
            </div>
        </section>
        <button id="copy" type="button" title="Copy RedditNSFW diagnostics to paste into chat">Copy log</button>
        <span id="status" role="status" aria-live="polite"></span>`;
    const button = root.getElementById('copy');
    const panel = root.getElementById('panel');
    const text = root.getElementById('text');
    const status = root.getElementById('status');
    let feedbackTimer;

    const closePanel = () => {
        panel.hidden = true;
        button.focus();
    };
    root.getElementById('close').addEventListener('click', closePanel);
    root.addEventListener('keydown', (event) => {
        if (event.key === 'Escape' && !panel.hidden) {
            event.preventDefault();
            closePanel();
        }
    });
    root.getElementById('download').addEventListener('click', () => reporter.export());
    button.addEventListener('click', async () => {
        clearTimeout(feedbackTimer);
        button.disabled = true;
        button.textContent = 'Copying…';
        panel.hidden = true;
        reporter.record('reporter', 'copy-log', { page: location.href });
        try {
            // Call during the click to retain the browser's clipboard user activation.
            await navigator.clipboard.writeText(reporter.format());
            button.textContent = 'Copied!';
            status.textContent = 'Log copied. Paste it into chat.';
        } catch (err) {
            reporter.record('reporter', 'copy-log-failed', { error: err?.message || String(err) });
            text.value = reporter.format();
            panel.hidden = false;
            text.focus();
            text.select();
            button.textContent = 'Copy log';
            status.textContent = 'Copy the selected diagnostic log manually.';
        } finally {
            button.disabled = false;
        }
        feedbackTimer = setTimeout(() => { button.textContent = 'Copy log'; }, 2200);
    });
    return host;
}

export function ensureLogControl() {
    if (!logControlHost) logControlHost = createLogControl(sharedLog);
    if (!logControlHost.isConnected) {
        (document.body || document.documentElement).appendChild(logControlHost);
        noteIntegrity('logControl');
    }
}
