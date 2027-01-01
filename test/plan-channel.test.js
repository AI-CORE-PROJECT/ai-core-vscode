const test = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const { existsSync } = require('node:fs');
const { homedir } = require('node:os');
const { join } = require('node:path');
const { createConnection } = require('node:net');
const { createPlanChannel, persistPlan } = require('../src/plan-channel');
const { packHistory, unpackHistory } = require('../src/chat-history');

const snapshot = { type: 'work-plan', version: 1, revision: 1, planId: 'fixture', mode: 'fast',
    state: 'ready', requiresApproval: false, steps: [{ id: 'step', title: 'Inspect', step: 'Inspect',
        dependsOn: [], acceptance: 'Fixture loads', status: 'pending' }] };

function history() {
    let saved = { persistent: true, ...packHistory(['one', 'two'].map(id => [id, { records: [] }])) };
    return {
        get: () => saved,
        update: async (key, value) => {
            assert.equal(key, 'chatHistorySnapshot');
            saved = JSON.parse(JSON.stringify(value));
        },
    };
}

test('direct updates respect history settings, chat ownership and revision order', async () => {
    const state = history();
    await persistPlan(state, 'one', { ...snapshot, revision: 2 });
    await persistPlan(state, 'one', snapshot);
    await persistPlan(state, 'missing', snapshot);
    const entries = new Map(unpackHistory(state.get()));
    assert.equal(entries.size, 2);
    assert.equal(entries.get('one').enginePlan.revision, 2);
    assert.equal(entries.get('two').enginePlan, undefined);
    state.get().persistent = false;
    await persistPlan(state, 'two', snapshot);
    assert.equal(state.get().entries[1][1].enginePlan, undefined);
});

test('direct pipe drops a partial message when its turn ends', { timeout: 5000 }, async t => {
    const events = [];
    const channel = createPlanChannel(plan => events.push(plan));
    t.after(() => channel.dispose());
    channel.start('one');
    const socket = createConnection(channel.env.AI_CORE_PLAN_CHANNEL);
    await once(socket, 'connect');
    const raw = JSON.stringify(snapshot);
    socket.write(raw.slice(0, 10));
    await new Promise(resolve => setTimeout(resolve, 50));
    channel.stop();
    channel.start('two');
    socket.end(raw.slice(10) + '\n');
    await once(socket, 'close');
    assert.deepEqual(events, []);
});

const reducer = join(homedir(), '.ai-core', 'engine', 'tools', 'work_plan.py');
test('installed reducer publishes to saved chat without stdout or provider events',
    { timeout: 8000, skip: process.env.AI_CORE_TEST_PLAN_IPC !== '1' || !existsSync(reducer) }, async t => {
        const state = history();
        let delivered;
        const received = new Promise(resolve => { delivered = resolve; });
        const channel = createPlanChannel((plan, owner) => delivered(persistPlan(state, owner, plan)));
        t.after(() => channel.dispose());
        channel.start('two');
        const child = spawn(process.platform === 'win32' ? 'python' : 'python3', [reducer], {
            env: channel.env, windowsHide: true, stdio: ['pipe', 'ignore', 'inherit'],
        });
        child.stdin.end(JSON.stringify({ planId: 'fixture', simple: true,
            steps: [{ id: 'step', step: 'Inspect', acceptance: 'Fixture loads' }] }));
        const [code] = await once(child, 'close');
        assert.equal(code, 0);
        await received;
        assert.deepEqual(unpackHistory(state.get())[1][1].enginePlan, snapshot);
    });
