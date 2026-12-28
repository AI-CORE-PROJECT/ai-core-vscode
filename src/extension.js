const vscode = require('vscode');
const { existsSync } = require('node:fs');
const { homedir } = require('node:os');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { randomBytes } = require('node:crypto');
const { CodexChat, permissionModes } = require('./codex-chat');
const { readCodexAccount, readClaudeAccount, readCopilotAccount } = require('./accounts');
const { ClaudeChat, CopilotChat, claudeModes } = require('./provider-chat');

const imageData = /^data:image\/(?:png|jpeg|webp|gif);base64,[A-Za-z0-9+/]+={0,2}$/;

const providers = {
    codex: { name: 'Codex', company: 'OpenAI', executable: 'codex', login: ['login'], logout: ['logout'], read: readCodexAccount },
    claude: { name: 'Claude Code', company: 'Anthropic', executable: 'claude', login: ['auth', 'login'], logout: ['auth', 'logout'], read: readClaudeAccount },
    copilot: { name: 'GitHub Copilot', company: 'GitHub', executable: 'copilot', login: ['login'], logout: ['auth', 'logout'], account: [], read: readCopilotAccount },
};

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
    return name;
}

function workspaceDirectory() {
    const active = vscode.window.activeTextEditor?.document.uri;
    const folders = vscode.workspace.workspaceFolders ?? [];
    const selected = active && vscode.workspace.getWorkspaceFolder(active);
    if (selected?.uri.scheme === 'file') return selected.uri.fsPath;
    return folders.find(folder => folder.uri.scheme === 'file')?.uri.fsPath ?? tmpdir();
}

async function askCodexUser(method, params, changes, signal) {
    const approve = async (title, details) => {
        const answer = await vscode.window.showWarningMessage(title, {
            modal: true,
            detail: details.filter(Boolean).join('\n\n'),
        }, 'Allow once');
        return answer === 'Allow once';
    };
    switch (method) {
        case 'item/commandExecution/requestApproval': {
            const network = params.networkApprovalContext;
            const allowed = await approve(network ? 'Allow Codex network access?' : 'Allow Codex to run this command?', [
                params.command, params.cwd, network?.host, params.reason,
            ]);
            return { decision: allowed ? 'accept' : 'decline' };
        }
        case 'item/fileChange/requestApproval': {
            const preview = changes?.map(change => change.path + '\n' + change.diff).join('\n\n');
            const allowed = (preview || params.grantRoot) && await approve('Allow Codex file changes?', [
                preview, params.grantRoot, params.reason,
            ]);
            return { decision: allowed ? 'accept' : 'decline' };
        }
        case 'item/permissions/requestApproval': {
            const allowed = await approve('Grant Codex these permissions for this turn?', [
                params.reason, params.cwd, JSON.stringify(params.permissions, null, 2),
            ]);
            return { permissions: allowed ? params.permissions : {}, scope: 'turn' };
        }
        case 'item/tool/requestUserInput': {
            const cancellation = new vscode.CancellationTokenSource();
            const cancel = () => cancellation.cancel();
            signal.addEventListener('abort', cancel, { once: true });
            try {
                const answers = Object.create(null);
                for (const question of params.questions) {
                    if (signal.aborted) break;
                    const options = question.options?.map(option => ({
                        label: option.label, description: option.description,
                    })) ?? [];
                    const other = { label: 'Enter another answer' };
                    if (question.isOther) options.push(other);
                    const choice = options.length && await vscode.window.showQuickPick(options, {
                        title: question.header, placeHolder: question.question, ignoreFocusOut: true,
                    }, cancellation.token);
                    const answer = choice === other || !options.length
                        ? await vscode.window.showInputBox({
                            title: question.header, prompt: question.question,
                            password: question.isSecret, ignoreFocusOut: true,
                        }, cancellation.token)
                        : choice?.label;
                    if (answer === undefined) break;
                    answers[question.id] = { answers: [answer] };
                }
                return { answers };
            } finally {
                signal.removeEventListener('abort', cancel);
                cancellation.dispose();
            }
        }
        default:
            return undefined;
    }
}

async function approveCopilotTool({ toolCall, options }) {
    const allow = options?.find(option => option.kind === 'allow_once');
    const deny = options?.find(option => option.kind === 'reject_once');
    const details = toolCall?.rawInput ?? toolCall?.content;
    if (!allow || !details) return deny?.optionId;
    const preview = JSON.stringify(details, null, 2);
    if (preview.length > 12000) return deny?.optionId;
    const answer = await vscode.window.showWarningMessage(toolCall.title || 'Permiso de GitHub Copilot', {
        modal: true, detail: preview,
    }, 'Permitir una vez');
    return answer === 'Permitir una vez' ? allow.optionId : deny?.optionId;
}

async function approveClaudeTool(request, signal) {
    if (signal.aborted || typeof request.tool_name !== 'string' || !request.input) return false;
    const preview = JSON.stringify(request.input, null, 2);
    if (preview.length > 12000) return false;
    const decision = await vscode.window.showWarningMessage('Claude Code: ' + request.tool_name, {
        modal: true, detail: preview,
    }, 'Permitir una vez');
    return decision === 'Permitir una vez' && !signal.aborted;
}

function readBounded(value, limit) {
    return typeof value === 'string' ? value.replace(/\0/g, '').slice(0, limit) : '';
}

function activate(context) {
    let selected = context.globalState.get('activeProvider', 'codex');
    if (!Object.hasOwn(providers, selected)) selected = 'codex';
    let accountTerminal;
    context.subscriptions.push(
        vscode.window.onDidCloseTerminal(terminal => {
            if (accountTerminal?.terminal !== terminal) return;
            accountTerminal.refresh();
            accountTerminal = undefined;
        }),
        vscode.window.registerWebviewViewProvider('ai-core.chat', {
            resolveWebviewView(view) {
                const media = vscode.Uri.joinPath(context.extensionUri, 'media');
                const nonce = randomBytes(18).toString('base64');
                const css = view.webview.asWebviewUri(vscode.Uri.joinPath(media, 'chat.css'));
                const script = view.webview.asWebviewUri(vscode.Uri.joinPath(media, 'chat.js'));
                const logo = view.webview.asWebviewUri(vscode.Uri.joinPath(media, 'ai-core.svg'));
                view.webview.options = { enableScripts: true, localResourceRoots: [media] };
                view.webview.html = render(css, script, logo, nonce, view.webview.cspSource);

                let revision = 0;
                let disposed = false;
                let profile;
                let historyWrites = Promise.resolve();
                const chats = new Map();
                const publish = event => {
                    if (!disposed) void view.webview.postMessage(event);
                };
                function currentChat(id = selected) {
                    let chat = chats.get(id);
                    if (chat && !chat.closed) return chat;
                    const executable = executableFor(id);
                    const cwd = workspaceDirectory();
                    const notify = event => {
                        if (selected === id) publish(event);
                    };
                    if (id === 'codex') chat = new CodexChat(executable, cwd, notify, askCodexUser);
                    else if (id === 'claude') chat = new ClaudeChat(executable, notify, approveClaudeTool);
                    else chat = new CopilotChat(executable, cwd, notify, approveCopilotTool);
                    chats.set(id, chat);
                    return chat;
                }
                const ready = () => profile?.status === 'connected' || (selected === 'copilot' && profile?.status === 'manual');

                async function refresh() {
                    if (disposed) return;
                    const current = ++revision;
                    const id = selected;
                    const provider = providers[id];
                    const state = { provider: id, name: provider.name, company: provider.company };
                    await view.webview.postMessage({ ...state, status: 'loading' });
                    let nextProfile;
                    try {
                        nextProfile = provider.read
                            ? await provider.read(executableFor(id))
                            : { status: 'manual' };
                    } catch (error) {
                        nextProfile = { status: error.code === 'ENOENT' ? 'missing' : 'error' };
                    }
                    if (!disposed && current === revision) {
                        profile = nextProfile;
                        await view.webview.postMessage({ ...state, ...profile });
                    }
                }

                const messages = view.webview.onDidReceiveMessage(async message => {
                    const chat = chats.get(selected);
                    if (message?.type === 'select' && Object.hasOwn(providers, message.provider)) {
                        if (chat?.active) return;
                        selected = message.provider;
                        profile = undefined;
                        await context.globalState.update('activeProvider', selected);
                        await refresh();
                    } else if (message?.type === 'send') {
                        if (chat?.active) return;
                        if (!ready() || accountTerminal?.provider === selected) {
                            publish({ type: 'done', error: 'Conecta el proveedor desde Perfil y termina la acci\u00f3n de cuenta abierta.' });
                            return;
                        }
                        const text = typeof message.text === 'string' ? message.text.trim() : '';
                        const images = message.images ?? [];
                        const attachedContext = readBounded(message.context, 128000);
                        const prior = readBounded(message.prior, 96000);
                        const instructions = readBounded(message.instructions, 4000);
                        if (typeof message.conversation !== 'string' || message.conversation.length > 64 ||
                            !Array.isArray(images) || images.length > 4 || (!text && !images.length && !attachedContext) || text.length > 20000 ||
                            !images.every(url => typeof url === 'string' && url.length <= 6990550 && imageData.test(url))) {
                            publish({ type: 'done', error: 'Check the message and attached images, then try again.' });
                            return;
                        }
                        const permissionMode = message.permissionMode || (selected === 'claude' ? 'default' : 'manual');
                        if (!vscode.workspace.isTrusted ||
                            (selected === 'codex' && !Object.hasOwn(permissionModes, permissionMode)) ||
                            (selected === 'claude' && !claudeModes.has(permissionMode))) {
                            publish({ type: 'done', error: 'Selecciona un modo de permisos v\u00e1lido en una ventana de confianza.' });
                            return;
                        }
                        try {
                            await currentChat().send(
                                text, images, message.conversation, message.model, message.effort, workspaceDirectory(),
                                permissionMode, attachedContext, prior, instructions,
                            );
                        } catch {
                            chats.get(selected)?.dispose();
                            publish({ type: 'done', error: 'El proceso del proveedor no pudo completar la solicitud.' });
                        }
                    } else if (message?.type === 'models' && ready()) {
                        const id = selected;
                        const models = await currentChat(id).listModels();
                        if (selected === id) publish({ type: 'models', models });
                    } else if (message?.type === 'history-load') {
                        publish({
                            type: 'history-load',
                            entries: context.workspaceState.get('chatHistory', []),
                            persistent: context.workspaceState.get('chatHistoryEnabled', false),
                        });
                    } else if (message?.type === 'history-save') {
                        const data = Array.isArray(message.entries) ? message.entries : [];
                        if (JSON.stringify(data).length > 16000000) {
                            publish({ type: 'notice', text: 'El historial supera el l\u00edmite de almacenamiento local.' });
                            return;
                        }
                        const persistent = message.persistent === true;
                        historyWrites = historyWrites.then(async () => {
                            await context.workspaceState.update('chatHistory', persistent ? data : undefined);
                            await context.workspaceState.update('chatHistoryEnabled', persistent);
                        }).catch(() => publish({ type: 'notice', text: 'No se pudo guardar el historial local.' }));
                    } else if (message?.type === 'history-action' && !chat?.active) {
                        if (message.action === 'rename') {
                            const title = await vscode.window.showInputBox({
                                title: 'Renombrar conversaci\u00f3n', value: readBounded(message.title, 80),
                                validateInput: value => value.trim() && value.length <= 80 ? undefined : 'Escribe entre 1 y 80 caracteres.',
                            });
                            if (title?.trim()) publish({ type: 'history-action', action: 'rename', id: message.id, title: title.trim() });
                        } else if (['delete', 'delete-message'].includes(message.action)) {
                            const question = message.action === 'delete'
                                ? '\u00bfBorrar la conversaci\u00f3n del historial de AI-CORE?'
                                : '\u00bfBorrar este mensaje del historial de AI-CORE?';
                            const answer = await vscode.window.showWarningMessage(question, { modal: true }, 'Borrar');
                            if (answer === 'Borrar') publish({
                                type: 'history-action', action: message.action, id: message.id, index: message.index,
                            });
                        }
                    } else if (message?.type === 'selection') {
                        const editor = vscode.window.activeTextEditor;
                        const text = editor?.document.getText(editor.selection);
                        if (!text) {
                            publish({ type: 'notice', text: 'Selecciona texto en un editor para a\u00f1adirlo al chat.' });
                        } else {
                            publish({ type: 'selection', name: vscode.workspace.asRelativePath(editor.document.uri), text: text.slice(0, 32000) });
                        }
                    } else if (message?.type === 'export') {
                        if (typeof message.text !== 'string' || message.text.length > 2000000) {
                            publish({ type: 'notice', text: 'El archivo supera el l\u00edmite de exportaci\u00f3n.' });
                            return;
                        }
                        const text = message.text;
                        const target = await vscode.window.showSaveDialog({ filters: { Markdown: ['md'], Text: ['txt'] } });
                        if (target) {
                            try {
                                await vscode.workspace.fs.writeFile(target, Buffer.from(text));
                                void vscode.window.showInformationMessage('Archivo exportado desde AI-CORE.');
                            } catch {
                                void vscode.window.showErrorMessage('No se pudo escribir el archivo exportado.');
                            }
                        }
                    } else if (message?.type === 'stop') {
                        await chat?.interrupt();
                    } else if (message?.type === 'refresh') {
                        await refresh();
                    } else if (message?.type === 'keybindings') {
                        await vscode.commands.executeCommand('workbench.action.openGlobalKeybindings');
                    } else if (['login', 'logout', 'account'].includes(message?.type)) {
                        if (chat?.active || message.provider !== selected) return;
                        const provider = providers[selected];
                        const args = provider[message.type];
                        if (!args || (message.type === 'logout' && !['connected', 'manual'].includes(profile?.status))) return;
                        if (accountTerminal) {
                            accountTerminal.terminal.show();
                            return;
                        }
                        chat?.dispose();
                        chats.delete(selected);
                        const terminal = vscode.window.createTerminal({
                            name: 'AI-CORE - ' + provider.name,
                            shellPath: executableFor(selected),
                            shellArgs: args,
                            cwd: homedir(),
                        });
                        accountTerminal = { terminal, provider: selected, refresh };
                        terminal.show();
                        if (message.type === 'account') {
                            void vscode.window.showInformationMessage('Usa /user en Copilot CLI para consultar o cambiar la cuenta.');
                        }
                    }
                });
                view.onDidDispose(() => {
                    disposed = true;
                    for (const chat of chats.values()) chat.dispose();
                    messages.dispose();
                });
            },
        }, { webviewOptions: { retainContextWhenHidden: true } }),
    );
}

function render(css, script, logo, nonce, source) {
    const icon = name => `<svg class="ui-icon" aria-hidden="true" focusable="false"><use href="#icon-${name}"/></svg>`;
    return `<!doctype html>
<html lang="en">
<head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${source}; img-src data: ${source}; script-src 'nonce-${nonce}'">
    <link rel="stylesheet" href="${css}">
    <title>AI-CORE Chat</title>
</head>
<body>
    <svg class="icon-library" aria-hidden="true">
        <symbol id="icon-compose" viewBox="0 0 24 24"><path d="M12 5H5a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-7"/><path d="m10 14 1-4L19 2l3 3-8 8z"/></symbol>
        <symbol id="icon-settings" viewBox="0 0 24 24"><path d="m10 3-.8 2.4-2 .9-2.4-.7-2 3.4 1.8 1.8v2.4l-1.8 1.8 2 3.4 2.4-.7 2 .9.8 2.4h4l.8-2.4 2-.9 2.4.7 2-3.4-1.8-1.8v-2.4l1.8-1.8-2-3.4-2.4.7-2-.9L14 3z"/><circle cx="12" cy="12" r="3"/></symbol>
        <symbol id="icon-profile" viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><circle cx="12" cy="9" r="3"/><path d="M5.5 18c1-5 12-5 13 0"/></symbol>
        <symbol id="icon-keyboard" viewBox="0 0 24 24"><rect x="2.5" y="5" width="19" height="14" rx="3"/><path d="M6 9h1m4.5 0h1M17 9h1M6 13h1m4.5 0h1m4.5 0h1M8 16h8"/></symbol>
        <symbol id="icon-refresh" viewBox="0 0 24 24"><path d="M20 5v5h-5m5-.3a8 8 0 1 0 .1 4.7"/></symbol>
        <symbol id="icon-terminal" viewBox="0 0 24 24"><rect x="3" y="4" width="18" height="16" rx="3"/><path d="m7 8 4 4-4 4m7 0h3"/></symbol>
        <symbol id="icon-login" viewBox="0 0 24 24"><path d="M13 4h6a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-6M3 12h12m-4-4 4 4-4 4"/></symbol>
        <symbol id="icon-logout" viewBox="0 0 24 24"><path d="M11 4H5a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h6m-2-8h12m-4-4 4 4-4 4"/></symbol>
        <symbol id="icon-back" viewBox="0 0 24 24"><path d="M20 12H4m6-6-6 6 6 6"/></symbol>
        <symbol id="icon-plus" viewBox="0 0 24 24"><path d="M12 5v14M5 12h14"/></symbol>
        <symbol id="icon-send" viewBox="0 0 24 24"><path d="M12 19V5m-6 6 6-6 6 6"/></symbol>
        <symbol id="icon-stop" viewBox="0 0 24 24"><rect x="6" y="6" width="12" height="12" rx="2"/></symbol>
        <symbol id="icon-close" viewBox="0 0 24 24"><path d="m6 6 12 12M18 6 6 18"/></symbol>
        <symbol id="icon-copy" viewBox="0 0 24 24"><rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2"/></symbol>
        <symbol id="icon-check" viewBox="0 0 24 24"><path d="m5 12 4 4L19 6"/></symbol>
        <symbol id="icon-history" viewBox="0 0 24 24"><path d="M3 10a9 9 0 1 1 1.5 7M3 5v5h5m4-3v5l3 2"/></symbol>
        <symbol id="icon-manual" viewBox="0 0 24 24"><path d="M8 12V6a1.5 1.5 0 0 1 3 0v5-7a1.5 1.5 0 0 1 3 0v7-5a1.5 1.5 0 0 1 3 0v6-3a1.5 1.5 0 0 1 3 0v5a7 7 0 0 1-13 3l-3-4a1.5 1.5 0 0 1 2.5-1.5L8 13"/></symbol>
        <symbol id="icon-automatic" viewBox="0 0 24 24"><path d="m12 2 1.7 5.3L19 9l-5.3 1.7L12 16l-1.7-5.3L5 9l5.3-1.7zM5 15l.9 2.1L8 18l-2.1.9L5 21l-.9-2.1L2 18l2.1-.9zM19 13l.9 2.1 2.1.9-2.1.9L19 19l-.9-2.1L16 16l2.1-.9z"/></symbol>
        <symbol id="icon-shield" viewBox="0 0 24 24"><path d="m12 3 8 3v5c0 5-3.3 8.3-8 10-4.7-1.7-8-5-8-10V6zM12 8v5m0 3h.01"/></symbol>
        <symbol id="icon-plan" viewBox="0 0 24 24"><rect x="5" y="5" width="14" height="16" rx="2"/><path d="M9 5V3h6v2M9 10h6m-6 4h6m-6 4h3"/></symbol>
        <symbol id="icon-edit" viewBox="0 0 24 24"><path d="m4 20 1-5L16 4l4 4L9 19zm10-14 4 4"/></symbol>
    </svg>
    <header class="topbar">
        <span class="brand">AI-CORE <span id="active-provider">Chat</span></span>
        <div class="toolbar">
            <button id="new" class="quiet" type="button" aria-label="New chat" title="New chat">${icon("compose")}</button>
            <button id="setup" class="quiet" type="button" aria-label="Setup" title="Setup" aria-expanded="false" aria-controls="settings">${icon("settings")}</button>
            <button id="profile-button" class="quiet" type="button" aria-label="Perfil" title="Perfil" aria-expanded="false" aria-controls="profile-menu">${icon("profile")}</button>
        </div>
        <section id="settings" class="popup" hidden aria-labelledby="setup-title">
            <h1 id="setup-title">Ajustes de AI-CORE</h1>
            <label for="provider">Proveedor activo</label>
            <select id="provider">
                <option value="codex">Codex</option>
                <option value="claude">Claude Code</option>
                <option value="copilot">GitHub Copilot</option>
            </select>
            <label class="history-setting"><input id="save-history" type="checkbox"> Guardar historial local</label>
        </section>
        <section id="profile-menu" class="popup" hidden aria-labelledby="profile-provider">
            <div class="profile-summary">
                <strong id="profile-provider"></strong>
                <div id="profile-account"></div>
                <div id="profile-plan" hidden></div>
                <div id="profile-status" role="status"></div>
                <p id="profile-description" hidden></p>
            </div>
            <div class="profile-actions">
                <button id="profile-settings" class="quiet popup-row" type="button">${icon("settings")}Ajustes de AI-CORE</button>
                <button id="keybindings" class="quiet popup-row" type="button">${icon("keyboard")}Atajos de teclado</button>
                <button id="refresh" class="quiet popup-row" type="button">${icon("refresh")}Actualizar cuenta</button>
                <button id="account-cli" class="quiet popup-row" type="button" hidden>${icon("terminal")}Ver o cambiar cuenta en Copilot CLI</button>
                <button id="login" class="quiet popup-row" type="button">${icon("login")}Iniciar sesi&#243;n</button>
                <button id="logout" class="quiet popup-row" type="button" hidden>${icon("logout")}Cerrar sesi&#243;n</button>
            </div>
        </section>
    </header>
    <main>
        <div id="chat" hidden>
            <nav id="recent" aria-label="Recent chats" hidden>
                <button id="history-toggle" class="quiet" type="button" aria-expanded="true" aria-controls="history">${icon("history")}Recent chats</button>
                <input id="history-search" type="search" placeholder="Buscar conversaciones" aria-label="Buscar conversaciones">
                <label class="history-setting"><input id="show-archived" type="checkbox"> Mostrar archivadas</label>
                <div id="history"></div>
            </nav>
            <div id="conversation-bar" hidden>
                <button id="back" class="quiet" type="button" aria-label="Back to recent chats" title="Back to recent chats">${icon("back")}</button>
                <h1 id="conversation-title"></h1>
                <details id="chat-actions">
                    <summary class="quiet" aria-label="Acciones de la conversaci&#243;n">&#8943;</summary>
                    <div class="popup chat-actions">
                        <button class="quiet" id="rename-chat" type="button">Renombrar</button>
                        <button class="quiet" id="archive-chat" type="button">Archivar</button>
                        <button class="quiet" id="export-chat" type="button">Exportar</button>
                        <button class="quiet" id="delete-chat" type="button">Borrar del historial</button>
                    </div>
                </details>
            </div>
            <div id="transcript" aria-label="Conversation"></div>
            <div id="welcome" aria-hidden="true"><img src="${logo}" alt=""></div>
            <div class="compose-area">
                <p id="chat-error" role="status" hidden></p>
                <button id="retry" class="quiet" type="button" hidden>Preparar reintento</button>
                <form id="composer">
                    <div id="attachments" hidden></div>
                    <details id="instruction-settings" hidden>
                        <summary>Instrucciones del nuevo chat</summary>
                        <textarea id="instructions" maxlength="4000" rows="2" aria-label="Instrucciones del nuevo chat"></textarea>
                    </details>
                    <textarea id="message" rows="2" maxlength="20000" aria-label="Message Codex" placeholder="Message Codex"></textarea>
                    <div class="composer-controls">
                        <button id="attach" class="quiet" type="button" aria-label="Attach images" title="Attach images">${icon("plus")}</button>
                        <input id="files" type="file" multiple hidden>
                        <button id="editor-selection" class="quiet" type="button" aria-label="Adjuntar selecci&#243;n del editor" title="Adjuntar selecci&#243;n del editor">${icon("edit")}</button>
                        <div id="composer-permissions"></div>
                        <div class="model-controls">
                            <select id="model" aria-label="Model"><option value="">Default model</option></select>
                            <select id="effort" aria-label="Reasoning effort" hidden></select>
                        </div>
                        <button id="send" class="send" type="submit" aria-label="Send" title="Send" disabled>${icon("send")}</button>
                        <button id="stop" class="send" type="button" aria-label="Stop" title="Stop" hidden>${icon("stop")}</button>
                    </div>
                </form>
            </div>
        </div>
        <p id="chat-status" class="chat-status" role="status"></p>
        <div id="standalone-permissions">
            <div id="permissions-control" hidden>
                <button id="permissions" class="quiet" type="button" aria-expanded="false" aria-controls="permissions-panel">Permisos</button>
                <div id="permissions-panel" class="popup" role="group" aria-labelledby="permissions-title" hidden>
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
    <script nonce="${nonce}" src="${script}"></script>
</body>
</html>`;
}

module.exports = { activate };
