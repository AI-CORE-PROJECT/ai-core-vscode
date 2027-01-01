const { test } = require('node:test');
const assert = require('node:assert/strict');
const { mkdtemp, mkdir, writeFile, rm } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { createExtensionUpdater } = require('../src/extension-update');

test('same-version update must match installed revision, version and ID before success', async t => {
    const root = await mkdtemp(join(tmpdir(), 'update-test-'));
    t.after(() => rm(root, { recursive: true, force: true }));
    await mkdir(join(root, 'src'));
    const stamp = join(root, 'src', 'revision.txt');
    const pkg = { publisher: 'fixture', name: 'example', version: '1.0.0' };
    const manifest = join(root, 'package.json');
    await writeFile(stamp, 'old');
    const updater = createExtensionUpdater({ extensions: { getExtension() {} } }, root,
        async () => 'new', async () => ({ id: 'fixture.example', version: pkg.version }));
    assert.equal(await updater.check(), true);
    assert.equal(await updater.update(), 'failed');
    await writeFile(stamp, 'new');
    for (const change of [{ name: 'different' }, { version: '0.1.0' }]) {
        await writeFile(manifest, JSON.stringify({ ...pkg, ...change }));
        assert.equal(await updater.update(), 'failed');
    }
    await writeFile(manifest, JSON.stringify(pkg));
    assert.equal(await updater.update(), 'updated');
    assert.equal(await updater.check(), false);
});
