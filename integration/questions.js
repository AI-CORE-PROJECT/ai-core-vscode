const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { createInterface } = require('node:readline');
const { createQuestionBridge } = require('../src/question-tool');
const { createInteractions } = require('../src/interaction');

async function checkQuestions() {
    const flow = createInteractions(event => {
        if (event.type !== 'interaction') return;
        assert.equal(event.kind, 'input');
        assert.equal(event.questions[0].question, 'Format?');
        flow.answer({ id: event.id, answers: [['Markdown']] });
    });
    const bridge = createQuestionBridge((channel, input, signal) =>
        channel === 'sample' && flow.copilotQuestion(input, signal));
    let child;
    try {
        const [config] = await bridge.config('sample');
        child = spawn(config.command, config.args, { windowsHide: true,
            env: { ...process.env, ...Object.fromEntries(config.env.map(e => [e.name, e.value])) },
            stdio: ['pipe', 'pipe', 'ignore'] });
        const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
        const timer = setTimeout(() => child.kill(), 8000);
        try {
            async function request(id, method, params = {}) {
                child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
                const line = await lines.next();
                assert.ok(line.value, 'No response from the local question tool');
                const response = JSON.parse(line.value);
                assert.equal(response.id, id);
                return response.result;
            }
            await request(1, 'initialize', { protocolVersion: '2025-06-18' });
            assert.equal((await request(2, 'tools/list')).tools[0].name, 'ask_user');
            const answer = await request(3, 'tools/call', { name: 'ask_user',
                arguments: { question: 'Format?', choices: ['Markdown', 'Text'] } });
            assert.equal(answer.content[0].text, 'Markdown');
            assert.equal(answer.isError, false);
        } finally { clearTimeout(timer); }
    } finally {
        child?.kill();
        bridge.dispose();
    }
}

module.exports = { checkQuestions };
