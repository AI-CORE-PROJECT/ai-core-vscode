const { randomUUID } = require('node:crypto');
const { realpath, readFile, lstat } = require('node:fs/promises');
const { resolve, relative, isAbsolute, sep } = require('node:path');
const limit = 512 * 1024;
const budget = 24 * 1024 * 1024;
const lifetime = 7 * 24 * 60 * 60 * 1000;
const identity = path => process.platform === 'win32' ? path.toLowerCase() : path;

async function readText(path, root) {
    const info = await lstat(path);
    if (!info.isFile() || info.size > limit || info.nlink !== 1) return;
    const rel = relative(root, await realpath(path));
    if (isAbsolute(rel) || rel === '..' || rel.startsWith('..' + sep)) return;
    const bytes = await readFile(path);
    if (bytes.length > limit || bytes.includes(0)) return;
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
}

// Keep only changed pairs, never send workspace contents to the webview.
class Checkpoints {
    constructor(saved = []) {
        this.pairs = new Map();
        this.bytes = 0;
        if (!Array.isArray(saved)) return;
        for (const row of saved.slice(-200)) {
            if (!Array.isArray(row)) continue;
            const [id, pair] = row;
            if (typeof id !== 'string' || typeof pair?.path !== 'string' ||
                typeof pair.oldText !== 'string' || typeof pair.newText !== 'string' ||
                !(pair.expires > Date.now()) || this.pairs.has(id)) continue;
            this.remember(id, pair);
        }
    }
    remember(id, pair) {
        const size = 2 * (pair.oldText.length + pair.newText.length);
        this.bytes += size;
        this.pairs.set(id, { ...pair, size });
        while (this.bytes > budget || this.pairs.size > 200) {
            const first = this.pairs.keys().next().value;
            this.bytes -= this.pairs.get(first).size;
            this.pairs.delete(first);
        }
    }
    snapshot(entries) {
        const ids = new Set();
        for (const [, entry] of entries) {
            for (const record of entry.records) {
                for (const change of record.changes ?? []) {
                    if (change.checkpoint) ids.add(change.checkpoint.id);
                }
            }
        }
        return [...this.pairs].filter(([id, pair]) => ids.has(id) && pair.expires > Date.now());
    }
    async restoredFiles(vscode) {
        const restored = new Set();
        for (const [id, pair] of this.pairs) {
            if (!pair.reversible || !pair.reverted) continue;
            const folder = vscode.workspace.getWorkspaceFolder(vscode.Uri.file(pair.path));
            if (folder?.uri.scheme !== 'file') continue;
            const text = await readText(pair.path, folder.uri.fsPath).catch(() => undefined);
            if (text === pair.oldText) restored.add(id);
        }
        return restored;
    }
    async begin(vscode, cwd) {
        const before = new Map();
        const folder = vscode.workspace.getWorkspaceFolder(vscode.Uri.file(cwd));
        if (folder?.uri.scheme !== 'file') return;
        const [root, files] = await Promise.all([
            realpath(folder.uri.fsPath),
            vscode.workspace.findFiles(new vscode.RelativePattern(folder, '**/*'),
                '**/{.git,node_modules,.venv,dist,build,out,coverage}/**', 1500),
        ]);
        const dirty = new Set(vscode.workspace.textDocuments.filter(doc => doc.isDirty).map(doc => identity(doc.uri.fsPath)));
        let size = 0;
        // Keep reads bounded without waiting for the slowest file in each batch.
        let next = 0;
        async function worker() {
            while (next < files.length && size < budget) {
                const path = files[next++].fsPath;
                if (dirty.has(identity(path)) || /(?:^|[\\/])(?:\.env[^\\/]*|[^\\/]+\.(?:pem|key|vsix))$/i.test(path)) continue;
                const text = await readText(path, root).catch(() => undefined);
                if (text === undefined || size + text.length * 2 > budget) continue;
                size += text.length * 2;
                before.set(identity(path), text);
            }
        }
        await Promise.all(Array.from({ length: Math.min(16, files.length) }, worker));
        return { before, root, cwd, touched: new Set() };
    }
    async capture(state, file) {
        if (!state || file.binary || ![undefined, 'update', 'add', 'delete'].includes(file.operation)) return;
        const path = resolve(state.cwd, file.path);
        const key = identity(path);
        if (state.touched.has(key) || /(?:^|[\\/])(?:\.env[^\\/]*|[^\\/]+\.(?:pem|key|vsix))$/i.test(path)) return;
        const oldText = state.before.get(key) ?? (file.operation === 'add' ? '' : undefined);
        if (oldText === undefined) return;
        const newText = await readText(path, state.root).catch(error =>
            file.operation === 'delete' && error.code === 'ENOENT' ? '' : undefined);
        if (newText === undefined || oldText === newText || state.touched.has(key)) return;
        return { path, oldText, newText, reversible: !file.observed && (!file.operation || file.operation === 'update') };
    }
    async finish(state, changes) {
        const ids = {};
        if (!state) return ids;
        for (const [key, file] of changes) {
            const pair = await this.capture(state, file);
            if (!pair) continue;
            const id = randomUUID();
            const expires = Date.now() + lifetime;
            this.remember(id, { ...pair, expires });
            ids[key] = { id, reversible: pair.reversible, expires };
        }
        return ids;
    }
    resolve(file, editing) {
        if (!file.checkpoint) return file;
        const pair = this.pairs.get(file.checkpoint.id);
        if (!pair || pair.expires <= Date.now() || identity(pair.path) !== identity(file.resolvedPath || file.path) || (editing && !pair.reversible)) {
            if (!editing) return file;
            throw new Error('Checkpoint unavailable');
        }
        return { ...file, ...pair, originalPath: file.path, truncated: false };
    }
}
module.exports = { Checkpoints, limit, identity };
