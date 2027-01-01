// Run the actual unmodified userscript against a loopback-only synthetic feed.
const { createServer } = require('node:http');
const { execFile } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { SCRIPT_CATALOG } = require('../src/script-catalog');

const browser = process.env.CHROME_BIN || (process.platform === 'win32'
    ? 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe' : 'chromium');
const script = fs.readFileSync(path.resolve(__dirname, '..', SCRIPT_CATALOG.scripts.imageRecreation.file));
const fixture = fs.readFileSync(path.join(__dirname, 'fixture.html'));
const image = '<svg xmlns="http://www.w3.org/2000/svg" width="100" height="80"><rect width="100" height="80" fill="green"/></svg>';
const server = createServer((req, res) => {
    const send = (type, body) => {
        res.setHeader('Content-Type', type);
        res.end(body);
    };
    if (req.url === '/') return send('text/html', fixture);
    if (req.url === '/script.js') return send('text/javascript', script);
    if (req.url.startsWith('/image')) return send('image/svg+xml', image);
    res.writeHead(404).end();
});
server.listen(0, '127.0.0.1', () => {
    const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'reddit-browser-test-'));
    const args = ['--headless', '--disable-background-networking', '--no-first-run', '--disable-extensions',
        '--user-data-dir=' + profile, '--virtual-time-budget=100000', '--dump-dom',
        'http://127.0.0.1:' + server.address().port + '/'];
    execFile(browser, args, { timeout: 45000, windowsHide: true }, (error, output, stderr) => {
        server.close();
        fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
        const result = output.match(/<output id="result">([^<]+)<\/output>/)?.[1];
        const delay = result?.match(/^PASS (\d+)$/)?.[1];
        if (error || !delay) {
            console.error('[check-browser]', error?.message || result || 'Fixture did not finish', stderr.slice(-600));
            process.exitCode = 1;
        } else {
            console.log('[check-browser] Passed startup, clipping, gallery events, card retirement, navigation, native handoff, page diagnostics and empty feed recovery.');
            console.log('[check-browser] Empty RedGIFs embed visible to local frame request in ' + delay + ' ms of virtual time.');
        }
    });
});
