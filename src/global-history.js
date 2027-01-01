const { createHash, randomUUID } = require('node:crypto');
const { mkdir, readFile, readdir, rename, rm, rmdir, writeFile } = require('node:fs/promises');
const { setTimeout: delay } = require('node:timers/promises');
const { join } = require('node:path');

function workspaceHistoryKey(uri) {
    return createHash('sha256').update(uri).digest('hex');
}

function searchText(value) {
    return value.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
}

function indexConversations(entries) {
    return entries.filter(([, entry]) => entry.records.length && !entry.storedThreadId)
        .map(([id, entry]) => ({
            id, title: entry.title, provider: entry.provider, updatedAt: entry.updatedAt || 0,
            archived: !!entry.archived, originProvider: entry.originProvider,
            preview: (entry.records.findLast(record => typeof record.text === 'string' && record.text &&
                (record.role === 'user' || record.role === 'assistant'))?.text ?? entry.preview)?.slice(0, 1000),
            text: searchText([entry.preview, ...entry.records.filter(record =>
                record.role === 'user' || record.role === 'assistant').map(record => record.text)].join('\n')),
        }));
}

async function writeHistoryFile(path, value) {
    const temporary = path + '.' + randomUUID() + '.tmp';
    try {
        await writeFile(temporary, JSON.stringify(value), { mode: 0o600 });
        for (let attempt = 0; ; attempt++) {
            try {
                await rename(temporary, path);
                break;
            } catch (error) {
                if (attempt >= 4 || !['EPERM', 'EACCES', 'EBUSY'].includes(error.code)) throw error;
                await delay(50 * 2 ** attempt);
            }
        }
    } finally {
        await rm(temporary, { force: true });
    }
}

async function updateWorkspaceIndex(directory, workspace, entries) {
    const conversations = indexConversations(entries);
    const path = join(directory, workspaceHistoryKey(workspace.uri) + '.json');
    if (!conversations.length) {
        await rm(path, { force: true });
        return;
    }
    await mkdir(directory, { recursive: true });
    await writeHistoryFile(path, { workspace, conversations });
}

async function readWorkspaceIndexes(directory) {
    const names = await readdir(directory).catch(error => {
        if (error.code === 'ENOENT') return [];
        throw error;
    });
    const indexes = await Promise.all(names.filter(name => /^[a-f0-9]{64}\.json$/.test(name))
        .map(async name => {
            try {
                const index = JSON.parse(await readFile(join(directory, name), 'utf8'));
                if (typeof index.workspace?.uri === 'string' && Array.isArray(index.conversations) &&
                    name === workspaceHistoryKey(index.workspace.uri) + '.json') return index;
            } catch (error) {
                if (error.code !== 'ENOENT') throw error;
            }
        }));
    return indexes.filter(Boolean);
}

function searchWorkspaceIndexes(indexes, query, limit = 100) {
    const terms = searchText(query).trim().split(/\s+/).filter(Boolean);
    return indexes.flatMap(({ workspace, conversations }) => conversations.filter(entry => {
        const label = searchText([entry.title, entry.provider, workspace.name].join(' '));
        return terms.every(term => label.includes(term) || entry.text.includes(term));
    }).map(entry => ({
        id: entry.id, title: entry.title, provider: entry.provider, updatedAt: entry.updatedAt,
        archived: entry.archived, originProvider: entry.originProvider, preview: entry.preview, workspace,
    }))).sort((a, b) => b.updatedAt - a.updatedAt).slice(0, limit);
}

async function consumeHistoryRequest(path) {
    const lock = path + '.lock';
    try {
        await mkdir(lock);
    } catch (error) {
        if (error.code === 'ENOENT' || error.code === 'EEXIST') return;
        throw error;
    }
    const claimed = path + '.' + randomUUID() + '.tmp';
    try {
        try {
            await rename(path, claimed);
        } catch (error) {
            if (error.code === 'ENOENT') return;
            throw error;
        }
        const request = JSON.parse(await readFile(claimed, 'utf8'));
        if (typeof request.id === 'string' && typeof request.provider === 'string' &&
            request.expires > Date.now()) return request;
    } finally {
        try {
            await rm(claimed, { force: true });
        } finally {
            await rmdir(lock);
        }
    }
}

module.exports = {
    workspaceHistoryKey, updateWorkspaceIndex, readWorkspaceIndexes, searchWorkspaceIndexes,
    writeHistoryFile, consumeHistoryRequest,
};
