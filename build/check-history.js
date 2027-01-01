const assert = require('node:assert/strict');
const { openHistory, importReports, original, verifyHistory } = require('./history/store');

function report(rows, number, origin = 42) {
    const snapshot = { version: '1.55', timingClock: {timeOriginMs: origin}, config: {}, marker: number };
    return Buffer.from(['RedditNSFW Combined Debug Log', 'Generated: 2027-01-01T01:00:00.000Z',
        'Session started: 2027-01-01T00:00:00.000Z', 'User agent: sample',
        'Events retained: ' + rows.length + '; retention: complete session', '', 'Snapshots',
        '## image-recreation', JSON.stringify(snapshot), '', 'Repeated events (ordered references in Events)',
        '#1 = sample: native-image-error', '{"normalizedPostUrl":"/comments/test/"}', '', 'Events',
        ...rows, ''].join('\r\n'));
}

const db = openHistory(':memory:');
try {
    const start = '[+0ms] sample: script-start\n{"version":"1.55"}\n';
    const rows = [start, '[+2ms] #1', '[+2ms] #1', '[-1ms] #1'];
    const a = report(rows.slice(0, 2), 1), b = report(rows, 2);
    const saved = importReports(db, [a, b, b, report(rows.slice(0, 3), 3)]);
    assert.deepEqual(saved.map(r => r.added), [2,2,0,0]);
    assert.ok(saved[2].duplicate);
    assert.deepEqual(original(db, 2), b);
    assert.equal(db.prepare('SELECT count(*) n FROM captures').get().n, 3);
    assert.equal(db.prepare('SELECT count(*) n FROM incidents').get().n, 3);
    assert.deepEqual(db.prepare('SELECT offset_ms FROM timeline ORDER BY ordinal').all().map(row => row.offset_ms), [0,2,2,-1]);
    const conflict = report([start, '[+3ms] #1'], 4);
    assert.throws(() => importReports(db, [conflict, Buffer.from('partial input')]));
    assert.equal(db.prepare('SELECT count(*) n FROM sessions').get().n, 1);
    const other = importReports(db, [conflict, report([start], 5), report(rows, 6, 43)]);
    assert.deepEqual(other.map(r => r.added), [2,1,4], 'divergent, ambiguous and separate clock histories stay distinct');
    verifyHistory(db);
    const { subject, context } = require('./tests/fixture');
    const { SCRIPT_VERSION } = require('../src/config.mjs');
    context.performance.timeOrigin = Date.now();
    subject.recordDebug('script-start', { version: SCRIPT_VERSION });
    const notice = { postPath:'/comments/test/', request:{ status:403 } };
    subject.recordDebug('fetch-post-data-failed', notice);
    subject.recordDebug('fetch-post-data-failed', notice);
    const first = Buffer.from(subject.sharedLog.format());
    subject.recordDebug('fallback-build-failed', {normalizedPostUrl:'/comments/test/'});
    const second = Buffer.from(subject.sharedLog.format());
    const imported = importReports(db, [first, second]);
    assert.deepEqual(imported.map(r => r.added), [3, 1]);
    assert.deepEqual(original(db, imported[1].capture), second);
    assert.ok(require('./history/report').summarizeCapture(second).some(line => line.includes('metadata HTTP 403 | 2')));
    verifyHistory(db);
    db.exec('UPDATE events SET offset_ms=99 WHERE ordinal=1');
    assert.throws(() => verifyHistory(db), /mismatch/);
    console.log('[history] Passed overlap, replay, identity, duplicates, rollback and corruption checks.');
} finally { db.close(); }
