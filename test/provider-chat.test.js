const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { PassThrough, Writable } = require('node:stream');
const { test } = require('node:test');
const vm = require('node:vm');

function mockProvider(handle) {
    const source = readFileSync(join(__dirname, '../src/provider-chat.js'), 'utf8');
    const module = { exports: {} };
    function spawn(executable, args) {
        const child = new EventEmitter();
        child.stdout = new PassThrough();
        child.send = message => child.stdout.write(JSON.stringify(message) + '\n');
        child.kill = () => child.stdout.end();
        child.stdout.once('end', () => child.emit('close'));
        child.stdin = new Writable({
            write(bytes, encoding, complete) {
                try {
                    handle(child, JSON.parse(bytes.toString()), args);
                    complete();
                } catch (error) {
                    complete(error);
                    throw error;
                }
            },
            final(complete) {
                child.stdout.end();
                complete();
            },
        });
        return child;
    }
    vm.runInNewContext(source, {
        module, require: name => name === 'node:child_process' ? { spawn } : require(name),
        setTimeout, clearTimeout, AbortController,
    });
    return module.exports;
}

test('Claude streams, answers permission prompts and resumes its own session', async () => {
    const events = [];
    let sends = 0;
    const { ClaudeChat } = mockProvider((child, message, args) => {
        if (message.type === 'user') {
            sends++;
            assert.equal(args.includes('--resume'), sends > 1);
            assert.equal(message.message.content[0].type, 'text');
            child.send({ type: 'system', subtype: 'init', session_id: 'synthetic-claude' });
            child.send({ type: 'stream_event', event: { type: 'message_start' } });
            child.send({ type: 'stream_event', event: { delta: { type: 'text_delta', text: 'Example reply' } } });
            child.send({
                type: 'control_request', request_id: 'synthetic-permission',
                request: { subtype: 'can_use_tool', tool_name: 'Read', input: { file_path: 'example.txt' } },
            });
        } else {
            assert.equal(message.response.request_id, 'synthetic-permission');
            assert.equal(message.response.response.behavior, 'deny');
            child.send({ type: 'result', subtype: 'success', usage: { output_tokens: 3 } });
        }
    });
    const chat = new ClaudeChat('synthetic', event => events.push(event), async () => false);
    for (const text of ['First message', 'Second message']) {
        await chat.send(text, [], 'first', 'sonnet', '', process.cwd(), 'default');
    }
    assert.equal(sends, 2);
    assert.equal(events.filter(event => event.type === 'delta').length, 2);
    assert.equal(events.find(event => event.type === 'usage').output, 3);
    assert.equal(events.at(-1).error, '');
});

test('Copilot negotiates ACP, forwards images, updates the model and cancels', async () => {
    const events = [];
    const { CopilotChat } = mockProvider((child, message) => {
        const respond = result => child.send({ id: message.id, result });
        switch (message.method) {
            case 'initialize':
                respond({ protocolVersion: 1, agentCapabilities: { promptCapabilities: { image: true } } });
                break;
            case 'session/new':
                respond({
                    sessionId: 'synthetic-copilot',
                    models: { currentModelId: 'default', availableModels: [{ modelId: 'test-model', name: 'Test Model' }] },
                });
                break;
            case 'session/set_model':
                assert.equal(message.params.modelId, 'test-model');
                respond({});
                break;
            case 'session/prompt':
                assert.equal(message.params.prompt[0].type, 'image');
                assert.equal(message.params.prompt[0].mimeType, 'image/png');
                child.promptId = message.id;
                child.send({
                    method: 'session/update',
                    params: { sessionId: 'synthetic-copilot', update: {
                        sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'Partial example' },
                    } },
                });
                break;
            case 'session/cancel':
                child.send({ id: child.promptId, result: { stopReason: 'cancelled' } });
                break;
            default:
                assert.fail('Unexpected ACP method: ' + message.method);
        }
    });
    const chat = new CopilotChat('synthetic', process.cwd(), event => {
        events.push(event);
        if (event.type === 'delta') queueMicrotask(() => chat.interrupt());
    }, async () => undefined);
    await chat.send('', ['data:image/png;base64,AAAA'], 'first', 'test-model', '', process.cwd());
    assert.equal(events.find(event => event.type === 'delta').text, 'Partial example');
    assert.equal(events.at(-1).interrupted, true);
    chat.dispose();
});

test('Copilot rejects images when ACP reports no image support', async () => {
    const events = [];
    const { CopilotChat } = mockProvider((child, message) => {
        assert.equal(message.method, 'initialize');
        child.send({ id: message.id, result: { protocolVersion: 1, agentCapabilities: {} } });
    });
    const chat = new CopilotChat('synthetic', process.cwd(), event => events.push(event), async () => undefined);
    await chat.send('', ['data:image/png;base64,AAAA'], 'first', '', '', process.cwd());
    assert.equal(events.length, 1);
    assert.equal(events[0].type, 'done');
    assert.match(events[0].error, /ACP/);
    chat.dispose();
});

test('Codex restores text context only on a fresh thread and preserves permissions', async () => {
    const { CodexChat } = require('../src/codex-chat');
    const requests = [];
    const events = [];
    const chat = Object.assign(Object.create(CodexChat.prototype), {
        threads: new Map(), interactions: new Map(), fileChanges: new Map(),
        publish: event => events.push(event),
        initialize: async () => {},
        async request(method, params) {
            requests.push({ method, params });
            if (method === 'thread/start') return { thread: { id: 'synthetic-codex' } };
            return { turn: { id: 'synthetic-turn' } };
        },
    });
    await chat.send('New message', [], 'first', '', '', process.cwd(), 'manual', 'File text', 'Earlier messages', 'Instructions');
    chat.finish('');
    await chat.send('Follow-up', [], 'first', '', '', process.cwd(), 'full', '', 'Earlier messages');
    chat.finish('', true);
    assert.equal(requests[0].params.developerInstructions, 'Instructions');
    assert.equal(requests[1].params.input[0].text, 'Earlier messages\n\nFile text\n\nNew message');
    assert.equal(requests[1].params.approvalPolicy, 'on-request');
    assert.equal(requests[2].params.input[0].text, 'Follow-up');
    assert.equal(requests[2].params.sandboxPolicy.type, 'dangerFullAccess');
    assert.equal(events.at(-1).interrupted, true);
});

test('Codex loads workspace history and resumes the stored thread without replaying it', async () => {
    const { CodexChat } = require('../src/codex-chat');
    const { resolve } = require('node:path');
    const workspace = resolve('synthetic-workspace');
    const requests = [];
    const chat = Object.assign(Object.create(CodexChat.prototype), {
        threads: new Map(), interactions: new Map(), fileChanges: new Map(),
        publish() {},
        async initialize() {},
        async request(method, params) {
            requests.push({ method, params });
            switch (method) {
                case 'thread/list':
                    assert.equal(params.cwd, workspace);
                    return { data: [
                        { id: 'stored-thread', cwd: workspace, preview: 'Prior work', createdAt: 1, updatedAt: 2 },
                        { id: 'other-thread', cwd: resolve('other-workspace') },
                        { id: 'ephemeral-thread', cwd: workspace, ephemeral: true },
                        { id: 'active-thread', cwd: workspace, status: { type: 'active' } },
                    ] };
                case 'thread/turns/list':
                    throw new Error('Unsupported method');
                case 'thread/read':
                    return { thread: { turns: [{ items: [
                        { id: 'prompt', type: 'userMessage', content: [{ type: 'text', text: 'Previous question' }] },
                        { id: 'reply', type: 'agentMessage', text: 'Previous answer' },
                    ] }] } };
                case 'thread/resume':
                    assert.equal(params.threadId, 'stored-thread');
                    return { thread: { id: 'stored-thread' } };
                case 'turn/start':
                    assert.equal(params.threadId, 'stored-thread');
                    assert.equal(params.input[0].text, 'Follow-up');
                    return { turn: { id: 'new-turn' } };
                default:
                    assert.fail('Unexpected method: ' + method);
            }
        },
    });
    const [thread, ...others] = await chat.listThreads([workspace]);
    assert.deepEqual(others, []);
    assert.equal(thread.title, 'Prior work');
    assert.equal(thread.updatedAt, 2000);
    assert.deepEqual(await chat.readThread(thread.id), [
        { id: 'prompt', role: 'user', text: 'Previous question' },
        { id: 'reply', role: 'assistant', text: 'Previous answer' },
    ]);
    await chat.send('Follow-up', [], 'codex:stored-thread', '', '', workspace, 'manual', '', 'Previous question', '', thread.id);
    chat.finish('');
    assert.deepEqual(requests.map(({ method }) => method),
        ['thread/list', 'thread/turns/list', 'thread/read', 'thread/resume', 'turn/start']);
});

test('Codex publishes bounded command output and preserves exit and duration metadata', () => {
    const { CodexChat } = require('../src/codex-chat');
    const events = [];
    const chat = Object.assign(Object.create(CodexChat.prototype), {
        publish: event => events.push(event), pending: new Map(), active: true, threadId: 'test-thread',
    });
    chat.receive(JSON.stringify({
        method: 'item/commandExecution/outputDelta',
        params: { threadId: 'test-thread', itemId: 'test-item', delta: 'x'.repeat(24001) },
    }));
    chat.publishActivity({
        type: 'commandExecution', id: 'test-item', command: 'print-example',
        aggregatedOutput: 'Example output', exitCode: 3, durationMs: 200,
    }, true);
    assert.equal(events[0].detail.length, 24000);
    assert.equal(events[0].outputTruncated, true);
    assert.equal(events[1].heading, 'print-example');
    assert.equal(events[1].detail, 'Example output');
    assert.equal(events[1].status, 'failed');
    assert.equal(events[1].durationMs, 200);
    assert.equal(events[1].outputTruncated, false);
});

test('Copilot applies the saved approval mode when starting its ACP process', async () => {
    for (const [mode, flags] of [['default', []], ['assisted', ['--assisted-approval']], ['allow-all', ['--allow-all']]]) {
        const { CopilotChat } = mockProvider((child, message, args) => {
            assert.deepEqual(Array.from(args), ['--acp', '--stdio', ...flags]);
            child.send({ id: message.id, result: { protocolVersion: 1 } });
        });
        const chat = new CopilotChat('synthetic', process.cwd(), () => {}, async () => undefined, mode);
        await chat.initialize();
        chat.dispose();
    }
});
