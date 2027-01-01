const { readdir, open, lstat } = require('node:fs/promises');
const { join, basename, dirname, extname } = require('node:path');

const slug = /^[\p{L}\p{N}][\p{L}\p{N}_.-]*$/u;

function readToolHeader(text, file, kind) {
    const extension = extname(file).toLowerCase();
    const fallback = kind === 'skill' ? basename(dirname(file)) : basename(file, extension);
    const header = text.match(/^---\r?\n([\s\S]*?)\r?\n---/);
    const metadata = header?.[1] ?? (extension === '.toml' ? text.split(/^\[/m)[0] : '');
    const fields = {};
    for (const line of metadata.split(/\r?\n/)) {
        const match = line.match(/^(name|description|triggers|command|commands)\s*[:=]\s*(.+)$/);
        if (match) fields[match[1]] = match[2].trim().replace(/^["']|["']$/g, '');
    }
    if (extension === '.json') {
        const data = JSON.parse(text);
        for (const key of ['name', 'description', 'command', 'commands', 'triggers']) {
            if (typeof data?.[key] === 'string' || Array.isArray(data?.[key])) fields[key] = String(data[key]);
        }
    }
    const name = slug.test(fields.name || '') ? fields.name : fallback;
    if (!slug.test(name)) return [];
    const summary = extension === '.md' && !header
        ? text.split(/\r?\n/).find(line => /^[\p{L}\p{N}]/u.test(line.trim())) : '';
    const description = (fields.description || summary || '').trim().slice(0, 320);
    const commands = new Set();
    for (const item of [fields.command, fields.commands, fields.triggers]) {
        for (const part of item?.split(',') ?? []) {
            const token = part.replace(/[\[\]"']/g, '').trim().split(/\s/)[0];
            if (token.startsWith('/') && slug.test(token.slice(1))) commands.add(token);
        }
    }
    if (!commands.size) commands.add('/' + name);
    return [...commands].map(command => ({ command, name, description, kind }));
}

async function scan(directory, kind, personal, results) {
    const files = await readdir(directory, { withFileTypes: true }).catch(() => []);
    for (const entry of files) {
        if (entry.name.startsWith('.') || entry.name === 'node_modules') continue;
        const file = join(directory, entry.name);
        if (entry.isDirectory()) {
            await scan(file, kind, personal, results);
            continue;
        }
        if (!entry.isFile() || /^(README|INDEX|AGENTS)\.md$/i.test(entry.name)) continue;
        if (kind === 'skill' ? !/^SKILL\.md$/i.test(entry.name) : !/\.(md|toml|json)$/i.test(entry.name)) continue;
        let handle;
        try {
            handle = await open(file, 'r');
            const buffer = Buffer.alloc(16384);
            const { bytesRead } = await handle.read(buffer);
            const text = buffer.toString('utf8', 0, bytesRead).replace(/^\uFEFF/, '');
            for (const tool of readToolHeader(text, file, kind)) results.push({ ...tool, personal });
        } catch {
            // A malformed or unavailable personal tool should not hide the rest.
        } finally {
            await handle?.close().catch(() => {});
        }
    }
}

async function loadToolCatalog(root) {
    // Six independent scans. Merge in layer order for equal commands.
    const scans = ['engine/core', 'engine/library', ''].flatMap(layer =>
        ['agent', 'skill'].map(async kind => {
            const directory = join(root, layer, kind + 's');
            const info = await lstat(directory).catch(() => undefined);
            const tools = [];
            if (info?.isDirectory()) await scan(directory, kind, !layer, tools);
            return tools;
        }));
    return (await Promise.all(scans)).flat().sort((a, b) => a.command.localeCompare(b.command));
}

module.exports = { loadToolCatalog };
