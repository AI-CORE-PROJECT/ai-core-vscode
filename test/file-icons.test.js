const { test } = require('node:test');
const assert = require('node:assert/strict');
const { matchIcon } = require('../src/file-icons');

test('file themes prefer exact names, compound extensions, then language icons', () => {
    const theme = {
        file: 'generic',
        fileNames: { 'package.json': 'package', license: 'license' },
        fileExtensions: { 'test.js': 'test', json: 'json' },
        light: { fileExtensions: { json: 'light-json' } },
        languageIds: { javascript: 'js' },
    };
    const languages = new Map([['.js', 'javascript']]);
    const match = name => matchIcon(theme, 'light', name, languages);
    assert.equal(match('project/package.json'), 'package');
    assert.equal(match('LICENSE'), 'license');
    assert.equal(match('demo.test.js'), 'test');
    assert.equal(match('src/app.js'), 'js');
    assert.equal(match('config.json'), 'light-json');
    assert.equal(match('sample.unknown'), 'generic');
    assert.equal(match('constructor'), 'generic');
});

test('file icons follow the current profile, active extension settings and removal', async t => {
    const { registerFileIcons } = require('../src/file-icons');
    const fs = require('node:fs/promises');
    const { join } = require('node:path');
    const root = await fs.mkdtemp(join(require('node:os').tmpdir(), 'icon-fixture-'));
    t.after(() => fs.rm(root, { recursive: true, force: true }));
    let selected = 'sample-b';
    const handlers = {};
    const on = key => callback => { handlers[key] = callback; };
    const all = [];
    for (const id of ['sample-a', 'sample-b']) {
        await fs.writeFile(join(root, id + '.svg'), '<svg><title>' + id + '</title></svg>');
        await fs.writeFile(join(root, id + '.json'), JSON.stringify({
            fileNames: { 'README.md': 'sample' }, iconDefinitions: { sample: { iconPath: id + '.svg' } },
        }));
        all.push({ extensionPath: root, extensionUri: { scheme: 'file' }, packageJSON: { contributes: {
            iconThemes: [{ id, path: id + '.json' }],
            configuration: [{ properties: { [id + '.style']: {} } }],
        } } });
    }
    const replies = [];
    registerFileIcons({
        extensions: { all, onDidChange: on('extensions') },
        Disposable: { from() {} }, ColorThemeKind: { Light: 1, Dark: 2 },
        window: { activeColorTheme: { kind: 2 }, onDidChangeActiveColorTheme: on('color') },
        workspace: { getConfiguration: () => ({ get: () => selected }), onDidChangeConfiguration: on('config') },
    }, { postMessage: value => replies.push(value), onDidReceiveMessage: on('request') });
    async function read() {
        await handlers.request({ type: 'file-icons', names: ['readme.md'] });
        const value = replies.pop().entries[0][1];
        return value && Buffer.from(value.image.split(',')[1], 'base64').toString();
    }
    const change = key => handlers.config({ affectsConfiguration: name => name === key });
    assert.match(await read(), /sample-b/);
    change('sample-a.style');
    assert.equal(replies.length, 0);
    change('sample-b.style');
    assert.equal(replies.pop().type, 'file-icons-reset');
    selected = 'sample-a';
    change('workbench.iconTheme');
    assert.match(await read(), /sample-a/);
    all.shift();
    handlers.extensions();
    assert.equal(await read(), null);
    selected = null;
    change('workbench.iconTheme');
    assert.equal(await read(), null);
});
