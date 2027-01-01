const { DatabaseSync } = require('node:sqlite');
const { gzipSync, gunzipSync } = require('node:zlib');
const { parseReport, digest } = require('./report');

function openHistory(filename) {
    const db = new DatabaseSync(filename);
    db.exec('PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000; PRAGMA temp_store=MEMORY;');
    const version = db.prepare('PRAGMA user_version').get().user_version;
    if (version === 0) db.exec(`
        BEGIN IMMEDIATE;
        CREATE TABLE sessions(id INTEGER PRIMARY KEY, identity TEXT NOT NULL, started TEXT NOT NULL,
            version TEXT NOT NULL, settings TEXT NOT NULL);
        CREATE INDEX session_lookup ON sessions(identity);
        CREATE TABLE captures(id INTEGER PRIMARY KEY, session INTEGER NOT NULL REFERENCES sessions,
            generated TEXT NOT NULL, fingerprint TEXT NOT NULL UNIQUE, original BLOB NOT NULL,
            snapshot BLOB NOT NULL, metrics TEXT NOT NULL, event_count INTEGER NOT NULL);
        CREATE TABLE posts(capture INTEGER REFERENCES captures, post TEXT, PRIMARY KEY(capture,post)) WITHOUT ROWID;
        CREATE INDEX post_lookup ON posts(post);
        CREATE TABLE bodies(id INTEGER PRIMARY KEY, fingerprint TEXT UNIQUE NOT NULL, source TEXT,
            name TEXT NOT NULL, post TEXT, signal TEXT, content BLOB NOT NULL);
        CREATE TABLE events(session INTEGER REFERENCES sessions, ordinal INTEGER, offset_ms INTEGER NOT NULL,
            body INTEGER NOT NULL REFERENCES bodies, PRIMARY KEY(session,ordinal)) WITHOUT ROWID;
        CREATE VIEW timeline AS SELECT session,ordinal,offset_ms,source,name,post,signal,body
            FROM events JOIN bodies ON bodies.id=events.body;
        CREATE VIEW incidents AS SELECT * FROM timeline WHERE signal IS NOT NULL;
        PRAGMA user_version=1;
        COMMIT;
    `);
    else if (version !== 1) throw Error('Unsupported history schema');
    return db;
}

function prefixLength(db, id, events) {
    const rows = db.prepare('SELECT ordinal,offset_ms,body FROM events WHERE session=? AND ordinal<=? ORDER BY ordinal');
    let index = 0;
    for (const row of rows.iterate(id, events.length)) {
        const event = events[index++];
        if (row.ordinal !== index || row.offset_ms !== event.offset || row.body !== event.body.id) return -1;
    }
    return index;
}

function insertReport(db, raw) {
    const key = digest(raw);
    const duplicate = db.prepare('SELECT id FROM captures WHERE fingerprint=?').get(key);
    if (duplicate) return { capture: duplicate.id, duplicate: true, added: 0 };
    const r = parseReport(raw);
    const lookup = db.prepare('SELECT id FROM bodies WHERE fingerprint=?');
    const save = db.prepare('INSERT INTO bodies(fingerprint,source,name,post,signal,content) VALUES (?,?,?,?,?,?)');
    for (const b of r.bodies.values()) {
        b.id = lookup.get(b.key)?.id ?? save.run(b.key, b.source, b.name, b.post, b.signal, gzipSync(b.body)).lastInsertRowid;
    }
    const matches = db.prepare('SELECT id FROM sessions WHERE identity=?').all(r.identity)
        .map(row => ({ id: row.id, prefix: prefixLength(db, row.id, r.events) }))
        .filter(row => row.prefix > 0);
    // A diverging history or a prefix shared by different branches is a separate session.
    const { id, prefix } = matches.length === 1 ? matches[0] : {
        id: db.prepare('INSERT INTO sessions(identity,started,version,settings) VALUES (?,?,?,?)')
            .run(r.identity, r.started, r.version, r.settings).lastInsertRowid,
        prefix: 0
    };
    const insert = db.prepare('INSERT INTO events VALUES (?,?,?,?)');
    for (let i = prefix; i < r.events.length; i++) {
        const e = r.events[i];
        insert.run(id, i + 1, e.offset, e.body.id);
    }
    const capture = db.prepare(`INSERT INTO captures(session,generated,fingerprint,original,snapshot,metrics,event_count)
        VALUES (?,?,?,?,?,?,?)`).run(id, r.generated, key, gzipSync(raw), gzipSync(r.json), r.metrics, r.events.length).lastInsertRowid;
    const link = db.prepare('INSERT INTO posts VALUES (?,?)');
    for (const post of r.posts) link.run(capture, post);
    return { capture, session: id, added: r.events.length - prefix, posts: r.posts.size };
}

function importReports(db, inputs) {
    db.exec('BEGIN IMMEDIATE');
    try {
        const results = [];
        for (const raw of inputs) results.push(insertReport(db, raw));
        db.exec('COMMIT');
        return results;
    } catch (error) {
        db.exec('ROLLBACK');
        throw error;
    }
}

function original(db, capture) {
    const row = db.prepare('SELECT original,fingerprint FROM captures WHERE id=?').get(capture);
    if (!row) throw Error('Unknown capture');
    const bytes = gunzipSync(row.original);
    if (digest(bytes) !== row.fingerprint) throw Error('Original capture checksum mismatch');
    return bytes;
}

function verifyHistory(db) {
    if (db.prepare('PRAGMA integrity_check').get().integrity_check !== 'ok' ||
        db.prepare('PRAGMA foreign_key_check').get()) throw Error('SQLite integrity check failed');
    const bodies = new Map();
    for (const b of db.prepare('SELECT id, fingerprint, content FROM bodies').iterate()) {
        if (digest(gunzipSync(b.content)) !== b.fingerprint) throw Error('Damaged event body');
        bodies.set(b.fingerprint, b.id);
    }
    const query = db.prepare(`SELECT c.id,session,snapshot,event_count,metrics,generated,started,
        version,identity,settings FROM captures c JOIN sessions s ON s.id=c.session`);
    const postList = db.prepare('SELECT post FROM posts WHERE capture=?');
    for (const c of query.iterate()) {
        const r = parseReport(original(db, c.id));
        for (const body of r.bodies.values()) body.id = bodies.get(body.key);
        const posts = postList.all(c.id);
        if (posts.length !== r.posts.size || posts.some(row => !r.posts.has(row.post)) ||
            r.generated !== c.generated || r.identity !== c.identity || r.started !== c.started ||
            r.version !== c.version || r.settings !== c.settings ||
            r.json !== gunzipSync(c.snapshot).toString() || r.metrics !== c.metrics ||
            c.event_count !== r.events.length || prefixLength(db, c.session, r.events) !== r.events.length)
            throw Error('Round-trip mismatch for capture ' + c.id);
    }
}

module.exports = { openHistory, importReports, original, verifyHistory };
