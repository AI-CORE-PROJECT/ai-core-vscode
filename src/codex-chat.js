const { providerLimit } = require('./limits');
const { automaticModel } = require('./capabilities');
const { isChatImage } = require('./chat-history');
const { spawn } = require('node:child_process');
const { resolve } = require('node:path');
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
    constructor(executable, cwd, publish, prompt, env) {
        this.cwd = cwd;
        this.publish = require('../media/work-plan').planTransport(publish);
        this.prompt = prompt;
        this.fileChanges = new Map();
        this.interactions = new Map();
        this.pending = new Map();
        this.sequence = 0;
        this.threads = new Map();
        this.child = spawn(executable, ['app-server', '--listen', 'stdio://'], {
            cwd, env,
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
                if (error) reject(Object.assign(new Error('Request failed'), { limit: providerLimit(error) }));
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
        } else if (message.method === 'account/rateLimits/updated' && message.params?.rateLimits) {
            this.publish({ type: 'quota-update', limits: message.params.rateLimits });
        } else if (this.active && message.params?.threadId === this.threadId) {
            const { params } = message;
            if (message.method === 'error' && !params.willRetry) {
                this.turnLimit = providerLimit(params.error);
            } else if (message.method === 'turn/plan/updated') {
                this.publish({ type: 'work-plan', steps: params.plan });
            } else if (message.method === 'item/agentMessage/delta') {
                this.publish({ type: 'delta', item: params.itemId, text: params.delta });
            } else if (message.method === 'item/commandExecution/outputDelta' && typeof params.delta === 'string') {
                this.publish({
                    type: 'activity', item: params.itemId, kind: 'command', append: true,
                    planOutput: params.delta, detail: params.delta.slice(0, 24000), outputTruncated: params.delta.length > 24000 || undefined,
                });
            } else if (message.method === 'item/reasoning/summaryTextDelta') {
                this.publish({
                    type: 'activity', item: params.itemId + '-summary-' + params.summaryIndex,
                    label: 'Resumen de razonamiento', append: true, detail: params.delta,
                });
            } else if (message.method === 'item/completed' && params.item?.type === 'agentMessage') {
                const { id, text, questions } = params.item;
                if (text || !questions?.length) this.publish({ type: 'reply', item: id, text: text || '' });
                if (Array.isArray(questions) && questions.length && questions.length <= 32 &&
                    questions.every(q => typeof q?.title === 'string' && q.title.trim()) &&
                    (!this.turnId || this.turnId === params.turnId)) {
                    this.publish({ type: 'async-question', item: id, turn: params.turnId,
                        questions: questions.map(q => ({
                            question: q.title, other: true,
                            options: (Array.isArray(q.options) ? q.options : [])
                                .filter(label => typeof label === 'string' && label.trim()).map(label => ({ label })),
                        })) });
                }
            } else if (message.method === 'turn/completed') {
                const status = params.turn.status;
                const info = params.turn.error?.codexErrorInfo;
                const errorKind = typeof info === 'string' ? info : Object.keys(info ?? {})[0];
                const connectionLost = ['responseStreamDisconnected', 'responseStreamConnectionFailed'].includes(errorKind);
                const failure = connectionLost ? 'Se perdió la conexión con Codex.' : 'Codex no pudo completar la respuesta.';
                this.finish(status === 'failed' ? failure : '', status === 'interrupted',
                    status === 'failed' ? providerLimit(params.turn.error) ?? this.turnLimit : undefined);
            } else if (message.method === 'thread/tokenUsage/updated') {
                const usage = params.tokenUsage?.last;
                if (usage) this.publish({ type: 'usage', input: usage.inputTokens, output: usage.outputTokens,
                    used: usage.totalTokens, size: params.tokenUsage.modelContextWindow });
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
        let kind;
        let heading;
        let changes;
        switch (item.type) {
            case 'webSearch':
                kind = 'search';
                label = 'Búsqueda web';
                heading = item.query || item.action?.query || item.action?.url;
                detail = heading;
                break;
            case 'commandExecution':
                kind = 'command';
                label = 'Comando';
                heading = item.command;
                detail = item.aggregatedOutput;
                break;
            case 'fileChange':
                kind = 'file';
                this.fileChanges.set(item.id, item.changes ?? []);
                label = 'Cambios en archivos';
                changes = (item.changes ?? []).filter(change => typeof change.path === 'string').map(change => {
                    const diff = change.diff || '';
                    const binary = /^(?:GIT binary patch|Binary files .+ differ)$/m.test(diff);
                    const hasHunks = !binary && /^@@ -\d/m.test(diff);
                    let added = 0;
                    let removed = 0;
                    let inHunk = false;
                    for (const line of diff.split('\n')) {
                        if (line.startsWith('@@ ')) inHunk = true;
                        else if (line.startsWith('diff --git ')) inHunk = false;
                        else if (inHunk && line.startsWith('+')) added++;
                        else if (inHunk && line.startsWith('-')) removed++;
                    }
                    const renamedFrom = /^rename from (.+)$/m.exec(diff)?.[1]?.trim();
                    const renamedTo = /^rename to (.+)$/m.exec(diff)?.[1]?.trim();
                    const operation = typeof change.kind === 'string' ? change.kind : change.kind?.type;
                    return {
                        path: change.path, added: hasHunks ? added : undefined, removed: hasHunks ? removed : undefined,
                        binary, renamedFrom, renamedTo, diff: diff.slice(0, 24000), truncated: diff.length > 24000,
                        operation: renamedFrom && renamedTo ? 'rename' :
                            ['add', 'delete', 'update'].includes(operation) ? operation : undefined,
                    };
                });
                break;
            case 'collabAgentToolCall':
                label = 'Subagentes';
                for (const [thread, state] of Object.entries(item.agentsStates ?? {})) {
                    if (typeof state?.status === 'string') this.agentStates.set(thread, state.status);
                }
                break;
            case 'mcpToolCall':
                label = 'Herramienta MCP';
                detail = item.server + ' / ' + item.tool;
                break;
            case 'dynamicToolCall':
                label = 'Herramienta';
                detail = item.tool;
                break;
            default:
                return;
        }
        this.publish({
            type: 'activity', item: item.id, label, kind, heading, changes,
            planOutput: kind === 'command' ? detail : undefined,
            detail: detail?.slice(0, 24000), durationMs: item.durationMs, exitCode: item.exitCode,
            outputTruncated: kind === 'command' && typeof detail === 'string' ? detail.length > 24000 : undefined,
            status: !completed ? (item.status || 'inProgress') :
                (Number.isInteger(item.exitCode) && item.exitCode !== 0 ? 'failed' : item.status || 'completed'),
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
            clientInfo: { name: 'ai_core_vscode', title: 'AI-CORE', version: require('../package.json').version },
            capabilities: { experimentalApi: true },
        }).then(() => this.write({ method: 'initialized' }));
        return this.initialization;
    }

    async listModels() {
        try {
            await this.initialize();
            this.modelRequest ??= this.request('model/list', {})
                .finally(() => { this.modelRequest = undefined; });
            const { data } = await this.modelRequest;
            this.models = data;
            return data.map(({ model, displayName, isDefault, defaultReasoningEffort, supportedReasoningEfforts, inputModalities }) => ({
                model, displayName, isDefault, defaultReasoningEffort, supportedReasoningEfforts, inputModalities,
            }));
        } catch {
            if (!this.active && !this.models) this.dispose();
            return [];
        }
    }

    async listThreads(directories) {
        await this.initialize();
        const threads = new Map();
        const normalize = path => process.platform === 'win32' ? resolve(path).toLowerCase() : resolve(path);
        const roots = new Set(directories.map(normalize));
        await Promise.all(directories.map(async cwd => {
            const result = await this.request('thread/list', {
                cwd, limit: 50, sortKey: 'updated_at', sourceKinds: ['cli', 'vscode', 'appServer'],
            });
            for (const thread of result.data ?? []) {
                if (typeof thread.id !== 'string' || typeof thread.cwd !== 'string' || !roots.has(normalize(thread.cwd)) ||
                    thread.ephemeral || thread.status?.type === 'active') continue;
                threads.set(thread.id, {
                    id: thread.id,
                    cwd: thread.cwd,
                    title: (thread.name || thread.preview || 'Conversación de Codex').slice(0, 100),
                    preview: (thread.preview || '').slice(0, 180),
                    createdAt: thread.createdAt * 1000,
                    updatedAt: thread.updatedAt * 1000,
                });
            }
        }));
        return [...threads.values()];
    }

    async readThread(threadId) {
        await this.initialize();
        let turns;
        try {
            const result = await this.request('thread/turns/list', {
                threadId, limit: 30, sortDirection: 'desc', itemsView: 'full',
            });
            turns = (result.data ?? []).slice().reverse();
        } catch {
            const result = await this.request('thread/read', { threadId, includeTurns: true });
            turns = (result.thread?.turns ?? []).slice(-30);
        }
        return turns.flatMap(turn => (turn.items ?? []).flatMap(item => {
            const role = item.type === 'userMessage' ? 'user' : item.type === 'agentMessage' ? 'assistant' : undefined;
            if (!role) return [];
            const content = role === 'user' ? item.content ?? [] : [];
            const text = role === 'user'
                ? content.filter(part => part.type === 'text').map(part => part.text).join('\n')
                : typeof item.text === 'string' ? item.text : '';
            const images = content.filter(part => part.type === 'image').map(part => part.url).filter(isChatImage);
            if (!text.trim() && !images.length) return [];
            const record = { id: item.id, role, text };
            if (images.length) record.images = images;
            return [record];
        }));
    }

    async send(text, images, conversation, model, effort, cwd, permissionMode = 'manual', context, prior, instructions, storedThreadId) {
        if (this.active || this.closed) return;
        if (!this.models && (model || effort || images.length)) {
            this.active = true;
            try { await this.listModels(); } finally { this.active = false; }
        }
        if (model === '@auto') {
            model = automaticModel(this.models ?? [], text, Boolean(images.length));
            effort = undefined;
        }
        const selectedModel = this.models?.find(entry => model ? entry.model === model : entry.isDefault);
        if (this.closed || (model && !selectedModel) ||
            (effort && !selectedModel?.supportedReasoningEfforts?.some(entry => entry.reasoningEffort === effort))) {
            this.publish({ type: 'done', error: 'Revisa la conexión, el modelo y el esfuerzo disponibles en Codex.' });
            return;
        }
        const modes = selectedModel?.inputModalities;
        if (images.length && modes?.length && !modes.includes('image')) {
            this.publish({ type: 'done', error: 'El modelo de Codex seleccionado no admite imágenes.' });
            return;
        }
        this.agentStates = new Map();
        this.turnLimit = undefined;
        this.active = true;
        this.publish({ type: 'sent', text, images, resolvedModel: model });
        try {
            await this.initialize();
            this.threadId = this.threads.get(conversation);
            if (!this.threadId && storedThreadId) {
                const { thread } = await this.request('thread/resume', {
                    threadId: storedThreadId, excludeTurns: true, cwd, ...permissionModes[permissionMode],
                });
                this.threadId = thread.id;
                this.threads.set(conversation, this.threadId);
            }
            const hadThread = !!this.threadId;
            if (!hadThread) {
                this.threadId = await this.startThread(cwd, instructions);
                this.threads.set(conversation, this.threadId);
            }
            const input = images.map(url => ({ type: 'image', url }));
            const message = [!hadThread && prior, context, text].filter(Boolean).join('\n\n');
            if (message) input.unshift({ type: 'text', text: message, text_elements: [] });
            const result = await this.request('turn/start', {
                threadId: this.threadId,
                input,
                ...permissionModes[permissionMode],
                ...(model && selectedModel && { model }),
                ...(selectedModel?.supportedReasoningEfforts?.some(entry => entry.reasoningEffort === effort) && { effort }),
            });
            if (this.active) {
                this.turnId = result.turn.id;
                if (this.stopRequested) await this.interrupt();
            }
        } catch (error) {
            this.finish('No se pudo enviar el mensaje a Codex. Comprueba la conexión.', false, error.limit);
            if (!this.threadId) this.dispose();
        }
    }

    async answerQuestion(turn, text) {
        if (!this.active || !turn || turn !== this.turnId || this.stopRequested ||
            typeof text !== 'string' || !text.trim() || text.length > 20000) return false;
        await this.request('turn/steer', {
            threadId: this.threadId, expectedTurnId: turn,
            input: [{ type: 'text', text, text_elements: [] }],
        });
        return true;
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

    finish(error = '', interrupted = false, limit) {
        if (!this.active) return;
        this.active = false;
        this.turnId = undefined;
        this.stopRequested = false;
        for (const controller of this.interactions.values()) controller.abort();
        this.interactions.clear();
        this.fileChanges.clear();
        const parallelWork = [...this.agentStates.values()].some(status => ['pendingInit', 'running'].includes(status));
        this.publish({ type: 'done', error, interrupted, parallelWork, ...(limit && { limit }) });
    }

    dispose() {
        if (this.closed) return;
        this.closed = true;
        this.finish('Se perdió la conexión con la sesión de Codex.');
        for (const complete of this.pending.values()) complete(true);
        this.pending.clear();
        this.output.close();
        this.child.stdin.destroy();
        this.child.stdout.destroy();
        this.child.kill();
    }
}

module.exports = { CodexChat, permissionModes };
