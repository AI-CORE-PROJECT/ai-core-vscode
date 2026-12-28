const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const { randomUUID } = require('node:crypto');
const { basename, dirname, join, relative } = require('node:path');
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

module.exports = { createWorktree };
