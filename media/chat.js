const vscode = acquireVsCodeApi();
const get = id => document.getElementById(id);
// This classic script runs after the blocking stylesheet has loaded or failed.
if (getComputedStyle(document.documentElement).getPropertyValue('--ai-core-styles-ready').trim() !== '1') {
    get('startup').querySelector('[role="status"]').textContent = 'No se pudieron cargar los estilos. Recarga la ventana de VS Code.';
    throw new Error('AI-CORE: chat.css unavailable');
}
get('chat-layout').hidden = false;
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
let defaultApprovals;
const approvalSettings = new Map([
    ['codex', get('approval-codex')],
    ['claude', get('approval-claude')],
    ['copilot', get('approval-copilot')],
]);
const headerProvider = get('active-provider');
const attachMenu = get('attach-menu');
const modelPicker = get('model-picker');
const modelMenu = get('model-menu');
let settingsTrigger = setup;
const claudeNativeUsage = get('claude-native-usage');
let quotaWarningTimer;
let visibleQuota;
const accountQuotas = new Map();
const accountProfiles = new Map();
const quotaRows = [['short', 'Corto plazo'], ['long', 'Largo plazo'], ['extra', 'Colch\u00f3n / Extra']];
const quotaNumber = new Intl.NumberFormat('es', { maximumFractionDigits: 2 });

function quotaPercent(row) {
    return Number.isFinite(row?.usedPercent) ? Math.min(100, Math.max(0, row.usedPercent)) : null;
}

function quotaSummary(windows, recurringAllowed, now) {
    const rows = new Map();
    for (const window of windows) {
        const previous = rows.get(window.kind);
        if (!previous || (quotaPercent(window) ?? -1) > (quotaPercent(previous) ?? -1)) rows.set(window.kind, window);
    }
    const recurring = ['short', 'long'].map(kind => rows.get(kind)).filter(Boolean);
    const expired = window => Number.isFinite(window.resetsAt) && window.resetsAt * 1000 <= now;
    const active = recurring.filter(window => !expired(window));
    const blocked = recurringAllowed === false || active.some(window => quotaPercent(window) === 100);
    const extra = rows.get('extra');
    if (blocked) {
        if (extra && !expired(extra) && (extra.available === true || extra.unlimited)) {
            return { rows, route: 'extra', available: true, remaining: quotaRemaining(extra) };
        }
        return { rows, available: extra?.available === false ? false : null, remaining: null };
    }
    const preferred = active.find(window => quotaPercent(window) !== null || window.unlimited);
    if (preferred && recurring.length === active.length) {
        return { rows, route: preferred.kind, available: true, remaining: quotaRemaining(preferred) };
    }
    return { rows, available: recurringAllowed === true ? true : null, remaining: null };
}

function quotaRemaining(row) {
    const percent = quotaPercent(row);
    return !row.unlimited && percent !== null ? 100 - percent : null;
}

function lowQuotaWindow(row, now) {
    if (!row || (Number.isFinite(row.resetsAt) && row.resetsAt * 1000 <= now)) return false;
    const remaining = quotaRemaining(row);
    return remaining !== null && remaining <= 10;
}

function quotaBadgeMetric(rows, now) {
    const current = [...rows.values()].filter(row => !Number.isFinite(row.resetsAt) || row.resetsAt * 1000 > now);
    const extra = current.find(row => row.kind === 'extra');
    if (!extra?.unlimited && Number.isFinite(extra?.balance) && extra.balance >= 0 &&
        (extra.available !== false || extra.balance === 0)) {
        return { unit: 'credits', value: extra.balance };
    }
    const creditWindow = current.find(row => row.unit === 'credits' && !row.unlimited &&
        Number.isFinite(row.limit) && Number.isFinite(row.used));
    if (creditWindow) return { unit: 'credits', value: Math.max(0, creditWindow.limit - creditWindow.used) };
    const quotas = current.map(quotaRemaining).filter(Number.isFinite);
    if (quotas.length) return { unit: 'percent', value: Math.min(...quotas) };
    if (current.some(row => row.unlimited)) return { unit: 'unlimited' };
    return null;
}

function quotaReset(row, now, short = false) {
    if (!row) return 'Sin datos';
    if (!Number.isFinite(row.resetsAt) || Math.abs(row.resetsAt) > 8640000000000) {
        return row.resetKind === 'cap' ? 'Sin reset / Cap' : 'Desconocido';
    }
    const date = new Date(row.resetsAt * 1000);
    if (date.getTime() <= now) return 'Pendiente de actualizar';
    return new Intl.DateTimeFormat('es', short ? { hour: '2-digit', minute: '2-digit' } :
        { day: 'numeric', month: 'short' }).format(date);
}

function quotaCountdown(row, now) {
    if (!row || !Number.isFinite(row.resetsAt)) return 'Sin datos';
    const minutes = Math.ceil((row.resetsAt * 1000 - now) / 60000);
    if (minutes <= 0) return 'Pendiente de actualizar';
    const hours = Math.floor(minutes / 60);
    return (hours ? hours + ' h ' : '') + minutes % 60 + ' min';
}

function renderQuota(data) {
    const now = Date.now();
    const { rows, route, available, remaining } = quotaSummary(data.windows, data.recurringAllowed, now);
    const summary = get('usage-summary');
    const routeLabel = { short: 'Corta', long: 'Larga', extra: 'Extra' }[route];
    const availability = available === true ? 'S\u00cd' + (routeLabel ? ' (v\u00eda ' + routeLabel + ')' : '') :
        available === false ? 'NO' : 'Sin datos';
    const limit = remaining !== null ? quotaNumber.format(remaining) + '% restante' :
        route && rows.get(route)?.unlimited ? 'Sin l\u00edmite' : 'Sin datos';
    summary.textContent = 'Disponible: ' + availability + ' \u00b7 Tope efectivo: ' + limit +
        ' \u00b7 Reset corto: ' + quotaCountdown(rows.get('short'), now);
    summary.dataset.level = available === false || [...rows.values()].some(row => lowQuotaWindow(row, now))
        ? 'low' : 'normal';
    summary.hidden = false;
    const container = get('usage-windows');
    container.replaceChildren();
    for (const [kind, title] of quotaRows) {
        const quota = rows.get(kind);
        const row = document.createElement('section');
        row.className = 'usage-window';
        row.dataset.level = lowQuotaWindow(quota, now) ? 'low' : 'normal';
        const label = document.createElement('h3');
        label.textContent = title;
        const progress = document.createElement('progress');
        progress.max = 100;
        progress.setAttribute('aria-label', title);
        const percent = quotaPercent(quota);
        const stale = Number.isFinite(quota?.resetsAt) && quota.resetsAt * 1000 <= now;
        if (percent !== null && !quota.unlimited && !stale) progress.value = percent;
        else progress.hidden = true;
        const value = document.createElement('p');
        const counts = Number.isFinite(quota?.used) && Number.isFinite(quota?.limit);
        if (!quota) value.textContent = 'Sin datos';
        else if (stale) value.textContent = 'Pendiente de actualizar';
        else if (quota.unlimited) value.textContent = 'Sin l\u00edmite';
        else if (counts) value.textContent = quotaNumber.format(quota.used) + ' / ' + quotaNumber.format(quota.limit) +
            (percent === null ? '' : ' (' + quotaNumber.format(percent) + '% usado)');
        else if (percent !== null) value.textContent = quotaNumber.format(percent) + '% usado \u00b7 ' +
            quotaNumber.format(100 - percent) + '% libre';
        else if (Number.isFinite(quota.balance)) value.textContent = quotaNumber.format(quota.balance) + ' cr\u00e9ditos de saldo';
        else value.textContent = quota.available ? 'Disponible' : quota.available === false ? 'Agotado' : 'Sin datos';
        if (quota?.label) value.textContent += ' \u00b7 ' + quota.label;
        const reset = document.createElement('p');
        reset.className = 'usage-reset';
        const cap = quota?.unlimited ? 'Sin l\u00edmite' : counts ? quotaNumber.format(quota.limit) :
            percent !== null ? '100%' : 'No reportado';
        const resetAt = quotaReset(quota, now, kind === 'short');
        const countdown = kind === 'short' && Number.isFinite(quota?.resetsAt) && quota.resetsAt * 1000 > now
            ? ' (en ' + quotaCountdown(quota, now) + ')' : '';
        reset.textContent = (kind === 'extra' && cap === 'No reportado' ? 'Sin tope reportado' : 'Tope: ' + cap) +
            ' \u00b7 Reset: ' + resetAt + countdown;
        if (kind === 'extra' && cap === 'No reportado') reset.title = 'El proveedor no ha comunicado un tope para este saldo.';
        row.append(label, progress, value, reset);
        container.append(row);
    }
}

function updateQuotaBadge(windows, recurringAllowed, id = appliedProvider, status) {
    clearTimeout(quotaWarningTimer);
    const now = Date.now();
    const { rows, available } = quotaSummary(windows, recurringAllowed, now);
    const warning = available === false || [...rows.values()].some(row => lowQuotaWindow(row, now));
    const badge = get('usage-warning');
    const metric = quotaBadgeMetric(rows, now);
    badge.hidden = !metric && !warning;
    badge.classList.toggle('quota-alert-low', warning);
    const count = get('quota-badge-count');
    const formatted = Number.isFinite(metric?.value) ? quotaNumber.format(metric.value) : '';
    const credits = metric?.unit === 'credits';
    count.textContent = credits ? formatted + ' credits' : metric?.unit === 'percent' ? formatted + '%' :
        metric?.unit === 'unlimited' ? '\u221e' : '';
    const providerIcon = { codex: 'terminal', claude: 'clock', copilot: 'usage' }[id] ?? 'usage';
    badge.querySelector('use').setAttribute('href', '#icon-' + (credits ? 'coin' : providerIcon));
    const summary = credits ? formatted + ' cr\u00e9ditos restantes' : metric?.unit === 'percent' ?
        formatted + '% de cuota libre' : metric?.unit === 'unlimited' ? 'Sin l\u00edmite reportado' : 'Consultar cuota';
    badge.firstElementChild.setAttribute('aria-label', (providerLabels.get(id) ?? id) + ' \u00b7 ' +
        summary + (warning ? ' \u00b7 Cuota baja o agotada' : ''));
    const tooltip = get('quota-tooltip');
    tooltip.replaceChildren();
    if (status === 'error' && windows.length) {
        const notice = document.createElement('span');
        notice.textContent = '\u00daltima lectura disponible';
        tooltip.append(notice);
    }
    for (const [kind, title] of quotaRows) {
        const row = rows.get(kind);
        const stale = Number.isFinite(row?.resetsAt) && row.resetsAt * 1000 <= now;
        const remaining = row && !stale ? quotaRemaining(row) : null;
        const line = document.createElement('div');
        line.className = 'quota-preview-row';
        line.classList.toggle('quota-preview-low', lowQuotaWindow(row, now));

        const label = document.createElement('span');
        label.className = 'quota-preview-label';
        const icons = { short: 'clock', long: 'history', extra: 'plan' };
        label.append(icon(icons[kind]), title);
        const value = document.createElement('span');
        value.className = 'quota-preview-value';
        const hasBalance = Number.isFinite(row?.balance);
        value.textContent = stale ? 'Pendiente de actualizar' : hasBalance ?
            quotaNumber.format(row.balance) + ' cr\u00e9ditos' : Number.isFinite(remaining) ?
                quotaNumber.format(remaining) + '% libre' : row?.unlimited ? 'Sin l\u00edmite' : 'Sin datos';
        line.append(label, value);

        if (Number.isFinite(remaining)) {
            const bar = document.createElement('div');
            bar.className = 'quota-preview-bar';
            bar.setAttribute('aria-hidden', 'true');
            const fill = document.createElement('span');
            fill.style.inlineSize = remaining + '%';
            bar.append(fill);
            line.append(bar);
            if (hasBalance) value.textContent += ' \u00b7 ' + quotaNumber.format(remaining) + '% libre';
        }
        if (!stale && Number.isFinite(row?.resetsAt)) {
            const reset = document.createElement('span');
            reset.className = 'quota-preview-reset';
            reset.textContent = 'Se renueva ' + quotaReset(row, now, kind === 'short');
            line.append(reset);
        }
        tooltip.append(line);
    }
    const nextReset = Math.min(...windows.map(({ resetsAt }) => resetsAt * 1000).filter(time => time > now));
    if (Number.isFinite(nextReset) || settings.open) {
        quotaWarningTimer = setTimeout(() => {
            updateQuotaBadge(windows, recurringAllowed, id, status);
            if (settings.open && visibleQuota) renderQuota(visibleQuota);
        }, Math.min(nextReset - now, 60000));
    }
}

claudeNativeUsage.addEventListener('click', () => {
    settings.close();
    vscode.postMessage({ type: 'claude-native-usage', provider: provider.value });
});

function showAccountQuota(data) {
    visibleQuota = data;
    const messages = {
        ready: data?.claudeNativeUsage ? '\u00daltima lectura del chat' : '',
        signedOut: 'Inicia sesi\u00f3n para consultar la cuota.',
        unavailable: 'El proveedor a\u00fan no ha comunicado datos de cuota.',
        error: 'No se pudo consultar la cuota. Comprueba la sesi\u00f3n y la versi\u00f3n del CLI.',
    };
    get('usage-status').textContent = data ? messages[data.status] : 'Consultando cuota\u2026';
    claudeNativeUsage.hidden = !data?.claudeNativeUsage;
    if (data) renderQuota(data);
    else {
        get('usage-summary').hidden = true;
        get('usage-windows').replaceChildren();
    }
}

window.addEventListener('message', ({ data }) => {
    if (data.type !== 'account-quota') return;
    accountQuotas.set(data.provider, data);
    if (data.active && data.provider === appliedProvider) updateQuotaBadge(data.windows, data.recurringAllowed, data.provider, data.status);
    if (data.provider === provider.value) showAccountQuota(data);
});

const settingsTabs = [...settings.querySelectorAll('[role="tab"]')];

function switchSettingsTab(active) {
    for (const tab of settingsTabs) {
        const selected = tab === active;
        tab.setAttribute('aria-selected', String(selected));
        tab.tabIndex = selected ? 0 : -1;
        get(tab.getAttribute('aria-controls')).hidden = !selected;
    }
    settings.querySelector('.settings-content').scrollTop = 0;
}

for (const [index, tab] of settingsTabs.entries()) {
    tab.addEventListener('click', () => switchSettingsTab(tab));
    tab.addEventListener('keydown', event => {
        let next;
        switch (event.key) {
            case 'ArrowLeft': next = (index + settingsTabs.length - 1) % settingsTabs.length; break;
            case 'ArrowRight': next = (index + 1) % settingsTabs.length; break;
            case 'Home': next = 0; break;
            case 'End': next = settingsTabs.length - 1; break;
            default: return;
        }
        event.preventDefault();
        switchSettingsTab(settingsTabs[next]);
        settingsTabs[next].focus();
    });
}

function refreshSettingsForm() {
    const approvalChanged = [...approvalSettings].some(([id, field]) =>
        !field.disabled && field.value !== defaultApprovals?.[id]);
    const dirty = approvalChanged || (!busy && !submitting && provider.value !== appliedProvider) ||
        (!saveHistorySetting.disabled && saveHistorySetting.checked !== historyPersistent) ||
        (!notificationsSetting.disabled && notificationsSetting.value !== appliedNotifications);
    get('settings-save').disabled = !dirty;
    get('settings-pending').hidden = !dirty;
    get('approval-codex-warning').hidden = approvalSettings.get('codex').value !== 'full';
    get('approval-claude-warning').hidden = approvalSettings.get('claude').value !== 'bypassPermissions';
    get('approval-copilot-warning').hidden = approvalSettings.get('copilot').value !== 'allow-all';
}

settings.addEventListener('change', refreshSettingsForm);

for (const trigger of [setup, headerProvider]) {
    trigger.addEventListener('click', () => {
        settingsTrigger = trigger;
        provider.value = appliedProvider;
        renderAccount();
        saveHistorySetting.checked = historyPersistent;
        notificationsSetting.disabled = true;
        for (const [id, field] of approvalSettings) {
            field.value = defaultApprovals?.[id] ?? '';
            field.disabled = !defaultApprovals;
        }
        vscode.postMessage({ type: 'notification-settings' });
        refreshSettingsForm();
        settings.showModal();
        vscode.postMessage({ type: 'account-quota' });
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
    if (defaultApprovals) {
        const defaults = Object.fromEntries([...approvalSettings].map(([id, field]) => [id, field.value]));
        if ([...approvalSettings.keys()].some(id => defaults[id] !== defaultApprovals[id])) {
            vscode.postMessage({ type: 'save-approval-settings', defaults });
        }
    }
    if (!notificationsSetting.disabled && notificationsSetting.value !== appliedNotifications) {
        vscode.postMessage({ type: 'save-notification-settings', mode: notificationsSetting.value });
    }
    if (!saveHistorySetting.disabled && saveHistorySetting.checked !== historyPersistent) {
        historyPersistent = saveHistorySetting.checked;
        saveHistory();
    }
    if (!busy && !submitting && provider.value !== appliedProvider) {
        vscode.postMessage({ type: 'select', provider: provider.value });
    }
    settings.close();
});
window.addEventListener('message', ({ data }) => {
    if (data.type === 'approval-settings') {
        defaultApprovals = data.defaults;
        if (settings.open) {
            for (const [id, field] of approvalSettings) {
                field.value = defaultApprovals[id];
                field.disabled = false;
            }
        }
        renderPermissions();
        if (settings.open) refreshSettingsForm();
        return;
    }
    if (data.type !== 'notification-settings' || !settings.open) return;
    appliedNotifications = data.mode;
    notificationsSetting.value = appliedNotifications;
    notificationsSetting.disabled = false;
    refreshSettingsForm();
});
for (const [id, type] of [['login', 'login'], ['logout', 'logout'], ['account-cli', 'account']]) {
    get(id).addEventListener('click', () => {
        vscode.postMessage({ type, provider: provider.value });
    });
}
const accountPageButtons = [...settings.querySelectorAll('[data-account-page]')];
for (const button of accountPageButtons) {
    button.addEventListener('click', () => vscode.postMessage({
        type: 'open-account-page', provider: provider.value, page: button.dataset.accountPage,
    }));
}
get('keybindings').addEventListener('click', () => {
    settings.close();
    vscode.postMessage({ type: 'keybindings' });
});
get('refresh').addEventListener('click', () => vscode.postMessage({ type: 'refresh', provider: provider.value }));
provider.addEventListener('change', () => {
    renderAccount();
    if (provider.value !== appliedProvider) vscode.postMessage({ type: 'account-preview', provider: provider.value });
    else vscode.postMessage({ type: 'account-quota' });
});

const statuses = {
    loading: ['Consultando cuenta...', ''],
    missing: ['CLI no disponible', 'Instala el CLI del proveedor o configura la ruta de su ejecutable en VS Code.'],
    signedOut: ['Sin sesi\u00f3n iniciada', ''],
    connected: ['Conectado', ''],
    manual: ['Cuenta gestionada en Copilot CLI', 'Abre Copilot CLI para consultar o cambiar la cuenta.'],
    error: ['Cuenta no disponible', 'Comprueba el CLI del proveedor y actualiza la cuenta.'],
};
const providerLabels = new Map([...provider.options].map(option => [option.value, option.textContent]));

function updateAccountActions() {
    const status = accountProfiles.get(provider.value)?.status ?? 'loading';
    const locked = provider.value === appliedProvider && (busy || submitting);
    for (const id of ['login', 'logout', 'account-cli']) {
        get(id).disabled = locked || status === 'loading' || status === 'missing';
    }
    get('refresh').disabled = locked || status === 'loading';
}

function renderAccount() {
    const id = provider.value;
    const active = id === appliedProvider;
    const data = accountProfiles.get(id) ?? { status: 'loading' };
    const [label, description] = statuses[data.status] ?? statuses.error;
    for (const option of provider.options) {
        option.textContent = providerLabels.get(option.value) + (option.value === appliedProvider ? ' (activo)' : '');
    }
    get('profile-provider').textContent = providerLabels.get(id);
    const apiBilling = data.apiBilling;
    get('account-credits-label').textContent = id === 'copilot' ? 'Cr\u00e9ditos y presupuesto' :
        apiBilling ? 'Facturaci\u00f3n de API' : 'Cr\u00e9ditos y uso';
    for (const button of accountPageButtons) {
        button.hidden = apiBilling && button.dataset.accountPage === 'plan';
        button.title = button.querySelector('span').textContent + ' \u00b7 Abrir en el navegador';
    }
    get('profile-active').hidden = !active;
    get('account-selection-help').hidden = active;
    get('account-selection-help').textContent = busy || submitting ?
        'Puedes gestionar esta cuenta. Espera al cierre del turno para cambiar el proveedor del chat.' :
        'Guarda los cambios para usar este proveedor en el chat.';
    get('profile-account').textContent = data.account || '';
    get('profile-account').hidden = !data.account;
    get('profile-plan').textContent = typeof data.plan === 'string' && data.plan ? data.plan[0].toUpperCase() + data.plan.slice(1) : '';
    get('profile-plan').hidden = !data.plan;
    get('profile-status').textContent = label;
    get('profile-status').dataset.status = data.status;
    get('profile-description').textContent = description;
    get('profile-description').hidden = !description;
    get('login').hidden = ['connected', 'missing', 'loading'].includes(data.status);
    get('logout').hidden = !['connected', 'manual'].includes(data.status);
    get('account-cli').hidden = id !== 'copilot' || data.status !== 'manual';
    showAccountQuota(accountQuotas.get(id));
    updateAccountActions();
}

window.addEventListener('message', ({ data }) => {
    if (data.type !== 'account-profile' && data.type !== 'account-preview') return;
    const activeUpdate = data.type === 'account-profile';
    if (activeUpdate) {
        if (!settings.open || provider.value === appliedProvider) provider.value = data.provider;
        appliedProvider = data.provider;
    }
    if (data.status === 'loading') {
        accountQuotas.delete(data.provider);
        if (activeUpdate) updateQuotaBadge([]);
    }
    accountProfiles.set(data.provider, data);
    if (activeUpdate || data.provider === provider.value) renderAccount();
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
            ['default', 'manual', 'Configuraci\u00f3n del CLI', 'Usar las preferencias nativas de Copilot CLI'],
            ['assisted', 'automatic', 'Permisos asistidos', 'Revisar autom\u00e1ticamente las solicitudes compatibles'],
            ['allow-all', 'shield', 'Permitir todo', 'Autorizar herramientas, rutas y URL seg\u00fan la configuraci\u00f3n de Copilot CLI'],
        ],
    },
};
for (const [id, field] of approvalSettings) {
    field.replaceChildren(...providerPermissions[id].options.map(([value, , label]) => new Option(label, value)));
}
let permissionProvider;
const effort = get('effort');
const replies = new Map();
const activities = new Map();
const conversations = new Map();
const drafts = new Map();
const followUps = new Map();
const canceledFollowUps = new Map();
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
// Keep the real layout mounted while the initial responses arrive in any order.
const startupPending = new Set(['history-load', 'account-profile']);
const startupContinue = get('startup-continue');
const startupTimeout = setTimeout(() => { startupContinue.hidden = false; }, 8000);
function revealChat() {
    clearTimeout(startupTimeout);
    document.body.classList.remove('starting');
    get('startup')?.remove();
}
startupContinue.addEventListener('click', revealChat);
function startupReady(event) {
    if (startupPending.delete(event) && !startupPending.size) revealChat();
}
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
    if (!web && !/^(?:file:\/\/\/|[a-z]:[\\/]|\/(?!\/)|\.{1,2}[\\/]|[\w.-][^:\\]*[\\/]|[\w.-]+\.[\w-]+(?::L?\d+(?::\d+)?|#L\d+)?$)/i.test(target)) return false;
    const anchor = document.createElement('a');
    anchor.className = 'chat-link';
    anchor.dataset.kind = web ? 'web' : 'file';
    const linkText = document.createElement('span');
    linkText.textContent = label;
    if (label.length <= 38 && !/\s/.test(label)) anchor.classList.add('chat-link-short');
    anchor.append(icon(web ? 'web-link' : 'file-link'), linkText);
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

function addImageArtifact(body, label, target, loadPreview) {
    if (!/\.(?:png|jpe?g|gif|webp)$/i.test(target) || /^[a-z]+:\/\//i.test(target)) return false;
    const figure = document.createElement('figure');
    figure.className = 'reply-artifact';
    const caption = document.createElement('figcaption');
    if (!addInlineLink(caption, target, target)) return false;
    const status = document.createElement('p');
    status.className = 'image-preview-status';
    status.textContent = label || 'Vista previa de imagen';
    figure.append(caption, status);
    body.append(figure);
    if (loadPreview) requestImageArtifact({ figure, label, status, target });
    return true;
}

function requestImageArtifact(preview) {
    const id = crypto.randomUUID();
    artifactPreviews.set(id, preview);
    vscode.postMessage({ type: 'image-preview', id, target: preview.target });
}

function zoomableImage(image) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'quiet image-zoom-trigger';
    button.title = 'Ampliar imagen';
    button.setAttribute('aria-label', 'Ampliar imagen: ' + image.alt);
    button.append(image);
    button.addEventListener('click', () => {
        const zoom = get('image-zoom');
        const preview = get('image-zoom-preview');
        preview.alt = image.alt;
        preview.src = image.src;
        zoom.showModal();
    });
    return button;
}

get('image-zoom-close').addEventListener('click', () => get('image-zoom').close());
get('image-zoom').addEventListener('close', () => get('image-zoom-preview').removeAttribute('src'));

const artifactPreviews = new Map();

function readableFormula(source) {
    const symbols = {
        times: '\u00d7', cdot: '\u00b7', div: '\u00f7', pm: '\u00b1',
        neq: '\u2260', leq: '\u2264', geq: '\u2265', approx: '\u2248', infinity: '\u221e', infty: '\u221e',
    };
    const superscript = '\u2070\u00b9\u00b2\u00b3\u2074\u2075\u2076\u2077\u2078\u2079';
    return source.replace(/\\(?:text|mathrm|operatorname)\{([^{}]*)\}/g, '$1')
        .replace(/\\([%&#_$])/g, '$1')
        .replace(/\\(times|cdot|div|pm|neq|leq|geq|approx|infty|infinity)\b/g, (_, name) => symbols[name])
        .replace(/\^(?:\{(\d+)\}|(\d))/g, (_, group, digit) =>
            [...(group ?? digit)].map(value => superscript[Number(value)]).join(''));
}

function setFormula(element, source) {
    element.title = source;
    element.textContent = readableFormula(source);
}

function appendInline(container, text, format = true) {
    const tokens = /(:codex-file-citation\{[^}\n]+\}|`[^`\n]+`|\*\*[^*\n]+\*\*|\*[^*\n]+\*|~~[^~\n]+~~|\$[^$\n]+\$|\[[^\]\n]+\]\((?:<[^>\n]+>|(?:[^()\n]|\([^()\n]*\))+)\)|https?:\/\/[^\s<>"`]+|file:\/\/\/[^\s<>"`]+)/gi;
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
            if (/^[^<>\r\n]+\.[\w-]+(?::L?\d+|#L\d+)$/i.test(value) && addInlineLink(container, value, value)) continue;
            const code = document.createElement('code');
            code.textContent = value;
            container.append(code);
        } else if (format && token.startsWith('**') && token.endsWith('**') && token.length > 4) {
            const strong = document.createElement('strong');
            appendInline(strong, token.slice(2, -2));
            container.append(strong);
        } else if (format && (/^\*[^*]+\*$/.test(token) || /^~~[^~]+~~$/.test(token) || /^\$[^$]+\$$/.test(token))) {
            const tag = token[0] === '*' ? 'em' : token[0] === '~' ? 'del' : 'span';
            const element = document.createElement(tag);
            const trim = tag === 'del' ? 2 : 1;
            const value = token.slice(trim, -trim);
            if (tag === 'span') {
                element.className = 'math-source';
                setFormula(element, value);
            } else element.textContent = value;
            container.append(element);
        } else {
            container.append(token);
        }
    }
}

function appendDiffLines(container, source) {
    for (const [index, line] of source.split('\n').entries()) {
        const span = document.createElement('span');
        span.className = /^\+(?!\+\+)/.test(line) ? 'diff-added'
            : /^-(?!--)/.test(line) ? 'diff-removed' : line.startsWith('@@') ? 'diff-hunk' : '';
        span.textContent = (index ? '\n' : '') + line;
        container.append(span);
    }
}

function highlightCode(code) {
    const source = code.textContent;
    if (code.dataset.language === 'diff' || /^(?:diff --git |--- [^\n]+\r?\n\+\+\+ )/m.test(source)) {
        code.replaceChildren();
        appendDiffLines(code, source);
        return;
    }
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

function renderReply(body, text, loadPreviews = true) {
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
                code.dataset.language = line.trim().slice(3).trim().split(/\s/, 1)[0].toLowerCase();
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
        if (image && addImageArtifact(body, image[1], image[2] || image[3], loadPreviews)) {
            list = paragraph = undefined;
            continue;
        }
        if (line.includes('|') && index + 1 < lines.length) {
            const cells = tableCells(line);
            const divider = tableCells(lines[index + 1]);
            if (cells.length > 1 && cells.length === divider.length && divider.every(cell => /^:?-{3,}:?$/.test(cell))) {
                const wrapper = document.createElement('div');
                wrapper.className = 'table-scroll';
                wrapper.tabIndex = 0;
                wrapper.setAttribute('role', 'region');
                wrapper.setAttribute('aria-label', 'Tabla desplazable');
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
        if (/^\s*(?:(?:-\s*){3,}|(?:\*\s*){3,}|(?:_\s*){3,})$/.test(line)) {
            body.append(document.createElement('hr'));
            list = paragraph = undefined;
            continue;
        }
        if (/^\s*\$\$/.test(line)) {
            const end = /^\s*\$\$.+\$\$\s*$/.test(line) ? index :
                lines.findIndex((entry, position) => position > index && /\$\$\s*$/.test(entry));
            if (end !== -1) {
                const formula = document.createElement('div');
                formula.className = 'math-source math-block';
                setFormula(formula, lines.slice(index, end + 1).join('\n')
                    .replace(/^\s*\$\$|\$\$\s*$/g, '').trim());
                body.append(formula);
                index = end;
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
            const element = document.createElement('h' + heading[1].length);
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
    copy.append(icon('copy'));
    copy.title = 'Copiar mensaje';
    copy.setAttribute('aria-label', copy.title);
    let feedbackTimer;
    copy.addEventListener('click', async () => {
        try {
            await navigator.clipboard.writeText(text);
            copy.replaceChildren(icon('check'));
            copy.title = 'Copiado';
            copy.setAttribute('aria-label', copy.title);
            clearTimeout(feedbackTimer);
            feedbackTimer = setTimeout(() => {
                copy.replaceChildren(icon('copy'));
                copy.title = 'Copiar mensaje';
                copy.setAttribute('aria-label', copy.title);
            }, 1200);
        } catch {
            showError('No se pudo copiar.');
        }
    });
    container.append(copy);
}

const durationNumber = new Intl.NumberFormat('es', { maximumFractionDigits: 1 });

function turnDuration(milliseconds) {
    if (milliseconds > 0 && milliseconds < 100) return '< 0,1 s';
    if (milliseconds < 10000) return durationNumber.format(milliseconds / 1000) + ' s';
    const seconds = Math.round(milliseconds / 1000);
    return seconds < 60 ? seconds + ' s' : Math.floor(seconds / 60) + ' min ' + seconds % 60 + ' s';
}

function updateControls() {
    const locked = busy || submitting;
    updateAccountActions();
    if (settings.open) refreshSettingsForm();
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
    const draftBlocked = !conversation || !connected || !!transcriptLoad || submitting || (busy && !activeHere) ||
        readingImages || imageBlocked || (!input.value.trim() && !attachments.length && !fileContext.length);
    const draftError = imageBlocked ? 'El modelo seleccionado no admite im\u00e1genes' : '';
    const send = get('send');
    const enqueue = get('enqueue');
    const steer = get('steer');
    send.hidden = activeHere;
    send.disabled = activeHere || draftBlocked;
    send.title = draftError || 'Enviar el mensaje';
    enqueue.hidden = !activeHere && !queue?.items.length;
    enqueue.disabled = enqueue.hidden || draftBlocked || queueFull;
    enqueue.title = draftError || (queueFull ? 'La cola est\u00e1 llena' : 'Enviar este mensaje cuando le toque en la cola');
    steer.hidden = !activeHere;
    steer.disabled = steer.hidden || draftBlocked || queueFull || !!stopMode;
    steer.title = draftError || (queueFull ? 'La cola est\u00e1 llena' : 'Detener el turno activo y enviar este mensaje al terminar');
    get('stop').hidden = !activeHere;
    get('stop').disabled = !!stopMode;
    get('stop-background').hidden = !busy;
    get('stop-background').disabled = !!stopMode;
    input.readOnly = submitting && conversation === turnConversation;
    const modelLocked = submitting || !connected || !models.length;
    model.disabled = modelLocked;
    modelPicker.disabled = modelLocked;
    updateModelPicker();
    if (modelPicker.disabled) modelMenu.hidePopover();
    permissions.disabled = locked;
    if (locked) permissionsPanel.hidePopover();
    effort.disabled = modelLocked || effort.options.length <= 1;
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
        remove.title = 'Quitar ' + attachment.name;
        remove.setAttribute('aria-label', remove.title);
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
        remove.title = 'Quitar ' + file.name;
        remove.setAttribute('aria-label', remove.title);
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
                return { ...record, changes: changes.map(({ path, key, added, removed, operation, observed }) =>
                    ({ path, key, added, removed, operation, observed })) };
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

function createTurnActivity(target = transcript, live = false) {
    const group = document.createElement('details');
    const summary = document.createElement('summary');
    const status = document.createElement('span');
    const steps = document.createElement('div');
    group.className = 'turn-activity';
    status.setAttribute('role', 'status');
    const indicator = icon('chevron');
    indicator.classList.add('activity-chevron');
    const currentStep = document.createElement('span');
    currentStep.className = 'activity-current-step';
    currentStep.hidden = true;
    summary.append(status, currentStep, indicator);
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
    const details = document.createElement('details');
    details.className = 'turn-details';
    const detailsLabel = document.createElement('summary');
    detailsLabel.textContent = 'Detalles del turno';
    details.hidden = true;
    details.append(detailsLabel);
    const approvalScope = document.createElement('p');
    approvalScope.className = 'activity-approval-scope';
    approvalScope.hidden = true;
    group.append(summary, approvalScope, filter, steps, details);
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
    status.textContent = live ? 'Trabajando\u2026' : 'Actividad del turno';
    const activity = { group, status, steps, filter, review, reviewTitle, reviewAll, files, details, live, approvalScope,
        reviewedFiles: new Map(), rows: [], categories: new Map(), currentStep };
    summary.addEventListener('click', () => { if (live) activity.manuallyToggled = true; });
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
    const terminal = document.createElement('div');
    terminal.className = 'activity-terminal';
    terminal.tabIndex = 0;
    terminal.setAttribute('role', 'region');
    terminal.setAttribute('aria-label', 'Comando y salida de Shell');
    terminal.hidden = true;
    const shell = document.createElement('div');
    shell.className = 'activity-shell-heading';
    shell.textContent = 'Shell';
    shell.hidden = true;
    const footer = document.createElement('div');
    footer.className = 'activity-shell-status';
    footer.hidden = true;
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
    block.append(shell, terminal, command, preview, full, footer, actions);
    entry.append(title, block);
    row.append(entry, diagnostic);
    activity.rows.push(row);
    return { row, entry, title, detail, command, preview, full, copyCommand, copyDetail, copyError,
        block, diagnostic, reason, terminal, shell, footer };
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

function commandTitle(command, summarizeRead = true) {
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
    if (summarizeRead && read) return 'Leer ' + shortActivityPath(read[1] || read[2] || read[3]);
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
    const heading = record.heading || (kind === 'search' && record.detail?.split('\n')[0]);
    const files = record.changes?.length ? record.changes.slice(0, 3).map(change => changeSummary(change)).join(', ') +
        (record.changes.length > 3 ? ' · +' + (record.changes.length - 3) : '') : '';
    const command = kind === 'command' ? heading || '' : '';
    const commandLabel = command && commandTitle(command, false);
    const [typeIcon, label] = activityTypes[commandLabel && commandLabel.startsWith('Leer ') ? 'read' : kind]
        ?? ['terminal', record.label || 'Herramienta'];
    main.textContent = commandLabel || [kind === 'command' && record.label ? record.label : label, files || heading].filter(Boolean).join(' · ');
    if (kind === 'command') {
        main.textContent = (status === 'inProgress' ? 'Ejecutando ' : status === 'completed'
            ? 'Se ha ejecutado ' : '') + (commandLabel || record.label || 'Comando');
    }
    main.title = command || (record.changes?.length
        ? record.changes.map(change => changeSummary(change, change.path)).join('\n')
        : main.textContent);
    const meta = document.createElement('span');
    meta.className = 'activity-meta';
    meta.textContent = [
        Number.isInteger(record.exitCode) && 'exit ' + record.exitCode,
        Number.isFinite(record.durationMs) && turnDuration(record.durationMs),
    ].filter(Boolean).join(' · ');
    step.row.dataset.status = status || '';
    step.row.dataset.kind = kind || record.label || 'Herramienta';
    step.row.dataset.taskIcon = typeIcon;
    step.row.dataset.summary = command ? commandTitle(command, false) : main.textContent;
    step.row.dataset.invocation = command;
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
    const chevron = icon('chevron');
    chevron.classList.add('activity-chevron');
    step.title.append(state, chevron);
    const output = activityOutput(record, command) || (!command && heading) || '';
    step.command.textContent = command;
    step.command.hidden = step.copyCommand.hidden = !command;
    const followOutput = step.entry.open && status === 'inProgress' &&
        step.terminal.scrollHeight - step.terminal.scrollTop - step.terminal.clientHeight < 24;
    step.detail.textContent = output;
    const lines = output.split(/\r?\n/);
    const preview = lines.slice(0, 3).map(line => line.length > 200 ? line.slice(0, 200) + '…' : line).join('\n');
    step.preview.textContent = preview;
    step.preview.hidden = !output;
    step.full.hidden = !record.outputTruncated && lines.length <= 3 && lines.every(line => line.length <= 200);
    let links = step.entry.querySelector('.activity-file-links');
    if (!links) {
        links = document.createElement('div');
        links.className = 'activity-file-links';
        step.title.after(links);
    }
    links.replaceChildren();
    for (const change of record.changes?.slice(0, 3) ?? []) {
        if (change.operation !== 'delete' && typeof change.path === 'string') {
            addInlineLink(links, shortActivityPath(change.path), change.path);
        }
    }
    links.hidden = !links.childElementCount;
    step.full.querySelector('summary').textContent = record.outputTruncated ? 'Ver salida capturada (truncada)' : 'Ver salida completa';
    if (kind === 'command') {
        step.shell.hidden = step.terminal.hidden = step.footer.hidden = false;
        if (step.command.parentElement !== step.terminal) step.terminal.append(step.command, step.detail);
        step.detail.hidden = !output;
        if (followOutput) step.terminal.scrollTop = step.terminal.scrollHeight;
        step.preview.hidden = true;
        if (!step.full.hidden) {
            let fullOutput = step.full.querySelector('.shell-full-output');
            if (!fullOutput) {
                fullOutput = document.createElement('pre');
                fullOutput.className = 'shell-full-output';
                step.full.append(fullOutput);
            }
            fullOutput.textContent = output;
        }
        const text = status === 'completed' ? 'Listo' : stateLabel || '';
        step.footer.replaceChildren();
        if (stateIcon) step.footer.append(icon(stateIcon));
        step.footer.append(text);
        if (record.outputTruncated) step.footer.append(' \u00b7 Captura truncada');
    }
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

function completedActivityLabel(status, durationMs) {
    const completed = /^Completado(?: \u00b7 (.+))?$/.exec(status);
    if (!completed) return status;
    const duration = Number.isFinite(durationMs) ? turnDuration(durationMs) : completed[1];
    return duration ? 'Ha trabajado durante ' + duration + ' \u00b7 Completado' : status;
}

function updateActivityGroup(activity) {
    const { rows, steps, categories, filter } = activity;
    const failed = rows.filter(row => row.dataset.status === 'failed');
    const onlyFailures = failed.length && filter.getAttribute('aria-pressed') === 'true';
    filter.hidden = !failed.length;
    const batches = [];
    for (const row of onlyFailures ? failed : rows) {
        const kind = row.dataset.kind || 'other';
        if (batches.at(-1)?.kind !== kind) batches.push({ kind, key: rows.indexOf(row), entries: [] });
        batches.at(-1).entries.push(row);
    }
    const groups = [];
    for (const { kind, key, entries } of batches) {
        let category = categories.get(key);
        if (!category) {
            const node = document.createElement('details');
            const title = document.createElement('summary');
            const label = document.createElement('span');
            const body = document.createElement('div');
            const chevron = icon('chevron');
            chevron.classList.add('activity-chevron');
            node.className = 'activity-batch';
            node.open = kind === 'command';
            title.append(icon(activityTypes[kind]?.[0] ?? 'terminal'), label, chevron);
            node.append(title, body);
            category = { node, label, body };
            title.addEventListener('click', () => { category.manuallyToggled = true; });
            categories.set(key, category);
        }
        const running = entries.findIndex(item => item.dataset.status === 'inProgress');
        const complete = entries.filter(item => item.dataset.status === 'completed').length;
        const errors = entries.filter(item => item.dataset.status === 'failed').length;
        const durations = entries.map(item => item.dataset.duration);
        const total = running === -1 && durations.every(Boolean)
            ? ' \u00b7 ' + turnDuration(durations.reduce((sum, duration) => sum + Number(duration), 0)) + ' total' : '';
        const name = kind === 'command' ? (entries.length === 1 ? 'comando' : 'comandos') :
            (activityTypes[kind]?.[1] ?? (kind === 'other' ? 'Otros pasos' : kind));
        const countLabel = kind === 'command' ? entries.length + ' ' + name : name + ' \u00b7 ' + entries.length;
        category.label.textContent = (running >= 0
            ? (kind === 'command' ? 'Ejecutando comando ' : 'En curso \u00b7 Paso ') + (running + 1) + ' de ' + entries.length
            : countLabel + (complete === entries.length && kind === 'command' ? (complete === 1 ? ' completado' : ' completados') : '')) +
            (errors ? ' \u00b7 ' + errors + (errors === 1 ? ' error' : ' errores') : '') + total;
        if (kind === 'command' && complete === entries.length) {
            category.label.title = category.label.textContent;
            category.label.textContent = entries.length === 1 ? 'Ha ejecutado un comando' : 'Ha ejecutado comandos';
        } else category.label.removeAttribute('title');
        if (activity.live && running >= 0 && !category.manuallyToggled) category.node.open = true;
        syncActivityRows(category.body, entries);
        groups.push(category.node);
    }
    syncActivityRows(steps, groups);
    const active = rows.findLast(row => row.dataset.status === 'inProgress');
    const latest = active ?? rows.findLast(row => row.dataset.summary);
    const label = activity.completedLabel || (activity.live ? 'Trabajando\u2026' : 'Detalles del turno');
    if (activity.status.textContent !== label) activity.status.textContent = label;
    activity.status.title = !activity.completedLabel && (latest?.dataset.invocation || latest?.dataset.summary) || label;
    const task = activity.live ? latest?.dataset.summary ?? '' : '';
    const taskIcon = latest?.dataset.taskIcon || 'terminal';
    const preview = activity.currentStep;
    preview.hidden = !task || !!activity.status.dataset.waiting;
    if (!preview.hidden && (preview.textContent !== task || preview.dataset.taskIcon !== taskIcon)) {
        const text = document.createElement('span');
        text.textContent = task;
        preview.replaceChildren(icon(taskIcon), text);
        preview.dataset.taskIcon = taskIcon;
        preview.title = latest.dataset.invocation || task;
    }
}

function showActivityStep(activity, step) {
    activity.group.hidden = false;
    activity.group.open = true;
    step.entry.open = true;
    const category = step.row.closest('.activity-batch');
    if (category) category.open = true;
}

function syncActivityRows(container, rows) {
    for (const [index, row] of rows.entries()) {
        if (container.children[index] !== row) container.insertBefore(row, container.children[index] ?? null);
    }
    for (const row of [...container.children].slice(rows.length)) row.remove();
}

function collectChangedFiles(records) {
    const files = new Map();
    for (const record of records) {
        if (record.status !== 'completed') continue;
        for (const change of record.changes ?? []) {
            if (typeof change.path !== 'string' || !change.path) continue;
            const key = change.key ?? change.path;
            const previous = files.get(key);
            if (change.observed && previous && !previous.observed) continue;
            const file = previous && !previous.observed ? previous :
                { path: change.path, patches: [], count: 0, observed: !!change.observed };
            file.count++;
            if (typeof change.resolvedPath === 'string') file.resolvedPath = change.resolvedPath;
            if (typeof change.displayPath === 'string') file.displayPath = change.displayPath;
            if (typeof change.renamedFrom === 'string') file.renamedFrom = change.renamedFrom;
            if (typeof change.renamedTo === 'string') file.renamedTo = change.renamedTo;
            if (!Number.isSafeInteger(change.added) || !Number.isSafeInteger(change.removed)) file.incompleteCounts = true;
            if (change.operation) file.operation = change.operation === 'update' && file.operation === 'add'
                ? 'add' : change.operation;
            if (Number.isFinite(change.added) && Number.isFinite(change.removed)) {
                file.added = (file.added ?? 0) + change.added;
                file.removed = (file.removed ?? 0) + change.removed;
            }
            if (typeof change.diff === 'string' && change.diff) file.patches.push(change.diff);
            file.truncated ||= !!change.truncated;
            if (change.binary) file.binary = true;
            if (file.count === 1 && typeof change.oldText === 'string' && typeof change.newText === 'string') {
                file.oldText = change.oldText;
                file.newText = change.newText;
            } else if (file.newText !== undefined && file.newText === change.oldText && typeof change.newText === 'string') {
                file.newText = change.newText;
            } else {
                delete file.oldText;
                delete file.newText;
            }
            files.set(key, file);
        }
    }
    return [...files.values()].sort((a, b) => ((b.added ?? 0) + (b.removed ?? 0)) -
        ((a.added ?? 0) + (a.removed ?? 0)));
}

function currentFileReview() {
    if (!conversation) return { files: [], live: false };
    const records = currentEntry()?.records ?? [];
    const activeKey = records.findLastIndex(record => record.role === 'user');
    if (conversation === turnConversation) {
        const files = collectChangedFiles(turnItems);
        return { files, live: true, key: activeKey, time: records[activeKey]?.sentAt };
    }
    const files = collectChangedFiles(records.slice(activeKey + 1));
    return { files, live: false, key: activeKey, time: records[activeKey]?.sentAt };
}

const reviewDisclosure = new Map();
const expandedReviewLists = new Set();
const restoredReviewFiles = new Map();
const reviewFeedback = new Map();
let pendingRevert;
const reviewKey = (id, index, time) => JSON.stringify([id, index, time]);
const fileReview = get('composer-file-review');
const fileReviewBody = get('composer-file-body');
const fileReviewList = get('composer-file-list');
const reviewOperation = {
    update: ['M', 'Modificado'], add: ['A', 'A\u00f1adido'], delete: ['D', 'Eliminado'],
    rename: ['R', 'Renombrado'], conflict: ['!', 'Conflicto'],
};

function reviewLineCounts(files) {
    if (!files.length || files.some(file => file.binary || file.incompleteCounts ||
        !Number.isSafeInteger(file.added) || file.added < 0 ||
        !Number.isSafeInteger(file.removed) || file.removed < 0)) return null;
    return {
        added: files.reduce((total, file) => total + file.added, 0),
        removed: files.reduce((total, file) => total + file.removed, 0),
    };
}

function setReviewLineCounts(container, counts) {
    container.replaceChildren();
    container.hidden = !counts;
    if (!counts) return;
    for (const [sign, count, label, style] of [
        ['+', counts.added, 'l\u00edneas a\u00f1adidas', 'diff-added'],
        ['\u2212', counts.removed, 'l\u00edneas eliminadas', 'diff-removed'],
    ]) {
        const part = document.createElement('span');
        part.className = style;
        part.textContent = sign + count;
        part.title = count + ' ' + label;
        container.append(part);
    }
}

function reviewFileRow(file, live, restored, canUndo) {
    const entry = document.createElement('li');
    entry.className = 'composer-file-entry';
    entry.dataset.path = file.path;
    const hint = file.renamedFrom ? file.renamedFrom + ' \u2192 ' + (file.renamedTo || file.path) + '\n' + file.path : file.path;
    const comparable = !file.binary && (file.patches.length || typeof file.oldText === 'string' || file.observed);
    const row = reviewFileButton(file, 'file', hint, 'file-link');
    row.className = 'quiet composer-file-row';


    const state = document.createElement('span');
    const [badge, status] = reviewOperation[file.operation] ?? ['?', 'Tipo de cambio sin confirmar'];
    const flags = [status, file.binary && 'Binario', restored && 'Restaurado en el editor'].filter(Boolean).join(' \u00b7 ');
    state.className = 'composer-file-state';
    state.dataset.operation = file.operation || 'unknown';
    state.textContent = badge;
    state.title = flags;
    const accessible = document.createElement('span');
    accessible.className = 'visually-hidden';
    accessible.textContent = flags;
    state.append(accessible);
    row.prepend(state);

    const path = (file.renamedTo || file.displayPath || file.path).replace(/\\/g, '/');
    const slash = path.lastIndexOf('/');
    const name = document.createElement('span');
    name.className = 'composer-file-name';
    const oldName = file.renamedFrom?.split(/[\\/]/).at(-1);
    name.textContent = (oldName ? oldName + ' \u2192 ' : '') + path.slice(slash + 1);
    const directory = document.createElement('span');
    directory.className = 'composer-file-directory';
    directory.textContent = slash >= 0 ? path.slice(0, slash + 1) : '';
    const pathLabel = document.createElement('span');
    pathLabel.className = 'composer-file-path';
    pathLabel.append(name, directory);
    const counts = document.createElement('span');
    counts.className = 'composer-file-meta';
    const metrics = reviewLineCounts([file]);
    setReviewLineCounts(counts, metrics);
    row.setAttribute('aria-label', (comparable ? 'Ver cambios de ' : 'Revisar datos de ') + hint +
        ', ' + flags + (metrics ? ', ' + metrics.added + ' l\u00edneas a\u00f1adidas, ' +
            metrics.removed + ' l\u00edneas eliminadas' : ''));
    const flag = document.createElement('span');
    flag.className = 'composer-file-flag';
    flag.textContent = restored ? 'Restaurado' : file.binary ? 'Binario' : '';
    flag.hidden = !flag.textContent;
    row.append(pathLabel, counts, flag, icon('web-link'));
    entry.append(row);

    if (!live) {
        const actions = document.createElement('div');
        actions.className = 'composer-file-row-actions';
        const trigger = document.createElement('button');
        trigger.type = 'button';
        trigger.className = 'quiet';
        trigger.dataset.action = 'actions';
        trigger.title = 'Acciones de ' + file.path;
        trigger.setAttribute('aria-label', trigger.title);
        trigger.setAttribute('aria-expanded', 'false');
        trigger.textContent = '\u22ef';
        const menu = document.createElement('div');
        menu.className = 'popup composer-file-menu';
        menu.popover = 'auto';
        for (const [action, label, iconName, available] of [
            ['file-open', 'Abrir archivo', 'file-link', file.operation !== 'delete'],
            ['file-copy-path', 'Copiar ruta', 'copy', true],
            ['file-copy-patch', 'Copiar parche', 'terminal',
                !file.truncated && file.patches.length === 1 && file.patches[0].startsWith('diff --git ')],
            ['file-revert', 'Revertir este archivo', 'history', canUndo],
        ]) {
            if (!available) continue;
            const button = reviewFileButton(file, action, label, iconName, () => {
                menu.hidePopover();
                trigger.focus({ preventScroll: true });
            });
            button.append(label);
            menu.append(button);
        }
        trigger.addEventListener('click', () => {
            if (menu.matches(':popover-open')) {
                menu.hidePopover();
                return;
            }
            const anchor = trigger.getBoundingClientRect();
            menu.showPopover();
            const size = menu.getBoundingClientRect();
            menu.style.left = Math.max(4, Math.min(window.innerWidth - size.width - 4, anchor.right - size.width)) + 'px';
            menu.style.top = (anchor.bottom + size.height + 8 <= window.innerHeight
                ? anchor.bottom + 4 : Math.max(4, anchor.top - size.height - 4)) + 'px';
            menu.querySelector('button').focus({ preventScroll: true });
        });
        menu.addEventListener('toggle', () => trigger.setAttribute('aria-expanded', String(menu.matches(':popover-open'))));
        actions.append(trigger, menu);
        entry.append(actions);
    }
    return entry;
}

function renderComposerFileReview() {
    const { files, live, key, time } = currentFileReview();
    fileReview.hidden = !files.length;
    if (!files.length) return;
    const id = reviewKey(conversation, key, time);
    const restored = restoredReviewFiles.get(id);
    const feedback = reviewFeedback.get(id);
    const fullyRestored = files.every(file => restored?.has(file.path));
    const hasConflict = files.some(file => file.operation === 'conflict');
    const reverting = pendingRevert?.id === id;
    const unavailable = live || busy || submitting || !!pendingRevert;
    fileReview.classList.toggle('file-review-conflict', hasConflict);
    fileReview.classList.toggle('file-review-restored', fullyRestored);
    fileReviewBody.hidden = !(reviewDisclosure.get(id) ??
        (!fullyRestored && (hasConflict || files.length <= (live ? 3 : 5))));
    get('composer-file-count').textContent = files.length +
        (files.length === 1 ? ' archivo modificado' : ' archivos modificados');
    const total = get('composer-file-totals');
    setReviewLineCounts(total, reviewLineCounts(files));
    get('composer-file-toggle').setAttribute('aria-expanded', String(!fileReviewBody.hidden));

    const diff = get('composer-file-diff');
    get('composer-file-diff-label').textContent = live ? 'Ver diff parcial' : 'Ver cambios';
    diff.title = live ? 'Abrir los cambios detectados hasta ahora. El turno sigue en curso.' :
        fullyRestored ? 'Abrir la captura del turno' : 'Abrir los cambios en el editor';
    const revert = get('composer-file-revert');
    revert.disabled = unavailable || hasConflict || !!restored?.size || !files.every(canRevertReviewFile);
    revert.querySelector('span').textContent = reverting ? 'Revirtiendo\u2026' : 'Revertir';
    const status = reverting ? (pendingRevert.path ? 'Revirtiendo el archivo seleccionado en el editor.' :
        'Esperando la confirmaci\u00f3n en el editor.') :
        fullyRestored ? 'Texto anterior restaurado en el editor. Revisa y guarda los archivos.' : '';
    const reason = unavailable ? 'Disponible cuando termine la operaci\u00f3n en curso.' :
        hasConflict ? 'Resuelve los conflictos antes de revertir.' :
        restored?.size ? 'El texto ya se restaur\u00f3 en el editor.' :
        revert.disabled ? 'AI-CORE no puede deshacer estos cambios con seguridad. Rev\u00edsalos en el diff.' : '';
    const revertControl = get('composer-file-revert-control');
    revertControl.tabIndex = revert.disabled ? 0 : -1;
    revertControl.title = reason;
    if (revert.disabled) revertControl.setAttribute('aria-label', 'Revertir no disponible. ' + reason);
    else revertControl.removeAttribute('aria-label');
    revert.title = reason || 'Restaurar el texto del conjunto de archivos de este turno, previa confirmaci\u00f3n';
    const message = get('composer-file-feedback');
    message.textContent = feedback?.text || status;
    message.classList.toggle('composer-file-error', !!feedback?.error);
    message.hidden = !message.textContent;

    const limit = 3;
    const expanded = expandedReviewLists.has(id);
    const more = get('composer-file-more');
    more.hidden = files.length <= limit;
    more.setAttribute('aria-expanded', String(expanded));
    const extra = files.length - limit;
    more.querySelector('span').textContent = expanded ? 'Mostrar menos' :
        'Mostrar ' + extra + (extra === 1 ? ' archivo m\u00e1s' : ' archivos m\u00e1s');
    const sameReview = fileReviewList.dataset.reviewId === id;
    const scrollTop = sameReview ? fileReviewList.scrollTop : 0;
    const focus = fileReviewList.contains(document.activeElement) ? document.activeElement : null;
    const focusedPath = focus?.closest('li')?.dataset.path;
    const rows = (expanded ? files : files.slice(0, limit)).map(file =>
        reviewFileRow(file, live, restored?.has(file.path),
            !unavailable && !restored?.has(file.path) && canRevertReviewFile(file)));
    fileReviewList.dataset.reviewId = id;
    fileReviewList.replaceChildren(...rows);
    if (sameReview && focusedPath) {
        const row = rows.find(entry => entry.dataset.path === focusedPath);
        const replacement = [...(row?.querySelectorAll('[data-action]') ?? [])]
            .find(control => control.dataset.action === (focus.closest('.composer-file-menu') ? 'actions' : focus.dataset.action));
        (replacement ?? row?.firstElementChild ?? more).focus({ preventScroll: true });
    }
    fileReviewList.scrollTop = expanded ? scrollTop : 0;
}

function canRevertReviewFile(file) {
    return /^(?:[a-z]:[\\/]|\/)/i.test(file.path) && !file.truncated && !file.binary &&
        (!file.operation || file.operation === 'update') && typeof file.oldText === 'string' &&
        typeof file.newText === 'string' && file.oldText !== file.newText &&
        !file.oldText.includes('\0') && !file.newText.includes('\0');
}

function reviewFileButton(file, action, label, iconName, beforeAction) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'quiet';
    button.title = label;
    button.dataset.action = action;
    button.setAttribute('aria-label', label);
    button.append(icon(iconName));
    button.addEventListener('click', () => {
        beforeAction?.();
        openTurnReview(action, file.path);
    });
    return button;
}

function openTurnReview(action, path) {
    const { files, live, key, time } = currentFileReview();
    const reverting = action === 'revert' || action === 'file-revert';
    if (!files.length || (reverting && (live || busy || submitting || pendingRevert))) return;
    const id = reviewKey(conversation, key, time);
    const selection = path === undefined ? files : files.filter(file => file.path === path).slice(0, 1);
    if (path !== undefined && !selection.length) return;
    if (action === 'file-copy-path') selection[0] = { path: selection[0].path };
    else if (action === 'file-open') {
        const [file] = selection;
        selection[0] = { path: file.path, resolvedPath: file.resolvedPath, operation: file.operation };
    }
    reviewFeedback.delete(id);
    if (reverting) pendingRevert = { id, path };
    vscode.postMessage({ type: 'turn-file-review', action, path, files: selection, turn: key, time, reviewId: id,
        historical: !!restoredReviewFiles.get(id)?.has(path) || restoredReviewFiles.get(id)?.size === files.length });
    renderComposerFileReview();
    if (reverting) get('composer-file-feedback').focus({ preventScroll: true });
}

get('composer-file-toggle').addEventListener('click', () => {
    const { key, time } = currentFileReview();
    reviewDisclosure.set(reviewKey(conversation, key, time), fileReviewBody.hidden);
    renderComposerFileReview();
});
get('composer-file-more').addEventListener('click', () => {
    const { key, time } = currentFileReview();
    const id = reviewKey(conversation, key, time);
    if (!expandedReviewLists.delete(id)) expandedReviewLists.add(id);
    renderComposerFileReview();
});
get('composer-file-diff').addEventListener('click', () => openTurnReview('diff'));
get('composer-file-revert').addEventListener('click', () => openTurnReview('revert'));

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
        if (change.diff) appendDiffLines(content, body);
        else content.textContent = body;
        preview.append(title, content);
        file.previews.append(preview);
    }
    const count = activity.reviewedFiles.size;
    activity.review.hidden = !count;
    activity.reviewAll.hidden = !activity.files.querySelector('.review-preview');
    activity.reviewTitle.textContent = 'Cambios en archivos (' + count + ')';
}

function addCodeToolbar(code) {
    const pre = code.closest('pre');
    const wrapper = document.createElement('div');
    wrapper.className = 'chat-code-block';
    wrapper.classList.toggle('chat-diff-block', !!code.querySelector('.diff-added, .diff-removed, .diff-hunk'));
    const toolbar = document.createElement('div');
    toolbar.className = 'code-actions';
    const copy = document.createElement('button');
    copy.type = 'button';
    copy.className = 'quiet code-copy';
    copy.setAttribute('aria-label', 'Copiar c\u00f3digo');
    copy.title = 'Copiar c\u00f3digo';
    copy.append(icon('copy'));
    const feedback = document.createElement('span');
    feedback.className = 'code-copy-feedback';
    feedback.setAttribute('role', 'status');
    let timer;
    copy.addEventListener('click', async () => {
        try {
            await navigator.clipboard.writeText(code.textContent);
            copy.replaceChildren(icon('check'));
            feedback.textContent = 'Copiado';
            clearTimeout(timer);
            timer = setTimeout(() => {
                feedback.textContent = '';
                copy.replaceChildren(icon('copy'));
            }, 1200);
        } catch {
            showError('No se pudo copiar.');
        }
    });
    toolbar.append(feedback, copy);
    if (/^(?:diff --git |--- [^\n]+\r?\n\+\+\+ )/m.test(code.textContent)) {
        addAction(toolbar, 'Guardar parche', () => vscode.postMessage({ type: 'export', format: 'patch', text: code.textContent }));
    }
    pre.before(wrapper);
    wrapper.append(toolbar, pre);
}

function addRecord(record, index) {
    const message = addMessage(record.role === 'user' ? 'You' : activeName, record.text, record.images);
    const actions = document.createElement('div');
    actions.className = 'message-actions';
    if (record.role === 'assistant') {
        renderReply(message.body, record.text);
        if (record.text) addCopyAction(actions, record.text);
        for (const code of message.body.querySelectorAll('pre code')) addCodeToolbar(code);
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
    message.article.append(actions);
    return message.article;
}

function addAction(container, label, action, tooltip, iconName) {
    const element = document.createElement(action ? 'button' : 'span');
    element.className = 'quiet message-action';
    if (iconName) element.append(icon(iconName));
    element.append(label);
    if (tooltip) element.title = tooltip;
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

function renderTranscript(latestState = null, scrollToEnd = true) {
    hideLinkTooltip();
    transcript.replaceChildren();
    let activity;
    let latestActivity;
    let prompt;
    let promptIndex = -1;
    const records = currentEntry()?.records ?? [];
    const lastPrompt = records.findLastIndex(record => record.role === 'user');
    records.forEach((record, index) => {
        if (record.role !== 'tool') {
            const article = addRecord(record, index);
            if (record.role === 'user') {
                activity = undefined;
                prompt = article;
                promptIndex = index;
            }
            return;
        }
        if (!activity) {
            activity = createTurnActivity();
            latestActivity = activity;
            if (prompt) prompt.after(activity.group, activity.review);
            prompt = undefined;
        }
        if (record.label === 'Estado del turno' && record.status) {
            activity.completedLabel = completedActivityLabel(record.status, record.durationMs);
            const files = collectChangedFiles(records.slice(promptIndex + 1, index));
            if (files.length && (promptIndex < lastPrompt || conversation === turnConversation)) {
                const details = document.createElement('details');
                details.className = 'historical-file-review';
                const summary = document.createElement('summary');
                summary.textContent = files.length + (files.length === 1 ? ' fichero modificado' : ' ficheros modificados');
                details.append(summary);
                activity.review.after(details);
                const turn = promptIndex;
                const time = records[turn]?.sentAt;
                details.addEventListener('toggle', () => {
                    if (!details.open || details.childElementCount > 1) return;
                    addAction(details, 'Ver captura del turno', () => vscode.postMessage({
                        type: 'turn-file-review', action: 'diff', files, turn, time, historical: true,
                    }), 'Abrir los cambios registrados en el editor', 'web-link');
                });
            }
            activity.group.classList.add('activity-completed');
            const failure = activity.rows.find(row => row.dataset.status === 'failed');
            if (failure || /^Error(\u00b7:$| ·)/.test(record.status)) {
                activity.group.open = true;
                if (failure) {
                    failure.closest('.activity-batch').open = true;
                    failure.querySelector('details').open = true;
                }
            }
            const paths = [...activity.reviewedFiles.keys()];
            const description = [record.status, record.detail, paths.length && 'Archivos modificados: ' + paths.join(', ')]
                .filter(Boolean).join('\n');
            activity.details.hidden = false;
            const footer = activity.details;
            footer.addEventListener('toggle', () => {
                if (!footer.open || footer.querySelector('pre')) return;
                const detail = document.createElement('pre');
                detail.textContent = description;
                footer.append(detail);
                addActivityCopy(footer, 'Copiar detalles', detail);
            });
            updateActivityGroup(activity);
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
    if (latestState && latestActivity) {
        latestActivity.group.open = latestState.open;
        for (const [kind, category] of latestActivity.categories) {
            category.node.open = latestState.categories.get(kind) ?? category.node.open;
        }
        for (const [index, row] of latestActivity.rows.entries()) {
            const step = row.querySelector('details');
            const saved = latestState.rows[index];
            if (!saved) continue;
            step.open = saved.open;
            const full = step.querySelector('details');
            if (full) full.open = saved.full;
        }
        if (latestState.revealFailure) {
            const failed = latestActivity.group.querySelector('.tool-activity[data-status="failed"]');
            if (failed) {
                failed.closest('.activity-batch').open = true;
                failed.querySelector('details').open = true;
            }
        }
    }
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
        renderTranscript(null, position === undefined);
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

function historySnippet(text) {
    return text.slice(0, 8000).replace(/^\s{0,3}(`{3,}|~{3,})[^\n]*\n[\s\S]*?(?:^\s{0,3}\1[ \t]*$|(?![\s\S]))/gm, ' ')
        .replace(/!?(?:\[([^\]]+)\]\([^\n)]*\))/g, '$1')
        .replace(/^\s*(?:#{1,6}\s+|>\s*|[-*+]\s+|\d+[.)]\s+)/gm, '')
        .replace(/(`+|\*{1,3}|_{1,3}|~~)(\S(?:[^\n]*?\S)?)\1/g, '$2')
        .replace(/^\s*(?:-{3,}|={3,}|\*{3,})\s*$/gm, '')
        .replace(/\s+/g, ' ').trim();
}

function renderHistory() {
    const history = get('history');
    const search = get('history-search');
    const query = search.value.toLowerCase().trim();
    get('clear-history-search').hidden = !search.value;
    const showArchived = get('show-archived').getAttribute('aria-pressed') === 'true';
    const stop = get('stop-background');
    const stopHadFocus = document.activeElement === stop;
    get('history-stop-slot').append(stop);
    const runningTitle = conversations.get(turnConversation)?.title;
    stop.title = runningTitle ? 'Detener respuesta en curso: ' + runningTitle : 'Detener respuesta en curso';
    stop.setAttribute('aria-label', stop.title);
    const entries = [...conversations].reverse().filter(([, entry]) => entry.provider === activeProvider && (entry.records.length || entry.storedThreadId))
        .sort(([, a], [, b]) => Number(!!b.pinned) - Number(!!a.pinned) || (b.updatedAt || 0) - (a.updatedAt || 0));
    if (!get('recent').hidden) historyPosition = history.scrollTop;
    history.replaceChildren();
    for (const [id, entry] of entries) {
        if (entry.archived && !showArchived) continue;
        if (query && !entry.title.toLowerCase().includes(query) &&
            !entry.preview?.toLowerCase().includes(query) &&
            !entry.records.some(record => record.text?.toLowerCase().includes(query))) continue;
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'quiet history-open';
        const title = document.createElement('strong');
        title.textContent = entry.title;
        title.title = entry.title;
        const meta = document.createElement('span');
        meta.className = 'history-meta';
        const running = id === turnConversation && busy;
        const queued = followUps.get(id)?.items.length;
        const dateLabel = relativeDate(entry.updatedAt);
        if (dateLabel) {
            const date = document.createElement('time');
            date.className = 'history-date';
            const timestamp = new Date(entry.updatedAt);
            date.dateTime = timestamp.toISOString();
            date.title = new Intl.DateTimeFormat('es', { dateStyle: 'long', timeStyle: 'short' }).format(timestamp);
            date.append(icon('clock'), dateLabel);
            meta.append(date);
        }
        const result = running ? '' : backgroundTurnResults.get(id);
        const failed = !!turnResults.get(id)?.error || /^Error\b/.test(result ?? '');
        const draft = drafts.get(id);
        for (const [label, kind, iconName] of [
            [running && (stopMode ? 'Deteniendo\u2026' : turnStatus?.dataset.waiting ? 'Esperando respuesta' : 'En curso'), 'running', ''],
            [queued && queued + ' en cola', 'queued', 'clock'],
            [entry.pinned && 'Anclada', 'pinned', 'pin'],
            [entry.archived && 'Archivada', 'archived', 'archive'],
            [result || (failed && !running && 'Error del turno'), failed ? 'error' : 'result', failed ? 'close' : ''],
            [(draft?.text || draft?.attachments?.length || draft?.files?.length) && 'Borrador', 'draft', 'edit'],
        ]) {
            if (!label) continue;
            const badge = document.createElement('span');
            badge.className = 'history-pill history-pill-' + kind;
            if (iconName) badge.append(icon(iconName));
            badge.append(label);
            meta.append(badge);
        }
        const preview = document.createElement('span');
        preview.className = 'history-preview';
        preview.textContent = historySnippet(entry.records.findLast(record => record.text)?.text ?? '') ||
            historySnippet(entry.preview ?? '') || 'Mensaje con adjuntos';
        button.append(title, meta, preview);
        button.addEventListener('click', () => openConversation(id));
        const row = document.createElement('div');
        row.className = 'history-item';
        row.classList.toggle('history-item-running', running);
        const menu = document.createElement('details');
        menu.className = 'history-actions';
        const summary = document.createElement('summary');
        summary.textContent = '\u22ef';
        summary.title = 'Acciones de ' + entry.title;
        summary.setAttribute('aria-label', summary.title);
        menu.append(summary);
        const actions = document.createElement('div');
        actions.className = 'popup';
        for (const [label, action] of [
            ['Renombrar', () => requestHistoryAction('rename', id)],
            [entry.pinned ? 'Desanclar' : 'Anclar', () => toggleConversationFlag(id, 'pinned')],
            [entry.archived ? 'Desarchivar' : 'Archivar', () => toggleConversationFlag(id, 'archived')],
            ['Duplicar', () => duplicateConversation(id)],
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
        const tools = document.createElement('div');
        tools.className = 'history-row-tools';
        if (running) tools.append(stop);
        if (!entry.storedThreadId) tools.append(menu);
        if (tools.childElementCount) row.append(tools);
        history.append(row);
    }
    const count = history.childElementCount;
    get('history-count').textContent = count + (count === 1 ? ' conversaci\u00f3n' : ' conversaciones');
    if (stopHadFocus && busy && !stopMode) stop.focus({ preventScroll: true });
    const active = currentEntry();
    get('recent').hidden = !!conversation;
    get('conversation-bar').hidden = !conversation;
    get('compose-area').hidden = !conversation;
    renderComposerFileReview();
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
    if (!Number.isFinite(timestamp) || timestamp <= 0 || timestamp > 8640000000000000) return '';
    const minutes = Math.max(0, Math.floor((Date.now() - timestamp) / 60000));
    const format = new Intl.RelativeTimeFormat('es', { numeric: 'auto' });
    if (minutes === 0) return 'Ahora';
    if (minutes < 60) return format.format(-minutes, 'minute');
    if (minutes < 1440) return format.format(-Math.floor(minutes / 60), 'hour');
    if (minutes < 10080) return format.format(-Math.floor(minutes / 1440), 'day');
    return new Intl.DateTimeFormat('es', { day: 'numeric', month: 'short',
        ...(new Date(timestamp).getFullYear() === new Date().getFullYear() ? {} : { year: 'numeric' }),
    }).format(timestamp);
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
function refreshHistoryFilters() {
    get('history').scrollTop = 0;
    renderHistory();
}
function clearHistorySearch() {
    const search = get('history-search');
    search.value = '';
    refreshHistoryFilters();
    search.focus();
}
get('history-search').addEventListener('input', refreshHistoryFilters);
get('history-search').addEventListener('keydown', event => {
    if (event.key !== 'Escape' || !event.currentTarget.value) return;
    event.preventDefault();
    clearHistorySearch();
});
get('clear-history-search').addEventListener('click', clearHistorySearch);
get('show-archived').addEventListener('click', event => {
    const filter = event.currentTarget;
    filter.setAttribute('aria-pressed', String(filter.getAttribute('aria-pressed') !== 'true'));
    refreshHistoryFilters();
});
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
function duplicateConversation(sourceId) {
    const entry = conversations.get(sourceId);
    if (!entry || busy || submitting || readingImages) return;
    const id = crypto.randomUUID();
    const copy = {
        provider: entry.provider, title: entry.title.slice(0, 72) + ' (copia)', instructions: entry.instructions,
        records: entry.records.map(record => ({ ...record, id: crypto.randomUUID() })),
    };
    updateConversation(copy);
    conversations.set(id, copy);
    saveHistory();
    openConversation(id);
}
get('duplicate-chat').addEventListener('click', () => duplicateConversation(conversation));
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
    updateControls();
}

function updateModelPicker() {
    const selected = selectedModel();
    const name = selected?.displayName || selected?.model || 'Modelo';
    const level = effort.value || selected?.defaultReasoningEffort;
    const value = [name, level].filter(Boolean).join(' \u00b7 ');
    if (modelPicker.textContent !== value) modelPicker.textContent = value;
    const label = busy ? 'Modelo y esfuerzo del pr\u00f3ximo mensaje' : 'Cambiar modelo y esfuerzo';
    modelPicker.title = label + ': ' + value;
    modelPicker.setAttribute('aria-label', modelPicker.title);
}

model.addEventListener('change', updateEfforts);
effort.addEventListener('change', updateModelPicker);
function renderPermissions() {
    const profile = providerPermissions[permissionProvider];
    if (!profile) return;
    const canSelect = permissionProvider !== 'copilot';
    const mode = conversationPermissions.get(conversation) ?? defaultApprovals?.[permissionProvider] ??
        (permissionProvider === 'claude' ? 'default' : 'manual');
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
            option.title = description;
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
    if (!canSelect) {
        permissionsLabel.textContent = profile.options.find(([id]) => id === (defaultApprovals?.copilot ?? 'default'))?.[2] || 'Permisos';
    }
    permissions.title = canSelect ? 'Cambiar el modo de aprobaci\u00f3n: ' + permissionsLabel.textContent
        : 'Consultar los modos de aprobaci\u00f3n de Copilot CLI';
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
    note.textContent = 'Cambia el modo de Copilot en Ajustes. Se aplica al siguiente turno.';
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
function moveQueuedItem(queue, item, destination) {
    const source = queue.items.indexOf(item);
    if (source < 0 || !queue.items[destination] || source === destination ||
        queue.items.some(entry => entry.editing) || stopMode === 'steer') return false;
    queue.items.splice(source, 1);
    queue.items.splice(destination, 0, item);
    return true;
}

function renderFollowUps() {
    const panel = get('follow-ups');
    const id = conversation;
    const queue = followUps.get(id);
    const undo = canceledFollowUps.get(id);
    panel.hidden = !queue?.items.length && !undo;
    if (panel.hidden) {
        panel.replaceChildren();
        return;
    }
    const previousList = panel.querySelector('ol');
    const scrollTop = previousList?.scrollTop ?? 0;
    const focused = document.activeElement;
    const hadFocus = panel.contains(focused);
    const editingItem = panel.contains(focused) && focused.tagName === 'TEXTAREA' ? focused.dataset.queueIndex : undefined;
    const selection = editingItem === undefined ? undefined : [focused.selectionStart, focused.selectionEnd];
    const content = document.createDocumentFragment();
    if (undo) {
        const notice = document.createElement('div');
        notice.className = 'queue-undo';
        const message = document.createElement('span');
        message.setAttribute('role', 'status');
        message.textContent = 'Mensaje retirado';
        notice.append(message);
        addAction(notice, 'Deshacer', () => {
            const current = followUps.get(id) ?? { items: [], paused: undo.paused };
            if (current.items.length >= maxFollowUps || current.items.some(item => item.editing)) return;
            clearTimeout(undo.timer);
            canceledFollowUps.delete(id);
            const next = stopMode === 'steer' && current.items[0]?.awaitingStop ? 1 : 0;
            current.items.splice(Math.max(next, Math.min(undo.index, current.items.length)), 0, undo.item);
            delete current.collapsed;
            followUps.set(id, current);
            dispatchFollowUp(id);
            renderHistory();
        });
        notice.lastElementChild.disabled = queue?.items.length >= maxFollowUps || !!queue?.items.some(item => item.editing);
        content.append(notice);
    }
    if (!queue?.items.length) {
        panel.replaceChildren(content);
        if (hadFocus) panel.querySelector('button')?.focus();
        return;
    }
    const editing = queue.items.some(item => item.editing);
    const locked = editing || stopMode === 'steer';
    const collapsed = queue.collapsed ?? (!editing && queue.items.length > 1);
    const header = document.createElement('div');
    header.className = 'queue-header';
    const toggle = document.createElement('button');
    toggle.type = 'button';
    toggle.className = 'quiet queue-toggle';
    const wait = 'Esperan al cierre del turno y sus comandos';
    toggle.title = queue.paused || wait;
    toggle.setAttribute('aria-controls', 'queue-list');
    toggle.setAttribute('aria-expanded', String(!collapsed));
    toggle.append(icon('chevron'), icon('clock'), queue.items.length + ' En cola');
    toggle.addEventListener('click', () => {
        queue.collapsed = !collapsed;
        renderFollowUps();
        panel.querySelector('.queue-toggle')?.focus({ preventScroll: true });
    });
    header.append(toggle);
    if (queue.paused) addAction(header, 'Reanudar cola', () => {
        if (busy || submitting || !connected) return;
        queue.paused = '';
        dispatchFollowUp(id);
        renderHistory();
    });
    if (queue.paused) {
        const status = document.createElement('span');
        status.className = 'queue-paused';
        status.textContent = queue.paused;
        header.append(status);
    }
    content.append(header);

    const list = document.createElement('ol');
    list.id = 'queue-list';
    list.hidden = collapsed;
    let dragged;
    let restoredEditor;
    for (const [index, item] of queue.items.entries()) {
        const row = document.createElement('li');
        row.className = 'queue-item';
        const heading = document.createElement('div');
        heading.className = 'queue-item-heading';
        const reorder = (destination, restoreFocus = true) => {
            if (!moveQueuedItem(queue, item, destination)) return;
            dispatchFollowUp(id);
            renderHistory();
            if (restoreFocus) panel.querySelectorAll('li.queue-item')[destination]?.querySelector('.queue-grip')?.focus();
        };
        if (queue.items.length > 1 && !locked) {
            const grip = document.createElement('button');
            grip.type = 'button';
            grip.className = 'quiet queue-grip';
            grip.draggable = true;
            grip.textContent = '\u283f';
            grip.title = 'Arrastrar o usar Alt + flecha arriba o abajo';
            grip.setAttribute('aria-label', 'Reordenar mensaje ' + (index + 1));
            grip.addEventListener('dragstart', event => {
                dragged = item;
                event.dataTransfer.effectAllowed = 'move';
                event.dataTransfer.setData('application/x-ai-core-queue', String(index));
            });
            grip.addEventListener('dragend', () => { dragged = undefined; });
            row.addEventListener('dragover', event => {
                if (!dragged || dragged === item) return;
                event.preventDefault();
                event.dataTransfer.dropEffect = 'move';
            });
            row.addEventListener('drop', event => {
                if (!dragged || dragged === item) return;
                event.preventDefault();
                if (moveQueuedItem(queue, dragged, index)) {
                    dispatchFollowUp(id);
                    renderHistory();
                }
            });
            row.addEventListener('keydown', event => {
                if (!event.altKey || !['ArrowUp', 'ArrowDown'].includes(event.key)) return;
                event.preventDefault();
                reorder(index + (event.key === 'ArrowUp' ? -1 : 1));
            });
            heading.append(grip);
        }
        const actions = document.createElement('div');
        actions.className = 'queue-actions';
        heading.append(actions);
        row.append(heading);
        if (item.editing) {
            const editor = document.createElement('textarea');
            editor.maxLength = 20000;
            editor.rows = 2;
            editor.value = item.editing.text;
            editor.dataset.queueIndex = String(index);
            if (editingItem === editor.dataset.queueIndex) restoredEditor = editor;
            editor.setAttribute('aria-label', 'Editar instrucci\u00f3n en cola');
            editor.addEventListener('input', () => { item.editing.text = editor.value; });
            const finishEditing = () => {
                delete item.editing;
                dispatchFollowUp(id);
                renderHistory();
                panel.querySelectorAll('li.queue-item')[index]?.querySelector('.queue-edit')?.focus();
            };
            editor.addEventListener('keydown', event => {
                if (event.key !== 'Escape') return;
                event.preventDefault();
                finishEditing();
            });
            row.append(editor);
            addAction(actions, 'Guardar', () => {
                if (!item.editing.text.trim() && !item.attachments.length && !item.files.length) {
                    editor.focus();
                    return;
                }
                item.text = item.editing.text;
                finishEditing();
            });
            addAction(actions, 'Salir de edici\u00f3n', finishEditing, 'Salir sin guardar los cambios');
        } else {
            const text = document.createElement('div');
            text.className = 'queue-message message-body';
            text.title = item.text || 'Mensaje con adjuntos';
            text.id = 'queue-message-' + index;
            renderReply(text, text.title, false);
            const expand = document.createElement('button');
            expand.type = 'button';
            expand.className = 'quiet queue-icon-action queue-expand';
            expand.setAttribute('aria-controls', text.id);
            expand.append(icon('chevron'));
            const syncPreview = () => {
                text.classList.toggle('queue-message-expanded', !!item.expanded);
                expand.setAttribute('aria-expanded', String(!!item.expanded));
                expand.title = item.expanded ? 'Contraer mensaje' : 'Expandir mensaje';
                expand.setAttribute('aria-label', expand.title);
            };
            const togglePreview = () => {
                item.expanded = !item.expanded;
                syncPreview();
            };
            expand.addEventListener('click', togglePreview);
            text.addEventListener('click', event => {
                if (!event.target.closest('a, button, summary') && !window.getSelection()?.toString()) togglePreview();
            });
            syncPreview();
            actions.append(expand);
            row.append(text);
            const context = document.createElement('div');
            context.className = 'queue-context';
            const selectedModel = models.find(entry => entry.model === item.model) ?? models.find(entry => entry.isDefault);
            const permission = item.permissionMode ?? defaultApprovals?.[activeProvider];
            const permissions = providerPermissions[activeProvider]?.options.find(([key]) => key === permission)?.[2];
            const metadata = [
                ['image', item.attachments.length && item.attachments.length +
                    (item.attachments.length === 1 ? ' imagen' : ' im\u00e1genes')],
                ['file-link', item.files.length === 1 ? item.files[0].name : item.files.length && item.files.length + ' ficheros'],
                ['terminal', selectedModel?.displayName || item.model],
                ['shield', permissions || (permission && 'Permiso no disponible')],
                ['clock', item.awaitingStop && (stopMode === 'steer' ? 'Siguiente al abortar' : 'Siguiente en cola')],
            ];
            for (const [iconName, label] of metadata) {
                if (!label) continue;
                const chip = document.createElement('span');
                chip.className = 'queue-chip';
                chip.title = label;
                if (iconName === 'shield' && !permissions) chip.classList.add('queue-chip-warning');
                if (iconName === 'image' && selectedModel?.inputModalities?.length &&
                    !selectedModel.inputModalities.includes('image')) {
                    chip.classList.add('queue-chip-warning');
                    chip.title = 'El modelo de este mensaje no admite imágenes';
                }
                const value = document.createElement('span');
                value.textContent = label;
                chip.append(icon(iconName), value);
                context.append(chip);
            }
            if (context.childElementCount) row.append(context);
            if (!locked) {
                for (const [offset, label, iconName] of [[-1, 'Subir', 'send'], [1, 'Bajar', 'chevron']]) {
                    if (!queue.items[index + offset]) continue;
                    addQueueIcon(actions, label, () => reorder(index + offset), iconName);
                }
                addQueueIcon(actions, 'Editar', () => {
                    item.editing = { text: item.text };
                    renderFollowUps();
                    panel.querySelectorAll('li.queue-item')[index]?.querySelector('textarea')?.focus();
                }, 'edit').classList.add('queue-edit');
                if (connected && !submitting && (!busy || id === turnConversation)) {
                    addQueueIcon(actions, 'Enviar ahora', () => {
                        if (!connected || submitting || stopMode || (busy && id !== turnConversation)) return;
                        moveQueuedItem(queue, item, 0);
                        queue.paused = '';
                        if (busy) {
                            item.followUp = 'Redirecci\u00f3n';
                            item.awaitingStop = true;
                            requestStop('steer');
                        } else dispatchFollowUp(id);
                        renderHistory();
                    }, 'send', busy ? 'Detener el turno activo y enviar este mensaje al terminar' : 'Enviar este mensaje primero')
                        .classList.add('queue-send-now');
                }
            }
        }
        if (!locked || item.editing) addQueueIcon(actions, 'Cancelar', () => {
            const previous = canceledFollowUps.get(id);
            if (previous) clearTimeout(previous.timer);
            queue.items.splice(index, 1);
            delete item.editing;
            const timer = setTimeout(() => {
                canceledFollowUps.delete(id);
                if (id === conversation) renderFollowUps();
            }, 6000);
            canceledFollowUps.set(id, { item, index, paused: queue.paused, timer });
            if (!queue.items.length) followUps.delete(id);
            dispatchFollowUp(id);
            renderHistory();
            panel.querySelector('.queue-undo button')?.focus({ preventScroll: true });
        }, 'close', 'Quitar este mensaje de la cola');
        list.append(row);
    }
    content.append(list);
    if (queue.items.length > 3 && !collapsed) {
        const overflow = document.createElement('div');
        overflow.className = 'queue-overflow';
        overflow.textContent = '+' + (queue.items.length - 3) + ' m\u00e1s en la cola';
        content.append(overflow);
    }
    panel.replaceChildren(content);
    list.scrollTop = scrollTop;
    if (restoredEditor) {
        restoredEditor.focus({ preventScroll: true });
        restoredEditor.setSelectionRange(...selection);
    }
}

function addQueueIcon(actions, label, action, iconName, tooltip = label) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'quiet queue-icon-action';
    button.title = tooltip;
    button.setAttribute('aria-label', label);
    button.append(icon(iconName));
    button.addEventListener('click', action);
    actions.append(button);
    return button;
}

function dispatchFollowUp(id) {
    const queue = followUps.get(id);
    const next = queue?.items[0];
    if (!next || queue.items.some(item => item.editing) || queue.paused || busy || submitting) return;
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

function submitComposer(action = 'send') {
    const button = get(action);
    if (button.hidden || button.disabled) return;
    const steer = action === 'steer';
    const id = conversation;
    const submission = {
        text: input.value, attachments, files: fileContext, instructions: get('instructions').value,
        model: action === 'send' ? model.value : selectedModel()?.model ?? model.value,
        effort: effort.value, permissionMode: conversationPermissions.get(id),
    };
    input.value = '';
    attachments = [];
    fileContext = [];
    drafts.delete(id);
    if (action !== 'send') {
        const queue = followUps.get(id) ?? { items: [], paused: '' };
        followUps.set(id, queue);
        if (!queue.items.some(item => item.editing)) delete queue.collapsed;
        submission.followUp = steer ? 'Redirección' : 'Instrucción de la cola';
        if (steer && !queue.items.some(item => item.editing)) {
            submission.awaitingStop = true;
            queue.items.unshift(submission);
            requestStop('steer');
        } else {
            if (steer) submission.followUp = 'Instrucci\u00f3n de la cola';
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
    submitComposer(get('send').hidden ? 'enqueue' : 'send');
});
get('enqueue').addEventListener('click', () => submitComposer('enqueue'));
get('steer').addEventListener('click', () => submitComposer('steer'));
get('stop').addEventListener('click', () => requestStop());
get('stop-background').addEventListener('click', () => {
    requestStop();
    renderHistory();
});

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
            startupReady('provider-history');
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
                startupReady('history-load');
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
            startupReady('history-load');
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
            if (data.action === 'delete') {
                if (conversation === data.id) openConversation(undefined, true);
                conversations.delete(data.id);
                followUps.delete(data.id);
                clearTimeout(canceledFollowUps.get(data.id)?.timer);
                canceledFollowUps.delete(data.id);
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
            turnActivity = createTurnActivity(turnStream, true);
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
                turnItems.push(activity);
                activities.set(data.item, activity);
            }
            const activity = activities.get(data.item);
            activity.label = data.label || activity.label || 'Herramienta';
            activity.kind = data.kind || activity.kind;
            activity.heading = data.heading || activity.heading;
            activity.changes = data.changes ?? activity.changes;
            activity.exitCode = data.exitCode ?? activity.exitCode;
            activity.outputTruncated = data.outputTruncated ?? activity.outputTruncated;
            activity.status = data.status === 'in_progress' ? 'inProgress' : data.status || activity.status || 'pending';
            if (activity.status === 'inProgress') activity.startedAt ??= performance.now();
            if (Number.isFinite(data.durationMs)) activity.durationMs = data.durationMs;
            else if (activity.startedAt !== undefined && ['completed', 'failed', 'interrupted', 'declined'].includes(activity.status)) {
                activity.durationMs ??= performance.now() - activity.startedAt;
            }
            const content = data.append ? (activity.content || '') + (data.detail || '') : data.detail ?? activity.content;
            if (content !== undefined) {
                activity.outputTruncated ||= content.length > 24000;
                activity.content = content.slice(0, 24000);
            }
            renderActivityStep(activity, { ...activity, detail: activity.content });
            const waiting = turnStatus.dataset.waiting && turnStatus.textContent;
            updateActivityGroup(turnActivity);
            if (waiting) {
                turnStatus.textContent = waiting;
                if (turnActivity.waitingItem === data.item) showActivityStep(turnActivity, activity);
            }
            if (activity.row.dataset.status === 'failed' && !turnActivity.revealedFailure) {
                turnActivity.revealedFailure = true;
                showActivityStep(turnActivity, activity);
            }
            if (activity.changes && conversation === turnConversation) renderComposerFileReview();
            if (follow) transcript.scrollTop = transcript.scrollHeight;
            break;
        }
        case 'turn-waiting':
            if (turnStatus) {
                turnActivity.waitingItem = data.waiting ? data.item : undefined;
                turnActivity.approvalScope.textContent = data.waiting ? data.scope || '' : '';
                turnActivity.approvalScope.hidden = !turnActivity.approvalScope.textContent;
                if (data.waiting) {
                    turnStatus.dataset.waiting = 'true';
                    turnActivity.currentStep.hidden = true;
                    turnActivity.group.hidden = false;
                    turnActivity.group.open = true;
                    const step = activities.get(data.item);
                    if (step) showActivityStep(turnActivity, step);
                }
                else {
                    delete turnStatus.dataset.waiting;
                }
                if (data.waiting) turnStatus.textContent =
                    data.kind === 'input' ? 'Esperando tu respuesta en VS Code' : 'Esperando aprobación en VS Code';
                else updateActivityGroup(turnActivity);
                updateControls();
            }
            break;
        case 'image-preview': {
            const preview = artifactPreviews.get(data.id);
            artifactPreviews.delete(data.id);
            if (!preview?.figure.isConnected) break;
            const failed = () => {
                const retry = document.createElement('button');
                retry.type = 'button';
                retry.className = 'quiet';
                retry.textContent = 'Reintentar vista previa';
                retry.addEventListener('click', () => {
                    preview.status.textContent = preview.label || 'Vista previa de imagen';
                    requestImageArtifact(preview);
                });
                preview.status.replaceChildren((preview.label || 'Imagen') + ' \u00b7 Vista previa no disponible. ', retry);
                preview.status.hidden = false;
            };
            if (data.url) {
                const image = document.createElement('img');
                const follow = transcript.scrollHeight - transcript.scrollTop - transcript.clientHeight < 48;
                const id = conversation;
                const top = transcript.scrollTop;
                if (follow) image.addEventListener('load', () => {
                    if (conversation === id && Math.abs(transcript.scrollTop - top) < 48) scrollTranscriptToEnd();
                }, { once: true });
                image.alt = preview.label || 'Imagen generada';
                const trigger = zoomableImage(image);
                image.addEventListener('load', () => { preview.status.hidden = true; }, { once: true });
                image.addEventListener('error', () => { trigger.remove(); failed(); }, { once: true });
                preview.figure.prepend(trigger);
                image.src = data.url;
            } else failed();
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
            if (data.type === 'reply') {
                cancelAnimationFrame(reply.renderFrame);
                reply.renderFrame = undefined;
                renderReply(reply.body, reply.text);
                if (follow) transcript.scrollTop = transcript.scrollHeight;
            } else if (reply.renderFrame === undefined) {
                reply.renderFrame = requestAnimationFrame(() => {
                    reply.renderFrame = undefined;
                    if (replies.get(data.item) !== reply) return;
                    const keepAtEnd = conversation === turnConversation &&
                        transcript.scrollHeight - transcript.scrollTop - transcript.clientHeight < 48;
                    renderReply(reply.body, reply.text, false);
                    if (keepAtEnd) transcript.scrollTop = transcript.scrollHeight;
                });
            }
            break;
        }
        case 'done': {
            if (!turnConversation) break;
            const follow = transcript.scrollHeight - transcript.scrollTop - transcript.clientHeight < 48;
            const scrollTop = transcript.scrollTop;
            const finished = turnConversation;
            const visible = conversation === finished;
            const entry = conversations.get(finished);
            const latestState = turnActivity && {
                open: turnActivity.manuallyToggled ? turnActivity.group.open : Boolean(data.error || turnActivity.revealedFailure),
                categories: new Map([...turnActivity.categories].map(([kind, category]) => [kind, category.node.open])),
                rows: turnActivity.rows.map(row => {
                    const step = row.querySelector('details');
                    return { open: step.open, full: step.querySelector('details')?.open };
                }),
                revealFailure: Boolean(data.error && !turnActivity.revealedFailure && !turnActivity.manuallyToggled),
            };
            const outcome = data.interrupted ? 'Cancelado' : data.error ? 'Error' : data.truncated ? 'Truncado' :
                data.parallelWork ? 'Turno principal cerrado · Subagentes en curso según el último estado' : 'Completado';
            const elapsed = turnStatus ? data.durationMs ?? (performance.now() - turnStarted) : undefined;
            const result = outcome + (elapsed !== undefined ? ' \u00b7 ' + turnDuration(elapsed) : '');
            if (!visible && turnStatus) backgroundTurnResults.set(finished, result);
            if (turnStatus && entry) {
                for (const item of turnItems) {
                    if (item.role === 'tool') {
                        const status = ['inProgress', 'in_progress', 'pending'].includes(item.status) ?
                            (data.interrupted ? 'interrupted' : 'unconfirmed') : item.status;
                        entry.records.push({ role: 'tool', label: item.label, detail: item.content, status,
                            kind: item.kind, heading: item.heading, changes: item.changes,
                            exitCode: item.exitCode, durationMs: item.durationMs, outputTruncated: item.outputTruncated });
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
                entry.records.push({ role: 'tool', label: 'Estado del turno', status: result, durationMs: elapsed, detail: meta.join('\n') });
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
                if (entry) renderTranscript(latestState, follow);
                showTurnResult();
                if (document.activeElement === document.body || document.activeElement === get('stop')) input.focus({ preventScroll: true });
            } else {
                transcriptPositions.delete(finished);
            }
            dispatchFollowUp(finished);
            renderHistory();
            if (visible && follow) scrollTranscriptToEnd();
            else if (visible) transcript.scrollTop = scrollTop;
            break;
        }
        case 'turn-file-review-result': {
            if (typeof data.reviewId !== 'string') break;
            const feedback = get('composer-file-feedback');
            const restoreFocus = document.activeElement === feedback;
            if ((data.action === 'revert' || data.action === 'file-revert') && pendingRevert?.id === data.reviewId) {
                pendingRevert = undefined;
            }
            if (data.error || data.notice) reviewFeedback.set(data.reviewId, {
                text: data.error || data.notice, error: !!data.error,
            });
            if (Array.isArray(data.paths)) {
                const restored = restoredReviewFiles.get(data.reviewId) ?? new Set();
                for (const path of data.paths) restored.add(path);
                restoredReviewFiles.set(data.reviewId, restored);
            }
            renderComposerFileReview();
            if (restoreFocus && (feedback.hidden || fileReview.hidden)) {
                const revert = get('composer-file-revert');
                (revert.disabled ? get('composer-file-toggle') : revert).focus({ preventScroll: true });
            }
            break;
        }
        case 'account-profile': {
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
                get('show-archived').setAttribute('aria-pressed', 'false');
                historyPosition = 0;
                get('history').scrollTop = 0;
                activeName = data.name;
                if (startupPending.has('account-profile') && activeProvider === 'codex') {
                    startupPending.add('provider-history');
                }
                loadProviderHistory();
                renderHistory();
            }
            get('active-provider-name').textContent = data.name;
            headerProvider.querySelector('use').setAttribute('href', '#icon-provider-' + data.provider);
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
            if (data.status !== 'loading') startupReady('account-profile');
        }
    }
});

vscode.postMessage({ type: 'history-load' });
vscode.postMessage({ type: 'approval-settings' });
vscode.postMessage({ type: 'refresh' });
