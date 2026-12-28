const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { mkdtemp, writeFile, rm } = require('node:fs/promises');
const { join } = require('node:path');
const { tmpdir } = require('node:os');
const vm = require('node:vm');
const { Checkpoints } = require('../src/checkpoints');
const { uiText } = require('../media/language');

function session(persistent = true) {
    const messages = [];
    const scope = { uiText, input: { value: 'draft' }, attachments: [], fileContext: [], historyPersistent: persistent,
        historyLoading: false, historyError: false, document: { getElementById: () => null },
        vscode: { postMessage: msg => messages.push(structuredClone(msg)) }, conversation: 'one',
        activeProvider: 'codex', drafts: new Map(), followUps: new Map(), conversations: new Map(),
        turnConversation: undefined, turnResults: new Map(), messages, clearTimeout, crypto: require('node:crypto'),
        saveHistory() {} };
    vm.runInNewContext(readFileSync(join(__dirname, '../media/session.js'), 'utf8'), scope);
    return scope;
}
test('restoring a draft and queued attachments preserves order without replaying them', () => {
    const a = session();
    a.restoreSession();
    a.followUps.set('one', { items: [{ text: 'a', files: [{ name: 'sample.txt', text: 'sample' }] }, { text: 'b' }] });
    a.flushRecovery();
    const b = session();
    b.restoreSession(a.messages[0].state);
    assert.equal(b.drafts.get('one').text, 'draft');
    assert.ok(b.followUps.get('one').paused);
    assert.deepEqual(b.followUps.get('one').items, a.followUps.get('one').items);
    assert.equal(b.messages.length, 0);
});
test('disabled local history ignores saved state and clears recovery', () => {
    const a = session(false);
    a.restoreSession({ drafts: [['one', { text: 'ignored' }]] });
    a.flushRecovery();
    assert.equal(a.messages[0].state, null);
    assert.equal(a.drafts.size, 0);
});
test('a crashed stream is marked incomplete exactly once', () => {
    const a = session();
    const records = [{ id: 'm', role: 'user' }];
    a.conversations.set('one', { records });
    const running = { id: 'one', submission: {}, messageId: 'm', partial: 'hello' };
    a.restoreSession({ running });
    a.restoreSession({ running });
    assert.equal(records.length, 3);
    assert.equal(records[1].text, 'hello');
    assert.equal(records[1].interrupted, true);
});
test('context percentages require measured capacity and the digest excludes tool payloads', () => {
    const api = { uiText };
    vm.runInNewContext(readFileSync(join(__dirname, '../media/context.js'), 'utf8'), api);
    assert.equal(api.contextReading({ used: 0, size: 0 }), undefined);
    assert.equal(api.contextReading({ input: 100, output: 40 }), undefined);
    assert.equal(api.contextReading({ used: 19, size: 50 }).percent, 38);
    assert.equal(api.contextDigest({ records: [{ role: 'tool', text: 'tool' }, { role: 'user', text: 'hello' }] }), 'Usuario: hello');
});
test('checkpoints exclude simultaneous editor changes and reject unconfirmed writes', async t => {
    const root = await mkdtemp(join(tmpdir(), 'ai-core-test-'));
    t.after(() => rm(root, { recursive: true, force: true }));
    const paths = ['confirmed', 'manual', 'observed', 'binary'].map(name => join(root, name));
    for (const path of paths) await writeFile(path, path.endsWith('binary') ? '\0' : 'previous');
    const api = { Uri: { file: fsPath => ({ fsPath }) }, RelativePattern: class {}, workspace: {
        textDocuments: [], getWorkspaceFolder: () => ({ uri: { scheme: 'file', fsPath: root } }),
        findFiles: async () => paths.map(fsPath => ({ fsPath })),
    } };
    const pool = new Checkpoints();
    const state = await pool.begin(api, root);
    for (const path of paths) await writeFile(path, 'new');
    state.touched.add(require('../src/checkpoints').identity(paths[1]));
    const pairs = await pool.finish(state, new Map(paths.map((path, i) => [i, { path, observed: i === 2 }])));
    assert.deepEqual(Object.keys(pairs), ['0', '2']);
    assert.equal(pool.resolve({ path: paths[0], checkpoint: pairs[0] }, true).oldText, 'previous');
    assert.throws(() => pool.resolve({ path: paths[2], checkpoint: pairs[2] }, true));
    assert.throws(() => pool.resolve({ path: paths[2], checkpoint: pairs[0] }, true));
    const file = { path: paths[0], checkpoint: pairs[0] };
    const saved = pool.snapshot([['chat', { records: [{ changes: [file] }] }]]);
    assert.equal(saved.length, 1);
    const restarted = new Checkpoints(JSON.parse(JSON.stringify(saved)));
    assert.equal(restarted.resolve(file, true).oldText, 'previous');
    restarted.pairs.get(file.checkpoint.id).reverted = true;
    await writeFile(file.path, 'previous');
    const afterUndo = new Checkpoints(structuredClone(restarted.snapshot([['chat', { records: [{ changes: [file] }] }]])));
    assert.ok((await afterUndo.restoredFiles(api)).has(file.checkpoint.id));
    await writeFile(file.path, 'later edit');
    assert.equal((await afterUndo.restoredFiles(api)).size, 0);
    assert.deepEqual(restarted.snapshot([]), []);
    saved[0][1].expires = Date.now() - 1;
    assert.throws(() => new Checkpoints(saved).resolve(file, true));
});

test('handoff drafts use the destination provider in either startup order', () => {
    for (const provider of ['codex', 'claude', 'copilot']) {
        const api = { uiText, activeProvider: undefined, historyLoading: false, submitting: false, readingImages: false,
            drafts: new Map(), crypto: require('node:crypto'), Event, input: { dispatchEvent() {}, focus() {} },
            openConversation(id) { api.opened = id; } };
        vm.createContext(api);
        vm.runInContext(readFileSync(join(__dirname, '../media/context.js'), 'utf8'), api);
        api.draft = { provider, text: api.handoffSummary({ records: [
            { role: 'user', text: 'Objetivo de prueba' },
            { role: 'tool', changes: [{ path: 'example.js' }], heading: 'npm test', exitCode: 0 },
            { role: 'assistant', text: 'Pendiente revisar' },
        ] }) };
        vm.runInContext('pendingDraft = draft; openPendingDraft()', api);
        assert.equal(api.opened, undefined);
        api.activeProvider = provider;
        api.openPendingDraft();
        const saved = api.drafts.get(api.opened);
        assert.equal(saved.provider, provider);
        assert.match(saved.text, /example.js.*npm test · salida 0.*Pendiente revisar/s);
        api.openPendingDraft();
        assert.equal(api.drafts.size, 1);
    }
});

test('a worktree starts at HEAD on its own branch and leaves local edits in place', async t => {
    const root = await mkdtemp(join(tmpdir(), 'ai-core-git-'));
    t.after(() => rm(root, { recursive: true, force: true }));
    const git = (cwd, ...args) => require('node:child_process').execFileSync('git', args,
        { cwd, encoding: 'utf8', windowsHide: true }).trim();
    const repo = join(root, 'sample');
    git(root, 'init', '-q', repo);
    await writeFile(join(repo, 'example.txt'), 'original');
    git(repo, 'add', 'example.txt');
    git(repo, '-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '-qm', 'sample');
    await writeFile(join(repo, 'example.txt'), 'pending');
    const { createWorktree } = require('../src/worktree');
    assert.equal(await createWorktree(repo, () => false), undefined);
    const target = await createWorktree(repo, () => true);
    assert.match(git(target, 'branch', '--show-current'), /^ai-core\//);
    assert.equal(readFileSync(join(target, 'example.txt'), 'utf8'), 'original');
    assert.equal(readFileSync(join(repo, 'example.txt'), 'utf8'), 'pending');
});
