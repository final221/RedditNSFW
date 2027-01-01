const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync, spawnSync } = require('node:child_process');
const { checkPublication } = require('./publication');

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'reddit-publication-'));
const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();
const save = body => fs.writeFileSync(path.join(root, 'context.md'), body);
const commit = message => git('commit', '-qm', message);
const check = () => checkPublication(root);
const privateText = '<!-- CONTEXT-VAULT:BEGIN sha256=test -->\nprivate\n<!-- CONTEXT-VAULT:END -->\n';

try {
    git('init', '-q', '-b', 'main');
    git('config', 'user.name', 'Local test');
    git('config', 'user.email', 'test@example.invalid');
    git('config', 'core.autocrlf', 'false');
    git('config', 'commit.gpgsign', 'false');
    git('config', 'core.hooksPath', path.join(root, 'no-hooks'));
    save('public\n');
    git('add', 'context.md');
    commit('Public baseline');
    assert.throws(check, /origin\/main/);
    git('update-ref', 'refs/remotes/origin/main', 'HEAD');
    const base = git('rev-parse', 'HEAD');
    assert.equal(check(), base);
    save(privateText);
    assert.throws(check, /Vault/);
    git('add', 'context.md');
    save('public\n');
    assert.throws(check, /Vault/, 'index still contains private data');
    commit('Private update');
    git('add', 'context.md');
    commit('Restore public files');
    assert.throws(check, /Vault/, 'a clean tip cannot hide a private ancestor');
    git('switch', '-q', '--detach', base);
    assert.equal(check(), base);
    save('ordinary changes\n');
    git('add', 'context.md');
    commit('Ordinary change');
    assert.equal(check(), git('rev-parse', 'HEAD'));
    git('merge', '-q', '--no-ff', 'main', '-m', 'Merge old branch');
    assert.throws(check, /Vault/, 'inspect side parents of a merge');
    const build = path.join(root, 'build');
    fs.mkdirSync(build);
    for (const file of ['build.js', 'agent-commit.js', 'publication.js']) {
        fs.copyFileSync(path.join(__dirname, file), path.join(build, file));
    }
    const env = { ...process.env, BUMP: 'patch', COMMIT_MSG: 'Must not publish' };
    const run = name => spawnSync(process.execPath, [path.join(build, name)], { env, cwd: root, encoding: 'utf8' });
    const tip = git('rev-parse', 'HEAD');
    for (const file of ['build.js', 'agent-commit.js']) {
        const result = run(file);
        assert.notEqual(result.status, 0);
        assert.match(result.stderr, /Context Vault data/);
    }
    assert.equal(git('rev-parse', 'HEAD'), tip);
    assert.equal(git('diff', '--cached', '--name-only'), '');
    assert.equal(fs.existsSync(path.join(build, 'version.txt')), false, 'stop before changing release metadata');
    git('switch', '-q', '--detach', base);
    git('commit', '--allow-empty', '-qm', 'Unpublished local subject');
    assert.equal(run('build.js').status, 0);
    const notes = fs.readFileSync(path.join(root, 'docs', 'CHANGELOG.md'), 'utf8');
    assert.match(notes, /Public baseline/);
    assert.doesNotMatch(notes, /Unpublished local subject/);
    console.log('[check-publication] Passed local Git history, staging, worktree and detached publication checks.');
} finally {
    fs.rmSync(root, { recursive: true, force: true });
}
