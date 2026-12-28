const { test } = require('node:test');
const assert = require('node:assert/strict');
const { reviewDocument } = require('../src/turn-review');

test('consolidated review identifies available, truncated and missing change content', () => {
    const text = reviewDocument([
        { path: 'example.js', added: 1, removed: 1, patches: ['@@ -1 +1 @@\n-old\n+new'] },
        { path: 'second.js', truncated: true, oldText: 'old', newText: 'new' },
        { path: 'unknown.bin' },
    ], 4, undefined);
    assert.match(text, /registro 5/);
    assert.match(text, /Ficheros: 3/);
    assert.match(text, /@@ -1 \+1 @@\n-old\n\+new/);
    assert.match(text, /Captura truncada/);
    assert.match(text, /unknown\.bin ===\nEl proveedor no entreg/);
    assert.doesNotMatch(text, /\+1 \/ -1\n/);
});

test('file review merges filesystem observations with confirmed provider edits', () => {
    const fs = require('node:fs');
    const vm = require('node:vm');
    const source = fs.readFileSync(require('node:path').join(__dirname, '../media/review.js'), 'utf8');
    const collect = vm.runInNewContext(source.slice(source.indexOf('function collectChangedFiles('),
        source.indexOf('function currentFileReview(')) + '\ncollectChangedFiles');
    const changes = [
        { path: '/project/example.js', key: '/project/example.js', observed: true, operation: 'add' },
        { path: 'example.js', key: '/project/example.js', added: 5, removed: 2, diff: 'example patch' },
        { path: '/project/example.js', key: '/project/example.js', observed: true, operation: 'update' },
        { path: '/project/other.md', key: '/project/other.md', observed: true, operation: 'update' },
    ];
    const files = collect(changes.map(change => ({ status: 'completed', changes: [change] })));
    assert.equal(files.length, 2);
    assert.equal(files[0].path, 'example.js');
    assert.equal(files[0].added, 5);
    assert.equal(files[0].removed, 2);
    assert.equal(files[0].observed, false);
    assert.equal(files[1].observed, true);
    assert.equal(files[1].added, undefined);
});

test('turn review opens a native multi-file diff against Git HEAD', async () => {
    const { registerTurnReview } = require('../src/turn-review');
    const { resolve } = require('node:path');
    const paths = ['first.js', 'second.js'].map(name => resolve('fixture', name));
    const changes = paths.map(fsPath => ({ uri: { fsPath, scheme: 'file' }, status: 5 }));
    const repo = { state: { mergeChanges: [], workingTreeChanges: changes, indexChanges: [], untrackedChanges: [] } };
    const calls = [];
    const vscode = {
        workspace: {
            isTrusted: true,
            getWorkspaceFolder: () => ({}),
            registerTextDocumentContentProvider() {},
            onDidCloseTextDocument() {},
        },
        extensions: {
            getExtension: () => ({
                activate: async () => ({
                    getAPI: () => ({
                        repositories: [repo],
                        toGitUri: (uri, ref) => ({ fsPath: uri.fsPath, scheme: 'git', ref }),
                    }),
                }),
            }),
        },
        commands: { executeCommand: async (...args) => { calls.push(args); } },
    };
    const review = registerTurnReview(vscode, { subscriptions: [] });
    await review({ action: 'diff', files: paths.map(path => ({ path })) });
    assert.equal(calls[0][0], 'vscode.changes');
    assert.deepEqual(calls[0][2], changes.map(({ uri }) => [uri, { ...uri, scheme: 'git', ref: 'HEAD' }, uri]));
    await review({ action: 'file', path: 'second.js', files: [{ path: 'second.js', resolvedPath: paths[1] }] });
    assert.equal(calls[1][0], 'vscode.diff');
    assert.deepEqual(calls[1][1], { ...changes[1].uri, scheme: 'git', ref: 'HEAD' });
    assert.deepEqual(calls[1][2], changes[1].uri);
});

test('file review omits totals for binary files or incomplete line counts', () => {
    const { readFileSync } = require('node:fs');
    const { join } = require('node:path');
    const vm = require('node:vm');
    const source = readFileSync(join(__dirname, '../media/review.js'), 'utf8');
    const counts = vm.runInNewContext(source.slice(source.indexOf('function reviewLineCounts('),
        source.indexOf('function setReviewLineCounts(')) + '\nreviewLineCounts');
    assert.equal(counts([{ added: 12, removed: 3 }, { added: 8, removed: 5 }]).added, 20);
    assert.equal(counts([{ added: 12, removed: 3 }, { added: 8, removed: 5 }]).removed, 8);
    assert.equal(counts([{ added: 12, removed: 3 }, { binary: true, added: 0, removed: 0 }]), null);
    assert.equal(counts([{ added: 12, removed: 3, incompleteCounts: true }]), null);
});

test('file menu opens the recorded workspace file and copies the selected path', async t => {
    const { registerTurnReview } = require('../src/turn-review');
    const { mkdtemp, writeFile, unlink, rmdir } = require('node:fs/promises');
    const { tmpdir } = require('node:os');
    const { join } = require('node:path');
    const { pathToFileURL } = require('node:url');
    const folder = await mkdtemp(join(tmpdir(), 'ai-core-file-review-'));
    const resolvedPath = join(folder, 'example 100%.txt');
    t.after(async () => { await unlink(resolvedPath); await rmdir(folder); });
    await writeFile(resolvedPath, 'Example workspace file');
    const opened = [];
    const copied = [];
    const review = registerTurnReview({
        Uri: { file: fsPath => ({ fsPath, toString: () => pathToFileURL(fsPath).href }) },
        workspace: {
            isTrusted: true,
            getWorkspaceFolder: uri => uri.fsPath === resolvedPath ? { uri: { scheme: 'file', fsPath: folder } } : undefined,
            registerTextDocumentContentProvider() {},
            onDidCloseTextDocument() {},
        },
        env: { clipboard: { writeText: async value => copied.push(value) } },
    }, { subscriptions: [] }, async target => opened.push(target));
    const file = { path: 'example 100%.txt', resolvedPath };
    await review({ action: 'file-open', path: file.path, files: [file] });
    await review({ action: 'file-copy-path', path: file.path, files: [{ path: file.path }] });
    assert.deepEqual(opened, [pathToFileURL(resolvedPath).href]);
    assert.deepEqual(copied, [file.path]);
    await assert.rejects(review({ action: 'file-open', path: 'missing.txt', files: [{ path: 'missing.txt' }] }),
        /Workspace file unavailable/);
});
