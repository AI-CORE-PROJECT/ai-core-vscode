// Local MCP stdio tool. Each ACP session has a distinct channel to the sidebar.
const net = require('node:net');
const { randomUUID } = require('node:crypto');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { createInterface } = require('node:readline');

const tool = {
    name: 'ask_user',
    description: 'Ask the user a clarification in the chat sidebar and wait for their answer. Never request permissions, credentials or secrets.',
    inputSchema: {
        type: 'object', additionalProperties: false, required: ['question'],
        properties: {
            question: { type: 'string', minLength: 1, maxLength: 2000 },
            choices: { type: 'array', maxItems: 8, items: { type: 'string', minLength: 1, maxLength: 256 } },
        },
    },
};

function createQuestionBridge(ask) {
    const name = 'ai-core-' + randomUUID();
    const address = process.platform === 'win32' ? '\\\\.\\pipe\\' + name : join(tmpdir(), name);
    const sockets = new Set();
    const server = net.createServer(socket => {
        sockets.add(socket);
        const controller = new AbortController();
        socket.on('error', () => socket.destroy());
        socket.on('close', () => { sockets.delete(socket); controller.abort(); });
        let data = '';
        socket.setEncoding('utf8');
        socket.on('data', async chunk => {
            data += chunk;
            if (data.length > 32768) return socket.destroy();
            if (!data.includes('\n')) return;
            socket.removeAllListeners('data');
            try {
                const { channel, question, choices = [] } = JSON.parse(data);
                if (typeof question !== 'string' || !question.trim() || question.length > 2000 ||
                    !Array.isArray(choices) || choices.length > 8 ||
                    choices.some(c => typeof c !== 'string' || !c.trim() || c.length > 256)) return socket.destroy();
                const answer = await ask(channel, { question, choices }, controller.signal);
                socket.end(JSON.stringify({ answer }) + '\n');
            } catch { socket.destroy(); }
        });
    });
    const ready = new Promise(resolve => {
        server.on('error', () => resolve(false));
        server.listen(address, () => resolve(true));
    });
    return {
        async config(channel) {
            if (!await ready) return [];
            return [{ name: 'ai-core-questions', command: process.execPath, args: [__filename, address, channel],
                env: [{ name: 'ELECTRON_RUN_AS_NODE', value: '1' }] }];
        },
        dispose() {
            for (const socket of sockets) socket.destroy();
            server.close();
        },
    };
}

function runTool(address, channel) {
    const pending = new Map();
    const lines = createInterface({ input: process.stdin });
    lines.on('close', () => { for (const socket of pending.values()) socket.destroy(); });
    lines.on('line', line => {
        let message;
        try { message = JSON.parse(line); } catch { return; }
        const { method, id, params } = message;
        if (method === 'notifications/cancelled') pending.get(params?.requestId)?.destroy();
        if (id == null) return;
        const reply = result => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id, result }) + '\n');
        if (method === 'initialize') return reply({ protocolVersion: params.protocolVersion,
            capabilities: { tools: {} }, serverInfo: { name: 'ai-core-questions', version: '1.0.0' } });
        if (method === 'ping') return reply({});
        if (method === 'tools/list') return reply({ tools: [tool] });
        if (method !== 'tools/call' || params?.name !== tool.name) {
            process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id, error: { code: -32601, message: 'Unsupported method' } }) + '\n');
            return;
        }
        const socket = net.createConnection(address);
        pending.set(id, socket);
        socket.on('error', () => socket.destroy());
        socket.on('connect', () => socket.write(JSON.stringify({ ...params.arguments, channel }) + '\n'));
        let result = '';
        socket.setEncoding('utf8');
        socket.on('data', chunk => { result += chunk; });
        socket.on('close', () => {
            pending.delete(id);
            let answer;
            try { answer = JSON.parse(result).answer; } catch {}
            reply({ isError: !answer, content: [{ type: 'text', text: answer || 'No answer. Do not assume consent.' }] });
        });
    });
}

if (require.main === module) runTool(process.argv[2], process.argv[3]);
module.exports = { createQuestionBridge };
