const assert = require('node:assert/strict');
const { mkdtemp, rm } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { test } = require('node:test');
const { updateWorkspaceIndex, readWorkspaceIndexes, searchWorkspaceIndexes,
    writeHistoryFile, consumeHistoryRequest } = require('../src/global-history');

async function fixture(t) {
    const directory = await mkdtemp(join(tmpdir(), 'ai-core-history-test-'));
    t.after(() => rm(directory, { recursive: true, force: true }));
    return directory;
}

test('global history searches saved chats across workspaces and removes disabled workspaces', async t => {
    const directory = await fixture(t);
    const alpha = { uri: 'file:///fixture/alpha', name: 'Alpha' };
    const beta = { uri: 'file:///fixture/beta', name: 'Beta' };
    const records = [
        { role: 'user', text: 'Configuración de prueba', images: ['image fixture'] },
        { role: 'tool', text: 'output fixture' },
    ];
    await Promise.all([
        updateWorkspaceIndex(directory, alpha, [
            ['local', { provider: 'claude', title: 'Consulta', archived: true, updatedAt: 20, records }],
            ['native', { provider: 'codex', title: 'Consulta', storedThreadId: 'native', records }],
        ]),
        updateWorkspaceIndex(directory, beta, [
            ['other', { provider: 'codex', title: 'Configuración inicial', updatedAt: 10, records }],
        ]),
    ]);
    let indexes = await readWorkspaceIndexes(directory);
    assert.deepEqual(searchWorkspaceIndexes(indexes, 'configuracion').map(result => result.id), ['local', 'other']);
    assert.equal(searchWorkspaceIndexes(indexes, 'alpha CLAUDE prueba')[0].archived, true);
    assert.deepEqual(searchWorkspaceIndexes(indexes, 'output fixture'), []);
    assert.deepEqual(searchWorkspaceIndexes(indexes, 'image fixture'), []);
    await updateWorkspaceIndex(directory, alpha, []);
    indexes = await readWorkspaceIndexes(directory);
    assert.deepEqual(searchWorkspaceIndexes(indexes, '').map(result => result.id), ['other']);
});

test('a pending open request is consumed once and expires', async t => {
    const path = join(await fixture(t), 'request.json');
    const request = { id: 'conversation', provider: 'codex', expires: Date.now() + 60_000 };
    await writeHistoryFile(path, { ...request, id: 'older' });
    await writeHistoryFile(path, request);
    const consumed = await Promise.all([consumeHistoryRequest(path), consumeHistoryRequest(path)]);
    assert.deepEqual(consumed.filter(Boolean), [request]);
    await writeHistoryFile(path, { ...request, expires: 0 });
    assert.equal(await consumeHistoryRequest(path), undefined);
});
