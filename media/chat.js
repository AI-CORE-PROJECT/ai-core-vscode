const vscode = acquireVsCodeApi();
// This classic script runs after the blocking stylesheet has loaded or failed.
if (getComputedStyle(document.documentElement).getPropertyValue('--ai-core-styles-ready').trim() !== '1') {
    get('startup').querySelector('[role="status"]').textContent = uiText('No se pudieron cargar los estilos. Recarga la ventana de VS Code.');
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
const updateCore = get('update-core');
updateCore.addEventListener('click', () => vscode.postMessage({ type: 'update-core' }));
const helpDialog = get('help-dialog');
const helpSearch = get('help-search');
const helpTopics = get('help-topics');
function filterHelp() {
    const normalize = text => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
    const words = normalize(helpSearch.value.trim()).split(/\s+/);
    for (const topic of helpTopics.querySelectorAll('details')) {
        const content = normalize(topic.textContent);
        topic.hidden = !words.every(word => content.includes(word));
        topic.open = !topic.hidden && !!words[0];
    }
    get('help-empty').hidden = !!helpTopics.querySelector('details:not([hidden])');
    helpTopics.scrollTop = 0;
}
get('open-help').addEventListener('click', () => {
    helpSearch.value = '';
    filterHelp();
    helpDialog.showModal();
});
get('close-help').addEventListener('click', () => helpDialog.close());
helpSearch.addEventListener('input', filterHelp);
document.addEventListener('interface-language', () => {
    if (helpDialog.open) filterHelp();
});
const settings = get('settings');
const provider = get('provider');
const saveHistorySetting = get('save-history');
const notificationsSetting = get('turn-notifications');
const microphoneInput = get('microphone-input');
const microphoneKey = get('microphone-key');
const speechFields = Object.fromEntries(['engine', 'language', 'quality'].map(key => [key, get('speech-' + key)]));
function speechSettings() {
    return Object.fromEntries(Object.entries(speechFields).map(([key, field]) => [key, field.value]));
}
let appliedSpeech = speechSettings();
function speechChanged() {
    return Object.entries(speechFields).some(([key, field]) => field.value !== appliedSpeech[key]);
}
let appliedMicrophoneKey = microphoneKey.value;
let selectedMicrophone = '';
const languageSetting = get('interface-language');
let languagePreference = document.documentElement.dataset.languagePreference;
let appliedProvider = provider.value;
let historyPersistent = saveHistorySetting.checked;
let historySaving = false;
let historySaveFailed = false;
let sessionSaveFailed = false;
let historyIndexFailed = false;
let providerHistoryLoading = false;
let providerHistoryFailed = false;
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
function quotaRows() {
    return [['short', uiText('Corto plazo')], ['long', uiText('Largo plazo')], ['extra', uiText('Colch\u00f3n / Extra')]];
}
let quotaNumber = new Intl.NumberFormat(document.documentElement.lang, { maximumFractionDigits: 2 });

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

function quotaBadgeCredits({ rows, route }, now) {
    const row = rows.get(route) ?? [...rows.values()].find(window => window.unit === 'credits' &&
        window.kind !== 'extra' && quotaPercent(window) === 100 &&
        (!Number.isFinite(window.resetsAt) || window.resetsAt * 1000 > now));
    if (!row || row.unlimited || (route !== 'extra' && row.unit !== 'credits')) return null;
    if (Number.isFinite(row.balance) && row.balance >= 0) return row.balance;
    if (row.unit === 'credits' && Number.isFinite(row.limit) && Number.isFinite(row.used)) {
        return Math.max(0, row.limit - row.used);
    }
    return null;
}

function quotaBadgeRemaining({ rows, route, remaining }, recurringAllowed, now) {
    if (route === 'extra') return remaining;
    const active = ['short', 'long'].map(kind => rows.get(kind))
        .filter(row => row && (!Number.isFinite(row.resetsAt) || row.resetsAt * 1000 > now))
        .map(quotaRemaining).filter(Number.isFinite);
    if (!active.length) return null;
    return recurringAllowed === false || active.includes(0) ? 0 : active[0];
}

function quotaReset(row, now, short = false) {
    if (!row) return uiText('Sin datos');
    if (!Number.isFinite(row.resetsAt) || Math.abs(row.resetsAt) > 8640000000000) {
        return row.resetKind === 'cap' ? uiText('Sin reset / Cap') : uiText('Desconocido');
    }
    const date = new Date(row.resetsAt * 1000);
    if (date.getTime() <= now) return uiText('Pendiente de actualizar');
    return new Intl.DateTimeFormat(document.documentElement.lang, short ? { hour: '2-digit', minute: '2-digit' } :
        { day: 'numeric', month: 'short' }).format(date);
}

function quotaCountdown(row, now) {
    if (!row || !Number.isFinite(row.resetsAt)) return uiText('Sin datos');
    const minutes = Math.ceil((row.resetsAt * 1000 - now) / 60000);
    if (minutes <= 0) return uiText('Pendiente de actualizar');
    const hours = Math.floor(minutes / 60);
    return (hours ? hours + ' h ' : '') + minutes % 60 + ' min';
}

function quotaLabel(kind, title, tag = 'span') {
    const label = document.createElement(tag);
    label.className = 'quota-preview-label';
    const icons = { short: 'clock', long: 'history', extra: 'plan' };
    label.append(icon(icons[kind]), title);
    return label;
}

function quotaBar(remaining) {
    const bar = document.createElement('div');
    bar.className = 'quota-preview-bar';
    bar.setAttribute('aria-hidden', 'true');
    const fill = document.createElement('span');
    fill.style.inlineSize = remaining + '%';
    bar.append(fill);
    return bar;
}

function appendQuotaUsage(container, row, now) {
    const stale = Number.isFinite(row?.resetsAt) && row.resetsAt * 1000 <= now;
    const remaining = row && !stale ? quotaRemaining(row) : null;
    const value = document.createElement('span');
    value.className = 'quota-preview-value';
    const parts = [];
    if (!row) parts.push(uiText('Sin datos'));
    else if (stale) parts.push(uiText('Pendiente de actualizar'));
    else if (row.unlimited) parts.push(uiText('Sin límite'));
    else {
        const counts = Number.isFinite(row.used) && Number.isFinite(row.limit);
        const unit = !row.label && (row.unit === 'credits' || Number.isFinite(row.balance)) ? uiText(' créditos') : '';
        const balance = Number.isFinite(row.balance) ? row.balance : counts ? Math.max(0, row.limit - row.used) : null;
        const share = remaining === null ? '' : quotaNumber.format(remaining) + '%';
        const text = balance === null ? share : quotaNumber.format(balance) + unit + (share ? ' (' + share + ')' : '');
        parts.push(text ? uiText('Restante') + ' ' + text :
            row.available ? uiText('Disponible') : row.available === false ? uiText('Agotado') : uiText('Sin datos'));
    }
    if (row?.label) parts.push(row.label);
    value.textContent = parts.join(' · ');
    container.append(value);
    if (remaining !== null) container.append(quotaBar(remaining));
}

function renderQuota(data) {
    const now = Date.now();
    const usage = quotaSummary(data.windows, data.recurringAllowed, now);
    const { rows, route, available } = usage;
    const remaining = quotaBadgeRemaining(usage, data.recurringAllowed, now);
    const summary = get('usage-summary');
    const routeLabel = { short: uiText('Corta'), long: uiText('Larga'), extra: uiText('Extra') }[route];
    const availability = available === true ? uiText('S\u00cd') + (routeLabel ? uiText(' (v\u00eda ') + routeLabel + ')' : '') :
        available === false ? uiText('NO') : uiText('Sin datos');
    const limit = remaining !== null ? quotaNumber.format(remaining) + uiText('% restante') :
        route && rows.get(route)?.unlimited ? uiText('Sin l\u00edmite') : uiText('Sin datos');
    summary.textContent = uiText('Disponible: ') + availability + uiText(' \u00b7 Tope efectivo: ') + limit +
        uiText(' \u00b7 Reset corto: ') + quotaCountdown(rows.get('short'), now);
    summary.dataset.level = available === false || [...rows.values()].some(row => lowQuotaWindow(row, now))
        ? 'low' : 'normal';
    summary.hidden = false;
    const container = get('usage-windows');
    container.replaceChildren();
    for (const [kind, title] of quotaRows()) {
        const quota = rows.get(kind);
        const row = document.createElement('section');
        row.className = 'usage-window quota-preview-row';
        row.classList.toggle('quota-preview-low', lowQuotaWindow(quota, now));
        const label = quotaLabel(kind, title, 'h3');
        const percent = quotaPercent(quota);
        const counts = Number.isFinite(quota?.used) && Number.isFinite(quota?.limit);
        const reset = document.createElement('p');
        reset.className = 'usage-reset';
        const cap = quota?.unlimited ? uiText('Sin l\u00edmite') : counts ? quotaNumber.format(quota.limit) :
            percent !== null ? '100%' : uiText('No reportado');
        const resetAt = quotaReset(quota, now, kind === 'short');
        const countdown = kind === 'short' && Number.isFinite(quota?.resetsAt) && quota.resetsAt * 1000 > now
            ? ' (en ' + quotaCountdown(quota, now) + ')' : '';
        reset.textContent = (kind === 'extra' && cap === uiText('No reportado') ? uiText('Sin tope reportado') : uiText('Tope: ') + cap) +
            uiText(' \u00b7 Reset: ') + resetAt + countdown;
        if (kind === 'extra' && cap === uiText('No reportado')) reset.dataset.tooltip = uiText('El proveedor no ha comunicado un tope para este saldo.');
        row.append(label);
        appendQuotaUsage(row, quota, now);
        row.append(reset);
        container.append(row);
    }
}

function updateQuotaBadge(windows, recurringAllowed, id = appliedProvider, status) {
    clearTimeout(quotaWarningTimer);
    const now = Date.now();
    const quota = quotaSummary(windows, recurringAllowed, now);
    const { rows, available } = quota;
    const warning = available === false || [...rows.values()].some(row => lowQuotaWindow(row, now));
    const badge = get('usage-warning');
    const remaining = status === 'error' ? null : quotaBadgeRemaining(quota, recurringAllowed, now);
    const balance = status === 'error' ? null : quotaBadgeCredits(quota, now);
    const credits = balance !== null;
    badge.hidden = !rows.size && !warning;
    badge.classList.toggle('quota-alert-low', warning);
    const count = get('quota-badge-count');
    count.hidden = !credits && remaining === null;
    count.textContent = credits ? quotaNumber.format(balance) + uiText(' créditos restantes') :
        remaining !== null ? quotaNumber.format(remaining) + uiText('% Restante') : '';
    const summary = count.textContent || uiText('Consultar uso de cuota');
    badge.firstElementChild.setAttribute('aria-label', (providerLabels.get(id) ?? id) + ' \u00b7 ' +
        summary + (warning ? uiText(' \u00b7 Cuota baja o agotada') : ''));
    const tooltip = get('quota-tooltip');
    tooltip.replaceChildren();
    if (status === 'error' && windows.length) {
        const notice = document.createElement('span');
        notice.textContent = uiText('\u00daltima lectura disponible');
        tooltip.append(notice);
    }
    for (const [kind, title] of quotaRows()) {
        const row = rows.get(kind);
        const stale = Number.isFinite(row?.resetsAt) && row.resetsAt * 1000 <= now;
        const line = document.createElement('div');
        line.className = 'quota-preview-row';
        line.classList.toggle('quota-preview-low', lowQuotaWindow(row, now));

        line.append(quotaLabel(kind, title));
        appendQuotaUsage(line, row, now);
        if (!stale && Number.isFinite(row?.resetsAt)) {
            const reset = document.createElement('span');
            reset.className = 'quota-preview-reset';
            reset.textContent = uiText('Se renueva ') + quotaReset(row, now, kind === 'short');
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
        ready: data?.claudeNativeUsage ? uiText('\u00daltima lectura del chat') : '',
        signedOut: uiText('Inicia sesi\u00f3n para consultar la cuota.'),
        unavailable: uiText('El proveedor a\u00fan no ha comunicado datos de cuota.'),
        error: uiText('No se pudo consultar la cuota. Comprueba la sesi\u00f3n y la versi\u00f3n del CLI.'),
    };
    get('usage-status').textContent = data ? messages[data.status] : uiText('Consultando cuota\u2026');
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
    syncLimits(data);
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
    get('notification-help').textContent = notificationsSetting.disabled ? '' : uiText({
        always: 'Windows avisa al terminar la tarea si no quedan mensajes en cola.',
        background: 'Windows avisa al finalizar una tarea si estás fuera del chat.',
        important: 'Windows avisa solo si la tarea termina con errores o advertencias.',
        off: 'Solo verás los indicadores de actividad pendiente en AI-CORE.',
    }[notificationsSetting.value]);
    const approvalChanged = [...approvalSettings].some(([id, field]) =>
        !field.disabled && field.value !== defaultApprovals?.[id]);
    const hideWhisper = get('preferences-dictation').parentElement.hidden || speechFields.engine.value !== 'whisper';
    get('speech-setup').hidden = hideWhisper;
    speechFields.language.parentElement.hidden = speechFields.quality.parentElement.hidden = hideWhisper;
    const dirty = speechChanged() || microphoneKey.value !== appliedMicrophoneKey || (!microphoneInput.disabled && microphoneInput.value !== selectedMicrophone) ||
        languageSetting.value !== languagePreference || approvalChanged || (!busy && !submitting && provider.value !== appliedProvider) ||
        (!saveHistorySetting.disabled && saveHistorySetting.checked !== historyPersistent) ||
        (!notificationsSetting.disabled && notificationsSetting.value !== appliedNotifications);
    get('settings-save').disabled = !dirty;
    get('settings-pending').hidden = !dirty;
    get('approval-codex-warning').hidden = approvalSettings.get('codex').value !== 'full';
    get('approval-claude-warning').hidden = approvalSettings.get('claude').value !== 'bypassPermissions';
    get('approval-copilot-warning').hidden = approvalSettings.get('copilot').value !== 'allow-all';
}

settings.addEventListener('change', refreshSettingsForm);
get('prepare-whisper').addEventListener('click', event => {
    event.currentTarget.disabled = true;
    vscode.postMessage({ type: 'prepare-whisper', settings: speechSettings() });
});

for (const trigger of [setup, headerProvider]) {
    trigger.addEventListener('click', () => {
        settingsTrigger = trigger;
        if (trigger === headerProvider) switchSettingsTab(settingsTabs[0]);
        provider.value = appliedProvider;
        renderAccount();
        saveHistorySetting.checked = historyPersistent;
        for (const [key, field] of Object.entries(speechFields)) field.value = appliedSpeech[key];
        microphoneKey.value = appliedMicrophoneKey;
        microphoneInput.disabled = true;
        if (!dictate.hidden) vscode.postMessage({ type: 'microphones' });
        languageSetting.value = languagePreference;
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
    if (speechChanged()) {
        appliedSpeech = speechSettings();
        vscode.postMessage({ type: 'save-dictation', settings: appliedSpeech });
    }
    if (microphoneKey.value !== appliedMicrophoneKey) {
        appliedMicrophoneKey = microphoneKey.value;
        vscode.postMessage({ type: 'save-microphone-key', key: appliedMicrophoneKey });
    }
    if (!microphoneInput.disabled && microphoneInput.value !== selectedMicrophone) {
        vscode.postMessage({ type: 'save-microphone', id: microphoneInput.value });
    }
    if (languageSetting.value !== languagePreference) {
        vscode.postMessage({ type: 'save-language', language: languageSetting.value });
    }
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
const signingOut = new Set();
let chooseAfterLogout = false;
let signingInProvider;
for (const [id, type] of [['login', 'login'], ['logout', 'logout'], ['account-cli', 'account']]) {
    get(id).addEventListener('click', () => {
        if (type === 'logout') {
            signingOut.add(provider.value);
            updateAccountActions();
        }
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

function statuses() {
    return {
        loading: [uiText('Consultando cuenta...'), ''],
        missing: [uiText('Sin sesión iniciada'), uiText('Al iniciar sesión se descargará el cliente oficial con npm solo para esta extensión.')],
        signedOut: [uiText('Sin sesi\u00f3n iniciada'), ''],
        connected: [uiText('Conectado'), ''],
        manual: [uiText('Cuenta gestionada en Copilot CLI'), uiText('Abre Copilot CLI para consultar o cambiar la cuenta.')],
        error: [uiText('Cuenta no disponible'), uiText('Comprueba el CLI del proveedor y actualiza la cuenta.')],
    };
}
const providerLabels = new Map([...provider.options].map(option => [option.value, option.textContent]));

function updateAccountActions() {
    const status = accountProfiles.get(provider.value)?.status ?? 'loading';
    const locked = provider.value === appliedProvider && (busy || submitting);
    for (const id of ['login', 'logout', 'account-cli']) {
        get(id).disabled = locked || signingOut.has(provider.value) || status === 'loading' || (status === 'missing' && id !== 'login');
    }
    get('refresh').disabled = locked || status === 'loading';
}

const welcome = get('sign-in-dialog');
const signInButtons = [...welcome.querySelectorAll('[data-sign-in]')];
let selectingAccount = false;
welcome.addEventListener('cancel', event => event.preventDefault());
for (const button of signInButtons) {
    button.addEventListener('click', () => {
        signingInProvider = button.dataset.signIn;
        const connected = accountProfiles.get(signingInProvider)?.status === 'connected';
        vscode.postMessage({ type: connected ? 'select' : 'login', provider: signingInProvider });
    });
}

function updateWelcome(data, activeUpdate) {
    if (activeUpdate && data.status !== 'loading') {
        selectingAccount = false;
        document.body.classList.toggle('authenticated', data.status === 'connected');
        if (data.status === 'connected') {
            chooseAfterLogout = false;
            signingInProvider = undefined;
            if (welcome.open) welcome.close();
            return;
        }
        if (signingOut.has(data.provider)) chooseAfterLogout = true;
        if (!welcome.open) {
            for (const button of signInButtons) {
                button.disabled = true;
                if (button.dataset.signIn !== data.provider) {
                    vscode.postMessage({ type: 'account-preview', provider: button.dataset.signIn });
                }
            }
            if (settings.open) settings.close();
            welcome.showModal();
        }
    }
    if (!welcome.open) return;
    const button = signInButtons.find(item => item.dataset.signIn === data.provider);
    if (button) button.disabled = data.status === 'loading' || (!chooseAfterLogout && data.status === 'connected');
    if (!activeUpdate && data.status === 'connected' && !selectingAccount &&
        (!chooseAfterLogout || signingInProvider === data.provider)) {
        selectingAccount = true;
        vscode.postMessage({ type: 'select', provider: data.provider });
    }
}

get('chat-login').addEventListener('click', () => {
    if (!connected && !busy && !submitting && activeProvider) {
        vscode.postMessage({ type: 'login', provider: activeProvider });
    }
});

function renderLoginButton(login, id) {
    login.querySelector('use').setAttribute('href', '#icon-provider-' + id);
    login.querySelector('span').textContent = uiText('Iniciar sesión con {provider}')
        .replace('{provider}', { codex: 'Codex', claude: 'Claude', copilot: 'GitHub Copilot' }[id]);
}

function renderAccount() {
    const id = provider.value;
    const active = id === appliedProvider;
    const data = accountProfiles.get(id) ?? { status: 'loading' };
    const [label, description] = statuses()[data.status] ?? statuses().error;
    for (const option of provider.options) {
        (option.querySelector('span') ?? option).textContent = providerLabels.get(option.value) + (option.value === appliedProvider ? uiText(' (activo)') : '');
    }
    const selection = get('provider-selection');
    if (selection) {
        selection.querySelector('use').setAttribute('href', '#icon-provider-' + id);
        selection.querySelector('span').textContent = provider.selectedOptions[0].textContent;
    }
    get('profile-provider').replaceChildren(icon('provider-' + id), providerLabels.get(id));
    const apiBilling = data.apiBilling;
    get('account-credits-label').textContent = id === 'copilot' ? uiText('Cr\u00e9ditos y presupuesto') :
        apiBilling ? uiText('Facturaci\u00f3n de API') : uiText('Cr\u00e9ditos y uso');
    for (const button of accountPageButtons) {
        button.hidden = apiBilling && button.dataset.accountPage === 'plan';
        button.dataset.tooltip = button.querySelector('span').textContent + uiText(' \u00b7 Abrir en el navegador');
    }
    get('profile-active').hidden = !active;
    get('account-selection-help').hidden = active;
    get('account-selection-help').textContent = busy || submitting ?
        uiText('Puedes gestionar esta cuenta. Espera al cierre del turno para cambiar el proveedor del chat.') :
        uiText('Guarda los cambios para usar este proveedor en el chat.');
    get('profile-account').textContent = data.account || '';
    get('profile-account').hidden = !data.account;
    get('profile-plan').textContent = typeof data.plan === 'string' && data.plan ? data.plan[0].toUpperCase() + data.plan.slice(1) : '';
    get('profile-plan').hidden = !data.plan;
    get('profile-status').textContent = label;
    get('profile-status').dataset.status = data.status;
    get('profile-description').textContent = description;
    get('profile-description').hidden = !description;
    renderLoginButton(get('login'), id);
    get('login').hidden = ['connected', 'loading'].includes(data.status);
    get('logout').hidden = !['connected', 'manual'].includes(data.status);
    get('account-cli').hidden = id !== 'copilot' || !['connected', 'manual'].includes(data.status);
    showAccountQuota(accountQuotas.get(id));
    updateAccountActions();
}

window.addEventListener('message', ({ data }) => {
    if (data.type === 'logout-finished') {
        signingOut.delete(data.provider);
        updateAccountActions();
        return;
    }
    if (data.type !== 'account-profile' && data.type !== 'account-preview') return;
    const activeUpdate = data.type === 'account-profile';
    if (activeUpdate) {
        if (!settings.open || provider.value === appliedProvider) provider.value = data.provider;
        appliedProvider = data.provider;
    }
    if (data.status === 'loading') {
        accountQuotas.delete(data.provider);
        if (activeUpdate && !connected) providerBlocks.delete(data.provider);
        if (activeUpdate) updateQuotaBadge([]);
    }
    accountProfiles.set(data.provider, data);
    updateWelcome(data, activeUpdate);
    if (activeUpdate || data.provider === provider.value) renderAccount();
});

const form = get('composer');
const input = get('message');
const dictate = get('dictate');
let dictationSequence = 0;
let dictationRequest;
let stoppingDictation;
let interim;
function stopDictation(action) {
    if (stoppingDictation) return;
    stoppingDictation = { action, draft: input.value };
    dictate.setAttribute('aria-pressed', 'false');
    dictate.dataset.tooltip = uiText('Dictar mensaje');
    dictate.setAttribute('aria-label', dictate.dataset.tooltip);
    dictate.disabled = true;
    vscode.postMessage({ type: 'stop-dictation' });
}
function setDictation(request) {
    interim = undefined;
    dictationRequest = request;
    stoppingDictation = undefined;
    dictate.disabled = false;
    dictate.querySelector('span').textContent = uiText('Escuchando');
    const label = uiText(request ? 'Detener dictado' : 'Dictar mensaje');
    dictate.dataset.tooltip = label;
    dictate.setAttribute('aria-label', label);
    dictate.setAttribute('aria-pressed', String(!!request));
}
function cancelDictation() {
    if (!dictationRequest) return;
    setDictation();
    vscode.postMessage({ type: 'dictate' });
}
window.addEventListener('keydown', event => {
    if (!appliedMicrophoneKey || event.key !== appliedMicrophoneKey || event.isComposing ||
        event.ctrlKey || event.altKey || event.shiftKey || event.metaKey ||
        document.querySelector('dialog[open]') || input.disabled || input.readOnly ||
        !dictate.getClientRects().length) return;
    event.preventDefault();
    event.stopPropagation();
    if (!event.repeat && !dictate.disabled) dictate.click();
}, true);
dictate.addEventListener('click', () => {
    input.focus();
    if (dictationRequest) return stopDictation();
    setDictation(++dictationSequence);
    vscode.postMessage({ type: 'dictate', request: dictationRequest });
});
document.addEventListener('visibilitychange', () => {
    if (document.hidden) cancelDictation();
});
function insertDictation(data) {
    if (!dictationRequest || data.request !== dictationRequest) return;
    if (data.status === 'cancelled') return setDictation();
    if (stoppingDictation && stoppingDictation.draft !== input.value) stoppingDictation.action = undefined;
    if (interim) {
        const previous = interim;
        interim = undefined;
        if (input.value !== previous.value) {
            cancelDictation();
            return;
        }
        input.setRangeText(previous.original, previous.start, previous.end, 'select');
    }
    if (data.status === 'rejected' || data.status === 'finished' || data.status === 'error') {
        input.dispatchEvent(new Event('input', { bubbles: true }));
        if (stoppingDictation) stoppingDictation.draft = input.value;
        if (data.status === 'rejected') return;
        const action = stoppingDictation?.action;
        setDictation();
        if (data.status === 'error') {
            showError(uiText(appliedSpeech.engine === 'whisper' ? 'Comprueba el micrófono y el modelo local de Whisper.'
                : 'Comprueba el micrófono y el reconocimiento de voz de Windows.'));
        } else if (action) submitComposer(action);
        return;
    }
    const before = input.value.slice(0, input.selectionStart);
    const after = input.value.slice(input.selectionEnd);
    const phrase = (/\S$/.test(before) ? ' ' : '') + data.text + (/^[\p{L}\p{N}]/u.test(after) ? ' ' : '');
    if (before.length + phrase.length + after.length > input.maxLength) {
        cancelDictation();
        showError(uiText('El dictado supera el límite del mensaje.'));
        return;
    }
    const start = input.selectionStart;
    const original = input.value.slice(start, input.selectionEnd);
    input.setRangeText(phrase, start, input.selectionEnd, 'end');
    if (data.status === 'partial') {
        interim = { start, original, end: start + phrase.length, value: input.value };
    }
    input.dispatchEvent(new Event('input', { bubbles: true }));
    if (stoppingDictation) stoppingDictation.draft = input.value;
}
let promptHistory;
const transcript = get('transcript');
const chatError = get('chat-error');
const model = get('model');
const automaticModelValue = '@auto';
const permissions = get('permissions');
const permissionsLabel = get('permissions-label');
const permissionsPanel = get('permissions-panel');
const permissionsControl = get('permissions-control');
const permissionOptions = get('permission-options');
function providerPermissions() {
    return {
        codex: {
            docs: 'https://learn.chatgpt.com/docs/permission-modes',
            options: [
                ['manual', 'manual', uiText('Solicitar aprobaci\u00f3n'), uiText('Pedir confirmaci\u00f3n antes de editar archivos externos y usar internet')],
                ['automatic', 'automatic', uiText('Aprobar autom\u00e1ticamente'), uiText('Enviar a revisi\u00f3n autom\u00e1tica las solicitudes compatibles')],
                ['full', 'shield', uiText('Acceso completo'), uiText('Acceder sin restricciones a internet y a los archivos del ordenador')],
            ],
        },
        claude: {
            docs: 'https://code.claude.com/docs/en/permissions',
            options: [
                ['default', 'manual', uiText('Manual'), uiText('Pedir permiso antes de editar archivos o ejecutar comandos')],
                ['plan', 'plan', uiText('Plan'), uiText('Explorar y preparar un plan sin editar archivos')],
                ['acceptEdits', 'edit', uiText('Aceptar ediciones'), uiText('Aprobar autom\u00e1ticamente las ediciones de archivos')],
                ['auto', 'automatic', uiText('Autom\u00e1tico'), uiText('Revisar autom\u00e1ticamente las solicitudes compatibles')],
                ['bypassPermissions', 'shield', uiText('Omitir permisos'), uiText('Omitir las solicitudes de permiso cuando la configuraci\u00f3n lo permite')],
            ],
        },
        copilot: {
            docs: 'https://docs.github.com/en/copilot/how-tos/copilot-cli/use-copilot-cli/allowing-tools',
            options: [
                ['default', 'manual', uiText('Configuraci\u00f3n del CLI'), uiText('Usar las preferencias nativas de Copilot CLI')],
                ['assisted', 'automatic', uiText('Permisos asistidos'), uiText('Revisar autom\u00e1ticamente las solicitudes compatibles')],
                ['allow-all', 'shield', uiText('Permitir todo'), uiText('Autorizar herramientas, rutas y URL seg\u00fan la configuraci\u00f3n de Copilot CLI')],
            ],
        },
    };
}
function localizeApprovals() {
    const profiles = providerPermissions();
    for (const [id, field] of approvalSettings) {
        const previous = field.value;
        field.replaceChildren(...profiles[id].options.map(([value, , label]) => new Option(label, value)));
        if (previous) field.value = previous;
    }
}
localizeApprovals();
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
const conversationProviderNames = { codex: 'Codex', claude: 'Claude Code', copilot: 'GitHub Copilot' };

function historyProvider(meta, provider, current, origin) {
    if (!current) return;
    const badge = document.createElement('span');
    badge.className = 'history-pill';
    badge.append(icon('provider-' + provider), current);
    meta.append(badge);
    if (!origin || origin === current) return;
    const source = document.createElement('span');
    source.textContent = uiText('Creado con ') + origin;
    meta.append(source);
}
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
    if (startupPending.delete(event) && !startupPending.size) {
        revealChat();
        vscode.postMessage({ type: 'file-context-ready' });
    }
}
let historyError = '';
let historyPosition = 0;
let historyDirty = false;
let transcriptLoad;
let turnConversation;
let turnStream;
let previousSubmission;
let pendingMessage;
let connectionTimer;
let retryingConnection = false;
let fileContext = [];
let turnUsage;
const turnItems = [];
let historyRevision = 0;
let attachments = [];
let models = [];
// Keep local selections ahead of catalog updates arriving while VS Code saves them.
const modelPreferences = new Map();
let capabilities = {};
let busy = false;
let turnModel;
let readingImages = false;
let requestedModels = false;
let submitting = false;
let finishedConversation;
let turnStatus;
let turnActivity;
let turnStarted;

function thumbnail({ url, name }) {
    const image = document.createElement('img');
    image.src = url;
    image.alt = name;
    return image;
}

const controlTooltip = document.createElement('div');
controlTooltip.id = 'control-tooltip';
controlTooltip.className = 'chat-link-tooltip';
controlTooltip.popover = 'manual';
controlTooltip.setAttribute('role', 'tooltip');
document.body.append(controlTooltip);
let tooltipOwner;
let tooltipDelay;

function hideControlTooltip() {
    clearTimeout(tooltipDelay);
    if (!tooltipOwner) return;
    if (tooltipOwner.getAttribute('aria-describedby') === controlTooltip.id) {
        tooltipOwner.removeAttribute('aria-describedby');
    }
    tooltipOwner = undefined;
    controlTooltip.hidePopover();
}

function scheduleControlTooltip(event) {
    const owner = event.target.closest('[data-tooltip]');
    if (owner === tooltipOwner) return;
    hideControlTooltip();
    if (!owner?.dataset.tooltip || event.target.closest('a, .chat-link-preview')) return;
    tooltipOwner = owner;
    tooltipDelay = setTimeout(() => {
        if (!owner.isConnected || !owner.getClientRects().length || !owner.dataset.tooltip) {
            hideControlTooltip();
            return;
        }
        controlTooltip.textContent = owner.dataset.tooltip;
        if (!owner.hasAttribute('aria-describedby')) owner.setAttribute('aria-describedby', controlTooltip.id);
        controlTooltip.showPopover();
        const rect = owner.getBoundingClientRect();
        const left = Math.min(rect.left, innerWidth - controlTooltip.offsetWidth - 8);
        const above = rect.top - controlTooltip.offsetHeight - 6;
        const below = Math.min(rect.bottom + 6, innerHeight - controlTooltip.offsetHeight - 8);
        controlTooltip.style.left = Math.max(8, left) + 'px';
        controlTooltip.style.top = Math.max(8, above >= 8 ? above : below) + 'px';
    }, 350);
}

document.addEventListener('pointerover', scheduleControlTooltip);
document.addEventListener('pointerout', event => {
    if (tooltipOwner && !tooltipOwner.contains(event.relatedTarget)) hideControlTooltip();
});
document.addEventListener('focusin', event => {
    if (event.target.matches(':focus-visible')) scheduleControlTooltip(event);
});
document.addEventListener('focusout', hideControlTooltip);
document.addEventListener('pointerdown', hideControlTooltip, true);
document.addEventListener('keydown', hideControlTooltip, true);
document.addEventListener('scroll', hideControlTooltip, true);
window.addEventListener('resize', hideControlTooltip);
window.addEventListener('blur', hideControlTooltip);

const linkTooltip = document.createElement('div');
linkTooltip.id = 'chat-link-tooltip';
linkTooltip.className = 'chat-link-tooltip';
linkTooltip.setAttribute('role', 'tooltip');
linkTooltip.hidden = true;
document.body.append(linkTooltip);
let tooltipLink;
let previewTimer;
let hideTooltipTimer;
let previewId;
const linkPreviews = new Map();

function hideLinkTooltip() {
    clearTimeout(previewTimer);
    clearTimeout(hideTooltipTimer);
    tooltipLink?.removeAttribute('aria-describedby');
    tooltipLink = undefined;
    previewId = undefined;
    linkTooltip.hidden = true;
}

function positionLinkTooltip(anchor) {
    const rect = anchor.getBoundingClientRect();
    linkTooltip.style.removeProperty('max-height');
    const web = anchor.dataset.kind === 'web';
    const above = Math.max(0, rect.top - 8);
    const below = Math.max(0, window.innerHeight - rect.bottom - 8);
    const showAbove = above >= linkTooltip.offsetHeight || (web && above > below);
    if (web) linkTooltip.style.maxHeight = Math.min(window.innerHeight * .65, showAbove ? above : below) + 'px';
    const width = linkTooltip.offsetWidth;
    const height = linkTooltip.offsetHeight;
    const left = Math.max(8, Math.min(rect.left, window.innerWidth - width - 8));
    const top = showAbove ? rect.top - height : Math.max(8, Math.min(rect.bottom, window.innerHeight - height - 8));
    linkTooltip.style.left = left + 'px';
    linkTooltip.style.top = top + 'px';
}

function renderWebLinkPreview(anchor, preview) {
    const target = new URL(anchor.href);
    const header = document.createElement('span');
    header.className = 'chat-link-preview-header';
    const domain = document.createElement('span');
    domain.textContent = target.host;
    const open = document.createElement('a');
    open.href = target.href;
    open.rel = 'noopener noreferrer';
    open.append(uiText('Abrir enlace'), icon('web-link'));
    header.append(domain, open);
    linkTooltip.replaceChildren(header);
    if (preview?.image) {
        const image = document.createElement('img');
        image.className = 'chat-link-preview-image';
        image.alt = '';
        image.src = preview.image;
        image.addEventListener('load', () => {
            if (tooltipLink === anchor) positionLinkTooltip(anchor);
        });
        linkTooltip.append(image);
    }
    const title = document.createElement('strong');
    title.textContent = preview?.title || target.href;
    linkTooltip.append(title);
    if (preview?.description) {
        const description = document.createElement('span');
        description.className = 'chat-link-preview-description';
        description.textContent = preview.description;
        linkTooltip.append(description);
    }
    positionLinkTooltip(anchor);
}

function showLinkTooltip(anchor, target) {
    clearTimeout(hideTooltipTimer);
    if (tooltipLink === anchor) return;
    hideLinkTooltip();
    tooltipLink = anchor;
    const web = anchor.dataset.kind === 'web';
    linkTooltip.classList.toggle('chat-link-preview', web);
    linkTooltip.setAttribute('role', web ? 'group' : 'tooltip');
    linkTooltip.hidden = false;
    if (!web) {
        linkTooltip.textContent = target;
        anchor.setAttribute('aria-describedby', linkTooltip.id);
        positionLinkTooltip(anchor);
        return;
    }
    renderWebLinkPreview(anchor, linkPreviews.get(anchor.href));
    if (linkPreviews.has(anchor.href) || !anchor.href.startsWith('https://')) return;
    previewTimer = setTimeout(() => {
        previewId = crypto.randomUUID();
        vscode.postMessage({ type: 'web-link-preview', id: previewId, target: anchor.href });
    }, 350);
}

function scheduleLinkTooltipClose() {
    clearTimeout(hideTooltipTimer);
    hideTooltipTimer = setTimeout(() => {
        if (!linkTooltip.matches(':hover') && !linkTooltip.contains(document.activeElement) &&
            !tooltipLink?.matches(':hover') && document.activeElement !== tooltipLink) hideLinkTooltip();
    }, 180);
}

linkTooltip.addEventListener('mouseleave', scheduleLinkTooltipClose);
linkTooltip.addEventListener('focusout', scheduleLinkTooltipClose);

transcript.addEventListener('scroll', hideLinkTooltip);
window.addEventListener('resize', hideLinkTooltip);
document.addEventListener('keydown', event => {
    if (event.key === 'Escape') {
        if (linkTooltip.contains(document.activeElement)) tooltipLink?.focus({ preventScroll: true });
        hideLinkTooltip();
    }
});

const pendingFileLinks = new Map();
const fileLinkBatches = new Map();
let linkCheckTimer;

function checkPendingFiles() {
    linkCheckTimer = undefined;
    const entries = [...pendingFileLinks].flatMap(([target, nodes]) => {
        const rendered = nodes.filter(node => !node.closest('[data-streaming-draft]'));
        return rendered.length ? [[target, rendered]] : [];
    });
    pendingFileLinks.clear();
    for (let i = 0; i < entries.length; i += 64) {
        const batch = entries.slice(i, i + 64);
        const id = crypto.randomUUID();
        fileLinkBatches.set(id, batch);
        vscode.postMessage({ type: 'validate-file-links', id, targets: batch.map(([target]) => target) });
    }
}

function refreshFileReferences(root = document) {
    const preferred = new Map();
    const duplicates = new Set();
    const references = root.querySelectorAll('[data-file-reference]');
    for (const reference of references) {
        const article = reference.closest('.assistant-message');
        if (!article || !reference.fileKey) continue;
        const scope = article.dataset.prompt ?? (turnStream?.contains(article) ? 'live' : article);
        if (!preferred.has(scope)) preferred.set(scope, new Map());
        const files = preferred.get(scope);
        const previous = files.get(reference.fileKey);
        if (!previous || (previous.implicit && !reference.implicit)) {
            if (previous) duplicates.add(previous);
            files.set(reference.fileKey, reference);
        } else {
            duplicates.add(reference);
        }
    }
    for (const reference of references) {
        const enabled = reference.fileKey && !duplicates.has(reference);
        if (enabled && !reference.querySelector('a')) {
            reference.replaceChildren();
            appendVerifiedLink(reference, reference.label, reference.dataset.fileReference, false, reference.proseLabel);
        } else if (!enabled && reference.querySelector('a')) {
            reference.replaceChildren(reference.fallback);
        }
    }
}

window.addEventListener('message', ({ data }) => {
    if (data.type === 'validated-file-links') {
        const batch = fileLinkBatches.get(data.id);
        if (!batch) return;
        fileLinkBatches.delete(data.id);
        batch.forEach(([, nodes], index) => {
            for (const node of nodes) node.fileKey = data.keys[index];
        });
        refreshFileReferences();
    } else if (data.type === 'file-link-unavailable') {
        for (const node of document.querySelectorAll('[data-file-reference]')) {
            if (node.dataset.fileReference !== data.target) continue;
            node.fileKey = null;
            if (node.nextElementSibling?.classList.contains('file-link-copy')) continue;
            const copy = document.createElement('button');
            copy.type = 'button';
            copy.className = 'quiet file-link-copy';
            copy.textContent = uiText('Copiar ruta');
            copy.onclick = () => navigator.clipboard.writeText(data.target)
                .catch(() => showError('No se pudo copiar.'));
            node.after(copy);
        }
        refreshFileReferences();
    }
});

function addInlineLink(container, label, target, { implicit = false, proseLabel = false } = {}) {
    const web = /^https?:\/\//i.test(target);
    if (!web && !projectReference(target) && !/^(?:file:\/\/\/|[a-z]:[\\/]|\/(?!\/)|\.{1,2}[\\/]|[\w.-][^:\\]*[\\/]|[\w.-]+\.[\w-]+(?::L?\d+(?::\d+)?|#L\d+)?$)/i.test(target)) return false;
    if (web) {
        if (!URL.canParse(target)) return false;
        return appendVerifiedLink(container, label, target, true);
    }
    const reference = document.createElement('span');
    reference.dataset.fileReference = target;
    reference.label = label;
    reference.implicit = implicit;
    reference.proseLabel = proseLabel;
    reference.fallback = document.createElement(implicit ? 'code' : 'span');
    reference.fallback.textContent = label;
    reference.append(reference.fallback);
    container.append(reference);
    if (!pendingFileLinks.has(target)) pendingFileLinks.set(target, []);
    pendingFileLinks.get(target).push(reference);
    linkCheckTimer ??= setTimeout(checkPendingFiles, 80);
    return true;
}

function appendVerifiedLink(container, label, target, web, proseLabel = false) {
    const anchor = document.createElement('a');
    anchor.className = 'chat-link';
    anchor.dataset.kind = web ? 'web' : 'file';
    anchor.classList.toggle('chat-link-prose', proseLabel);
    const linkText = document.createElement('span');
    linkText.textContent = label;
    if (label.length <= 38 && !/\s/.test(label)) anchor.classList.add('chat-link-short');
    anchor.append(web ? icon('web-link') : fileIcon(target), linkText);
    anchor.href = web ? target : '#';
    if (web) anchor.rel = 'noopener noreferrer';
    else anchor.addEventListener('click', event => {
        event.preventDefault();
        vscode.postMessage({ type: 'open-file-link', target });
    });
    anchor.addEventListener('mouseenter', () => showLinkTooltip(anchor, target));
    anchor.addEventListener('focus', () => showLinkTooltip(anchor, target));
    anchor.addEventListener('mouseleave', scheduleLinkTooltipClose);
    anchor.addEventListener('blur', scheduleLinkTooltipClose);
    container.append(anchor);
    return true;
}

function addImageArtifact(body, label, target, loadPreview) {
    const remote = /^https:\/\//i.test(target);
    if (!remote && (!/\.(?:png|jpe?g|gif|webp)$/i.test(target) || /^[a-z]+:\/\//i.test(target))) return false;
    const figure = document.createElement('figure');
    figure.className = 'reply-artifact';
    if (!loadPreview) figure.dataset.previewPending = '';
    const caption = document.createElement('figcaption');
    if (!addInlineLink(caption, remote && label ? label : target, target, { proseLabel: remote })) return false;
    const status = document.createElement('p');
    status.className = 'image-preview-status';
    status.textContent = label || uiText('Vista previa de imagen');
    figure.append(caption, status);
    body.append(figure);
    const preview = { figure, label, status, target };
    if (loadPreview && remote) {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'quiet';
        button.textContent = uiText('Cargar imagen externa');
        button.addEventListener('click', () => {
            status.textContent = uiText('Cargando vista previa…');
            requestImageArtifact(preview);
        });
        status.replaceChildren(button);
    } else if (loadPreview) requestImageArtifact(preview);
    return true;
}

function addDiagramArtifact(pre, source) {
    const figure = document.createElement('figure');
    figure.className = 'reply-artifact mermaid-preview';
    const details = document.createElement('details');
    details.open = true;
    const summary = document.createElement('summary');
    summary.append(icon('chevron'), 'Mermaid');
    const status = document.createElement('p');
    status.className = 'image-preview-status';
    status.hidden = true;
    pre.before(figure);
    details.append(summary, pre);
    figure.append(status, details);
    requestImageArtifact({ figure, label: 'Mermaid', status, target: source, details });
}

function requestImageArtifact(preview) {
    const id = crypto.randomUUID();
    artifactPreviews.set(id, preview);
    vscode.postMessage({ type: preview.details ? 'mermaid-preview' : 'image-preview', id, target: preview.target });
}

function zoomableImage(image) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'quiet image-zoom-trigger';
    button.dataset.tooltip = uiText('Ampliar imagen');
    button.setAttribute('aria-label', uiText('Ampliar imagen: ') + image.alt);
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
get('image-zoom').addEventListener('close', event => {
    if (!event.currentTarget.open) get('image-zoom-preview').removeAttribute('src');
});

const artifactPreviews = new Map();

function addMessage(author, text, images = [], target = transcript) {
    const article = document.createElement('article');
    const content = document.createElement('div');
    const body = document.createElement('div');
    const fromUser = author === 'You';
    article.className = fromUser ? 'user-message' : 'assistant-message';
    article.setAttribute('aria-label', fromUser ? uiText('Tú') : author);
    content.className = 'message-content';
    body.className = 'message-body';
    if (fromUser) appendInline(body, text, false);
    else body.textContent = text;
    content.append(body);
    if (images.length) {
        const gallery = document.createElement('div');
        gallery.className = 'message-images';
        for (const url of images) {
            gallery.append(zoomableImage(thumbnail({ url, name: uiText('Imagen adjunta') })));
        }
        content.append(gallery);
    }
    article.append(content);
    target.append(article);
    return { article, content, body, text };
}

function addCopyAction(container, text) {
    const copy = document.createElement('button');
    copy.type = 'button';
    copy.className = 'quiet copy-reply';
    copy.append(icon('copy'));
    copy.dataset.tooltip = uiText('Copiar mensaje');
    copy.setAttribute('aria-label', copy.dataset.tooltip);
    let feedbackTimer;
    copy.addEventListener('click', async () => {
        try {
            await navigator.clipboard.writeText(text);
            copy.replaceChildren(icon('check'));
            copy.dataset.tooltip = uiText('Copiado');
            copy.setAttribute('aria-label', copy.dataset.tooltip);
            clearTimeout(feedbackTimer);
            feedbackTimer = setTimeout(() => {
                copy.replaceChildren(icon('copy'));
                copy.dataset.tooltip = uiText('Copiar mensaje');
                copy.setAttribute('aria-label', copy.dataset.tooltip);
            }, 1200);
        } catch {
            showError('No se pudo copiar.');
        }
    });
    container.append(copy);
}

let durationNumber = new Intl.NumberFormat(document.documentElement.lang, { maximumFractionDigits: 1 });

function turnDuration(milliseconds) {
    if (milliseconds > 0 && milliseconds < 100) return '< ' + durationNumber.format(0.1) + ' s';
    if (milliseconds < 10000) return durationNumber.format(milliseconds / 1000) + ' s';
    const seconds = Math.round(milliseconds / 1000);
    return seconds < 60 ? seconds + ' s' : Math.floor(seconds / 60) + ' min ' + seconds % 60 + ' s';
}

const draftLinks = get('draft-links');
let renderedDraft;
function syncDraftScroll() {
    if (draftLinks.hidden) return;
    draftLinks.style.width = input.clientWidth + 'px';
    draftLinks.scrollTop = input.scrollTop;
    draftLinks.scrollLeft = input.scrollLeft;
}

function renderDraftLinks() {
    if (renderedDraft === input.value) return;
    renderedDraft = input.value;
    if (tooltipLink && draftLinks.contains(tooltipLink)) hideLinkTooltip();
    const content = document.createDocumentFragment();
    let offset = 0;
    for (const match of renderedDraft.matchAll(/https?:\/\/[^\s<>"\x60]+/gi)) {
        const value = match[0];
        const target = value.replace(/[.,!?;:\]]+$/, '').replace(/\)+$/, suffix => {
            const balance = value.split('(').length - value.split(')').length;
            return suffix.slice(0, Math.max(0, suffix.length + Math.min(0, balance)));
        });
        if (!URL.canParse(target)) continue;
        const anchor = document.createElement('a');
        anchor.dataset.kind = 'web';
        anchor.href = target;
        anchor.rel = 'noopener noreferrer';
        anchor.textContent = target;
        anchor.addEventListener('focus', () => showLinkTooltip(anchor, target));
        anchor.addEventListener('blur', scheduleLinkTooltipClose);
        content.append(renderedDraft.slice(offset, match.index), anchor);
        offset = match.index + target.length;
    }
    if (offset) content.append(renderedDraft.slice(offset));
    draftLinks.hidden = !offset;
    draftLinks.replaceChildren(content);
    syncDraftScroll();
}

function draftLinkAt(event) {
    if (draftLinks.hidden) return;
    for (const link of draftLinks.querySelectorAll('a')) {
        for (const rect of link.getClientRects()) {
            if (event.clientX >= rect.left && event.clientX < rect.right &&
                event.clientY >= rect.top && event.clientY < rect.bottom) return link;
        }
    }
}

new ResizeObserver(syncDraftScroll).observe(input);
input.addEventListener('scroll', () => {
    syncDraftScroll();
    if (draftLinks.contains(tooltipLink)) hideLinkTooltip();
});
input.addEventListener('mousemove', event => {
    const link = !event.buttons && draftLinkAt(event);
    if (link) showLinkTooltip(link, link.href);
    else if (draftLinks.contains(tooltipLink)) scheduleLinkTooltipClose();
});
input.addEventListener('click', event => {
    if (event.ctrlKey || event.metaKey) draftLinkAt(event)?.click();
});

function updateControls() {
    renderWorkPlan();
    if (conversation && followUps.has(conversation) && !busy && !submitting && connected) {
        const id = conversation;
        queueMicrotask(() => {
            if (conversation !== id || transcriptLoad || historyLoading) return;
            dispatchFollowUp(id);
            if (submitting) renderFollowUps();
        });
    }
    renderDraftLinks();
    updateContext();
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
    get('edit-plan').disabled = locked || !currentEntry();
    get('request-plan').disabled = locked;
    get('rename-chat').disabled = locked || readingImages || nativeThread;
    get('archive-chat').disabled = locked || readingImages || nativeThread;
    get('pin-chat').disabled = locked || readingImages || nativeThread;
    get('duplicate-chat').disabled = locked || readingImages;
    get('delete-chat').disabled = locked || readingImages || nativeThread;
    get('save-history').disabled = historyLoading || !!historyError;
    const imageBlocked = attachments.length > 0 && !modelAllowsImages();
    const activeHere = busy && conversation === turnConversation;
    const queue = followUps.get(conversation);
    const queueFull = queue?.items.length >= maxFollowUps;
    const limit = sendingLimit();
    const draftBlocked = !conversation || !connected || !!transcriptLoad || submitting || (busy && !activeHere) ||
        readingImages || !!limit || imageBlocked || (!input.value.trim() && !attachments.length && !fileContext.length);
    const draftError = limit || (imageBlocked ? uiText('El modelo seleccionado no admite im\u00e1genes') : '');
    get('retry').disabled = !!limit || locked || readingImages || !connected || !!transcriptLoad;
    const send = get('send');
    const enqueue = get('enqueue');
    const steer = get('steer');
    send.hidden = activeHere;
    send.disabled = activeHere || draftBlocked;
    send.classList.toggle('turn-finished', !!conversation && conversation === finishedConversation &&
        !locked && connected && !transcriptLoad && !readingImages && !imageBlocked);
    send.dataset.tooltip = draftError || uiText('Enviar el mensaje');
    enqueue.hidden = !activeHere && !queue?.items.length;
    enqueue.disabled = enqueue.hidden || draftBlocked || queueFull;
    enqueue.dataset.tooltip = draftError || (queueFull ? uiText('La cola est\u00e1 llena') : uiText('Enviar este mensaje cuando le toque en la cola'));
    steer.hidden = !activeHere;
    steer.disabled = steer.hidden || draftBlocked || queueFull || !!stopMode;
    steer.dataset.tooltip = draftError || (queueFull ? uiText('La cola est\u00e1 llena') : uiText('Detener el turno activo y enviar este mensaje al terminar'));
    get('stop').hidden = !activeHere;
    get('stop').disabled = !!stopMode;
    get('stop-background').hidden = !busy;
    get('stop-background').disabled = !!stopMode;
    const modelLocked = submitting || !connected || !models.length;
    model.disabled = modelLocked;
    modelPicker.disabled = modelLocked;
    updateModelPicker();
    if (modelPicker.disabled) modelMenu.hidePopover();
    permissions.disabled = submitting;
    if (submitting) permissionsPanel.hidePopover();
    effort.disabled = modelLocked || effort.options.length <= 1;
}

let chatErrorSource;

function showError(message = '', title = 'Aviso') {
    chatErrorSource = message;
    chatErrorTitle = title;
    get('chat-error-title').textContent = uiText(title);
    get('chat-error-text').textContent = uiText(message);
    chatError.hidden = !message;
}
let chatErrorTitle = 'Aviso';
get('chat-error-close').addEventListener('click', () => {
    showError();
    input.focus({ preventScroll: true });
});

function attachFileContext({ name, text, uri }) {
    if (uri && fileContext.some(file => file.uri === uri)) {
        showError('Este archivo ya está en el contexto.');
        return;
    }
    if (fileContext.length >= 3) {
        showError('Adjunta hasta tres archivos o selecciones.');
        return;
    }
    fileContext.push({ name, text, uri });
    renderAttachments();
}

const photoObserver = new ResizeObserver(entries => {
    for (const { target } of entries) updatePhotoControls(target);
});

function updatePhotoControls(strip) {
    const frame = strip.parentElement;
    if (!frame) return;
    frame.querySelector('.previous-photo').hidden = strip.scrollLeft <= 1;
    frame.querySelector('.next-photo').hidden = strip.scrollLeft + strip.clientWidth >= strip.scrollWidth - 1;
}

function photoCarousel(tray) {
    const frame = document.createElement('div');
    frame.className = 'photo-carousel';
    const strip = document.createElement('div');
    strip.className = 'photo-strip';
    function arrow(direction, label) {
        const button = document.createElement('button');
        button.type = 'button';
        button.hidden = true;
        button.className = direction < 0 ? 'previous-photo' : 'next-photo';
        button.dataset.tooltip = uiText(label);
        button.setAttribute('aria-label', button.dataset.tooltip);
        button.append(icon('chevron'));
        button.addEventListener('click', () => {
            const step = strip.children[1]?.offsetLeft - strip.children[0].offsetLeft || strip.clientWidth;
            strip.scrollBy({ left: direction * step });
        });
        return button;
    }
    frame.append(arrow(-1, 'Imagen anterior'), strip, arrow(1, 'Imagen siguiente'));
    tray.append(frame);
    strip.addEventListener('scroll', () => updatePhotoControls(strip));
    photoObserver.observe(strip);
    return strip;
}

function renderAttachments() {
    scheduleRecovery();
    const tray = get('attachments');
    const scrollLeft = tray.querySelector('.photo-strip')?.scrollLeft ?? 0;
    photoObserver.disconnect();
    tray.replaceChildren();
    const strip = attachments.length && photoCarousel(tray);
    for (const attachment of attachments) {
        const item = document.createElement('div');
        const remove = document.createElement('button');
        remove.type = 'button';
        remove.append(icon('close'));
        remove.dataset.tooltip = uiText('Quitar ') + attachment.name;
        remove.setAttribute('aria-label', remove.dataset.tooltip);
        remove.addEventListener('click', () => {
            if (submitting) return;
            attachments = attachments.filter(entry => entry !== attachment);
            renderAttachments();
        });
        item.className = 'photo-item';
        remove.className = 'remove-photo';
        item.append(zoomableImage(thumbnail(attachment)), remove);
        strip.append(item);
    }
    for (const file of fileContext) {
        const item = document.createElement('span');
        const remove = document.createElement('button');
        item.className = 'file-chip';
        remove.type = 'button';
        remove.append(icon('close'));
        remove.dataset.tooltip = uiText('Quitar ') + file.name;
        remove.setAttribute('aria-label', remove.dataset.tooltip);
        remove.addEventListener('click', () => {
            if (submitting) return;
            fileContext = fileContext.filter(entry => entry !== file);
            renderAttachments();
        });
        const label = document.createElement('span');
        label.className = 'attached-file-name';
        label.textContent = file.name;
        item.dataset.tooltip = file.name;
        item.append(fileIcon(file.name), label, remove);
        tray.append(item);
    }
    tray.hidden = !attachments.length && !fileContext.length;
    if (strip) {
        strip.scrollLeft = scrollLeft;
        updatePhotoControls(strip);
    }
    updateControls();
}

function readImage(file) {
    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve({ name: file.name || uiText('Imagen pegada'), url: reader.result });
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
        if (conversation === owner) showError('No se pudo leer la imagen.');
    } finally {
        readingImages = false;
        renderAttachments();
    }
}

get('edit-plan').addEventListener('click', editWorkPlan);
get('request-plan').addEventListener('click', () => {
    attachMenu.hidePopover();
    const prefix = uiText(planRequest);
    if (!input.value.startsWith(prefix)) input.value = prefix + '\n\n' + input.value;
    input.dispatchEvent(new Event('input'));
    input.focus();
});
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
input.addEventListener('mouseleave', scheduleLinkTooltipClose);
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
    scheduleRecovery();
    if (historyLoading || historyError) {
        historyDirty = true;
        return;
    }
    historyRevision++;
    historyDirty = false;
    historySaving = true;
    renderHistorySaveStatus();
    const persistent = historyPersistent;
    const entries = persistent ? [...conversations].filter(([, entry]) => entry.records.length && !entry.storedThreadId)
        .map(([id, { runtimeId, records, ...entry }]) => [id, {
            ...entry,
            records: records.map(({ context, detail, changes, ...record }) => {
                if (record.label === 'Estado del turno') return { ...record, detail };
                if (record.role === 'tool' && typeof detail === 'string') {
                    record.detail = detail.slice(0, 4096);
                    if (detail.length > record.detail.length) record.outputTruncated = true;
                }
                if (!changes) return record;
                return { ...record, changes: changes.map(({ path, key, resolvedPath, displayPath, added, removed, operation, observed, checkpoint }) =>
                    ({ path, key, resolvedPath, displayPath, added, removed, operation, observed, checkpoint })) };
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
    group.classList.toggle('activity-live', live);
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
    filter.textContent = uiText('Solo fallos');
    filter.hidden = true;
    filter.setAttribute('aria-pressed', 'false');
    filter.addEventListener('click', () => {
        filter.setAttribute('aria-pressed', String(filter.getAttribute('aria-pressed') !== 'true'));
        updateActivityGroup(activity);
    });
    const approvalScope = document.createElement('p');
    approvalScope.className = 'activity-approval-scope';
    approvalScope.hidden = true;
    group.append(summary, approvalScope, filter, steps);
    target.append(group);
    status.textContent = live ? uiText('Trabajando\u2026') : uiText('Actividad del turno');
    return { group, status, steps, filter, live, approvalScope,
        rows: [], categories: new Map(), currentStep };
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
    fullTitle.append(icon('chevron'), uiText('Ver salida completa'));
    const detail = document.createElement('pre');
    const command = document.createElement('pre');
    const actions = document.createElement('div');
    actions.className = 'activity-actions';
    const terminal = document.createElement('div');
    terminal.className = 'activity-terminal';
    terminal.tabIndex = 0;
    terminal.setAttribute('role', 'region');
    terminal.setAttribute('aria-label', uiText('Comando y salida'));
    terminal.hidden = true;
    const shell = document.createElement('div');
    shell.className = 'activity-shell-heading';
    shell.append(icon('terminal'), uiText('Comando'));
    shell.hidden = true;
    const footer = document.createElement('div');
    footer.className = 'activity-shell-status';
    footer.hidden = true;
    shell.append(footer);
    const copyCommand = addActivityCopy(shell, uiText('Copiar comando'), command);
    const outputHeading = document.createElement('div');
    outputHeading.className = 'activity-output-heading';
    outputHeading.textContent = uiText('Salida');
    outputHeading.hidden = true;
    const copyDetail = addActivityCopy(actions, uiText('Copiar salida'), detail);
    const expand = document.createElement('button');
    expand.type = 'button';
    expand.className = 'quiet activity-expand';
    expand.setAttribute('aria-expanded', 'false');
    expand.hidden = true;
    expand.addEventListener('click', () => {
        const expanded = expand.getAttribute('aria-expanded') !== 'true';
        expand.setAttribute('aria-expanded', String(expanded));
        expand.lastChild.textContent = expanded ? uiText('Mostrar menos') : uiText('Ampliar salida');
    });
    expand.append(icon('chevron'), uiText('Ampliar salida'));
    const diagnostic = document.createElement('div');
    const reason = document.createElement('span');
    row.className = 'tool-activity';
    block.className = 'activity-block';
    diagnostic.className = 'activity-diagnostic';
    const copyError = addActivityCopy(diagnostic, uiText('Copiar error'), detail);
    diagnostic.prepend(reason);
    diagnostic.hidden = true;
    full.append(fullTitle, detail);
    block.append(shell, terminal, command, preview, full, expand, actions);
    entry.append(title, block);
    row.append(entry, diagnostic);
    activity.rows.push(row);
    return { row, entry, title, detail, command, preview, full, copyCommand, copyDetail, copyError,
        block, diagnostic, reason, terminal, shell, footer, outputHeading, expand, actions };
}

function addActivityCopy(container, label, detail) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'quiet activity-copy';
    button.dataset.tooltip = label;
    button.setAttribute('aria-label', label);
    button.append(icon('copy'));
    let timer;
    button.addEventListener('click', async () => {
        try {
            await navigator.clipboard.writeText(detail.textContent);
            button.replaceChildren(icon('check'));
            button.dataset.tooltip = uiText('Copiado');
            button.setAttribute('aria-label', button.dataset.tooltip);
            clearTimeout(timer);
            timer = setTimeout(() => {
                button.replaceChildren(icon('copy'));
                button.dataset.tooltip = label;
                button.setAttribute('aria-label', label);
            }, 1500);
        } catch {
            showError('No se pudo copiar.');
        }
    });
    container.append(button);
    return button;
}

function activityTypes() {
    return {
        command: ['terminal', uiText('Comando')],
        read: ['file-link', uiText('Lectura')],
        file: ['edit', uiText('Cambios en archivos')],
        search: ['search', uiText('Búsqueda web')],
    };
}
function activityStatuses() {
    return {
        inProgress: ['spinner', uiText('En curso')],
        pending: ['history', uiText('Pendiente')],
        completed: ['check', uiText('Completado')],
        failed: ['close', uiText('Error')],
        interrupted: ['stop', uiText('Cancelado')],
        declined: ['stop', uiText('Rechazado')],
        unconfirmed: ['shield', uiText('Cierre sin confirmar')],
    };
}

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
    if (summarizeRead && read) return uiText('Leer ') + shortActivityPath(read[1] || read[2] || read[3]);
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
    const [stateIcon, stateLabel] = activityStatuses()[status] ?? [];
    const main = document.createElement('span');
    main.className = 'activity-line';
    const heading = record.heading || (kind === 'search' && record.detail?.split('\n')[0]);
    const files = record.changes?.length ? record.changes.slice(0, 3).map(change => changeSummary(change)).join(', ') +
        (record.changes.length > 3 ? ' · +' + (record.changes.length - 3) : '') : '';
    const command = kind === 'command' ? heading || '' : '';
    const commandLabel = command && commandTitle(command, false);
    const [typeIcon, label] = activityTypes()[commandLabel && commandLabel.startsWith(uiText('Leer ')) ? 'read' : kind]
        ?? ['terminal', uiText(record.label || 'Herramienta')];
    main.textContent = commandLabel || [kind === 'command' && record.label ? record.label : label, files || heading].filter(Boolean).join(' · ');
    if (kind === 'command') {
        main.textContent = commandLabel || record.label || uiText('Comando');
    }
    main.dataset.tooltip = command || (record.changes?.length
        ? record.changes.map(change => changeSummary(change, change.path)).join('\n')
        : main.textContent);
    const meta = document.createElement('span');
    meta.className = 'activity-meta';
    meta.textContent = [
        Number.isInteger(record.exitCode) && record.exitCode !== 0 && 'exit ' + record.exitCode,
        Number.isFinite(record.durationMs) && turnDuration(record.durationMs),
    ].filter(Boolean).join(' · ');
    if (Number.isInteger(record.exitCode)) meta.dataset.tooltip = uiText('Código de salida · ') + record.exitCode;
    step.row.dataset.status = status || '';
    step.row.dataset.kind = kind || record.label || uiText('Herramienta');
    step.row.dataset.taskIcon = typeIcon;
    step.row.dataset.summary = command ? commandTitle(command, false) : main.textContent;
    step.row.dataset.invocation = command;
    step.row.dataset.duration = record.durationMs ?? '';
    step.row.dataset.call = 'true';
    step.title.replaceChildren(icon(typeIcon), main, meta);
    const state = document.createElement('span');
    state.className = 'activity-state';
    if (stateIcon) {
        state.dataset.tooltip = stateLabel;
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
    step.preview.textContent = kind === 'command' ? '' : preview;
    step.preview.hidden = kind === 'command' || !output;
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
    step.full.querySelector('summary').lastChild.textContent = record.outputTruncated ? uiText('Ver salida capturada (truncada)') : uiText('Ver salida completa');
    if (kind === 'command') {
        step.shell.hidden = step.terminal.hidden = step.footer.hidden = false;
        if (step.command.parentElement !== step.terminal) {
            step.terminal.append(step.command, step.outputHeading, step.detail);
            step.outputHeading.append(step.copyDetail);
        }
        step.actions.hidden = true;
        step.outputHeading.hidden = !output;
        step.expand.hidden = step.full.hidden || !output;
        step.full.hidden = true;
        step.detail.hidden = !output;
        if (followOutput) step.terminal.scrollTop = step.terminal.scrollHeight;
        const text = status === 'completed' ? uiText('Listo') : stateLabel || '';
        step.footer.replaceChildren();
        if (stateIcon) step.footer.append(icon(stateIcon));
        step.footer.append(text);
        if (record.outputTruncated) step.footer.append(uiText(' \u00b7 Captura truncada'));
    }
    step.copyDetail.hidden = !output;
    step.block.hidden = !output && !command;
    step.diagnostic.hidden = !failed;
    step.copyError.hidden = !failed || !Number.isInteger(record.exitCode) || record.exitCode === 0;
    if (failed) {
        const line = lines.findLast(text => /error|exception|denied|failed|not found|no se|permiso/i.test(text));
        step.reason.textContent = line?.trim().slice(0, 180) ||
            (Number.isInteger(record.exitCode) ? uiText('El comando terminó con código ') + record.exitCode : uiText('La herramienta falló.'));
        step.reason.dataset.tooltip = step.reason.textContent;
        if (!output) step.detail.textContent = step.reason.textContent;
    }
}

function completedActivityLabel(status, durationMs) {
    const completed = /^Completado(?: \u00b7 (.+))?$/.exec(status);
    if (!completed) return status.split(' · ').map(uiText).join(' · ');
    const duration = Number.isFinite(durationMs) ? turnDuration(durationMs) : completed[1];
    return duration ? uiText('Ha trabajado durante ') + duration + uiText(' \u00b7 Completado') : uiText(status);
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
            title.append(icon(activityTypes()[kind]?.[0] ?? 'terminal'), label, chevron);
            node.append(title, body);
            category = { node, label, body };
            categories.set(key, category);
        }
        const running = entries.findIndex(item => item.dataset.status === 'inProgress');
        const complete = entries.filter(item => item.dataset.status === 'completed').length;
        const errors = entries.filter(item => item.dataset.status === 'failed').length;
        const durations = entries.map(item => item.dataset.duration);
        const total = running === -1 && durations.every(Boolean)
            ? ' \u00b7 ' + turnDuration(durations.reduce((sum, duration) => sum + Number(duration), 0)) + uiText(' total') : '';
        const name = kind === 'command' ? (entries.length === 1 ? uiText('comando') : uiText('comandos')) :
            (activityTypes()[kind]?.[1] ?? (kind === 'other' ? uiText('Otros pasos') : kind));
        const countLabel = kind === 'command' ? entries.length + ' ' + name : name + ' \u00b7 ' + entries.length;
        category.label.textContent = (running >= 0
            ? (kind === 'command' ? uiText('Ejecutando comando ') : uiText('En curso \u00b7 Paso ')) + (running + 1) + uiText(' de ') + entries.length
            : countLabel + (complete === entries.length && kind === 'command' ? (complete === 1 ? uiText(' completado') : uiText(' completados')) : '')) +
            (errors ? ' \u00b7 ' + errors + (errors === 1 ? uiText(' error') : uiText(' errores')) : '') + total;
        if (kind === 'command' && complete === entries.length) {
            category.label.dataset.tooltip = category.label.textContent;
            category.label.textContent = entries.length === 1 ? uiText('Ha ejecutado un comando') : uiText('Ha ejecutado comandos');
        } else delete category.label.dataset.tooltip;
        syncActivityRows(category.body, entries);
        groups.push(category.node);
    }
    syncActivityRows(steps, groups);
    const active = rows.findLast(row => row.dataset.status === 'inProgress');
    const latest = active ?? rows.findLast(row => row.dataset.summary);
    const label = activity.completedLabel || (activity.live ? uiText('Trabajando\u2026') : uiText('Actividad del turno'));
    if (activity.status.textContent !== label) activity.status.textContent = label;
    activity.status.dataset.tooltip = !activity.completedLabel && (latest?.dataset.invocation || latest?.dataset.summary) || label;
    const task = activity.live ? latest?.dataset.summary ?? '' : '';
    const taskIcon = latest?.dataset.taskIcon || 'terminal';
    const preview = activity.currentStep;
    preview.hidden = !task || !!activity.status.dataset.waiting;
    if (!preview.hidden && (preview.textContent !== task || preview.dataset.taskIcon !== taskIcon)) {
        const text = document.createElement('span');
        text.textContent = task;
        preview.replaceChildren(icon(taskIcon), text);
        preview.dataset.taskIcon = taskIcon;
        preview.dataset.tooltip = latest.dataset.invocation || task;
    }
}

function syncActivityRows(container, rows) {
    for (const [index, row] of rows.entries()) {
        if (container.children[index] !== row) container.insertBefore(row, container.children[index] ?? null);
    }
    for (const row of [...container.children].slice(rows.length)) row.remove();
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
    copy.setAttribute('aria-label', uiText('Copiar c\u00f3digo'));
    copy.dataset.tooltip = uiText('Copiar c\u00f3digo');
    copy.append(icon('copy'));
    const feedback = document.createElement('span');
    feedback.className = 'code-copy-feedback';
    feedback.setAttribute('role', 'status');
    let timer;
    copy.addEventListener('click', async () => {
        try {
            await navigator.clipboard.writeText(code.textContent);
            copy.replaceChildren(icon('check'));
            feedback.textContent = uiText('Copiado');
            clearTimeout(timer);
            timer = setTimeout(() => {
                feedback.textContent = '';
                copy.replaceChildren(icon('copy'));
            }, 1200);
        } catch {
            showError('No se pudo copiar.');
        }
    });
    const language = document.createElement('span');
    language.className = 'code-language';
    language.textContent = pre.dataset.language;
    language.dataset.tooltip = language.textContent;
    toolbar.append(language, feedback, copy);
    if (/^(?:diff --git |--- [^\n]+\r?\n\+\+\+ )/m.test(code.textContent)) {
        addAction(toolbar, uiText('Guardar parche'), () => vscode.postMessage({ type: 'export', format: 'patch', text: code.textContent }));
    }
    pre.before(wrapper);
    wrapper.append(toolbar, pre);
}

function interactionText(pairs) {
    return pairs.map(({ question, answer }) => question ? question + '\n' + answer : answer).join('\n\n');
}

function renderInteraction(body, pairs) {
    body.replaceChildren();
    for (const { question, answer } of pairs) {
        const group = document.createElement('div');
        group.className = 'interaction-pair';
        if (question) {
            const title = document.createElement('strong');
            title.textContent = question;
            group.append(title, '\n');
        }
        group.append(answer);
        body.append(group);
    }
}

function appendInteractionReply(pairs) {
    const text = interactionText(pairs);
    if (!turnStream || !text) return;
    const follow = conversation === turnConversation &&
        transcript.scrollHeight - transcript.scrollTop - transcript.clientHeight < 48;
    turnItems.push({ id: crypto.randomUUID(), role: 'user', interaction: true, pairs, text, sentAt: Date.now() });
    renderInteraction(addMessage('You', '', [], turnStream).body, pairs);
    if (follow) transcript.scrollTop = transcript.scrollHeight;
}

function isPrompt(record) {
    return record.role === 'user' && !record.interaction;
}

function appendFileChips(message, names) {
    for (const name of names) {
        const file = document.createElement('span');
        file.className = 'file-chip';
        file.textContent = name;
        message.content.append(file);
    }
}

function addRecord(record, index, reply) {
    const message = reply ?? addMessage(record.role === 'user' ? 'You' : (conversationProviderNames[record.provider] ?? activeName), record.text, record.images);
    const actions = document.createElement('div');
    actions.className = 'message-actions';
    if (record.role === 'assistant') {
        if (reply) {
            transcript.append(reply.article);
            finalizeStreamingReply(reply);
        } else renderReply(message.body, record.text);
        if (record.text) addCopyAction(actions, record.text);
        for (const code of message.body.querySelectorAll('pre code')) addCodeToolbar(code);
        if (record.interrupted) addAction(message.content, uiText('Respuesta interrumpida'), null);
        const prompt = currentEntry().records.slice(0, index).findLastIndex(isPrompt);
        if (prompt >= 0) message.article.dataset.prompt = String(prompt);
        if (prompt >= 0) addAction(actions, uiText('Regenerar'), () => forkAt(prompt, true), uiText('Regenerar respuesta'), 'refresh');
    } else {
        if (record.pairs?.length) renderInteraction(message.body, record.pairs);
        if (!reply) appendFileChips(message, record.fileNames ?? []);
        if (Number.isFinite(record.sentAt)) {
            const time = document.createElement('time');
            const date = new Date(record.sentAt);
            time.dateTime = date.toISOString();
            time.textContent = date.toLocaleTimeString(document.documentElement.lang, { hour: 'numeric', minute: '2-digit' });
            actions.append(time);
        }
        addCopyAction(actions, record.text);
        addAction(actions, uiText('Editar en una rama'), () => forkAt(index, false), uiText('Editar en una rama'), 'lucide-git-branch');
    }
    message.article.append(actions);
    return message.article;
}

function addAction(container, label, action, tooltip, iconName) {
    const element = document.createElement(action ? 'button' : 'span');
    element.className = 'quiet message-action';
    if (iconName) {
        element.append(icon(iconName));
        element.setAttribute('aria-label', label);
    } else element.append(label);
    if (tooltip) element.dataset.tooltip = tooltip;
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
        provider: activeProvider, title: original.title.slice(0, 70) + uiText(' (rama)'),
        records: original.records.slice(0, index), instructions: original.instructions,
    });
    updateConversation(conversations.get(id));
    drafts.set(id, { provider: activeProvider, text: entry.text, attachments: (entry.images ?? []).map(url => ({ url, name: uiText('Imagen') })),
        files: entry.context ?? [] });
    openConversation(id);
    saveHistory();
    if (resend) form.requestSubmit();
}

function renderTranscript(latestState = null, scrollToEnd = true, completedReplies) {
    hideLinkTooltip();
    transcript.replaceChildren();
    let activity;
    let latestActivity;
    let prompt;
    let promptIndex = -1;
    const records = currentEntry()?.records ?? [];
    const lastPrompt = records.findLastIndex(isPrompt);
    const planReplies = new Map();
    let lastReply;
    for (const record of records) {
        if (isPrompt(record)) lastReply = undefined;
        if (record.role === 'assistant') lastReply = record;
        if (record.label !== 'Estado del turno') continue;
        const saved = record.planCard;
        if (lastReply && showPlanProgress(saved) && (!saved.workPlan.engine || validWorkSnapshot(saved.enginePlan))) {
            const text = withoutPlanChecklist(lastReply.text, workSteps(saved.workPlan.steps));
            if (text !== lastReply.text) planReplies.set(lastReply, text);
        }
        lastReply = undefined;
    }
    records.forEach((record, index) => {
        if (record.role !== 'tool') {
            const filtered = planReplies.get(record);
            if (filtered === '') return;
            const article = filtered === undefined ? addRecord(record, index, completedReplies?.get(record)) :
                addRecord({ ...record, text: filtered }, index);
            if (isPrompt(record)) {
                activity = undefined;
                prompt = article;
                promptIndex = index;
            }
            return;
        }
        if (!activity) {
            activity = createTurnActivity();
            activity.group.dataset.prompt = String(promptIndex);
            latestActivity = activity;
            if (prompt) prompt.after(activity.group);
            prompt = undefined;
        }
        if (record.label === 'Estado del turno') {
            const legacyDuration = /^Worked for ([^\r\n]+?)(?: - |\r?\n|$)/.exec(record.detail)?.[1];
            activity.completedLabel = record.status ? completedActivityLabel(record.status, record.durationMs) :
                legacyDuration ? uiText('Tiempo de trabajo: ') + legacyDuration : uiText(record.label);
            const files = collectChangedFiles(records.slice(promptIndex + 1, index));
            if (files.length) {
                const historical = promptIndex < lastPrompt || conversation === turnConversation;
                activity.group.after(turnFileReview(files, promptIndex, records[promptIndex]?.sentAt, historical));
            }
            if (record.planCard) {
                const card = historicalPlan(record.planCard);
                if (card) {
                    activity.group.after(card);
                    if (index === records.length - 1) card.dataset.latestPlan = '';
                }
            }
            if (record.completion) showCompletion(activity, record.completion, record.status.split(' · ')[0]);
            activity.group.classList.add('activity-completed');
            updateActivityGroup(activity);
            const completed = activity;
            const summary = completed.group.querySelector('summary');
            function revealSteps() {
                if (completed.group.open) return;
                summary.removeEventListener('click', revealSteps);
                for (const { node } of completed.categories.values()) node.open = true;
            }
            summary.addEventListener('click', revealSteps);
            activity = undefined;
            return;
        }
        const step = addActivityStep(activity);
        const status = ['inProgress', 'in_progress', 'pending'].includes(record.status) ? 'unconfirmed' : record.status;
        renderActivityStep(step, { ...record, status });
        updateActivityGroup(activity);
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
    }
    if (conversation === turnConversation && pendingMessage) transcript.append(pendingMessage.article);
    if (conversation === turnConversation && turnStream) {
        transcript.append(turnStream);
    }
    renderWorkPlan();
    if (turnStream || completedReplies?.size) refreshFileReferences();
    get('welcome').hidden = !!transcript.childElementCount || !conversation;
    if (scrollToEnd) scrollTranscriptToEnd();
}

const scrollEnd = get('scroll-end');
const lastResult = get('last-result');
let activeTurnId;
const pendingResults = new Map();

function turnEvent(type, fields) {
    const detail = { turn_id: activeTurnId, thread_id: turnConversation, ...fields };
    window.dispatchEvent(new CustomEvent(type, { detail }));
    if (type !== 'turn.progress') vscode.postMessage({ type, ...detail });
}

function verifiedTests() {
    for (const step of [...turnItems].reverse()) {
        if (step.kind !== 'command' || step.status !== 'completed' || step.exitCode !== 0 || step.outputTruncated) continue;
        const output = step.content || '';
        const match = /^(?:ℹ|#) pass (\d+)\s*$/m.exec(output);
        if (match && /^(?:ℹ|#) fail 0\s*$/m.test(output)) return { passed: Number(match[1]), failed: 0 };
    }
    return null;
}

function reportTurn(status, duration, focusAtEnd, outcome, unfinished = false) {
    const summary = {
        status, duration_ms: Math.max(0, Math.round(duration)),
        files_changed: collectChangedFiles(turnItems).length, tests_summary: verifiedTests(),
    };
    const chatFocused = conversation === turnConversation && document.hasFocus() && !document.hidden &&
        !document.querySelector('dialog[open]');
    const focused = chatFocused && focusAtEnd;
    const waiting = status === 'needs_approval' || status === 'needs_input';
    pendingResults.set(turnConversation, { id: activeTurnId, waiting });
    turnEvent(waiting ? 'turn.waiting' : 'turn.completed', {
        ...summary, focused, chatFocused, outcome, unfinished,
        queued_remaining: followUps.get(turnConversation)?.items.length ?? 0,
    });
    if (focused) acknowledgeTurn(turnConversation, 'focus');
    return { ...summary, turn_id: activeTurnId, unread: !focused };
}

function acknowledgeTurn(id, source) {
    const pending = pendingResults.get(id);
    if (!pending) return;
    pendingResults.delete(id);
    backgroundTurnResults.delete(id);
    turnEvent('turn.acknowledged', { thread_id: id, turn_id: pending.id, source });
    const summary = conversations.get(id)?.records.at(-1)?.completion;
    if (summary?.turn_id === pending.id && summary.unread) {
        summary.unread = false;
        saveHistory();
    }
    if (conversation === id) lastResult.hidden = true;
}

function completionLabel(outcome) {
    return ['Error', 'Completado con avisos'].includes(outcome) ? 'Completado' : outcome;
}

function showCompletion(activity, completion, outcome) {
    outcome = completionLabel(outcome);
    const { duration_ms, status } = completion;
    const chip = document.createElement('span');
    chip.className = 'turn-metrics';
    chip.textContent = turnDuration(duration_ms);
    activity.status.after(chip);
    activity.group.dataset.turnId = completion.turn_id;
    activity.group.toggleAttribute('data-warning', status === 'warn' && outcome !== 'Completado');
    activity.completedLabel = uiText(outcome);
    if (outcome === 'Completado') {
        activity.status.classList.add('activity-success');
        activity.status.textContent = activity.completedLabel;
        activity.status.prepend(icon('check'));
    }
}

lastResult.addEventListener('click', () => {
    const summary = [...transcript.querySelectorAll('.activity-completed[data-turn-id]')].at(-1);
    summary?.scrollIntoView({ block: 'center' });
    acknowledgeTurn(conversation, 'click');
});
window.addEventListener('focus', () => {
    if (transcript.scrollHeight - transcript.scrollTop - transcript.clientHeight < 48) acknowledgeTurn(conversation, 'focus');
});

function updateScrollEnd() {
    scrollEnd.hidden = !transcript.clientHeight ||
        transcript.scrollHeight - transcript.scrollTop - transcript.clientHeight < 48;
}
scrollEnd.addEventListener('click', () => {
    acknowledgeTurn(conversation, 'click');
    scrollTranscriptToEnd();
    updateScrollEnd();
});
transcript.addEventListener('scroll', () => {
    updateScrollEnd();
    if (scrollEnd.hidden && document.hasFocus()) {
        lastResult.hidden = true;
        acknowledgeTurn(conversation, 'scroll');
    }
}, { passive: true });
new ResizeObserver(updateScrollEnd).observe(transcript);
// Content can change height without resizing the scroll viewport.
let scrollEndFrame;
function scheduleScrollEnd() {
    scrollEndFrame ??= requestAnimationFrame(() => {
        scrollEndFrame = undefined;
        updateScrollEnd();
    });
}
new MutationObserver(scheduleScrollEnd).observe(transcript, { childList: true, subtree: true, characterData: true });
transcript.addEventListener('load', scheduleScrollEnd, true);
transcript.addEventListener('toggle', scheduleScrollEnd, true);

function scrollTranscriptToEnd() {
    transcript.scrollTop = transcript.scrollHeight;
    const id = conversation;
    requestAnimationFrame(() => {
        if (conversation === id) transcript.scrollTop = transcript.scrollHeight;
    });
}

function revealTurn(turnId) {
    const summary = [...transcript.querySelectorAll('.activity-completed[data-turn-id]')]
        .find(node => node.dataset.turnId === turnId);
    const prompt = summary?.dataset.prompt ?? String(currentEntry()?.records.findIndex(record => record.id === turnId));
    const reply = [...transcript.querySelectorAll('.assistant-message[data-prompt]')]
        .findLast(article => article.dataset.prompt === prompt);
    const target = reply ?? summary;
    if (target) {
        const reveal = () => target.scrollIntoView({ block: 'start' });
        reveal();
        // Run after any pending scroll-to-bottom from transcript restoration.
        requestAnimationFrame(() => { if (transcript.contains(target)) reveal(); });
    } else scrollTranscriptToEnd();
    if (pendingResults.get(conversation)?.id === turnId) acknowledgeTurn(conversation, 'click');
}

function openConversation(id, removing = false, targetTurn) {
    if ((!removing && (submitting || readingImages)) || id === conversation) return;
    if (conversation) {
        if (input.value || attachments.length || fileContext.length) {
            drafts.set(conversation, { provider: activeProvider, text: input.value, attachments, files: fileContext });
        } else {
            drafts.delete(conversation);
        }
        const nearEnd = transcript.scrollHeight - transcript.scrollTop - transcript.clientHeight < 48;
        transcriptPositions.set(conversation, nearEnd ? undefined : transcript.scrollTop);
    } else {
        historyPosition = get('history-scroll').scrollTop;
    }
    cancelDictation();
    conversation = id;
    lastResult.hidden = true;
    acknowledgeTurn(id, 'click');
    backgroundTurnResults.delete(id);
    transcriptLoad = undefined;
    get('chat-actions').open = false;
    renderPermissions();
    permissionsPanel.hidePopover();
    const draft = drafts.get(id);
    promptHistory = undefined;
    input.value = draft?.text ?? '';
    attachments = draft?.attachments ?? [];
    fileContext = draft?.files ?? [];
    renderAttachments();
    renderHistory();
    if (!id) loadGlobalHistory();
    const showTranscript = () => {
        transcriptLoad = undefined;
        const position = transcriptPositions.get(id);
        renderTranscript(null, position === undefined && !targetTurn);
        get('conversation-loading').hidden = true;
        if (position !== undefined) transcript.scrollTop = position;
        if (targetTurn) revealTurn(targetTurn);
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
    flushRecovery();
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

const projectLimit = 3;
const globalLimit = 2;
let globalCards = [];

function historyExpanded(list) {
    return list.nextElementSibling.getAttribute('aria-expanded') === 'true';
}

function updateHistoryExpansion(list, count, limit) {
    const toggle = list.nextElementSibling;
    toggle.hidden = count <= limit;
    toggle.querySelector('span').textContent = uiText(historyExpanded(list) ? 'Ver menos chats' : 'Ver todos los chats');
}

for (const id of ['history', 'global-history']) {
    const list = get(id);
    list.nextElementSibling.addEventListener('click', event => {
        event.currentTarget.setAttribute('aria-expanded', String(!historyExpanded(list)));
        if (id === 'history') renderHistoryList();
        else renderVisibleGlobalCards();
    });
}

let historyDates = { from: '', to: '' };

function historyDateRange() {
    const { from, to } = historyDates;
    const lastDay = to ? new Date(to + 'T00:00:00') : undefined;
    if (lastDay) lastDay.setDate(lastDay.getDate() + 1);
    return {
        from: from ? new Date(from + 'T00:00:00').getTime() : undefined,
        until: lastDay?.getTime(),
    };
}

const historyFormats = new Map();
function historyFormatters() {
    const lang = document.documentElement.lang;
    if (!historyFormats.has(lang)) {
        historyFormats.set(lang, {
            tooltip: new Intl.DateTimeFormat(lang, { dateStyle: 'long', timeStyle: 'short' }),
            day: new Intl.DateTimeFormat('en-GB', { day: '2-digit', month: '2-digit', year: 'numeric' }),
            relative: new Intl.RelativeTimeFormat(lang, { numeric: 'auto' }),
        });
    }
    return historyFormats.get(lang);
}

function appendHistoryDate(meta, updatedAt) {
    const dateLabel = relativeDate(updatedAt);
    if (dateLabel) {
        const date = document.createElement('time');
        date.className = 'history-date';
        const timestamp = new Date(updatedAt);
        date.dateTime = timestamp.toISOString();
        date.dataset.tooltip = historyFormatters().tooltip.format(timestamp);
        date.append(icon('clock'), dateLabel);
        meta.append(date);
    }
}

function appendHistoryBadge(meta, label, kind, iconName) {
    const badge = document.createElement('span');
    badge.className = 'history-pill history-pill-' + kind;
    if (iconName) badge.append(icon(iconName));
    badge.append(label);
    meta.append(badge);
}

function populateHistoryActions(menu, id, entry) {
    const actions = document.createElement('div');
    actions.className = 'popup';
    for (const [label, iconName, action, disabled] of [
        [uiText('Cambiar de proveedor'), 'lucide-arrow-right-left', () => chooseConversationProvider(id), !canSwitchConversationProvider(id)],
        [uiText('Renombrar'), 'lucide-pencil', () => requestHistoryAction('rename', id)],
        [entry.pinned ? uiText('Desanclar') : uiText('Anclar'), entry.pinned ? 'lucide-pin-off' : 'lucide-pin', () => toggleConversationFlag(id, 'pinned')],
        [entry.archived ? uiText('Desarchivar') : uiText('Archivar'), entry.archived ? 'lucide-archive-restore' : 'lucide-archive', () => toggleConversationFlag(id, 'archived')],
        [uiText('Abrir en un worktree'), 'lucide-git-fork', () => openChatWorktree(id), readingImages],
        [uiText('Duplicar'), 'lucide-copy', () => duplicateConversation(id)],
        [uiText('Exportar Markdown'), 'lucide-file-text', () => exportMarkdown(id)],
        [uiText('Exportar JSON'), 'lucide-file-json', () => exportJson(id)],
        [uiText('Borrar'), 'lucide-trash-2', () => requestHistoryAction('delete', id)],
    ]) {
        const control = document.createElement('button');
        control.type = 'button';
        control.className = 'quiet';
        const text = document.createElement('span');
        text.textContent = label;
        control.append(icon(iconName), text);
        control.disabled = busy || submitting || !!disabled;
        control.addEventListener('click', () => { menu.open = false; action(); });
        actions.append(control);
    }
    menu.append(actions);
}

function renderHistoryList() {
    const history = get('history');
    const scroll = get('history-scroll');
    const search = get('history-search');
    const query = search.value.toLowerCase().trim();
    const { from, until } = historyDateRange();
    const filteringByDate = from !== undefined || until !== undefined;
    const dateFilter = get('history-date-filter');
    dateFilter.dataset.active = String(filteringByDate);
    dateFilter.dataset.tooltip = uiText(filteringByDate ? 'Filtro de fecha activo' : 'Filtrar por fecha');
    dateFilter.setAttribute('aria-label', dateFilter.dataset.tooltip);
    get('clear-history-search').hidden = !search.value;
    const archived = get('archived-project-history');
    const stop = get('stop-background');
    const stopHadFocus = document.activeElement === stop;
    get('history-stop-slot').append(stop);
    const runningTitle = conversations.get(turnConversation)?.title;
    stop.dataset.tooltip = runningTitle ? uiText('Detener respuesta en curso: ') + runningTitle : uiText('Detener respuesta en curso');
    stop.setAttribute('aria-label', stop.dataset.tooltip);
    const entries = [...conversations].reverse().filter(([, entry]) => entry.records.length || (entry.provider === activeProvider && entry.storedThreadId))
        .sort(([, a], [, b]) => Number(!!b.pinned) - Number(!!a.pinned) || (b.updatedAt || 0) - (a.updatedAt || 0));
    if (!get('recent').hidden) historyPosition = scroll.scrollTop;
    history.replaceChildren();
    archived.replaceChildren();
    const expanded = historyExpanded(history);
    let count = 0;
    for (const [id, entry] of entries) {
        if ((from !== undefined && !(entry.updatedAt >= from)) ||
            (until !== undefined && !(entry.updatedAt < until))) continue;
        if (query && !entry.title.toLowerCase().includes(query) &&
            !conversationProviderNames[entry.provider]?.toLowerCase().includes(query) &&
            !entry.preview?.toLowerCase().includes(query) &&
            !entry.records.some(record => record.text?.toLowerCase().includes(query))) continue;
        const running = id === turnConversation && busy;
        if (!entry.archived && ++count > projectLimit && !expanded && !running) continue;
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'quiet history-open';
        const title = document.createElement('strong');
        appendProse(title, entry.title, false);
        title.dataset.tooltip = title.textContent.trim();
        const meta = document.createElement('span');
        meta.className = 'history-meta';
        historyProvider(meta, entry.provider, conversationProviderNames[entry.provider], conversationProviderNames[entry.originProvider]);
        const queued = followUps.get(id)?.items.length;
        appendHistoryDate(meta, entry.updatedAt);
        const result = running ? '' : backgroundTurnResults.get(id);
        const failed = !!turnResults.get(id)?.error || /^Error\b/.test(result ?? '');
        const draft = drafts.get(id);
        for (const [label, kind, iconName] of [
            [running && turnStatus?.dataset.waiting === 'approval' && uiText('Requiere aprobación'), 'approval', ''],
            [running && turnStatus?.dataset.waiting !== 'approval' && (stopMode ? uiText('Deteniendo\u2026') : turnStatus?.dataset.waiting ? uiText('Esperando respuesta') : uiText('En curso')), 'running', ''],
            [queued && queued + uiText(' en cola'), 'queued', 'clock'],
            [entry.pinned && uiText('Anclada'), 'pinned', 'pin'],
            [entry.archived && uiText('Archivada'), 'archived', 'archive'],
            [result || (failed && !running && uiText('Error del turno')), failed ? 'error' : 'result', failed ? 'close' : ''],
            [(draft?.text || draft?.attachments?.length || draft?.files?.length) && uiText('Borrador'), 'draft', 'edit'],
        ]) {
            if (!label) continue;
            appendHistoryBadge(meta, label, kind, iconName);
        }
        const preview = document.createElement('span');
        preview.className = 'history-preview';
        appendProse(preview, historySnippet(entry.records.findLast(record => record.text)?.text ?? '') ||
            historySnippet(entry.preview ?? '') || uiText('Mensaje con adjuntos'), false);
        button.append(title, meta, preview);
        button.addEventListener('click', () => openWithConversationProvider(id));
        const row = document.createElement('div');
        row.className = 'history-item';
        row.classList.toggle('history-item-running', running);
        const menu = document.createElement('details');
        menu.className = 'history-actions';
        const summary = document.createElement('summary');
        summary.append(icon('ellipsis'));
        summary.dataset.tooltip = uiText('Acciones de la conversación');
        summary.setAttribute('aria-label', summary.dataset.tooltip);
        menu.append(summary);
        summary.addEventListener('click', () => populateHistoryActions(menu, id, entry), { once: true });
        row.append(button);
        const tools = document.createElement('div');
        tools.className = 'history-row-tools';
        if (running) tools.append(stop);
        if (!entry.storedThreadId) tools.append(menu);
        if (tools.childElementCount) row.append(tools);
        (entry.archived ? archived : history).append(row);
    }
    updateArchivedHistoryStatus();
    updateHistoryExpansion(history, count, projectLimit);
    get('history-count').textContent = count + (count === 1 ? uiText(' conversaci\u00f3n') : uiText(' conversaciones'));
    if (stopHadFocus && busy && !stopMode) stop.focus({ preventScroll: true });
    const providerStatus = get('provider-history-status');
    providerStatus.textContent = activeProvider !== 'codex' ? '' : providerHistoryLoading
        ? uiText('Cargando historial de Codex…') : providerHistoryFailed ? uiText('No se pudo consultar el historial de Codex.') : '';
    providerStatus.hidden = !providerStatus.textContent;
    get('history-loading').hidden = !historyLoading;
    get('history-reload').hidden = !historyError && !(activeProvider === 'codex' && providerHistoryFailed);
    get('history-error').textContent = historyError;
    get('history-empty').hidden = historyLoading || !!historyError || !!entries.length || !!providerStatus.textContent;
    get('history-no-results').hidden = !(query || filteringByDate) || !entries.length || !!history.childElementCount;
    const unsent = get('unsent-drafts');
    unsent.replaceChildren();
    for (const [id, draft] of [...drafts].reverse()) {
        if (draft.provider !== activeProvider || conversations.get(id)?.records.length ||
            !(draft.text || draft.attachments?.length || draft.files?.length)) continue;
        const resume = document.createElement('button');
        resume.type = 'button';
        resume.className = 'quiet history-open';
        resume.textContent = draft.text?.trim().slice(0, 80) || uiText('Nueva conversaci\u00f3n');
        resume.addEventListener('click', () => openConversation(id));
        unsent.append(resume);
    }
    get('draft-section').hidden = !unsent.childElementCount;

}

function renderHistory() {
    renderHistorySaveStatus();
    if (!conversation) renderHistoryList();
    const active = currentEntry();
    get('recent').hidden = !!conversation;
    if (!conversation) get('history-scroll').scrollTop = historyPosition;
    get('conversation-bar').hidden = !conversation;
    get('compose-area').hidden = !conversation;
    showInteraction();
    showLimit();
    renderComposerFileReview();
    get('transcript').hidden = !conversation;
    if (!conversation) get('welcome').hidden = true;
    get('chat-actions').hidden = !active?.records.length && conversation !== turnConversation;
    const conversationTitle = get('conversation-title');
    conversationTitle.textContent = active?.title || uiText('Nueva conversación');
    conversationTitle.dataset.tooltip = conversationTitle.textContent;
    get('archive-chat').querySelector('span').textContent = active?.archived ? uiText('Desarchivar') : uiText('Archivar');
    get('archive-chat').querySelector('use').setAttribute('href', active?.archived ? '#icon-lucide-archive-restore' : '#icon-lucide-archive');
    get('pin-chat').querySelector('span').textContent = active?.pinned ? uiText('Desanclar') : uiText('Anclar');
    get('pin-chat').querySelector('use').setAttribute('href', active?.pinned ? '#icon-lucide-pin-off' : '#icon-lucide-pin');
    input.placeholder = active ? uiText('Pedir cambios de seguimiento') : uiText('¿Qué quieres hacer?');
    renderFollowUps();
    updateControls();
}

function renderHistorySaveStatus() {
    const status = get('history-save-status');
    const failed = !!historyError || historySaveFailed || sessionSaveFailed || historyIndexFailed;
    status.dataset.error = String(failed);
    status.textContent = uiText(historyError ? 'Error al cargar el historial' :
        historySaveFailed || sessionSaveFailed ? 'Error al guardar' :
        historyIndexFailed ? 'Error en el historial global' :
        historyLoading ? 'Cargando historial…' : historySaving ? 'Guardando historial…' :
        historyPersistent ? 'Historial activado' : 'Historial desactivado');
}

function relativeDate(timestamp) {
    if (!Number.isFinite(timestamp) || timestamp <= 0 || timestamp > 8640000000000000) return '';
    const elapsed = Date.now() - timestamp;
    if (elapsed > 24 * 60 * 60 * 1000) {
        return historyFormatters().day.format(timestamp);
    }
    const minutes = Math.max(0, Math.floor(elapsed / 60000));
    const format = historyFormatters().relative;
    if (minutes === 0) return uiText('Ahora');
    if (minutes < 60) return format.format(-minutes, 'minute');
    return format.format(-Math.floor(minutes / 60), 'hour');
}

function openStart() { openConversation(undefined); }
function newConversation() {
    openConversation(crypto.randomUUID());
    if (connected && activeProvider === 'copilot') {
        vscode.postMessage({ type: 'prepare-session', permissionMode: selectedPermission() });
    }
}

get('new').addEventListener('click', newConversation);
get('first-conversation').addEventListener('click', newConversation);
get('back').addEventListener('click', openStart);
window.addEventListener('keydown', event => {
    if (!event.altKey || event.key !== 'ArrowLeft' || !conversation || submitting || readingImages) return;
    event.preventDefault();
    openStart();
});
let globalHistoryRevision = 0;
let globalHistoryTimer;

function loadGlobalHistory(delay = 0) {
    clearTimeout(globalHistoryTimer);
    const revision = ++globalHistoryRevision;
    const request = () => vscode.postMessage({ type: 'global-history-list', revision,
        query: get('history-search').value, ...historyDateRange() });
    if (delay) globalHistoryTimer = setTimeout(request, delay);
    else request();
}

function updateArchivedHistoryStatus() {
    get('archived-history-empty').hidden = !!(get('archived-project-history').childElementCount ||
        get('archived-global-history').childElementCount);
}

function renderGlobalHistoryCards(history, entries) {
    history.replaceChildren();
    for (const entry of entries) {
        const row = document.createElement('div');
        row.className = 'history-item';
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'quiet history-open';
        const title = document.createElement('strong');
        appendProse(title, entry.title, false);
        title.dataset.tooltip = title.textContent.trim();
        const meta = document.createElement('span');
        meta.className = 'history-meta';
        historyProvider(meta, entry.provider, entry.providerName, entry.originProviderName);
        appendHistoryDate(meta, entry.updatedAt);
        if (entry.archived) appendHistoryBadge(meta, uiText('Archivada'), 'archived', 'archive');
        const workspace = document.createElement('span');
        workspace.className = 'history-workspace';
        workspace.textContent = entry.workspace.name;
        workspace.dataset.tooltip = entry.workspace.name;
        meta.append(workspace);
        button.append(title, meta);
        if (typeof entry.preview === 'string') {
            const snippet = historySnippet(entry.preview);
            if (snippet) {
                const preview = document.createElement('span');
                preview.className = 'history-preview';
                appendProse(preview, snippet, false);
                button.append(preview);
            }
        }
        button.addEventListener('click', () => vscode.postMessage({
            type: 'global-history-select', workspace: entry.workspace.uri, id: entry.id,
        }));
        row.append(button);
        history.append(row);
    }
}

function renderVisibleGlobalCards() {
    const history = get('global-history');
    renderGlobalHistoryCards(history, historyExpanded(history) ? globalCards : globalCards.slice(0, globalLimit));
    updateHistoryExpansion(history, globalCards.length, globalLimit);
}

function renderGlobalHistory({ entries = [], archivedEntries = [], error }) {
    globalCards = entries;
    renderVisibleGlobalCards();
    renderGlobalHistoryCards(get('archived-global-history'), archivedEntries);
    updateArchivedHistoryStatus();
    const status = get('global-history-status');
    status.hidden = !!entries.length;
    const { from, until } = historyDateRange();
    status.textContent = error || uiText(get('history-search').value.trim() || from !== undefined || until !== undefined
        ? 'No hay conversaciones con estos filtros.' : 'No hay chats guardados en otros espacios de trabajo.');
}

window.addEventListener('focus', () => {
    if (!get('recent').hidden) loadGlobalHistory();
});

function refreshHistoryFilters(delay = 0) {
    get('history-scroll').scrollTop = 0;
    renderHistory();
    loadGlobalHistory(delay);
}
function clearHistorySearch() {
    const search = get('history-search');
    search.value = '';
    refreshHistoryFilters();
    search.focus();
}
get('history-search').addEventListener('input', () => refreshHistoryFilters(150));
const historyDateFrom = get('history-date-from');
const historyDateTo = get('history-date-to');
const historyDateDialog = get('history-date-dialog');
const historyDateFilter = get('history-date-filter');
function updateHistoryDateBounds() {
    historyDateFrom.max = historyDateTo.value;
    historyDateTo.min = historyDateFrom.value;
}
historyDateFilter.addEventListener('click', () => {
    historyDateFrom.value = historyDates.from;
    historyDateTo.value = historyDates.to;
    updateHistoryDateBounds();
    historyDateDialog.showModal();
});
get('history-date-close').addEventListener('click', () => historyDateDialog.close());
historyDateDialog.addEventListener('close', () => historyDateFilter.focus());
get('history-date-form').addEventListener('input', updateHistoryDateBounds);
get('history-date-form').addEventListener('submit', event => {
    event.preventDefault();
    historyDates = { from: historyDateFrom.value, to: historyDateTo.value };
    historyDateDialog.close();
    refreshHistoryFilters();
});
get('clear-history-dates').addEventListener('click', () => {
    historyDateFrom.value = historyDateTo.value = '';
    updateHistoryDateBounds();
    historyDateFrom.focus();
});
get('global-history-search').addEventListener('click', () => vscode.postMessage({ type: 'global-history-search' }));
get('history-search').addEventListener('keydown', event => {
    if (event.key !== 'Escape' || !event.currentTarget.value) return;
    event.preventDefault();
    clearHistorySearch();
});
get('clear-history-search').addEventListener('click', clearHistorySearch);
get('editor-selection').addEventListener('click', () => {
    attachMenu.hidePopover();
    vscode.postMessage({ type: 'selection', conversation });
});
get('retry-history-save').addEventListener('click', saveHistory);
function loadProviderHistory() {
    if (!(capabilities.nativeHistory ?? (activeProvider === 'codex')) || requestedProviderHistory) return;
    requestedProviderHistory = true;
    providerHistoryLoading = true;
    providerHistoryFailed = false;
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
        provider: entry.provider, title: entry.title.slice(0, 72) + uiText(' (copia)'), instructions: entry.instructions,
        records: entry.records.map(record => ({ ...record, id: crypto.randomUUID() })),
    };
    updateConversation(copy);
    conversations.set(id, copy);
    saveHistory();
    openWithConversationProvider(id);
}
get('duplicate-chat').addEventListener('click', () => duplicateConversation(conversation));
get('export-chat').addEventListener('click', () => exportMarkdown(conversation));
get('export-json').addEventListener('click', () => exportJson(conversation));

function exportMarkdown(id) {
    const entry = conversations.get(id);
    get('chat-actions').open = false;
    vscode.postMessage({ type: 'export', text: '# ' + entry.title + '\n\n' + entry.records.map(describeRecord).join('\n\n') });
}

function exportJson(id) {
    const { runtimeId, resumeId, records, ...entry } = conversations.get(id);
    get('chat-actions').open = false;
    vscode.postMessage({ type: 'export', format: 'json', text: JSON.stringify({
        ...entry,
        id,
        records: records.map(({ images, context, ...record }) => record),
    }, null, 2) });
}

function showTurnResult() {
    const result = turnResults.get(conversation);
    get('retry').hidden = !result;
    showError(result?.error || '', result?.error ? 'Error en el turno' : 'Aviso');
}

get('retry').addEventListener('click', () => {
    const result = turnResults.get(conversation);
    if (!result?.submission || get('retry').disabled || busy || submitting) return;
    if (result.unconfirmed) {
        showError('Comprueba que el turno anterior haya terminado antes de volver a enviar el mensaje.');
        return;
    }
    if (result.submission.missingAttachments) {
        showError('Vuelve a adjuntar los archivos antes de reenviar este mensaje.');
        return;
    }
    if (sendingLimit()) return;
    const { index, awaitingStop, ...submission } = result.submission;
    startSubmission(conversation, { ...submission, followUp: uiText('Reintento') });
});

get('retry-connection').addEventListener('click', () => {
    if (!submitting || retryingConnection || turnConversation !== conversation) return;
    retryingConnection = true;
    get('retry-connection').disabled = true;
    vscode.postMessage({ type: 'cancel-pending-send' });
});

function selectedModel(value = model.value) {
    return models.find(entry => entry.model === value) ??
        models.find(entry => !value && entry.isDefault);
}

function modelAllowsImages(value = model.value) {
    if (value === automaticModelValue) {
        return capabilities.images !== false && (!models.length || models.some(entry =>
            entry.capabilities?.images ?? (!entry.inputModalities?.length || entry.inputModalities.includes('image'))));
    }
    const selected = selectedModel(value);
    const supported = selected?.capabilities?.images ?? capabilities.images;
    if (typeof supported === 'boolean') return supported;
    const modalities = selected?.inputModalities;
    return !Array.isArray(modalities) || !modalities.length || modalities.includes('image');
}

function effortLabels() {
    return new Map([
        ['minimal', uiText('Mínimo')], ['low', uiText('Bajo')], ['medium', uiText('Medio')],
        ['high', uiText('Alto')], ['xhigh', uiText('Muy alto')], ['max', uiText('Máximo')],
    ]);
}

function updateEfforts() {
    const selected = selectedModel();
    const defaultEffort = selected?.defaultReasoningEffort;
    const options = [new Option(defaultEffort ? uiText('Predeterminado · ') + (effortLabels().get(defaultEffort) ?? defaultEffort) : uiText('Predeterminado'), '')];
    for (const entry of selected?.supportedReasoningEfforts ?? []) {
        const value = entry.reasoningEffort;
        options.push(new Option(effortLabels().get(value) ?? (entry.label || value), value));
    }
    effort.replaceChildren(...options);
    effort.hidden = options.length === 1;
    get('effort-label').hidden = effort.hidden;
    effort.dataset.tooltip = uiText('Esfuerzo de razonamiento');
    get('attach-files').dataset.tooltip = modelAllowsImages() ? uiText('Adjuntar archivos e imágenes') : uiText('Este modelo o sesión solo admite adjuntos de texto');
    get('attach').dataset.tooltip = get('attach-files').dataset.tooltip;
    model.dataset.tooltip = model.selectedOptions[0]?.textContent || uiText('Modelo');
    updateControls();
}

function renderModelOptions() {
    const defaultModel = models.find(entry => entry.isDefault);
    model.replaceChildren(
        new Option(uiText('Automático'), automaticModelValue),
        ...models.filter(entry => entry.model !== 'auto').map(entry => {
            const label = entry.displayName || entry.model;
            return new Option(entry === defaultModel ? label + uiText(' (selección explícita)') : label, entry.model);
        }),
    );
}

function restoreEffort(value) {
    const selected = selectedModel();
    if (value && activeProvider === 'copilot' && selected && !selected.isDefault &&
        selected.supportedReasoningEfforts === undefined) {
        effort.add(new Option((effortLabels().get(value) ?? value) + uiText(' (por verificar)'), value));
        effort.hidden = get('effort-label').hidden = false;
        effort.disabled = model.disabled;
    }
    if ([...effort.options].some(option => option.value === value)) effort.value = value;
}

function updateModelPicker() {
    const selected = selectedModel();
    const resolved = busy && conversation === turnConversation && previousSubmission?.model === automaticModelValue &&
        typeof turnModel === 'string' && !['auto', 'default', '@auto'].includes(turnModel) && turnModel;
    const activeModel = resolved && selectedModel(resolved);
    const activeEffort = activeModel?.defaultReasoningEffort;
    const activeLevel = effortLabels().get(activeEffort) ?? (activeEffort || uiText('Predeterminado'));
    const automatic = resolved ? `Auto ( ${activeModel?.displayName || resolved} ${activeLevel} )` : uiText('Automático');
    const name = model.value === automaticModelValue ? automatic : selected?.displayName || selected?.model || uiText('Modelo');
    const defaultEffort = selected?.defaultReasoningEffort;
    const level = model.value === automaticModelValue ? undefined : effort.value ? effort.selectedOptions[0]?.textContent : effortLabels().get(defaultEffort) ?? defaultEffort;
    const value = [name, level].filter(Boolean).join(' \u00b7 ');
    get('model-picker-name').textContent = name;
    const effortSummary = get('model-picker-effort');
    effortSummary.textContent = level || '';
    effortSummary.hidden = !level;
    const label = busy ? uiText('Modelo y esfuerzo del pr\u00f3ximo mensaje') : uiText('Cambiar modelo y esfuerzo');
    modelPicker.dataset.tooltip = label + ': ' + value;
    modelPicker.setAttribute('aria-label', modelPicker.dataset.tooltip);
}

function saveModelPreference() {
    if (!activeProvider || !models.length) return;
    const preference = { model: model.value, effort: effort.value };
    modelPreferences.set(activeProvider, preference);
    vscode.postMessage({ type: 'save-model-preference', provider: activeProvider, ...preference });
}

model.addEventListener('change', () => {
    updateEfforts();
    saveModelPreference();
});
get('model-provider').addEventListener('click', () => {
    modelMenu.hidePopover();
    setup.click();
    switchSettingsTab(settingsTabs[0]);
    provider.focus();
});
effort.addEventListener('change', () => {
    updateModelPicker();
    saveModelPreference();
});
function selectedPermission(id = conversation) {
    return conversationPermissions.get(id) ?? defaultApprovals?.[activeProvider] ??
        (activeProvider === 'codex' ? 'manual' : 'default');
}

function renderPermissions() {
    const profile = providerPermissions()[permissionProvider];
    if (!profile) return;
    const mode = selectedPermission();
    permissionsLabel.textContent = uiText('Permisos');
    permissionOptions.replaceChildren();
    for (const [id, iconName, label, description] of profile.options) {
        const option = document.createElement('button');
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
        option.type = 'button';
        option.dataset.tooltip = description;
        option.classList.add('quiet');
        option.setAttribute('aria-pressed', String(id === mode));
        option.append(check);
        if (id === mode) permissionsLabel.textContent = label;
        option.addEventListener('click', () => {
            if (permissions.disabled) return;
            conversationPermissions.set(conversation, id);
            permissionsPanel.hidePopover();
            renderPermissions();
            renderWorkPlan();
            permissions.focus();
        });
        permissionOptions.append(option);
    }
    permissions.dataset.tooltip = uiText('Cambiar el modo de aprobación: ') + permissionsLabel.textContent;
}

function showProviderPermissions(id, name, connected, relocalize = false) {
    const slot = get(connected ? 'composer-permissions' : 'standalone-permissions');
    if (!relocalize && permissionProvider === id && permissionsControl.parentElement === slot) return;
    if (!relocalize) permissionsPanel.hidePopover();
    permissionProvider = id;
    const profile = providerPermissions()[id];
    get('permissions-title').textContent = uiText('Permisos de ') + name;
    get('permissions-docs').href = profile.docs;
    const note = get('permissions-note');
    note.hidden = false;
    note.textContent = uiText('El modo se aplica a los próximos mensajes que envíes o pongas en cola.');
    permissionsControl.hidden = id === 'codex' && !connected;
    if (permissionsControl.parentElement !== slot) slot.append(permissionsControl);
    renderPermissions();
}

initCommands();
input.addEventListener('input', () => {
    promptHistory = undefined;
    updateControls();
});
input.addEventListener('keydown', event => {
    if (event.defaultPrevented || event.isComposing || event.keyCode === 229) return;
    if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
        if (input.disabled || input.readOnly || input.selectionStart !== input.selectionEnd ||
            event.shiftKey || event.altKey || event.ctrlKey || event.metaKey ||
            get('command-menu').matches(':popover-open')) return;
        const older = event.key === 'ArrowUp';
        const caret = input.selectionStart;
        if (!promptHistory) {
            if (!older || input.value.slice(0, caret).includes('\n')) return;
            const messages = currentEntry()?.records
                .filter(record => record.role === 'user' && record.text?.trim())
                .map(record => record.text);
            if (!messages?.length) return;
            promptHistory = { messages, index: messages.length, draft: input.value, caret };
        }
        event.preventDefault();
        const history = promptHistory;
        history.index = Math.max(0, history.index + (older ? -1 : 1));
        const restoring = history.index === history.messages.length;
        input.value = restoring ? history.draft : history.messages[history.index];
        const position = restoring ? history.caret : input.value.length;
        input.setSelectionRange(position, position);
        input.dispatchEvent(new Event('input', { bubbles: true }));
        if (!restoring) promptHistory = history;
        return;
    }
    if (event.key !== 'Enter' || event.shiftKey) return;
    event.preventDefault();
    form.requestSubmit();
});
// Build the same suffix without formatting earlier turns that cannot fit.
function submissionHistory(entry) {
    if (!entry) return '';
    const limit = 94000;
    const parts = [];
    let length = 0;
    const start = entry.contextStart ?? 0;
    for (let i = entry.records.length - 1; i >= start && length < limit; i--) {
        const record = entry.records[i];
        if (record.role === 'tool') continue;
        const text = describeRecord(record);
        if (parts.length) length += 2;
        parts.push(text.slice(-limit));
        length += text.length;
    }
    if (length < limit && entry.digest) parts.push(entry.digest.slice(-limit));
    return parts.reverse().join('\n\n').slice(-limit);
}

function startSubmission(id, submission) {
    finishedConversation = undefined;
    submitting = true;
    turnConversation = id;
    turnResults.delete(id);
    previousSubmission = submission;
    delete previousSubmission.engineReceived;
    delete previousSubmission.hasPlan;
    // Keep unconfirmed content out of history and reuse the same bubble on retry.
    if (!pendingMessage) {
        pendingMessage = addMessage('You', submission.text, submission.attachments.map(item => item.url),
            conversation === id ? transcript : document.createDocumentFragment());
        if (submission.pairs) renderInteraction(pendingMessage.body, submission.pairs);
        pendingMessage.sentAt = Date.now();
        appendFileChips(pendingMessage, submission.files.map(file => file.name));
    }
    if (conversation === id) {
        get('welcome').hidden = true;
        scrollTranscriptToEnd();
    }
    get('retry-connection').disabled = false;
    flushRecovery();
    const entry = conversations.get(id);
    const firstSend = !entry?.storedThreadId && !entry?.records.some(record => record.role === 'user');
    const connectingNotice = firstSend ? uiText('Conectando con ') + activeName + '...' : '';
    if (id === conversation) {
        showError(connectingNotice);
        get('retry').hidden = true;
    }
    connectionTimer = setTimeout(() => {
        if (!submitting || previousSubmission !== submission || id !== conversation) return;
        if (connectingNotice && chatErrorSource === connectingNotice) showError('');
        get('connection-alert').hidden = false;
    }, 5000);
    updateControls();
    const prior = submissionHistory(entry);
    vscode.postMessage({
        type: 'send',
        conversation: entry?.runtimeId ?? id,
        historyId: id,
        storedThreadId: entry?.storedThreadId,
        resumeId: capabilities.resume === false ? undefined : entry?.resumeId,
        text: submission.text,
        planContext: !!submission.planContext,
        context: [submission.planContext, ...submission.files.map(file => '[' + file.name + ']\n' + file.text)]
            .filter(Boolean).join('\n\n'),
        prior: prior && 'Historial anterior de la conversación:\n' + prior,
        instructions: entry?.instructions,
        images: submission.attachments.map(({ url }) => url),
        model: submission.model,
        effort: submission.effort,
        permissionMode: submission.permissionMode,
    });
}

function submitComposer(action = 'send') {
    if (dictationRequest) return stopDictation(action);
    const button = get(action);
    if (button.hidden || button.disabled) return;
    const steer = action === 'steer';
    const id = conversation;
    const submission = {
        text: input.value, attachments, files: fileContext,
        requestPlan: input.value.startsWith(uiText(planRequest)) || selectedPermission(id) === 'plan',
        model: model.value,
        effort: effort.value, permissionMode: selectedPermission(id),
    };
    promptHistory = undefined;
    input.value = '';
    attachments = [];
    fileContext = [];
    drafts.delete(id);
    if (action !== 'send') {
        const queue = followUps.get(id) ?? { items: [], paused: false };
        followUps.set(id, queue);
        if (!queue.items.some(item => item.editing)) delete queue.collapsed;
        submission.followUp = steer ? uiText('Redirección') : uiText('Instrucción de la cola');
        if (steer && !queue.items.some(item => item.editing)) {
            submission.awaitingStop = true;
            queue.items.unshift(submission);
            requestStop('steer');
        } else {
            if (steer) submission.followUp = uiText('Instrucci\u00f3n de la cola');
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

const deferredReplies = [];
function flushInteractionReplies(finishing = false) {
    if (!finishing && hasLiveQuestions()) return;
    for (const data of deferredReplies.splice(0)) handleChatMessage({ data }, true);
}

function hasLiveQuestions() {
    return [...asyncQuestions.values()].some(request => request.live && request.chat === turnConversation);
}

window.addEventListener('message', handleChatMessage);
function handleChatMessage({ data }, replay = false) {
    if (!replay && (data.type === 'delta' || data.type === 'reply') && hasLiveQuestions()) {
        deferredReplies.push(data);
        return;
    }
    if (data.type === 'done') flushInteractionReplies(true);
    switch (data.type) {
        case 'whisper-setup-ended':
            get('prepare-whisper').disabled = false;
            break;
        case 'microphones':
            selectedMicrophone = data.selected;
            microphoneInput.replaceChildren(new Option(uiText('Predeterminado de Windows'), ''),
                ...data.devices.map(device => new Option(device.name, device.id)));
            if (data.selected && !data.devices.some(device => device.id === data.selected)) {
                microphoneInput.add(new Option(uiText('Micrófono no disponible'), data.selected));
            }
            microphoneInput.value = selectedMicrophone;
            microphoneInput.disabled = false;
            refreshSettingsForm();
            break;
        case 'dictation':
            insertDictation(data);
            break;
        case 'core-update':
            updateCore.setAttribute('aria-busy', String(Boolean(data.busy)));
            updateCore.dataset.tooltip = uiText(data.busy ? 'Actualizando…' : 'Actualizar extensión');
            if (data.available !== undefined) {
                if (!data.available && document.activeElement === updateCore) setup.focus();
                updateCore.hidden = !data.available;
            }
            updateCore.disabled = Boolean(data.busy);
            break;
        case 'interface-language': {
            const preference = data.preference ?? data.language;
            if (languagePreference !== preference) {
                languagePreference = preference;
                languageSetting.value = preference;
                if (settings.open) refreshSettingsForm();
            }
            if (data.language === interfaceLanguage) break;
            setLanguage(data.language);
            quotaNumber = new Intl.NumberFormat(interfaceLanguage, { maximumFractionDigits: 2 });
            durationNumber = new Intl.NumberFormat(interfaceLanguage, { maximumFractionDigits: 1 });
            localizeApprovals();
            renderAccount();
            const quota = accountQuotas.get(appliedProvider);
            if (quota?.active) updateQuotaBadge(quota.windows, quota.recurringAllowed, quota.provider, quota.status);
            if (activeProvider) {
                showProviderPermissions(activeProvider, activeName, connected, true);
                localizeProvider(activeName, accountProfiles.get(activeProvider)?.status);
            }
            const previousModel = model.value;
            const previousEffort = effort.value;
            renderModelOptions();
            model.value = previousModel;
            updateEfforts();
            restoreEffort(previousEffort);
            if (conversation && !transcriptLoad) {
                const top = transcript.scrollTop;
                renderTranscript(null, false);
                transcript.scrollTop = top;
            }
            if (turnActivity) {
                for (const step of turnItems.filter(item => item.role === 'tool')) {
                    renderActivityStep(step, { ...step, detail: step.content });
                }
                updateActivityGroup(turnActivity);
                if (turnStatus.dataset.waiting) {
                    turnStatus.textContent = uiText(turnStatus.dataset.waiting === 'input' ?
                        'Esperando tu respuesta' : 'Requiere aprobación');
                    turnActivity.currentStep.hidden = true;
                    turnActivity.group.hidden = false;
                }
            }
            showError(chatErrorSource, chatErrorTitle);
            renderAttachments();
            renderHistory();
            renderVisibleGlobalCards();
            showInteraction(true);
            document.dispatchEvent(new Event('interface-language'));
            break;
        }
        case 'models': {
            if (data.provider && data.provider !== activeProvider) break;
            capabilities = data.capabilities ?? capabilities;
            const preference = modelPreferences.get(activeProvider) ?? data.preference;
            const previousEffort = preference?.effort ?? effort.value;
            const preferredModel = (preference ? preference.model : model.value) || automaticModelValue;
            models = data.models;
            renderModelOptions();
            if (followUps.get(conversation)?.items.length) renderFollowUps();
            if (models.some(entry => entry.model === preferredModel)) model.value = preferredModel;
            updateEfforts();
            if (model.value === preferredModel && previousEffort) {
                // ACP only reports effort options for the session's current model.
                // Copilot validates the stored value after switching, before sending the prompt.
                restoreEffort(previousEffort);
                updateModelPicker();
            }
            if (data.unavailable) {
                requestedModels = false;
                modelPicker.dataset.tooltip = uiText('No se pudieron consultar los modelos. Actualiza la cuenta en Ajustes.');
            }
            break;
        }
        case 'provider-history':
            if (data.provider !== activeProvider) break;
            providerHistoryLoading = false;
            providerHistoryFailed = !!data.error;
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
                    showError(data.error + uiText(' Vuelve al historial y abre el chat para reintentar.'));
                }
                break;
            }
            entry.records = data.records ?? [];
            entry.nativeLoaded = true;
            if (conversation === id) transcriptLoad?.();
            renderHistory();
            break;
        }
        case 'agent-chosen':
            if (data.switchProvider) {
                if ((conversation && data.source !== conversation) || !canSwitchConversationProvider(data.source)) break;
                pendingProviderConversation = { id: data.source, provider: data.provider, switchProvider: true };
                vscode.postMessage({ type: 'select', provider: data.provider });
                break;
            }
            if (data.source !== conversation || !currentEntry() || busy || submitting || readingImages) break;
            pendingDraft = { provider: data.provider, text: handoffSummary(currentEntry()) };
            vscode.postMessage({ type: 'select', provider: data.provider });
            break;
        case 'history-load':
            historyLoading = false;
            historyError = data.error || '';
            if (historyError) {
                renderHistory();
                startupReady('history-load');
                break;
            }
            historyPersistent = !!data.persistent;
            historyIndexFailed = !!data.indexError;
            saveHistorySetting.checked = historyPersistent;
            {
                const reverted = new Set(data.restored);
                for (const [id, entry] of data.entries ?? []) {
                    if (typeof id !== 'string' || typeof entry?.title !== 'string' || !Array.isArray(entry.records) ||
                        conversations.has(id)) continue;
                    const records = entry.records.filter(record => record && ['user', 'assistant', 'tool'].includes(record.role));
                    const first = records.find(record => Number.isFinite(record.sentAt))?.sentAt;
                    const last = records.findLast(record => Number.isFinite(record.sentAt))?.sentAt;
                    const restored = { ...entry, records: records.map((record, index) => ({ ...record, id: record.id || id + ':' + index })) };
                    if (restored.planCheckpoints) {
                        restored.planCheckpoints = Array.isArray(restored.planCheckpoints)
                            ? restored.planCheckpoints.slice(-5).map(workSteps).filter(steps => steps.length) : [];
                    }
                    if (!validWorkSnapshot(restored.enginePlan)) {
                        delete restored.enginePlan;
                        if (restored.workPlan?.engine) delete restored.workPlan;
                    }
                    if (!Array.isArray(restored.retiredPlans)) delete restored.retiredPlans;
                    if (restored.workPlan) {
                        const steps = workSteps(restored.workPlan.steps);
                        if (!steps.length) delete restored.workPlan;
                        else {
                            restored.workPlan.steps = steps;
                            if (restored.workPlan.state === 'running') restored.workPlan.state = 'paused';
                        }
                    }
                    restored.createdAt ??= first ?? 0;
                    updateConversation(restored, restored.updatedAt ?? last ?? 0);
                    conversations.set(id, restored);
                    const latestRecord = records.at(-1);
                    if (latestRecord?.completion?.unread) {
                        pendingResults.set(id, { id: latestRecord.completion.turn_id });
                        backgroundTurnResults.set(id, uiText((latestRecord.status ?? '').split(' · ')[0]));
                    }
                    let promptIndex;
                    for (const [index, record] of records.entries()) {
                        if (isPrompt(record)) promptIndex = index;
                        if (promptIndex === undefined || !record.changes) continue;
                        const review = reviewKey(id, promptIndex, records[promptIndex].sentAt);
                        for (const change of record.changes) {
                            if (!reverted.has(change.checkpoint?.id)) continue;
                            const paths = restoredReviewFiles.get(review) ?? new Set();
                            paths.add(change.path);
                            restoredReviewFiles.set(review, paths);
                        }
                    }
                }
            }
            restoreSession(data.recovery);
            if (data.worktreeDraft) pendingDraft = data.worktreeDraft;
            openPendingDraft();
            if (historyDirty) saveHistory();
            scheduleRecovery();
            renderHistory();
            startupReady('history-load');
            break;
        case 'session-error':
            sessionSaveFailed = true;
            renderHistorySaveStatus();
            lastRecovery = undefined;
            get('history-save-error').textContent = uiText('No se pudo guardar la sesión. Comprueba el espacio y el tamaño de los adjuntos.');
            showError(get('history-save-error').textContent);
            break;
        case 'session-saved':
            sessionSaveFailed = false;
            renderHistorySaveStatus();
            break;
        case 'plan-save-error':
        case 'history-save-error':
            if (data.type === 'history-save-error' && data.revision !== historyRevision) break;
            historySaving = false;
            historySaveFailed = true;
            renderHistorySaveStatus();
            get('history-save-error').textContent = data.error;
            get('retry-history-save').hidden = false;
            break;
        case 'history-saved':
            if (data.revision !== historyRevision) break;
            historySaving = false;
            historySaveFailed = false;
            historyIndexFailed = !!data.indexError;
            renderHistorySaveStatus();
            get('history-save-error').textContent = historyIndexFailed ? uiText('No se pudo actualizar el índice de este espacio de trabajo.') : '';
            get('retry-history-save').hidden = !historyIndexFailed;
            break;
        case 'global-history-open':
            if (conversations.has(data.id)) openConversation(data.id);
            break;
        case 'global-history-list':
            if (data.revision === globalHistoryRevision) renderGlobalHistory(data);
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
                acknowledgeTurn(data.id, 'click');
                backgroundTurnResults.delete(data.id);
            }
            saveHistory();
            renderHistory();
            break;
        }
        case 'notice':
            if (!data.conversation || data.conversation === conversation) showError(data.text);
            break;
        case 'add-file-context':
            if (!conversation) newConversation();
            if (!conversation) break;
            attachFileContext(data.file);
            input.focus({ preventScroll: true });
            break;
        case 'selection':
            if (data.conversation !== conversation) break;
            if (!submitting) attachFileContext(data);
            break;
        case 'session-id':
            if (data.resolvedModel) {
                turnModel = data.resolvedModel;
                updateModelPicker();
            }
            if (conversations.has(turnConversation)) {
                conversations.get(turnConversation).resumeId = data.id;
                saveHistory();
            }
            break;
        case 'usage':
            turnUsage = data;
            if (contextReading(data) && conversations.has(turnConversation)) {
                conversations.get(turnConversation).windowUsage = contextReading(data);
                updateContext();
            }
            break;
        case 'interaction-reply':
            appendInteractionReply(data.pairs);
            break;
        case 'sent': {
            if (!submitting || !turnConversation || !previousSubmission) break;
            turnModel = data.resolvedModel;
            clearTimeout(connectionTimer);
            get('connection-alert').hidden = true;
            retryingConnection = false;
            const id = turnConversation;
            const visible = conversation === id;
            submitting = false;
            busy = true;
            updateModelPicker();
            if (visible) showError('');
            replies.clear();
            activities.clear();
            turnItems.length = 0;
            if (!conversations.has(id)) {
                conversations.set(id, {
                    title: data.text.slice(0, 80) || uiText('Conversación con adjuntos'),
                    provider: activeProvider,
                    records: [],
                });
            }
            const entry = conversations.get(id);
            if (data.resumeId) entry.resumeId = data.resumeId;
            if (previousSubmission.runPlan || previousSubmission.requestPlan) checkpointPlan(entry);
            if (previousSubmission.runPlan && entry.workPlan) {
                delete entry.workPlan.failed;
                entry.workPlan.state = 'running';
            }
            if (previousSubmission.requestPlan && entry.workPlan) {
                previousSubmission.priorPlan = entry.workPlan;
                delete entry.workPlan;
            }
            if (visible) {
                const current = transcript.querySelector('[data-latest-plan]');
                const saved = entry.records.at(-1)?.planCard;
                const archived = current && saved && historicalPlan(saved);
                if (archived) current.replaceWith(archived);
                else current?.remove();
            }
            previousSubmission.index = entry.records.length;
            const userRecord = {
                id: crypto.randomUUID(), role: 'user', text: data.text, images: data.images, context: previousSubmission.files,
                fileNames: previousSubmission.files.map(file => file.name), sentAt: pendingMessage?.sentAt ?? Date.now(),
            };
            if (previousSubmission.pairs) userRecord.pairs = previousSubmission.pairs;
            entry.records.push(userRecord);
            updateConversation(entry, userRecord.sentAt);
            saveHistory();
            if (visible) {
                const previousReview = transcript.querySelector('.turn-review:not(.historical-file-review)');
                if (previousReview) previousReview.dispatchEvent(new Event('review-archive'));
                addRecord(userRecord, previousSubmission.index, pendingMessage?.article.parentNode === transcript ? pendingMessage : undefined);
                get('welcome').hidden = true;
            }
            turnUsage = undefined;
            pendingMessage = undefined;
            activeTurnId = userRecord.id;
            pendingResults.delete(id);
            turnEvent('turn.started', { queued_remaining: followUps.get(id)?.items.length ?? 0 });
            turnStarted = performance.now();
            turnStream = document.createElement('div');
            if (visible) transcript.append(turnStream);
            turnActivity = createTurnActivity(turnStream, true);
            turnStatus = turnActivity.status;
            if (visible) renderWorkPlan();
            backgroundTurnResults.delete(id);
            if (previousSubmission.queueTotal) {
                turnStatus.textContent = uiText('Iniciando mensaje de la cola') + ' · 1 ' + uiText('de') + ' ' + previousSubmission.queueTotal;
            }
            if (previousSubmission.followUp) {
                const step = { role: 'tool', ...addActivityStep(turnActivity), label: previousSubmission.followUp,
                    kind: 'follow-up', status: 'completed', content: uiText('Se inició un turno nuevo al cerrar el anterior.') };
                renderActivityStep(step, { ...step, detail: step.content });
                turnItems.push(step);
                if (!previousSubmission.queueTotal) updateActivityGroup(turnActivity);
            }
            if (visible && lastResult.hidden) scrollTranscriptToEnd();
            flushRecovery();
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
            activity.label = data.label || activity.label || uiText('Herramienta');
            activity.kind = data.kind || activity.kind;
            activity.heading = data.heading || activity.heading;
            turnEvent('turn.progress', { step_label: activity.label, tool_summary: activity.heading || activity.kind || '' });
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
            if (waiting) turnStatus.textContent = waiting;
            if (activity.changes && conversation === turnConversation) renderComposerFileReview();
            if (follow) transcript.scrollTop = transcript.scrollHeight;
            break;
        }
        case 'focus-turn':
            if (conversation === data.thread_id) revealTurn(data.turn_id);
            else if (conversations.has(data.thread_id)) openConversation(data.thread_id, false, data.turn_id);
            break;
        case 'turn-waiting':
            if (turnStatus) {
                const alreadyWaiting = !!turnStatus.dataset.waiting;
                turnActivity.approvalScope.textContent = data.waiting ? data.scope || '' : '';
                turnActivity.approvalScope.hidden = !turnActivity.approvalScope.textContent;
                if (data.waiting) {
                    turnStatus.dataset.waiting = data.kind || 'approval';
                    turnActivity.currentStep.hidden = true;
                    turnActivity.group.hidden = false;
                }
                else {
                    delete turnStatus.dataset.waiting;
                }
                if (data.waiting) turnStatus.textContent =
                    data.kind === 'input' ? uiText('Esperando tu respuesta') : uiText('Requiere aprobación');
                else updateActivityGroup(turnActivity);
                if (data.waiting && !alreadyWaiting) {
                    reportTurn(data.kind === 'input' ? 'needs_input' : 'needs_approval', performance.now() - turnStarted, true);
                } else if (!data.waiting && pendingResults.get(turnConversation)?.waiting) {
                    acknowledgeTurn(turnConversation, 'click');
                }
                renderHistory();
            }
            break;
        case 'web-link-preview': {
            if (!tooltipLink?.isConnected || !previewId || data.id !== previewId) break;
            if (data.preview) {
                if (linkPreviews.size >= 24) linkPreviews.delete(linkPreviews.keys().next().value);
                linkPreviews.set(tooltipLink.href, data.preview);
                if (!linkTooltip.contains(document.activeElement)) renderWebLinkPreview(tooltipLink, data.preview);
            }
            break;
        }
        case 'image-preview': {
            const preview = artifactPreviews.get(data.id);
            artifactPreviews.delete(data.id);
            if (!preview?.figure.isConnected) break;
            const failed = () => {
                const retry = document.createElement('button');
                retry.type = 'button';
                retry.className = 'quiet';
                retry.textContent = uiText('Reintentar vista previa');
                retry.addEventListener('click', () => {
                    preview.status.textContent = preview.label || uiText('Vista previa de imagen');
                    requestImageArtifact(preview);
                });
                preview.status.replaceChildren((preview.label || uiText('Imagen')) + uiText(' \u00b7 Vista previa no disponible. '), retry);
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
                image.alt = preview.label || uiText('Imagen generada');
                const trigger = zoomableImage(image);
                image.addEventListener('load', () => {
                    preview.status.hidden = true;
                    if (preview.details) preview.details.open = false;
                }, { once: true });
                image.addEventListener('error', () => { trigger.remove(); failed(); }, { once: true });
                preview.figure.prepend(trigger);
                image.src = data.url;
            } else failed();
            break;
        }
        case 'work-plan': {
            const entry = conversations.get(turnConversation);
            if (!busy || !entry) break;
            if (data.version !== undefined || data.planId !== undefined) {
                if (!receiveWorkSnapshot(entry, data)) break;
                previousSubmission.engineReceived = true;
            } else {
                if (previousSubmission.engineReceived || (previousSubmission.runPlan && entry.workPlan?.engine) || planStopping()) break;
                const steps = workSteps(data.steps);
                if (!steps.length) break;
                if (entry.workPlan?.state !== 'running') checkpointPlan(entry);
                entry.workPlan = { steps, state: 'running' };
            }
            previousSubmission.hasPlan = true;
            if (turnConversation === conversation) renderWorkPlan();
            saveHistory();
            break;
        }
        case 'delta':
        case 'reply': {
            if (!turnStream) break;
            const follow = data.type === 'reply' && conversation === turnConversation &&
                transcript.scrollHeight - transcript.scrollTop - transcript.clientHeight < 48;
            if (!replies.has(data.item)) {
                const reply = { ...addMessage(activeName, '', [], turnStream), role: 'assistant' };
                replies.set(data.item, reply);
                turnItems.push(reply);
            }
            const reply = replies.get(data.item);
            scheduleRecovery();
            reply.text = data.type === 'delta' ? reply.text + data.text : data.text;
            if (data.type === 'reply') {
                cancelAnimationFrame(reply.renderFrame);
                reply.renderFrame = undefined;
                finalizeStreamingReply(reply);
                if (follow) transcript.scrollTop = transcript.scrollHeight;
            } else if (reply.renderFrame === undefined) {
                reply.renderFrame = requestAnimationFrame(() => {
                    reply.renderFrame = undefined;
                    if (replies.get(data.item) !== reply) return;
                    const keepAtEnd = conversation === turnConversation &&
                        transcript.scrollHeight - transcript.scrollTop - transcript.clientHeight < 48;
                    updateStreamingReply(reply.body, reply.text);
                    refreshFileReferences(turnStream);
                    if (keepAtEnd) transcript.scrollTop = transcript.scrollHeight;
                });
            }
            break;
        }
        case 'done': {
            if (!turnConversation) break;
            clearTimeout(connectionTimer);
            get('connection-alert').hidden = true;
            const retry = retryingConnection && data.pendingSendCancelled;
            retryingConnection = false;
            if (retry) {
                startSubmission(turnConversation, previousSubmission);
                break;
            }
            const follow = transcript.scrollHeight - transcript.scrollTop - transcript.clientHeight < 48;
            const scrollTop = transcript.scrollTop;
            if (pendingMessage) {
                pendingMessage.article.remove();
                pendingMessage = undefined;
                if (conversation === turnConversation) get('welcome').hidden = !!transcript.childElementCount;
            }
            const finished = turnConversation;
            recordLimit(data, finished);
            const visible = conversation === finished;
            const entry = conversations.get(finished);
            const latestState = turnActivity && {
                open: turnActivity.group.open,
                categories: new Map([...turnActivity.categories].map(([kind, category]) => [kind, category.node.open])),
                rows: turnActivity.rows.map(row => {
                    const step = row.querySelector('details');
                    return { open: step.open, full: step.querySelector('details')?.open };
                }),
            };
            const warning = data.error || data.interrupted || data.limit || data.truncated || data.parallelWork ||
                data.cancellationUnconfirmed || turnItems.some(item => ['failed', 'declined', 'interrupted'].includes(item.status));
            const outcome = data.interrupted ? 'Cancelado' : data.error ? 'Error' : data.truncated ? 'Truncado' :
                data.parallelWork ? 'Turno principal cerrado · Subagentes en curso según el último estado' : warning ? 'Completado con avisos' : 'Completado';
            const elapsed = turnStatus ? data.durationMs ?? (performance.now() - turnStarted) : undefined;
            const completedReplies = new Map();
            const duration = elapsed !== undefined ? ' \u00b7 ' + turnDuration(elapsed) : '';
            const result = uiText(completionLabel(outcome)) + duration;
            const completion = turnStatus && reportTurn(warning ? 'warn' : 'ok', elapsed, follow, outcome,
                !!(data.interrupted || data.cancellationUnconfirmed || data.parallelWork || data.truncated));
            if (completion?.unread) backgroundTurnResults.set(finished, result);
            if (visible && !follow && completion) {
                lastResult.textContent = uiText('Ver último resumen');
                lastResult.hidden = false;
            }
            if (turnStatus && entry) {
                for (const item of turnItems) {
                    if (item.role === 'tool') {
                        for (const change of item.changes ?? []) {
                            if (data.snapshots?.[change.key]) change.checkpoint = data.snapshots[change.key];
                        }
                        const status = ['inProgress', 'in_progress', 'pending'].includes(item.status) ?
                            (data.interrupted ? 'interrupted' : 'unconfirmed') : item.status;
                        entry.records.push({ role: 'tool', label: item.label, detail: item.content, status,
                            kind: item.kind, heading: item.heading, changes: item.changes,
                            exitCode: item.exitCode, durationMs: item.durationMs, outputTruncated: item.outputTruncated });
                    } else if (item.role === 'user') {
                        entry.records.push(item);
                    } else if (item.text) {
                        const record = {
                            id: crypto.randomUUID(), role: 'assistant', provider: entry.provider, text: item.text,
                            interrupted: !!data.interrupted || !!data.error || !!data.truncated,
                        };
                        entry.records.push(record);
                        if (visible) completedReplies.set(record, item);
                    }
                }
                const meta = [];
                if (Number.isFinite(turnUsage?.input)) meta.push(turnUsage.input + uiText(' tokens de entrada'));
                if (Number.isFinite(turnUsage?.output)) meta.push(turnUsage.output + uiText(' tokens de salida'));
                if (Number.isFinite(turnUsage?.used) && Number.isFinite(turnUsage?.size)) {
                    meta.push(turnUsage.used + uiText(' de ') + turnUsage.size + uiText(' tokens de contexto'));
                }
                if (Number.isFinite(turnUsage?.cost)) meta.push('USD ' + turnUsage.cost.toFixed(4));
                if (data.limit) meta.push({ context: uiText('Contexto lleno'), quota: uiText('Cuota agotada'), rate: uiText('Límite temporal') }[data.limit.kind]);
                else if (data.error) meta.push(data.error);
                if (data.truncated) meta.push(uiText('L\u00edmite de generaci\u00f3n alcanzado'));
                entry.records.push({ role: 'tool', label: 'Estado del turno', status: outcome + duration, durationMs: elapsed, completion, detail: meta.join('\n') });
                finishWorkPlan(entry, warning, finished);
                if (entry.workPlan && (previousSubmission?.hasPlan || previousSubmission?.runPlan ||
                    (previousSubmission?.requestPlan && entry.workPlan !== previousSubmission.priorPlan))) {
                    if (data.error && entry.workPlan.state !== 'done') entry.workPlan.failed = true;
                    entry.records.at(-1).planCard = snapshotTurnPlan(entry);
                    delete entry.planDraft;
                }
                updateConversation(entry);
                saveHistory();
            }
            if (previousSubmission && (data.error || data.limit || data.interrupted || data.truncated)) {
                turnResults.set(finished, {
                    submission: previousSubmission,
                    unconfirmed: !!(data.cancellationUnconfirmed || data.parallelWork),
                    status: result,
                    error: data.limit ? '' : data.error || (data.truncated ? uiText('Se alcanz\u00f3 el l\u00edmite de generaci\u00f3n.') : ''),
                });
            }
            const pending = followUps.get(finished);
            if (!data.error && !data.interrupted && !data.truncated && !data.limit &&
                !data.parallelWork && !pending?.items.length && turnItems.at(-1)?.role === 'assistant') {
                offerTextQuestion(finished, turnItems.at(-1).text);
            }
            turnModel = undefined;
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
            updateModelPicker();
            if (visible) {
                if (entry) renderTranscript(latestState, follow, completedReplies);
                showTurnResult();
            } else {
                transcriptPositions.delete(finished);
            }
            flushRecovery();
            if (visible) renderWorkPlan();
            if (editAfterPause === finished) {
                editAfterPause = undefined;
                if (visible && !data.cancellationUnconfirmed && !data.parallelWork) editWorkPlan();
            }
            finishedConversation = finished;
            dispatchFollowUp(finished);
            renderHistory();
            if (visible && follow && !submitting && !document.querySelector('dialog[open]') &&
                !document.activeElement.closest('input, textarea, select, [popover], #interaction-card')) {
                input.focus({ preventScroll: true });
            }
            if (visible && follow) scrollTranscriptToEnd();
            else if (visible) transcript.scrollTop = scrollTop;
            break;
        }
        case 'turn-file-review-result': {
            if (typeof data.reviewId !== 'string') break;
            const feedback = get('composer-file-feedback');
            const restoreFocus = document.activeElement === feedback;
            if (['revert', 'file-revert', 'redo', 'file-redo'].includes(data.action) && pendingRevert?.id === data.reviewId) {
                pendingRevert = undefined;
            }
            if (data.error || data.notice) reviewFeedback.set(data.reviewId, {
                text: data.error || data.notice, error: !!data.error,
            });
            if (Array.isArray(data.paths)) {
                const restored = restoredReviewFiles.get(data.reviewId) ?? new Set();
                for (const path of data.paths) {
                    if (data.action.endsWith('redo')) restored.delete(path);
                    else restored.add(path);
                }
                restoredReviewFiles.set(data.reviewId, restored);
                saveHistory();
            }
            renderComposerFileReview(data.reviewId);
            if (restoreFocus && (feedback.hidden || fileReview.hidden)) {
                const revert = get('composer-file-revert');
                (revert.disabled ? get('composer-file-toggle') : revert).focus({ preventScroll: true });
            }
            break;
        }
        case 'account-profile': {
            capabilities = data.capabilities ?? {};
            connected = data.status === 'connected' || (data.provider === 'copilot' && data.status === 'manual');
            input.disabled = !connected;
            get('login-required').hidden = connected || data.status === 'loading';
            if (activeProvider !== data.provider) {
                requestedModels = false;
                requestedProviderHistory = false;
                models = [];
                model.replaceChildren(new Option(uiText('Automático'), automaticModelValue));
                updateEfforts();
                openStart();
                activeProvider = data.provider;
                get('history-search').value = '';
                get('archived-history-section').open = false;
                historyPosition = 0;
                get('history-scroll').scrollTop = 0;
                loadGlobalHistory();
                activeName = data.name;
                if (startupPending.has('account-profile') && activeProvider === 'codex') {
                    startupPending.add('provider-history');
                }
                loadProviderHistory();
                renderHistory();
            }
            get('active-provider-name').textContent = data.name;
            const agent = get('model-provider');
            agent.replaceChildren(icon('provider-' + data.provider), document.createTextNode(data.name), icon('chevron'));
            localizeProvider(data.name, data.status);
            headerProvider.querySelector('use').setAttribute('href', '#icon-provider-' + data.provider);
            get('chat').hidden = false;
            showProviderPermissions(data.provider, data.name, connected);
            openPendingProviderConversation(data);
            openPendingDraft();
            get('chat-status').hidden = connected;
            updateControls();
            if (connected && !requestedModels) {
                requestedModels = true;
                vscode.postMessage({ type: 'models' });
            } else if (!connected) {
                requestedModels = false;
            }
            if (data.status !== 'loading') startupReady('account-profile');
        }
    }
}

function localizeProvider(name, status) {
    renderLoginButton(get('chat-login'), activeProvider);
    get('login-description').textContent = status === 'missing' ? statuses().missing[1] : '';
    get('model-provider').setAttribute('aria-label', uiText('Cambiar agente · ') + name);
    headerProvider.dataset.tooltip = uiText('Proveedor activo: ') + name;
    get('chat-status').textContent = status === 'loading' ? uiText('Consultando cuenta...')
        : uiText('Conecta {provider} desde Ajustes para empezar.').replace('{provider}', name);
}

vscode.postMessage({ type: 'history-load' });
vscode.postMessage({ type: 'check-core-update' });
loadGlobalHistory();
initRecovery();
initContext();
initNotices();
initChatFind();
vscode.postMessage({ type: 'approval-settings' });
vscode.postMessage({ type: 'refresh' });
