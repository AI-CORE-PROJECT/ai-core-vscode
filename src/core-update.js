const { execFile } = require('node:child_process');
const { realpath, readFile } = require('node:fs/promises');
const { join, relative } = require('node:path');
const { promisify } = require('node:util');

const run = promisify(execFile);

async function fetchAllowed(root) {
    const config = await readFile(join(root, 'config.toml'), 'utf8');
    // Accept the installed config's bare, top-level permission only.
    // Reject multiline strings, which could contain a misleading assignment or table header.
    if (config.includes('"""') || config.includes("'''")) return false;
    const top = config.split(/^\s*\[/m, 1)[0].split(/\r?\n/);
    const entries = top.filter(line => /^\s*(?:git_fetch|"git_fetch"|'git_fetch')\s*=/.test(line));
    return entries.length === 1 && /^\s*git_fetch\s*=\s*true\s*(?:#.*)?$/.test(entries[0]);
}

async function git(root, ...args) {
    const env = { ...process.env, GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'Never' };
    // The extension host can inherit Git variables from the shell that launched VS Code.
    for (const key of Object.keys(env)) {
        if (key.startsWith('GIT_') && key !== 'GIT_TERMINAL_PROMPT') delete env[key];
    }
    const { stdout } = await run('git', args, { cwd: root, env, windowsHide: true, timeout: 60000 });
    return stdout.trimEnd();
}

async function trackingBranch(directory) {
    const root = await realpath(directory);
    const top = await realpath(await git(root, 'rev-parse', '--show-toplevel'));
    if (relative(root, top) || !await fetchAllowed(root)) return;
    const branch = await git(root, 'symbolic-ref', '--short', 'HEAD');
    const remote = await git(root, 'config', '--get', 'branch.' + branch + '.remote');
    const merge = await git(root, 'config', '--get', 'branch.' + branch + '.merge');
    if (!merge.startsWith('refs/heads/') || !(await git(root, 'remote')).split(/\r?\n/).includes(remote)) return;
    return { root, branch, remote, merge };
}

async function comparison(root) {
    const counts = await git(root, 'rev-list', '--left-right', '--count', 'HEAD...@{upstream}');
    const [ahead, behind] = counts.split(/\s+/).map(Number);
    return { ahead, behind };
}

function createCoreUpdater(directory) {
    let active = false;
    let candidate;
    return {
        async check() {
            if (active) return;
            active = true;
            try {
                candidate = undefined;
                const target = await trackingBranch(directory);
                if (!target) return false;
                await git(target.root, 'fetch', '--no-tags', '--no-prune', '--no-prune-tags',
                    '--no-recurse-submodules', '--', target.remote);
                if ((await comparison(target.root)).behind > 0) candidate = target;
                return Boolean(candidate);
            } catch {
                return false;
            } finally {
                active = false;
            }
        },
        async update() {
            if (active || !candidate) return;
            active = true;
            try {
                const target = await trackingBranch(directory);
                if (!target || Object.keys(candidate).some(key => target[key] !== candidate[key])) {
                    candidate = undefined;
                    return 'unavailable';
                }
                const { root, remote, merge } = target;
                const { ahead, behind } = await comparison(root);
                if (!behind) {
                    candidate = undefined;
                    return 'current';
                }
                if (ahead) return 'diverged';
                if (await git(root, 'status', '--porcelain', '--untracked-files=normal')) return 'dirty';
                await git(root, 'pull', '--ff-only', '--no-rebase', '--no-autostash',
                    '--no-recurse-submodules', '--', remote, merge);
                candidate = undefined;
                return 'updated';
            } catch {
                return 'failed';
            } finally {
                active = false;
            }
        },
    };
}

module.exports = { createCoreUpdater };
