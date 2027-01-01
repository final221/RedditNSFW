const { execFileSync } = require('node:child_process');
const path = require('node:path');
const fs = require('node:fs');
const { checkPublication, git } = require('./publication');
const cwd = path.resolve(__dirname, '..');
const run = (...args) => execFileSync('git', args, { cwd, stdio: 'inherit' });

function publish() {
    const message = process.env.COMMIT_MSG || process.env.COMMIT_MESSAGE;
    if (!message?.trim()) throw new Error('Missing COMMIT_MSG or COMMIT_MESSAGE.');
    checkPublication();
    require('./bundle').bundle(true);
    const branch = git(['rev-parse', '--abbrev-ref', 'HEAD']);
    if (!['main', 'HEAD'].includes(branch)) throw new Error('Use main or a detached release checkout.');
    const urls = git(['remote', 'get-url', '--push', '--all', 'origin']);
    if (urls !== 'git@github.com:final221/RedditNSFW.git') throw new Error('Check the SSH publication destination.');

    run('add', '-u');
    const paths = ['AGENTS.md', 'context.md', 'README.md', 'package.json', 'package-lock.json',
        '.gitignore', '.gitattributes', '.editorconfig', 'src', 'tests', 'docs', 'build', 'scripts', 'data'];
    run('add', '--', ...paths.filter(file => fs.existsSync(path.join(cwd, file))));
    checkPublication();
    run('commit', '-m', message);
    const commit = checkPublication();
    run('push', '--no-follow-tags', 'origin', commit + ':refs/heads/main');
    if (git(['rev-parse', 'refs/remotes/origin/main']) !== commit) {
        throw new Error('Check the published commit against origin/main.');
    }
}

try {
    publish();
} catch (error) {
    console.error('[agent:commit]', error.message);
    process.exitCode = 1;
}
