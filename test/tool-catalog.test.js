const { test } = require('node:test');
const assert = require('node:assert/strict');
const { mkdir, mkdtemp, writeFile, rm } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { join, dirname } = require('node:path');
const { loadToolCatalog } = require('../src/tool-catalog');

test('slash catalog reads all layers, skips invalid definitions and keeps overlapping names', async t => {
    const root = await mkdtemp(join(tmpdir(), 'tool-catalog-'));
    t.after(() => rm(root, { recursive: true, force: true }));
    async function fixture(file, text) {
        const path = join(root, file);
        await mkdir(dirname(path), { recursive: true });
        await writeFile(path, text);
    }
    assert.deepEqual(await loadToolCatalog(root), []);
    await fixture('engine/core/agents/sample.md',
        '---\nname: sample\ndescription: Example\ntriggers: [/demo, /demo run, /other]\n---\nBody');
    await fixture('engine/library/agents/check.md', '# Check\n\n## Objective\n\nReview a sample.');
    await fixture('skills/local/check/SKILL.md', '---\nname: check\ndescription: Verify a sample.\n---');
    await fixture('agents/local/sample.toml', 'name = "custom"\ndescription = "Personal agent"');
    await fixture('agents/README.md', '# Index');
    await fixture('agents/broken.json', '{');
    const tools = await loadToolCatalog(root);
    assert.deepEqual(tools.map(tool => tool.command), ['/check', '/check', '/custom', '/demo', '/other']);
    assert.equal(tools[0].description, 'Review a sample.');
    assert.equal(tools[1].personal, true);
    assert.equal(tools[1].kind, 'skill');
    assert.equal(tools[2].description, 'Personal agent');
    assert.equal(tools[3].name, 'sample');
});
