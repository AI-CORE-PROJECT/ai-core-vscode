const vscode = acquireVsCodeApi();
const get = id => document.getElementById(id);
function icon(name) {
    const namespace = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(namespace, 'svg');
    const use = document.createElementNS(namespace, 'use');
    svg.setAttribute('class', 'ui-icon');
    svg.setAttribute('aria-hidden', 'true');
    svg.setAttribute('focusable', 'false');
    use.setAttribute('href', '#icon-' + name);
    svg.append(use);
    return svg;
}
const setup = get('setup');
const settings = get('settings');
const provider = get('provider');
const profileButton = get('profile-button');
const profileMenu = get('profile-menu');

function toggleHeaderPanel(panel) {
    settings.hidden = panel !== settings;
    profileMenu.hidden = panel !== profileMenu;
    setup.setAttribute('aria-expanded', String(!settings.hidden));
    profileButton.setAttribute('aria-expanded', String(!profileMenu.hidden));
    if (panel === settings) provider.focus();
    if (panel === profileMenu) get('profile-settings').focus();
}

setup.addEventListener('click', () => toggleHeaderPanel(settings.hidden ? settings : null));
profileButton.addEventListener('click', () => toggleHeaderPanel(profileMenu.hidden ? profileMenu : null));
get('profile-settings').addEventListener('click', () => toggleHeaderPanel(settings));
document.addEventListener('click', event => {
    if (![setup, settings, profileButton, profileMenu].some(element => element.contains(event.target))) {
        toggleHeaderPanel(null);
    }
});
document.addEventListener('keydown', event => {
    if (event.key !== 'Escape' || (settings.hidden && profileMenu.hidden)) return;
    const trigger = settings.hidden ? profileButton : setup;
    toggleHeaderPanel(null);
    trigger.focus();
});

provider.addEventListener('change', () => {
    vscode.postMessage({ type: 'select', provider: provider.value });
});
for (const [id, type] of [['login', 'login'], ['logout', 'logout'], ['account-cli', 'account']]) {
    get(id).addEventListener('click', () => {
        toggleHeaderPanel(null);
        vscode.postMessage({ type, provider: provider.value });
    });
}
get('keybindings').addEventListener('click', () => {
    toggleHeaderPanel(null);
    vscode.postMessage({ type: 'keybindings' });
});
get('refresh').addEventListener('click', () => vscode.postMessage({ type: 'refresh' }));

const statuses = {
    loading: ['Consultando cuenta...', ''],
    missing: ['CLI no disponible', 'Instala el CLI del proveedor o configura la ruta de su ejecutable en VS Code.'],
    signedOut: ['Sin sesi\u00f3n iniciada', ''],
    connected: ['Conectado', ''],
    manual: ['Cuenta gestionada en Copilot CLI', 'Abre Copilot CLI para consultar o cambiar la cuenta.'],
    error: ['Cuenta no disponible', 'Comprueba el CLI del proveedor y actualiza la cuenta.'],
};
let profileStatus = 'loading';

window.addEventListener('message', ({ data }) => {
    if (!data.provider) return;
    const [label, description] = statuses[data.status] ?? statuses.error;
    profileStatus = data.status;
    provider.value = data.provider;
    get('profile-provider').textContent = data.name;
    get('profile-account').textContent = data.account || '';
    get('profile-account').hidden = !data.account;
    get('profile-plan').textContent = data.plan || '';
    get('profile-plan').hidden = !data.plan;
    get('profile-status').textContent = label;
    get('profile-description').textContent = description;
    get('profile-description').hidden = !description;
    get('login').hidden = data.status === 'connected' || data.status === 'missing';
    get('logout').hidden = !['connected', 'manual'].includes(data.status);
    get('account-cli').hidden = data.provider !== 'copilot' || data.status !== 'manual';
});

const form = get('composer');
const input = get('message');
const transcript = get('transcript');
const chatError = get('chat-error');
const model = get('model');
const permissions = get('permissions');
const permissionsPanel = get('permissions-panel');
const permissionsControl = get('permissions-control');
const permissionOptions = get('permission-options');
const providerPermissions = {
    codex: {
        docs: 'https://learn.chatgpt.com/docs/permission-modes',
        options: [
            ['manual', 'manual', 'Solicitar aprobaci\u00f3n', 'Pedir confirmaci\u00f3n antes de editar archivos externos y usar internet'],
            ['automatic', 'automatic', 'Aprobar autom\u00e1ticamente', 'Enviar a revisi\u00f3n autom\u00e1tica las solicitudes compatibles'],
            ['full', 'shield', 'Acceso completo', 'Acceder sin restricciones a internet y a los archivos del ordenador'],
        ],
    },
    claude: {
        docs: 'https://code.claude.com/docs/en/permissions',
        options: [
            ['default', 'manual', 'Manual', 'Pedir permiso antes de editar archivos o ejecutar comandos'],
            ['plan', 'plan', 'Plan', 'Explorar y preparar un plan sin editar archivos'],
            ['acceptEdits', 'edit', 'Aceptar ediciones', 'Aprobar autom\u00e1ticamente las ediciones de archivos'],
            ['auto', 'automatic', 'Autom\u00e1tico', 'Revisar autom\u00e1ticamente las solicitudes compatibles'],
            ['bypassPermissions', 'shield', 'Omitir permisos', 'Omitir las solicitudes de permiso cuando la configuraci\u00f3n lo permite'],
        ],
    },
    copilot: {
        docs: 'https://docs.github.com/en/copilot/how-tos/copilot-cli/use-copilot-cli/allowing-tools',
        options: [
            ['default', 'manual', 'Aprobaci\u00f3n manual', 'Pedir permiso para usar herramientas a\u00fan no autorizadas'],
            ['assisted', 'automatic', 'Permisos asistidos', 'Revisar autom\u00e1ticamente las solicitudes compatibles'],
            ['allow-all', 'shield', 'Permitir todo', 'Autorizar herramientas, rutas y URL seg\u00fan la configuraci\u00f3n de Copilot CLI'],
        ],
    },
};
let permissionProvider;
const effort = get('effort');
const replies = new Map();
const activities = new Map();
const conversations = new Map();
const drafts = new Map();
const conversationPermissions = new Map();
const maxImageBytes = 5 * 1024 * 1024;
const textExtensions = /\.(?:txt|md|csv|tsv|json|jsonl|xml|ya?ml|toml|ini|log|html?|css|scss|js|jsx|mjs|cjs|ts|tsx|py|rb|rs|go|java|kt|cs|cpp|c|h|hpp|sql|sh|ps1|swift|php|vue|svelte|diff|patch)$/i;
const supportedImage = /^image\/(png|jpeg|webp|gif)$/;
let conversation = crypto.randomUUID();
let activeProvider;
let activeName;
let previousSubmission;
let fileContext = [];
let turnUsage;
const turnItems = [];
let historyRevision = 0;
let attachments = [];
let models = [];
let busy = false;
let readingImages = false;
let requestedModels = false;
let submitting = false;
let turnStatus;
let turnStarted;

function thumbnail({ url, name }) {
    const image = document.createElement('img');
    image.src = url;
    image.alt = name;
    return image;
}

function appendInline(container, text) {
    const tokens = /(`[^`\n]+`|\*\*[^*\n]+\*\*|\[[^\]\n]+\]\(https?:\/\/[^\s)]+\))/g;
    for (const token of text.split(tokens)) {
        if (token.startsWith('`') && token.endsWith('`') && token.length > 2) {
            const code = document.createElement('code');
            code.textContent = token.slice(1, -1);
            container.append(code);
        } else if (token.startsWith('**') && token.endsWith('**') && token.length > 4) {
            const strong = document.createElement('strong');
            strong.textContent = token.slice(2, -2);
            container.append(strong);
        } else {
            const link = /^\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)$/.exec(token);
            if (link) {
                const anchor = document.createElement('a');
                anchor.textContent = link[1];
                anchor.href = link[2];
                anchor.rel = 'noopener noreferrer';
                container.append(anchor);
            } else {
                container.append(token);
            }
        }
    }
}

function highlightCode(code) {
    const source = code.textContent;
    const tokens = /("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|\/\/[^\n]*|\b(?:const|let|var|function|class|return|if|else|throw|new|import|from|export|async|await|for|while|def|print|true|false|null|None)\b|\b\d+(?:\.\d+)?\b)/g;
    code.replaceChildren();
    let cursor = 0;
    for (const match of source.matchAll(tokens)) {
        code.append(source.slice(cursor, match.index));
        const span = document.createElement('span');
        span.className = /^['"]/.test(match[0]) ? 'code-string'
            : match[0].startsWith('//') ? 'code-comment'
                : /^\d/.test(match[0]) ? 'code-number' : 'code-keyword';
        span.textContent = match[0];
        code.append(span);
        cursor = match.index + match[0].length;
    }
    code.append(source.slice(cursor));
}

function tableCells(line) {
    return line.trim().replace(/^\||\|$/g, '').split(/(?<!\\)\|/).map(cell => cell.trim().replace(/\\\|/g, '|'));
}

function addTableRow(section, cells, tag, columns) {
    const row = document.createElement('tr');
    for (let index = 0; index < columns; index++) {
        const cell = document.createElement(tag);
        appendInline(cell, cells[index] ?? '');
        row.append(cell);
    }
    section.append(row);
}

function renderReply(body, text) {
    body.replaceChildren();
    let code;
    let list;
    let paragraph;
    const lines = text.split('\n');
    for (let index = 0; index < lines.length; index++) {
        const line = lines[index];
        if (/^\s*```/.test(line)) {
            if (code) {
                code.textContent = code.textContent.slice(0, -1);
                highlightCode(code);
                code = undefined;
            } else {
                const pre = document.createElement('pre');
                code = document.createElement('code');
                pre.append(code);
                body.append(pre);
            }
            list = paragraph = undefined;
            continue;
        }
        if (code) {
            code.textContent += line + '\n';
            continue;
        }
        if (line.includes('|') && index + 1 < lines.length) {
            const cells = tableCells(line);
            const divider = tableCells(lines[index + 1]);
            if (cells.length > 1 && cells.length === divider.length && divider.every(cell => /^:?-{3,}:?$/.test(cell))) {
                const wrapper = document.createElement('div');
                wrapper.className = 'table-scroll';
                const table = document.createElement('table');
                const head = document.createElement('thead');
                const rows = document.createElement('tbody');
                addTableRow(head, cells, 'th', cells.length);
                index += 2;
                while (index < lines.length && lines[index].includes('|') && lines[index].trim()) {
                    addTableRow(rows, tableCells(lines[index]), 'td', cells.length);
                    index++;
                }
                index--;
                table.append(head, rows);
                wrapper.append(table);
                body.append(wrapper);
                list = paragraph = undefined;
                continue;
            }
        }
        const item = /^\s*(?:([-*+])|(\d+)[.)])\s+(.+)$/.exec(line);
        if (item) {
            const tag = item[2] ? 'OL' : 'UL';
            if (list?.tagName !== tag) {
                list = document.createElement(tag);
                if (item[2]) list.start = Number(item[2]);
                body.append(list);
            }
            const entry = document.createElement('li');
            appendInline(entry, item[3]);
            list.append(entry);
            paragraph = undefined;
            continue;
        }
        list = undefined;
        if (!line.trim()) {
            paragraph = undefined;
            continue;
        }
        const heading = /^(#{1,6})\s+(.+)$/.exec(line);
        if (heading) {
            const element = document.createElement('h' + Math.min(6, heading[1].length + 1));
            appendInline(element, heading[2]);
            body.append(element);
            paragraph = undefined;
            continue;
        }
        if (!paragraph) {
            paragraph = document.createElement('p');
            body.append(paragraph);
        } else {
            paragraph.append('\n');
        }
        appendInline(paragraph, line);
    }
    if (code) highlightCode(code);
}

function addMessage(author, text, images = []) {
    const article = document.createElement('article');
    const body = document.createElement('div');
    const fromUser = author === 'You';
    article.className = fromUser ? 'user-message' : 'assistant-message';
    article.setAttribute('aria-label', author);
    body.className = 'message-body';
    body.textContent = text;
    article.append(body);
    for (const url of images) article.append(thumbnail({ url, name: 'Attached image' }));
    transcript.append(article);
    get('welcome').hidden = true;
    return { article, body, text };
}

function addCopyAction(reply) {
    const copy = document.createElement('button');
    copy.type = 'button';
    copy.className = 'quiet copy-reply';
    copy.append(icon('copy'), 'Copy');
    copy.setAttribute('aria-label', 'Copy response');
    copy.addEventListener('click', async () => {
        try {
            await navigator.clipboard.writeText(reply.text);
            copy.replaceChildren(icon('check'), 'Copied');
        } catch {
            copy.textContent = 'Copy failed';
        }
    });
    reply.article.append(copy);
}

function showTurnDuration() {
    if (!turnStatus) return;
    const seconds = Math.round((performance.now() - turnStarted) / 1000);
    const duration = seconds < 60 ? seconds + 's' : Math.floor(seconds / 60) + 'm ' + seconds % 60 + 's';
    turnStatus.textContent = 'Worked for ' + duration;
}

function updateControls() {
    const locked = busy || submitting;
    provider.disabled = locked;
    for (const id of ['login', 'logout', 'account-cli']) {
        get(id).disabled = locked || ['loading', 'missing'].includes(profileStatus);
    }
    get('refresh').disabled = locked;
    get('back').disabled = locked || readingImages;
    get('new').disabled = locked || readingImages || get('chat').hidden;
    for (const button of get('history').children) button.disabled = locked || readingImages;
    get('attach').disabled = locked || readingImages;
    get('editor-selection').disabled = locked || readingImages;
    get('rename-chat').disabled = locked || readingImages;
    get('archive-chat').disabled = locked || readingImages;
    get('delete-chat').disabled = locked || readingImages;
    get('retry').disabled = locked || readingImages;
    get('send').disabled = locked || readingImages || (!input.value.trim() && !attachments.length && !fileContext.length);
    get('send').hidden = locked;
    get('stop').hidden = !locked;
    input.readOnly = locked;
    model.disabled = locked;
    permissions.disabled = locked;
    if (locked) togglePermissions(false);
    effort.disabled = locked;
}

function showError(message) {
    chatError.textContent = message;
    chatError.hidden = !message;
}

function renderAttachments() {
    const tray = get('attachments');
    tray.replaceChildren();
    for (const attachment of attachments) {
        const item = document.createElement('div');
        const remove = document.createElement('button');
        remove.type = 'button';
        remove.append(icon('close'));
        remove.setAttribute('aria-label', 'Remove ' + attachment.name);
        remove.addEventListener('click', () => {
            if (busy || submitting) return;
            attachments = attachments.filter(entry => entry !== attachment);
            renderAttachments();
        });
        item.append(thumbnail(attachment), remove);
        tray.append(item);
    }
    for (const file of fileContext) {
        const item = document.createElement('span');
        const remove = document.createElement('button');
        item.className = 'file-chip';
        remove.type = 'button';
        remove.append(icon('close'));
        remove.setAttribute('aria-label', 'Quitar ' + file.name);
        remove.addEventListener('click', () => {
            if (busy || submitting) return;
            fileContext = fileContext.filter(entry => entry !== file);
            renderAttachments();
        });
        item.append(file.name, remove);
        tray.append(item);
    }
    tray.hidden = !attachments.length && !fileContext.length;
    updateControls();
}

function readImage(file) {
    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve({ name: file.name || 'Pasted image', url: reader.result });
        reader.onerror = reject;
        reader.readAsDataURL(file);
    });
}

async function attachImages(files) {
    if (busy || submitting || readingImages || !files.length) return;
    readingImages = true;
    updateControls();
    showError('');
    try {
        for (const file of files) {
            if (supportedImage.test(file.type)) {
                if (attachments.length >= 4 || !file.size || file.size > maxImageBytes) {
                    showError('Adjunta hasta cuatro im\u00e1genes de 5 MB cada una.');
                    continue;
                }
                attachments.push(await readImage(file));
            } else if (textExtensions.test(file.name) && file.size && file.size <= 32000 && fileContext.length < 3) {
                const text = await file.text();
                if (text.includes('\0')) showError('El archivo no contiene texto legible.');
                else fileContext.push({ name: file.name, text });
            } else {
                showError('Adjunta PNG, JPEG, WebP, GIF o hasta tres archivos de texto o c\u00f3digo de 32 KB cada uno.');
            }
        }
    } catch {
        showError('Could not read the image.');
    } finally {
        readingImages = false;
        renderAttachments();
    }
}

get('attach').addEventListener('click', () => get('files').click());
get('files').addEventListener('change', event => {
    void attachImages([...event.target.files]);
    event.target.value = '';
});
input.addEventListener('paste', event => {
    const files = [...event.clipboardData.files];
    if (!files.length) return;
    if (!event.clipboardData.getData('text/plain')) event.preventDefault();
    void attachImages(files);
});
form.addEventListener('dragover', event => {
    if (event.dataTransfer.types.includes('Files')) event.preventDefault();
});
form.addEventListener('drop', event => {
    if (!event.dataTransfer.files.length) return;
    event.preventDefault();
    void attachImages([...event.dataTransfer.files]);
});

function currentEntry() {
    return conversations.get(conversation);
}

function saveHistory() {
    historyRevision++;
    const persistent = get('save-history').checked;
    const entries = persistent ? [...conversations].map(([id, entry]) => [id, {
        provider: entry.provider, title: entry.title, archived: entry.archived,
        instructions: entry.instructions,
        records: entry.records.map(({ images, context, detail, ...record }) =>
            record.label === 'Estado del turno' ? { ...record, detail } : record),
    }]) : [];
    vscode.postMessage({ type: 'history-save', entries, persistent });
}

function describeRecord(record) {
    if (record.role === 'user') {
        return '## Usuario\n\n' + record.text + (record.fileNames?.length ? '\n\nAdjuntos: ' + record.fileNames.join(', ') : '');
    }
    if (record.role === 'assistant') return '## Asistente\n\n' + record.text;
    return '## ' + record.label + '\n\n' + (record.detail || '');
}

function addRecord(record, index) {
    if (record.role === 'tool') {
        const details = document.createElement('details');
        const title = document.createElement('summary');
        const detail = document.createElement('pre');
        details.className = 'tool-activity';
        title.textContent = record.label + (record.status ? ' - ' + record.status : '');
        detail.textContent = record.detail || '';
        detail.hidden = !record.detail;
        details.append(title, detail);
        transcript.append(details);
        return;
    }
    const message = addMessage(record.role === 'user' ? 'You' : activeName, record.text, record.images);
    if (record.role === 'assistant') {
        renderReply(message.body, record.text);
        if (record.text) addCopyAction(message);
        for (const code of message.body.querySelectorAll('pre code')) {
            const actions = document.createElement('div');
            actions.className = 'code-actions';
            addAction(actions, 'Copiar c\u00f3digo', () => void navigator.clipboard.writeText(code.textContent)
                .catch(() => showError('No se pudo copiar.')));
            addAction(actions, 'Guardar c\u00f3digo', () => vscode.postMessage({ type: 'export', text: code.textContent }));
            code.closest('pre').after(actions);
        }
        if (record.interrupted) addAction(message.article, 'Respuesta interrumpida', null);
        const prompt = currentEntry().records.slice(0, index).findLastIndex(item => item.role === 'user');
        if (prompt >= 0) addAction(message.article, 'Regenerar', () => forkAt(prompt, true));
    } else {
        for (const name of record.fileNames ?? []) {
            const file = document.createElement('span');
            file.className = 'file-chip';
            file.textContent = name;
            message.article.append(file);
        }
        addCopyAction(message);
        addAction(message.article, 'Editar en una rama', () => forkAt(index, false));
    }
    addAction(message.article, 'Borrar mensaje', () => {
        if (!busy && !submitting) vscode.postMessage({ type: 'history-action', action: 'delete-message', id: conversation, index });
    });
}

function addAction(container, label, action) {
    const element = document.createElement(action ? 'button' : 'span');
    element.className = 'quiet message-action';
    element.textContent = label;
    if (action) {
        element.type = 'button';
        element.addEventListener('click', action);
    }
    container.append(element);
}

function forkAt(index, resend) {
    if (busy || submitting || readingImages) return;
    const original = currentEntry();
    const entry = original.records[index];
    const id = crypto.randomUUID();
    conversations.set(id, {
        provider: activeProvider, title: original.title.slice(0, 70) + ' (rama)',
        records: original.records.slice(0, index), instructions: original.instructions,
    });
    drafts.set(id, { text: entry.text, attachments: (entry.images ?? []).map(url => ({ url, name: 'Imagen' })),
        files: entry.context ?? [] });
    openConversation(id);
    saveHistory();
    if (resend) form.requestSubmit();
}

function renderTranscript() {
    transcript.replaceChildren();
    currentEntry()?.records.forEach(addRecord);
    get('welcome').hidden = !!transcript.childElementCount;
    transcript.scrollTop = transcript.scrollHeight;
}

function openConversation(id) {
    if (input.value || attachments.length || fileContext.length) {
        drafts.set(conversation, { text: input.value, attachments, files: fileContext, instructions: get('instructions').value });
    } else if (!get('instructions').value) {
        drafts.delete(conversation);
    } else {
        drafts.set(conversation, { instructions: get('instructions').value });
    }
    conversation = id;
    renderPermissions();
    togglePermissions(false);
    const draft = drafts.get(id);
    input.value = draft?.text ?? '';
    attachments = draft?.attachments ?? [];
    fileContext = draft?.files ?? [];
    get('instructions').value = currentEntry()?.instructions ?? draft?.instructions ?? '';
    get('instruction-settings').hidden = !!currentEntry() || activeProvider === 'copilot';
    get('retry').hidden = true;
    previousSubmission = undefined;
    renderAttachments();
    renderTranscript();
    replies.clear();
    showError('');
    renderHistory();
    if (!get('chat').hidden) input.focus();
}

function renderHistory() {
    const history = get('history');
    const query = get('history-search').value.toLowerCase().trim();
    const entries = [...conversations].reverse().filter(([, entry]) => entry.provider === activeProvider);
    history.replaceChildren();
    for (const [id, entry] of entries) {
        if (entry.archived && !get('show-archived').checked) continue;
        if (query && !entry.title.toLowerCase().includes(query) &&
            !entry.records.some(record => record.text?.toLowerCase().includes(query))) continue;
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'quiet history-item';
        button.textContent = entry.title;
        if (id === conversation) button.setAttribute('aria-current', 'true');
        button.addEventListener('click', () => openConversation(id));
        history.append(button);
    }
    const active = currentEntry();
    get('recent').hidden = !!active || !entries.length;
    get('conversation-bar').hidden = !active;
    get('conversation-title').textContent = active?.title ?? '';
    get('archive-chat').textContent = active?.archived ? 'Desarchivar' : 'Archivar';
    input.placeholder = active ? 'Pedir cambios de seguimiento' : 'Escribir a ' + (activeName || 'AI-CORE');
    updateControls();
}

function openStart() {
    openConversation(crypto.randomUUID());
}

get('new').addEventListener('click', openStart);
get('back').addEventListener('click', openStart);
get('history-search').addEventListener('input', renderHistory);
get('show-archived').addEventListener('change', renderHistory);
get('save-history').addEventListener('change', saveHistory);
get('editor-selection').addEventListener('click', () => vscode.postMessage({ type: 'selection' }));
get('history-toggle').addEventListener('click', event => {
    const history = get('history');
    history.hidden = !history.hidden;
    event.currentTarget.setAttribute('aria-expanded', String(!history.hidden));
});
for (const [button, action] of [['rename-chat', 'rename'], ['delete-chat', 'delete']]) {
    get(button).addEventListener('click', () => {
        get('chat-actions').open = false;
        vscode.postMessage({ type: 'history-action', action, id: conversation, title: currentEntry()?.title });
    });
}
get('archive-chat').addEventListener('click', () => {
    const entry = currentEntry();
    entry.archived = !entry.archived;
    get('chat-actions').open = false;
    saveHistory();
    if (entry.archived) openStart();
    else renderHistory();
});
get('export-chat').addEventListener('click', () => {
    const entry = currentEntry();
    get('chat-actions').open = false;
    vscode.postMessage({ type: 'export', text: '# ' + entry.title + '\n\n' + entry.records.map(describeRecord).join('\n\n') });
});
get('retry').addEventListener('click', () => {
    if (!previousSubmission || busy || submitting) return;
    if (previousSubmission.index !== undefined) forkAt(previousSubmission.index, false);
    else {
        input.value = previousSubmission.text;
        attachments = previousSubmission.attachments;
        fileContext = previousSubmission.files;
        renderAttachments();
        input.focus();
    }
    get('retry').hidden = true;
});

function updateEfforts() {
    const selected = models.find(entry => entry.model === model.value);
    const options = [new Option('Default effort', '')];
    for (const entry of selected?.supportedReasoningEfforts ?? []) {
        options.push(new Option(entry.reasoningEffort, entry.reasoningEffort));
    }
    effort.replaceChildren(...options);
    effort.hidden = options.length === 1;
}

model.addEventListener('change', updateEfforts);
function renderPermissions() {
    const profile = providerPermissions[permissionProvider];
    if (!profile) return;
    const canSelect = permissionProvider !== 'copilot';
    const mode = conversationPermissions.get(conversation) ?? (permissionProvider === 'claude' ? 'default' : 'manual');
    permissions.textContent = 'Permisos';
    permissionOptions.replaceChildren();
    for (const [id, iconName, label, description] of profile.options) {
        const option = document.createElement(canSelect ? 'button' : 'div');
        const content = document.createElement('span');
        const name = document.createElement('span');
        const detail = document.createElement('span');
        const check = document.createElement('span');
        name.textContent = label;
        detail.className = 'permission-description';
        detail.textContent = description;
        check.className = 'permission-check';
        check.append(icon('check'));
        check.setAttribute('aria-hidden', 'true');
        content.append(name, detail);
        option.className = 'permission-option';
        option.append(icon(iconName), content);
        if (canSelect) {
            option.type = 'button';
            option.classList.add('quiet');
            option.setAttribute('aria-pressed', String(id === mode));
            option.append(check);
            if (id === mode) permissions.textContent = label;
            option.addEventListener('click', () => {
                if (permissions.disabled) return;
                conversationPermissions.set(conversation, id);
                togglePermissions(false);
                renderPermissions();
                permissions.focus();
            });
        }
        permissionOptions.append(option);
    }
}

function showProviderPermissions(id, name, connected) {
    const slot = get(connected ? 'composer-permissions' : 'standalone-permissions');
    if (permissionProvider === id && permissionsControl.parentElement === slot) return;
    togglePermissions(false);
    permissionProvider = id;
    const profile = providerPermissions[id];
    get('permissions-title').textContent = 'Permisos de ' + name;
    get('permissions-docs').href = profile.docs;
    const note = get('permissions-note');
    note.hidden = id !== 'copilot';
    note.textContent = 'Copilot aplica la configuraci\u00f3n de su CLI. AI-CORE muestra las solicitudes de permiso de la sesi\u00f3n.';
    permissionsControl.hidden = id === 'codex' && !connected;
    slot.append(permissionsControl);
    renderPermissions();
}

function togglePermissions(open) {
    permissionsPanel.hidden = !open;
    permissions.setAttribute('aria-expanded', String(open));
    if (open) (permissionsPanel.querySelector('[aria-pressed="true"]') ?? get('permissions-docs')).focus();
}

permissions.addEventListener('click', () => togglePermissions(permissionsPanel.hidden));
document.addEventListener('click', event => {
    if (!permissionsPanel.contains(event.target) && !permissions.contains(event.target)) togglePermissions(false);
});
permissionsControl.addEventListener('focusout', event => {
    if (!permissionsPanel.contains(event.relatedTarget) && event.relatedTarget !== permissions) togglePermissions(false);
});
permissionsControl.addEventListener('keydown', event => {
    if (event.key !== 'Escape' || permissionsPanel.hidden) return;
    event.preventDefault();
    togglePermissions(false);
    permissions.focus();
});
input.addEventListener('input', updateControls);
input.addEventListener('keydown', event => {
    if (event.key !== 'Enter' || event.shiftKey || event.isComposing || event.keyCode === 229) return;
    event.preventDefault();
    form.requestSubmit();
});
form.addEventListener('submit', event => {
    event.preventDefault();
    if (get('send').disabled) return;
    submitting = true;
    showError('Conectando con ' + activeName + '...');
    get('retry').hidden = true;
    previousSubmission = { text: input.value, attachments, files: fileContext };
    updateControls();
    const entry = currentEntry();
    const prior = (entry?.records ?? []).filter(record => record.role !== 'tool').map(describeRecord).join('\n\n').slice(-94000);
    vscode.postMessage({
        type: 'send',
        conversation: entry?.runtimeId ?? conversation,
        text: input.value,
        context: fileContext.map(file => '[' + file.name + ']\n' + file.text).join('\n\n'),
        prior: prior && 'Historial anterior de la conversaci\u00f3n:\n' + prior,
        instructions: entry?.instructions ?? get('instructions').value,
        images: attachments.map(({ url }) => url),
        model: model.value,
        effort: effort.value,
        permissionMode: conversationPermissions.get(conversation),
    });
});
get('stop').addEventListener('click', () => vscode.postMessage({ type: 'stop' }));

window.addEventListener('message', ({ data }) => {
    switch (data.type) {
        case 'models': {
            const selectedModel = model.value;
            models = data.models;
            model.replaceChildren(new Option('Modelo predeterminado', ''), ...models.map(entry =>
                new Option(entry.displayName || entry.model, entry.model)));
            if (models.some(entry => entry.model === selectedModel)) model.value = selectedModel;
            updateEfforts();
            break;
        }
        case 'history-load':
            get('save-history').checked = data.persistent;
            if (!historyRevision) {
                for (const [id, entry] of data.entries ?? []) {
                    if (entry?.title && Array.isArray(entry.records) && !conversations.has(id)) conversations.set(id, entry);
                }
                renderHistory();
            }
            break;
        case 'history-action': {
            const entry = conversations.get(data.id);
            if (!entry || busy || submitting) break;
            if (data.action === 'rename') entry.title = data.title;
            if (data.action === 'delete-message' && entry.records[data.index]) {
                entry.records.splice(data.index, 1);
                entry.runtimeId = crypto.randomUUID();
                if (conversation === data.id) renderTranscript();
            }
            if (data.action === 'delete') {
                conversations.delete(data.id);
                drafts.delete(data.id);
                conversationPermissions.delete(data.id);
                if (conversation === data.id) openStart();
            }
            saveHistory();
            renderHistory();
            break;
        }
        case 'notice':
            showError(data.text);
            break;
        case 'selection':
            if (fileContext.length >= 3) showError('Adjunta hasta tres archivos o selecciones.');
            else if (!busy && !submitting) {
                fileContext.push({ name: data.name, text: data.text });
                renderAttachments();
            }
            break;
        case 'usage':
            turnUsage = data;
            break;
        case 'sent':
            submitting = false;
            drafts.delete(conversation);
            busy = true;
            showError('');
            replies.clear();
            activities.clear();
            turnItems.length = 0;
            input.value = '';
            attachments = [];
            renderAttachments();
            if (!conversations.has(conversation)) {
                conversations.set(conversation, {
                    title: data.text.slice(0, 80) || 'Conversaci\u00f3n con adjuntos',
                    provider: activeProvider,
                    instructions: get('instructions').value,
                    records: [],
                });
            }
            previousSubmission.index = currentEntry().records.length;
            currentEntry().records.push({
                role: 'user', text: data.text, images: data.images, context: previousSubmission.files,
                fileNames: previousSubmission.files.map(file => file.name),
            });
            fileContext = [];
            renderAttachments();
            get('instruction-settings').hidden = true;
            addMessage('You', data.text, data.images);
            turnUsage = undefined;
            turnStarted = performance.now();
            turnStatus = document.createElement('p');
            turnStatus.className = 'turn-status';
            turnStatus.setAttribute('role', 'status');
            turnStatus.textContent = 'Generando...';
            transcript.append(turnStatus);
            transcript.scrollTop = transcript.scrollHeight;
            renderHistory();
            break;
        case 'activity': {
            const follow = transcript.scrollHeight - transcript.scrollTop - transcript.clientHeight < 48;
            if (!activities.has(data.item)) {
                const entry = document.createElement('details');
                const title = document.createElement('summary');
                const detail = document.createElement('pre');
                entry.className = 'tool-activity';
                entry.append(title, detail);
                transcript.append(entry);
                const activity = { role: 'tool', title, detail };
                turnItems.push(activity);
                activities.set(data.item, activity);
            }
            const activity = activities.get(data.item);
            activity.label = data.label || activity.label || 'Herramienta';
            activity.status = data.status || activity.status || '';
            activity.content = data.append ? (activity.content || '') + (data.detail || '') : data.detail || activity.content;
            const status = activity.status === 'inProgress' ? 'En ejecuci\u00f3n' : activity.status;
            activity.title.textContent = activity.label + ' - ' + status;
            activity.detail.textContent = activity.content || '';
            activity.detail.hidden = !activity.content;
            if (follow) transcript.scrollTop = transcript.scrollHeight;
            break;
        }
        case 'delta':
        case 'reply': {
            const follow = transcript.scrollHeight - transcript.scrollTop - transcript.clientHeight < 48;
            if (!replies.has(data.item)) {
                const reply = { ...addMessage(activeName, ''), role: 'assistant' };
                replies.set(data.item, reply);
                turnItems.push(reply);
            }
            const reply = replies.get(data.item);
            reply.text = data.type === 'delta' ? reply.text + data.text : data.text;
            if (data.type === 'reply') renderReply(reply.body, reply.text);
            else reply.body.textContent = reply.text;
            if (follow) transcript.scrollTop = transcript.scrollHeight;
            break;
        }
        case 'done': {
            showTurnDuration();
            const entry = currentEntry();
            if (turnStatus && entry) {
                for (const item of turnItems) {
                    if (item.role === 'tool') {
                        entry.records.push({ role: 'tool', label: item.label, detail: item.content, status: item.status });
                    } else if (item.text) {
                        entry.records.push({
                            role: 'assistant', text: item.text,
                            interrupted: !!data.interrupted || !!data.error || !!data.truncated,
                        });
                    }
                }
                const meta = [turnStatus.textContent];
                if (Number.isFinite(turnUsage?.input)) meta.push(turnUsage.input + ' tokens de entrada');
                if (Number.isFinite(turnUsage?.output)) meta.push(turnUsage.output + ' tokens de salida');
                if (Number.isFinite(turnUsage?.used) && Number.isFinite(turnUsage?.size)) {
                    meta.push(turnUsage.used + ' de ' + turnUsage.size + ' tokens de contexto');
                }
                if (Number.isFinite(turnUsage?.cost)) meta.push('USD ' + turnUsage.cost.toFixed(4));
                if (data.interrupted) meta.push('Interrumpido');
                if (data.truncated) meta.push('L\u00edmite de generaci\u00f3n alcanzado');
                entry.records.push({ role: 'tool', label: 'Estado del turno', detail: meta.join(' - ') });
                saveHistory();
                const scroll = transcript.scrollTop;
                const follow = transcript.scrollHeight - scroll - transcript.clientHeight < 48;
                renderTranscript();
                if (!follow) transcript.scrollTop = scroll;
            }
            turnItems.length = 0;
            turnStatus = undefined;
            replies.clear();
            activities.clear();
            submitting = false;
            busy = false;
            get('retry').hidden = !(previousSubmission && (data.error || data.interrupted || data.truncated));
            updateControls();
            showError(data.error || (data.truncated ? 'Se alcanz\u00f3 el l\u00edmite de generaci\u00f3n.' : ''));
            input.focus();
            break;
        }
        default: {
            if (!data.provider) break;
            const connected = data.status === 'connected' || (data.provider === 'copilot' && data.status === 'manual');
            if (activeProvider !== data.provider) {
                activeProvider = data.provider;
                activeName = data.name;
                requestedModels = false;
                models = [];
                model.replaceChildren(new Option('Modelo predeterminado', ''));
                updateEfforts();
                openStart();
            }
            get('active-provider').textContent = data.name;
            get('chat').hidden = !connected;
            showProviderPermissions(data.provider, data.name, connected);
            get('chat-status').hidden = connected;
            get('chat-status').textContent = data.status === 'loading' ? 'Consultando cuenta...'
                : 'Conecta ' + data.name + ' desde Perfil para empezar.';
            updateControls();
            if (connected && !requestedModels) {
                requestedModels = true;
                vscode.postMessage({ type: 'models' });
            } else if (!connected && data.status !== 'loading') {
                requestedModels = false;
            }
        }
    }
});

vscode.postMessage({ type: 'history-load' });
vscode.postMessage({ type: 'refresh' });
