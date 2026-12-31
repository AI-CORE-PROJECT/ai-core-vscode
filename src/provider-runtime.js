const { execFile } = require('node:child_process');
const { existsSync, readFileSync } = require('node:fs');
const { mkdir, readdir, writeFile } = require('node:fs/promises');
const { join, relative, isAbsolute } = require('node:path');
const { promisify } = require('node:util');

const packages = new Map([
    ['codex', '@openai/codex'],
    ['claude', '@anthropic-ai/claude-code'],
    ['copilot', '@github/copilot'],
]);

function directory(root, id) {
    if (!packages.has(id)) throw new Error('Unsupported provider');
    return join(root, 'providers', process.platform + '-' + process.arch, id);
}

function installed(root, id) {
    const cwd = directory(root, id);
    try {
        const path = readFileSync(join(cwd, 'executable.txt'), 'utf8');
        if (!isAbsolute(path) && !path.split(/[\\/]/).includes('..') && existsSync(join(cwd, path))) {
            return join(cwd, path);
        }
    } catch { /* First sign-in. */ }
}

async function findBinary(folder, name) {
    for (const entry of await readdir(folder, { withFileTypes: true })) {
        const path = join(folder, entry.name);
        if (entry.isFile() && entry.name === name) return path;
        if (entry.isDirectory()) {
            const binary = await findBinary(path, name);
            if (binary) return binary;
        }
    }
}

async function prepare(root, id, run = promisify(execFile)) {
    const cwd = directory(root, id);
    await mkdir(cwd, { recursive: true });
    const windows = process.platform === 'win32';
    const pkg = packages.get(id);
    // Only fixed package names and flags reach cmd.exe. Never use the workspace as cwd.
    const args = ['install', '--prefix', '.', '--ignore-scripts', '--include=optional',
        '--no-audit', '--no-fund', '--no-save', '--registry=https://registry.npmjs.org/', pkg + '@latest'];
    await run(windows ? 'cmd.exe' : 'npm', windows ? ['/d', '/c', 'npm.cmd', ...args] : args,
        { cwd, windowsHide: true, timeout: 180000 });
    const binary = await findBinary(join(cwd, 'node_modules', pkg.split('/')[0]), id + (windows ? '.exe' : ''));
    if (!binary) throw new Error('No native executable');
    await run(binary, ['--version'], { cwd, windowsHide: true, timeout: 15000 });
    await writeFile(join(cwd, 'executable.txt'), relative(cwd, binary));
}

module.exports = { installed, prepare };
