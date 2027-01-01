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
        module, require: name => name === 'node:child_process' ? { spawn } : ['./limits', './capabilities', './question-tool'].includes(name) ? require('../src/' + name.slice(2)) : require(name),
        setTimeout, clearTimeout, AbortController,
    });
    return module.exports;
}

test('Claude resumes a persisted session after a process restart', async () => {
    const { ClaudeChat } = mockProvider((child, message, args) => {
        assert.equal(args[args.indexOf('--resume') + 1], 'synthetic-session');
        assert.equal(message.message.content[0].text, 'next');
        child.send({ type: 'result', subtype: 'success' });
    });
    const chat = new ClaudeChat('synthetic', () => {}, async () => false);
    await chat.send('next', [], 'thread', '', '', process.cwd(), 'default', '', 'previous', '', 'synthetic-session');
});

test('Copilot loads an existing ACP session without duplicating history', async () => {
    const methods = [];
    const { CopilotChat } = mockProvider((child, message) => {
        methods.push(message.method);
        if (message.method === 'session/prompt') {
            assert.equal(message.params.sessionId, 'sample');
            assert.equal(message.params.prompt[0].text, 'next');
        }
        const result = message.method === 'initialize'
            ? { protocolVersion: 1, agentCapabilities: { loadSession: true } }
            : message.method === 'session/load' ? {} : { stopReason: 'end_turn' };
        child.send({ id: message.id, result });
    });
    const chat = new CopilotChat('synthetic', process.cwd(), () => {}, async () => undefined);
    await chat.send('next', [], 'thread', '', '', process.cwd(), 'default', '', 'previous', '', 'sample');
    chat.dispose();
    assert.deepEqual(methods, ['initialize', 'session/load', 'session/prompt']);
});

test('Copilot cancels a pending send before submitting the prompt', async () => {
    const methods = [];
    const events = [];
    const { CopilotChat } = mockProvider((child, message) => {
        methods.push(message.method);
    });
    const chat = new CopilotChat('synthetic', process.cwd(), event => events.push(event), async () => undefined);
    const send = chat.send('example', [], 'thread', '', '', process.cwd(), 'default');
    chat.cancelPendingSend();
    await send;

    assert.deepEqual(methods, ['initialize']);
    assert.deepEqual(events.map(event => [event.type, event.pendingSendCancelled]), [['done', true]]);
    assert.equal(chat.active, false);
});

test('Claude streams, answers permission prompts and resumes its own session', async () => {
    const events = [];
    let sends = 0;
    const { ClaudeChat } = mockProvider((child, message, args) => {
        if (message.type === 'user') {
            sends++;
            assert.equal(args.includes('--resume'), sends > 1);
            assert.equal(message.message.content[0].type, 'text');
            child.send({ type: 'system', subtype: 'init', session_id: 'synthetic-claude' });
            child.send({ type: 'assistant', message: { content: [{ type: 'tool_use', name: 'TodoWrite',
                id: 'todo-example', input: { todos: [{ content: 'Inspect fixture', status: 'pending' }] } }] } });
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
    assert.equal(events.find(event => event.type === 'work-plan').steps[0].content, 'Inspect fixture');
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
                child.send({ method: 'session/update', params: { sessionId: 'synthetic-copilot',
                    update: { sessionUpdate: 'plan', entries: [{ content: 'Check fixture', status: 'in_progress' }] } } });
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
    assert.equal(events.find(event => event.type === 'work-plan').steps[0].status, 'in_progress');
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
                        { id: 'photo', type: 'userMessage', content: [{ type: 'image', url: 'data:image/png;base64,AAAA' }] },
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
        { id: 'photo', role: 'user', text: '', images: ['data:image/png;base64,AAAA'] },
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

test('Copilot discovers once, reuses the blank session and checks effort after switching models', async () => {
    const methods = [];
    let model = 'small';
    let level = 'low';
    function configOptions() {
        return [
            { id: 'm', category: 'model', currentValue: model, type: 'select',
                options: [{ options: [{ value: 'small' }, { value: 'large' }] }] },
            { id: 'e', category: 'thought_level', currentValue: level, type: 'select',
                options: model === 'large' ? [{ value: 'low' }, { value: 'high' }] : [{ value: 'low' }] },
        ];
    }
    const { CopilotChat } = mockProvider((child, { id, method, params }) => {
        methods.push(method);
        let result;
        if (method === 'initialize') result = { protocolVersion: 1, agentCapabilities: { loadSession: true } };
        if (method === 'session/new') result = { sessionId: 'demo', configOptions: configOptions() };
        if (method === 'session/set_config_option') {
            if (params.configId === 'm') model = params.value;
            else level = params.value;
            result = { configOptions: configOptions() };
        }
        if (method === 'session/prompt') result = { stopReason: 'end_turn' };
        child.send({ id, result });
    });
    const events = [];
    const chat = new CopilotChat('demo', process.cwd(), e => events.push(e), async () => undefined);
    const [models] = await Promise.all([chat.listModels(), chat.listModels()]);
    assert.equal(models[0].supportedReasoningEfforts.length, 1);
    assert.equal(models[1].supportedReasoningEfforts, undefined);
    await chat.send('example', [], 'thread', 'large', 'high', process.cwd());
    assert.equal(level, 'high');
    assert.deepEqual(methods, ['initialize', 'session/new', 'session/set_config_option', 'session/set_config_option', 'session/prompt']);
    await chat.send('example', [], 'thread', 'large', 'unknown', process.cwd());
    assert.match(events.at(-1).error, /esfuerzo/);
    await Promise.all([chat.prepareSession(), chat.prepareSession()]);
    assert.equal(methods.filter(m => m === 'session/new').length, 2);
    assert.equal(methods.filter(m => m === 'session/prompt').length, 1);
    await chat.send('next', [], 'next-thread', undefined, undefined, process.cwd());
    assert.equal(methods.filter(m => m === 'session/new').length, 2);
    assert.equal(methods.filter(m => m === 'session/prompt').length, 2);
    chat.dispose();
});

test('Claude discovers effort values and measures only the last main request including cache', async () => {
    const events = [];
    const { ClaudeChat } = mockProvider((child, message, args) => {
        if (message.type === 'control_request') {
            child.send({ type: 'control_response', response: { request_id: 'catalog', response: { models: [
                { value: 'sample', supportsEffort: true, supportedEffortLevels: ['max'] },
            ] } } });
            return;
        }
        assert.equal(args[args.indexOf('--effort') + 1], 'max');
        child.send({ type: 'assistant', message: { model: 'sample', usage: {
            input_tokens: 4, cache_creation_input_tokens: 6, cache_read_input_tokens: 10 } } });
        child.send({ type: 'assistant', parent_tool_use_id: 'child', message: { model: 'other', usage: { input_tokens: 70 } } });
        child.send({ type: 'result', subtype: 'success', usage: { input_tokens: 99 }, modelUsage: { sample: { contextWindow: 100 } } });
    });
    const chat = new ClaudeChat('demo', e => events.push(e), async () => false);
    assert.equal((await chat.listModels())[0].model, 'sample');
    await chat.send('example', [], 'thread', 'sample', 'max', process.cwd());
    const usage = events.find(e => e.type === 'usage');
    assert.equal(usage.used, 20);
    assert.equal(usage.size, 100);
    assert.equal(usage.input, 99);
    await chat.send('example', [], 'thread', 'sample', 'high', process.cwd());
    assert.match(events.at(-1).error, /esfuerzo/);
});

test('catalog honors text-only sessions and account status exposes only the login', () => {
    const { catalog, claudeWindow } = require('../src/capabilities');
    const { copilotProfile } = require('../src/accounts');
    const options = catalog('copilot', [{ model: 'demo', inputModalities: ['image'] }], {});
    assert.equal(options.models[0].capabilities.images, false);
    assert.equal(options.capabilities.resume, false);
    assert.equal(catalog('codex', [{ inputModalities: ['text'] }]).models[0].capabilities.images, false);
    assert.deepEqual(claudeWindow({ model: 'demo', usage: { input_tokens: 2 } }, { modelUsage: {} }), {});
    assert.deepEqual(copilotProfile({ isAuthenticated: true, login: 'sample-user', extra: 'ignored' }),
        { status: 'connected', account: 'sample-user' });
    assert.equal(copilotProfile({ isAuthenticated: false }).status, 'signedOut');
    assert.equal(copilotProfile({}).status, 'manual');
});

test('automatic selection uses native Auto, matches simple tasks and respects image support', () => {
    const { automaticModel } = require('../src/capabilities');
    const models = [
        { model: 'fixture-pro', isDefault: true, inputModalities: ['text', 'image'] },
        { model: 'fixture-mini', inputModalities: ['text'] },
    ];
    assert.equal(automaticModel(models, 'Explica esta función', false), 'fixture-mini');
    assert.equal(automaticModel(models, 'Explica esta captura', true), 'fixture-pro');
    assert.equal(automaticModel(models, 'Reestructura el proyecto', false), 'fixture-pro');
    assert.equal(automaticModel([...models, { model: 'auto' }], 'Explica esta función', false), 'auto');
    assert.equal(automaticModel([], 'Explica esta función', false), undefined);
});

test('Codex rejects stale queued effort and unsupported default-model images before sending', async () => {
    const { CodexChat } = require('../src/codex-chat');
    const events = [];
    const chat = Object.assign(Object.create(CodexChat.prototype), {
        models: [{ model: 'text', isDefault: true, inputModalities: ['text'], supportedReasoningEfforts: [] }],
        publish: event => events.push(event),
    });
    await chat.send('example', [], 'thread', 'text', 'high');
    await chat.send('', ['data:image/png;base64,AAAA'], 'thread', '', '');
    assert.deepEqual(events.map(event => event.type), ['done', 'done']);
    assert.match(events[0].error, /esfuerzo/);
    assert.match(events[1].error, /imágenes/);
});

test('Codex async questions use the matching live turn without granting tool permissions', async () => {
    const { CodexChat } = require('../src/codex-chat');
    const events = [];
    const calls = [];
    const chat = Object.assign(Object.create(CodexChat.prototype), {
        active: true, threadId: 'demo', turnId: 'current', pending: new Map(),
        publish: event => events.push(event),
        request: async (method, params) => calls.push({ method, params }),
    });
    chat.receive(JSON.stringify({ method: 'item/completed', params: {
        threadId: 'demo', turnId: 'current', item: { id: 'one', type: 'agentMessage', text: '',
            delivery: 'async', questions: [{ title: 'Choose', options: ['First', 'Second'] }] },
    } }));
    assert.equal(events.length, 1);
    assert.equal(events[0].type, 'async-question');
    assert.equal(events[0].questions[0].options[1].label, 'Second');
    assert.equal(await chat.answerQuestion('previous', 'First'), false);
    assert.equal(await chat.answerQuestion('current', 'Second'), true);
    assert.equal(calls.length, 1);
    assert.equal(calls[0].method, 'turn/steer');
    assert.equal(calls[0].params.expectedTurnId, 'current');
    assert.equal(calls[0].params.input[0].text, 'Second');
});

test('Copilot retries unsupported tool setup without resending the user message', async () => {
    const methods = [];
    const { CopilotChat } = mockProvider((child, { id, method, params }) => {
        methods.push(method);
        if (method === 'initialize') child.send({ id, result: { protocolVersion: 1 } });
        if (method === 'session/new') {
            if (params.mcpServers.length) {
                assert.equal(params.mcpServers[0].name, 'ai-core-questions');
                child.send({ id, error: { code: -32602 } });
            } else child.send({ id, result: { sessionId: 'sample' } });
        }
        if (method === 'session/prompt') child.send({ id, result: { stopReason: 'end_turn' } });
    });
    const chat = new CopilotChat('demo', process.cwd(), () => {}, () => undefined, 'default', () => undefined);
    try {
        await chat.send('example', [], 'thread', '', '', process.cwd());
        assert.deepEqual(methods, ['initialize', 'session/new', 'session/new', 'session/prompt']);
    } finally { chat.dispose(); }
});

test('Codex forwards plan updates only for the active thread', () => {
    const { CodexChat } = require('../src/codex-chat');
    const events = [];
    const chat = Object.assign(Object.create(CodexChat.prototype), {
        publish: event => events.push(event), pending: new Map(), active: true, threadId: 'fixture',
    });
    const plan = [{ step: 'Verify fixture', status: 'completed' }];
    for (const threadId of ['other', 'fixture']) {
        chat.receive(JSON.stringify({ method: 'turn/plan/updated', params: { threadId, plan } }));
    }
    assert.deepEqual(events, [{ type: 'work-plan', steps: plan }]);
});

test('requested plans wait for approval and only verified steps count after resuming', () => {
    const source = readFileSync(join(__dirname, '../media/notices.js'), 'utf8');
    const queue = { items: [{ awaitingStop: true }] };
    const view = { turnItems: [{ role: 'assistant', text: '1. Read fixture\n2. Verify fixture' }],
        previousSubmission: { requestPlan: true }, followUps: new Map([['fixture', queue]]), stopMode: undefined };
    vm.runInNewContext(source, view);
    const entry = {};
    view.finishWorkPlan(entry, false, 'fixture');
    assert.equal(entry.workPlan.state, 'review');
    assert.equal(queue.paused, true);
    assert.equal(queue.items[0].awaitingStop, undefined);
    view.previousSubmission = { runPlan: true };
    view.turnItems[0].text = '- [x] Read fixture\n- [ ] Verify fixture';
    entry.workPlan.state = 'running';
    view.finishWorkPlan(entry, false, 'fixture');
    assert.equal(entry.workPlan.state, 'paused');
    assert.equal(entry.workPlan.steps[0].status, 'completed');
    assert.equal(entry.workPlan.steps[1].status, 'pending');
    assert.equal(view.workSteps(Array(51).fill({ text: 'X' })).length, 0);
    assert.equal(view.checklist('~~~\n1. Example\n~~~', true).length, 0);
    const { packHistory, unpackHistory } = require('../src/chat-history');
    const restored = unpackHistory(packHistory([['fixture', { ...entry, records: [] }]]));
    assert.equal(restored[0][1].workPlan.state, 'paused');
});

test('plan transport joins command chunks and ignores unrelated output, failed calls and other turns', () => {
    const { planTransport } = require('../media/work-plan');
    const events = [];
    const publish = planTransport(event => events.push(event));
    const command = { type: 'activity', kind: 'command', item: 'test', heading: 'python "C:\\fixture\\work_plan.py"' };
    const plan = { type: 'work-plan', version: 1, revision: 1, mode: 'standard', requiresApproval: false,
        state: 'ready', planId: 'flow', steps: [{ id: 'check', step: 'Inspect', title: 'Inspect',
            dependsOn: [], acceptance: 'Fixture loads', status: 'pending' }] };
    const raw = JSON.stringify(plan);
    publish({ ...command, heading: 'echo example', detail: raw, status: 'completed' });
    publish({ ...command, status: 'failed', detail: raw });
    publish(command);
    publish({ type: 'done' });
    publish({ type: 'activity', item: 'test', status: 'completed', detail: raw });
    publish(command);
    publish({ type: 'activity', item: 'test', append: true, detail: raw.slice(0, 40) });
    publish({ type: 'activity', item: 'test', append: true, detail: raw.slice(40) });
    publish({ type: 'activity', item: 'test', status: 'completed' });
    publish({ ...command, status: 'completed', planOutput: 'malformed work-plan\n' + JSON.stringify({ ...plan, revision: 2 }) });
    assert.deepEqual(events.filter(e => e.type === 'work-plan').map(e => e.revision), [1, 2]);
    assert.ok(events.every(e => !('planOutput' in e)));
});

test('engine snapshots retain dependencies and blockers across history and reject invalid replacements', () => {
    const { receiveWorkSnapshot } = require('../media/work-plan');
    const { packHistory, unpackHistory } = require('../src/chat-history');
    const plan = { type: 'work-plan', version: 1, revision: 4, mode: 'standard', requiresApproval: false,
        state: 'ready', planId: 'flow', steps: [
            { id: 'read', step: 'Read', title: 'Read', dependsOn: [], acceptance: 'Parsed', status: 'completed', evidence: 'Parsed' },
            { id: 'check', step: '[Blocked] Verify', title: 'Verify', dependsOn: ['read'], acceptance: 'Matches',
                status: 'pending', blocked: 'Fixture missing' },
        ] };
    const entry = { records: [] };
    assert.ok(receiveWorkSnapshot(entry, plan));
    const restored = unpackHistory(JSON.parse(JSON.stringify(packHistory([['thread', entry]]))))[0][1];
    assert.deepEqual(restored.enginePlan, plan);
    for (const change of [{ revision: 4 }, { revision: 3 }, { version: 2 }, { state: 'completed' },
        { steps: [plan.steps[1]] }, { steps: [{ ...plan.steps[0], evidence: undefined }] }]) {
        assert.equal(receiveWorkSnapshot(restored, { ...plan, revision: 5, ...change }), false);
    }
    assert.ok(receiveWorkSnapshot(restored, { ...plan, planId: 'other', revision: 1 }));
    assert.equal(receiveWorkSnapshot(restored, { ...plan, revision: 6 }), false);
});
