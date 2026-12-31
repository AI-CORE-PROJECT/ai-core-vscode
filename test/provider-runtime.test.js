const test = require('node:test');
const assert = require('node:assert/strict');
const { join } = require('node:path');
const { tmpdir } = require('node:os');
const { mkdtemp, mkdir, writeFile, rm } = require('node:fs/promises');
const { installed, prepare } = require('../src/provider-runtime');

test('private clients are isolated and only reused after a successful version check', async t => {
    const root = await mkdtemp(join(tmpdir(), 'provider-test-'));
    t.after(() => rm(root, { recursive: true, force: true }));
    await assert.rejects(prepare(root, '../unknown'), /Unsupported/);
    for (const id of ['codex', 'claude', 'copilot']) {
        let binary;
        await prepare(root, id, async (file, args, { cwd }) => {
            assert.equal(installed(root, id), undefined);
            if (args[0] === '--version') return assert.equal(file, binary);
            assert.ok(args.includes('--ignore-scripts'));
            assert.ok(!args.includes('-g'));
            const dir = join(cwd, 'node_modules', args.at(-1).split('/')[0], 'fixture', 'bin');
            await mkdir(dir, { recursive: true });
            binary = join(dir, id + (process.platform === 'win32' ? '.exe' : ''));
            await writeFile(binary, '');
        });
        assert.equal(installed(root, id), binary);
    }
});
