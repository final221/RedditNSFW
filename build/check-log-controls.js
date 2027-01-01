const assert = require('node:assert/strict');
const { expandLog: restoreReferences } = require('./expand-log');
const { subject, context, document, timers, downloads, revoked, focused } = require('./tests/fixture');
const { checkDiagnostics } = require('./tests/handoff');
const { checkEmbedEvents } = require('./tests/embed-watch');
const {
    checkSilentRecovery, checkRecoveryTargets, checkExternalOwnership, checkEmbedDiagnostics,
    checkInlinePlayback, checkDirectGif
} = require('./tests/playback');
const {
    checkIncidentSummary, checkDenialDiagnostics, checkBackdropSharing, checkNativeLoading, checkSnapshotImageRows,
    checkResourceTiming, checkCompactUrls, checkPerformanceDiagnostics
} = require('./tests/observations');

// Keep the entire sequence in one tab so export checks cover all accumulated observations.
async function run() {
    const reporter = subject.sharedLog;
    const oldLog = [
        'Events retained: 2; retention: complete session', '',
        'URL dictionary (substitute tokens to recover full URLs):',
        '@url_1 = https://i.redd.it/example.jpg', '',
        'Repeated event details (substitute tokens to recover JSON):',
        '@detail1 = {"src":"@url_1","literal":"@url1"}', '',
        'Events', '[+2ms] test: old', '@detail1', '', '[+2ms] test: old', '@detail1'
    ].join('\r\n');
    assert.equal(restoreReferences(oldLog).split('{"src":"https://i.redd.it/example.jpg","literal":"@url1"}').length, 3);
    assert.throws(() => restoreReferences(oldLog.replace('retained: 2', 'retained: 3')), /Incomplete/);
    const repeated={src:'https://preview.redd.it/repeated.jpg?width=1080&s=SIGNED#fragment',nested:{complete:true,naturalWidth:750},literal:'@detail1 #1 @url1'};
    for(let i=0;i<12;i++) subject.recordDebug('repeat-format-test',repeated);
    reporter.entries[0].timestamp = new Date(Date.parse(reporter.startedAt) + 123).toISOString();
    reporter.entries[1].timestamp = new Date(Date.parse(reporter.startedAt) - 10).toISOString();
    reporter.record('@detail_1','reference-like-name',{literal:'preserve this source name'});
    const repeatReport=reporter.format();
    assert.ok(repeatReport.includes('Repeated events (ordered references in Events)'));
    assert.ok(repeatReport.includes('Diagnostic summary'));
    assert.ok(repeatReport.includes('#1 #1'), 'references at the same millisecond keep their multiplicity');
    assert.throws(() => restoreReferences(repeatReport.replace('#1 = ', '#9 = ')), /Missing event/);
    const restoredReport=restoreReferences(repeatReport);
    assert.ok(restoredReport.includes('@detail_1: reference-like-name'),'reference-like source/event names remain literal');
    const restoredLines=restoredReport.split('\n');
    const events=restoredLines.flatMap((line,i)=>line.includes('image-recreation: repeat-format-test')?[i]:[]);
    assert.equal(events.length,12,'payload references retain every event and timestamp');
    for(const [position,index] of events.entries()) {
        assert.deepEqual(JSON.parse(restoredLines[index+1]),repeated,'nested payloads and literal reference-like strings round-trip');
        const offset=Number(restoredLines[index].match(/^\[([+-]?\d+)ms\]/)[1]);
        assert.equal(new Date(Date.parse(reporter.startedAt)+offset).toISOString(), reporter.entries[position].timestamp,
            'compact timestamps restore exact millisecond UTC time, including negative offsets');
    }
    subject.recordDebug('test-media-failure', { error: 'Post JSON HTTP 503', source: 'https://v.redd.it/test/DASH_720.mp4' });
    const formatted = reporter.format();
    const eventLines = formatted.split('\n');
    const failureLine = eventLines.findIndex(line => line.includes('image-recreation: test-media-failure'));
    assert.deepEqual(JSON.parse(eventLines[failureLine + 1]), {
        error: 'Post JSON HTTP 503', source: 'https://v.redd.it/test/DASH_720.mp4'
    }, 'compact event JSON preserves every field');
    assert.ok(!eventLines[failureLine + 1].includes('\n'));
    for (const origin of ['a','b','a','b']) reporter.record(origin, 'same-body', repeated);
    const replay = restoreReferences(reporter.format()).split('\nEvents\n')[1].split('\n');
    assert.deepEqual(replay.filter(line => line.endsWith(': same-body')).map(line => line.split('] ')[1]),
        ['a: same-body','b: same-body','a: same-body','b: same-body']);
    assert.ok(eventLines[failureLine + 1].includes('"error":"Post JSON HTTP 503"'), 'events use compact JSON');
    const { SCRIPT_VERSION: version } = require('../src/config.mjs');
    assert.ok(formatted.includes('"version": "' + version + '"'));
    assert.ok(formatted.includes('"debugConsole": false'));
    assert.ok(formatted.includes('"scrollY": 1200'));
    assert.ok(formatted.includes(context.location.href));
    assert.ok(formatted.includes(context.navigator.userAgent));
    assert.ok(formatted.includes('test-media-failure'));
    assert.ok(formatted.includes('Post JSON HTTP 503'));
    reporter.registerSource('broken-snapshot', () => { throw new Error('snapshot unavailable'); });
    assert.ok(reporter.format().includes('snapshot unavailable'), 'one failed snapshot does not block log export');

    assert.equal(context.window.log(), 'reddit-nsfw-log.txt');
    assert.equal(downloads[0].name, 'reddit-nsfw-log.txt');
    assert.equal(await downloads[0].blob.text(), reporter.format(), 'download uses the shared report formatter');
    assert.equal(context.window.redditNSFWExportLog, context.window.log);
    assert.equal(context.window.redditImageRecreationExportLog(), 'reddit-nsfw-log.txt');
    for (const callback of timers.values()) callback();
    timers.clear();
    assert.equal(revoked.length, 2, 'download object URLs are released');

    subject.ensureLogControl();
    subject.ensureLogControl();
    assert.equal(document.body.children.length, 1, 'rescans retain one log control');
    const host = document.body.children[0];
    const root = host.shadowRoot;
    const button = root.getElementById('copy');
    const panel = root.getElementById('panel');
    const text = root.getElementById('text');
    const status = root.getElementById('status');
    assert.ok(root.markup.includes('position: fixed !important'));
    assert.ok(root.markup.includes('calc(100vw - 32px)'));
    assert.ok(root.markup.includes('aria-label="Diagnostic log" readonly'));
    host.remove();
    subject.ensureLogControl();
    assert.equal(document.body.children[0], host, 'Reddit rerender reattaches the existing control');

    let copied;
    let completeCopy;
    context.navigator.clipboard = { writeText(value) {
        copied = value;
        return new Promise(resolve => { completeCopy = resolve; });
    } };
    const copying = button.emit('click');
    assert.equal(button.disabled, true, 'copy feedback covers a pending clipboard write');
    completeCopy();
    await copying;
    assert.equal(copied, reporter.format(), 'clipboard contains the same diagnostics as a download');
    assert.equal(button.disabled, false);
    assert.equal(button.textContent, 'Copied!');
    assert.equal(panel.hidden, true);
    assert.ok(status.textContent.includes('Log copied'));
    for (const callback of timers.values()) callback();
    timers.clear();
    assert.equal(button.textContent, 'Copy log');

    context.navigator.clipboard.writeText = async () => { throw new Error('Clipboard permission denied'); };
    await button.emit('click');
    assert.equal(panel.hidden, false);
    assert.equal(text.value, reporter.format());
    assert.ok(text.value.includes('Clipboard permission denied'));
    assert.equal(focused(), text);
    assert.equal(text.selectionStart, 0);
    assert.equal(text.selectionEnd, text.value.length, 'the full log is selected for manual copying');
    assert.equal(button.disabled, false);
    assert.equal(button.textContent, 'Copy log');
    await root.getElementById('download').emit('click');
    assert.equal(downloads.at(-1).name, 'reddit-nsfw-log.txt');
    let prevented = false;
    await root.emit('keydown', { key: 'Escape', preventDefault() { prevented = true; } });
    assert.equal(prevented, true);
    assert.equal(panel.hidden, true);
    assert.equal(focused(), button, 'closing the panel restores button focus');

    delete context.navigator.clipboard;
    await button.emit('click');
    assert.equal(panel.hidden, false, 'browsers without a clipboard API also get manual copying');
    await root.getElementById('close').emit('click');
    assert.equal(panel.hidden, true);

    context.location.href = 'https://sh.reddit.com/r/another/';
    context.navigator.clipboard = { writeText: async value => { copied = value; } };
    await button.emit('click');
    assert.ok(copied.includes(context.location.href), 'copy takes a fresh snapshot after client-side navigation');
    context.location.href += '?JSC_TOKEN=PRIVATE_TOKEN&js_challenge=PRIVATE_CHECK&keep=ok';
    await button.emit('click');
    assert.ok(copied.includes('Page at export | 0 posts, 0 NSFW wrappers'));
    assert.ok(copied.includes('"challengeParams": true') && copied.includes('keep=ok'));
    assert.ok(!copied.includes('PRIVATE_'), 'challenge evidence never includes parameter values');
    context.location.href = 'https://sh.reddit.com/r/another/';
    assert.equal(subject.collectPageSnapshot().pageState.challengeParams, false);
    document.elementFromPoint = () => { throw Error('unavailable'); };
    const partial = subject.collectPageSnapshot();
    delete document.elementFromPoint;
    assert.equal(partial.pageState, null);
    assert.equal(partial.mediaDiagnostics.totalContainers, 0, 'page probe failure preserves media evidence');
    assert.equal(panel.hidden, true, 'successful retry closes the manual fallback');
    await checkDiagnostics(reporter);
    checkCompactUrls();
    checkSnapshotImageRows();
    checkNativeLoading(reporter);
    context.location.href = context.location.origin + context.location.pathname;
    await checkSilentRecovery(reporter);
    await checkRecoveryTargets(reporter);
    checkExternalOwnership(reporter);
    checkEmbedDiagnostics(reporter);
    await checkInlinePlayback(reporter);
    checkDirectGif(reporter);
    checkIncidentSummary(reporter);
    await checkDenialDiagnostics(reporter);
    checkBackdropSharing();
    checkPerformanceDiagnostics(reporter);
    checkResourceTiming(reporter);
    await checkEmbedEvents(reporter);
    await button.emit('click');
    assert.ok(!copied.includes('PRIVATE_'), 'clipboard writes use the sanitized report');
    context.navigator.clipboard.writeText = async () => { throw new Error('Clipboard permission denied'); };
    await button.emit('click');
    assert.ok(!text.value.includes('PRIVATE_'), 'manual-copy text also strips challenge tokens');
    const beforeUncapped = reporter.entries.length;
    for (let i = 0; i < 5000; i++) reporter.record('test', 'uncapped-event', { i });
    assert.equal(reporter.entries.length, beforeUncapped + 5000, 'history is preserved beyond the old cap');
    assert.deepEqual(Array.from(reporter.entries.slice(beforeUncapped),entry=>JSON.parse(entry.details).i),
        Array.from({length:5000},(_,i)=>i), 'every payload remains in its original order');
    const compressed = reporter.format();
    const expanded = restoreReferences(compressed);
    assert.ok(compressed.length < expanded.length * 0.8, 'repeated scans substantially shrink the timeline');
    assert.ok(compressed.indexOf('Diagnostic summary') < compressed.indexOf('\nSnapshots\n'));
    assert.ok(compressed.includes('HTTP 403') && compressed.includes('direct GIF preview failure'));
    const expected = reporter.entries.map(entry => {
        const offset = Date.parse(entry.timestamp) - Date.parse(reporter.startedAt);
        const stamp = '[' + (offset < 0 ? '' : '+') + offset + 'ms] ';
        return stamp + entry.source + ': ' + entry.event + (entry.details ? '\n' + entry.details : '');
    });
    const actual = expanded.split('\nEvents\n')[1].trimEnd().split('\n\n');
    assert.equal(actual.length, expected.length);
    expected.forEach((value, index) => assert.equal(actual[index], value, 'timeline row ' + index));
    assert.match(expanded.slice(0, 1000), /Export metrics: .*formatMs.*reportChars/);
    const counters = subject.collectPageSnapshot().sessionCounts;
    assert.equal(counters.events, reporter.entries.length);
    assert.equal(counters.uniquePayloads, reporter.payloads.size);
    assert.ok(counters.uniquePayloadChars > 0 && counters.tracedImageSources > 0);
    assert.equal(expanded.split('test: uncapped-event').length - 1, 5000, 'all exported events retain their timestamps');
    assert.ok(expanded.includes('{"i":0}') && expanded.includes('{"i":4999}'));
    assert.ok(!reporter.format().includes('events discarded'));
    console.log('[check-log-controls] Passed automatic inline embed and GIF recovery, backdrop source sharing, card reuse, media retirement, lightboxes, moved images, nested player diagnostics, bounded silent retry and native handoff, copy/download controls, complete-session retention, shared repeat payloads, lossless report references, coalesced native callbacks, complete observed request timing, compact event details, scan timing, foreground timer/frame gaps, native load handoff/sizing, native-player diagnostics, complete snapshots, and URL redaction checks.');
}

run().catch(err => { console.error(err); process.exitCode = 1; });
