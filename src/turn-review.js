const { uiText } = require('../media/language');
const { randomUUID } = require('node:crypto');
const { basename, isAbsolute, relative, resolve, sep } = require('node:path');
const { realpath, readFile, stat } = require('node:fs/promises');

function canRevert(file) {
    return isAbsolute(file.path) && !file.truncated && !file.binary && (!file.operation || file.operation === 'update') &&
        typeof file.oldText === 'string' && typeof file.newText === 'string' && file.oldText !== file.newText &&
        !file.oldText.includes('\0') && !file.newText.includes('\0');
}

async function revertChanges(vscode, files, canEdit, notifyProject, redo = false) {
    const action = redo ? uiText('Rehacer') : uiText('Revertir');
    if (redo) files = files.map(file => ({ ...file, oldText: file.newText, newText: file.oldText }));
    if (!files.every(canRevert)) throw new Error('Missing verified snapshots');
    async function checkedDocument(file) {
        const path = await realpath(file.path);
        const uri = vscode.Uri.file(path);
        const folder = vscode.workspace.getWorkspaceFolder(uri);
        if (folder?.uri.scheme !== 'file') throw new Error('Outside the workspace');
        const rel = relative(await realpath(folder.uri.fsPath), path);
        if (!rel || isAbsolute(rel) || rel === '..' || rel.startsWith('..' + sep)) throw new Error('Outside the workspace');
        const metadata = await stat(path);
        if (!metadata.isFile() || metadata.size > require('./checkpoints').limit) throw new Error('Not a small text file');
        const disk = await readFile(path, 'utf8');
        const document = await vscode.workspace.openTextDocument(uri);
        const unsavedTransition = document.isDirty && disk === file.oldText;
        if ((!unsavedTransition && (disk !== file.newText || document.isDirty)) || document.getText() !== file.newText) {
            throw new Error('File changed after the turn');
        }
        return document;
    }

    const answer = await vscode.window.showWarningMessage(action + uiText(' los cambios del turno'), {
        modal: true, detail: files.map(file => file.path).join('\n') +
            uiText('\n\nSe aplicará la versión seleccionada en el editor para que puedas revisarlo antes de guardar.'),
    }, action);
    if (answer !== action) return;
    if (!canEdit()) throw new Error('Editing unavailable');
    const documents = await Promise.all(files.map(checkedDocument));
    if (new Set(documents.map(document => document.uri.toString())).size !== files.length ||
        documents.some((document, index) => document.getText() !== files[index].newText)) {
        throw new Error('File changed after the turn');
    }
    const edits = new vscode.WorkspaceEdit();
    for (const [index, document] of documents.entries()) {
        edits.replace(document.uri, new vscode.Range(document.positionAt(0), document.positionAt(document.getText().length)),
            files[index].oldText);
    }
    if (!canEdit() || !await vscode.workspace.applyEdit(edits)) throw new Error('Could not apply undo');
    await vscode.window.showTextDocument(documents[0], { preview: false }).catch(() => undefined);
    void notifyProject(uiText('Cambios aplicados en el editor. Revisa y guarda los ficheros.'));
    return files.map(file => file.originalPath ?? file.path);
}


const scheme = 'ai-core-turn-diff';

function reviewDocument(files, turn, time) {
    const title = uiText('Cambios del turno') + (Number.isSafeInteger(turn) && turn >= 0 ? uiText(' (registro ') + (turn + 1) + ')' : '');
    const lines = [title, uiText('Ficheros: ') + files.length];
    if (files.every(file => Number.isFinite(file.added) && Number.isFinite(file.removed))) {
        lines.push('+' + files.reduce((total, file) => total + file.added, 0) +
            ' / -' + files.reduce((total, file) => total + file.removed, 0));
    }
    if (Number.isFinite(time) && Math.abs(time) <= 8640000000000000) lines.push(new Date(time).toISOString());
    lines.push(uiText('Captura del turno. Las ediciones posteriores del disco pueden diferir.'), '', uiText('Ficheros del turno:'));
    for (const file of files) lines.push('  ' + file.path);
    for (const file of files) {
        lines.push('', '=== ' + file.path + ' ===');
        if (file.truncated) lines.push(uiText('Captura truncada por el proveedor o por AI-CORE.'));
        if (file.binary) lines.push(uiText('Archivo binario: no hay un diff de texto.'));
        else if (file.patches?.length) lines.push(...file.patches);
        else if (typeof file.oldText === 'string' && typeof file.newText === 'string') {
            lines.push(uiText('--- Antes'), file.oldText, uiText('+++ Despu\u00e9s'), file.newText);
        } else {
            lines.push(uiText('El proveedor no entreg\u00f3 un diff de texto para este fichero.'));
        }
    }
    return lines.join('\n');
}

function registerTurnReview(vscode, context, openFileLink, notifyProject) {
    const documents = new Map();
    context.subscriptions.push(
        vscode.workspace.registerTextDocumentContentProvider(scheme, {
            provideTextDocumentContent: uri => documents.get(uri.toString()),
        }),
        vscode.workspace.onDidCloseTextDocument(document => {
            if (document.uri.scheme === scheme) documents.delete(document.uri.toString());
        }),
    );

    function store(name, text) {
        const uri = vscode.Uri.from({ scheme, path: '/' + randomUUID() + '/' + name });
        documents.set(uri.toString(), text);
        return uri;
    }

    // Status values from the built-in Git extension's version 1 API.
    const emptyBefore = new Set([1, 7, 9]); // Added, untracked, intent to add.
    const emptyAfter = new Set([2, 6]); // Deleted in the index or working tree.

    async function gitChanges(refreshFile) {
        const extension = vscode.extensions?.getExtension('vscode.git');
        if (!extension) return [];
        try {
            const git = (await extension.activate()).getAPI(1);
            if (refreshFile) {
                const uri = await workspaceFile(refreshFile).catch(() => undefined);
                const repository = uri && git.getRepository?.(uri);
                if (repository?.status) await repository.status();
            }
            return git.repositories.flatMap(repository => {
                const state = repository.state;
                return [state.mergeChanges, state.workingTreeChanges, state.untrackedChanges, state.indexChanges]
                    .flat().filter(change => change?.uri).map(change => ({ git, change }));
            });
        } catch {
            return [];
        }
    }

    function gitPair(file, changes) {
        const path = typeof file.resolvedPath === 'string' && isAbsolute(file.resolvedPath) ? file.resolvedPath : file.path;
        const paths = isAbsolute(path) ? [resolve(path)] : (vscode.workspace.workspaceFolders ?? [])
            .filter(folder => folder.uri.scheme === 'file').map(folder => resolve(folder.uri.fsPath, path));
        const matches = changes.filter(({ change }) => [change.uri, change.renameUri, change.originalUri].some(uri => uri &&
            paths.some(path => samePath(path, uri.fsPath)) && vscode.workspace.getWorkspaceFolder(uri)));
        if (!matches.length) return;
        const { git, change } = matches[0];
        const working = change.renameUri ?? change.uri;
        if (matches.some(match => !samePath((match.change.renameUri ?? match.change.uri).fsPath, working.fsPath))) return;
        const staged = matches.find(match => emptyBefore.has(match.change.status));
        if (file.binary) {
            const notice = store(basename(file.path) + '.txt', file.path + uiText('\nArchivo binario: no mostrable en texto.'));
            return [working, notice, notice];
        }
        const rename = matches.find(({ change }) => change.renameUri && change.originalUri);
        const original = rename?.change.originalUri ?? working;
        const before = staged ? store(basename(file.path), '') : git.toGitUri(original, 'HEAD');
        const after = emptyAfter.has(change.status) ? store(basename(file.path), '') : working;
        return [working, before, after];
    }

    function samePath(left, right) {
        return process.platform === 'win32' ? left.toLowerCase() === right.toLowerCase() : left === right;
    }

    function snapshotPair(file) {
        const name = basename(file.path);
        if (!file.truncated && typeof file.oldText === 'string' && typeof file.newText === 'string') {
            const before = store(name, file.oldText);
            const after = store(name, file.newText);
            return [after, before, after];
        }
        const notice = store(name + '.diff', reviewDocument([file]));
        return [notice, notice, notice];
    }

    async function currentPair(file) {
        if (file.binary || file.operation === 'delete') return;
        const captured = !file.truncated && typeof file.oldText === 'string' && typeof file.newText === 'string';
        if (!captured && file.operation !== 'add') return;
        const working = await workspaceFile(file).catch(() => undefined);
        if (!working) return;
        // Only use the editable side if it still represents this turn.
        if (captured) {
            const editor = vscode.workspace.textDocuments?.find(doc => samePath(doc.uri.fsPath, working.fsPath));
            const actual = editor ? editor.getText() : await readFile(working.fsPath, 'utf8').catch(() => undefined);
            if (actual !== file.newText) return;
        }
        return [working, store(basename(file.path), captured ? file.oldText : ''), working];
    }

    async function openReview(files, turn, time, useGit, individual = false) {
        const changes = useGit ? await gitChanges() : [];
        const gitPairs = files.map(file => !individual && !file.truncated && typeof file.oldText === 'string' &&
            typeof file.newText === 'string' ? undefined : gitPair(file, changes));
        if (individual && useGit && !gitPairs[0] && !files[0].binary &&
            files[0].operation !== 'add' && typeof files[0].oldText !== 'string') {
            gitPairs[0] = gitPair(files[0], await gitChanges(files[0]));
        }
        const workingPairs = [];
        if (useGit) {
            for (const [index, file] of files.entries()) {
                if (!gitPairs[index] && (individual || file.operation === 'add')) workingPairs[index] = await currentPair(file);
            }
        }
        const title = individual ? basename(files[0].path) : uiText('Cambios del turno') +
            (Number.isSafeInteger(turn) && turn >= 0 ? uiText(' (registro ') + (turn + 1) + ')' : '') +
            ' · ' + files.length + (files.length === 1 ? uiText(' fichero') : uiText(' ficheros'));
        const hasSnapshot = files.some(file => !file.truncated && typeof file.oldText === 'string' &&
            typeof file.newText === 'string');
        if (gitPairs.some(Boolean) || workingPairs.some(Boolean) || hasSnapshot) {
            const pairs = files.map((file, index) => gitPairs[index] ?? workingPairs[index] ?? snapshotPair(file));
            const label = title + (gitPairs.some(Boolean) ? uiText(' · Incluye Git (HEAD)') : uiText(' · Captura'));
            try {
                if (pairs.length === 1) {
                    const [, before, after] = pairs[0];
                    await vscode.commands.executeCommand('vscode.diff', before, after, label, { preview: false });
                } else {
                    await vscode.commands.executeCommand('vscode.changes', label, pairs);
                }
                return;
            } catch {
                for (const pair of pairs) {
                    for (const uri of pair) if (uri.scheme === scheme) documents.delete(uri.toString());
                }
                if (individual && useGit && hasSnapshot && (gitPairs[0] || workingPairs[0])) {
                    return openReview(files, turn, time, false, true);
                }
            }
        }
        if (individual && useGit && !hasSnapshot && !files[0].patches?.length && !files[0].binary) {
            const working = await workspaceFile(files[0]).catch(() => undefined);
            if (working) {
                await vscode.window.showTextDocument(working, { preview: false });
                void notifyProject(uiText('Archivo abierto. No hay una versión anterior disponible para comparar.'));
                return;
            }
        }
        const uri = store(individual ? basename(files[0].path) + '.diff' : uiText('Cambios del turno.diff'), reviewDocument(files, turn, time));
        try {
            await vscode.window.showTextDocument(uri, { preview: false });
        } catch (error) {
            documents.delete(uri.toString());
            throw error;
        }
    }

    async function workspaceFile(file) {
        const folders = (vscode.workspace.workspaceFolders ?? []).filter(folder => folder.uri.scheme === 'file');
        const requested = typeof file.resolvedPath === 'string' && isAbsolute(file.resolvedPath) ?
            file.resolvedPath : file.path;
        const candidates = isAbsolute(requested) ? [requested] : folders.map(folder => resolve(folder.uri.fsPath, requested));
        const matches = [];
        for (const candidate of new Set(candidates)) {
            const uri = vscode.Uri.file(candidate);
            if (!vscode.workspace.getWorkspaceFolder(uri)) continue;
            const info = await stat(candidate).catch(() => undefined);
            if (info?.isFile()) matches.push(uri);
        }
        if (matches.length !== 1) throw new Error('Workspace file unavailable');
        return matches[0];
    }

    return async function reviewTurnFiles(message, canEdit) {
        if (!vscode.workspace.isTrusted || !Array.isArray(message.files) || !message.files.length ||
            message.files.length > 2000 || JSON.stringify(message.files).length > 8000000) throw new Error('Invalid review request');
        const files = message.files.filter(file => typeof file?.path === 'string' && file.path.length <= 4096 &&
            !/[\x00-\x1f]/.test(file.path) && (!file.patches ||
            (Array.isArray(file.patches) && file.patches.every(patch => typeof patch === 'string'))));
        if (!files.length) throw new Error('No files to review');
        const { action, path, turn, time } = message;
        if (action === 'revert' || action === 'redo') {
            if (files.length !== message.files.length) throw new Error('Incomplete file selection');
            return revertChanges(vscode, files, canEdit, notifyProject, action === 'redo');
        }
        if (action === 'diff') {
            await openReview(files, turn, time, !message.historical);
            return;
        }
        const file = files.find(item => (item.originalPath ?? item.path) === path);
        if (!file) throw new Error('Selected file unavailable');
        if (action === 'file') await openReview([file], turn, time, !message.historical, true);
        if (action === 'file-copy-path') await vscode.env.clipboard.writeText(file.path);
        if (action === 'file-copy-patch') {
            if (file.truncated || file.patches?.length !== 1 || !file.patches[0].startsWith('diff --git ')) {
                throw new Error('Patch unavailable');
            }
            await vscode.env.clipboard.writeText(file.patches[0]);
        }
        if (action === 'file-open') {
            if (file.operation === 'delete') throw new Error('Deleted file');
            await openFileLink((await workspaceFile(file)).toString());
        }
        if (['file-revert', 'file-redo'].includes(action) && canEdit()) return revertChanges(vscode, [file], canEdit, notifyProject, action === 'file-redo');
    };
}

module.exports = { registerTurnReview, reviewDocument };
