const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const vm = require('node:vm');

test('queue resolves each automatic choice again after edits and preserves explicit models', () => {
    const models = [
        { model: 'fixture-pro', displayName: 'Pro', isDefault: true },
        { model: 'fixture-mini', displayName: 'Mini', inputModalities: ['text'] },
    ];
    const view = vm.createContext({
        models, automaticModelValue: '@auto', activeProvider: 'fixture',
        defaultApprovals: {}, providerPermissions: () => ({}), uiText: text => text,
    });
    for (const script of ['automatic-model', 'queue']) {
        vm.runInContext(readFileSync(require.resolve('../media/' + script), 'utf8'), view);
    }
    const item = { model: '@auto', text: 'Explica el ejemplo', attachments: [] };
    assert.equal(view.queueProfile(item).name, 'Mini');
    item.text = 'Revisa el ejemplo';
    assert.equal(view.queueProfile(item).name, 'Pro');
    item.text = 'Explica la imagen';
    item.attachments.push({});
    assert.equal(view.queueProfile(item).name, 'Pro');
    models.push({ model: 'auto' });
    assert.equal(view.queueProfile(item).name, 'Automático');
    assert.equal(view.queueProfile({ ...item, model: 'fixture-pro', effort: 'high' }).name, 'Pro · high');
    assert.equal(item.model, '@auto');
});
