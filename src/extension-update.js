const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const { mkdtemp, readFile, rm } = require('node:fs/promises');
const { join } = require('node:path');
const { tmpdir } = require('node:os');

const run = promisify(execFile);
const repository = 'https://github.com/AI-CORE-PROJECT/ai-core-vscode.git';
const options = { windowsHide: true, timeout: 30000,
    env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'Never' } };

async function revision(root) {
    return (await readFile(join(root, 'src', 'revision.txt'), 'utf8')).trim();
}

async function latest() {
    const { stdout } = await run('git', ['ls-remote', '--exit-code', repository, 'refs/heads/main'], options);
    return /^([a-f0-9]{40})\s+refs\/heads\/main\s*$/.exec(stdout)?.[1];
}

async function buildAndInstall(vscode, expected) {
    const cwd = await mkdtemp(join(tmpdir(), 'extension-update-'));
    try {
        const build = { ...options, cwd, timeout: 180000 };
        await run('git', ['clone', '--depth=1', '--branch', 'main', repository, '.'], build);
        const { stdout } = await run('git', ['rev-parse', 'HEAD'], build);
        if (stdout.trim() !== expected) throw new Error('Revision changed');
        const manifest = JSON.parse(await readFile(join(cwd, 'package.json'), 'utf8'));
        const id = manifest.publisher + '.' + manifest.name;
        if (id !== 'ai-core.ai-core-vscode') throw new Error('Unexpected extension');
        // Only fixed arguments are passed through cmd.exe for npm.cmd on Windows.
        const npm = args => process.platform === 'win32'
            ? run('cmd.exe', ['/d', '/c', 'npm', ...args], build)
            : run('npm', args, build);
        await npm(['ci', '--ignore-scripts', '--no-audit', '--no-fund']);
        await npm(['exec', '--yes', '--package=@vscode/vsce@4.1.1', '--', 'vsce', 'package', '--out', 'update.vsix']);
        if (await revision(cwd) !== expected) throw new Error('Missing build revision');
        await vscode.commands.executeCommand('workbench.extensions.installExtension',
            vscode.Uri.file(join(cwd, 'update.vsix')), { installGivenVersion: true });
        return { id, version: manifest.version };
    } finally {
        await rm(cwd, { recursive: true, force: true, maxRetries: 3 }).catch(() => {});
    }
}

function createExtensionUpdater(vscode, root, lookup = latest, install = buildAndInstall) {
    let candidate;
    let installed;
    return {
        async check() {
            try {
                installed ??= await revision(root).catch(() => '');
                const head = await lookup();
                candidate = head && head !== installed ? head : undefined;
            } catch {
                // Keep a known candidate through a temporary network outage.
            }
            return Boolean(candidate);
        },
        async update() {
            if (!candidate) return;
            try {
                const { id, version } = await install(vscode, candidate);
                const paths = new Set([root, join(root, '..', id + '-' + version),
                    vscode.extensions.getExtension(id)?.extensionPath].filter(Boolean));
                for (const path of paths) {
                    if (await revision(path).catch(() => '') !== candidate) continue;
                    const pkg = JSON.parse(await readFile(join(path, 'package.json'), 'utf8'));
                    if (pkg.publisher + '.' + pkg.name !== id || pkg.version !== version) continue;
                    installed = candidate;
                    candidate = undefined;
                    return 'updated';
                }
            } catch {
                return 'failed';
            }
            return 'failed';
        },
    };
}

module.exports = { createExtensionUpdater };
