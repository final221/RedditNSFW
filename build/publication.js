const { spawnSync } = require('node:child_process');
const path = require('node:path');
const root = path.resolve(__dirname, '..');

function git(args, cwd = root) {
    const run = spawnSync('git', args, { cwd, encoding: 'utf8' });
    if (run.error) throw run.error;
    if (run.status !== 0) throw new Error(run.stderr.trim() || 'Git check failed.');
    return run.stdout.trim();
}

function checkPublication(cwd = root) {
    const head = git(['rev-parse', '--verify', 'HEAD'], cwd);
    let base;
    try { base = git(['rev-parse', '--verify', 'refs/remotes/origin/main'], cwd); }
    catch { throw new Error('Fetch origin/main before preparing a release.'); }
    if (git(['merge-base', base, head], cwd) !== base) {
        throw new Error('Review origin/main changes before publishing.');
    }

    // A later revert or a clean merge tip still publishes the earlier snapshots.
    const commits = git(['rev-list', base + '..' + head], cwd).split('\n').filter(Boolean);
    const marker = '^[[:space:]]*<!-- CONTEXT-VAULT:(BEGIN|END)';
    for (const tree of [...commits, '--cached', 'worktree']) {
        const flags = tree === 'worktree' ? ['--untracked'] : tree === '--cached' ? [tree] : [];
        const refs = flags.length ? [] : [tree.trim()];
        const result = spawnSync('git', ['grep', '-q', '-E', ...flags, '-e', marker, ...refs, '--'], { cwd });
        if (result.status === 0) {
            throw new Error('Context Vault data in ' + tree + '. Use a clean checkout of origin/main for release.');
        }
        if (result.status !== 1) throw result.error || new Error('Cannot check Git tree ' + tree);
    }
    return head;
}

module.exports = { checkPublication, git };
