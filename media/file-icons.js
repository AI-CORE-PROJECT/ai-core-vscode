// Keep icon dimensions stable while the active VS Code theme is resolved.
const fileIconCache = new Map();
const fileIconBatch = new Set();
const iconFonts = new Map();
let iconRevision = 0;

function requestFileIcon(name) {
    if (fileIconCache.has(name)) return;
    fileIconCache.set(name, null);
    if (!fileIconBatch.size) queueMicrotask(() => {
        const names = [...fileIconBatch];
        fileIconBatch.clear();
        for (let i = 0; i < names.length; i += 64) {
            vscode.postMessage({ type: 'file-icons', names: names.slice(i, i + 64) });
        }
    });
    fileIconBatch.add(name);
}

function paintFileIcon(node, value) {
    if (value?.image) {
        const image = document.createElement('img');
        image.alt = '';
        image.onerror = () => node.replaceChildren(icon('file-link'));
        image.src = value.image;
        node.replaceChildren(image);
    } else if (value?.family) {
        const glyph = document.createElement('span');
        glyph.style.fontFamily = value.family;
        glyph.style.fontSize = value.size || '100%';
        glyph.style.color = value.color || 'currentColor';
        glyph.dataset.glyph = value.glyph;
        node.replaceChildren(glyph);
    } else node.replaceChildren(icon('file-link'));
}

function fileIcon(path) {
    const node = document.createElement('span');
    node.className = 'ui-icon themed-file';
    node.setAttribute('aria-hidden', 'true');
    const name = path.replace(/(?::L?\d+(?::\d+)?|#L\d+)$/i, '').replace(/\\/g, '/')
        .split('/').slice(-2).join('/').toLowerCase();
    node.dataset.fileIcon = name;
    paintFileIcon(node, fileIconCache.get(name));
    requestFileIcon(name);
    return node;
}

async function loadIconFont(data) {
    if (!iconFonts.has(data)) {
        const font = new FontFace('ai-file-' + iconRevision + '-' + iconFonts.size,
            Uint8Array.from(atob(data.split(',')[1]), c => c.charCodeAt(0)));
        iconFonts.set(data, font);
        document.fonts.add(font);
    }
    return (await iconFonts.get(data).load()).family;
}

window.addEventListener('message', async ({ data }) => {
    if (data?.type === 'file-icons-reset') {
        iconRevision++;
        fileIconCache.clear();
        for (const font of iconFonts.values()) document.fonts.delete(font);
        iconFonts.clear();
        for (const node of document.querySelectorAll('[data-file-icon]')) {
            paintFileIcon(node, null);
            requestFileIcon(node.dataset.fileIcon);
        }
    } else if (data?.type === 'file-icons') {
        const revision = iconRevision;
        const results = new Map(data.entries);
        await Promise.all([...results.values()].map(async value => {
            if (Number.isInteger(value?.font)) {
                try { value.family = await loadIconFont(data.fonts[value.font]); } catch {}
            }
        }));
        if (revision !== iconRevision) return;
        for (const [name, value] of results) fileIconCache.set(name, value);
        for (const node of document.querySelectorAll('[data-file-icon]')) {
            const name = node.dataset.fileIcon;
            if (results.has(name)) paintFileIcon(node, results.get(name));
        }
    }
});
