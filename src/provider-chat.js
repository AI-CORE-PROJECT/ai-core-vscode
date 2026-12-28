const { spawn } = require('node:child_process');
const { createInterface } = require('node:readline');

const claudeModes = new Set(['default', 'plan', 'acceptEdits', 'auto', 'bypassPermissions']);
const claudeModels = ['sonnet', 'opus', 'haiku'].map(model => ({
    model, displayName: model[0].toUpperCase() + model.slice(1),
    supportedReasoningEfforts: ['low', 'medium', 'high'].map(reasoningEffort => ({ reasoningEffort })),
}));

function imageInput(url) {
    const [header, data] = url.split(',', 2);
    return { data, mimeType: header.slice(5, header.indexOf(';')) };
}

function readMessages(child, receive) {
    const output = createInterface({ input: child.stdout });
    output.on('line', line => {
        let message;
        try { message = JSON.parse(line); } catch { return; }
        receive(message);
    });
    return output;
}

class ClaudeChat {
    constructor(executable, publish, requestPermission) {
        this.executable = executable;
        this.requestPermission = requestPermission;
        this.publish = publish;
        this.sessions = new Map();
        this.quotaWindows = new Map();
    }

    async listModels() { return claudeModels; }

    readQuota() {
        return [...this.quotaWindows.values()].filter(window => !window.resetsAt || window.resetsAt > Date.now() / 1000);
    }

    updateQuota(info) {
        const windows = info?.unifiedWindows ?? { [info?.rateLimitType]: info };
        for (const [kind, minutes] of [['five_hour', 300], ['seven_day', 10080]]) {
            const window = windows[kind];
            if (!Number.isFinite(window?.utilization) || window.utilization < 0) continue;
            const reset = window.resetsAt;
            this.quotaWindows.set(kind, {
                kind: kind === 'five_hour' ? 'short' : 'long',
                usedPercent: window.utilization * 100,
                windowDurationMins: minutes,
                resetsAt: Number.isFinite(reset) && reset > 0 ? (reset >= 1e12 ? reset / 1000 : reset) : null,
            });
        }
    }

    async send(text, images, conversation, model, effort, cwd, mode, context, prior, instructions) {
        if (this.active || this.closed) return;
        this.active = true;
        this.publish({ type: 'sent', text, images });
        const session = this.sessions.get(conversation);
        const args = ['-p', '--verbose', '--input-format', 'stream-json', '--output-format', 'stream-json',
            '--include-partial-messages', '--permission-prompt-tool', 'stdio'];
        if (instructions) args.push('--append-system-prompt', instructions);
        if (session) args.push('--resume', session.id);
        if (claudeModels.some(entry => entry.model === model)) args.push('--model', model);
        if (['low', 'medium', 'high'].includes(effort)) args.push('--effort', effort);
        if (claudeModes.has(mode)) args.push('--permission-mode', mode);
        else args.push('--permission-mode', 'default');
        const content = images.map(url => {
            const { data, mimeType } = imageInput(url);
            return { type: 'image', source: { type: 'base64', media_type: mimeType, data } };
        });
        const message = [!session && prior, context, text].filter(Boolean).join('\n\n');
        if (message) content.unshift({ type: 'text', text: message });

        const child = spawn(this.executable, args, {
            cwd: session?.cwd ?? cwd, windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'],
        });
        this.child = child;
        let result;
        let stopped = false;
        let truncated = false;
        let item = 'claude-0';
        let itemIndex = 0;
        const cancellation = new AbortController();
        const output = readMessages(child, message => {
            if (message.type === 'control_request') {
                void this.handlePermission(child, message, cancellation.signal);
                return;
            }
            if (message.type === 'system' && message.subtype === 'init' && typeof message.session_id === 'string') {
                this.sessions.set(conversation, { id: message.session_id, cwd: session?.cwd ?? cwd });
            } else if (message.type === 'rate_limit_event') {
                this.updateQuota(message.rate_limit_info);
                this.publish({ type: 'quota-update' });
            } else if (message.type === 'stream_event') {
                const event = message.event;
                if (event?.delta?.stop_reason === 'max_tokens') truncated = true;
                if (event?.type === 'message_start') item = 'claude-' + ++itemIndex;
                if (event?.delta?.type === 'text_delta') this.publish({ type: 'delta', item, text: event.delta.text });
            } else if (message.type === 'assistant') {
                const blocks = message.message?.content ?? [];
                const response = blocks.filter(block => block.type === 'text').map(block => block.text).join('\n\n');
                if (response) this.publish({ type: 'reply', item, text: response });
                for (const block of blocks.filter(block => block.type === 'tool_use')) {
                    const kind = { Bash: 'command', Edit: 'file', MultiEdit: 'file', Write: 'file', WebSearch: 'search', WebFetch: 'search' }[block.name];
                    const heading = block.input?.command || block.input?.file_path || block.input?.query || block.input?.url;
                    this.publish({ type: 'activity', item: block.id, kind, label: block.name, heading, status: 'inProgress',
                        changes: kind === 'file' && typeof block.input?.file_path === 'string'
                            ? [{ path: block.input.file_path, operation: block.name === 'Write' ? undefined : 'update' }] : undefined });
                }
            } else if (message.type === 'user') {
                for (const block of message.message?.content ?? []) {
                    if (block.type !== 'tool_result') continue;
                    const detail = typeof block.content === 'string' ? block.content : Array.isArray(block.content)
                        ? block.content.filter(item => item.type === 'text').map(item => item.text).join('\n') : '';
                    this.publish({ type: 'activity', item: block.tool_use_id,
                        status: block.is_error ? 'failed' : 'completed', detail: detail.slice(0, 24000),
                        outputTruncated: detail.length > 24000 });
                }
            } else if (message.type === 'result') {
                result = message;
                child.stdin.end();
                if (result.usage || typeof result.total_cost_usd === 'number') this.publish({
                    type: 'usage', input: result.usage?.input_tokens, output: result.usage?.output_tokens,
                    cost: result.total_cost_usd,
                });
            }
        });
        this.cancel = () => { stopped = true; cancellation.abort(); child.kill(); };
        child.stdin.on('error', () => child.kill());
        child.on('error', () => {});
        await new Promise(resolve => {
            child.once('close', resolve);
            child.stdin.write(JSON.stringify({ type: 'user', message: { role: 'user', content } }) + '\n');
        });
        cancellation.abort();
        output.close();
        this.child = undefined;
        this.cancel = undefined;
        this.active = false;
        truncated ||= result?.subtype === 'error_max_turns';
        this.publish({
            type: 'done', interrupted: stopped, cancellationUnconfirmed: stopped, truncated,
            error: stopped || truncated || (result && !result.is_error && result.subtype === 'success')
                ? '' : !result ? 'Se cerró la conexión con Claude Code antes de recibir el resultado.' :
                    'Claude Code no completó la respuesta. Comprueba el CLI, la sesión y los permisos.',
        });
    }

    async handlePermission(child, message, signal) {
        const request = message.request;
        let response = { behavior: 'deny', message: 'Permission denied.' };
        if (request?.subtype === 'can_use_tool') {
            try {
                if (await this.requestPermission(request, signal)) {
                    response = { behavior: 'allow', updatedInput: request.input };
                }
            } catch {}
        }
        if (!signal.aborted && child.stdin.writable) child.stdin.write(JSON.stringify({
            type: 'control_response',
            response: { subtype: 'success', request_id: message.request_id, response },
        }) + '\n');
    }

    interrupt() { this.cancel?.(); }

    dispose() {
        this.closed = true;
        this.interrupt();
    }
}

const copilotApprovalFlags = new Map([
    ['default', []],
    ['assisted', ['--assisted-approval']],
    ['allow-all', ['--allow-all']],
]);

class CopilotChat {
    constructor(executable, cwd, publish, requestPermission, approvalMode = 'default') {
        this.publish = publish;
        this.requestPermission = requestPermission;
        this.sessions = new Map();
        this.pending = new Map();
        this.sequence = 0;
        this.approvalMode = approvalMode;
        this.child = spawn(executable, ['--acp', '--stdio', ...(copilotApprovalFlags.get(approvalMode) ?? [])], {
            cwd, windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'],
        });
        this.output = readMessages(this.child, message => this.receive(message));
        this.child.on('error', () => this.dispose());
        this.child.on('close', () => this.dispose());
        this.child.stdin.on('error', () => this.dispose());
    }

    write(message) {
        if (!this.closed) this.child.stdin.write(JSON.stringify({ jsonrpc: '2.0', ...message }) + '\n');
    }

    request(method, params, timeout = 20000) {
        if (this.closed) return Promise.reject(new Error('Copilot disconnected'));
        const id = ++this.sequence;
        return new Promise((resolve, reject) => {
            const timer = setTimeout(() => {
                this.pending.delete(id);
                reject(new Error('Copilot request timed out'));
            }, timeout);
            this.pending.set(id, (error, result) => {
                clearTimeout(timer);
                if (error) reject(new Error('Copilot request failed'));
                else resolve(result);
            });
            this.write({ id, method, params });
        });
    }

    async permission({ id, params }) {
        let result = { outcome: { outcome: 'cancelled' } };
        const turn = this.turn;
        if (turn && !turn.stopped && turn.sessionId === params?.sessionId) {
            try {
                const optionId = await this.requestPermission(params);
                if (this.turn === turn && !turn.stopped && params.options?.some(option => option.optionId === optionId)) {
                    result = { outcome: { outcome: 'selected', optionId } };
                }
            } catch {}
        }
        this.write({ id, result });
    }

    receive(message) {
        if (message.method && Object.hasOwn(message, 'id')) {
            if (message.method === 'session/request_permission') void this.permission(message);
            else this.write({ id: message.id, error: { code: -32601, message: 'Unsupported client request' } });
        } else if (this.pending.has(message.id)) {
            const complete = this.pending.get(message.id);
            this.pending.delete(message.id);
            complete(message.error, message.result);
        } else if (this.turn?.sessionId && message.method === 'session/update' &&
                   message.params?.sessionId === this.turn.sessionId) {
            const update = message.params.update;
            if (update.sessionUpdate === 'agent_message_chunk' && update.content?.type === 'text') {
                this.publish({ type: 'delta', item: this.turn.item, text: update.content.text });
            } else if (['tool_call', 'tool_call_update'].includes(update.sessionUpdate)) {
                if (update.sessionUpdate === 'tool_call') this.turn.item = 'copilot-' + ++this.turn.sequence;
                const kind = { execute: 'command', edit: 'file', delete: 'file', move: 'file', search: 'search', fetch: 'search' }[update.kind];
                const changes = update.content?.filter(item => item.type === 'diff' && typeof item.path === 'string')
                    .map(item => ({
                        path: item.path, oldText: item.oldText?.slice(0, 12000), newText: item.newText?.slice(0, 12000),
                        truncated: (item.oldText?.length ?? 0) > 12000 || (item.newText?.length ?? 0) > 12000,
                    }));
                const heading = kind === 'command'
                    ? (typeof update.rawInput?.command === 'string' ? update.rawInput.command : undefined)
                    : kind ? update.title : undefined;
                const text = update.content?.filter(item => item.type === 'content' && item.content?.type === 'text')
                    .map(item => item.content.text).filter(value => typeof value === 'string').join('\n');
                this.publish({ type: 'activity', item: update.toolCallId, kind, heading,
                    label: update.title, status: update.status, changes: changes?.length ? changes : undefined,
                    detail: text ? text.slice(0, 24000) : undefined,
                    outputTruncated: text ? text.length > 24000 : undefined });
            } else if (update.sessionUpdate === 'config_option_update') {
                const session = this.turn.session;
                if (session) {
                    session.configOptions = update.configOptions;
                    this.models = this.modelOptions(session).models;
                    this.publish({ type: 'models', models: this.models });
                }
            } else if (update.sessionUpdate === 'usage_update') {
                this.publish({ type: 'usage', used: update.used, size: update.size,
                    cost: update.cost?.currency === 'USD' ? update.cost.amount : undefined });
            }
        }
    }

    async initialize() {
        this.initialization ??= this.request('initialize', { protocolVersion: 1, clientCapabilities: {} });
        const result = await this.initialization;
        if (result.protocolVersion !== 1) throw new Error('Unsupported Copilot ACP version');
        return result.agentCapabilities ?? {};
    }

    async getSession(conversation, cwd) {
        let session = this.sessions.get(conversation);
        if (!session) {
            session = await this.request('session/new', { cwd, mcpServers: [] });
            this.sessions.set(conversation, session);
        }
        return session;
    }

    async listModels() { return this.models ?? []; }

    modelOptions(session) {
        const config = session.configOptions?.find(option => option.category === 'model' && option.type === 'select');
        if (config) {
            const values = config.options.flatMap(option => option.options ?? [option]);
            return { config, models: values.map(option => ({ model: option.value, displayName: option.name })) };
        }
        return { models: (session.models?.availableModels ?? []).map(option => ({
            model: option.modelId, displayName: option.name,
        })) };
    }

    async send(text, images, conversation, model, effort, cwd, mode, context, prior) {
        if (this.active || this.closed) return;
        this.active = true;
        const turn = this.turn = { item: 'copilot-0', sequence: 0 };
        let error = '';
        let truncated = false;
        try {
            const capabilities = await this.initialize();
            if (images.length && !capabilities.promptCapabilities?.image) {
                turn.rejected = true;
                this.publish({ type: 'done', error: 'Esta versión de Copilot ACP no admite imágenes.' });
                return;
            }
            const hadSession = this.sessions.has(conversation);
            const session = await this.getSession(conversation, cwd);
            if (turn.stopped) return;
            turn.sessionId = session.sessionId;
            turn.session = session;
            const { config, models } = this.modelOptions(session);
            this.models = models;
            this.publish({ type: 'models', models });
            if (model && models.some(entry => entry.model === model)) {
                if (config && model !== config.currentValue) {
                    const result = await this.request('session/set_config_option', {
                        sessionId: turn.sessionId, configId: config.id, value: model,
                    });
                    session.configOptions = result.configOptions;
                } else if (!config && model !== session.models?.currentModelId) {
                    await this.request('session/set_model', { sessionId: turn.sessionId, modelId: model });
                    session.models.currentModelId = model;
                }
            }
            if (turn.stopped) return;
            const prompt = images.map(url => ({ type: 'image', ...imageInput(url) }));
            const message = [!hadSession && prior, context, text].filter(Boolean).join('\n\n');
            if (message) prompt.unshift({ type: 'text', text: message });
            this.publish({ type: 'sent', text, images });
            const result = await this.request('session/prompt', { sessionId: turn.sessionId, prompt }, 30 * 60 * 1000);
            truncated = ['max_tokens', 'max_turn_requests'].includes(result.stopReason);
            if (result.stopReason === 'cancelled') turn.stopped = true;
            if (result.stopReason === 'refusal') error = 'Copilot rechazó la solicitud.';
        } catch {
            if (turn.stopped) turn.cancellationUnconfirmed = true;
            else error = this.closed ? 'Se perdió la conexión con Copilot CLI.' :
                'Copilot no completó la solicitud. Comprueba la conexión y la sesión de Copilot CLI.';
            this.dispose();
        } finally {
            this.turn = undefined;
            this.active = false;
            if (!turn.rejected) this.publish({ type: 'done', interrupted: !!turn.stopped,
                cancellationUnconfirmed: turn.cancellationUnconfirmed, truncated, error });
        }
    }

    interrupt() {
        if (this.turn) {
            this.turn.stopped = true;
            if (this.turn.sessionId) this.write({ method: 'session/cancel', params: { sessionId: this.turn.sessionId } });
        }
    }

    dispose() {
        if (this.closed) return;
        this.closed = true;
        for (const complete of this.pending.values()) complete(true);
        this.pending.clear();
        this.output.close();
        this.child.kill();
    }
}

module.exports = { ClaudeChat, CopilotChat, claudeModes, copilotApprovalFlags };
