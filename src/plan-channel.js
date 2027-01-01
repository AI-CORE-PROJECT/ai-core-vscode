const { createServer } = require('node:net');
const { randomBytes } = require('node:crypto');
const { validWorkSnapshot, receiveWorkSnapshot } = require('../media/work-plan');

// A provider inherits only its own endpoint. Never accept connections over TCP.
function createPlanChannel(onSnapshot) {
    const id = randomBytes(24).toString('hex');
    const endpoint = (process.platform === 'win32' ? '\\\\.\\pipe\\' : '/tmp/') + 'ai-core-plan-' + id;
    const clients = new Set();
    const owners = new Map();
    let turn;
    let closed = false;
    const server = createServer(socket => {
        if (closed || !turn || clients.size >= 8) return socket.destroy();
        const owner = turn;
        clients.add(socket);
        socket.on('close', () => clients.delete(socket));
        socket.on('error', () => socket.destroy());
        socket.setTimeout(3000, () => socket.destroy());
        socket.setEncoding('utf8');
        let data = '';
        let received = false;
        socket.on('data', chunk => {
            if (received) return;
            data += chunk;
            if (data.length > 1048576) return socket.destroy();
            if (!data.includes('\n')) return;
            received = true;
            socket.end();
            if (owner !== turn || closed) return;
            let plan;
            try { plan = JSON.parse(data); } catch { return; }
            if (!validWorkSnapshot(plan)) return;
            // Hosts can reuse one provider process across multiple conversations.
            if (owner.chatId) {
                if (owners.has(plan.planId) && owners.get(plan.planId) !== owner.chatId) return;
                owners.set(plan.planId, owner.chatId);
                if (owners.size > 256) owners.delete(owners.keys().next().value);
            }
            onSnapshot(plan, owner);
        });
    });
    server.on('error', error => console.warn('Plan channel unavailable', error.code));
    server.listen(endpoint);
    server.unref();
    return {
        env: { ...process.env, AI_CORE_PLAN_CHANNEL: endpoint },
        start(owner) { turn = owner; },
        stop() { turn = undefined; },
        dispose() {
            if (closed) return;
            closed = true;
            turn = undefined;
            for (const socket of clients) socket.destroy();
            server.close();
        },
    };
}

async function persistPlan(state, chatId, plan) {
    const snapshot = state.get('chatHistorySnapshot');
    if (!snapshot?.persistent) return;
    const index = snapshot.entries.findIndex(([id]) => id === chatId);
    if (index < 0) return;
    const entries = snapshot.entries.slice();
    const entry = { ...entries[index][1] };
    if (!receiveWorkSnapshot(entry, plan)) return;
    entries[index] = [chatId, entry];
    await state.update('chatHistorySnapshot', { ...snapshot, entries });
}

module.exports = { createPlanChannel, persistPlan };
