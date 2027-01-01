const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { SCRIPT_CATALOG } = require('../src/script-catalog');

const scripts = Object.values(SCRIPT_CATALOG.scripts);
assert.equal(scripts.length, 1, 'Expected one maintained userscript');
for (const script of scripts) {
    const source = fs.readFileSync(path.join(__dirname, '..', script.file), 'utf8');
    const header = source.match(/^\/\/ ==UserScript==\r?\n([\s\S]*?)^\/\/ ==\/UserScript==\r?$/m);
    assert.equal(header?.index, 0, 'Missing userscript header at the start of ' + script.file);
    const values = key => Array.from(header[1].matchAll(/^\/\/\s+@(\S+)\s+(.+)$/gm))
        .filter(match => match[1] === key).map(match => match[2].trim());
    assert.deepEqual(values('name'), [script.name]);
    assert.deepEqual(values('match').sort(), [...script.hosts].sort());
    assert.deepEqual(values('run-at'), ['document-idle']);
    assert.deepEqual(values('grant'), ['none']);
    const runtime = source.match(/^\s*const SCRIPT_VERSION = ['"]([^'"]+)['"];/m)?.[1];
    assert.match(runtime, /^\d+(?:\.\d+)+$/);
    assert.deepEqual(values('version'), [runtime], 'Installed and diagnostic versions must agree');
    new vm.Script(source, { filename: script.file });
}
console.log('[check-userscripts] Verified syntax, identity, hosts, permissions and diagnostic version.');
