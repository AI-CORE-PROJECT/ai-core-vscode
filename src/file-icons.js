const { readFile, realpath, stat } = require('node:fs/promises');
const { dirname, extname, isAbsolute, relative, resolve } = require('node:path');

const types = { '.svg': 'image/svg+xml', '.png': 'image/png', '.webp': 'image/webp',
    '.woff': 'font/woff', '.woff2': 'font/woff2', '.ttf': 'font/ttf', '.otf': 'font/otf' };

// Theme paths are relative to the manifest. Never serve a workspace path from a message.
async function asset(root, base, path, kind) {
    const file = await realpath(resolve(base, path));
    const local = relative(root, file);
    const mime = types[extname(file).toLowerCase()];
    if (isAbsolute(local) || local.startsWith('..') || !mime?.startsWith(kind + '/') ||
        (await stat(file)).size > 2 ** 20) return;
    return 'data:' + mime + ';base64,' + (await readFile(file)).toString('base64');
}

function indexLanguages(extensions) {
    const languages = new Map();
    for (const extension of extensions) {
        for (const lang of extension.packageJSON.contributes?.languages ?? []) {
            for (const key of [...(lang.extensions ?? []), ...(lang.filenames ?? [])]) {
                languages.set(key.toLowerCase(), lang.id);
            }
        }
    }
    return languages;
}

function matchIcon(theme, variant, path, languages) {
    const [name, folder] = path.toLowerCase().split('/').reverse();
    const parts = name.split('.');
    const suffixes = parts.slice(1).map((_, i) => parts.slice(i + 1).join('.'));
    function find(group, keys) {
        for (const key of keys) {
            for (const map of [theme[variant]?.[group], theme[group]]) {
                if (map && Object.hasOwn(map, key)) return map[key];
            }
        }
    }
    const lang = languages.get(name) ?? suffixes.map(s => languages.get('.' + s)).find(Boolean);
    return find('fileNames', [folder + '/' + name, name]) ??
        find('fileExtensions', [...suffixes.map(s => folder + '/' + s), ...suffixes]) ??
        (lang && find('languageIds', [lang])) ?? theme[variant]?.file ?? theme.file;
}

function activeTheme(vscode) {
    const id = vscode.workspace.getConfiguration('workbench').get('iconTheme');
    if (!id) return;
    for (const ext of vscode.extensions.all) {
        const contributes = ext.packageJSON.contributes;
        const contribution = contributes?.iconThemes?.find(item => item.id === id);
        if (!contribution || ext.extensionUri.scheme !== 'file') continue;
        const settings = [contributes.configuration].flat().flatMap(section => Object.keys(section?.properties ?? {}));
        return { ext, contribution, settings };
    }
}

async function loadTheme(vscode, selected = activeTheme(vscode)) {
    if (!selected) return;
    const { ext, contribution } = selected;
    const root = await realpath(ext.extensionPath);
    const file = await realpath(resolve(root, contribution.path));
    if (relative(root, file).startsWith('..') || isAbsolute(relative(root, file))) return;
    const raw = (await readFile(file, 'utf8')).replace(/^\uFEFF/, '');
    // Accept comments and trailing commas outside strings in JSONC manifests.
    const theme = JSON.parse(raw.replace(/"(?:\\.|[^"\\])*"|\/\/[^\n]*|\/\*[\s\S]*?\*\//g,
        token => token.startsWith('"') ? token : '').replace(/"(?:\\.|[^"\\])*"|,(?=\s*[}\]])/g,
        token => token === ',' ? '' : token));
    // VS Code matches file associations without regard to case.
    for (const section of [theme, theme.light, theme.dark, theme.highContrast]) {
        for (const group of ['fileNames', 'fileExtensions']) {
            if (section?.[group]) section[group] = Object.fromEntries(
                Object.entries(section[group]).map(([key, value]) => [key.toLowerCase(), value]));
        }
    }
    const kind = vscode.window.activeColorTheme.kind;
    const variant = kind === vscode.ColorThemeKind.Light ? 'light' :
        kind === vscode.ColorThemeKind.Dark ? 'dark' : 'highContrast';
    const languages = indexLanguages(vscode.extensions.all);
    const assets = new Map();
    function resource(path, type) {
        if (!assets.has(path)) assets.set(path, asset(root, dirname(file), path, type).catch(() => undefined));
        return assets.get(path);
    }
    return async path => {
        const key = matchIcon(theme, variant, path, languages);
        const def = theme.iconDefinitions?.[key];
        if (def?.iconPath) return { image: await resource(def.iconPath, 'image') };
        const font = theme.fonts?.find(item => item.id === def?.fontId) ?? theme.fonts?.[0];
        const src = font?.src?.[0]?.path;
        if (!src || !def?.fontCharacter) return;
        const glyph = def.fontCharacter.replace(/^\\([\da-f]{1,6})$/i, (_, hex) => String.fromCodePoint(parseInt(hex, 16)));
        return { font: await resource(src, 'font'), glyph, color: def.fontColor, size: def.fontSize ?? font.size };
    };
}

function registerFileIcons(vscode, webview) {
    let selected = activeTheme(vscode);
    let current;
    let generation = 0;
    function invalidate() {
        selected = activeTheme(vscode);
        current = undefined;
        void webview.postMessage({ type: 'file-icons-reset', generation: ++generation });
    }
    return vscode.Disposable.from(
        vscode.workspace.onDidChangeConfiguration(event => {
            if (event.affectsConfiguration('workbench.iconTheme') ||
                selected?.settings.some(key => event.affectsConfiguration(key))) invalidate();
        }),
        vscode.window.onDidChangeActiveColorTheme(invalidate),
        vscode.extensions.onDidChange(invalidate),
        webview.onDidReceiveMessage(async message => {
            if (message?.type !== 'file-icons' || !Array.isArray(message.names)) return;
            const version = generation;
            const resolveIcon = await (current ??= loadTheme(vscode, selected).catch(() => undefined));
            const fonts = [];
            const entries = await Promise.all(message.names.slice(0, 64).map(async name => {
                if (typeof name !== 'string' || name.length > 512 || !resolveIcon) return [name, null];
                const value = await resolveIcon(name).catch(() => undefined);
                if (value?.font) {
                    if (!fonts.includes(value.font)) fonts.push(value.font);
                    value.font = fonts.indexOf(value.font);
                }
                return [name, value ?? null];
            }));
            if (generation === version) void webview.postMessage({ type: 'file-icons', entries, fonts });
        }),
    );
}

module.exports = { registerFileIcons, loadTheme, matchIcon };
