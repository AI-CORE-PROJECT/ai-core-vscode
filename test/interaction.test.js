const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createInteractions } = require('../src/interaction');
const { providerLimit } = require('../src/limits');
const { CodexChat } = require('../src/codex-chat');

test('live questions precede buffered results and preserve literal answers', () => {
    const source = require('node:fs').readFileSync(require.resolve('../media/chat.js'), 'utf8');
    const node = tag => ({
        tag, children: [],
        append(...items) { this.children.push(...items); },
        replaceChildren() { this.children = []; },
    });
    const questions = new Map([1, 2].map(id => [id, { live: true, chat: 'sample' }]));
    const view = {
        window: { addEventListener() {} }, document: { createElement: node },
        crypto: require('node:crypto'), turnStream: node(), turnItems: [], replies: new Map(),
        activeName: 'Sample', conversation: 'other', turnConversation: 'sample', asyncQuestions: questions,
        addMessage: () => ({ body: node() }), cancelAnimationFrame() {}, requestAnimationFrame() { return 1; },
        scheduleRecovery() {}, finalizeStreamingReply() {},
    };
    require('node:vm').runInNewContext(
        source.slice(source.indexOf('function interactionText'), source.indexOf('function isPrompt')) +
        source.slice(source.indexOf('const deferredReplies'), source.indexOf('function localizeProvider')), view);
    view.handleChatMessage({ data: { type: 'delta', item: 'result', text: 'Do' } });
    view.handleChatMessage({ data: { type: 'reply', item: 'result', text: 'Done' } });
    const pairs = [{ question: 'Format?', answer: '**literal**' }, { question: 'Size?', answer: 'Small' }];
    questions.delete(1);
    view.appendInteractionReply(pairs);
    view.flushInteractionReplies();
    assert.equal(view.turnItems.length, 1);
    questions.delete(2);
    view.appendInteractionReply([{ question: 'Save?', answer: 'Yes' }]);
    view.flushInteractionReplies();
    assert.deepEqual(view.turnItems.map(item => item.text),
        ['Format?\n**literal**\n\nSize?\nSmall', 'Save?\nYes', 'Done']);
    const body = node();
    view.renderInteraction(body, view.turnItems[0].pairs);
    assert.equal(body.children[0].children[0].tag, 'strong');
    assert.equal(body.children[0].children[0].textContent, 'Format?');
    assert.equal(body.children[0].children[2], '**literal**');
});

test('quota, context and burst limits are distinct and never expose raw errors', () => {
    const now = 1700000000000;
    assert.deepEqual(providerLimit({ codexErrorInfo: 'contextWindowExceeded' }), { kind: 'context' });
    assert.deepEqual(providerLimit({ code: 429, data: { code: 'insufficient_quota' } }), { kind: 'quota' });
    assert.deepEqual(providerLimit({ code: 429, data: { retry_after: 90 } }, now), { kind: 'rate', resetsAt: now / 1000 + 90 });
    assert.deepEqual(providerLimit({ message: 'quota_exceeded', resetsAt: now + 90000 }, now),
        { kind: 'quota', resetsAt: now / 1000 + 90 });
    assert.deepEqual(providerLimit({ message: 'quota exceeded', resetsAt: now - 1 }, now), { kind: 'quota' });
    assert.equal(providerLimit('connection failed'), undefined);
});

test('Codex does not report a quota failure during automatic retry', () => {
    const events = [];
    const chat = Object.assign(Object.create(CodexChat.prototype), {
        active: true, threadId: 't', pending: new Map(), fileChanges: new Map(),
        interactions: new Map(), agentStates: new Map(), publish: event => events.push(event),
    });
    const error = { codexErrorInfo: 'usageLimitExceeded' };
    const emit = (method, params) => chat.receive(JSON.stringify({ method, params: { threadId: 't', ...params } }));
    emit('error', { error, willRetry: true });
    assert.equal(events.length, 0);
    emit('turn/completed', { turn: { status: 'failed', error } });
    assert.equal(events[0].limit.kind, 'quota');
});

test('multiple questions are bound to their own IDs and cancellation cannot approve a pending tool', async () => {
    const events = [];
    const flow = createInteractions(event => events.push(event));
    const input = flow.codex('item/tool/requestUserInput', { questions: [
        { id: 'one', question: 'Format?', options: [{ label: 'A' }] }, { id: 'two', question: 'Name?', isOther: true },
    ] });
    const tool = flow.codex('item/commandExecution/requestApproval', { command: 'sample' });
    flow.answer({ id: events[0].id, answers: [['A'], ['custom']] });
    flow.answer({ id: events[0].id, allowed: true });
    flow.cancel();
    const result = await input;
    assert.deepEqual(result.answers.one.answers, ['A']);
    assert.deepEqual(result.answers.two.answers, ['custom']);
    assert.deepEqual(events.filter(e => e.type === 'interaction-reply'), [
        { type: 'interaction-reply', pairs: [
            { question: 'Format?', answer: 'A' }, { question: 'Name?', answer: 'custom' },
        ] },
    ]);
    assert.deepEqual(await tool, { decision: 'decline' });
});
test('only validated public answers appear in the transcript', async () => {
    const events = [];
    const flow = createInteractions(event => events.push(event));
    const ask = () => flow.codex('item/tool/requestUserInput', { questions: [
        { id: 'public', question: 'Format?', options: [{ label: 'A' }] }, { id: 'private', isSecret: true },
    ] });
    for (const answers of [undefined, [['invalid'], ['hidden']], [['A'], ['hidden']]]) {
        const pending = ask();
        flow.answer({ id: events.at(-1).id, answers });
        await pending;
    }
    assert.deepEqual(events.filter(e => e.type === 'interaction-reply'), [
        { type: 'interaction-reply', pairs: [{ question: 'Format?', answer: 'A' }] },
    ]);
});

test('withdrawn approvals ignore late answers and permission scope stays limited to this turn', async () => {
    const events = [];
    const flow = createInteractions(event => events.push(event));
    const controller = new AbortController();
    const request = { permissions: { network: { enabled: true } } };
    const pending = flow.codex('item/permissions/requestApproval', request, [], controller.signal);
    controller.abort();
    flow.answer({ id: events[0].id, allowed: true });
    assert.deepEqual(await pending, { permissions: {}, scope: 'turn' });
    const granted = flow.codex('item/permissions/requestApproval', request);
    flow.answer({ id: events.at(-1).id, allowed: true });
    assert.deepEqual(await granted, { ...request, scope: 'turn' });
});
test('Claude AskUserQuestion returns multi-select answers while Copilot allows only once', async () => {
    const events = [];
    const flow = createInteractions(event => events.push(event));
    const pending = flow.claude({ tool_name: 'AskUserQuestion', input: {
        questions: [{ question: 'Choose', multiSelect: true, options: [{ label: 'a' }, { label: 'b' }] }],
    } });
    flow.answer({ id: events[0].id, answers: [['a', 'b']] });
    assert.equal((await pending).answers.Choose, 'a, b');
    assert.deepEqual(events.at(-1), { type: 'interaction-reply', pairs: [{ question: 'Choose', answer: 'a, b' }] });
    const tool = flow.copilot({ toolCall: { rawInput: { action: 'demo' } }, options: [
        { kind: 'allow_always', optionId: 'always' }, { kind: 'allow_once', optionId: 'once' },
    ] });
    flow.answer({ id: events.at(-1).id, allowed: true });
    assert.equal(await tool, 'once');
});

test('Claude AskUserQuestion and Copilot tool share input cards and never approve on cancel', async () => {
    const events = [];
    const flow = createInteractions(event => events.push(event));
    const input = { questions: [{ question: 'Format?', options: [{ label: 'Text' }] }] };
    const result = flow.claude({ tool_name: 'AskUserQuestion', input });
    assert.equal(events.at(-1).kind, 'input');
    flow.answer({ id: events.at(-1).id, answers: [['Text']] });
    assert.equal((await result).answers['Format?'], 'Text');
    const pending = flow.copilotQuestion({ question: 'Format?', choices: ['A', 'B'] });
    assert.equal(events.at(-1).kind, 'input');
    flow.answer({ id: events.at(-1).id, allowed: true });
    assert.equal(await pending, undefined);
    const cancel = flow.claude({ tool_name: 'AskUserQuestion', input });
    flow.cancel();
    assert.equal(await cancel, false);
});

test('local MCP question tool returns the selected answer over stdio', require('../integration/questions').checkQuestions);
