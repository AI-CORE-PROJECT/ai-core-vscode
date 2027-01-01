const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { mkdtemp, rm, writeFile } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { test } = require('node:test');
const { createCoreUpdater } = require('../src/core-update');

function git(cwd, ...args) {
    return execFileSync('git', args, { cwd, encoding: 'utf8', windowsHide: true, stdio: 'pipe' }).trim();
}

test('AI-CORE checks its configured branch and only updates a clean fast-forward checkout', async t => {
    const root = await mkdtemp(join(tmpdir(), 'ai-core-updater-test-'));
    t.after(() => rm(root, { recursive: true, force: true }));
    git(root, 'init', '--initial-branch=main', 'remote');
    const remote = join(root, 'remote');
    git(remote, 'config', 'user.name', 'Test User');
    git(remote, 'config', 'user.email', 'test@example.test');
    await writeFile(join(remote, '.gitignore'), 'config.toml\n');
    git(remote, 'add', '.gitignore');
    git(remote, 'commit', '-m', 'Initial fixture');
    git(root, 'clone', '--origin', 'upstream', remote, 'local');
    const local = join(root, 'local');
    git(local, 'config', 'user.name', 'Test User');
    git(local, 'config', 'user.email', 'test@example.test');
    const config = join(local, 'config.toml');
    const updater = createCoreUpdater(local);
    await writeFile(config, 'git_fetch = true\n');
    assert.equal(await updater.check(), false);
    await writeFile(join(remote, 'version.txt'), 'fixture update');
    git(remote, 'add', 'version.txt');
    git(remote, 'commit', '-m', 'Update fixture');

    await writeFile(config, 'git_fetch = false\n[projects.fixture]\ngit_fetch = true\n');
    assert.equal(await updater.check(), true);
    assert.equal(git(local, 'rev-parse', '@{upstream}'), git(local, 'rev-parse', 'HEAD'));

    await writeFile(config, 'git_fetch = true # allow remote checks\n');
    assert.equal(await updater.check(), true);
    await writeFile(config, 'git_fetch = false\n');
    assert.equal(await updater.update(), 'unavailable');
    await writeFile(config, 'git_fetch = true\n');
    assert.equal(await updater.check(), true);
    await writeFile(join(local, 'draft.txt'), 'local fixture');
    assert.equal(await updater.update(), 'dirty');
    git(local, 'add', 'draft.txt');
    git(local, 'commit', '-m', 'Local fixture');
    assert.equal(await updater.update(), 'diverged');
    git(local, 'switch', '--detach', '@{upstream}');
    assert.equal(await updater.check(), false);

    git(root, 'clone', remote, 'clean');
    const clean = join(root, 'clean');
    await writeFile(join(clean, 'config.toml'), 'git_fetch = false\n');
    git(remote, 'commit', '--allow-empty', '-m', 'Second update');
    const cleanUpdater = createCoreUpdater(clean);
    assert.equal(await cleanUpdater.check(), true);
    assert.equal(git(clean, 'rev-parse', '@{upstream}'), git(clean, 'rev-parse', 'HEAD'));
    assert.equal(await cleanUpdater.update({ fromButton: true }), 'updated');
    assert.equal(git(clean, 'rev-parse', 'HEAD'), git(remote, 'rev-parse', 'HEAD'));
    assert.equal(await cleanUpdater.check(), false);
});
