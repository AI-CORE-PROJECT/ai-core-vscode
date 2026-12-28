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
const saveHistorySetting = get('save-history');
const notificationsSetting = get('turn-notifications');
let appliedProvider = provider.value;
let historyPersistent = true;
let providerHistoryStatus = '';
let requestedProviderHistory = false;
let appliedNotifications;
const headerProvider = get('active-provider');
const attachMenu = get('attach-menu');
const modelPicker = get('model-picker');
const modelMenu = get('model-menu');
let settingsTrigger = setup;
const usageButton = get('usage-button');
const usageDialog = get('usage-dialog');
const claudeNativeUsage = get('claude-native-usage');
let usageRequestId = 0;
let quotaWarningTimer;
let usagePage = 0;

function showUsagePage(index) {
    const windows = get('usage-windows').children;
    usagePage = Math.max(0, Math.min(index, windows.length - 1));
    for (const [page, row] of [...windows].entries()) row.hidden = page !== usagePage;
    get('usage-pages').hidden = windows.length < 2;
    get('usage-page').textContent = (usagePage + 1) + ' / ' + windows.length;
    get('usage-prev').disabled = usagePage === 0;
    get('usage-next').disabled = usagePage >= windows.length - 1;
}

get('usage-prev').addEventListener('click', () => showUsagePage(usagePage - 1));
get('usage-next').addEventListener('click', () => showUsagePage(usagePage + 1));

function updateQuotaWarning(windows) {
    clearTimeout(quotaWarningTimer);
    const now = Date.now();
    const activeWindows = windows.filter(({ unlimited, usedPercent, resetsAt }) =>
        !unlimited && Number.isFinite(usedPercent) && (!resetsAt || resetsAt * 1000 > now));
    const warnings = activeWindows.filter(({ usedPercent }) => usedPercent >= 90);
    get('quota-preview').hidden = !activeWindows.length;
    if (activeWindows.length) {
        const remaining = Math.max(0, Math.min(100, 100 - activeWindows[0].usedPercent));
        get('quota-meter').value = remaining;
        get('quota-remaining').textContent = new Intl.NumberFormat('es', {
            style: 'percent', maximumFractionDigits: 1,
        }).format(remaining / 100) + ' disponible';
    }
    get('usage-warning').hidden = warnings.length === 0;
    const label = warnings.length ? 'Uso de cuota: cuota próxima a agotarse' : 'Uso de cuota';
    usageButton.setAttribute('aria-label', label);
    usageButton.title = label;
    get('usage-label').textContent = label;
    const settingsLabel = warnings.length ? 'Ajustes · ' + label : 'Ajustes';
    setup.title = settingsLabel;
    setup.setAttribute('aria-label', settingsLabel);
    const nextReset = Math.min(...activeWindows.map(({ resetsAt }) => resetsAt ? resetsAt * 1000 : Infinity));
    if (Number.isFinite(nextReset)) {
        quotaWarningTimer = setTimeout(() => updateQuotaWarning(windows), Math.min(nextReset - now, 2147483647));
    }
}

usageButton.addEventListener('click', () => {
    get('usage-status').textContent = 'Consultando cuota…';
    get('usage-windows').replaceChildren();
    showUsagePage(0);
    claudeNativeUsage.hidden = true;
    usageDialog.showModal();
    vscode.postMessage({ type: 'account-quota', requestId: ++usageRequestId });
});
get('usage-close').addEventListener('click', () => usageDialog.close());
usageDialog.addEventListener('close', () => usageButton.focus());
claudeNativeUsage.addEventListener('click', () => {
    usageDialog.close();
    vscode.postMessage({ type: 'claude-native-usage' });
});

function usageWindowLabel(minutes, index) {
    if (!minutes) return index === 0 ? 'Límite principal' : 'Límite secundario';
    const units = [[10080, 'week'], [1440, 'day'], [60, 'hour'], [1, 'minute']];
    const [size, unit] = units.find(([size]) => minutes % size === 0);
    return 'Periodo de ' + new Intl.NumberFormat('es', { style: 'unit', unit, unitDisplay: 'long' }).format(minutes / size);
}

window.addEventListener('message', ({ data }) => {
    if (data.type === 'quota-indicator') updateQuotaWarning(data.windows);
    if (data.type !== 'account-quota' || data.requestId !== usageRequestId || !usageDialog.open) return;
    const messages = {
        ready: data.name + (data.claudeNativeUsage ? ' · Última lectura del chat' : ''),
        signedOut: 'Inicia sesión en ' + data.name + ' desde Ajustes para consultar la cuota.',
        unavailable: data.claudeNativeUsage ? 'Claude Code aún no ha enviado porcentajes de cuota al chat.' :
            'No hay datos de cuota disponibles para ' + data.name + '.',
        error: 'No se pudo consultar la cuota de ' + data.name + '. Comprueba la sesión y la versión de su CLI.',
    };
    get('usage-status').textContent = messages[data.status];
    claudeNativeUsage.hidden = !data.claudeNativeUsage;
    for (const [index, quota] of data.windows.entries()) {
        const row = document.createElement('section');
        row.className = 'usage-window';
        const label = document.createElement('h2');
        label.textContent = quota.label || usageWindowLabel(quota.windowDurationMins, index);
        const value = document.createElement('p');
        const format = new Intl.NumberFormat('es', { maximumFractionDigits: 2 });
        if (quota.unlimited) {
            value.textContent = quota.used == null ? 'Sin límite' : format.format(quota.used) + ' usados · Sin límite';
            row.append(label, value);
        } else {
            value.textContent = new Intl.NumberFormat('es', { style: 'percent', maximumFractionDigits: 2 })
                .format(quota.usedPercent / 100) + ' usado';
            if (quota.limit != null) value.textContent += ' · ' + format.format(quota.used) + ' / ' + format.format(quota.limit);
            const progress = document.createElement('progress');
            progress.max = 100;
            progress.value = Math.min(quota.usedPercent, 100);
            progress.setAttribute('aria-label', label.textContent);
            row.append(label, value, progress);
        }
        if (Number.isFinite(quota.resetsAt)) {
            const reset = document.createElement('p');
            reset.className = 'usage-reset';
            reset.textContent = 'Se restablece el ' + new Intl.DateTimeFormat('es', {
                dateStyle: 'medium', timeStyle: 'short',
            }).format(new Date(quota.resetsAt * 1000));
            row.append(reset);
        }
        get('usage-windows').append(row);
    }
    showUsagePage(0);
});

for (const trigger of [setup, headerProvider]) {
    trigger.addEventListener('click', () => {
        settingsTrigger = trigger;
        provider.value = appliedProvider;
        saveHistorySetting.checked = historyPersistent;
        notificationsSetting.disabled = true;
        vscode.postMessage({ type: 'notification-settings' });
        settings.showModal();
        for (const button of [setup, headerProvider]) button.setAttribute('aria-expanded', 'true');
    });
}
settings.addEventListener('close', () => {
    for (const button of [setup, headerProvider]) button.setAttribute('aria-expanded', 'false');
    settingsTrigger.focus();
});
get('settings-close').addEventListener('click', () => settings.close());
get('settings-cancel').addEventListener('click', () => settings.close());
get('settings-save').addEventListener('click', () => {
    if (!notificationsSetting.disabled && notificationsSetting.value !== appliedNotifications) {
        vscode.postMessage({ type: 'save-notification-settings', mode: notificationsSetting.value });
    }
    if (!saveHistorySetting.disabled && saveHistorySetting.checked !== historyPersistent) {
        historyPersistent = saveHistorySetting.checked;
        saveHistory();
    }
    if (!provider.disabled && provider.value !== appliedProvider) {
        vscode.postMessage({ type: 'select', provider: provider.value });
    }
    settings.close();
});
window.addEventListener('message', ({ data }) => {
    if (data.type !== 'notification-settings' || !settings.open) return;
    appliedNotifications = data.mode;
    notificationsSetting.value = appliedNotifications;
    notificationsSetting.disabled = false;
});
for (const [id, type] of [['login', 'login'], ['logout', 'logout'], ['account-cli', 'account']]) {
    get(id).addEventListener('click', () => {
        settings.close();
        vscode.postMessage({ type, provider: appliedProvider });
    });
}
get('keybindings').addEventListener('click', () => {
    settings.close();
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
    if (data.status === 'loading') updateQuotaWarning([]);
    const [label, description] = statuses[data.status] ?? statuses.error;
    profileStatus = data.status;
    if (!settings.open || provider.value === appliedProvider) provider.value = data.provider;
    appliedProvider = data.provider;
    get('profile-provider').textContent = data.name;
    get('profile-account').textContent = data.account || '';
    get('profile-account').hidden = !data.account;
    get('profile-plan').textContent = data.plan || '';
    get('profile-plan').hidden = !data.plan;
    get('profile-status').textContent = label;
    get('profile-status').dataset.status = data.status;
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
const permissionsLabel = get('permissions-label');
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
const followUps = new Map();
const maxFollowUps = 8;
let stopMode;
const transcriptPositions = new Map();
const turnResults = new Map();
const backgroundTurnResults = new Map();
const conversationPermissions = new Map();
const maxImageBytes = 5 * 1024 * 1024;
const textExtensions = /\.(?:txt|md|csv|tsv|json|jsonl|xml|ya?ml|toml|ini|log|html?|css|scss|js|jsx|mjs|cjs|ts|tsx|py|rb|rs|go|java|kt|cs|cpp|c|h|hpp|sql|sh|ps1|swift|php|vue|svelte|diff|patch)$/i;
const supportedImage = /^image\/(png|jpeg|webp|gif)$/;
let conversation;
let activeProvider;
let activeName;
let connected = false;
let historyLoading = true;
let historyError = '';
let historyPosition = 0;
let historyDirty = false;
let transcriptLoad;
let turnConversation;
let turnStream;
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
let turnActivity;
let turnStarted;

function thumbnail({ url, name }) {
    const image = document.createElement('img');
    image.src = url;
    image.alt = name;
    return image;
}

const linkTooltip = document.createElement('div');
linkTooltip.id = 'chat-link-tooltip';
linkTooltip.className = 'chat-link-tooltip';
linkTooltip.setAttribute('role', 'tooltip');
linkTooltip.hidden = true;
document.body.append(linkTooltip);
let tooltipLink;

function hideLinkTooltip() {
    tooltipLink?.removeAttribute('aria-describedby');
    tooltipLink = undefined;
    linkTooltip.hidden = true;
}

function showLinkTooltip(anchor, target) {
    hideLinkTooltip();
    tooltipLink = anchor;
    linkTooltip.textContent = target;
    linkTooltip.hidden = false;
    anchor.setAttribute('aria-describedby', linkTooltip.id);
    const rect = anchor.getBoundingClientRect();
    const width = linkTooltip.offsetWidth;
    const height = linkTooltip.offsetHeight;
    const left = Math.max(8, Math.min(rect.left, window.innerWidth - width - 8));
    const top = rect.top >= height + 12 ? rect.top - height - 6
        : Math.max(8, Math.min(rect.bottom + 6, window.innerHeight - height - 8));
    linkTooltip.style.left = left + 'px';
    linkTooltip.style.top = top + 'px';
}

transcript.addEventListener('scroll', hideLinkTooltip);
window.addEventListener('resize', hideLinkTooltip);
document.addEventListener('keydown', event => {
    if (event.key === 'Escape') hideLinkTooltip();
});

function addInlineLink(container, label, target) {
    const web = /^https?:\/\//i.test(target);
    if (!web && !/^(?:file:\/\/\/|[a-z]:[\\/]|\/(?!\/)|\.{1,2}[\\/]|[\w.-][^:\\]*[\\/]|[\w.-]+\.[\w-]+(?::\d+(?::\d+)?)?$)/i.test(target)) return false;
    const anchor = document.createElement('a');
    anchor.className = 'chat-link';
    anchor.append(icon(web ? 'web-link' : 'file-link'), label);
    anchor.href = web ? target : '#';
    if (web) anchor.rel = 'noopener noreferrer';
    else anchor.addEventListener('click', event => {
        event.preventDefault();
        vscode.postMessage({ type: 'open-file-link', target });
    });
    anchor.addEventListener('mouseenter', () => showLinkTooltip(anchor, target));
    anchor.addEventListener('focus', () => showLinkTooltip(anchor, target));
    anchor.addEventListener('mouseleave', () => {
        if (document.activeElement !== anchor) hideLinkTooltip();
    });
    anchor.addEventListener('blur', hideLinkTooltip);
    container.append(anchor);
    return true;
}

function addImageArtifact(body, label, target) {
    if (!/\.(?:png|jpe?g|gif|webp)$/i.test(target) || /^[a-z]+:\/\//i.test(target)) return false;
    const figure = document.createElement('figure');
    figure.className = 'reply-artifact';
    const caption = document.createElement('figcaption');
    if (!addInlineLink(caption, target, target)) return false;
    figure.append(caption);
    body.append(figure);
    const id = crypto.randomUUID();
    artifactPreviews.set(id, { figure, label });
    vscode.postMessage({ type: 'image-preview', id, target });
    return true;
}

const artifactPreviews = new Map();

function appendInline(container, text, format = true) {
    const tokens = /(:codex-file-citation\{[^}\n]+\}|`[^`\n]+`|\*\*[^*\n]+\*\*|\[[^\]\n]+\]\((?:<[^>\n]+>|(?:[^()\n]|\([^()\n]*\))+)\)|https?:\/\/[^\s<>"`]+|file:\/\/\/[^\s<>"`]+)/gi;
    for (const token of text.split(tokens)) {
        if (token.startsWith(':codex-file-citation{')) {
            const path = /\bpath="([^"]+)"/.exec(token)?.[1];
            const line = /\bline=(\d+)/.exec(token)?.[1];
            if (path && addInlineLink(container, shortActivityPath(path) + (line ? ':' + line : ''),
                path + (line ? ':' + line : ''))) continue;
            if (path) container.append(path);
            continue;
        }
        const link = /^\[([^\]]+)\]\((.+)\)$/.exec(token);
        if (link && addInlineLink(container, link[1], link[2].replace(/^<(.+)>$/, '$1'))) continue;
        if (/^(?:https?:\/\/|file:\/\/\/)/i.test(token)) {
            const target = token.replace(/[.,!?;:)\]]+$/, '');
            if (addInlineLink(container, target, target)) {
                container.append(token.slice(target.length));
                continue;
            }
        }
        if (format && token.startsWith('`') && token.endsWith('`') && token.length > 2) {
            const value = token.slice(1, -1);
            if (/^(?:[a-z]:[\\/]|\/[a-z]:\/|file:\/\/\/)/i.test(value) && addInlineLink(container, value, value)) continue;
            const code = document.createElement('code');
            code.textContent = value;
            container.append(code);
        } else if (format && token.startsWith('**') && token.endsWith('**') && token.length > 4) {
            const strong = document.createElement('strong');
            appendInline(strong, token.slice(2, -2));
            container.append(strong);
        } else {
            container.append(token);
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
    for (const [id, { figure }] of artifactPreviews) {
        if (body.contains(figure)) artifactPreviews.delete(id);
    }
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
        const image = /^\s*!\[([^\]]*)\]\((?:<([^>]+)>|([^\s)]+))\)\s*$/.exec(line);
        if (image && addImageArtifact(body, image[1], image[2] || image[3])) {
            list = paragraph = undefined;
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
        if (/^>\s?/.test(line)) {
            const quote = document.createElement('blockquote');
            appendInline(quote, line.replace(/^>\s?/, ''));
            while (/^>\s?/.test(lines[index + 1] ?? '')) {
                quote.append(document.createElement('br'));
                appendInline(quote, lines[++index].replace(/^>\s?/, ''));
            }
            body.append(quote);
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

function addMessage(author, text, images = [], target = transcript) {
    const article = document.createElement('article');
    const content = document.createElement('div');
    const body = document.createElement('div');
    const fromUser = author === 'You';
    article.className = fromUser ? 'user-message' : 'assistant-message';
    article.setAttribute('aria-label', author);
    content.className = 'message-content';
    body.className = 'message-body';
    if (fromUser) appendInline(body, text, false);
    else body.textContent = text;
    content.append(body);
    for (const url of images) content.append(thumbnail({ url, name: 'Attached image' }));
    article.append(content);
    target.append(article);
    return { article, content, body, text };
}

function addCopyAction(container, text) {
    const copy = document.createElement('button');
    copy.type = 'button';
    copy.className = 'quiet copy-reply';
    copy.append(icon('copy'), 'Copiar');
    copy.setAttribute('aria-label', 'Copiar mensaje');
    copy.addEventListener('click', async () => {
        try {
            await navigator.clipboard.writeText(text);
            copy.replaceChildren(icon('check'), 'Copiado');
        } catch {
            showError('No se pudo copiar.');
        }
    });
    container.append(copy);
}

function turnDuration(milliseconds) {
    const seconds = Math.round(milliseconds / 1000);
    return seconds < 60 ? seconds + ' s' : Math.floor(seconds / 60) + ' min ' + seconds % 60 + ' s';
}

function updateControls() {
    const locked = busy || submitting;
    const indicator = get('turn-indicator');
    const latest = currentEntry()?.records.findLast(record => record.role === 'user' || record.label === 'Estado del turno');
    const recordedResult = latest?.label === 'Estado del turno' && latest.status;
    const state = conversation && conversation === turnConversation && locked ?
        (stopMode ? 'Cancelación solicitada. Esperando el cierre del turno.' :
            turnStatus?.dataset.waiting ? turnStatus.textContent : busy ? 'Turno en curso' : 'Iniciando turno…') :
        (!recordedResult && (turnResults.get(conversation)?.status || latest?.status));
    if (indicator.textContent !== (state || '')) indicator.textContent = state || '';
    indicator.hidden = !state;
    provider.disabled = locked;
    for (const id of ['login', 'logout', 'account-cli']) {
        get(id).disabled = locked || ['loading', 'missing'].includes(profileStatus);
    }
    get('refresh').disabled = locked;
    get('back').disabled = submitting || readingImages;
    for (const button of document.querySelectorAll('#new, #first-conversation, .history-open')) {
        button.disabled = submitting || readingImages;
    }
    get('attach').disabled = submitting || readingImages || !connected;
    if (get('attach').disabled) attachMenu.hidePopover();
    get('editor-selection').disabled = submitting || readingImages || !connected;
    get('open-tab-context').disabled = get('editor-selection').disabled || fileContext.length >= 3;
    const nativeThread = !!currentEntry()?.storedThreadId;
    get('rename-chat').disabled = locked || readingImages || nativeThread;
    get('archive-chat').disabled = locked || readingImages || nativeThread;
    get('pin-chat').disabled = locked || readingImages || nativeThread;
    get('duplicate-chat').disabled = locked || readingImages;
    get('delete-chat').disabled = locked || readingImages || nativeThread;
    get('retry').disabled = locked || readingImages;
    get('save-history').disabled = historyLoading || !!historyError;
    const imageBlocked = attachments.length > 0 && !modelAllowsImages();
    const activeHere = busy && conversation === turnConversation;
    const queue = followUps.get(conversation);
    const queueFull = queue?.items.length >= maxFollowUps;
    const label = imageBlocked ? 'El modelo seleccionado no admite imágenes' :
        queueFull ? 'La cola está llena' : activeHere || queue?.items.length ? 'Encolar' : 'Enviar';
    get('send').title = label;
    get('send').setAttribute('aria-label', label);
    get('send').classList.toggle('queue-send', !!(activeHere || queue?.items.length));
    get('send').disabled = !conversation || !connected || !!transcriptLoad || submitting || (busy && !activeHere) ||
        readingImages || imageBlocked || queueFull || (!input.value.trim() && !attachments.length && !fileContext.length);
    get('steer').hidden = !activeHere;
    get('steer').disabled = get('send').disabled || !!stopMode;
    get('stop').hidden = !activeHere;
    get('stop').disabled = !!stopMode;
    get('stop-background').hidden = !busy;
    get('stop-background').disabled = !!stopMode;
    input.readOnly = submitting && conversation === turnConversation;
    model.disabled = locked;
    modelPicker.disabled = locked || !models.length;
    if (modelPicker.disabled) modelMenu.hidePopover();
    permissions.disabled = locked;
    if (locked) permissionsPanel.hidePopover();
    effort.disabled = locked || effort.options.length <= 1;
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
            if (submitting) return;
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
            if (submitting) return;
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
    if (!conversation || !connected || submitting || readingImages || !files.length) return;
    const owner = conversation;
    readingImages = true;
    updateControls();
    showError('');
    try {
        for (const file of files) {
            if (supportedImage.test(file.type)) {
                if (!modelAllowsImages()) {
                    showError('El modelo seleccionado no admite imágenes. Puedes adjuntar archivos de texto.');
                    continue;
                }
                if (attachments.length >= 4 || !file.size || file.size > maxImageBytes) {
                    showError('Adjunta hasta cuatro im\u00e1genes de 5 MB cada una.');
                    continue;
                }
                const image = await readImage(file);
                if (conversation !== owner) return;
                attachments.push(image);
            } else if (textExtensions.test(file.name) && file.size && file.size <= 32000 && fileContext.length < 3) {
                const text = await file.text();
                if (conversation !== owner) return;
                if (text.includes('\0')) showError('El archivo no contiene texto legible.');
                else fileContext.push({ name: file.name, text });
            } else {
                showError('Adjunta PNG, JPEG, WebP, GIF o hasta tres archivos de texto o c\u00f3digo de 32 KB cada uno.');
            }
        }
    } catch {
        if (conversation === owner) showError('Could not read the image.');
    } finally {
        readingImages = false;
        renderAttachments();
    }
}

get('attach-files').addEventListener('click', () => {
    attachMenu.hidePopover();
    get('files').click();
});
get('open-tab-context').addEventListener('click', () => {
    attachMenu.hidePopover();
    vscode.postMessage({ type: 'open-tab-context', conversation });
});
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
    if (historyLoading || historyError) {
        historyDirty = true;
        return;
    }
    historyRevision++;
    historyDirty = false;
    const persistent = historyPersistent;
    const entries = persistent ? [...conversations].filter(([, entry]) => entry.records.length && !entry.storedThreadId)
        .map(([id, { runtimeId, records, ...entry }]) => [id, {
            ...entry,
            records: records.map(({ images, context, detail, changes, ...record }) => {
                if (record.label === 'Estado del turno') return { ...record, detail };
                if (!changes) return record;
                return { ...record, changes: changes.map(({ path, added, removed, operation }) =>
                    ({ path, added, removed, operation })) };
            }),
        }]) : [];
    vscode.postMessage({ type: 'history-save', entries, persistent, revision: historyRevision });
}

function updateConversation(entry, now = Date.now()) {
    entry.createdAt ??= now;
    entry.updatedAt = now;
    entry.lastMessageId = entry.records.findLast(record => record.role !== 'tool')?.id ?? null;
}

function describeRecord(record) {
    if (record.role === 'user') {
        return '## Usuario\n\n' + record.text + (record.fileNames?.length ? '\n\nAdjuntos: ' + record.fileNames.join(', ') : '');
    }
    if (record.role === 'assistant') return '## Asistente\n\n' + record.text;
    return '## ' + record.label + '\n\n' + (record.detail || '');
}

function createTurnActivity(target = transcript) {
    const group = document.createElement('details');
    const summary = document.createElement('summary');
    const status = document.createElement('span');
    const steps = document.createElement('div');
    group.className = 'turn-activity';
    status.setAttribute('role', 'status');
    const indicator = icon('chevron');
    indicator.classList.add('activity-chevron');
    summary.append(indicator, status);
    const filter = document.createElement('button');
    filter.type = 'button';
    filter.className = 'quiet activity-filter';
    filter.textContent = 'Solo fallos';
    filter.hidden = true;
    filter.setAttribute('aria-pressed', 'false');
    filter.addEventListener('click', () => {
        filter.setAttribute('aria-pressed', String(filter.getAttribute('aria-pressed') !== 'true'));
        updateActivityGroup(activity);
    });
    group.append(summary, filter, steps);
    target.append(group);
    const review = document.createElement('section');
    const header = document.createElement('div');
    header.className = 'review-header';
    const reviewTitle = document.createElement('strong');
    const reviewAll = document.createElement('button');
    reviewAll.type = 'button';
    reviewAll.className = 'quiet activity-copy';
    reviewAll.textContent = 'Revisar todos';
    reviewAll.addEventListener('click', () => {
        const previews = [...review.querySelectorAll('.review-preview')];
        const open = previews.some(preview => !preview.open);
        for (const preview of previews) preview.open = open;
    });
    header.append(icon('edit'), reviewTitle, reviewAll);
    const files = document.createElement('div');
    review.className = 'turn-review';
    review.hidden = true;
    review.append(header, files);
    group.after(review);
    status.textContent = 'Actividad del turno';
    const activity = { group, status, steps, filter, review, reviewTitle, reviewAll, files,
        reviewedFiles: new Map(), rows: [], batches: new WeakMap() };
    return activity;
}

function addActivityStep(activity) {
    const row = document.createElement('div');
    const entry = document.createElement('details');
    const title = document.createElement('summary');
    const block = document.createElement('div');
    const preview = document.createElement('pre');
    preview.className = 'activity-preview';
    const full = document.createElement('details');
    const fullTitle = document.createElement('summary');
    fullTitle.textContent = 'Ver salida completa';
    const detail = document.createElement('pre');
    const command = document.createElement('pre');
    const actions = document.createElement('div');
    actions.className = 'activity-actions';
    const copyCommand = addActivityCopy(actions, 'Copiar comando', command);
    const copyDetail = addActivityCopy(actions, 'Copiar', detail);
    const diagnostic = document.createElement('div');
    const reason = document.createElement('span');
    row.className = 'tool-activity';
    block.className = 'activity-block';
    diagnostic.className = 'activity-diagnostic';
    const copyError = addActivityCopy(diagnostic, 'Copiar error', detail);
    diagnostic.prepend(reason);
    diagnostic.hidden = true;
    full.append(fullTitle, detail);
    block.append(command, preview, full, actions);
    entry.append(title, block);
    row.append(entry, diagnostic);
    activity.rows.push(row);
    return { row, entry, title, detail, command, preview, full, copyCommand, copyDetail, copyError,
        block, diagnostic, reason };
}

function addActivityCopy(container, label, detail) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'quiet activity-copy';
    button.textContent = label;
    button.addEventListener('click', async () => {
        try {
            await navigator.clipboard.writeText(detail.textContent);
            button.textContent = 'Copiado';
        } catch {
            showError('No se pudo copiar.');
        }
    });
    container.append(button);
    return button;
}

const activityTypes = {
    command: ['terminal', 'Comando'],
    read: ['file-link', 'Lectura'],
    file: ['edit', 'Cambios en archivos'],
    search: ['search', 'Búsqueda web'],
};
const activityStatuses = {
    inProgress: ['spinner', 'En curso'],
    pending: ['history', 'Pendiente'],
    completed: ['check', 'Completado'],
    failed: ['close', 'Error'],
    interrupted: ['stop', 'Cancelado'],
    declined: ['stop', 'Rechazado'],
    unconfirmed: ['shield', 'Cierre sin confirmar'],
};

function activityType(record) {
    if (record.kind) return record.kind;
    if (/^(Command|Comando)\b/.test(record.label)) return 'command';
    if (['Cambios en archivos', 'File changes'].includes(record.label)) return 'file';
    if (['Web search', 'Búsqueda web'].includes(record.label)) return 'search';
}

function shortActivityPath(path) {
    return path.split(/[\\/]/).slice(-2).join('/');
}

function changeSummary(change, path = shortActivityPath(change.path)) {
    return path + (Number.isFinite(change.added) && Number.isFinite(change.removed) ?
        ' (+' + change.added + ' / -' + change.removed + ')' : '');
}

function commandTitle(command) {
    const shell = /^(?:"([^"]+)"|'([^']+)'|(\S+))\s+(.*)$/s.exec(command);
    const executable = shell && (shell[1] || shell[2] || shell[3]).split(/[\\/]/).at(-1);
    let action = command;
    if (/^(powershell|pwsh)(?:\.exe)?$/i.test(executable ?? '')) {
        action = shell[4].replace(/^.*?(?:^|\s)-(?:command|c)\s+/is, '').trim();
        if (/^".*"$/s.test(action)) action = action.slice(1, -1);
    } else if (/^(?:bash|zsh|sh)(?:\.exe)?$/i.test(executable ?? '')) {
        action = shell[4].replace(/^-(?:lc|c)\s+/, '').replace(/^(['"])(.*)\1$/s, '$2');
    }
    const read = /^(?:Get-Content|cat)\s+(?:(?:-Raw|-LiteralPath|-Path)\s+)*(?:"([^"]+)"|'([^']+)'|([^\s;|]+))\s*$/i.exec(action);
    if (read) return 'Leer ' + shortActivityPath(read[1] || read[2] || read[3]);
    const title = action.replace(/\s+/g, ' ').trim();
    return title.length > 110 ? title.slice(0, 110) + '…' : title;
}

function activityOutput(record, command) {
    const detail = record.detail || '';
    if (!command) return detail;
    if (detail === command) return '';
    if (!detail.startsWith(command + '\n') && !detail.startsWith(command + '\r\n')) return detail;
    return detail.slice(command.length).replace(/^\r?\n/, '');
}

function renderActivityStep(step, record) {
    const kind = activityType(record);
    const failed = record.status === 'failed' || (Number.isInteger(record.exitCode) && record.exitCode !== 0);
    const status = failed ? 'failed' : record.status;
    const [stateIcon, stateLabel] = activityStatuses[status] ?? [];
    const main = document.createElement('span');
    main.className = 'activity-line';
    const heading = record.heading || ((kind === 'search' || kind === 'command') && record.detail?.split('\n')[0]);
    const files = record.changes?.length ? record.changes.slice(0, 3).map(change => changeSummary(change)).join(', ') +
        (record.changes.length > 3 ? ' · +' + (record.changes.length - 3) : '') : '';
    const command = kind === 'command' ? heading || '' : '';
    const commandLabel = command && commandTitle(command);
    const [typeIcon, label] = activityTypes[commandLabel && commandLabel.startsWith('Leer ') ? 'read' : kind]
        ?? ['terminal', record.label || 'Herramienta'];
    main.textContent = commandLabel || [label, files || heading].filter(Boolean).join(' · ');
    main.title = record.changes?.length
        ? record.changes.map(change => changeSummary(change, change.path)).join('\n')
        : main.textContent;
    const meta = document.createElement('span');
    meta.className = 'activity-meta';
    meta.textContent = [
        Number.isInteger(record.exitCode) && 'exit ' + record.exitCode,
        Number.isFinite(record.durationMs) && turnDuration(record.durationMs),
    ].filter(Boolean).join(' · ');
    step.row.dataset.status = status || '';
    step.row.dataset.kind = kind || record.label || 'Herramienta';
    step.row.dataset.duration = record.durationMs ?? '';
    step.row.dataset.call = 'true';
    step.title.replaceChildren(icon(typeIcon), main, meta);
    const state = document.createElement('span');
    state.className = 'activity-state';
    if (stateIcon) {
        state.title = stateLabel;
        const accessible = document.createElement('span');
        accessible.className = 'visually-hidden';
        accessible.textContent = stateLabel;
        state.append(icon(stateIcon), accessible);
    }
    step.title.append(state);
    const output = activityOutput(record, command) || (!command && heading) || '';
    step.command.textContent = command;
    step.command.hidden = step.copyCommand.hidden = !command;
    step.detail.textContent = output;
    const lines = output.split(/\r?\n/);
    const preview = lines.slice(0, 3).map(line => line.length > 200 ? line.slice(0, 200) + '…' : line).join('\n');
    step.preview.textContent = preview;
    step.preview.hidden = !output;
    step.full.hidden = lines.length <= 3 && lines.every(line => line.length <= 200);
    step.copyDetail.hidden = !output;
    step.block.hidden = !output && !command;
    step.diagnostic.hidden = !failed;
    step.copyError.hidden = !failed || !Number.isInteger(record.exitCode) || record.exitCode === 0;
    if (failed) {
        const line = lines.findLast(text => /error|exception|denied|failed|not found|no se|permiso/i.test(text));
        step.reason.textContent = line?.trim().slice(0, 180) ||
            (Number.isInteger(record.exitCode) ? 'El comando terminó con código ' + record.exitCode : 'La herramienta falló.');
        step.reason.title = step.reason.textContent;
        if (!output) step.detail.textContent = step.reason.textContent;
    }
}

function updateActivityGroup(activity) {
    const { rows, steps, batches, filter } = activity;
    const calls = rows.filter(row => row.dataset.call);
    const failed = calls.filter(row => row.dataset.status === 'failed');
    const onlyFailures = failed.length && filter.getAttribute('aria-pressed') === 'true';
    filter.hidden = !failed.length;
    const visible = [...failed];
    if (!onlyFailures) {
        for (let index = 0; index < rows.length; index++) {
            const row = rows[index];
            if (row.dataset.status === 'failed') continue;
            const run = [];
            while (rows[index]?.dataset.kind === 'command' && rows[index].dataset.status === 'completed') {
                run.push(rows[index++]);
            }
            if (!run.length) {
                visible.push(row);
                continue;
            }
            index--;
            if (run.length === 1) {
                visible.push(row);
                continue;
            }
            let batch = batches.get(row);
            if (!batch) {
                const node = document.createElement('details');
                const title = document.createElement('summary');
                const entries = document.createElement('div');
                node.className = 'activity-batch';
                node.append(title, entries);
                batch = { node, title, entries };
                batches.set(row, batch);
            }
            const knownDurations = run.map(item => item.dataset.duration).filter(Boolean);
            batch.title.textContent = run.length + ' comandos completados' + (knownDurations.length === run.length
                ? ' · ' + turnDuration(knownDurations.reduce((total, ms) => total + Number(ms), 0)) + ' total' : '');
            syncActivityRows(batch.entries, run);
            visible.push(batch.node);
        }
    }
    syncActivityRows(steps, visible);
    const count = calls.length;
    const failures = failed.length;
    const active = calls.some(row => row.dataset.status === 'inProgress');
    const label = 'Actividad del turno' + (count ? ' · ' + count + (count === 1 ? ' paso' : ' pasos') : '') +
        (failures ? ' · ' + failures + (failures === 1 ? ' fallo' : ' fallos') : '') + (active ? ' · En curso' : '');
    if (activity.status.textContent !== label) activity.status.textContent = label;
}

function syncActivityRows(container, rows) {
    for (const [index, row] of rows.entries()) {
        if (container.children[index] !== row) container.insertBefore(row, container.children[index] ?? null);
    }
    for (const row of [...container.children].slice(rows.length)) row.remove();
}

function addReviewChanges(activity, record) {
    if (record.status !== 'completed') return;
    for (const change of record.changes ?? []) {
        let file = activity.reviewedFiles.get(change.path);
        if (!file) {
            const row = document.createElement('div');
            row.className = 'review-file';
            const name = document.createElement('div');
            name.className = 'review-path';
            name.textContent = change.path;
            name.title = change.path;
            const open = document.createElement('button');
            open.type = 'button';
            open.className = 'quiet activity-copy';
            open.textContent = 'Abrir archivo';
            open.setAttribute('aria-label', 'Abrir ' + change.path);
            open.addEventListener('click', () => vscode.postMessage({ type: 'open-file-link', target: change.path }));
            const counts = document.createElement('span');
            counts.className = 'review-counts';
            const operation = document.createElement('span');
            operation.className = 'review-operation';
            const previews = document.createElement('div');
            previews.className = 'review-diffs';
            row.append(name, counts, operation, open, previews);
            activity.files.append(row);
            file = { counts, operation, open, previews, added: 0, removed: 0 };
            activity.reviewedFiles.set(change.path, file);
        }
        if (Number.isFinite(change.added) && Number.isFinite(change.removed)) {
            file.added += change.added;
            file.removed += change.removed;
            file.counts.textContent = '+' + file.added + ' / -' + file.removed;
        }
        if (change.operation === 'delete' || file.operation.textContent !== 'Nuevo') {
            file.operation.textContent = { add: 'Nuevo', delete: 'Eliminado', update: 'Modificado' }[change.operation]
                ?? file.operation.textContent;
        }
        file.open.hidden = file.operation.textContent === 'Eliminado';
        const snapshot = typeof change.oldText === 'string' || typeof change.newText === 'string';
        const body = change.diff || (snapshot ? ['Antes', change.oldText || '', 'Después', change.newText || ''].join('\n') : '');
        if (!body) continue;
        const preview = document.createElement('details');
        preview.className = 'review-preview';
        const title = document.createElement('summary');
        title.textContent = change.diff ? 'Ver diff' : 'Ver antes y después';
        const content = document.createElement('pre');
        content.textContent = body;
        preview.append(title, content);
        file.previews.append(preview);
    }
    const count = activity.reviewedFiles.size;
    activity.review.hidden = !count;
    activity.reviewAll.hidden = !activity.files.querySelector('.review-preview');
    activity.reviewTitle.textContent = 'Cambios en archivos (' + count + ')';
}

function addRecord(record, index) {
    const message = addMessage(record.role === 'user' ? 'You' : activeName, record.text, record.images);
    const actions = document.createElement('div');
    actions.className = 'message-actions';
    if (record.role === 'assistant') {
        renderReply(message.body, record.text);
        if (record.text) addCopyAction(actions, record.text);
        for (const code of message.body.querySelectorAll('pre code')) {
            const actions = document.createElement('div');
            actions.className = 'code-actions';
            addAction(actions, 'Copiar c\u00f3digo', () => void navigator.clipboard.writeText(code.textContent)
                .catch(() => showError('No se pudo copiar.')));
            addAction(actions, 'Guardar c\u00f3digo', () => vscode.postMessage({ type: 'export', text: code.textContent }));
            code.closest('pre').after(actions);
        }
        if (record.interrupted) addAction(message.content, 'Respuesta interrumpida', null);
        const prompt = currentEntry().records.slice(0, index).findLastIndex(item => item.role === 'user');
        if (prompt >= 0) addAction(actions, 'Regenerar', () => forkAt(prompt, true));
    } else {
        for (const name of record.fileNames ?? []) {
            const file = document.createElement('span');
            file.className = 'file-chip';
            file.textContent = name;
            message.content.append(file);
        }
        if (Number.isFinite(record.sentAt)) {
            const time = document.createElement('time');
            const date = new Date(record.sentAt);
            time.dateTime = date.toISOString();
            time.textContent = date.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
            actions.append(time);
        }
        addCopyAction(actions, record.text);
        addAction(actions, 'Editar en una rama', () => forkAt(index, false));
    }
    addAction(actions, 'Borrar mensaje', () => {
        if (!busy && !submitting) {
            vscode.postMessage({ type: 'history-action', action: 'delete-message', id: conversation, messageId: record.id });
        }
    });
    message.article.append(actions);
    return message.article;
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
    updateConversation(conversations.get(id));
    drafts.set(id, { provider: activeProvider, text: entry.text, attachments: (entry.images ?? []).map(url => ({ url, name: 'Imagen' })),
        files: entry.context ?? [] });
    openConversation(id);
    saveHistory();
    if (resend) form.requestSubmit();
}

function renderTranscript(keepLatestActivityOpen = false, scrollToEnd = true) {
    hideLinkTooltip();
    transcript.replaceChildren();
    let activity;
    let latestActivity;
    let prompt;
    currentEntry()?.records.forEach((record, index) => {
        if (record.role !== 'tool') {
            const article = addRecord(record, index);
            if (record.role === 'user') {
                activity = undefined;
                prompt = article;
            }
            return;
        }
        if (!activity) {
            activity = createTurnActivity();
            latestActivity = activity.group;
            if (prompt) prompt.after(activity.group, activity.review);
            prompt = undefined;
        }
        if (record.label === 'Estado del turno' && record.status) {
            const result = document.createElement('p');
            result.className = 'turn-result';
            result.setAttribute('role', 'status');
            result.textContent = record.status;
            transcript.append(result);
            if (record.detail) {
                const metrics = addActivityStep(activity);
                metrics.title.textContent = 'Detalles del turno';
                metrics.preview.hidden = true;
                metrics.full.open = true;
                metrics.full.querySelector('summary').textContent = 'Ver detalles';
                metrics.detail.textContent = record.detail;
                metrics.command.hidden = metrics.copyCommand.hidden = true;
            }
            if (!activity.rows.length) activity.group.remove();
            else {
                updateActivityGroup(activity);
                if (activity.rows.some(row => row.dataset.status === 'failed')) activity.group.open = true;
            }
            activity = undefined;
            return;
        }
        const step = addActivityStep(activity);
        const status = ['inProgress', 'in_progress', 'pending'].includes(record.status) ? 'unconfirmed' : record.status;
        renderActivityStep(step, { ...record, status });
        addReviewChanges(activity, { ...record, status });
        updateActivityGroup(activity);
        if (record.label === 'Estado del turno') {
            const duration = record.detail?.split(' - ')[0]?.replace(/^Worked for /, 'Tiempo de trabajo: ');
            activity.status.textContent = duration || record.label;
            activity = undefined;
        }
    });
    if (keepLatestActivityOpen && latestActivity) latestActivity.open = true;
    if (conversation === turnConversation && turnStream) transcript.append(turnStream);
    get('welcome').hidden = !!transcript.childElementCount || !conversation;
    if (scrollToEnd) scrollTranscriptToEnd();
}

function scrollTranscriptToEnd() {
    transcript.scrollTop = transcript.scrollHeight;
    const id = conversation;
    requestAnimationFrame(() => {
        if (conversation === id) transcript.scrollTop = transcript.scrollHeight;
    });
}

function openConversation(id, removing = false) {
    if ((!removing && (submitting || readingImages)) || id === conversation) return;
    if (conversation) {
        if (input.value || attachments.length || fileContext.length || get('instructions').value) {
            drafts.set(conversation, { provider: activeProvider, text: input.value, attachments, files: fileContext,
                instructions: get('instructions').value });
        } else {
            drafts.delete(conversation);
        }
        const nearEnd = transcript.scrollHeight - transcript.scrollTop - transcript.clientHeight < 48;
        transcriptPositions.set(conversation, nearEnd ? undefined : transcript.scrollTop);
    } else {
        historyPosition = get('history').scrollTop;
    }
    conversation = id;
    backgroundTurnResults.delete(id);
    transcriptLoad = undefined;
    get('chat-actions').open = false;
    renderPermissions();
    permissionsPanel.hidePopover();
    const draft = drafts.get(id);
    input.value = draft?.text ?? '';
    attachments = draft?.attachments ?? [];
    fileContext = draft?.files ?? [];
    get('instructions').value = currentEntry()?.instructions ?? draft?.instructions ?? '';
    get('instruction-settings').hidden = !!currentEntry() || activeProvider === 'copilot';
    renderAttachments();
    renderHistory();
    const showTranscript = () => {
        transcriptLoad = undefined;
        const position = transcriptPositions.get(id);
        renderTranscript(false, position === undefined);
        get('conversation-loading').hidden = true;
        if (position !== undefined) transcript.scrollTop = position;
        updateControls();
    };
    const entry = currentEntry();
    if (entry?.storedThreadId && !entry.nativeLoaded) {
        transcriptLoad = showTranscript;
        transcript.replaceChildren();
        get('welcome').hidden = true;
        get('conversation-loading').hidden = false;
        vscode.postMessage({ type: 'provider-thread', id: entry.storedThreadId });
        updateControls();
    } else if (id !== turnConversation && entry?.records.length > 120) {
        transcriptLoad = showTranscript;
        transcript.replaceChildren();
        get('welcome').hidden = true;
        get('conversation-loading').hidden = false;
        requestAnimationFrame(() => requestAnimationFrame(() => {
            if (transcriptLoad === showTranscript) showTranscript();
        }));
        updateControls();
    } else {
        showTranscript();
    }
    showTurnResult();
    if (id) input.focus({ preventScroll: true });
    else get('history-search').focus({ preventScroll: true });
}

function renderHistory() {
    const history = get('history');
    const query = get('history-search').value.toLowerCase().trim();
    const entries = [...conversations].reverse().filter(([, entry]) => entry.provider === activeProvider && (entry.records.length || entry.storedThreadId))
        .sort(([, a], [, b]) => Number(!!b.pinned) - Number(!!a.pinned) || (b.updatedAt || 0) - (a.updatedAt || 0));
    if (!get('recent').hidden) historyPosition = history.scrollTop;
    history.replaceChildren();
    for (const [id, entry] of entries) {
        if (entry.archived && !get('show-archived').checked) continue;
        if (query && !entry.title.toLowerCase().includes(query) &&
            !entry.preview?.toLowerCase().includes(query) &&
            !entry.records.some(record => record.text?.toLowerCase().includes(query))) continue;
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'quiet history-open';
        const title = document.createElement('strong');
        title.textContent = entry.title;
        const meta = document.createElement('span');
        meta.className = 'history-meta';
        meta.textContent = [
            relativeDate(entry.updatedAt),
            entry.pinned && 'Anclada',
            entry.archived && 'Archivada',
            id === turnConversation && busy && (turnStatus?.dataset.waiting ? 'Esperando respuesta' : 'En curso'),
            backgroundTurnResults.get(id),
            followUps.get(id)?.items.length && followUps.get(id).items.length + ' en cola',
            (drafts.get(id)?.text || drafts.get(id)?.attachments?.length || drafts.get(id)?.files?.length) && 'Borrador',
            turnResults.get(id)?.error && 'Error del turno',
        ].filter(Boolean).join(' \u00b7 ');
        const preview = document.createElement('span');
        preview.className = 'history-preview';
        preview.textContent = entry.records.findLast(record => record.text)?.text.replace(/\s+/g, ' ').slice(0, 180) ||
            entry.preview || 'Mensaje con adjuntos';
        button.append(title, meta, preview);
        button.addEventListener('click', () => openConversation(id));
        const row = document.createElement('div');
        row.className = 'history-item';
        const menu = document.createElement('details');
        menu.className = 'history-actions';
        const summary = document.createElement('summary');
        summary.textContent = '\u22ef';
        summary.setAttribute('aria-label', 'Acciones de ' + entry.title);
        menu.append(summary);
        const actions = document.createElement('div');
        actions.className = 'popup';
        for (const [label, action] of [
            ['Renombrar', () => requestHistoryAction('rename', id)],
            [entry.pinned ? 'Desanclar' : 'Anclar', () => toggleConversationFlag(id, 'pinned')],
            [entry.archived ? 'Desarchivar' : 'Archivar', () => toggleConversationFlag(id, 'archived')],
            ['Borrar', () => requestHistoryAction('delete', id)],
        ]) {
            const control = document.createElement('button');
            control.type = 'button';
            control.className = 'quiet';
            control.textContent = label;
            control.disabled = busy || submitting;
            control.addEventListener('click', () => { menu.open = false; action(); });
            actions.append(control);
        }
        menu.append(actions);
        row.append(button);
        if (!entry.storedThreadId) row.append(menu);
        history.append(row);
    }
    const active = currentEntry();
    get('recent').hidden = !!conversation;
    get('conversation-bar').hidden = !conversation;
    get('compose-area').hidden = !conversation;
    get('transcript').hidden = !conversation;
    if (!conversation) get('welcome').hidden = true;
    get('chat-actions').hidden = !active?.records.length;
    get('conversation-title').textContent = active?.title ?? 'Nueva conversaci\u00f3n';
    get('archive-chat').textContent = active?.archived ? 'Desarchivar' : 'Archivar';
    get('pin-chat').textContent = active?.pinned ? 'Desanclar' : 'Anclar';
    const providerStatus = get('provider-history-status');
    providerStatus.textContent = activeProvider === 'codex' ? providerHistoryStatus : '';
    providerStatus.hidden = !providerStatus.textContent;
    get('history-loading').hidden = !historyLoading;
    get('history-reload').hidden = !historyError && !(activeProvider === 'codex' && providerHistoryStatus.startsWith('No se pudo'));
    get('history-error').textContent = historyError;
    get('history-empty').hidden = historyLoading || !!historyError || !!entries.length || !!providerStatus.textContent;
    get('history-no-results').hidden = !entries.length || !!history.childElementCount;
    const unsent = get('unsent-drafts');
    unsent.replaceChildren();
    for (const [id, draft] of [...drafts].reverse()) {
        if (draft.provider !== activeProvider || conversations.get(id)?.records.length ||
            !(draft.text || draft.attachments?.length || draft.files?.length || draft.instructions)) continue;
        const resume = document.createElement('button');
        resume.type = 'button';
        resume.className = 'quiet history-open';
        resume.textContent = draft.text?.trim().slice(0, 80) || 'Nueva conversaci\u00f3n';
        resume.addEventListener('click', () => openConversation(id));
        unsent.append(resume);
    }
    get('draft-section').hidden = !unsent.childElementCount;
    history.scrollTop = historyPosition;
    input.placeholder = active ? 'Pedir cambios de seguimiento' : '¿Qué quieres hacer?';
    renderFollowUps();
    updateControls();
}

function relativeDate(timestamp) {
    if (!Number.isFinite(timestamp) || timestamp <= 0) return '';
    const minutes = Math.max(0, Math.floor((Date.now() - timestamp) / 60000));
    const format = new Intl.RelativeTimeFormat('es', { numeric: 'auto' });
    if (minutes === 0) return 'Ahora';
    if (minutes < 60) return format.format(-minutes, 'minute');
    if (minutes < 1440) return format.format(-Math.floor(minutes / 60), 'hour');
    if (minutes < 10080) return format.format(-Math.floor(minutes / 1440), 'day');
    return new Date(timestamp).toLocaleDateString();
}

function openStart() { openConversation(undefined); }
function newConversation() { openConversation(crypto.randomUUID()); }

get('new').addEventListener('click', newConversation);
get('first-conversation').addEventListener('click', newConversation);
get('back').addEventListener('click', openStart);
window.addEventListener('keydown', event => {
    if (!event.altKey || event.key !== 'ArrowLeft' || !conversation || submitting || readingImages) return;
    event.preventDefault();
    openStart();
});
for (const [id, event] of [['history-search', 'input'], ['show-archived', 'change']]) {
    get(id).addEventListener(event, () => {
        get('history').scrollTop = 0;
        renderHistory();
    });
}
get('editor-selection').addEventListener('click', () => {
    attachMenu.hidePopover();
    vscode.postMessage({ type: 'selection', conversation });
});
get('retry-history-save').addEventListener('click', saveHistory);
function loadProviderHistory() {
    if (activeProvider !== 'codex' || requestedProviderHistory) return;
    requestedProviderHistory = true;
    providerHistoryStatus = 'Cargando historial de Codex…';
    vscode.postMessage({ type: 'provider-history' });
    renderHistory();
}

get('history-reload').addEventListener('click', () => {
    requestedProviderHistory = false;
    loadProviderHistory();
    historyLoading = true;
    historyError = '';
    renderHistory();
    vscode.postMessage({ type: 'history-load' });
});

function requestHistoryAction(action, id) {
    if (busy || submitting) return;
    get('chat-actions').open = false;
    vscode.postMessage({ type: 'history-action', action, id, title: conversations.get(id)?.title });
}

for (const [button, action] of [['rename-chat', 'rename'], ['delete-chat', 'delete']]) {
    get(button).addEventListener('click', () => requestHistoryAction(action, conversation));
}

function toggleConversationFlag(id, flag) {
    if (busy || submitting) return;
    const entry = conversations.get(id);
    entry[flag] = !entry[flag];
    updateConversation(entry);
    get('chat-actions').open = false;
    saveHistory();
    if (flag === 'archived' && entry.archived && id === conversation) openStart();
    else renderHistory();
}

get('archive-chat').addEventListener('click', () => toggleConversationFlag(conversation, 'archived'));
get('pin-chat').addEventListener('click', () => toggleConversationFlag(conversation, 'pinned'));
get('duplicate-chat').addEventListener('click', () => {
    if (busy || submitting || readingImages) return;
    const entry = currentEntry();
    const id = crypto.randomUUID();
    const copy = {
        provider: entry.provider, title: entry.title.slice(0, 72) + ' (copia)', instructions: entry.instructions,
        records: entry.records.map(record => ({ ...record, id: crypto.randomUUID() })),
    };
    updateConversation(copy);
    conversations.set(id, copy);
    saveHistory();
    openConversation(id);
});
get('export-chat').addEventListener('click', () => {
    const entry = currentEntry();
    get('chat-actions').open = false;
    vscode.postMessage({ type: 'export', text: '# ' + entry.title + '\n\n' + entry.records.map(describeRecord).join('\n\n') });
});
get('export-json').addEventListener('click', () => {
    const { runtimeId, records, ...entry } = currentEntry();
    get('chat-actions').open = false;
    vscode.postMessage({ type: 'export', format: 'json', text: JSON.stringify({
        ...entry,
        id: conversation,
        records: records.map(({ images, context, ...record }) => record),
    }, null, 2) });
});

function showTurnResult() {
    const result = turnResults.get(conversation);
    get('retry').hidden = !result;
    showError(result?.error || '');
}

get('retry').addEventListener('click', () => {
    const submission = turnResults.get(conversation)?.submission;
    if (!submission || busy || submitting) return;
    if (submission.index !== undefined) forkAt(submission.index, false);
    else {
        input.value = submission.text;
        attachments = submission.attachments;
        fileContext = submission.files;
        renderAttachments();
        input.focus();
    }
    get('retry').hidden = true;
});

function selectedModel() {
    return models.find(entry => entry.model === model.value) ??
        models.find(entry => !model.value && entry.isDefault);
}

function modelAllowsImages() {
    const modalities = selectedModel()?.inputModalities;
    return !Array.isArray(modalities) || !modalities.length || modalities.includes('image');
}

function updateEfforts() {
    const selected = selectedModel();
    const defaultEffort = selected?.defaultReasoningEffort;
    const options = [new Option(defaultEffort || 'Esfuerzo', '')];
    for (const entry of selected?.supportedReasoningEfforts ?? []) {
        const value = entry.reasoningEffort;
        options.push(new Option(value === defaultEffort ? value + ' (selección explícita)' : value, value));
    }
    effort.replaceChildren(...options);
    const unsupported = Array.isArray(selected?.supportedReasoningEfforts) && options.length === 1;
    effort.hidden = options.length === 1 && !unsupported;
    get('effort-label').hidden = effort.hidden;
    effort.title = unsupported ? 'El modelo no ofrece niveles de razonamiento' : 'Esfuerzo de razonamiento';
    get('attach-files').title = modelAllowsImages() ? 'Adjuntar archivos e imágenes' : 'El modelo solo admite adjuntos de texto';
    get('attach').title = get('attach-files').title;
    model.title = model.selectedOptions[0]?.textContent || 'Modelo';
    updateModelPicker();
    updateControls();
}

function updateModelPicker() {
    const selected = selectedModel();
    const name = selected?.displayName || selected?.model || 'Modelo';
    const level = effort.value || selected?.defaultReasoningEffort;
    modelPicker.textContent = [name, level].filter(Boolean).join(' · ');
    modelPicker.title = modelPicker.textContent;
    modelPicker.setAttribute('aria-label', 'Cambiar modelo y esfuerzo: ' + modelPicker.textContent);
}

model.addEventListener('change', updateEfforts);
effort.addEventListener('change', updateModelPicker);
function renderPermissions() {
    const profile = providerPermissions[permissionProvider];
    if (!profile) return;
    const canSelect = permissionProvider !== 'copilot';
    const mode = conversationPermissions.get(conversation) ?? (permissionProvider === 'claude' ? 'default' : 'manual');
    permissionsLabel.textContent = 'Permisos';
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
            option.autofocus = id === mode;
            option.append(check);
            if (id === mode) permissionsLabel.textContent = label;
            option.addEventListener('click', () => {
                if (permissions.disabled) return;
                conversationPermissions.set(conversation, id);
                permissionsPanel.hidePopover();
                renderPermissions();
                permissions.focus();
            });
        }
        permissionOptions.append(option);
    }
    permissions.title = permissionsLabel.textContent;
}

function showProviderPermissions(id, name, connected) {
    const slot = get(connected ? 'composer-permissions' : 'standalone-permissions');
    if (permissionProvider === id && permissionsControl.parentElement === slot) return;
    permissionsPanel.hidePopover();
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

input.addEventListener('input', updateControls);
input.addEventListener('keydown', event => {
    if (event.key !== 'Enter' || event.shiftKey || event.isComposing || event.keyCode === 229) return;
    event.preventDefault();
    form.requestSubmit();
});
function renderFollowUps() {
    const panel = get('follow-ups');
    const queue = followUps.get(conversation);
    panel.hidden = !queue?.items.length;
    panel.replaceChildren();
    if (panel.hidden) return;
    const title = document.createElement('p');
    title.className = 'queue-status';
    title.textContent = queue.paused || 'En cola · Los mensajes esperan al cierre del turno y sus comandos.';
    panel.append(title);
    if (queue.paused) addAction(panel, 'Reanudar cola', () => {
        if (busy || submitting || !connected) return;
        queue.paused = '';
        dispatchFollowUp(conversation);
        renderHistory();
    });
    const list = document.createElement('ol');
    for (const [index, item] of queue.items.entries()) {
        const row = document.createElement('li');
        row.className = 'queue-item';
        const actions = document.createElement('div');
        actions.className = 'queue-actions';
        if (item.editing) {
            const editor = document.createElement('textarea');
            editor.maxLength = 20000;
            editor.rows = 2;
            editor.value = item.editing.text;
            editor.setAttribute('aria-label', 'Editar instrucción en cola');
            editor.addEventListener('input', () => { item.editing.text = editor.value; });
            row.append(editor);
            addAction(actions, 'Guardar', () => {
                if (!item.editing.text.trim() && !item.attachments.length && !item.files.length) {
                    editor.focus();
                    return;
                }
                item.text = item.editing.text;
                delete item.editing;
                dispatchFollowUp(conversation);
                renderHistory();
            });
            addAction(actions, 'Salir de edición', () => {
                delete item.editing;
                dispatchFollowUp(conversation);
                renderHistory();
            });
        } else {
            const text = document.createElement('p');
            text.className = 'queue-message';
            text.textContent = item.text || 'Mensaje con adjuntos';
            row.append(text);
            addAction(actions, 'Editar', () => {
                item.editing = { text: item.text };
                renderFollowUps();
                panel.querySelectorAll('li')[index]?.querySelector('textarea')?.focus();
            });
            for (const [offset, label] of [[-1, 'Subir'], [1, 'Bajar']]) {
                if (!queue.items[index + offset]) continue;
                addAction(actions, label, () => {
                    const next = index + offset;
                    [queue.items[index], queue.items[next]] = [queue.items[next], queue.items[index]];
                    dispatchFollowUp(conversation);
                    renderHistory();
                });
            }
        }
        addAction(actions, 'Cancelar', () => {
            queue.items.splice(index, 1);
            if (!queue.items.length) followUps.delete(conversation);
            dispatchFollowUp(conversation);
            renderHistory();
        });
        row.append(actions);
        list.append(row);
    }
    panel.append(list);
}

function dispatchFollowUp(id) {
    const queue = followUps.get(id);
    const next = queue?.items[0];
    if (!next || next.editing || queue.paused || busy || submitting) return;
    if (!connected) {
        queue.paused = 'Cola pausada · Conecta el proveedor para continuar.';
        return;
    }
    queue.items.shift();
    if (!queue.items.length) followUps.delete(id);
    startSubmission(id, next);
}

function startSubmission(id, submission) {
    submitting = true;
    turnConversation = id;
    turnResults.delete(id);
    previousSubmission = submission;
    if (id === conversation) {
        showError('Conectando con ' + activeName + '...');
        get('retry').hidden = true;
    }
    updateControls();
    const entry = conversations.get(id);
    const prior = (entry?.records ?? []).filter(record => record.role !== 'tool').map(describeRecord).join('\n\n').slice(-94000);
    vscode.postMessage({
        type: 'send',
        conversation: entry?.runtimeId ?? id,
        storedThreadId: entry?.storedThreadId,
        text: submission.text,
        context: submission.files.map(file => '[' + file.name + ']\n' + file.text).join('\n\n'),
        prior: prior && 'Historial anterior de la conversación:\n' + prior,
        instructions: entry?.instructions ?? submission.instructions,
        images: submission.attachments.map(({ url }) => url),
        model: submission.model,
        effort: submission.effort,
        permissionMode: submission.permissionMode,
    });
}

function submitComposer(steer = false) {
    if (get('send').disabled || (steer && get('steer').disabled)) return;
    const id = conversation;
    const submission = {
        text: input.value, attachments, files: fileContext, instructions: get('instructions').value,
        model: model.value, effort: effort.value, permissionMode: conversationPermissions.get(id),
    };
    input.value = '';
    attachments = [];
    fileContext = [];
    drafts.delete(id);
    if (busy || followUps.has(id)) {
        const queue = followUps.get(id) ?? { items: [], paused: '' };
        followUps.set(id, queue);
        submission.followUp = steer ? 'Redirección' : 'Instrucción de la cola';
        if (steer) {
            queue.items.unshift(submission);
            requestStop('steer');
        } else {
            queue.items.push(submission);
            dispatchFollowUp(id);
        }
        renderHistory();
    } else {
        startSubmission(id, submission);
    }
    renderAttachments();
}

function requestStop(mode = 'manual') {
    if (!busy || stopMode) return;
    stopMode = mode;
    updateControls();
    vscode.postMessage({ type: 'stop' });
}

form.addEventListener('submit', event => {
    event.preventDefault();
    submitComposer();
});
get('steer').addEventListener('click', () => submitComposer(true));
get('stop').addEventListener('click', () => requestStop());
get('stop-background').addEventListener('click', () => requestStop());

window.addEventListener('message', ({ data }) => {
    switch (data.type) {
        case 'models': {
            const selectedModel = model.value;
            models = data.models;
            const defaultModel = models.find(entry => entry.isDefault);
            model.replaceChildren(
                new Option(defaultModel?.displayName || defaultModel?.model || 'Predeterminado', ''),
                ...models.map(entry => {
                    const label = entry.displayName || entry.model;
                    return new Option(entry === defaultModel ? label + ' (selección explícita)' : label, entry.model);
                }),
            );
            if (models.some(entry => entry.model === selectedModel)) model.value = selectedModel;
            updateEfforts();
            break;
        }
        case 'provider-history':
            if (data.provider !== activeProvider) break;
            providerHistoryStatus = data.error || '';
            for (const thread of data.entries ?? []) {
                const id = 'codex:' + thread.id;
                if (conversations.has(id)) continue;
                conversations.set(id, { ...thread, storedThreadId: thread.id, provider: 'codex', records: [] });
            }
            renderHistory();
            break;
        case 'provider-thread': {
            const id = 'codex:' + data.id;
            const entry = conversations.get(id);
            if (!entry || entry.nativeLoaded) break;
            if (data.error) {
                if (conversation === id) {
                    get('conversation-loading').hidden = true;
                    showError(data.error + ' Vuelve al historial y abre el chat para reintentar.');
                }
                break;
            }
            entry.records = data.records ?? [];
            entry.nativeLoaded = true;
            if (conversation === id) transcriptLoad?.();
            renderHistory();
            break;
        }
        case 'history-load':
            historyLoading = false;
            historyError = data.error || '';
            if (historyError) {
                renderHistory();
                break;
            }
            historyPersistent = !!data.persistent;
            saveHistorySetting.checked = historyPersistent;
            {
                for (const [id, entry] of data.entries ?? []) {
                    if (typeof id !== 'string' || typeof entry?.title !== 'string' || !Array.isArray(entry.records) ||
                        conversations.has(id)) continue;
                    const records = entry.records.filter(record => record && ['user', 'assistant', 'tool'].includes(record.role));
                    const first = records.find(record => Number.isFinite(record.sentAt))?.sentAt;
                    const last = records.findLast(record => Number.isFinite(record.sentAt))?.sentAt;
                    const restored = { ...entry, records: records.map((record, index) => ({ ...record, id: record.id || id + ':' + index })) };
                    restored.createdAt ??= first ?? 0;
                    updateConversation(restored, restored.updatedAt ?? last ?? 0);
                    conversations.set(id, restored);
                }
            }
            if (historyDirty) saveHistory();
            renderHistory();
            break;
        case 'history-save-error':
            if (data.revision !== historyRevision) break;
            get('history-save-error').textContent = data.error;
            get('retry-history-save').hidden = false;
            break;
        case 'history-saved':
            if (data.revision !== historyRevision) break;
            get('history-save-error').textContent = '';
            get('retry-history-save').hidden = true;
            break;
        case 'history-action': {
            const entry = conversations.get(data.id);
            if (!entry || (data.id === turnConversation && (busy || submitting))) break;
            if (data.action === 'rename') {
                entry.title = data.title;
                updateConversation(entry);
            }
            if (data.action === 'delete-message') {
                const index = entry.records.findIndex(record => record.id === data.messageId);
                if (index < 0) break;
                entry.records.splice(index, 1);
                entry.runtimeId = crypto.randomUUID();
                turnResults.delete(data.id);
                updateConversation(entry);
                if (conversation === data.id) renderTranscript();
            }
            if (data.action === 'delete' || !entry.records.some(record => record.role !== 'tool')) {
                if (conversation === data.id) openConversation(undefined, true);
                conversations.delete(data.id);
                followUps.delete(data.id);
                drafts.delete(data.id);
                conversationPermissions.delete(data.id);
                transcriptPositions.delete(data.id);
                turnResults.delete(data.id);
                backgroundTurnResults.delete(data.id);
            }
            saveHistory();
            renderHistory();
            break;
        }
        case 'notice':
            if (!data.conversation || data.conversation === conversation) showError(data.text);
            break;
        case 'selection':
            if (data.conversation !== conversation) break;
            if (data.uri && fileContext.some(file => file.uri === data.uri)) {
                showError('Este archivo ya está en el contexto.');
                break;
            }
            if (fileContext.length >= 3) showError('Adjunta hasta tres archivos o selecciones.');
            else if (!submitting) {
                fileContext.push({ name: data.name, text: data.text, uri: data.uri });
                renderAttachments();
            }
            break;
        case 'usage':
            turnUsage = data;
            break;
        case 'sent': {
            if (!turnConversation || !previousSubmission) break;
            const id = turnConversation;
            const visible = conversation === id;
            submitting = false;
            busy = true;
            if (visible) showError('');
            replies.clear();
            activities.clear();
            turnItems.length = 0;
            if (!conversations.has(id)) {
                conversations.set(id, {
                    title: data.text.slice(0, 80) || 'Conversación con adjuntos',
                    provider: activeProvider,
                    instructions: previousSubmission.instructions,
                    records: [],
                });
            }
            const entry = conversations.get(id);
            previousSubmission.index = entry.records.length;
            const userRecord = {
                id: crypto.randomUUID(), role: 'user', text: data.text, images: data.images, context: previousSubmission.files,
                fileNames: previousSubmission.files.map(file => file.name), sentAt: Date.now(),
            };
            entry.records.push(userRecord);
            updateConversation(entry, userRecord.sentAt);
            saveHistory();
            if (visible) {
                get('instruction-settings').hidden = true;
                addRecord(userRecord, previousSubmission.index);
                get('welcome').hidden = true;
            }
            turnUsage = undefined;
            turnStarted = performance.now();
            turnStream = document.createElement('div');
            if (visible) transcript.append(turnStream);
            turnActivity = createTurnActivity(turnStream);
            turnStatus = turnActivity.status;
            backgroundTurnResults.delete(id);
            if (previousSubmission.followUp) {
                const step = { role: 'tool', ...addActivityStep(turnActivity), label: previousSubmission.followUp,
                    kind: 'follow-up', status: 'completed', content: 'Se inició un turno nuevo al cerrar el anterior.' };
                renderActivityStep(step, { ...step, detail: step.content });
                turnItems.push(step);
                updateActivityGroup(turnActivity);
            }
            if (visible) scrollTranscriptToEnd();
            renderHistory();
            if (visible && (document.activeElement === document.body || form.contains(document.activeElement))) input.focus();
            break;
        }
        case 'activity': {
            if (!turnActivity) break;
            const follow = conversation === turnConversation &&
                transcript.scrollHeight - transcript.scrollTop - transcript.clientHeight < 48;
            if (!activities.has(data.item)) {
                const activity = { role: 'tool', ...addActivityStep(turnActivity) };
                activity.startedAt = performance.now();
                turnItems.push(activity);
                activities.set(data.item, activity);
            }
            const activity = activities.get(data.item);
            activity.label = data.label || activity.label || 'Herramienta';
            activity.kind = data.kind || activity.kind;
            activity.heading = data.heading || activity.heading;
            activity.changes = data.changes ?? activity.changes;
            activity.exitCode = data.exitCode ?? activity.exitCode;
            activity.status = data.status === 'in_progress' ? 'inProgress' : data.status || activity.status || 'pending';
            if (Number.isFinite(data.durationMs)) activity.durationMs = data.durationMs;
            else if (['completed', 'failed', 'interrupted', 'declined'].includes(activity.status)) {
                activity.durationMs ??= performance.now() - activity.startedAt;
            }
            activity.content = data.append ? (activity.content || '') + (data.detail || '') : data.detail || activity.content;
            renderActivityStep(activity, { ...activity, detail: activity.content });
            const waiting = turnStatus.dataset.waiting && turnStatus.textContent;
            updateActivityGroup(turnActivity);
            if (waiting) turnStatus.textContent = waiting;
            if (follow) transcript.scrollTop = transcript.scrollHeight;
            break;
        }
        case 'turn-waiting':
            if (turnStatus) {
                if (data.waiting) turnStatus.dataset.waiting = 'true';
                else delete turnStatus.dataset.waiting;
                if (data.waiting) turnStatus.textContent =
                    data.kind === 'input' ? 'Esperando tu respuesta en VS Code' : 'Esperando aprobación en VS Code';
                else updateActivityGroup(turnActivity);
                updateControls();
            }
            break;
        case 'image-preview': {
            const preview = artifactPreviews.get(data.id);
            artifactPreviews.delete(data.id);
            if (preview?.figure.isConnected && data.url) {
                const image = document.createElement('img');
                const follow = transcript.scrollHeight - transcript.scrollTop - transcript.clientHeight < 48;
                const id = conversation;
                const top = transcript.scrollTop;
                if (follow) image.addEventListener('load', () => {
                    if (conversation === id && Math.abs(transcript.scrollTop - top) < 48) scrollTranscriptToEnd();
                }, { once: true });
                image.src = data.url;
                image.alt = preview.label;
                preview.figure.prepend(image);
            }
            break;
        }
        case 'delta':
        case 'reply': {
            if (!turnStream) break;
            const follow = conversation === turnConversation &&
                transcript.scrollHeight - transcript.scrollTop - transcript.clientHeight < 48;
            if (!replies.has(data.item)) {
                const reply = { ...addMessage(activeName, '', [], turnStream), role: 'assistant' };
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
            if (!turnConversation) break;
            const finished = turnConversation;
            const visible = conversation === finished;
            const entry = conversations.get(finished);
            const expanded = turnActivity?.group.open;
            const outcome = data.interrupted ? 'Cancelado' : data.error ? 'Error' : data.truncated ? 'Truncado' :
                data.parallelWork ? 'Turno principal cerrado · Subagentes en curso según el último estado' : 'Completado';
            const result = outcome + (turnStatus ? ' · ' + turnDuration(data.durationMs ?? (performance.now() - turnStarted)) : '');
            if (!visible && turnStatus) backgroundTurnResults.set(finished, result);
            if (turnStatus && entry) {
                for (const item of turnItems) {
                    if (item.role === 'tool') {
                        const status = ['inProgress', 'in_progress', 'pending'].includes(item.status) ?
                            (data.interrupted ? 'interrupted' : 'unconfirmed') : item.status;
                        entry.records.push({ role: 'tool', label: item.label, detail: item.content, status,
                            kind: item.kind, heading: item.heading, changes: item.changes,
                            exitCode: item.exitCode, durationMs: item.durationMs });
                    } else if (item.text) {
                        entry.records.push({
                            id: crypto.randomUUID(), role: 'assistant', text: item.text,
                            interrupted: !!data.interrupted || !!data.error || !!data.truncated,
                        });
                    }
                }
                const meta = [];
                if (Number.isFinite(turnUsage?.input)) meta.push(turnUsage.input + ' tokens de entrada');
                if (Number.isFinite(turnUsage?.output)) meta.push(turnUsage.output + ' tokens de salida');
                if (Number.isFinite(turnUsage?.used) && Number.isFinite(turnUsage?.size)) {
                    meta.push(turnUsage.used + ' de ' + turnUsage.size + ' tokens de contexto');
                }
                if (Number.isFinite(turnUsage?.cost)) meta.push('USD ' + turnUsage.cost.toFixed(4));
                if (data.error) meta.push(data.error);
                if (data.truncated) meta.push('L\u00edmite de generaci\u00f3n alcanzado');
                entry.records.push({ role: 'tool', label: 'Estado del turno', status: result, detail: meta.join('\n') });
                updateConversation(entry);
                saveHistory();
            }
            if (previousSubmission && (data.error || data.interrupted || data.truncated)) {
                turnResults.set(finished, {
                    submission: previousSubmission,
                    status: result,
                    error: data.error || (data.truncated ? 'Se alcanz\u00f3 el l\u00edmite de generaci\u00f3n.' : ''),
                });
            }
            const pending = followUps.get(finished);
            if (pending && (data.error || data.truncated || data.parallelWork || data.cancellationUnconfirmed || stopMode === 'manual' ||
                (data.interrupted && stopMode !== 'steer'))) {
                pending.paused = data.parallelWork ? 'Cola pausada · El proveedor todavía informa de subagentes activos.' :
                    data.cancellationUnconfirmed ? 'Cola pausada · Comprueba que los comandos anteriores hayan terminado.' :
                        'Cola pausada · Revisa el último turno antes de continuar.';
            }
            previousSubmission = undefined;
            turnConversation = undefined;
            turnStream = undefined;
            turnItems.length = 0;
            turnStatus = undefined;
            turnActivity = undefined;
            stopMode = undefined;
            replies.clear();
            activities.clear();
            submitting = false;
            busy = false;
            if (visible) {
                if (entry) renderTranscript(expanded);
                showTurnResult();
                if (document.activeElement === document.body || document.activeElement === get('stop')) input.focus({ preventScroll: true });
            } else {
                transcriptPositions.delete(finished);
            }
            dispatchFollowUp(finished);
            renderHistory();
            if (visible) scrollTranscriptToEnd();
            break;
        }
        default: {
            if (!data.provider) break;
            connected = data.status === 'connected' || (data.provider === 'copilot' && data.status === 'manual');
            if (activeProvider !== data.provider) {
                requestedModels = false;
                requestedProviderHistory = false;
                models = [];
                model.replaceChildren(new Option('Predeterminado', ''));
                updateEfforts();
                openStart();
                activeProvider = data.provider;
                get('history-search').value = '';
                get('show-archived').checked = false;
                historyPosition = 0;
                get('history').scrollTop = 0;
                activeName = data.name;
                loadProviderHistory();
                renderHistory();
            }
            headerProvider.textContent = data.name;
            headerProvider.title = 'Proveedor activo: ' + data.name;
            get('chat').hidden = false;
            showProviderPermissions(data.provider, data.name, connected);
            get('chat-status').hidden = connected;
            get('chat-status').textContent = data.status === 'loading' ? 'Consultando cuenta...'
                : 'Conecta ' + data.name + ' desde Ajustes para empezar.';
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
