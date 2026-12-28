const { spawn } = require('node:child_process');
const { createInterface } = require('node:readline');

const permissionModes = {
    manual: {
        sandboxPolicy: { type: 'workspaceWrite', networkAccess: false },
        approvalPolicy: 'on-request',
        approvalsReviewer: 'user',
    },
    automatic: {
        sandboxPolicy: { type: 'workspaceWrite', networkAccess: false },
        approvalPolicy: 'on-request',
        approvalsReviewer: 'auto_review',
    },
    full: {
        sandboxPolicy: { type: 'dangerFullAccess' },
        approvalPolicy: 'never',
        approvalsReviewer: 'user',
    },
};

class CodexChat {
    constructor(executable, cwd, publish, prompt) {
        this.cwd = cwd;
        this.publish = publish;
        this.prompt = prompt;
        this.fileChanges = new Map();
        this.interactions = new Map();
        this.pending = new Map();
        this.sequence = 0;
        this.threads = new Map();
        this.child = spawn(executable, ['app-server', '--listen', 'stdio://'], {
            cwd,
            windowsHide: true,
            stdio: ['pipe', 'pipe', 'ignore'],
        });
        this.output = createInterface({ input: this.child.stdout });
        this.output.on('line', line => this.receive(line));
        this.child.on('error', () => this.dispose());
        this.child.on('exit', () => this.dispose());
        this.child.stdin.on('error', () => this.dispose());
    }

    request(method, params) {
        if (this.closed) return Promise.reject(new Error('Server closed'));
        const id = ++this.sequence;
        return new Promise((resolve, reject) => {
            const timeout = setTimeout(() => {
                this.pending.delete(id);
                reject(new Error('Request timed out'));
            }, 15000);
            this.pending.set(id, (error, result) => {
                clearTimeout(timeout);
                if (error) reject(new Error('Request failed'));
                else resolve(result);
            });
            this.write({ id, method, params });
        });
    }

    write(message) {
        this.child.stdin.write(JSON.stringify(message) + '\n');
    }

    receive(line) {
        let message;
        try {
            message = JSON.parse(line);
        } catch {
            return;
        }
        if (message.method && Object.hasOwn(message, 'id')) {
            void this.handleServerRequest(message);
        } else if (this.pending.has(message.id)) {
            const complete = this.pending.get(message.id);
            this.pending.delete(message.id);
            complete(message.error, message.result);
        } else if (this.active && message.params?.threadId === this.threadId) {
            const { params } = message;
            if (message.method === 'item/agentMessage/delta') {
                this.publish({ type: 'delta', item: params.itemId, text: params.delta });
            } else if (message.method === 'item/reasoning/summaryTextDelta') {
                this.publish({
                    type: 'activity', item: params.itemId + '-summary-' + params.summaryIndex,
                    label: 'Resumen de razonamiento', append: true, detail: params.delta,
                });
            } else if (message.method === 'item/completed' && params.item?.type === 'agentMessage') {
                this.publish({ type: 'reply', item: params.item.id, text: params.item.text });
            } else if (message.method === 'turn/completed') {
                const status = params.turn.status;
                this.finish(status === 'failed' ? 'Codex could not complete the response.' : '', status === 'interrupted');
            } else if (message.method === 'thread/tokenUsage/updated') {
                const usage = params.tokenUsage?.last;
                if (usage) this.publish({ type: 'usage', input: usage.inputTokens, output: usage.outputTokens });
            } else if (message.method === 'item/started' || message.method === 'item/completed') {
                this.publishActivity(params.item, message.method === 'item/completed');
            } else if (message.method === 'serverRequest/resolved') {
                this.interactions.get(params.requestId)?.abort();
            }
        }
    }

    publishActivity(item, completed) {
        let label;
        let detail;
        switch (item.type) {
            case 'webSearch':
                label = 'Web search';
                detail = item.query || item.action?.query || item.action?.url;
                break;
            case 'commandExecution':
                label = 'Command';
                detail = [item.command, item.cwd].filter(Boolean).join('\n');
                break;
            case 'fileChange':
                this.fileChanges.set(item.id, item.changes);
                label = 'File changes';
                detail = item.changes.map(change => change.path + '\n' + change.diff).join('\n\n');
                break;
            case 'mcpToolCall':
                label = 'MCP tool';
                detail = item.server + ' / ' + item.tool;
                break;
            case 'dynamicToolCall':
                label = 'Tool';
                detail = item.tool;
                break;
            default:
                return;
        }
        this.publish({
            type: 'activity', item: item.id, label, detail: detail?.slice(0, 24000),
            status: item.status ?? (completed ? 'completed' : 'inProgress'),
        });
    }

    async handleServerRequest({ id, method, params }) {
        if (!this.active || params?.threadId !== this.threadId ||
            (this.turnId && params.turnId && params.turnId !== this.turnId)) {
            this.write({ id, error: { code: -32000, message: 'No matching active turn' } });
            return;
        }
        const controller = new AbortController();
        this.interactions.set(id, controller);
        try {
            const result = await this.prompt(method, params, this.fileChanges.get(params.itemId), controller.signal);
            if (controller.signal.aborted || this.closed) return;
            if (result === undefined) {
                this.write({ id, error: { code: -32601, message: 'Client request unsupported' } });
            } else {
                this.write({ id, result });
            }
        } catch {
            if (!controller.signal.aborted && !this.closed) {
                this.write({ id, error: { code: -32000, message: 'Could not present request' } });
            }
        } finally {
            this.interactions.delete(id);
        }
    }

    initialize() {
        this.initialization ??= this.request('initialize', {
            clientInfo: { name: 'ai_core_vscode', title: 'AI-CORE', version: '0.1.0' },
            capabilities: { experimentalApi: true },
        }).then(() => this.write({ method: 'initialized' }));
        return this.initialization;
    }

    async listModels() {
        try {
            await this.initialize();
            const { data } = await this.request('model/list', {});
            this.models = data;
            return data.map(({ model, displayName, isDefault, supportedReasoningEfforts }) => ({
                model, displayName, isDefault, supportedReasoningEfforts,
            }));
        } catch {
            if (!this.active && !this.models) this.dispose();
            return [];
        }
    }

    async send(text, images, conversation, model, effort, cwd, permissionMode = 'manual', context, prior, instructions) {
        if (this.active || this.closed) return;
        this.active = true;
        this.publish({ type: 'sent', text, images });
        try {
            await this.initialize();
            this.threadId = this.threads.get(conversation);
            const hadThread = !!this.threadId;
            if (!hadThread) {
                this.threadId = await this.startThread(cwd, instructions);
                this.threads.set(conversation, this.threadId);
            }
            const input = images.map(url => ({ type: 'image', url }));
            const message = [!hadThread && prior, context, text].filter(Boolean).join('\n\n');
            if (message) input.unshift({ type: 'text', text: message, text_elements: [] });
            const selectedModel = this.models?.find(entry => entry.model === model);
            const result = await this.request('turn/start', {
                threadId: this.threadId,
                input,
                ...permissionModes[permissionMode],
                ...(selectedModel && { model }),
                ...(selectedModel?.supportedReasoningEfforts?.some(entry => entry.reasoningEffort === effort) && { effort }),
            });
            if (this.active) {
                this.turnId = result.turn.id;
                if (this.stopRequested) await this.interrupt();
            }
        } catch {
            this.finish('Could not send the message to Codex. Check the connection in Setup and try again.');
            if (!this.threadId) this.dispose();
        }
    }

    async startThread(cwd = this.cwd, instructions) {
        const result = await this.request('thread/start', {
            cwd,
            ephemeral: true,
            ...(instructions && { developerInstructions: instructions }),
        });
        return result.thread.id;
    }

    async interrupt() {
        if (!this.active) return;
        if (!this.turnId) {
            this.stopRequested = true;
            return;
        }
        try {
            await this.request('turn/interrupt', { threadId: this.threadId, turnId: this.turnId });
        } catch {
            this.dispose();
        }
    }

    finish(error = '', interrupted = false) {
        if (!this.active) return;
        this.active = false;
        this.turnId = undefined;
        this.stopRequested = false;
        for (const controller of this.interactions.values()) controller.abort();
        this.interactions.clear();
        this.fileChanges.clear();
        this.publish({ type: 'done', error, interrupted });
    }

    dispose() {
        if (this.closed) return;
        this.closed = true;
        this.finish('The Codex session ended.');
        for (const complete of this.pending.values()) complete(true);
        this.pending.clear();
        this.output.close();
        this.child.kill();
    }
}

module.exports = { CodexChat, permissionModes };
