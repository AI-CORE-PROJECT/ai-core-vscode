const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const { randomUUID } = require('node:crypto');
const { basename, dirname, join, relative, resolve } = require('node:path');
const { realpath } = require('node:fs/promises');

const run = promisify(execFile);
async function git(cwd, ...args) {
    const { stdout } = await run('git', args, { cwd, windowsHide: true });
    return stdout.trimEnd();
}

async function createWorktree(folder, confirm) {
    const cwd = await realpath(folder);
    const root = await realpath(await git(cwd, 'rev-parse', '--show-toplevel'));
    const commit = await git(root, 'rev-parse', '--verify', 'HEAD');
    const suffix = randomUUID().slice(0, 8);
    const branch = 'ai-core/' + suffix;
    const target = join(dirname(root), basename(root) + '-ai-core-' + suffix);
    if (!await confirm(branch, target, commit)) return;
    await git(root, 'worktree', 'add', '-b', branch, target, commit);
    return join(target, relative(root, cwd));
}

async function gitTrackedFiles(cwd) {
    const { stdout } = await run('git', ['ls-files', '--cached', '-z'], {
        cwd, windowsHide: true, timeout: 5000, maxBuffer: 32 * 1024 * 1024,
    });
    return stdout.split('\0').filter(Boolean).map(path => resolve(cwd, path));
}

module.exports = { createWorktree, gitTrackedFiles };
