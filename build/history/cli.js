// Offline only. Never scan a directory or take part in the release build.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { openHistory, importReports, original, verifyHistory } = require('./store');
const { summarizeCapture } = require('./report');

const parent = process.platform === 'win32' ? ['AppData', 'Local'] : ['.local', 'share'];
const home = path.join(os.homedir(), ...parent, 'RedditNSFW');
const file = path.join(home, 'RedditNSFW.history.sqlite');
const [command = 'stats', ...args] = process.argv.slice(2);

function baseline(db) {
    const totals = db.prepare(`SELECT (SELECT count(*) FROM captures) captures,
        (SELECT count(*) FROM sessions) sessions, (SELECT count(*) FROM events) events,
        (SELECT count(DISTINCT post) FROM posts) posts,
        (SELECT count(*) FROM (SELECT post FROM posts GROUP BY post HAVING count(DISTINCT capture)>1)) recurringPosts`).get();
    const sessions = db.prepare(`SELECT s.id, s.version, s.started, COUNT(c.id) captures, MAX(c.event_count) events,
        (SELECT count(*) FROM incidents WHERE session=s.id) signals
        FROM sessions s JOIN captures c ON c.session=s.id GROUP BY s.id ORDER BY s.started`).all();
    const performance = db.prepare(`SELECT id,session,generated,
        json_extract(metrics,'$.scanTiming.batches') scanBatches,
        json_extract(metrics,'$.scanTiming.maxMs') maxScanMs,
        json_extract(metrics,'$.pagePerformance.frames.slowSamples') slowFrames,
        json_extract(metrics,'$.integrityWork.active') activePolls,
        json_array_length(metrics,'$.videoErrors') videoErrors
        FROM captures ORDER BY generated`).all();
    return { totals, sessions, performance };
}

function* readInputs() {
    if (!args.length) throw Error('Supply explicit report paths or - for stdin');
    for (const arg of args) yield fs.readFileSync(arg === '-' ? 0 : arg);
}

function main() {
    process.umask(0o077);
    if (command === 'import') fs.mkdirSync(home, { recursive: true, mode: 0o700 });
    if (!fs.existsSync(home) || (!fs.existsSync(file) && command !== 'import')) throw Error('Import reports first');
    const real = fs.realpathSync(fs.existsSync(file) ? file : home);
    const relative = path.relative(fs.realpathSync(path.resolve(__dirname, '../..')), real);
    if (!path.isAbsolute(relative) && !relative.startsWith('..' + path.sep)) throw Error('Keep history outside Git');
    const db = openHistory(file);
    try {
        switch (command) {
            case 'import': return importReports(db, readInputs());
            case 'verify': verifyHistory(db); return { verified: true, ...baseline(db).totals };
            case 'stats': return baseline(db);
            case 'summary': return summarizeCapture(original(db, Number(args[0])));
            case 'post': {
                if (!/^[a-z0-9]+$/i.test(args[0] || '')) throw Error('Supply a post ID');
                const post = args[0].toLowerCase();
                return {
                    captures: db.prepare(`SELECT c.id,c.generated,c.session,s.version FROM posts p
                        JOIN captures c ON c.id=p.capture JOIN sessions s ON s.id=c.session
                        WHERE p.post=? ORDER BY c.generated`).all(post),
                    videoErrors: db.prepare(`SELECT c.id AS capture, c.session,
                        json_extract(item.value,'$.code') code, json_extract(item.value,'$.inViewport') inViewport
                        FROM captures c, json_each(c.metrics,'$.videoErrors') item
                        WHERE json_extract(item.value,'$.post')=? ORDER BY c.generated`).all(post),
                    signals: db.prepare(`SELECT session,ordinal,offset_ms,signal FROM incidents
                        WHERE post=? ORDER BY session,ordinal`).all(post)
                };
            }
            case 'export': {
                const bytes = original(db, Number(args[0]));
                const destination = path.join(home, 'capture-' + Number(args[0]) + '.txt');
                fs.writeFileSync(destination, bytes, { flag: 'wx', mode: 0o600 });
                return { destination };
            }
            default: throw Error('Choose import, stats, summary, post, verify or export');
        }
    } finally { db.close(); }
}

try { console.log(JSON.stringify(main(), null, 2)); }
catch (error) {
    console.error('[history]', error instanceof SyntaxError ? 'Malformed report JSON' : error.message);
    process.exitCode = 1;
}
