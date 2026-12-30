const test = require('node:test');
const assert = require('node:assert/strict');
const { preferences } = require('../src/dictation');

test('local dictation starts with Spanish and the balanced multilingual model', () => {
    assert.deepEqual(preferences(), { engine: 'whisper', language: 'es', quality: 'base' });
});

test('dictation settings accept only supported models and language codes', () => {
    const settings = { engine: 'windows', language: 'auto', quality: 'small' };
    assert.deepEqual(preferences(settings), settings);
    assert.deepEqual(preferences({ engine: 'unknown', language: ['fr'], quality: '../other' }), preferences());
    assert.equal(preferences({ quality: 'tiny' }).quality, 'tiny');
});
