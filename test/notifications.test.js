const test = require('node:test');
const assert = require('node:assert/strict');
const { turnNotification, showWindowsToast } = require('../src/notifications');
const { setLanguage } = require('../media/language');

test('only final results notify, including short background tasks', () => {
    const result = { type: 'turn.completed', status: 'ok', duration_ms: 500 };
    assert.ok(turnNotification('background', result, false));
    assert.ok(turnNotification('always', result, true));
    assert.equal(turnNotification('background', result, true), undefined);
    assert.equal(turnNotification('important', result, false), undefined);
    assert.equal(turnNotification('off', result, false), undefined);
    assert.ok(turnNotification('important', { ...result, status: 'warn', outcome: 'Error' }, false).warning);
    for (const change of [{ type: 'turn.progress' }, { type: 'turn.waiting' }, { status: 'needs_input' },
        { status: 'needs_approval' }, { status: 'warn', unfinished: true }, { outcome: 'Cancelado' }]) {
        assert.equal(turnNotification('always', { ...result, ...change }, false), undefined);
    }
});

test('native toast keeps text separate from the command and reports delivery failures', { skip: process.platform !== 'win32' }, async () => {
    const text = 'Synthetic <example> & $value';
    const uri = 'vscode://example.test/result/1234';
    const ok = await showWindowsToast('project-test', text, uri, (exe, args, options, done) => {
        assert.equal(options.env.AI_CORE_TOAST_URI, uri);
        assert.ok(args.at(-1).includes("SetAttribute('activationType', 'protocol')"));
        assert.ok(options.windowsHide);
        assert.equal(options.env.AI_CORE_TOAST_BODY, text);
        assert.ok(!args.join(' ').includes(text));
        done(null);
    });
    assert.ok(ok);
    assert.ok(await showWindowsToast('project-test', text, undefined, (exe, args, options, done) => {
        assert.equal(options.env.AI_CORE_TOAST_URI, '');
        assert.equal(options.env.AI_CORE_TOAST_TITLE, 'project-test');
        done(null);
    }));
    assert.equal(await showWindowsToast('project-test', text, uri, (exe, args, options, done) => done(new Error())), false);
    assert.equal(await showWindowsToast('project-test', text, uri, (exe, args, options, done) => done({ killed: true })), false);
});

test('completion shows localized metrics without including conversation contents', () => {
    setLanguage('es');
    const event = { type: 'turn.completed', status: 'ok', duration_ms: 65000, files_changed: 1, tests_summary: { passed: 3, failed: 0 }, outcome: 'synthetic' };
    const notice = turnNotification('always', event, false);
    assert.equal(notice.text, 'Turno completado · 1 min 5 s · 1 archivo modificado · 3 pruebas superadas');
    setLanguage('en');
    assert.match(turnNotification('always', event, false).text, /^Turn completed /);
    setLanguage('zh-CN');
    assert.match(turnNotification('always', event, false).text, /^回合已完成 /);
});
