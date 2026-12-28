const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const { randomUUID } = require('node:crypto');
const { basename, dirname, isAbsolute, join, relative, resolve, sep } = require('node:path');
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
    const files = stdout.split('\0').filter(Boolean).map(path => resolve(cwd, path));
    const ignored = new Set(await gitIgnoredFiles(cwd, files));
    return files.filter(path => !ignored.has(path));
}

async function gitIgnoredFiles(cwd, files) {
    const paths = [...new Set(files.map(path => relative(cwd, path)))].filter(path =>
        path && path !== '..' && !path.startsWith('..' + sep) && !isAbsolute(path));
    if (!paths.length) return [];
    const result = run('git', ['check-ignore', '--no-index', '-z', '--stdin'], {
        cwd, windowsHide: true, timeout: 5000, maxBuffer: 32 * 1024 * 1024,
    });
    result.child.stdin.on('error', () => {});
    result.child.stdin.end(paths.map(path => path.split(sep).join('/')).join('\0') + '\0');
    const { stdout } = await result.catch(error => {
        if (error.code === 1) return { stdout: '' };
        throw error;
    });
    return stdout.split('\0').filter(Boolean).map(path => resolve(cwd, path));
}

module.exports = { createWorktree, gitIgnoredFiles, gitTrackedFiles };
