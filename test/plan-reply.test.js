const test = require('node:test');
const assert = require('node:assert/strict');
const { withoutPlanChecklist } = require('../media/work-plan');

const steps = ['Uno', 'Dos', 'Tres'].map((text, i) => ({ text, status: i ? 'pending' : 'completed' }));
const list = '- [x] Uno\n- [ ] Dos\n- [ ] Tres';

test('omit the matching plan but keep surrounding results', () => {
    assert.equal(withoutPlanChecklist(list, steps), '');
    assert.equal(withoutPlanChecklist('Resumen\n' + list + '\nNotas', steps), 'Resumen\nNotas');
});

test('preserve code, changed results and incomplete checklists', () => {
    for (const text of ['~~~md\n' + list + '\n~~~', list.replace('x', ' '),
        list.replace('Dos', 'Otro'), list.split('\n')[0]]) {
        assert.equal(withoutPlanChecklist(text, steps), text);
    }
});
