const { uiText, setLanguage, resolveLanguage } = require('../media/language');
const runAccountCommand = require('node:util').promisify(require('node:child_process').execFile);
const { setTimeout: delay } = require('node:timers/promises');
const vscode = require('vscode');
const { existsSync } = require('node:fs');
const { mkdir, open, realpath, stat } = require('node:fs/promises');
const { homedir } = require('node:os');
const { tmpdir } = require('node:os');
const { basename, extname, isAbsolute, join, relative, resolve, sep } = require('node:path');
const { fileURLToPath } = require('node:url');
const { randomBytes } = require('node:crypto');
const { createInteractions } = require('./interaction');
const { turnNotification, showWindowsToast } = require('./notifications');
const { CodexChat, permissionModes } = require('./codex-chat');
const { codexQuotaWindows, readCodexAccount, readCodexUsage, readClaudeAccount, readCopilotAccount, readCopilotUsage } = require('./accounts');
const { linkPreview, remoteImagePreview } = require('./link-preview');
const { registerFileIcons } = require('./file-icons');
const { loadToolCatalog } = require('./tool-catalog');
const { createExtensionUpdater } = require('./extension-update');
const { createCoreUpdater } = require('./core-update');
const { createPlanChannel, persistPlan } = require('./plan-channel');
const { catalog } = require('./capabilities');
const { ClaudeChat, CopilotChat, claudeModes, copilotApprovalFlags } = require('./provider-chat');
const { Checkpoints, identity } = require('./checkpoints');
const { createWorktree, gitIgnoredFiles, gitTrackedFiles } = require('./worktree');
const { registerTurnReview } = require('./turn-review');

const { isChatImage, packHistory, unpackHistory, recoveryWithinLimit } = require('./chat-history');
const { workspaceHistoryKey, updateWorkspaceIndex, readWorkspaceIndexes, searchWorkspaceIndexes,
    writeHistoryFile, consumeHistoryRequest } = require('./global-history');

const providers = {
    codex: { name: 'Codex', company: 'OpenAI', executable: 'codex', login: ['login'], logout: ['logout'], read: readCodexAccount, readQuota: readCodexUsage },
    claude: { name: 'Claude Code', company: 'Anthropic', executable: 'claude', login: ['auth', 'login'], logout: ['auth', 'logout'], read: readClaudeAccount },
    copilot: { name: 'GitHub Copilot', company: 'GitHub', executable: 'copilot', login: ['login'], logout: [], account: [], read: readCopilotAccount, readQuota: readCopilotUsage },
};

const accountPages = {
    codex: {
        account: 'https://chatgpt.com/#settings/Account',
        plan: 'https://chatgpt.com/pricing/',
        credits: 'https://chatgpt.com/settings/usage',
    },
    claude: {
        account: 'https://claude.ai/settings/account',
        plan: 'https://claude.ai/settings/billing',
        credits: 'https://claude.ai/settings/usage',
    },
    copilot: {
        account: 'https://github.com/settings/copilot/features',
        plan: 'https://github.com/settings/billing',
        credits: 'https://github.com/settings/billing/budgets',
    },
};

const apiAccountPages = {
    codex: {
        account: 'https://platform.openai.com/settings/organization/general',
        credits: 'https://platform.openai.com/settings/organization/billing/overview',
    },
    claude: {
        account: 'https://platform.claude.com/',
        credits: 'https://platform.claude.com/spending/billing',
    },
};

function usesApiBilling(id, profile) {
    return Object.hasOwn(apiAccountPages, id) && /^(?:api[_-]?key|console)$/i.test(profile?.method ?? '');
}

const runtime = require('./provider-runtime');
let storage;
function executableFor(id) {
    const suffix = process.platform === 'win32' ? '.exe' : '';
    const name = providers[id].executable + suffix;
    const configuration = vscode.workspace.getConfiguration('aiCore');
    const customPath = configuration.inspect(id + 'Executable')?.globalValue;
    if (customPath) return customPath;
    if (id === 'codex') {
        const installation = vscode.extensions.getExtension('openai.chatgpt');
        const os = { win32: 'windows', darwin: 'macos', linux: 'linux' }[process.platform];
        const arch = { x64: 'x86_64', arm64: 'aarch64' }[process.arch];
        const bundled = installation && join(installation.extensionPath, 'bin', os + '-' + arch, name);
        if (bundled && existsSync(bundled)) return bundled;
    }
    return runtime.installed(storage, id) ?? name;
}

function workspaceDirectory() {
    const active = vscode.window.activeTextEditor?.document.uri;
    const folders = vscode.workspace.workspaceFolders ?? [];
    const selected = active && vscode.workspace.getWorkspaceFolder(active);
    if (selected?.uri.scheme === 'file') return selected.uri.fsPath;
    return folders.find(folder => folder.uri.scheme === 'file')?.uri.fsPath ?? tmpdir();
}

function fileLink(target) {
    if (typeof target !== 'string' || target.length > 4096 || /[\x00-\x1f]/.test(target)) return;
    const location = /(?::L?(\d+)(?::(\d+))?|#L(\d+))$/i.exec(target);
    let path = location ? target.slice(0, location.index) : target;
    if (/^file:\/\/\/[^/]/i.test(path)) path = fileURLToPath(path);
    else path = decodeURIComponent(path);
    if (process.platform === 'win32') path = path.replace(/^\/([a-z]:[\\/])/i, '$1');
    const drivePath = process.platform === 'win32' && /^[a-z]:[\\/]/i.test(path);
    if (!path || /^[\\/]{2}/.test(path) || /[:\x00-\x1f]/.test(drivePath ? path.slice(2) : path)) return;
    const file = resolve(workspaceDirectory(), path);
    if (/^[\\/]{2}/.test(file)) return;
    return { file, location };
}

const imageTypes = { '.png': 'png', '.jpg': 'jpeg', '.jpeg': 'jpeg', '.gif': 'gif', '.webp': 'webp' };

async function validateFileLinks(targets) {
    if (!vscode.workspace.isTrusted || !Array.isArray(targets)) return [];
    return Promise.all(targets.slice(0, 64).map(async target => {
        try {
            const link = fileLink(target);
            if (!link) return null;
            const info = await stat(link.file);
            if (!info.isFile() && !info.isDirectory()) return null;
            const location = link.location;
            const line = location?.[1] || location?.[3];
            const key = identity(await realpath(link.file));
            return JSON.stringify([key, line, location?.[2] || '1']);
        } catch {
            return null;
        }
    }));
}

async function openFileLink(target) {
    const link = fileLink(target);
    if (!link) throw new Error('Invalid file link');
    const { file, location } = link;
    const info = await stat(file);
    const uri = vscode.Uri.file(file);
    const extension = extname(file).toLowerCase();
    if (info.isDirectory() || (info.isFile() && extension === '.vsix')) {
        await vscode.commands.executeCommand('revealFileInOS', uri);
        return;
    }
    if (!info.isFile()) throw new Error('Unsupported file link');
    if (!location || imageTypes[extension]) {
        await vscode.commands.executeCommand('vscode.open', uri);
        return;
    }
    const document = await vscode.workspace.openTextDocument(uri);
    const options = {};
    if (location) {
        const line = Math.max(0, Math.min(document.lineCount - 1, Number(location[1] || location[3]) - 1));
        const column = Math.max(0, Math.min(document.lineAt(line).text.length, Number(location[2] || 1) - 1));
        const position = new vscode.Position(line, column);
        options.selection = new vscode.Range(position, position);
    }
    await vscode.window.showTextDocument(document, options);
}

async function imagePreview(target) {
    const link = fileLink(target);
    const mime = link && imageTypes[extname(link.file).toLowerCase()];
    if (!mime) return;
    const file = await realpath(link.file);
    for (const { uri } of vscode.workspace.workspaceFolders ?? []) {
        if (uri.scheme !== 'file') continue;
        const path = relative(await realpath(uri.fsPath), file);
        if (isAbsolute(path) || path === '..' || path.startsWith('..' + sep)) continue;
        if (!(await stat(file)).isFile()) return;
        const handle = await open(file, 'r');
        try {
            const info = await handle.stat();
            if (!info.isFile() || info.size === 0 || info.size > 2 * 1024 * 1024) return;
            const data = Buffer.alloc(info.size);
            const { bytesRead } = await handle.read(data);
            return 'data:image/' + mime + ';base64,' + data.subarray(0, bytesRead).toString('base64');
        } finally {
            await handle.close();
        }
    }
}

function readBounded(value, limit) {
    return typeof value === 'string' ? value.replace(/\0/g, '').slice(0, limit) : '';
}

function approvalDefaults(value) {
    return {
        codex: typeof value?.codex === 'string' && Object.hasOwn(permissionModes, value.codex)
            ? value.codex : 'manual',
        claude: claudeModes.has(value?.claude) ? value.claude : 'default',
        copilot: copilotApprovalFlags.has(value?.copilot) ? value.copilot : 'default',
    };
}

async function readFileContext(uri) {
    const openDocument = vscode.workspace.textDocuments.find(doc => doc.uri.toString() === uri.toString());
    if (!openDocument && (await vscode.workspace.fs.stat(uri)).size > 32000) throw new Error('Attachment too large');
    const document = openDocument ?? await vscode.workspace.openTextDocument(uri);
    const text = document.getText();
    if (!text || text.includes('\0') || text.includes('\ufffd') || Buffer.byteLength(text) > 32000) {
        throw new Error('Invalid text attachment');
    }
    return { name: vscode.workspace.asRelativePath(uri), uri: uri.toString(), text };
}

function activate(context) {
    storage = context.globalStorageUri.fsPath;
    function readLanguage() {
        const configured = vscode.workspace.getConfiguration('aiCore').get('interfaceLanguage', 'auto');
        const preference = ['es', 'en', 'zh-CN'].includes(configured) ? configured : 'auto';
        const language = setLanguage(resolveLanguage(preference, vscode.env.language));
        void vscode.commands.executeCommand('setContext', 'aiCore.resolvedLanguage', language);
        return { language, preference };
    }
    let locale = readLanguage();
    let languageView;
    let historyReady = false;
    let pendingResult;
    const targets = new Map(context.workspaceState.get('notificationTargets', []));
    function revealPendingResult() {
        if (!pendingResult || !historyReady || !languageView) return;
        void languageView.postMessage({ type: 'focus-turn', ...pendingResult });
        pendingResult = undefined;
    }
    context.subscriptions.push(vscode.window.registerUriHandler({
        async handleUri(uri) {
            const token = /^\/result\/([a-f0-9]{32})$/.exec(uri.path)?.[1];
            const target = targets.get(token);
            if (!target) return;
            pendingResult = target;
            await vscode.commands.executeCommand('ai-core.chat.focus');
            revealPendingResult();
        },
    }));
    function projectTitle(directory = workspaceDirectory()) {
        return directory === tmpdir() ? vscode.workspace.name || uiText('Espacio de trabajo') : basename(directory);
    }
    function notifyProject(text) {
        return showWindowsToast(projectTitle(), text);
    }
    async function notifyWindows(title, text, thread_id, turn_id) {
        const token = randomBytes(16).toString('hex');
        const uri = await vscode.env.asExternalUri(vscode.Uri.from({
            scheme: vscode.env.uriScheme, authority: context.extension.id, path: '/result/' + token,
        }));
        targets.set(token, { thread_id, turn_id });
        if (targets.size > 64) targets.delete(targets.keys().next().value);
        if (context.workspaceState.get('chatHistorySnapshot')?.persistent) {
            void Promise.resolve(context.workspaceState.update('notificationTargets', [...targets])).catch(() => {});
        }
        return showWindowsToast(title, text, uri.toString());
    }
    context.subscriptions.push(vscode.workspace.onDidChangeConfiguration(event => {
        if (!event.affectsConfiguration('aiCore.interfaceLanguage')) return;
        locale = readLanguage();
        void languageView?.postMessage({ type: 'interface-language', ...locale });
    }));
    const draftKey = path => 'worktreeDraft.' + identity(resolve(path));
    const folders = vscode.workspace.workspaceFolders ?? [];
    const incomingKey = folders.length === 1 && folders[0].uri.scheme === 'file' && draftKey(folders[0].uri.fsPath);
    let incoming = incomingKey && context.globalState.get(incomingKey);
    if (incoming?.expires <= Date.now()) incoming = undefined;
    for (const draft of context.globalState.keys()) {
        if (draft.startsWith('worktreeDraft.') && context.globalState.get(draft)?.expires <= Date.now()) {
            void context.globalState.update(draft, undefined);
        }
    }
    const history = context.workspaceState.get('chatHistorySnapshot');
    const isHistoryEnabled = () => context.workspaceState.get('chatHistorySnapshot')?.persistent ??
        context.workspaceState.get('chatHistoryEnabled', true);
    let historyWrites = Promise.resolve();
    const workspaceUri = vscode.workspace.workspaceFile ?? (folders.length === 1 ? folders[0].uri : undefined);
    const indexedWorkspace = workspaceUri && ['file', 'vscode-remote'].includes(workspaceUri.scheme) && {
        uri: workspaceUri.toString(), name: vscode.workspace.name || basename(workspaceUri.path),
    };
    const indexDirectory = join(context.globalStorageUri.fsPath, 'chat-search');
    const requestDirectory = join(context.globalStorageUri.fsPath, 'chat-open');
    const requestFilename = uri => workspaceHistoryKey(uri) + '.json';
    let pendingHistoryOpen;
    let revealHistoryConversation;
    let indexError = false;
    async function refreshHistoryIndex(entries) {
        if (!indexedWorkspace) return;
        try {
            await updateWorkspaceIndex(indexDirectory, indexedWorkspace, entries);
            indexError = false;
        } catch (error) {
            console.warn('Workspace history index update failed', error.code ?? error.name, error.syscall);
            indexError = true;
        }
    }
    async function receiveHistoryRequest() {
        try {
            const request = await consumeHistoryRequest(join(requestDirectory, requestFilename(indexedWorkspace.uri)));
            if (!request) return;
            pendingHistoryOpen = request;
            await vscode.commands.executeCommand('ai-core.chat.focus');
            await revealHistoryConversation?.();
        } catch {
            void vscode.window.showErrorMessage(uiText('No se pudo abrir la conversación guardada.'));
        }
    }
    if (indexedWorkspace) {
        const requestWatcher = vscode.workspace.createFileSystemWatcher(
            new vscode.RelativePattern(vscode.Uri.file(requestDirectory), requestFilename(indexedWorkspace.uri)));
        context.subscriptions.push(requestWatcher,
            requestWatcher.onDidCreate(() => { if (vscode.window.state.focused) void receiveHistoryRequest(); }),
            requestWatcher.onDidChange(() => { if (vscode.window.state.focused) void receiveHistoryRequest(); }),
            vscode.window.onDidChangeWindowState(state => {
                if (state.focused) void receiveHistoryRequest();
            }));
    }
    async function openIndexedConversation(result) {
        const request = { id: result.id, provider: result.provider, expires: Date.now() + 120000 };
        if (result.workspace.uri === indexedWorkspace?.uri) {
            pendingHistoryOpen = request;
            await vscode.commands.executeCommand('ai-core.chat.focus');
            await revealHistoryConversation?.();
        } else {
            const target = vscode.Uri.parse(result.workspace.uri);
            await vscode.workspace.fs.stat(target);
            await mkdir(requestDirectory, { recursive: true });
            await writeHistoryFile(join(requestDirectory, requestFilename(result.workspace.uri)), request);
            await vscode.commands.executeCommand('vscode.openFolder', target, true);
        }
    }

    async function searchGlobalHistory() {
        const picker = vscode.window.createQuickPick();
        picker.title = uiText('Buscar en el historial global');
        picker.placeholder = uiText('Busca por título, mensaje, espacio de trabajo o proveedor');
        picker.busy = true;
        let indexes = [];
        let hidden = false;
        function updateResults() {
            const date = new Intl.DateTimeFormat(locale.language, { dateStyle: 'medium', timeStyle: 'short' });
            picker.items = searchWorkspaceIndexes(indexes, picker.value).map(result => ({
                label: result.title.replace(/\$\(/g, '\\$('),
                description: [result.workspace.name, providers[result.provider]?.name, result.updatedAt && date.format(result.updatedAt),
                    result.archived && uiText('Archivada')].filter(Boolean).join(' · '),
                detail: vscode.Uri.parse(result.workspace.uri).fsPath,
                alwaysShow: true,
                result,
            }));
        }
        picker.onDidChangeValue(updateResults);
        picker.onDidHide(() => { hidden = true; picker.dispose(); });
        picker.onDidAccept(async () => {
            const result = picker.selectedItems[0]?.result;
            if (!result) return;
            picker.hide();
            try {
                await openIndexedConversation(result);
            } catch {
                void vscode.window.showErrorMessage(uiText('No se pudo abrir la conversación guardada.'));
            }
        });
        picker.show();
        try {
            await historyWrites;
            indexes = await readWorkspaceIndexes(indexDirectory);
            if (!hidden) {
                updateResults();
                if (indexError) picker.placeholder = uiText('No se pudo actualizar el índice de este espacio de trabajo.');
                else if (!indexes.length) picker.placeholder = uiText('Todavía no hay conversaciones guardadas para buscar.');
            }
        } catch {
            if (!hidden) picker.hide();
            void vscode.window.showErrorMessage(uiText('No se pudo leer el historial global.'));
        } finally {
            if (!hidden) picker.busy = false;
        }
    }
    context.subscriptions.push(vscode.commands.registerCommand('aiCore.searchGlobalHistory', searchGlobalHistory));
    if (Array.isArray(history?.checkpoints)) {
        const checkpoints = history.checkpoints.filter(row => row?.[1]?.expires > Date.now());
        if (checkpoints.length !== history.checkpoints.length) {
            historyWrites = Promise.resolve(context.workspaceState.update('chatHistorySnapshot', { ...history, checkpoints }))
                .catch(() => notifyProject(uiText('No se pudieron eliminar las capturas caducadas.')));
        }
    }
    historyWrites = historyWrites.then(() => refreshHistoryIndex(isHistoryEnabled()
        ? history?.entries ?? context.workspaceState.get('chatHistory', []) : []));
    const toolCatalog = loadToolCatalog(join(homedir(), '.ai-core')).catch(() => []);
    const extensionUpdater = createExtensionUpdater(vscode, context.extensionPath);
    const coreUpdater = createCoreUpdater(join(homedir(), '.ai-core'));
    const reviewTurnFiles = registerTurnReview(vscode, context, openFileLink, notifyProject);
    let selected = incoming?.provider ?? context.globalState.get('activeProvider', 'codex');
    if (!Object.hasOwn(providers, selected)) selected = 'codex';
    const accountTerminals = new Map();
    const preparingAccounts = new Set();
    const pendingFiles = new Map();
    let deliverFile;
    context.subscriptions.push(
        ...['en', 'zh-CN'].map(language => vscode.commands.registerCommand('aiCore.addFileToChat.' + language,
            resource => vscode.commands.executeCommand('aiCore.addFileToChat', resource))),
        vscode.commands.registerCommand('aiCore.addFileToChat', async resource => {
            const uri = resource instanceof vscode.Uri ? resource : vscode.window.activeTextEditor?.document.uri;
            if (!vscode.workspace.isTrusted || !uri || !['file', 'vscode-remote', 'untitled'].includes(uri.scheme)) return;
            try {
                const file = await readFileContext(uri);
                if (deliverFile) await deliverFile(file);
                else {
                    if (pendingFiles.size >= 3 && !pendingFiles.has(file.uri)) {
                        void notifyProject(uiText('Adjunta hasta tres archivos o selecciones.'));
                        return;
                    }
                    pendingFiles.set(file.uri, file);
                }
                await vscode.commands.executeCommand('ai-core.chat.focus');
            } catch {
                void notifyProject(uiText('El archivo debe contener texto legible y ocupar hasta 32 KB.'));
            }
        }),
        vscode.window.onDidCloseTerminal(terminal => {
            for (const [id, session] of accountTerminals) {
                if (session.terminal !== terminal) continue;
                accountTerminals.delete(id);
                void session.refresh();
                break;
            }
        }),
        vscode.window.registerWebviewViewProvider('ai-core.chat', {
            resolveWebviewView(view) {
                const media = vscode.Uri.joinPath(context.extensionUri, 'media');
                const nonce = randomBytes(18).toString('base64');
                const css = view.webview.asWebviewUri(vscode.Uri.joinPath(media, 'chat.css'));
                const script = view.webview.asWebviewUri(vscode.Uri.joinPath(media, 'chat.js'));
                const logo = view.webview.asWebviewUri(vscode.Uri.joinPath(media, 'ai-core.svg'));
                const mathScript = vscode.Uri.file(require.resolve('katex/dist/katex.min.js'));
                view.webview.options = {
                    enableScripts: true,
                    localResourceRoots: [media, vscode.Uri.joinPath(mathScript, '..')],
                };

                const fileIcons = registerFileIcons(vscode, view.webview);
                const revisions = new Map();
                const profiles = new Map();
                let disposed = false;
                const quotaChecks = new Map();
                const quotaSnapshots = new Map();
                let activeTurn;
                let preparing;
                let baseline;
                const saved = context.workspaceState.get('chatHistorySnapshot');
                const checkpoints = new Checkpoints(saved?.persistent ? saved.checkpoints : []);
                let revertingFiles = false;
                let requestedTurnDirectory;
                let requestedTrackedFiles;
                let completionTimer;
                let storedCodexThreads = new Map();
                const chats = new Map();
                const planChannels = new Map();
                let requestedChatId;
                function onDirectPlan(plan, owner) {
                    if (disposed || owner !== activeTurn || !vscode.workspace.isTrusted) return;
                    publish(plan);
                    // Commit independently of Webview rendering, using the same ordered history writer.
                    if (!owner.chatId || !isHistoryEnabled()) return;
                    historyWrites = historyWrites.then(() => persistPlan(context.workspaceState, owner.chatId, plan))
                        .catch(() => publish({ type: 'plan-save-error', error: uiText('No se pudo guardar el historial local.') }));
                }
                const preferenceKey = id => 'modelPreference.' + id;
                const publish = event => {
                    if (typeof event.error === 'string') event = { ...event, error: uiText(event.error) };
                    if (event.type === 'models') {
                        event.preference = context.globalState.get(preferenceKey(event.provider));
                    }
                    if (!disposed) void view.webview.postMessage(event);
                };
                const interactions = createInteractions(publish);
                const fileWatcher = vscode.workspace.createFileSystemWatcher('**/*');
                function changeKey(directory, path) {
                    const key = resolve(directory, path).replace(/\\/g, '/');
                    return process.platform === 'win32' ? key.toLowerCase() : key;
                }
                function displayChangePath(directory, path) {
                    const uri = vscode.Uri.file(resolve(directory, path));
                    return vscode.workspace.getWorkspaceFolder(uri) ? vscode.workspace.asRelativePath(uri) : path;
                }
                async function reportObservedChange(uri, operation) {
                    const turn = activeTurn;
                    if (!turn || disposed || uri.scheme !== 'file' || !vscode.workspace.getWorkspaceFolder(uri) ||
                        /(?:^|[\\/])(?:\.git|node_modules)(?:[\\/]|$)/i.test(uri.fsPath)) return;
                    const key = changeKey(turn.directory, uri.fsPath);
                    if (!turn.trackedFiles.has(key)) return;
                    if (operation !== 'delete' && !(await stat(uri.fsPath).catch(() => undefined))?.isFile()) return;
                    if (disposed || activeTurn !== turn) return;
                    if (turn.observed.size >= 1000 && !turn.observed.has(key)) return;
                    const previous = turn.observed.get(key);
                    if (previous === 'add' && operation === 'update') operation = 'add';
                    turn.observed.set(key, operation);
                    publish({
                        type: 'activity', item: 'observed:' + key, kind: 'file', status: 'completed',
                        label: uiText('Cambio observado en el espacio de trabajo'),
                        changes: [{ path: uri.fsPath, displayPath: vscode.workspace.asRelativePath(uri), key, operation, observed: true }],
                    });
                }
                const fileEvents = [
                    vscode.workspace.onDidChangeTextDocument(({ document }) => {
                        if (document.isDirty) baseline?.touched.add(identity(document.uri.fsPath));
                    }),
                    fileWatcher.onDidCreate(uri => reportObservedChange(uri, 'add')),
                    fileWatcher.onDidChange(uri => reportObservedChange(uri, 'update')),
                    fileWatcher.onDidDelete(uri => reportObservedChange(uri, 'delete')),
                ];
                function finishTurn(id, event) {
                    if (!activeTurn) return event;
                    const durationMs = event.durationMs ?? Date.now() - activeTurn.startedAt;
                    planChannels.get(id)?.stop();
                    activeTurn = undefined;
                    return { ...event, durationMs };
                }
                function currentChat(id = selected, mode) {
                    let chat = chats.get(id);
                    const copilotApproval = id === 'copilot' ?
                        mode ?? approvalDefaults(context.globalState.get('approvalDefaults')).copilot : undefined;
                    if (chat && !chat.closed) {
                        if (id !== 'copilot' || chat.active || chat.approvalMode === copilotApproval) return chat;
                        chat.dispose();
                    }
                    const executable = executableFor(id);
                    const cwd = workspaceDirectory();
                    const notify = event => {
                        if (selected !== id) return;
                        if (event.type === 'models') {
                            publish(catalog(id, event.models, chat.capabilities));
                            return;
                        }
                        if (event.type === 'quota-update') {
                            if (!ready(id) || profiles.get(id)?.method === 'apiKey') return;
                            if (id === 'claude') {
                                const windows = chats.get(id)?.readQuota() ?? [];
                                quotaChecks.delete(id);
                                publishQuota(id, { status: windows.length ? 'ready' : 'unavailable', windows });
                            } else if (id === 'codex' && (!event.limits.limitId || event.limits.limitId === 'codex')) {
                                const updates = codexQuotaWindows(event.limits);
                                if (!updates.length) return;
                                const previous = quotaSnapshots.get(id);
                                const windows = new Map((previous?.windows ?? []).map(row => [row.kind, row]));
                                for (const row of updates) {
                                    const old = windows.get(row.kind);
                                    windows.set(row.kind, row.kind === 'extra' && row.available === old?.available
                                        ? { ...row, balance: row.balance ?? old.balance } : row);
                                }
                                quotaChecks.delete(id);
                                publishQuota(id, { ...previous, status: 'ready', windows: [...windows.values()] });
                            }
                            return;
                        }
                        if (event.type === 'sent') activeTurn = {
                            chatId: requestedChatId,
                            startedAt: Date.now(), approvals: 0, observed: new Map(), confirmed: new Map(), tools: new Map(),
                            directory: requestedTurnDirectory ?? cwd,
                            trackedFiles: requestedTrackedFiles ?? new Set(),
                        };
                        if (event.type === 'sent') planChannels.get(id)?.start(activeTurn);
                        if (event.type === 'done') interactions.cancel();
                        if (event.type === 'done' && activeTurn) {
                            if (completionTimer !== undefined) return;
                            const completedTurn = activeTurn;
                            const finishedAt = Date.now();
                            completionTimer = setTimeout(async () => {
                                completionTimer = undefined;
                                if (disposed || activeTurn !== completedTurn) return;
                                for (const [key, operation] of completedTurn.observed) {
                                    if (!completedTurn.confirmed.has(key)) completedTurn.confirmed.set(key, { path: key, observed: true, operation });
                                }
                                const snapshots = await checkpoints.finish(baseline, completedTurn.confirmed).catch(() => ({}));
                                baseline = undefined;
                                if (disposed || activeTurn !== completedTurn) return;
                                publish(finishTurn(id, { ...event, snapshots, durationMs: finishedAt - completedTurn.startedAt }));
                                void refreshQuota();
                            }, 350);
                            return;
                        }
                        if (activeTurn && Array.isArray(event.changes)) event = {
                            ...event, changes: event.changes.map(change => ({
                                ...change, key: changeKey(activeTurn.directory, change.path),
                                displayPath: displayChangePath(activeTurn.directory, change.path),
                                resolvedPath: resolve(activeTurn.directory, change.path),
                            })).filter(change => activeTurn.trackedFiles.has(change.key)),
                        };
                        if (activeTurn && event.type === 'activity') {
                            if (event.changes) activeTurn.tools.set(event.item, event.changes);
                            if (event.status === 'completed') {
                                for (const change of activeTurn.tools.get(event.item) ?? []) {
                                    activeTurn.confirmed.set(change.key, change);
                                }
                            }
                        }
                        publish(event);
                        if (event.type === 'done') {
                            baseline = undefined;
                            void refreshQuota();
                        }
                    };
                    const trackApproval = (handler, kind = () => 'approval') => async (...args) => {
                        const turn = activeTurn;
                        const key = kind(...args);
                        if (!turn || disposed || turn.stopping) return undefined;
                        if (!key) return handler(...args);
                        turn.approvals++;
                        const request = typeof args[0] === 'string' ? args[1] : args[0];
                        const item = request?.itemId ?? request?.toolCall?.toolCallId ?? request?.tool_use_id;
                        publish({
                            type: 'turn-waiting', waiting: true, kind: key, item,
                            scope: [request?.reason, request?.cwd, request?.networkApprovalContext?.host]
                                .filter(value => typeof value === 'string').join('\n').slice(0, 4000),
                        });
                        try {
                            return await handler(...args);
                        } finally {
                            if (--turn.approvals === 0 && activeTurn === turn) publish({ type: 'turn-waiting', waiting: false });
                        }
                    };
                    planChannels.get(id)?.dispose();
                    const channel = createPlanChannel(onDirectPlan);
                    planChannels.set(id, channel);
                    if (id === 'codex') chat = new CodexChat(executable, cwd, notify, trackApproval(interactions.codex, method =>
                        method === 'item/tool/requestUserInput' ? 'input' : method.endsWith('/requestApproval') ? 'approval' : null), channel.env);
                    else if (id === 'claude') chat = new ClaudeChat(executable, notify, trackApproval(interactions.claude, request => request.tool_name === 'AskUserQuestion' ? 'input' : 'approval'), cwd, channel.env);
                    else chat = new CopilotChat(executable, cwd, notify, trackApproval(interactions.copilot), copilotApproval,
                        trackApproval(interactions.copilotQuestion, () => 'input'), channel.env);
                    chats.set(id, chat);
                    return chat;
                }
                const ready = (id = selected) => profiles.get(id)?.status === 'connected' ||
                    (id === 'copilot' && profiles.get(id)?.status === 'manual');

                async function readQuota(id) {
                    const profile = profiles.get(id);
                    if (profile?.status === 'signedOut') return { status: 'signedOut', windows: [] };
                    if (!ready(id) || profile?.method === 'apiKey') return { status: 'unavailable', windows: [] };
                    try {
                        const quota = id === 'claude' ? { windows: chats.get(id)?.readQuota() ?? [] } :
                            await providers[id].readQuota(executableFor(id));
                        return { ...quota, status: quota.windows.length ? 'ready' : 'unavailable' };
                    } catch {
                        return { status: 'error', windows: [] };
                    }
                }

                async function refreshQuota(id = selected) {
                    if (disposed || !profiles.has(id)) return;
                    const revision = revisions.get(id);
                    let check = quotaChecks.get(id);
                    if (!check || check.revision !== revision) {
                        check = { revision, result: readQuota(id) };
                        quotaChecks.set(id, check);
                    }
                    const result = await check.result;
                    if (disposed || revisions.get(id) !== revision || quotaChecks.get(id) !== check) return;
                    quotaChecks.delete(id);
                    publishQuota(id, result);
                }

                function publishQuota(id, result) {
                    if (result.status === 'ready') quotaSnapshots.set(id, result);
                    if (result.status === 'error' && quotaSnapshots.has(id)) {
                        result = { ...quotaSnapshots.get(id), status: 'error' };
                    }
                    publish({
                        type: 'account-quota', provider: id, active: id === selected, name: providers[id].name, ...result,
                        claudeNativeUsage: id === 'claude' && profiles.get(id)?.status === 'connected',
                    });
                }

                const quotaPoll = setInterval(() => {
                    if (view.visible && selected !== 'claude' && ready() && !accountTerminals.has(selected)) {
                        void refreshQuota();
                    }
                }, 30000);

                async function refresh(id = selected, preview = false) {
                    if (disposed) return;
                    const revision = (revisions.get(id) ?? 0) + 1;
                    revisions.set(id, revision);
                    const provider = providers[id];
                    const state = { provider: id, name: provider.name, company: provider.company,
                        capabilities: catalog(id, [], chats.get(id)?.capabilities).capabilities };
                    const updateProfile = profile => publish({ ...state, ...profile, apiBilling: usesApiBilling(id, profile),
                        type: !preview && id === selected ? 'account-profile' : 'account-preview' });
                    if (!preview) {
                        profiles.delete(id);
                        quotaSnapshots.delete(id);
                    }
                    updateProfile({ status: 'loading' });
                    let profile;
                    try {
                        profile = provider.read ? await provider.read(executableFor(id)) : { status: 'manual' };
                    } catch (error) {
                        profile = { status: error.code === 'ENOENT' ? 'missing' : 'error' };
                    }
                    if (disposed || revisions.get(id) !== revision) return;
                    profiles.set(id, profile);
                    updateProfile(profile);
                    void refreshQuota(id);
                }

                revealHistoryConversation = async () => {
                    if (!pendingHistoryOpen || !historyReady || disposed) return;
                    const { id, provider, expires } = pendingHistoryOpen;
                    pendingHistoryOpen = undefined;
                    if (expires <= Date.now()) return;
                    const stored = context.workspaceState.get('chatHistorySnapshot')?.entries ??
                        context.workspaceState.get('chatHistory', []);
                    if (!isHistoryEnabled() || !Object.hasOwn(providers, provider) ||
                        !stored.some(([entryId, entry]) => entryId === id && entry.provider === provider)) {
                        void vscode.window.showWarningMessage(uiText('La conversación guardada ya no está disponible.'));
                        return;
                    }
                    if (preparing || activeTurn || chats.get(selected)?.active) {
                        void vscode.window.showInformationMessage(uiText('Espera a que termine el turno actual para abrir otra conversación.'));
                        return;
                    }
                    if (selected !== provider) {
                        selected = provider;
                        await refresh();
                    }
                    publish({ type: 'global-history-open', id });
                };

                const unreadTurns = new Map();
                let notificationTurn;
                function refreshTurnBadge() {
                    const pending = [...unreadTurns.values()];
                    const approval = pending.some(item => item.status === 'needs_approval');
                    const label = approval ? uiText('Requiere aprobación') :
                        pending.some(item => item.status === 'needs_input') ? uiText('Esperando tu respuesta') :
                        uiText('Completado');
                    view.badge = pending.length ? { value: pending.length, tooltip: label } : undefined;
                    const showTitle = vscode.workspace.getConfiguration('aiCore').get('turnStatusInTitle', false);
                    view.description = showTitle && pending.length ? label : undefined;
                }
                const titleSettings = vscode.workspace.onDidChangeConfiguration(event => {
                    if (event.affectsConfiguration('aiCore')) refreshTurnBadge();
                });
                view.onDidDispose(() => titleSettings.dispose());
                let activePreviews = 0;
                let coreUpdatePending = false;
                let checking;
                async function checkCoreUpdate() {
                    if (coreUpdatePending) return;
                    if (checking) return checking;
                    checking = Promise.all([coreUpdater.check(), extensionUpdater.check()])
                        .then(results => publish({ type: 'core-update', available: results.some(Boolean) }))
                        .finally(() => { checking = undefined; });
                    return checking;
                }
                const coreUpdatePoll = setInterval(() => {
                    if (view.visible) void checkCoreUpdate();
                }, 15 * 60 * 1000);
                const speechRoot = join(context.globalStorageUri.fsPath, 'whisper');
                let preparingSpeech = false;
                async function prepareSpeech(quality) {
                    if (preparingSpeech) return;
                    preparingSpeech = true;
                    try {
                        const accept = uiText('Descargar');
                        const answer = await vscode.window.showInformationMessage(
                            uiText('¿Descargar Whisper y el modelo local? Requiere Python 3.13.') + ' (' + quality + ')',
                            { modal: true }, accept);
                        if (answer !== accept) return;
                        const python = await vscode.window.withProgress({
                            location: vscode.ProgressLocation.Notification, title: uiText('Preparando Whisper local…')
                        }, () => dictation.prepare(speechRoot, quality));
                        await context.globalState.update('whisper.' + quality, python);
                        vscode.window.showInformationMessage(uiText('Whisper listo. Pulsa el micrófono para dictar.'));
                    } catch {
                        vscode.window.showErrorMessage(uiText('No se pudo preparar Whisper. Comprueba Python 3.13 y la conexión.'));
                    } finally { preparingSpeech = false; }
                }
                let microphone;
                function cancelDictation() {
                    microphone?.kill();
                    microphone = undefined;
                }
                const messages = view.webview.onDidReceiveMessage(async message => {
                    if (message?.type === 'microphones' && process.platform === 'win32' && !vscode.env.remoteName) {
                        const devices = await require('./dictation').devices();
                        publish({ type: 'microphones', devices, selected: context.globalState.get('microphone', '') });
                        return;
                    }
                    if (message?.type === 'prepare-whisper' && process.platform === 'win32' && !vscode.env.remoteName) {
                        try {
                            await prepareSpeech(dictation.preferences(message.settings).quality);
                        } finally {
                            publish({ type: 'whisper-setup-ended' });
                        }
                        return;
                    }
                    if (message?.type === 'save-dictation') {
                        const speech = dictation.preferences(message.settings);
                        await context.globalState.update('dictation', speech);
                        if (speech.engine === 'whisper' && !context.globalState.get('whisper.' + speech.quality)) {
                            await prepareSpeech(speech.quality);
                        }
                        return;
                    }
                    if (message?.type === 'save-microphone-key') {
                        if (message.key === '' || microphoneKeys.includes(message.key)) {
                            await context.globalState.update('microphoneKey', message.key);
                        }
                        return;
                    }
                    if (message?.type === 'save-microphone' && typeof message.id === 'string') {
                        await context.globalState.update('microphone', message.id);
                        return;
                    }
                    if (message?.type === 'stop-dictation') {
                        microphone?.stop();
                        return;
                    }
                    if (message?.type === 'dictate') {
                        cancelDictation();
                        if (process.platform !== "win32" || vscode.env.remoteName ||
                            !view.visible || !Number.isSafeInteger(message.request)) return;
                        const speech = dictation.preferences(context.globalState.get('dictation'));
                        const python = context.globalState.get('whisper.' + speech.quality);
                        if (speech.engine === 'whisper' && (!python || !existsSync(python) || !existsSync(speechRoot))) {
                            publish({ type: 'dictation', request: message.request, status: 'cancelled' });
                            await prepareSpeech(speech.quality);
                            return;
                        }
                        const child = dictation.listen((status, text) => {
                            if (microphone !== child) return;
                            if (status === 'finished' || status === 'error') microphone = undefined;
                            publish({ type: 'dictation', request: message.request, status, text });
                        }, context.globalState.get('microphone', ''), speech.engine === 'whisper'
                            ? { ...speech, python, root: speechRoot } : undefined);
                        microphone = child;
                        return;
                    }
                    const chat = chats.get(selected);
                    if (message?.type === 'check-core-update') {
                        await checkCoreUpdate();
                        return;
                    }
                    if (message?.type === 'update-core' && !coreUpdatePending) {
                        coreUpdatePending = true;
                        await checking;
                        publish({ type: 'core-update', busy: true });
                        const [result, extension] = await Promise.all([coreUpdater.update({ fromButton: true }), extensionUpdater.update()]);
                        coreUpdatePending = false;
                        const available = extension === 'failed' || ['dirty', 'diverged', 'failed'].includes(result);
                        publish({ type: 'core-update', available });
                        if (extension === 'updated') {
                            void vscode.window.showInformationMessage(uiText('Actualización de la extensión completada. Vuelve a abrir VS Code o recarga la ventana para ver los cambios.'));
                        } else if (extension === 'failed') {
                            void vscode.window.showWarningMessage(uiText('No se pudo instalar o verificar la extensión. Revisa Git, Node.js, npm y el acceso al repositorio.'));
                        }
                        if (result === 'updated') {
                            void vscode.window.showInformationMessage(uiText('AI-CORE actualizado.'));
                        } else if (result === 'dirty') {
                            void vscode.window.showWarningMessage(uiText('Guarda o aparta los cambios locales de AI-CORE antes de actualizar.'));
                        } else if (result === 'diverged') {
                            void vscode.window.showWarningMessage(uiText('La rama local de AI-CORE ha divergido de la remota. Revísala en Git antes de actualizar.'));
                        } else if (result === 'failed') {
                            void vscode.window.showWarningMessage(uiText('No se pudo actualizar AI-CORE. Comprueba la conexión y el estado del repositorio.'));
                        } else if (result === 'unavailable') {
                            void vscode.window.showWarningMessage(uiText('La configuración de actualización de AI-CORE ha cambiado.'));
                        }
                        return;
                    }
                    if (['turn.started', 'turn.waiting', 'turn.completed', 'turn.acknowledged'].includes(message?.type)) {
                        const { thread_id, turn_id } = message;
                        if (typeof thread_id !== 'string' || typeof turn_id !== 'string') return;
                        if (message.type === 'turn.started') {
                            notificationTurn = { thread_id, turn_id, title: projectTitle(activeTurn?.directory) };
                        }
                        const title = notificationTurn?.title;
                        if (message.type === 'turn.completed' || message.type === 'turn.waiting') {
                            if (notificationTurn?.thread_id !== thread_id || notificationTurn.turn_id !== turn_id) return;
                            if (message.type === 'turn.completed') notificationTurn = undefined;
                        }
                        if ((message.type === 'turn.completed' || message.type === 'turn.waiting') &&
                            (!message.focused || !view.visible || !vscode.window.state.focused)) {
                            unreadTurns.set(thread_id, { turn_id, status: message.status });
                        } else if (message.type === 'turn.started' || unreadTurns.get(thread_id)?.turn_id === turn_id) {
                            unreadTurns.delete(thread_id);
                        }
                        refreshTurnBadge();
                        if (message.type === 'turn.completed' && process.platform === 'win32') {
                            const mode = vscode.workspace.getConfiguration('aiCore').get('turnNotifications', 'always');
                            const focused = message.chatFocused && view.visible && vscode.window.state.focused;
                            const notice = turnNotification(mode, message, focused);
                            if (notice) {
                                void notifyWindows(title, notice.text, thread_id, turn_id).catch(() => {});
                            }
                        }
                        return;
                    }
                    if (message?.type === 'async-answer') {
                        const ok = selected === 'codex' && chat?.active && activeTurn && !activeTurn.stopping &&
                            await chat.answerQuestion(message.turn, message.text).catch(() => false);
                        publish({ type: 'async-answer-result', id: message.id, ok: !!ok });
                    } else if (message?.type === 'interaction-answer') {
                        if (activeTurn && !activeTurn.stopping) interactions.answer(message);
                    } else if (message?.type === 'save-model-preference') {
                        const { provider, model, effort } = message;
                        if (provider !== selected || typeof model !== 'string' || model.length > 512 ||
                            typeof effort !== 'string' || effort.length > 128) return;
                        try {
                            await context.globalState.update(preferenceKey(provider), { model, effort });
                        } catch {
                            if (selected === provider) publish({ type: 'notice',
                                text: uiText('No se pudo guardar el modelo y el esfuerzo para la próxima sesión.') });
                        }
                    } else if (message?.type === 'choose-agent' && !activeTurn && !preparing) {
                        const choices = Object.entries(providers).filter(([id]) => id !== (message.switchProvider === true ? message.from : selected))
                            .map(([id, agent]) => ({ label: agent.name, id }));
                        const choice = await vscode.window.showQuickPick(choices, { title: uiText(message.switchProvider === true ? 'Cambiar de proveedor' : 'Continuar con otro agente') });
                        if (!choice) return;
                        if (message.switchProvider === true) {
                            await refresh(choice.id, true);
                            if (disposed || activeTurn || preparing) return;
                            if (!ready(choice.id)) {
                                void notifyProject(uiText('Configura la cuenta del proveedor elegido antes de cambiar.'));
                                return;
                            }
                        }
                        publish({ type: 'agent-chosen', provider: choice.id, source: message.source,
                            switchProvider: message.switchProvider === true });
                    } else if (message?.type === 'open-worktree' && vscode.workspace.isTrusted) {
                        const folder = vscode.workspace.getWorkspaceFolder(vscode.Uri.file(workspaceDirectory()));
                        if (!folder || folder.uri.scheme !== 'file') {
                            void notifyProject(uiText('Abre una carpeta local con un repositorio Git.'));
                            return;
                        }
                        const provider = Object.hasOwn(providers, message.provider) ? message.provider : selected;
                        let directory;
                        try {
                            directory = await createWorktree(folder.uri.fsPath, async (branch, target, commit) => {
                                const action = uiText('Crear y abrir');
                                const answer = await vscode.window.showInformationMessage(uiText('Crear worktree de Git'), {
                                    modal: true, detail: branch + ' · ' + commit.slice(0, 8) + '\n' + target +
                                        uiText('\n\nSe abrirá el último commit en otra ventana con un resumen editable. Los cambios sin confirmar quedan en la carpeta actual.'),
                                }, action);
                                return answer === action && vscode.workspace.isTrusted && !disposed;
                            });
                            if (!directory) return;
                            await context.globalState.update(draftKey(directory), {
                                provider, text: readBounded(message.text, 20000), expires: Date.now() + 600000,
                            });
                            await vscode.commands.executeCommand('vscode.openFolder', vscode.Uri.file(directory), true);
                        } catch {
                            void notifyProject(directory ? uiText('Abre el worktree creado en ') + directory :
                                uiText('No se pudo crear el worktree. Comprueba Git, el último commit y los permisos de la carpeta.'));
                        }
                    } else if (message?.type === 'select' && Object.hasOwn(providers, message.provider)) {
                        if (preparing || activeTurn || chat?.active) return;
                        selected = message.provider;
                        await context.globalState.update('activeProvider', selected);
                        await refresh();
                    } else if (message?.type === 'approval-settings') {
                        publish({ type: 'approval-settings', defaults: approvalDefaults(context.globalState.get('approvalDefaults')) });
                    } else if (message?.type === 'save-approval-settings') {
                        try {
                            await context.globalState.update('approvalDefaults', approvalDefaults(message.defaults));
                        } catch {
                            void notifyProject(uiText('No se pudieron guardar los permisos predeterminados de AI-CORE.'));
                        }
                        publish({ type: 'approval-settings', defaults: approvalDefaults(context.globalState.get('approvalDefaults')) });
                    } else if (message?.type === 'save-language' && ['auto', 'es', 'en', 'zh-CN'].includes(message.language)) {
                        try {
                            await vscode.workspace.getConfiguration('aiCore').update('interfaceLanguage', message.language,
                                vscode.ConfigurationTarget.Global);
                        } catch {
                            void notifyProject(uiText('No se pudo guardar el idioma.'));
                        }
                    } else if (message?.type === 'notification-settings') {
                        const mode = vscode.workspace.getConfiguration('aiCore').get('turnNotifications', 'always');
                        publish({ type: 'notification-settings', mode });
                    } else if (message?.type === 'save-notification-settings' && ['always', 'background', 'important', 'off'].includes(message.mode)) {
                        try {
                            await vscode.workspace.getConfiguration('aiCore').update('turnNotifications', message.mode, vscode.ConfigurationTarget.Global);
                        } catch {
                            void notifyProject(uiText('No se pudo guardar la preferencia de notificaciones de AI-CORE.'));
                        }
                    } else if (message?.type === 'account-quota') {
                        await refreshQuota();
                    } else if (message?.type === 'open-account-page') {
                        const { provider: id, page } = message;
                        if (!Object.hasOwn(accountPages, id)) return;
                        const pages = usesApiBilling(id, profiles.get(id)) ? apiAccountPages[id] : accountPages[id];
                        if (!Object.hasOwn(pages, page)) return;
                        try {
                            if (await vscode.env.openExternal(vscode.Uri.parse(pages[page]))) return;
                        } catch {
                            // Report handlers that reject the browser request.
                        }
                        void notifyProject(uiText('No se pudo abrir la p\u00e1gina de la cuenta en el navegador.'));
                    } else if (message?.type === 'account-preview' && Object.hasOwn(providers, message.provider)) {
                        if (message.provider === selected) return;
                        await refresh(message.provider, true);
                    } else if (message?.type === 'claude-native-usage' && message.provider === 'claude' && profiles.get('claude')?.status === 'connected') {
                        const terminal = vscode.window.createTerminal({
                            name: 'AI-CORE - Uso de Claude Code', shellPath: executableFor('claude'), cwd: homedir(),
                        });
                        terminal.show();
                        void notifyProject(uiText('Escribe /usage en Claude Code para consultar la cuota.'));
                    } else if (message?.type === 'send') {
                        if (preparing || activeTurn || chat?.active) return;
                        if (revertingFiles) {
                            publish({ type: 'done', error: uiText('Espera a que termine la confirmación de la reversión.') });
                            return;
                        }
                        if (!ready() || accountTerminals.has(selected)) {
                            publish({ type: 'done', error: uiText('Conecta el proveedor desde Ajustes y termina la acci\u00f3n de cuenta abierta.') });
                            return;
                        }
                        if (message.storedThreadId !== undefined &&
                            (selected !== 'codex' || !storedCodexThreads.has(message.storedThreadId))) {
                            publish({ type: 'done', error: uiText('El chat de Codex ya no está disponible en este espacio de trabajo.') });
                            return;
                        }
                        const text = typeof message.text === 'string' ? message.text.trim() : '';
                        const images = message.images ?? [];
                        const attachedContext = readBounded(message.context, message.planContext ? 263000 : 128000);
                        const prior = readBounded(message.prior, 96000);
                        const instructions = [readBounded(message.instructions, 4000),
                            'Never use emoji, emoticons or ASCII art as icons. Write plain status labels in tables. The chat renders Lucide icons. Preserve literal content and follow explicit user requests.',
                            'When the enabled workflow uses work_plan.py, run it directly for each revision and leave its single JSON output line intact. The reducer publishes directly to the inherited local channel. Command output is a fallback. Do not copy it into chat.',
                            'For work updates, lead the final answer with actual results, verified checks and pending work. End with a next step when useful. Respect the requested output format.']
                            .filter(Boolean).join('\n');
                        if (typeof message.conversation !== 'string' || message.conversation.length > 64 ||
                            !Array.isArray(images) || images.length > 4 || (!text && !images.length && !attachedContext) || text.length > 20000 ||
                            !images.every(isChatImage)) {
                            publish({ type: 'done', error: uiText('Comprueba el mensaje y las imágenes adjuntas e inténtalo de nuevo.') });
                            return;
                        }
                        const permissionMode = message.permissionMode ?? approvalDefaults(context.globalState.get('approvalDefaults'))[selected];
                        if (!vscode.workspace.isTrusted ||
                            (selected === 'codex' && !Object.hasOwn(permissionModes, permissionMode)) ||
                            (selected === 'claude' && !claudeModes.has(permissionMode)) ||
                            (selected === 'copilot' && !copilotApprovalFlags.has(permissionMode))) {
                            publish({ type: 'done', error: uiText('Selecciona un modo de permisos v\u00e1lido en una ventana de confianza.') });
                            return;
                        }
                        try {
                            requestedChatId = !message.storedThreadId && typeof message.historyId === 'string' &&
                                message.historyId.length <= 64 ? message.historyId : undefined;
                            requestedTurnDirectory = (selected === 'codex' && storedCodexThreads.get(message.storedThreadId)) ||
                                workspaceDirectory();
                            const adapter = currentChat(selected, permissionMode);
                            // Start transport and model discovery while capturing the pre-edit state.
                            if (selected === 'copilot' && !message.resumeId && !adapter.sessions.has(message.conversation)) {
                                void adapter.prepareSession().catch(() => {});
                            } else if (selected !== 'copilot' && !adapter.models && (message.model || message.effort || images.length)) {
                                void adapter.listModels().catch(() => {});
                            } else if (selected !== 'claude') {
                                void adapter.initialize().catch(() => {});
                            }
                            const preparation = preparing = {};
                            const directories = new Set([requestedTurnDirectory, ...(vscode.workspace.workspaceFolders ?? [])
                                .filter(folder => folder.uri.scheme === 'file').map(folder => folder.uri.fsPath)]);
                            const [capturedBaseline, trackedLists] = await Promise.all([
                                checkpoints.begin(vscode, requestedTurnDirectory).catch(() => undefined),
                                Promise.all([...directories].map(directory => gitTrackedFiles(directory).catch(() => []))),
                            ]);
                            if (preparing !== preparation) return;
                            baseline = capturedBaseline;
                            requestedTrackedFiles = new Set(trackedLists.flat().map(path => changeKey(requestedTurnDirectory, path)));
                            preparing = undefined;
                            if (disposed || !vscode.workspace.isTrusted) throw new Error('Workspace unavailable');
                            await currentChat(selected, permissionMode).send(
                                text, images, message.conversation, message.model, message.effort, requestedTurnDirectory,
                                permissionMode, attachedContext, prior, instructions,
                                selected === 'codex' ? message.storedThreadId :
                                    typeof message.resumeId === 'string' && /^[a-z0-9][a-z0-9_.:-]{0,255}$/i.test(message.resumeId)
                                        ? message.resumeId : undefined,
                            );
                        } catch {
                            preparing = undefined;
                            baseline = undefined;
                            clearTimeout(completionTimer);
                            completionTimer = undefined;
                            const event = finishTurn(selected, { type: 'done', error: uiText('El proceso del proveedor no pudo completar la solicitud.') });
                            publish(event);
                            chats.get(selected)?.dispose();
                        }
                    } else if (message?.type === 'web-link-preview') {
                        if (typeof message.id !== 'string' || message.id.length > 80) return;
                        let preview;
                        if (vscode.workspace.isTrusted && activePreviews < 3) {
                            activePreviews++;
                            try { preview = await linkPreview(message.target); }
                            catch { /* The original link is still available. */ }
                            finally { activePreviews--; }
                        }
                        publish({ type: 'web-link-preview', id: message.id, preview });
                    } else if (message?.type === 'image-preview' || message?.type === 'mermaid-preview') {
                        if (typeof message.id !== 'string' || message.id.length > 80) return;
                        let url;
                        if (typeof message.target === 'string') {
                            try {
                                if (message.type === 'mermaid-preview' && message.target.length <= 4000) {
                                    const { renderMermaidSVG } = await import('beautiful-mermaid');
                                    const svg = renderMermaidSVG(message.target);
                                    url = 'data:image/svg+xml;base64,' + Buffer.from(svg).toString('base64');
                                } else if (message.type === 'image-preview' && vscode.workspace.isTrusted) {
                                    if (!/^https:\/\//i.test(message.target)) {
                                        url = await imagePreview(message.target);
                                    } else if (activePreviews < 3) {
                                        activePreviews++;
                                        try { url = await remoteImagePreview(message.target); }
                                        finally { activePreviews--; }
                                    }
                                }
                            } catch { /* The original source or link stays available. */ }
                        }
                        publish({ type: 'image-preview', id: message.id, url });
                    } else if (message?.type === 'turn-file-review') {
                        const reverting = ['revert', 'file-revert', 'redo', 'file-redo'].includes(message.action);
                        const { reviewId, path } = message;
                        const respond = result => publish({ type: 'turn-file-review-result', reviewId, path,
                            action: message.action, ...result });
                        if (reverting && (preparing || activeTurn || chat?.active || revertingFiles)) {
                            respond({ error: uiText('Revertir no est\u00e1 disponible mientras hay otro cambio en curso.') });
                            return;
                        }
                        if (reverting) revertingFiles = true;
                        try {
                            if (reverting || ['diff', 'file'].includes(message.action)) {
                                message.files = message.files.map(file => checkpoints.resolve(file, reverting));
                            }
                            // A live review can precede Git's status refresh. Only use host-observed paths.
                            if (message.live && !message.historical && activeTurn && baseline &&
                                ['file', 'diff'].includes(message.action)) {
                                const turn = activeTurn;
                                const state = baseline;
                                for (const file of message.files) {
                                    const key = changeKey(turn.directory, file.resolvedPath || file.path);
                                    const tracked = turn.confirmed.get(key) ?? (turn.observed.has(key) &&
                                        { path: key, operation: turn.observed.get(key), observed: true });
                                    if (!tracked) continue;
                                    const pair = await checkpoints.capture(state, tracked);
                                    if (pair) Object.assign(file, { oldText: pair.oldText, newText: pair.newText,
                                        resolvedPath: pair.path, truncated: false });
                                }
                            }
                            const paths = await reviewTurnFiles(message, () =>
                                !disposed && !activeTurn && !chats.get(selected)?.active && vscode.workspace.isTrusted);
                            if (reverting) {
                                if (paths?.length) {
                                    for (const file of message.files) {
                                        const pair = checkpoints.pairs.get(file.checkpoint?.id);
                                        if (pair) pair.reverted = !message.action.endsWith('redo');
                                    }
                                }
                                respond({ paths });
                            }
                            else if (message.action === 'file-copy-path') respond({ notice: uiText('Ruta copiada.') });
                            else if (message.action === 'file-copy-patch') respond({ notice: uiText('Parche copiado.') });
                        } catch {
                            respond({ error: reverting
                                ? uiText('No se pudo aplicar el cambio. Comprueba si el archivo cambió o si caducó la captura.')
                                : message.action === 'file-open' ? uiText('No se encontr\u00f3 el archivo en el espacio de trabajo.') :
                                    message.action?.startsWith?.('file-copy-') ? uiText('No se pudo copiar al portapapeles.') :
                                        uiText('No se pudo abrir la revisi\u00f3n de cambios.') });
                        } finally {
                            if (reverting) revertingFiles = false;
                        }
                    } else if (message?.type === 'validate-file-links') {
                        const keys = await validateFileLinks(message.targets);
                        publish({ type: 'validated-file-links', id: message.id, keys });
                    } else if (message?.type === 'open-file-link') {
                        if (!vscode.workspace.isTrusted) return;
                        try {
                            await openFileLink(message.target);
                        } catch {
                            if (typeof message.target !== 'string' || message.target.length > 4096) return;
                            publish({ type: 'file-link-unavailable', target: message.target });
                            void notifyProject(uiText('No se pudo abrir el archivo enlazado.'));
                        }
                    } else if (message?.type === 'prepare-session' && selected === 'copilot' && ready() &&
                        vscode.workspace.isTrusted && !accountTerminals.has(selected) && !preparing && !activeTurn && !chat?.active &&
                        copilotApprovalFlags.has(message.permissionMode)) {
                        await currentChat(selected, message.permissionMode).prepareSession().catch(() => {});
                    } else if (message?.type === 'models' && ready()) {
                        const id = selected;
                        const adapter = currentChat(id);
                        try {
                            const models = await adapter.listModels();
                            if (selected === id && chats.get(id) === adapter) publish(catalog(id, models, adapter.capabilities));
                        } catch {
                            if (selected === id && chats.get(id) === adapter) publish({
                                ...catalog(id, [], adapter.capabilities), unavailable: true,
                            });
                        }
                    } else if (message?.type === 'provider-history' && selected === 'codex') {
                        const folders = (vscode.workspace.workspaceFolders ?? []).filter(folder => folder.uri.scheme === 'file');
                        const directories = [...new Set(folders.map(folder => folder.uri.fsPath))];
                        try {
                            const entries = directories.length ? await currentChat('codex').listThreads(directories) : [];
                            if (selected !== 'codex') return;
                            storedCodexThreads = new Map(entries.map(entry => [entry.id, entry.cwd]));
                            publish({ type: 'provider-history', provider: 'codex', entries });
                        } catch {
                            if (selected === 'codex') publish({ type: 'provider-history', provider: 'codex',
                                error: uiText('No se pudo consultar el historial de Codex.') });
                        }
                    } else if (message?.type === 'provider-thread' && selected === 'codex' &&
                        storedCodexThreads.has(message.id)) {
                        try {
                            const records = await currentChat('codex').readThread(message.id);
                            publish({ type: 'provider-thread', provider: 'codex', id: message.id, records });
                        } catch {
                            publish({ type: 'provider-thread', provider: 'codex', id: message.id,
                                error: uiText('No se pudo abrir la conversación de Codex.') });
                        }
                    } else if (message?.type === 'session-save') {
                        const state = message.state;
                        historyWrites = historyWrites.then(async () => {
                            const enabled = isHistoryEnabled();
                            if (enabled && !recoveryWithinLimit(state)) throw new Error('Recovery limit exceeded');
                            await context.workspaceState.update('chatRecovery', enabled && state || undefined);
                            publish({ type: 'session-saved' });
                        }).catch(() => publish({ type: 'session-error' }));
                    } else if (message?.type === 'global-history-search') {
                        await searchGlobalHistory();
                    } else if (message?.type === 'global-history-list') {
                        const { revision, query, from, until } = message;
                        if (!Number.isSafeInteger(revision) || typeof query !== 'string') return;
                        try {
                            const indexes = (await readWorkspaceIndexes(indexDirectory))
                                .filter(index => index.workspace.uri !== indexedWorkspace?.uri);
                            const searchByArchiveStatus = archived => searchWorkspaceIndexes(indexes.map(index => ({
                                ...index, conversations: index.conversations.filter(entry => !!entry.archived === archived &&
                                    (!Number.isFinite(from) || entry.updatedAt >= from) &&
                                    (!Number.isFinite(until) || entry.updatedAt < until)),
                            })), query).map(entry => ({
                                ...entry, providerName: providers[entry.provider]?.name,
                                originProviderName: providers[entry.originProvider]?.name,
                            }));
                            publish({ type: 'global-history-list', revision,
                                entries: searchByArchiveStatus(false), archivedEntries: searchByArchiveStatus(true) });
                        } catch {
                            publish({ type: 'global-history-list', revision,
                                error: uiText('No se pudo cargar el historial global.') });
                        }
                    } else if (message?.type === 'global-history-select') {
                        try {
                            const index = (await readWorkspaceIndexes(indexDirectory)).find(({ workspace }) =>
                                workspace.uri === message.workspace && workspace.uri !== indexedWorkspace?.uri);
                            const entry = index?.conversations.find(({ id }) => id === message.id);
                            if (!entry) {
                                void vscode.window.showWarningMessage(uiText('La conversación guardada ya no está disponible.'));
                                return;
                            }
                            await openIndexedConversation({ ...entry, workspace: index.workspace });
                        } catch {
                            void vscode.window.showErrorMessage(uiText('No se pudo abrir la conversación guardada.'));
                        }
                    } else if (message?.type === 'history-load') {
                        try {
                            await historyWrites;
                            const snapshot = context.workspaceState.get('chatHistorySnapshot') ?? {
                                entries: context.workspaceState.get('chatHistory', []),
                                persistent: isHistoryEnabled(),
                            };
                            if (!Array.isArray(snapshot.entries) || typeof snapshot.persistent !== 'boolean') {
                                throw new Error('Invalid local history');
                            }
                            const entries = unpackHistory(structuredClone(snapshot));
                            const directory = workspaceDirectory();
                            const directories = new Set([directory, ...(vscode.workspace.workspaceFolders ?? [])
                                .filter(folder => folder.uri.scheme === 'file').map(folder => folder.uri.fsPath)]);
                            const records = entries.flatMap(([, entry]) => entry.records ?? []);
                            const changePath = change => resolve(directory, change.resolvedPath ?? change.path);
                            const paths = records.flatMap(record => (record.changes ?? [])
                                .filter(change => typeof change?.path === 'string').map(changePath));
                            const ignoredLists = await Promise.all([...directories].map(cwd => gitIgnoredFiles(cwd, paths).catch(() => [])));
                            const ignored = new Set(ignoredLists.flat().map(path => changeKey(directory, path)));
                            const restored = await checkpoints.restoredFiles(vscode);
                            for (const record of records) {
                                if (!Array.isArray(record.changes)) continue;
                                record.changes = record.changes.filter(change => typeof change?.path === 'string' &&
                                    !ignored.has(changeKey(directory, changePath(change))));
                                for (const change of record.changes) {
                                    if (!checkpoints.pairs.has(change.checkpoint?.id)) delete change.checkpoint;
                                }
                            }
                            publish({ type: 'history-load', entries, restored: [...restored], persistent: snapshot.persistent, indexError,
                                worktreeDraft: incoming && { provider: incoming.provider, text: incoming.text },
                                recovery: snapshot.persistent ? context.workspaceState.get("chatRecovery") : undefined });
                            historyReady = true;
                            revealPendingResult();
                            void revealHistoryConversation();
                            if (incoming) {
                                incoming = undefined;
                                await context.globalState.update(incomingKey, undefined);
                            }
                        } catch {
                            publish({ type: 'history-load', error: uiText('No se pudo leer el historial local.') });
                        }
                    } else if (message?.type === 'history-save') {
                        const data = Array.isArray(message.entries) ? message.entries : [];
                        const persistent = message.persistent === true;
                        historyWrites = historyWrites.then(async () => {
                            let snapshot;
                            try {
                                snapshot = packHistory(persistent ? data : []);
                            } catch (error) {
                                publish({ type: 'history-save-error', revision: message.revision,
                                    error: uiText(error instanceof RangeError ? 'El historial supera el límite de almacenamiento local.' :
                                        'No se pudo guardar el historial local.') });
                                return;
                            }
                            if (!persistent) {
                                await context.workspaceState.update('chatRecovery', undefined);
                                await context.workspaceState.update('notificationTargets', undefined);
                            }
                            await context.workspaceState.update('chatHistorySnapshot', { ...snapshot, persistent,
                                checkpoints: persistent ? checkpoints.snapshot(data) : [] });
                            if (context.workspaceState.get('chatHistory') !== undefined) {
                                await context.workspaceState.update('chatHistory', undefined);
                            }
                            if (context.workspaceState.get('chatHistoryEnabled') !== undefined) {
                                await context.workspaceState.update('chatHistoryEnabled', undefined);
                            }
                            await refreshHistoryIndex(persistent ? data : []);
                            publish({ type: 'history-saved', revision: message.revision, indexError });
                        }).catch(() => publish({ type: 'history-save-error', revision: message.revision,
                            error: uiText('No se pudo guardar el historial local.') }));
                    } else if (message?.type === 'history-action' && !chat?.active) {
                        if (message.action === 'rename') {
                            const title = await vscode.window.showInputBox({
                                title: uiText('Renombrar conversaci\u00f3n'), value: readBounded(message.title, 80),
                                validateInput: value => value.trim() && value.length <= 80 ? undefined : uiText('Escribe entre 1 y 80 caracteres.'),
                            });
                            if (title?.trim()) publish({ type: 'history-action', action: 'rename', id: message.id, title: title.trim() });
                        } else if (message.action === 'delete') {
                            const question = uiText('\u00bfBorrar la conversaci\u00f3n del historial de AI-CORE?');
                            const remove = uiText('Borrar');
                            const answer = await vscode.window.showWarningMessage(question, { modal: true }, remove);
                            if (answer === remove) publish({
                                type: 'history-action', action: 'delete', id: message.id,
                            });
                        }
                    } else if (message?.type === 'tool-catalog') {
                        publish({ type: 'tool-catalog', tools: await toolCatalog });
                    } else if (message?.type === 'file-context-ready') {
                        deliverFile = file => view.webview.postMessage({ type: 'add-file-context', file });
                        for (const file of pendingFiles.values()) void deliverFile(file);
                        pendingFiles.clear();
                    } else if (message?.type === 'open-tab-context' && typeof message.conversation === 'string') {
                        const providerId = selected;
                        const tabs = new Map();
                        for (const group of vscode.window.tabGroups.all) {
                            for (const tab of group.tabs) {
                                if (!(tab.input instanceof vscode.TabInputText)) continue;
                                const { uri } = tab.input;
                                if (!['file', 'vscode-remote', 'untitled'].includes(uri.scheme)) continue;
                                tabs.set(uri.toString(), { label: tab.label, description: vscode.workspace.asRelativePath(uri), uri });
                            }
                        }
                        if (!tabs.size) {
                            publish({ type: 'notice', text: uiText('No hay pestañas de texto abiertas.') });
                            return;
                        }
                        const tab = await vscode.window.showQuickPick([...tabs.values()], {
                            placeHolder: uiText('Elige una pestaña abierta para añadirla al contexto'),
                            matchOnDescription: true,
                        });
                        if (!tab || disposed || selected !== providerId) return;
                        try {
                            const file = await readFileContext(tab.uri);
                            if (!disposed && selected === providerId) {
                                publish({ type: 'selection', conversation: message.conversation, name: tab.description,
                                    uri: file.uri, text: file.text });
                            }
                        } catch {
                            if (!disposed && selected === providerId) {
                                publish({ type: 'notice', text: uiText('El archivo debe contener texto legible y ocupar hasta 32 KB.'),
                                    conversation: message.conversation });
                            }
                        }
                    } else if (message?.type === 'selection') {
                        const editor = vscode.window.activeTextEditor;
                        const text = editor?.document.getText(editor.selection);
                        if (!text) {
                            publish({ type: 'notice', text: uiText('Selecciona texto en un editor para a\u00f1adirlo al chat.') });
                        } else {
                            publish({ type: 'selection', conversation: message.conversation,
                                name: vscode.workspace.asRelativePath(editor.document.uri), text: text.slice(0, 32000) });
                        }
                    } else if (message?.type === 'export') {
                        if (typeof message.text !== 'string' || message.text.length > 2000000) {
                            publish({ type: 'notice', text: uiText('El archivo supera el l\u00edmite de exportaci\u00f3n.') });
                            return;
                        }
                        const text = message.text;
                        const filters = message.format === 'json' ? { JSON: ['json'] } : { Markdown: ['md'], Text: ['txt'] };
                        const target = await vscode.window.showSaveDialog({ filters });
                        if (target) {
                            try {
                                await vscode.workspace.fs.writeFile(target, Buffer.from(text));
                                void notifyProject(uiText('Archivo exportado.'));
                            } catch {
                                void notifyProject(uiText('No se pudo escribir el archivo exportado.'));
                            }
                        }
                    } else if (message?.type === 'cancel-pending-send') {
                        if (activeTurn) return;
                        if (preparing) {
                            preparing = undefined;
                            publish({ type: 'done', pendingSendCancelled: true });
                        } else if (chat instanceof CopilotChat) {
                            chat.cancelPendingSend();
                        }
                    } else if (message?.type === 'stop') {
                        if (activeTurn) activeTurn.stopping = true;
                        interactions.cancel();
                        await chat?.interrupt();
                    } else if (message?.type === 'refresh') {
                        publish({ type: 'interface-language', ...locale });
                        if (message.provider === undefined || Object.hasOwn(providers, message.provider)) {
                            await refresh(message.provider ?? selected);
                        }
                    } else if (message?.type === 'keybindings') {
                        await vscode.commands.executeCommand('workbench.action.openGlobalKeybindings');
                    } else if (message?.type === 'logout') {
                        const id = message.provider;
                        const done = () => publish({ type: 'logout-finished', provider: id });
                        if (!Object.hasOwn(providers, id) || preparingAccounts.has(id) ||
                            (id === selected && (activeTurn || chat?.active || preparing)) ||
                            !['connected', 'manual'].includes(profiles.get(id)?.status)) return done();
                        preparingAccounts.add(id);
                        let terminal;
                        try {
                            chats.get(id)?.dispose();
                            chats.delete(id);
                            const executable = executableFor(id);
                            if (id === 'copilot') {
                                terminal = vscode.window.createTerminal({
                                    name: 'Copilot', shellPath: executable, shellArgs: [], cwd: homedir(),
                                    hideFromUser: true, isTransient: true,
                                });
                                terminal.sendText('/logout');
                                for (let attempt = 0; attempt < 10 && !disposed; attempt++) {
                                    await delay(1000);
                                    if ((await providers[id].read(executable)).status === 'signedOut') break;
                                }
                            } else {
                                await runAccountCommand(executable, providers[id].logout,
                                    { cwd: homedir(), windowsHide: true, timeout: 30000 });
                            }
                            await refresh(id);
                            if (!disposed && profiles.get(id)?.status !== 'signedOut') throw new Error();
                        } catch {
                            void vscode.window.showErrorMessage(uiText('No se pudo confirmar el cierre de sesión. Actualiza la cuenta e inténtalo de nuevo.'));
                        } finally {
                            terminal?.dispose();
                            preparingAccounts.delete(id);
                            done();
                        }
                    } else if (['login', 'account'].includes(message?.type)) {
                        const id = message.provider;
                        if (!Object.hasOwn(providers, id) || (id === selected && (activeTurn || chat?.active))) return;
                        const provider = providers[id];
                        const args = provider[message.type];
                        const status = profiles.get(id)?.status;
                        if (!args || !status || (id === selected && preparing) || preparingAccounts.has(id) || (message.type === 'login' && status === 'connected')) return;
                        if (status === 'missing') {
                            if (message.type !== 'login' || !vscode.workspace.isTrusted) return;
                            if (vscode.workspace.getConfiguration('aiCore').inspect(id + 'Executable')?.globalValue) {
                                void vscode.window.showErrorMessage(uiText('Corrige o elimina la ruta personalizada del ejecutable.'));
                                return;
                            }
                            preparingAccounts.add(id);
                            try {
                                await vscode.window.withProgress({
                                    location: vscode.ProgressLocation.Notification,
                                    title: uiText('Preparando {provider}…').replace('{provider}', provider.name),
                                }, () => runtime.prepare(storage, id));
                            } catch {
                                void vscode.window.showErrorMessage(uiText('No se pudo preparar el proveedor. Comprueba npm, la conexión y la compatibilidad del sistema.'));
                                return;
                            } finally {
                                preparingAccounts.delete(id);
                            }
                            if (disposed || (id === selected && (activeTurn || chat?.active))) return;
                        }
                        const session = accountTerminals.get(id);
                        if (session && session.action === message.type) {
                            session.terminal.show();
                            return;
                        }
                        chats.get(id)?.dispose();
                        chats.delete(id);
                        const browserLogin = message.type === 'login';
                        const terminal = vscode.window.createTerminal({
                            name: 'AI-CORE - ' + provider.name,
                            shellPath: executableFor(id),
                            shellArgs: browserLogin && id === 'copilot' && !vscode.env.remoteName
                                ? [...args, '--web-flow'] : args,
                            cwd: homedir(),
                        });
                        const accountSession = { terminal, action: message.type, refresh: () => refresh(id) };
                        accountTerminals.set(id, accountSession);
                        terminal.show(browserLogin);
                        if (browserLogin) {
                            const deadline = Date.now() + 300000;
                            const pending = () => !disposed && accountTerminals.get(id) === accountSession;
                            const checkAccount = async () => {
                                if (!pending()) return;
                                const result = await provider.read(executableFor(id)).catch(() => undefined);
                                if (!pending()) return;
                                if (result?.status === 'connected') {
                                    accountTerminals.delete(id);
                                    await refresh(id);
                                } else if (Date.now() < deadline) setTimeout(checkAccount, 4000);
                                else accountTerminals.delete(id);
                            };
                            setTimeout(checkAccount, 1500);
                        }
                        if (id === 'copilot' && message.type !== 'login') {
                            void notifyProject(uiText('Usa /user en Copilot CLI para consultar o cambiar la cuenta.'));
                        }
                    }
                });
                languageView = view.webview;
                historyReady = false;
                const visibility = view.onDidChangeVisibility(() => {
                    if (view.visible) publish({ type: 'interface-language', ...locale });
                    else cancelDictation();
                });
                view.webview.html = render(css, script, logo, nonce, view.webview.cspSource, selected,
                    [view.webview.asWebviewUri(mathScript), ...['language.js', 'file-icons.js', 'session.js', 'context.js', 'automatic-model.js', 'queue.js', 'markdown.js', 'review.js', 'work-plan.js', 'notices.js', 'search.js', 'commands.js'].map(name => view.webview.asWebviewUri(vscode.Uri.joinPath(media, name)))], locale.language, locale.preference, isHistoryEnabled(), context.globalState.get('microphoneKey', 'F9'), dictation.preferences(context.globalState.get('dictation')));
                view.onDidDispose(() => {
                    cancelDictation();
                    visibility.dispose();
                    if (languageView === view.webview) languageView = undefined;
                    historyReady = false;
                    revealHistoryConversation = undefined;
                    disposed = true;
                    deliverFile = undefined;
                    interactions.cancel();
                    clearTimeout(completionTimer);
                    clearInterval(quotaPoll);
                    clearInterval(coreUpdatePoll);
                    for (const event of fileEvents) event.dispose();
                    fileIcons.dispose();
                    fileWatcher.dispose();
                    for (const channel of planChannels.values()) channel.dispose();
                    for (const chat of chats.values()) chat.dispose();
                    messages.dispose();
                });
            },
        }, { webviewOptions: { retainContextWhenHidden: true } }),
    );
    if (incoming) void vscode.commands.executeCommand('ai-core.chat.focus');
    if (indexedWorkspace) void receiveHistoryRequest();
}

const dictation = require('./dictation');
const speechIcons = { engine: 'lucide-sliders-horizontal', language: 'lucide-languages', quality: 'lucide-circle-gauge' };
const microphoneKeys = Array.from({ length: 12 }, (_, i) => 'F' + (i + 1));

function render(css, script, logo, nonce, source, providerId, modules = [], language = 'es', preference = language, historyEnabled = true, microphoneKey = 'F9', speech = dictation.preferences()) {
    const icon = name => `<svg class="ui-icon" aria-hidden="true" focusable="false"><use href="#icon-${name}"/></svg>`;
    return `<!doctype html>
<html lang="${language}" data-language-preference="${preference}">
<head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${source} 'nonce-${nonce}'; img-src data: ${source}; script-src 'nonce-${nonce}'">
    <style nonce="${nonce}">
        #startup {
            position: fixed;
            inset: 0;
            display: grid;
            place-content: center;
            justify-items: center;
            gap: 12px;
            color: var(--vscode-descriptionForeground, CanvasText);
            background: var(--vscode-sideBar-background, Canvas);
            font: 12px var(--vscode-font-family, system-ui, sans-serif);
        }
    </style>
    <link rel="stylesheet" href="${css}">
    <title>AI-CORE Chat</title>
    ${[...modules, script].map(uri => `<link rel="preload" as="script" nonce="${nonce}" href="${uri}">`).join("\n")}
</head>
<body class="starting">
    <div id="startup">
        <img src="${logo}" width="44" height="44" alt="">
        <span role="status">Cargando conversaciones…</span>
        <button type="button" id="startup-continue" hidden>Continuar en segundo plano</button>
    </div>
    <dialog id="sign-in-dialog" aria-labelledby="welcome-title">
        <img src="${logo}" width="72" height="72" alt="AI-CORE">
        <h1 id="welcome-title">Iniciar sesión</h1>
        <p>Elige un proveedor para iniciar sesión. Puedes mantener varias sesiones abiertas y continuar tus conversaciones al cambiar de proveedor.</p>
        ${['claude', 'codex', 'copilot'].map(id => `<button type="button" data-sign-in="${id}" disabled>
            ${icon('provider-' + id)}<span>${id === 'claude' ? 'Claude' : providers[id].name}</span>
        </button>`).join('')}
    </dialog>
    <div id="chat-layout" hidden>
    <svg class="icon-library" aria-hidden="true">
        <symbol id="icon-compose" viewBox="0 0 24 24"><path d="M12 5H5a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-7"/><path d="m10 14 1-4L19 2l3 3-8 8z"/></symbol>
        <symbol id="icon-settings" viewBox="0 0 24 24"><path d="m10 3-.8 2.4-2 .9-2.4-.7-2 3.4 1.8 1.8v2.4l-1.8 1.8 2 3.4 2.4-.7 2 .9.8 2.4h4l.8-2.4 2-.9 2.4.7 2-3.4-1.8-1.8v-2.4l1.8-1.8-2-3.4-2.4.7-2-.9L14 3z"/><circle cx="12" cy="12" r="3"/></symbol>
        <symbol id="icon-profile" viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><circle cx="12" cy="9" r="3"/><path d="M5.5 18c1-5 12-5 13 0"/></symbol>
        <symbol id="icon-microphone" viewBox="0 0 24 24"><rect x="9" y="2" width="6" height="13" rx="3"/><path d="M5 10v2a7 7 0 0 0 14 0v-2M12 19v3"/></symbol>
        <symbol id="icon-keyboard" viewBox="0 0 24 24"><rect x="2.5" y="5" width="19" height="14" rx="3"/><path d="M6 9h1m4.5 0h1M17 9h1M6 13h1m4.5 0h1m4.5 0h1M8 16h8"/></symbol>
        <symbol id="icon-refresh" viewBox="0 0 24 24"><path d="M20 5v5h-5m5-.3a8 8 0 1 0 .1 4.7"/></symbol>
        <symbol id="icon-provider-codex" viewBox="0 0 24 24"><path fill="currentColor" stroke="none" d="M20 12C20 7.58172 16.4183 4 12 4C7.58172 4 4 7.58172 4 12C4 16.4183 7.58172 20 12 20C16.4183 20 20 16.4183 20 12ZM16 13.5C16.5523 13.5 17 13.9477 17 14.5C17 15.0523 16.5523 15.5 16 15.5H13C12.4477 15.5 12 15.0523 12 14.5C12 13.9477 12.4477 13.5 13 13.5H16ZM7.98535 8.64258C8.42937 8.37617 8.99745 8.49427 9.30078 8.90039L9.35742 8.98535L10.8574 11.4854L10.9199 11.6074C11.0269 11.858 11.0269 12.142 10.9199 12.3926L10.8574 12.5146L9.35742 15.0146C9.07324 15.4881 8.45888 15.6415 7.98535 15.3574C7.51188 15.0732 7.35846 14.4589 7.64258 13.9854L8.83301 12L7.64258 10.0146L7.59473 9.92383C7.37931 9.46516 7.54152 8.90898 7.98535 8.64258ZM22 12C22 17.5228 17.5228 22 12 22C6.47715 22 2 17.5228 2 12C2 6.47715 6.47715 2 12 2C17.5228 2 22 6.47715 22 12Z"/></symbol>
        <symbol id="icon-provider-claude" viewBox="0 0 24 24"><path fill="currentColor" stroke="none" d="M4.709 15.955l4.72-2.647.08-.23-.08-.128H9.2l-.79-.048-2.698-.073-2.339-.097-2.266-.122-.571-.121L0 11.784l.055-.352.48-.321.686.06 1.52.103 2.278.158 1.652.097 2.449.255h.389l.055-.157-.134-.098-.103-.097-2.358-1.596-2.552-1.688-1.336-.972-.724-.491-.364-.462-.158-1.008.656-.722.881.06.225.061.893.686 1.908 1.476 2.491 1.833.365.304.145-.103.019-.073-.164-.274-1.355-2.446-1.446-2.49-.644-1.032-.17-.619a2.97 2.97 0 01-.104-.729L6.283.134 6.696 0l.996.134.42.364.62 1.414 1.002 2.229 1.555 3.03.456.898.243.832.091.255h.158V9.01l.128-1.706.237-2.095.23-2.695.08-.76.376-.91.747-.492.584.28.48.685-.067.444-.286 1.851-.559 2.903-.364 1.942h.212l.243-.242.985-1.306 1.652-2.064.73-.82.85-.904.547-.431h1.033l.76 1.129-.34 1.166-1.064 1.347-.881 1.142-1.264 1.7-.79 1.36.073.11.188-.02 2.856-.606 1.543-.28 1.841-.315.833.388.091.395-.328.807-1.969.486-2.309.462-3.439.813-.042.03.049.061 1.549.146.662.036h1.622l3.02.225.79.522.474.638-.079.485-1.215.62-1.64-.389-3.829-.91-1.312-.329h-.182v.11l1.093 1.068 2.006 1.81 2.509 2.33.127.578-.322.455-.34-.049-2.205-1.657-.851-.747-1.926-1.62h-.128v.17l.444.649 2.345 3.521.122 1.08-.17.353-.608.213-.668-.122-1.374-1.925-1.415-2.167-1.143-1.943-.14.08-.674 7.254-.316.37-.729.28-.607-.461-.322-.747.322-1.476.389-1.924.315-1.53.286-1.9.17-.632-.012-.042-.14.018-1.434 1.967-2.18 2.945-1.726 1.845-.414.164-.717-.37.067-.662.401-.589 2.388-3.036 1.44-1.882.93-1.086-.006-.158h-.055L4.132 18.56l-1.13.146-.487-.456.061-.746.231-.243 1.908-1.312-.006.006z"/></symbol>
        <symbol id="icon-provider-copilot" viewBox="0 0 16 16"><path fill="currentColor" stroke="none" d="M7.06 9.66001V11.07C7.06 11.46 6.75 11.77 6.36 11.77C5.97 11.77 5.66 11.46 5.66 11.07V9.66001C5.66 9.27001 5.97 8.96001 6.36 8.96001C6.75 8.96001 7.06 9.27001 7.06 9.66001ZM9.64 8.96001C9.25 8.96001 8.94 9.27001 8.94 9.66001V11.07C8.94 11.46 9.25 11.77 9.64 11.77C10.03 11.77 10.34 11.46 10.34 11.07V9.66001C10.34 9.27001 10.03 8.96001 9.64 8.96001ZM15.5 9.27001V11.03C15.5 11.75 12.36 14.59 8 14.59C3.64 14.59 0.62 11.85 0.5 11.06V9.23001C0.58 8.64001 1.13 7.65001 1.99 7.29001C2 7.22001 2.01 7.16001 2.02 7.08001C2.05 6.91001 2.08 6.72001 2.14 6.51001C1.95 6.03001 1.9 5.49001 1.9 4.96001C1.9 4.14001 2.02 3.30001 2.55 2.63001C3.09 1.94001 3.95 1.58001 5.1 1.45001C6.23 1.32001 7.22 1.48001 7.86 2.17001C7.91 2.22001 7.95 2.27001 7.99 2.32001C8.03 2.27001 8.08 2.21001 8.12 2.17001C8.76 1.48001 9.75 1.33001 10.88 1.45001C12.03 1.58001 12.89 1.95001 13.43 2.63001C13.96 3.30001 14.08 4.14001 14.08 4.96001C14.08 5.50001 14.03 6.04001 13.84 6.51001C13.9 6.72001 13.93 6.91001 13.96 7.08001C13.97 7.15001 13.98 7.22001 13.99 7.29001C14.86 7.65001 15.42 8.67001 15.48 9.25001L15.5 9.27001ZM3.31 4.97001C3.31 5.71001 3.43 6.07001 3.6 6.26001C3.75 6.43001 4.09 6.62001 4.95 6.62001C5.75 6.62001 6.21 6.40001 6.49 6.11001C6.79 5.81001 6.98 5.33001 7.07 4.65001C7.18 3.77001 7.04 3.34001 6.84 3.14001C6.66 2.95001 6.24 2.75001 5.26 2.86001C4.3 2.97001 3.87 3.24001 3.65 3.52001C3.42 3.81001 3.3 4.26001 3.3 4.98001L3.31 4.97001ZM12.69 7.85001L12.67 7.74001C12.21 7.94001 11.66 8.01001 11.05 8.01001C9.98 8.01001 9.12 7.70001 8.51 7.08001C8.31 6.87001 8.14 6.64001 8 6.38001C7.86 6.63001 7.69 6.87001 7.49 7.08001C6.88 7.70001 6.02 8.01001 4.95 8.01001C4.34 8.01001 3.79 7.93001 3.33 7.74001L3.31 7.85001V11.84C3.7 12.14 5.86 13.18 8 13.18C10.14 13.18 12.3 12.14 12.69 11.84V7.85001ZM12.69 4.97001C12.69 4.25001 12.57 3.81001 12.34 3.51001C12.12 3.23001 11.69 2.96001 10.73 2.85001C9.75 2.74001 9.34 2.94001 9.15 3.13001C8.96 3.34001 8.81 3.77001 8.92 4.64001C9.01 5.32001 9.2 5.79001 9.5 6.10001C9.78 6.39001 10.23 6.61001 11.04 6.61001C11.9 6.61001 12.24 6.42001 12.39 6.25001C12.56 6.06001 12.68 5.71001 12.68 4.96001L12.69 4.97001Z"/></symbol>
        <symbol id="icon-terminal" viewBox="0 0 24 24"><rect x="3" y="4" width="18" height="16" rx="3"/><path d="m7 8 4 4-4 4m7 0h3"/></symbol>
        <symbol id="icon-login" viewBox="0 0 24 24"><path d="M13 4h6a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-6M3 12h12m-4-4 4 4-4 4"/></symbol>
        <symbol id="icon-logout" viewBox="0 0 24 24"><path d="M11 4H5a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h6m-2-8h12m-4-4 4 4-4 4"/></symbol>
        <symbol id="icon-back" viewBox="0 0 24 24"><path d="M20 12H4m6-6-6 6 6 6"/></symbol>
        <symbol id="icon-conversation" viewBox="0 0 24 24"><path d="M6 4h12a3 3 0 0 1 3 3v9a3 3 0 0 1-3 3H9l-6 3V7a3 3 0 0 1 3-3Z"/></symbol>
        <symbol id="icon-plus" viewBox="0 0 24 24"><path d="M12 5v14M5 12h14"/></symbol>
        <symbol id="icon-send" viewBox="0 0 24 24"><path d="M12 19V5m-6 6 6-6 6 6"/></symbol>
        <symbol id="icon-archive" viewBox="0 0 24 24"><rect x="3" y="4" width="18" height="4" rx="1"/><path d="M5 8v11a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V8m-9 4h4"/></symbol>
        <symbol id="icon-pin" viewBox="0 0 24 24"><path d="m15 3 6 6-4 1-3 3v3l-2 2-6-6 2-2h3l3-3 1-4Zm-6 12-6 6"/></symbol>
        <symbol id="icon-grip" viewBox="0 0 16 16" stroke="none" fill="currentColor"><circle cx="6" cy="3" r="1.1"/><circle cx="10" cy="3" r="1.1"/><circle cx="6" cy="8" r="1.1"/><circle cx="10" cy="8" r="1.1"/><circle cx="6" cy="13" r="1.1"/><circle cx="10" cy="13" r="1.1"/></symbol>
        <symbol id="icon-ellipsis" viewBox="0 0 16 16" stroke="none" fill="currentColor"><circle cx="3" cy="8" r="1.2"/><circle cx="8" cy="8" r="1.2"/><circle cx="13" cy="8" r="1.2"/></symbol>
        <!-- lucide-static 1.96.0, see docs/LUCIDE-LICENSE.md -->
        <symbol id="icon-lucide-activity" viewBox="0 0 24 24"><path d="M22 12h-2.48a2 2 0 0 0-1.93 1.46l-2.35 8.36a.25.25 0 0 1-.48 0L9.24 2.18a.25.25 0 0 0-.48 0l-2.35 8.36A2 2 0 0 1 4.49 12H2" /></symbol>
        <symbol id="icon-lucide-archive" viewBox="0 0 24 24"><rect width="20" height="5" x="2" y="3" rx="1" /> <path d="M4 8v11a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8" /> <path d="M10 12h4" /></symbol>
        <symbol id="icon-lucide-archive-restore" viewBox="0 0 24 24"><path d="M12 13v8" /> <path d="M20 8v11a2 2 0 0 1-2 2h-2" /> <path d="M4 8v11a2 2 0 0 0 2 2h2" /> <path d="m9 16 3-3 3 3" /> <rect x="2" y="3" width="20" height="5" rx="1" /></symbol>
        <symbol id="icon-lucide-arrow-right-left" viewBox="0 0 24 24"><path d="m16 3 4 4-4 4" /> <path d="M20 7H4" /> <path d="m8 21-4-4 4-4" /> <path d="M4 17h16" /></symbol>
        <symbol id="icon-lucide-bot" viewBox="0 0 24 24"><path d="M12 8V4H8" /> <rect width="16" height="12" x="4" y="8" rx="2" /> <path d="M2 14h2" /> <path d="M20 14h2" /> <path d="M15 13v2" /> <path d="M9 13v2" /></symbol>
        <symbol id="icon-lucide-copy" viewBox="0 0 24 24"><rect width="14" height="14" x="8" y="8" rx="2" ry="2" /> <path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2" /></symbol>
        <symbol id="icon-lucide-diff" viewBox="0 0 24 24"><path d="M12 3v14" /> <path d="M5 10h14" /> <path d="M5 21h14" /></symbol>
        <symbol id="icon-lucide-file-json" viewBox="0 0 24 24"><path d="M6 22a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h8a2.4 2.4 0 0 1 1.704.706l3.588 3.588A2.4 2.4 0 0 1 20 8v12a2 2 0 0 1-2 2z" /> <path d="M14 2v5a1 1 0 0 0 1 1h5" /> <path d="M10 12a1 1 0 0 0-1 1v1a1 1 0 0 1-1 1 1 1 0 0 1 1 1v1a1 1 0 0 0 1 1" /> <path d="M14 18a1 1 0 0 0 1-1v-1a1 1 0 0 1 1-1 1 1 0 0 1-1-1v-1a1 1 0 0 0-1-1" /></symbol>
        <symbol id="icon-lucide-git-fork" viewBox="0 0 24 24"><circle cx="12" cy="18" r="3" /> <circle cx="6" cy="6" r="3" /> <circle cx="18" cy="6" r="3" /> <path d="M18 9v2c0 .6-.4 1-1 1H7c-.6 0-1-.4-1-1V9" /> <path d="M12 12v3" /></symbol>
        <symbol id="icon-lucide-history" viewBox="0 0 24 24"><path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8" /> <path d="M3 3v5h5" /> <path d="M12 7v5l4 2" /></symbol>
        <symbol id="icon-lucide-languages" viewBox="0 0 24 24"><path d="m5 8 6 6" /> <path d="m4 14 6-6 2-3" /> <path d="M2 5h12" /> <path d="M7 2h1" /> <path d="m22 22-5-10-5 10" /> <path d="M14 18h6" /></symbol>
        <symbol id="icon-lucide-link" viewBox="0 0 24 24"><path d="m11 6 1.5-1.5a5 5 0 0 1 8.415 3.51A5 5 0 0 1 19.5 11.5L18 13" /> <path d="m13 18-1.5 1.5a5 5 0 0 1-8.415-3.51A5 5 0 0 1 4.5 12.5L6 11" /> <path d="m9 15 6-6" /></symbol>
        <symbol id="icon-lucide-list-ordered" viewBox="0 0 24 24"><path d="M11 5h10" /> <path d="M11 12h10" /> <path d="M11 19h10" /> <path d="M4 4h1v5" /> <path d="M4 9h2" /> <path d="M6.5 20H3.4c0-1 2.6-1.925 2.6-3.5a1.5 1.5 0 0 0-2.6-1.02" /></symbol>
        <symbol id="icon-lucide-message-square-plus" viewBox="0 0 24 24"><path d="M22 17a2 2 0 0 1-2 2H6.828a2 2 0 0 0-1.414.586l-2.202 2.202A.71.71 0 0 1 2 21.286V5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2z" /> <path d="M12 8v6" /> <path d="M9 11h6" /></symbol>
        <symbol id="icon-lucide-minimize-2" viewBox="0 0 24 24"><path d="m14 10 7-7" /> <path d="M20 10h-6V4" /> <path d="m3 21 7-7" /> <path d="M4 14h6v6" /></symbol>
        <symbol id="icon-lucide-pen-line" viewBox="0 0 24 24"><path d="M13 21h8" /> <path d="M21.174 6.812a1 1 0 0 0-3.986-3.987L3.842 16.174a2 2 0 0 0-.5.83l-1.321 4.352a.5.5 0 0 0 .623.622l4.353-1.32a2 2 0 0 0 .83-.497z" /></symbol>
        <symbol id="icon-lucide-pencil" viewBox="0 0 24 24"><path d="M21.174 6.812a1 1 0 0 0-3.986-3.987L3.842 16.174a2 2 0 0 0-.5.83l-1.321 4.352a.5.5 0 0 0 .623.622l4.353-1.32a2 2 0 0 0 .83-.497z" /> <path d="m15 5 4 4" /></symbol>
        <symbol id="icon-lucide-pin-off" viewBox="0 0 24 24"><path d="M12 17v5" /> <path d="M15 9.34V7a1 1 0 0 1 1-1 2 2 0 0 0 0-4H7.89" /> <path d="m2 2 20 20" /> <path d="M9 9v1.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16a1 1 0 0 0 1 1h11" /></symbol>
        <symbol id="icon-lucide-plug" viewBox="0 0 24 24"><path d="M12 22v-5" /> <path d="M15 8V2" /> <path d="M17 8a1 1 0 0 1 1 1v4a4 4 0 0 1-4 4h-4a4 4 0 0 1-4-4V9a1 1 0 0 1 1-1z" /> <path d="M9 8V2" /></symbol>
        <symbol id="icon-lucide-search" viewBox="0 0 24 24"><path d="m21 21-4.34-4.34" /> <circle cx="11" cy="11" r="8" /></symbol>
        <symbol id="icon-lucide-shield-check" viewBox="0 0 24 24"><path d="M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z" /> <path d="m9 12 2 2 4-4" /></symbol>
        <symbol id="icon-lucide-sliders-horizontal" viewBox="0 0 24 24"><path d="M10 5H3" /> <path d="M12 19H3" /> <path d="M14 3v4" /> <path d="M16 17v4" /> <path d="M21 12h-9" /> <path d="M21 19h-5" /> <path d="M21 5h-7" /> <path d="M8 10v4" /> <path d="M8 12H3" /></symbol>
        <symbol id="icon-lucide-square-terminal" viewBox="0 0 24 24"><path d="m7 11 2-2-2-2" /> <path d="M11 13h4" /> <rect width="18" height="18" x="3" y="3" rx="2" ry="2" /></symbol>
        <symbol id="icon-lucide-terminal" viewBox="0 0 24 24"><path d="M12 19h8" /> <path d="m4 17 6-6-6-6" /></symbol>
        <symbol id="icon-lucide-trash-2" viewBox="0 0 24 24"><path d="M10 11v6" /> <path d="M14 11v6" /> <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6" /> <path d="M3 6h18" /> <path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" /></symbol>
        <symbol id="icon-lucide-circle-gauge" viewBox="0 0 24 24"><path d="M15.6 2.7a10 10 0 1 0 5.7 5.7" /><circle cx="12" cy="12" r="2" /><path d="M13.4 10.6 19 5" /></symbol>
        <symbol id="icon-lucide-git-branch" viewBox="0 0 24 24"><line x1="6" x2="6" y1="3" y2="15" /><circle cx="18" cy="6" r="3" /><circle cx="6" cy="18" r="3" /><path d="M18 9a9 9 0 0 1-9 9" /></symbol>
        <symbol id="icon-lucide-tag" viewBox="0 0 24 24"><path d="M12.586 2.586A2 2 0 0 0 11.172 2H4a2 2 0 0 0-2 2v7.172a2 2 0 0 0 .586 1.414l8.704 8.704a2.43 2.43 0 0 0 3.42 0l6.58-6.58a2.43 2.43 0 0 0 0-3.42z" /><circle cx="7.5" cy="7.5" r=".5" fill="currentColor" /></symbol>
        <symbol id="icon-lucide-arrow-right" viewBox="0 0 24 24"><path d="M5 12h14m-7-7 7 7-7 7" /></symbol>
        <symbol id="icon-lucide-circle-check" viewBox="0 0 24 24"><circle cx="12" cy="12" r="10" /><path d="m16 9-5.5 5.5L8 12" /></symbol>
        <symbol id="icon-lucide-circle-x" viewBox="0 0 24 24"><circle cx="12" cy="12" r="10" /><path d="m15 9-6 6" /><path d="m9 9 6 6" /></symbol>
        <symbol id="icon-lucide-triangle-alert" viewBox="0 0 24 24"><path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3" /><path d="M12 9v4" /><path d="M12 17h.01" /></symbol>
        <symbol id="icon-lucide-info" viewBox="0 0 24 24"><circle cx="12" cy="12" r="10" /><path d="M12 16v-4" /><path d="M12 8h.01" /></symbol>
        <symbol id="icon-lucide-lightbulb" viewBox="0 0 24 24"><path d="M15 14c.2-1 .7-1.7 1.5-2.5 1-.9 1.5-2.2 1.5-3.5A6 6 0 0 0 6 8c0 1 .2 2.2 1.5 3.5.7.7 1.3 1.5 1.5 2.5" /><path d="M9 18h6" /><path d="M10 22h4" /></symbol>
        <symbol id="icon-lucide-circle-help" viewBox="0 0 24 24"><circle cx="12" cy="12" r="10" /><path d="M9 9.5a3 2.5 0 0 1 6 0c0 2-2 2-3 3.5" /><path d="M12 17h.01" /></symbol>
        <symbol id="icon-lucide-download" viewBox="0 0 24 24"><path d="M12 3v12m-5-5 5 5 5-5M4 16v4a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-4" /></symbol>
        <symbol id="icon-lucide-clock" viewBox="0 0 24 24"><circle cx="12" cy="12" r="10" /><path d="M12 6v6l4 2" /></symbol>
        <symbol id="icon-lucide-pin" viewBox="0 0 24 24"><path d="M12 17v5" /><path d="M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V7a1 1 0 0 1 1-1 2 2 0 0 0 0-4H8a2 2 0 0 0 0 4 1 1 0 0 1 1 1z" /></symbol>
        <symbol id="icon-lucide-rocket" viewBox="0 0 24 24"><path d="M12 15v5s3.03-.55 4-2c1.08-1.62 0-5 0-5" /><path d="M4.5 16.5c-1.5 1.26-2 5-2 5s3.74-.5 5-2c.71-.84.7-2.13-.09-2.91a2.18 2.18 0 0 0-2.91-.09" /><path d="M9 12a22 22 0 0 1 2-3.95A12.88 12.88 0 0 1 22 2c0 2.72-.78 7.5-6 11a22.4 22.4 0 0 1-4 2z" /><path d="M9 12H4s.55-3.03 2-4c1.62-1.08 5 .05 5 .05" /></symbol>
        <symbol id="icon-lucide-sparkles" viewBox="0 0 24 24"><path d="M11.017 2.814a1 1 0 0 1 1.966 0l1.051 5.558a2 2 0 0 0 1.594 1.594l5.558 1.051a1 1 0 0 1 0 1.966l-5.558 1.051a2 2 0 0 0-1.594 1.594l-1.051 5.558a1 1 0 0 1-1.966 0l-1.051-5.558a2 2 0 0 0-1.594-1.594l-5.558-1.051a1 1 0 0 1 0-1.966l5.558-1.051a2 2 0 0 0 1.594-1.594z" /><path d="M20 2v4" /><path d="M22 4h-4" /><circle cx="4" cy="20" r="2" /></symbol>
        <symbol id="icon-lucide-target" viewBox="0 0 24 24"><circle cx="12" cy="12" r="10" /><circle cx="12" cy="12" r="6" /><circle cx="12" cy="12" r="2" /></symbol>
        <symbol id="icon-lucide-wrench" viewBox="0 0 24 24"><path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.106-3.105c.32-.322.863-.22.983.218a6 6 0 0 1-8.259 7.057l-7.91 7.91a1 1 0 0 1-2.999-3l7.91-7.91a6 6 0 0 1 7.057-8.259c.438.12.54.662.219.984z" /></symbol>
        <symbol id="icon-lucide-file-text" viewBox="0 0 24 24"><path d="M6 22a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h8a2.4 2.4 0 0 1 1.704.706l3.588 3.588A2.4 2.4 0 0 1 20 8v12a2 2 0 0 1-2 2z" /><path d="M14 2v5a1 1 0 0 0 1 1h5" /><path d="M10 9H8" /><path d="M16 13H8" /><path d="M16 17H8" /></symbol>
        <symbol id="icon-lucide-play" viewBox="0 0 24 24"><path d="M5 5a2 2 0 0 1 3.008-1.728l11.997 6.998a2 2 0 0 1 .003 3.458l-12 7A2 2 0 0 1 5 19z" /></symbol>
        <symbol id="icon-lucide-pause" viewBox="0 0 24 24"><rect x="14" y="3" width="5" height="18" rx="1" /> <rect x="5" y="3" width="5" height="18" rx="1" /></symbol>
        <symbol id="icon-clock" viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></symbol>
        <symbol id="icon-stop" viewBox="0 0 24 24"><rect x="6" y="6" width="12" height="12" rx="2"/></symbol>
        <symbol id="icon-close" viewBox="0 0 24 24"><path d="m6 6 12 12M18 6 6 18"/></symbol>
        <symbol id="icon-usage" viewBox="0 0 24 24"><path d="M4 17a8 8 0 1 1 16 0M12 16l4-5M4 17h3m10 0h3"/><circle cx="12" cy="16" r="1"/></symbol>
        <symbol id="icon-copy" viewBox="0 0 24 24"><rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2"/></symbol>
        <symbol id="icon-image" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="2.5" width="12" height="11" rx="2"/><circle cx="6" cy="6" r="1"/><path d="m3 12 3.5-3 2 1.5 2.5-3 2 2.5"/></symbol>
        <symbol id="icon-file-link" viewBox="0 0 24 24"><path d="M6 3h8l5 5v13H6zM14 3v6h5"/></symbol>
        <symbol id="icon-web-link" viewBox="0 0 24 24"><path d="M13 5h6v6m0-6-9 9m7-1v6H5V7h6"/></symbol>
        <symbol id="icon-check" viewBox="0 0 24 24"><path d="m5 12 4 4L19 6"/></symbol>
        <symbol id="icon-search" viewBox="0 0 24 24"><circle cx="10" cy="10" r="6"/><path d="m15 15 5 5"/></symbol>
        <symbol id="icon-filter" viewBox="0 0 24 24"><path d="M4 5h16l-6 7v5l-4 2v-7z"/></symbol>
        <symbol id="icon-spinner" viewBox="0 0 24 24"><path d="M12 3a9 9 0 1 1-9 9"/></symbol>
        <symbol id="icon-folder" viewBox="0 0 24 24"><path d="M3 7a2 2 0 0 1 2-2h5l2 2h7a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/></symbol>
        <symbol id="icon-globe" viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><ellipse cx="12" cy="12" rx="4" ry="9"/><path d="M3 12h18"/></symbol>
        <symbol id="icon-bell" viewBox="0 0 24 24"><path d="M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9m-8 12a2 2 0 0 0 4 0"/></symbol>
        <symbol id="icon-history" viewBox="0 0 24 24"><path d="M3 10a9 9 0 1 1 1.5 7M3 5v5h5m4-3v5l3 2"/></symbol>
        <symbol id="icon-manual" viewBox="0 0 24 24"><path d="M8 12V6a1.5 1.5 0 0 1 3 0v5-7a1.5 1.5 0 0 1 3 0v7-5a1.5 1.5 0 0 1 3 0v6-3a1.5 1.5 0 0 1 3 0v5a7 7 0 0 1-13 3l-3-4a1.5 1.5 0 0 1 2.5-1.5L8 13"/></symbol>
        <symbol id="icon-automatic" viewBox="0 0 24 24"><path d="m12 2 1.7 5.3L19 9l-5.3 1.7L12 16l-1.7-5.3L5 9l5.3-1.7zM5 15l.9 2.1L8 18l-2.1.9L5 21l-.9-2.1L2 18l2.1-.9zM19 13l.9 2.1 2.1.9-2.1.9L19 19l-.9-2.1L16 16l2.1-.9z"/></symbol>
        <symbol id="icon-chevron" viewBox="0 0 24 24"><path d="m6 9 6 6 6-6"/></symbol>
        <symbol id="icon-shield" viewBox="0 0 24 24"><path d="m12 3 8 3v5c0 5-3.3 8.3-8 10-4.7-1.7-8-5-8-10V6zM12 8v5m0 3h.01"/></symbol>
        <symbol id="icon-plan" viewBox="0 0 24 24"><rect x="5" y="5" width="14" height="16" rx="2"/><path d="M9 5V3h6v2M9 10h6m-6 4h6m-6 4h3"/></symbol>
        <symbol id="icon-edit" viewBox="0 0 24 24"><path d="m4 20 1-5L16 4l4 4L9 19zm10-14 4 4"/></symbol>
    </svg>
    <header class="topbar">
        <span class="brand"><button id="active-provider" class="quiet" type="button" aria-expanded="false" aria-controls="settings">${icon("provider-" + providerId)}<span id="active-provider-name">${providers[providerId].name}</span></button></span>
        <div class="toolbar">
            <span id="history-save-status" role="status">${historyEnabled ? 'Historial activado' : 'Historial desactivado'}</span>
            <div id="usage-warning" class="quota-alert" hidden>
                <span class="quota-alert-icon" tabindex="0" role="img" aria-label="Cuota" aria-describedby="quota-tooltip">${icon("lucide-circle-gauge")}<span id="quota-badge-count" aria-hidden="true"></span></span>
                <div id="quota-tooltip" role="tooltip"></div>
            </div>
            <button id="new" class="quiet" type="button" aria-label="Nueva conversaci&#243;n" data-tooltip="Nueva conversaci&#243;n">${icon("compose")}</button>
            <button id="open-help" class="quiet" type="button" aria-label="Ayuda" data-tooltip="Ayuda" aria-haspopup="dialog" aria-controls="help-dialog">${icon("lucide-circle-help")}</button>
            <button id="update-core" class="quiet" type="button" aria-label="Actualizar extensión" data-tooltip="Actualizar extensión" hidden>${icon("lucide-download")}</button>
            <button id="setup" class="quiet" type="button" aria-label="Ajustes" data-tooltip="Ajustes" aria-expanded="false" aria-controls="settings">${icon("settings")}</button>
        </div>
    </header>
    <dialog id="help-dialog" class="sidebar-dialog" aria-labelledby="help-title">
        <div class="sidebar-dialog-header">
            <h1 id="help-title">${icon("lucide-circle-help")}Ayuda de AI-CORE</h1>
            <button id="close-help" class="quiet" type="button" aria-label="Cerrar ayuda" data-tooltip="Cerrar ayuda">${icon("close")}</button>
        </div>
        <input id="help-search" type="search" placeholder="Buscar en la ayuda" aria-label="Buscar en la ayuda" autofocus>
        <div id="help-topics" class="sidebar-dialog-body">
            <p id="help-empty" role="status" hidden>Sin resultados. Prueba con otra palabra.</p>
            <details>
                <summary>${icon("chevron")}${icon("lucide-download")}<span>Actualizaciones</span></summary>
                <p>Al abrir el chat y cada 15 minutos mientras esté visible, se buscan cambios en main. Pulsa Actualizar extensión para instalar las actualizaciones disponibles de la extensión y de AI-CORE. La extensión requiere Git, Node.js y npm. El botón permite descargar cambios del núcleo incluso con git_fetch desactivado. Mantén limpia la rama local.</p>
                <p>Cuando termine la instalación, vuelve a abrir VS Code o ejecuta Developer: Reload Window desde la paleta de comandos para ver los cambios.</p>
            </details>
            <details>
                <summary>${icon("chevron")}${icon("lucide-plug")}<span>Primeros pasos y conexión</span></summary>
                <p>Abre una carpeta de confianza en VS Code. Pulsa el nombre del proveedor o el engranaje, entra en Cuenta y elige Codex, Claude Code o GitHub Copilot. Inicia sesión con el botón del proveedor y guarda los cambios. Pulsa Nueva conversación para empezar.</p>
            </details>
            <details>
                <summary>${icon("chevron")}${icon("lucide-pen-line")}<span>Escribir, enviar y adjuntar</span></summary>
                <p>Enter envía y Mayús + Enter añade una línea. Con + puedes adjuntar la selección del editor, una pestaña abierta o archivos. Admite hasta tres textos de 32 KB y cuatro imágenes de 5 MB si el modelo permite imágenes. También puedes pegar o arrastrar imágenes.</p>
            </details>
            <details>
                <summary>${icon("chevron")}${icon("lucide-square-terminal")}<span>Agentes, skills y comandos /</span></summary>
                <p>Escribe / al principio o después de un espacio para buscar herramientas de AI-CORE o personales. Usa las flechas y Enter o Tab para insertar el comando. Esc cierra la lista. Recarga la ventana de VS Code tras añadir herramientas.</p>
            </details>
            <details>
                <summary>${icon("chevron")}${icon("lucide-sliders-horizontal")}<span>Modelo, esfuerzo y contexto</span></summary>
                <p>Pulsa el modelo bajo el mensaje para elegir entre las opciones del proveedor. El esfuerzo regula cuánto razonamiento solicita el turno. El círculo de contexto muestra el uso de la conversación. Compactar contexto inicia una sesión con un resumen editable y conserva el historial. Nuevo chat con resumen prepara un borrador aparte.</p>
            </details>
            <details>
                <summary>${icon("chevron")}${icon("lucide-shield-check")}<span>Permisos y aprobaciones</span></summary>
                <p>Elige el modo junto a los adjuntos. Manual pide confirmación para las acciones que controla el proveedor. Los modos automáticos delegan parte de la revisión. El acceso completo permite más acciones sin preguntar. En Ajustes / Preferencias defines el valor inicial por agente. Puedes cambiarlo mientras trabaja para los siguientes mensajes.</p>
            </details>
            <details>
                <summary>${icon("chevron")}${icon("lucide-list-ordered")}<span>Cola, redirección y parada</span></summary>
                <p>Durante un turno, pon hasta ocho instrucciones en cola o usa Redirigir para solicitar la parada y dar prioridad a otra. Cada mensaje conserva sus permisos. Arrastra para reordenar, edita o cancela desde su menú. Enviar ahora lo coloca primero. Usa Parar cola o Reanudar cola junto al contador. El turno activo continúa.</p>
            </details>
            <details>
                <summary>${icon("chevron")}${icon("lucide-activity")}<span>Actividad, preguntas y errores</span></summary>
                <p>Despliega Trabajando o Completado para revisar comandos, resultados y fallos. Las preguntas aparecen sobre el mensaje. Elige una respuesta o escribe la tuya si está disponible. Antes de aprobar, revisa la acción y su alcance. Puedes rechazarla o pulsar M en la tarjeta para proponer un ajuste.</p>
            </details>
            <details>
                <summary>${icon("chevron")}${icon("lucide-link")}<span>Enlaces, código e imágenes</span></summary>
                <p>Pasa el cursor por un enlace para ver su destino. En el borrador, usa Ctrl + clic o Cmd + clic para abrirlo. Los archivos verificados se abren en VS Code. Puedes copiar código, guardar parches compatibles, cargar imágenes externas y ampliar imágenes con un clic.</p>
            </details>
            <details>
                <summary>${icon("chevron")}${icon("lucide-diff")}<span>Archivos modificados y diferencias</span></summary>
                <p>Abre la lista de cambios sobre el mensaje para revisar archivos seguidos por Git al iniciar el turno. Ver cambios compara con HEAD y puede incluir ediciones previas. En turnos anteriores se usan capturas guardadas. Si hay una captura válida, puedes revertir un archivo y rehacer el cambio.</p>
            </details>
            <details>
                <summary>${icon("chevron")}${icon("lucide-history")}<span>Historial, búsqueda y exportación</span></summary>
                <p>Vuelve al inicio para buscar chats del proyecto o de otros espacios y filtrar por fecha. Usa el menú del chat para renombrar, fijar, duplicar, archivar o eliminar. En una conversación, abre ⋯ para buscar texto o exportar a Markdown o JSON. Editar en una rama y Regenerar crean alternativas.</p>
            </details>
            <details>
                <summary>${icon("chevron")}${icon("lucide-arrow-right-left")}<span>Cambiar de proveedor o de espacio</span></summary>
                <p>Al terminar el turno y vaciar la cola, abre ⋯. Cambiar de proveedor mantiene el chat. Continuar con otro agente prepara un resumen para revisar y enviar. Abrir en un worktree crea una rama y una carpeta desde HEAD en otra ventana. Los cambios sin confirmar quedan en la carpeta original.</p>
            </details>
            <details>
                <summary>${icon("chevron")}${icon("lucide-circle-gauge")}<span>Cuota, créditos y límites</span></summary>
                <p>El indicador superior muestra el porcentaje restante a corto plazo, el del periodo disponible si falta el corto o el saldo de créditos. Pasa el cursor para ver cada periodo y su renovación. En Ajustes / Cuenta puedes consultar el plan. Si agotas la cuota, la cola espera a que vuelva a estar disponible. Si llenas el contexto, compacta la conversación.</p>
            </details>
            <details>
                <summary>${icon("chevron")}${icon("lucide-languages")}<span>Idioma, avisos y recuperación</span></summary>
                <p>En Ajustes / Preferencias elige idioma, avisos de Windows y guardado local. Guarda los cambios. El historial local permite recuperar borradores y colas. Si el envío tarda cinco segundos, Reintentar solicita cancelar el intento pendiente. Si perdiste la conexión durante una tarea, comprueba su resultado antes de repetirla.</p>
            </details>
        </div>
    </dialog>
    <dialog id="settings" class="sidebar-dialog" aria-labelledby="setup-title">
        <div class="sidebar-dialog-header">
            <h1 id="setup-title">${icon("settings")}Ajustes de AI-CORE</h1>
            <button id="settings-close" class="quiet" type="button" aria-label="Cerrar ajustes" autofocus>${icon("close")}</button>
        </div>
        <div class="settings-tabs" role="tablist" aria-label="Secciones de ajustes">
            <button id="settings-tab-account" class="quiet" type="button" role="tab" aria-selected="true" aria-controls="settings-account">
                ${icon("profile")} Cuenta
            </button>
            <button id="settings-tab-preferences" class="quiet" type="button" role="tab" aria-selected="false" aria-controls="settings-preferences" tabindex="-1">
                ${icon("settings")} Preferencias
            </button>
        </div>
        <div class="sidebar-dialog-body settings-content">
            <div id="settings-account" class="settings-panel" role="tabpanel" aria-labelledby="settings-tab-account" tabindex="0">
                <section class="settings-section settings-provider" aria-labelledby="provider-title">
                    <h2 id="provider-title"><label for="provider">Proveedor</label></h2>
                    <select id="provider">
                        <button id="provider-selection" type="button">${icon("provider-" + providerId)}<span>${providers[providerId].name}</span></button>
                        ${Object.entries(providers).map(([id, { name }]) =>
                            `<option value="${id}"${id === providerId ? " selected" : ""}>${icon("provider-" + id)}<span>${name}</span></option>`).join("")}
                    </select>
                    <p id="account-selection-help" class="settings-help" hidden>Guarda los cambios para usar este proveedor en el chat.</p>
                </section>
                <section class="settings-section profile-summary" aria-labelledby="profile-provider">
                    <div class="profile-heading">
                        <h2 id="profile-provider"></h2>
                        <span id="profile-active" hidden>${icon("check")}Activo en el chat</span>
                        <button id="refresh" class="quiet" type="button" aria-label="Actualizar cuenta" data-tooltip="Actualizar cuenta">${icon("refresh")}</button>
                    </div>
                    <div id="profile-account"></div>
                    <div class="profile-badges">
                        <span id="profile-plan" hidden></span>
                        <span id="profile-status" role="status"></span>
                        <button id="logout" class="quiet popup-row" type="button" hidden>${icon("logout")}Cerrar sesi&#243;n</button>
                    </div>
                    <p id="profile-description" hidden></p>
                    <div class="profile-actions">
                        <button id="login" class="quiet popup-row" type="button" hidden>${icon("login")}<span>Iniciar sesi&#243;n</span></button>
                        <button id="account-cli" class="quiet popup-row" type="button" hidden>${icon("terminal")}Ver o cambiar cuenta en Copilot CLI</button>
                    </div>
                </section>
                <section class="settings-section settings-quota" aria-labelledby="usage-title">
                    <h2 id="usage-title">${icon("usage")} Uso de cuota</h2>
                    <p id="usage-status" role="status">Consultando cuota&#8230;</p>
                    <p id="usage-summary" hidden></p>
                    <div id="usage-windows"></div>
                    <button id="claude-native-usage" class="quiet" type="button" hidden>Consultar /usage en Claude Code</button>
                </section>
                <section class="settings-section" aria-labelledby="billing-title">
                    <h2 id="billing-title">${icon("plan")} Cuenta y facturaci&#243;n</h2>
                    <div class="account-web-actions">
                        <button class="quiet" type="button" data-account-page="account">${icon("settings")}<span>Configurar cuenta</span>${icon("web-link")}</button>
                        <button class="quiet" type="button" data-account-page="plan">${icon("plan")}<span>Ampliar suscripci&#243;n</span>${icon("web-link")}</button>
                        <button class="quiet" type="button" data-account-page="credits">${icon("usage")}<span id="account-credits-label">Cr&#233;ditos y uso</span>${icon("web-link")}</button>
                    </div>
                </section>
            </div>
            <div id="settings-preferences" class="settings-panel" role="tabpanel" aria-labelledby="settings-tab-preferences" tabindex="0" hidden>
                <section class="settings-section preferences" aria-labelledby="preferences-general">
                    <h2 id="preferences-general">${icon("settings")} General</h2>
                    <div class="preference-permission">
                        <label for="interface-language">${icon("globe")}Idioma de la interfaz</label>
                        <select id="interface-language">
                            <option value="auto">Usar el idioma de VS Code</option>
                            <option value="es" lang="es">Español</option>
                            <option value="en" lang="en">English</option>
                            <option value="zh-CN" lang="zh-CN">简体中文</option>
                        </select>
                    </div>
                    <div class="preference-row">
                        <div>
                            <label for="save-history">${icon("history")}Guardar historial local</label>
                            <p id="history-setting-help" class="settings-help">Conserva conversaciones, borradores y mensajes en cola con sus adjuntos en este espacio de trabajo.</p>
                        </div>
                        <input id="save-history" class="settings-switch" type="checkbox" role="switch" aria-describedby="history-setting-help"${historyEnabled ? ' checked' : ''}>
                    </div>
                    <div class="preference-permission">
                        <label for="turn-notifications">${icon("bell")}Notificaciones</label>
                        <select id="turn-notifications" aria-describedby="notification-help" disabled>
                            <option value="always">Activadas</option>
                            <option value="background">Solo en segundo plano</option>
                            <option value="important">Solo importantes</option>
                            <option value="off">Desactivadas</option>
                        </select>
                        <p id="notification-help" class="settings-help" aria-live="polite"></p>
                    </div>
                    <button id="keybindings" class="quiet popup-row preference-shortcuts" type="button">${icon("keyboard")}Atajos de teclado</button>
                </section>
                <section class="settings-section" aria-labelledby="preferences-dictation" ${process.platform === 'win32' && !vscode.env.remoteName ? '' : 'hidden'}>
                    <h2 id="preferences-dictation">${icon("lucide-activity")} Dictado</h2>
                    <div class="preference-permission">
                        <label for="microphone-input">${icon("microphone")}Micrófono de entrada</label>
                        <select id="microphone-input" disabled></select>
                    </div>
                    <div class="preference-permission">
                        <label for="microphone-key">${icon("keyboard")}Tecla del micrófono</label>
                        <select id="microphone-key">
                            <option value="">Sin atajo</option>
                            ${microphoneKeys.map(key => '<option' + (key === microphoneKey ? ' selected' : '') + '>' + key + '</option>').join('')}
                        </select>
                    </div>
                    ${Object.entries(dictation.options).map(([key, [title, choices]]) => `
                    <div class="preference-permission" ${key === 'engine' ? '' : 'hidden'}>
                        <label for="speech-${key}">${icon(speechIcons[key])}${title}</label>
                        <select id="speech-${key}">${Object.entries(choices).map(([id, label]) =>
                            `<option value="${id}"${speech[key] === id ? ' selected' : ''}>${label}</option>`).join('')}</select>
                    </div>`).join('')}
                    <div id="speech-setup" class="preference-permission" hidden>
                        <p class="settings-help">Prepara el modelo seleccionado para dictar sin conexión. Guarda los cambios para usarlo.</p>
                        <button id="prepare-whisper" type="button" class="secondary">${icon("lucide-download")}Preparar Whisper</button>
                    </div>
                </section>
                <section class="settings-section agent-permissions" aria-labelledby="preferences-permissions">
                    <h2 id="preferences-permissions">${icon("shield")} Permisos por agente</h2>
                    <div class="preference-permission">
                        <label for="approval-codex">${icon("provider-codex")}Codex <span class="visually-hidden">Aprobaci&#243;n predeterminada</span></label>
                        <select id="approval-codex" aria-describedby="approval-codex-warning" disabled></select>
                        <p id="approval-codex-warning" class="permission-warning" hidden>Acceso completo permite trabajar fuera del entorno aislado sin confirmaci&#243;n.</p>
                    </div>
                    <div class="preference-permission">
                        <label for="approval-claude">${icon("provider-claude")}Claude Code <span class="visually-hidden">Aprobaci&#243;n predeterminada</span></label>
                        <select id="approval-claude" aria-describedby="approval-claude-warning" disabled></select>
                        <p id="approval-claude-warning" class="permission-warning" hidden>Omitir permisos reduce las confirmaciones de Claude Code.</p>
                    </div>
                    <div class="preference-permission">
                        <label for="approval-copilot">${icon("provider-copilot")}GitHub Copilot <span class="visually-hidden">Aprobaci&#243;n predeterminada</span></label>
                        <select id="approval-copilot" aria-describedby="approval-copilot-help approval-copilot-warning" disabled></select>
                        <p id="approval-copilot-help" class="settings-help">Se aplica al siguiente turno al reiniciar la conexi&#243;n con Copilot CLI si cambia el modo.</p>
                        <p id="approval-copilot-warning" class="permission-warning" hidden>Permitir todo concede permisos amplios para herramientas, rutas y URL.</p>
                    </div>
                </section>
            </div>
        </div>
        <footer class="sidebar-dialog-footer">
            <span id="settings-pending" role="status" hidden>Cambios pendientes</span>
            <button id="settings-save" type="button" disabled>Guardar cambios</button>
            <button id="settings-cancel" class="quiet" type="button">Cancelar</button>
        </footer>
    </dialog>
    <dialog id="image-zoom" class="sidebar-dialog" aria-labelledby="image-zoom-title">
        <div class="sidebar-dialog-header">
            <h1 id="image-zoom-title">Vista ampliada</h1>
            <button id="image-zoom-close" class="quiet" type="button" aria-label="Cerrar imagen ampliada" data-tooltip="Cerrar" autofocus>${icon("close")}</button>
        </div>
        <div class="sidebar-dialog-body image-zoom-body">
            <img id="image-zoom-preview" alt="">
        </div>
    </dialog>
    <dialog id="history-date-dialog" class="sidebar-dialog" aria-labelledby="history-date-title">
        <div class="sidebar-dialog-header">
            <h1 id="history-date-title">${icon("filter")}<span>Filtrar por fecha</span></h1>
            <button id="history-date-close" class="quiet" type="button" aria-label="Cerrar" data-tooltip="Cerrar">${icon("close")}</button>
        </div>
        <form id="history-date-form" class="sidebar-dialog-body history-date-fields">
            <label><span>Desde</span><input id="history-date-from" type="date" autofocus></label>
            <label><span>Hasta</span><input id="history-date-to" type="date"></label>
        </form>
        <footer class="sidebar-dialog-footer">
            <button id="clear-history-dates" class="quiet" type="button">Limpiar fechas</button>
            <button type="submit" form="history-date-form">Aplicar</button>
        </footer>
    </dialog>
    <main>
        <div id="chat" hidden>
            <nav id="recent" aria-label="Historial de conversaciones" hidden>
                <div class="history-search-field">
                    ${icon("search")}
                    <input id="history-search" type="search" placeholder="Buscar conversaciones" aria-label="Buscar conversaciones">
                    <button id="clear-history-search" class="quiet" type="button" aria-label="Limpiar b&#250;squeda" data-tooltip="Limpiar b&#250;squeda (Esc)" hidden>${icon("close")}</button>
                    <button id="history-date-filter" class="quiet" type="button" aria-label="Filtrar por fecha" data-tooltip="Filtrar por fecha" aria-haspopup="dialog" aria-controls="history-date-dialog">${icon("filter")}</button>
                </div>
                <div id="history-scroll">
                    <section class="history-section" aria-labelledby="project-history-title">
                        <div class="history-section-header">
                            <h2 id="project-history-title">${icon("folder")}<span>Conversaciones relacionadas con el proyecto</span></h2>
                            <span id="history-count"></span>
                        </div>
                        <div id="history-stop-slot">
                            <button id="stop-background" class="quiet history-stop" type="button" aria-label="Detener respuesta en curso" data-tooltip="Detener respuesta en curso" hidden>${icon("stop")}<span>Detener</span></button>
                        </div>
                        <p id="provider-history-status" role="status" hidden></p>
                        <p id="history-loading" role="status">Cargando historial&#8230;</p>
                        <p id="history-error" role="status"></p>
                        <button id="history-reload" class="quiet" type="button" hidden>Reintentar carga</button>
                        <p id="history-no-results" hidden>No hay conversaciones con estos filtros.</p>
                        <section id="history-empty" hidden>
                            <p>Te damos la bienvenida a AI-CORE.</p>
                            <button id="first-conversation" type="button">Nueva conversaci&#243;n</button>
                        </section>
                        <section id="draft-section" hidden>
                            <h2>Borradores sin enviar</h2>
                            <div id="unsent-drafts"></div>
                        </section>
                        <div id="history"></div>
                        <button class="quiet history-expand" type="button" aria-controls="history" aria-expanded="false" hidden>
                            ${icon("chevron")}<span>Ver todos los chats</span>
                        </button>
                    </section>
                    <section class="history-section" aria-labelledby="global-history-title">
                        <div class="history-section-header">
                            <h2 id="global-history-title">${icon("globe")}<span>Conversaciones globales</span></h2>
                            <button id="global-history-search" class="quiet" type="button" aria-label="Buscar en todos los espacios" data-tooltip="Buscar en todos los espacios">${icon("search")}</button>
                        </div>
                        <p id="global-history-status" class="history-section-status" role="status">Cargando historial global…</p>
                        <div id="global-history"></div>
                        <button class="quiet history-expand" type="button" aria-controls="global-history" aria-expanded="false" hidden>
                            ${icon("chevron")}<span>Ver todos los chats</span>
                        </button>
                    </section>
                    <details id="archived-history-section" class="history-section">
                        <summary class="quiet">${icon("archive")}<span>Conversaciones archivadas</span>${icon("chevron")}</summary>
                        <p id="archived-history-empty" class="history-section-status" hidden>No hay conversaciones archivadas con estos filtros.</p>
                        <div id="archived-project-history"></div>
                        <div id="archived-global-history"></div>
                    </details>
                </div>
            </nav>
            <p id="history-save-error" class="chat-status" role="status"></p>
            <button id="retry-history-save" class="quiet" type="button" hidden>Reintentar guardado</button>
            <div id="conversation-bar" hidden>
                <button id="back" class="quiet" type="button" aria-label="Volver al historial" data-tooltip="Volver al historial">${icon("back")}</button>
                ${icon("conversation")}
                <h1 id="conversation-title"></h1>
                <details id="chat-actions">
                    <summary class="quiet" aria-label="Acciones de la conversaci&#243;n" data-tooltip="Acciones de la conversación">${icon("ellipsis")}</summary>
                    <div class="popup chat-actions">
                        <button class="quiet" id="edit-plan" type="button">${icon("plan")}<span>Plan de trabajo</span></button>
                        <button class="quiet" id="find-chat" type="button">${icon("lucide-search")}<span>Buscar en este chat</span></button>
                        <button class="quiet" id="switch-chat-provider" type="button">${icon("lucide-arrow-right-left")}<span>Cambiar de proveedor</span></button>
                        <button class="quiet" id="handoff-chat" type="button">${icon("lucide-bot")}<span>Continuar con otro agente</span></button>
                        <button class="quiet" id="worktree-chat" type="button">${icon("lucide-git-fork")}<span>Abrir en un worktree</span></button>
                        <button class="quiet" id="rename-chat" type="button">${icon("lucide-pencil")}<span>Renombrar</span></button>
                        <button class="quiet" id="pin-chat" type="button">${icon("lucide-pin")}<span>Anclar</span></button>
                        <button class="quiet" id="archive-chat" type="button">${icon("lucide-archive")}<span>Archivar</span></button>
                        <button class="quiet" id="duplicate-chat" type="button">${icon("lucide-copy")}<span>Duplicar</span></button>
                        <button class="quiet" id="export-chat" type="button">${icon("lucide-file-text")}<span>Exportar Markdown</span></button>
                        <button class="quiet" id="export-json" type="button">${icon("lucide-file-json")}<span>Exportar JSON</span></button>
                        <button class="quiet" id="delete-chat" type="button">${icon("lucide-trash-2")}<span>Borrar del historial</span></button>
                    </div>
                </details>
            </div>
            <p id="conversation-loading" class="chat-status" role="status" hidden>Cargando conversaci&#243;n&#8230;</p>
            <button id="pending-interaction" type="button" class="quiet" hidden></button>
            <div id="chat-find" role="search" aria-label="Buscar en este chat" hidden>
                <input id="chat-find-input" type="search" aria-label="Buscar en este chat" placeholder="Buscar en este chat">
                <span id="chat-find-count" role="status"></span>
                <button id="chat-find-prev" class="quiet" type="button" aria-label="Resultado anterior" data-tooltip="Anterior (Mayús + Enter)">${icon("chevron")}</button>
                <button id="chat-find-next" class="quiet" type="button" aria-label="Resultado siguiente" data-tooltip="Siguiente (Enter)">${icon("chevron")}</button>
                <button id="chat-find-close" class="quiet" type="button" aria-label="Cerrar búsqueda" data-tooltip="Cerrar (Esc)">${icon("close")}</button>
            </div>
            <div id="transcript" aria-label="Conversación"></div>
            <div class="scroll-end-anchor">
                <button id="last-result" type="button" class="quiet" hidden>Ver último resumen</button>
                <button id="scroll-end" type="button" class="quiet" data-tooltip="Ir al último mensaje"
                    aria-label="Ir al último mensaje" aria-controls="transcript" hidden>${icon("send")}</button>
            </div>
            <div id="welcome" aria-hidden="true" hidden><img src="${logo}" alt=""></div>
            <div id="compose-area" class="compose-area" hidden>
                <div id="login-required" class="composer-notice" role="alert" hidden>
                    ${icon("lucide-triangle-alert")}
                    <div class="notice-copy">Para poder enviar mensajes necesitas tener una sesión iniciada con un proveedor.<div id="login-description" class="notice-description"></div></div>
                    <button id="chat-login" class="quiet popup-row" type="button">${icon("login")}<span></span></button>
                </div>
                <div id="chat-error" class="composer-notice" hidden>
                    ${icon("lucide-triangle-alert")}
                    <div class="notice-copy" role="status"><strong id="chat-error-title">Aviso</strong><div id="chat-error-text" class="notice-description"></div></div>
                    <button id="chat-error-close" class="quiet notice-close" type="button" aria-label="Cerrar aviso" data-tooltip="Cerrar aviso">${icon("close")}</button>
                </div>
                <div id="connection-alert" class="composer-notice" hidden>
                    ${icon("lucide-triangle-alert")}
                    <strong class="notice-copy" role="alert">Problemas con la conexión</strong>
                    <div class="notice-actions"><button id="retry-connection" class="quiet" type="button">Reintentar</button></div>
                </div>
                <button id="retry" class="secondary" type="button" hidden>${icon("refresh")}<span>Reintentar turno</span></button>
                <section id="composer-file-review" class="composer-file-review" aria-label="Archivos modificados" hidden>
                    <div class="composer-file-header">
                        <button id="composer-file-toggle" class="composer-file-toggle quiet" type="button" aria-controls="composer-file-body" aria-expanded="true">
                            ${icon("chevron")} <span id="composer-file-count" class="composer-file-count"></span><span id="composer-file-totals" class="composer-file-totals"></span>
                        </button>
                        <div class="composer-file-actions">
                            <button id="composer-file-diff" class="composer-file-diff" type="button"><span id="composer-file-diff-label" class="composer-file-diff-label">Ver cambios</span>${icon("web-link")}</button>
                            <span id="composer-file-revert-control" class="composer-file-revert-control">
                                <button id="composer-file-revert" class="composer-file-revert quiet" type="button">${icon("history")}<span>Revertir</span></button>
                            </span>
                        </div>
                    </div>
                    <div id="composer-file-body" class="composer-file-body">
                        <ul id="composer-file-list" class="composer-file-list" aria-label="Archivos del turno"></ul>
                        <button id="composer-file-more" class="composer-file-more quiet" type="button" aria-controls="composer-file-list" aria-expanded="false" hidden><span></span>${icon("chevron")}</button>
                    </div>
                    <div id="composer-file-feedback" class="composer-file-feedback" role="status" tabindex="-1" hidden></div>
                </section>
                <div id="limit-card" class="composer-notice" role="alert" hidden></div>
                <div id="interaction-card" role="region" aria-live="polite" aria-label="Solicitud del agente" hidden></div>
                <form id="composer">
                    <div id="follow-ups" aria-label="Mensajes en cola" hidden></div>
                    <div id="attachments" hidden></div>
                    <div id="draft-editor">
                        <div id="draft-links" hidden></div>
                        <textarea id="message" rows="2" maxlength="20000" aria-label="Mensaje" aria-autocomplete="list" aria-controls="command-menu" placeholder="¿Qué quieres hacer?"></textarea>
                    </div>
                    <div class="popup" id="command-menu" popover="manual" role="listbox" aria-label="Herramientas" data-logo="${logo}"></div>
                    <div class="composer-controls">
                        <button id="attach" class="quiet" type="button" aria-label="Adjuntar contexto" data-tooltip="Abrir las opciones para adjuntar contexto" popovertarget="attach-menu">${icon("plus")}</button>
                        <div id="attach-menu" class="popup" popover>
                            <button id="attach-files" class="quiet popup-row" type="button" data-tooltip="Seleccionar archivos para adjuntarlos al mensaje">${icon("plus")}<span>Adjuntar archivos</span></button>
                            <button id="open-tab-context" class="quiet popup-row" type="button" data-tooltip="Adjuntar el contenido de un archivo abierto en VS Code">${icon("file-link")}<span>Adjuntar archivo abierto</span></button>
                            <button id="editor-selection" class="quiet popup-row" type="button" data-tooltip="Adjuntar el texto seleccionado en el editor">${icon("edit")}<span>Adjuntar selecci&#243;n</span></button>
                            <button id="request-plan" class="quiet popup-row" type="button">${icon("plan")}<span>Solicitar plan</span></button>
                        </div>
                        <input id="files" type="file" multiple hidden>
                        <div id="composer-permissions"></div>
                        <div class="model-controls">
                            <button id="context-picker" type="button" class="quiet" popovertarget="context-menu" aria-label="Opciones de contexto">
                                <svg viewBox="0 0 24 24" aria-hidden="true">
                                    <circle class="context-track" cx="12" cy="12" r="9"/>
                                    <circle id="context-ring" cx="12" cy="12" r="9" pathLength="100" stroke-dasharray="0 100" transform="rotate(-90 12 12)"/>
                                </svg>
                            </button>
                            <div id="context-menu" class="popup" popover>
                                <strong>Contexto</strong>
                                <button id="compact-context" type="button" class="quiet">${icon("lucide-minimize-2")}<span>Compactar contexto</span></button>
                                <button id="branch-context" type="button" class="quiet">${icon("lucide-message-square-plus")}<span>Nuevo chat con resumen</span></button>
                            </div>
                            <button id="model-picker" class="quiet" type="button" popovertarget="model-menu" data-tooltip="Cambiar el modelo y el esfuerzo de razonamiento">
                                ${icon("lucide-bot")}
                                <span id="model-picker-name">Automático</span>
                                <span id="model-picker-effort" hidden></span>
                            </button>
                            <div id="model-menu" class="popup" popover>
                                <button id="model-provider" class="quiet" type="button">Cambiar agente</button>
                                <label for="model">Modelo</label>
                                <select id="model"><option value="@auto">Automático</option></select>
                                <label id="effort-label" for="effort" hidden>Esfuerzo</label>
                                <select id="effort" hidden></select>
                            </div>
                        </div>
                        <div class="composer-actions">
                            <button id="enqueue" class="quiet composer-secondary" type="button" aria-label="Encolar" data-tooltip="Enviar este mensaje cuando le toque en la cola" hidden>${icon("clock")}</button>
                            <button id="steer" class="quiet composer-secondary" type="button" aria-label="Redirigir" data-tooltip="Detener el turno activo y enviar este mensaje al terminar" hidden>${icon("send")}</button>
                            <button id="dictate" class="quiet" type="button" aria-label="Dictar mensaje" data-tooltip="Dictar mensaje" aria-pressed="false" ${process.platform === 'win32' && !vscode.env.remoteName ? '' : 'hidden'}>
                                <svg class="ui-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true">
                                    <rect x="9" y="2" width="6" height="13" rx="3"/><path d="M5 10v2a7 7 0 0 0 14 0v-2M12 19v3"/>
                                </svg>
                                <svg class="ui-icon waveform" viewBox="0 0 24 24" aria-hidden="true">
                                    <path d="M2 9v6M6 4v16M10 7v10M14 9v6M18 5v14M22 9v6"/>
                                </svg>
                                <span>Escuchando</span>
                            </button>
                            <button id="send" class="send" type="submit" aria-label="Enviar" data-tooltip="Enviar el mensaje" disabled>${icon("send")}</button>
                            <button id="stop" class="send" type="button" aria-label="Detener turno" data-tooltip="Detener la respuesta en curso" hidden>${icon("stop")}</button>
                        </div>
                    </div>
                </form>
            </div>
        </div>
        <p id="chat-status" class="chat-status" role="status"></p>
        <div id="standalone-permissions">
            <div id="permissions-control" hidden>
                <button id="permissions" class="quiet" type="button" popovertarget="permissions-panel" data-tooltip="Consultar o cambiar el modo de aprobaci&#243;n">${icon("shield")}<span id="permissions-label">Permisos</span>${icon("chevron")}</button>
                <div id="permissions-panel" class="popup" role="group" aria-labelledby="permissions-title" popover>
                    <div class="permissions-heading">
                        <span id="permissions-title"></span>
                        <a id="permissions-docs" rel="noopener noreferrer">M&#225;s informaci&#243;n</a>
                    </div>
                    <p id="permissions-note" hidden></p>
                    <div id="permission-options"></div>
                </div>
            </div>
        </div>
    </main>
    </div>
    ${modules.map(uri => `<script nonce="${nonce}" src="${uri}"></script>`).join("\n")}
    <script nonce="${nonce}" src="${script}"></script>
</body>
</html>`;
}

module.exports = { activate, render, openFileLink, validateFileLinks };
