// Local, offline decoder for RedditNSFW reports. The source log is never modified.
const fs = require('node:fs');

function expandLog(text) {
    const lines = text.replace(/\r\n/g, '\n').split('\n');
    const urls = new Map(), details = new Map(), events = new Map();
    const out = [];
    let timeline = false;
    let count = 0;
    for (let i = 0; i < lines.length; i++) {
        const line = lines[i];
        if (!timeline && /^(URL dictionary|Repeated event details) \(substitute tokens/.test(line)) {
            const dict = line.startsWith('URL') ? urls : details;
            while (++i < lines.length && lines[i]) {
                const boundary = lines[i].indexOf(' = ');
                if (boundary < 0) throw Error('Invalid dictionary entry');
                dict.set(lines[i].slice(0, boundary), lines[i].slice(boundary + 3));
            }
            continue;
        }
        if (!timeline && line === 'Repeated events (ordered references in Events)') {
            while (++i < lines.length && lines[i]) {
                const row = lines[i].match(/^(#\d+) = (.+)$/);
                if (!row || events.has(row[1]) || !lines[i + 1]?.startsWith('{')) throw Error('Invalid event dictionary');
                events.set(row[1], row[2] + '\n' + lines[++i]);
            }
            continue;
        }
        if (line === 'Events') timeline = true;
        const refs = timeline && line.match(/^(\[[+-]?\d+ms\]) (#\d+(?: #\d+)*)$/);
        if (refs) {
            for (const id of refs[2].split(' ')) {
                if (!events.has(id)) throw Error('Missing event ' + id);
                out.push(refs[1] + ' ' + events.get(id), '');
                count++;
            }
        } else {
            if (timeline && /^\[[+-]?\d+ms\] /.test(line)) count++;
            out.push(timeline && details.has(line) ? details.get(line) : line);
        }
    }
    const expected = text.match(/^Events retained: (\d+)/m);
    if (!timeline || !expected || count !== Number(expected[1])) throw Error('Incomplete event timeline');
    return out.join('\n').replace(/@url_*\d+/g, token => urls.get(token) ?? token);
}

module.exports = { expandLog };
if (require.main === module) {
    process.stdout.write(expandLog(fs.readFileSync(process.argv[2] || 0, 'utf8')));
}
