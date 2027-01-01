const vscode = require('vscode');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const { join } = require('node:path');
const { randomUUID } = require('node:crypto');
const { render, openFileLink, validateFileLinks } = require('../src/extension');
const { registerFileIcons } = require('../src/file-icons');
const { Checkpoints } = require('../src/checkpoints');
const { registerTurnReview } = require('../src/turn-review');

async function review(root) {
    const path = join(root, 'sample.txt');
    const before = 'local edit\n';
    const after = before + 'agent edit\n';
    await fs.writeFile(path, before, { flag: 'wx' });
    const checkpoints = new Checkpoints();
    const removed = join(root, 'removed.txt');
    await fs.writeFile(removed, 'sample', { flag: 'wx' });
    const initial = await checkpoints.begin(vscode, root);
    await fs.unlink(removed);
    const created = join(root, 'new file.js');
    await fs.writeFile(created, 'const sample = 1;', { flag: 'wx' });
    await fs.writeFile(path, after);
    const live = await checkpoints.capture(initial, { path });
    const pairs = await checkpoints.finish(initial, new Map([[path, { path }],
        [created, { path: created, operation: 'add' }], [removed, { path: removed, operation: 'delete' }]]));
    assert.equal(pairs[created].reversible, false);
    assert.equal(pairs[removed].reversible, false);
    assert.ok(pairs[path]?.reversible);
    const ref = { path, checkpoint: pairs[path] };
    const persisted = checkpoints.snapshot([['sample', { records: [{ changes: [ref] }] }]]);
    const file = new Checkpoints(structuredClone(persisted)).resolve(ref, true);
    const context = { subscriptions: [] };
    const host = { commands: vscode.commands, workspace: vscode.workspace, Uri: vscode.Uri, Range: vscode.Range, WorkspaceEdit: vscode.WorkspaceEdit,
        window: { showTextDocument: vscode.window.showTextDocument,
        showWarningMessage: async (_, options, action) => options.modal && action,
        showInformationMessage() {} } };
    const run = registerTurnReview(host, context, openFileLink, () => {});
    async function verifyDiff(item, original, modified, historical = false) {
        await run({ files: [item], action: 'file', path: item.originalPath ?? item.path, historical });
        for (let i = 0; i < 40; i++) {
            const tab = vscode.window.tabGroups.activeTabGroup.activeTab;
            if (tab?.input instanceof vscode.TabInputTextDiff) {
                const diff = tab.input;
                if (!historical) assert.equal(diff.modified.fsPath, item.resolvedPath || item.path);
                assert.equal((await vscode.workspace.openTextDocument(diff.original)).getText(), original);
                assert.equal((await vscode.workspace.openTextDocument(diff.modified)).getText(), modified);
                await vscode.window.tabGroups.close(tab);
                return;
            }
            await new Promise(resolve => setTimeout(resolve, 50));
        }
        assert.fail('Expected a native diff tab');
    }
    await verifyDiff(live, before, after);
    await verifyDiff({ path: 'new file.js', resolvedPath: created, operation: 'add' }, '', 'const sample = 1;');
    await verifyDiff(checkpoints.resolve({ path: created, checkpoint: pairs[created], operation: 'add' }, false),
        '', 'const sample = 1;', true);
    await verifyDiff(checkpoints.resolve({ path: removed, checkpoint: pairs[removed], operation: 'delete' }, false),
        'sample', '', true);
    const doc = await vscode.workspace.openTextDocument(vscode.Uri.file(path));
    for (const [action, expected] of [['revert', before], ['redo', after]]) {
        await run({ files: [file], action }, () => true);
        assert.equal(doc.getText(), expected);
    }
    await doc.save();
    for (const sub of context.subscriptions) sub.dispose();
}

async function chat(provider) {
    const media = vscode.Uri.file(join(__dirname, '..', 'media'));
    const panel = vscode.window.createWebviewPanel('ai-core.integration', 'AI-CORE QA', vscode.ViewColumn.One,
        { enableScripts: true, localResourceRoots: [media] });
    const web = panel.webview;
    const icons = registerFileIcons(vscode, web);
    const uri = name => web.asWebviewUri(vscode.Uri.joinPath(media, name));
    const nonce = randomUUID();
    const initialLanguage = { codex: 'es', claude: 'en', copilot: 'zh-CN' }[provider];
    const html = render(uri('chat.css'), uri('chat.js'), uri('ai-core.svg'), nonce, web.cspSource, provider,
        ['language.js', 'file-icons.js', 'session.js', 'context.js', 'automatic-model.js', 'queue.js', 'markdown.js', 'review.js', 'work-plan.js', 'notices.js', 'search.js', 'commands.js'].map(uri), initialLanguage, 'auto');
    const script = `<script nonce="${nonce}">
    (async () => {
    try {
        async function waitForLinks() {
            const deadline = performance.now() + 3000;
            while (pendingFileLinks.size || fileLinkBatches.size) {
                if (performance.now() > deadline) throw new Error('File validation timeout');
                await new Promise(resolve => setTimeout(resolve, 20));
            }
        }
        const send = data => window.dispatchEvent(new MessageEvent('message', { data }));
        const check = (v, msg) => { if (!v) throw new Error(msg); };
        const provider = '${provider}';
        const id = 'thread';
        const draft = { provider, text: 'áéíóú', attachments: [], files: [] };
        const photo = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGPQaSkEAAIBASL8gNsMAAAAAElFTkSuQmCC';
        const entry = { provider, title: 'Sample', updatedAt: new Date(2024, 1, 3, 23, 59).getTime(),
            records: [{ role: 'user', text: 'test', id: 'm', images: [photo] }] };
        send({ type: 'account-profile', provider, name: provider, status: 'connected', plan: 'plus' });
        send({ type: 'history-load', entries: [[id, entry]], persistent: true,
            recovery: { drafts: [[id, draft]], queues: [[id, { paused: true, items: [{ ...draft }] }]],
                running: { id, submission: draft, messageId: 'm', partial: 'Partial' } } });
        if (provider === 'codex') send({ type: 'provider-history', provider, entries: [] });
        check(!get('startup'), 'startup');
        check(get('settings-save').textContent === { es: 'Guardar cambios', en: 'Save changes', 'zh-CN': '保存更改' }['${initialLanguage}'],
            'initial interface language');
        check(languagePreference === 'auto', 'automatic language on startup');
        send({ type: 'interface-language', language: 'es', preference: 'es' });
        send({ type: 'account-profile', provider, name: provider, status: 'signedOut' });
        check(get('sign-in-dialog').open && get('sign-in-dialog').querySelectorAll('[data-sign-in]').length === 3, 'provider chooser');
        check(input.disabled && !get('login-required').hidden, 'signed out composer');
        check(get('chat-login').querySelector('use').getAttribute('href') === '#icon-provider-' + provider &&
            get('chat-login').textContent.includes('Iniciar sesión con'), 'sign in from the composer');
        send({ type: 'account-profile', provider, name: provider, status: 'connected', plan: 'plus' });
        check(!get('sign-in-dialog').open, 'dismiss provider chooser');
        check(!input.disabled && get('login-required').hidden, 'signed in composer');
        const settingsDialog = get('settings');
        function checkIconRows(container, selector, count) {
            const rows = [...container.querySelectorAll(selector)];
            const left = rows[0]?.querySelector('span').getBoundingClientRect().left;
            check(rows.length === count && rows.every(row => {
                const label = row.querySelector('span').getBoundingClientRect();
                const icon = row.querySelector('svg:last-of-type').getBoundingClientRect();
                return document.getElementById(row.querySelector('svg:last-of-type use').href.baseVal.slice(1)) &&
                    Math.abs(label.left - left) < 1 && icon.width === 15 && icon.right < label.left &&
                    Math.abs((icon.top + icon.bottom) - (label.top + label.bottom)) < 2;
            }), 'aligned icons in ' + container.id);
        }
        get('open-help').click();
        check(helpDialog.open && document.activeElement === helpSearch && helpDialog.clientHeight === innerHeight,
            'full sidebar help opens with search focused');
        helpTopics.style.width = '200px';
        checkIconRows(helpTopics, 'summary', 13);
        helpTopics.style.removeProperty('width');
        helpSearch.value = 'redireccion';
        helpSearch.dispatchEvent(new Event('input'));
        check(helpTopics.querySelector('details[open] summary')?.textContent.includes('Cola'), 'accent insensitive help search');
        get('close-help').click();
        check(!helpDialog.open, 'help closes');
        settingsDialog.style.width = '240px';
        get('setup').click();
        const accountTab = get('settings-tab-account');
        const preferencesTab = get('settings-tab-preferences');
        const settingsBody = settingsDialog.querySelector('.settings-content');
        const wallet = { kind: 'extra', available: true, balance: 42 };
        const usage = get('usage-warning');
        updateQuotaBadge([{ kind: 'long', usedPercent: 100 }, wallet], undefined, provider);
        check(get('quota-badge-count').textContent === '42 créditos restantes' &&
            usage.querySelector('use').getAttribute('href') === '#icon-lucide-circle-gauge', 'extra credits use the regular quota indicator');
        updateQuotaBadge([{ kind: 'long', unit: 'credits', limit: 500, used: 80, usedPercent: 16 }], true, provider);
        check(get('quota-badge-count').textContent === '420 créditos restantes', 'plan credits share the extra credit label');
        const topbar = get('open-help').closest('.topbar');
        topbar.style.width = '260px';
        check(get('setup').getBoundingClientRect().right <= topbar.getBoundingClientRect().right &&
            get('open-help').offsetWidth === 28, 'help and settings fit in a narrow sidebar');
        topbar.style.removeProperty('width');
        updateQuotaBadge([{ kind: 'short', usedPercent: 14 }, { kind: 'long', usedPercent: 26 }, wallet], true, provider);
        check(!usage.hidden && !get('quota-badge-count').hidden && get('quota-badge-count').textContent === '74% Restante' &&
            usage.querySelector('use').getAttribute('href') === '#icon-lucide-circle-gauge' &&
            [...get('quota-tooltip').querySelectorAll('.quota-preview-value')].map(value => value.textContent).join('|') ===
                'Restante 86%|Restante 74%|Restante 42 créditos', 'header shows the binding quota and hover shows remaining balances');
        renderQuota({ windows: [{ kind: 'short', usedPercent: 39 }] });
        check(get('usage-windows').querySelector('.quota-preview-value').textContent === 'Restante 61%',
            'profile uses the same quota labels as the tooltip');
        const quotaTrack = get('usage-windows').querySelector('.quota-preview-bar');
        check(quotaTrack.offsetHeight === 5 && quotaTrack.offsetWidth === quotaTrack.parentElement.clientWidth &&
            quotaTrack.firstElementChild.style.inlineSize === '61%', 'full-width remaining quota');
        if (CSS.supports('appearance', 'base-select')) {
            check([...document.querySelectorAll('select')].every(field =>
                getComputedStyle(field).justifyContent === 'space-between'), 'dropdown arrow alignment');
        }
        function checkCardWidths() {
            settingsDialog.style.width = '534px';
            const cards = settingsBody.querySelectorAll('.settings-panel:not([hidden]) > section');
            const style = getComputedStyle(settingsBody);
            const width = settingsBody.clientWidth - parseFloat(style.paddingInlineStart) - parseFloat(style.paddingInlineEnd);
            check(cards.length && [...cards].every(card => Math.abs(card.offsetWidth - width) < 1),
                'settings sections fill the available width');
            settingsDialog.style.width = '240px';
        }
        checkCardWidths();
        const accountCard = settingsBody.querySelector('.profile-summary');
        settingsDialog.style.width = '534px';
        const planRect = get('profile-plan').getBoundingClientRect();
        const logoutRect = get('logout').getBoundingClientRect();
        check(Math.abs(planRect.top + planRect.bottom - logoutRect.top - logoutRect.bottom) < 2 &&
            logoutRect.right > accountCard.getBoundingClientRect().right - 18 &&
            getComputedStyle(get('profile-plan').parentElement).marginTop === '10px', 'compact and aligned profile footer');
        settingsDialog.style.width = '240px';
        check(!get('profile-active').hidden && accountCard.contains(get('profile-plan')) &&
            get('profile-plan').textContent === 'Plus' && get('profile-status').dataset.status === 'connected' &&
            getComputedStyle(accountCard).borderInlineStartWidth === getComputedStyle(accountCard).borderInlineEndWidth,
            'active account card with a uniform border');
        const providerSelect = get('provider');
        if (CSS.supports('appearance', 'base-select')) {
            checkIconRows(providerSelect, '#provider-selection', 1);
            check([...providerSelect.options].every(option =>
                option.querySelector('use').getAttribute('href') === '#icon-provider-' + option.value),
                'provider options display their brand icons');
        }
        providerSelect.value = provider === 'codex' ? 'claude' : 'codex';
        providerSelect.dispatchEvent(new Event('change', { bubbles: true }));
        check(get('profile-active').hidden && !get('account-selection-help').hidden,
            'preview is not the active provider');
        for (const id of ['codex', 'claude', 'copilot'].filter(id => id !== provider)) {
            providerSelect.value = id;
            providerSelect.dispatchEvent(new Event('change', { bubbles: true }));
            if (CSS.supports('appearance', 'base-select')) {
                const selection = get('provider-selection');
                check(selection.querySelector('span').textContent === providerSelect.selectedOptions[0].textContent &&
                    selection.querySelector('use').getAttribute('href') === '#icon-provider-' + id &&
                    selection.querySelector('span').getBoundingClientRect().width > 0,
                    'selected provider displays its visible name and brand icon for ' + id);
            }
            send({ type: 'account-preview', provider: id, status: id === 'copilot' ? 'manual' : 'signedOut' });
            const login = get('login');
            check(!login.hidden && !login.disabled, 'existing client sign-in ' + id);
            send({ type: 'account-preview', provider: id, status: 'connected' });
            check(login.hidden && !get('logout').hidden && !get('logout').disabled, 'sign out ' + id);
            send({ type: 'account-preview', provider: id, status: 'signedOut' });
            check(!login.hidden && !login.disabled && get('logout').hidden, 'sign back in ' + id);
            send({ type: 'account-preview', provider: id, status: 'missing' });
            check(!login.hidden && !login.disabled &&
                login.textContent.trim() === 'Iniciar sesión con ' + ({ codex: 'Codex', claude: 'Claude', copilot: 'GitHub Copilot' })[id] &&
                login.querySelector('use').getAttribute('href') === '#icon-provider-' + id &&
                login.getBoundingClientRect().right <= accountCard.getBoundingClientRect().right,
                'browser sign-in fits before saving ' + id);
        }
        providerSelect.value = provider;
        providerSelect.dispatchEvent(new Event('change', { bubbles: true }));
        check(settingsDialog.open && !get('settings-account').hidden &&
            settingsBody.scrollWidth <= settingsBody.clientWidth, 'narrow account layout');
        accountTab.focus();
        accountTab.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
        checkCardWidths();
        check(preferencesTab.getAttribute('aria-selected') === 'true' && document.activeElement === preferencesTab &&
            get('settings-account').hidden && !get('settings-preferences').hidden &&
            settingsBody.scrollWidth <= settingsBody.clientWidth, 'narrow preferences and keyboard navigation');
        get('settings-close').click();
        get('active-provider').click();
        check(!get('settings-account').hidden && accountTab.getAttribute('aria-selected') === 'true',
            'provider shortcut opens Account');
        get('settings-close').click();
        settingsDialog.style.removeProperty('width');
        send({ type: 'history-saved', revision: historyRevision });
        check(get('history-save-status').textContent === 'Historial activado', 'history status enabled');
        check(!get('global-history-search').closest('[hidden]'), 'global search available in history');
        check(!document.body.querySelector('[title]'), 'webview uses custom hints');
        const hintTarget = get('global-history-search');
        await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        hintTarget.dispatchEvent(new PointerEvent('pointerover', { bubbles: true }));
        await new Promise(resolve => setTimeout(resolve, 450));
        const hint = get('control-tooltip');
        check(hint.matches(':popover-open') && hint.textContent === hintTarget.dataset.tooltip,
            'themed tooltip displays the translated hint');
        hintTarget.dispatchEvent(new PointerEvent('pointerout', { bubbles: true }));
        check(!hint.matches(':popover-open'), 'tooltip closes when leaving the control');
        const projectSection = get('project-history-title').closest('section');
        const globalSection = get('global-history-title').closest('section');
        check(projectSection.contains(get('history')) && projectSection.nextElementSibling === globalSection,
            'project chat list appears above the global chat list');
        const projectActions = projectSection.querySelector('.history-actions summary');
        check(projectActions.dataset.tooltip === 'Acciones de la conversación', 'project actions use a short tooltip');
        const actionsMenu = projectActions.parentElement;
        check(!actionsMenu.querySelector('.popup'), 'history actions are deferred until opened');
        projectActions.click();
        check(actionsMenu.querySelectorAll('.popup button').length === 9, 'all history actions available on first click');
        projectActions.click();
        const projectList = get('history');
        const chatSamples = Array.from({ length: 10 }, (_, i) => 'example-' + i);
        for (const key of chatSamples) conversations.set(key, {
            title: key, provider, updatedAt: Date.now(), records: [{ text: key }],
        });
        renderHistoryList();
        check(projectList.childElementCount === 3, 'only visible project rows are built');
        projectList.nextElementSibling.click();
        check(projectList.childElementCount === parseInt(get('history-count').textContent, 10) &&
            projectList.childElementCount >= chatSamples.length, 'expansion shows the full count');
        projectList.nextElementSibling.click();
        check(projectList.childElementCount === 3, 'collapse releases extra rows');
        for (const key of chatSamples) conversations.delete(key);
        renderHistoryList();
        const historySample = { digest: 'Synthetic summary', contextStart: 1, records: [
            { role: 'user', text: 'excluded' }, { role: 'user', text: 'historySample', fileNames: ['example.txt'] },
            { role: 'tool', label: 'skip' }, { role: 'assistant', text: 'historySample reply' },
        ] };
        for (const size of [0, 93980, 94000, 120000]) {
            historySample.records.at(-1).text = 'x'.repeat(size);
            const expected = [historySample.digest, ...historySample.records.slice(1).filter(r => r.role !== 'tool').map(describeRecord)]
                .join(String.fromCharCode(10, 10)).slice(-94000);
            check(submissionHistory(historySample) === expected, 'identical submission history at size ' + size);
        }
        const dateFrom = get('history-date-from');
        const dateTo = get('history-date-to');
        const dateFilter = get('history-date-filter');
        const dateDialog = get('history-date-dialog');
        const applyDates = () => get('history-date-form').requestSubmit();
        dateFilter.click();
        check(dateDialog.matches(':modal') && dateFilter.parentElement.contains(get('history-search')),
            'search opens the themed date dialog');
        dateFrom.value = dateTo.value = '2024-02-03';
        applyDates();
        check(!dateDialog.open && dateFilter.dataset.active === 'true' && get('history').childElementCount === 1,
            'date filter includes activity late on the final day');
        dateFilter.click();
        dateFrom.value = dateTo.value = '2024-02-04';
        get('history-date-close').click();
        dateFilter.click();
        check(dateFrom.value === '2024-02-03' && dateTo.value === '2024-02-03',
            'closing the date dialog discards pending edits');
        dateFrom.value = dateTo.value = '2024-02-04';
        dateFrom.dispatchEvent(new Event('input', { bubbles: true }));
        applyDates();
        check(!get('history').childElementCount, 'date filter excludes earlier activity');
        dateFilter.click();
        get('clear-history-dates').click();
        applyDates();
        check(get('history').childElementCount === 1, 'clearing date filters restores project results');
        send({ type: 'global-history-list', revision: globalHistoryRevision, entries: [{
            id: 'outside-chat', title: 'Sample conversation', workspace: { uri: 'file:///sample-workspace', name: 'Sample workspace' },
            providerName: 'Codex',
        }] });
        const globalChat = globalSection.querySelector('.history-open');
        check(globalChat.textContent.includes('Sample workspace') && !projectSection.textContent.includes('Sample conversation'),
            'global chats show their workspace and stay separate from project chats');
        check(!globalChat.parentElement.querySelector('.history-row-tools'), 'global chats have no actions menu');
        globalChat.click();
        send({ type: 'global-history-list', revision: globalHistoryRevision - 1, entries: [] });
        check(globalChat.isConnected, 'outdated global search results are ignored');
        const archive = get('archived-history-section');
        check(globalSection.nextElementSibling === archive && !archive.hidden && !archive.open,
            'archive control stays visible and collapsed below global chats');
        send({ type: 'global-history-list', revision: globalHistoryRevision, archivedEntries: [{
            id: 'outside-archive', title: 'Archived sample', workspace: { uri: 'file:///sample-workspace', name: 'Sample workspace' },
            providerName: 'Codex', archived: true, updatedAt: new Date(2024, 1, 3, 12).getTime(),
        }] });
        const archivedGlobalCard = get('archived-global-history').querySelector('.history-open');
        check(Array.from(archivedGlobalCard.querySelector('.history-meta').children)
            .map(badge => badge.classList[0]).join(' ') === 'history-pill history-date history-pill history-workspace',
            'archived global cards use shared badge order before the workspace');
        check(!archive.hidden && !archive.open && !archivedGlobalCard.getClientRects().length &&
            !globalSection.contains(archivedGlobalCard), 'archived global chats are collapsed in their own section');
        archive.querySelector('summary').click();
        check(archive.open && archivedGlobalCard.getClientRects().length && archivedGlobalCard.textContent.includes('03/02/2024'),
            'archive disclosure shows the archived global chat with a day/month/year date');
        archive.querySelector('summary').click();
        check(!archive.open && !archivedGlobalCard.getClientRects().length, 'archive disclosure closes');
        send({ type: 'global-history-list', revision: globalHistoryRevision, entries: [] });
        check(!archive.hidden && !get('archived-history-empty').hidden, 'archive exposes an empty state');
        saveHistory();
        check(get('history-save-status').textContent === 'Guardando historial…', 'history status saving');
        send({ type: 'history-save-error', revision: historyRevision, error: 'Error de prueba' });
        check(get('history-save-status').textContent === 'Error al guardar', 'history status reports save failure');
        send({ type: 'history-saved', revision: historyRevision });
        check(get('history-save-status').textContent === 'Historial activado', 'history status clears after saving');
        send({ type: 'global-history-open', id });
        check(input.value === draft.text, 'draft');
        const historyRecords = currentEntry().records;
        historyRecords.unshift({ role: 'user', text: 'Previous sample' });
        const draftArrow = key => input.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
        input.setSelectionRange(2, 2);
        draftArrow('ArrowUp');
        check(input.value === 'test', 'up recalls the latest user message');
        draftArrow('ArrowUp');
        check(input.value === 'Previous sample', 'up recalls the previous user message');
        draftArrow('ArrowDown');
        check(input.value === 'test', 'down recalls the next user message');
        draftArrow('ArrowDown');
        check(input.value === draft.text && input.selectionStart === 2, 'down restores the original draft and caret');
        historyRecords.shift();
        for (let reopen = 0; reopen < 2; reopen++) {
            const photoButton = transcript.querySelector('.user-message .image-zoom-trigger');
            check(photoButton?.querySelector('img')?.src === photo, 'restored photo in the transcript');
            photoButton.click();
            check(get('image-zoom').open && get('image-zoom-preview').src === photo, 'click opens restored photo');
            await get('image-zoom-preview').decode();
            get('image-zoom-close').click();
            check(!get('image-zoom').open, 'photo dialog closes');
            openConversation(undefined);
            openConversation(id);
            check(input.value === draft.text && transcript.textContent.includes('Partial'),
                'switching keeps the draft and recovered reply');
        }
        const chatMenu = get('chat-actions');
        chatMenu.open = true;
        checkIconRows(chatMenu, '.popup > button', 12);
        get('find-chat').click();
        get('chat-find-input').value = 'synthetic-no-match';
        get('chat-find-input').dispatchEvent(new Event('input'));
        for (const [language, save, permissions, placeholder, emptySearch, paused] of [
            ['en', 'Save changes', 'Agent permissions', 'Request follow-up changes', '0 results', 'Resume queue'],
            ['zh-CN', '保存更改', '各智能体权限', '请求进一步更改', '0 个结果', '恢复队列'],
            ['es', 'Guardar cambios', 'Permisos por agente', 'Pedir cambios de seguimiento', '0 resultados', 'Reanudar cola'],
        ]) {
            get('setup').click();
            const picker = get('interface-language');
            picker.value = language;
            picker.dispatchEvent(new Event('change', { bubbles: true }));
            check(!get('settings-save').disabled, 'language pending');
            get('settings-save').click();
            send({ type: 'interface-language', language });
            check(document.documentElement.lang === language && get('settings-save').textContent === save &&
                get('preferences-permissions').textContent.trim() === permissions, 'translated settings ' + language);
            check(input.placeholder === placeholder && input.value === draft.text && conversation === id,
                'translated composer keeps draft ' + language);
            check(get('chat-find-count').textContent === emptySearch, 'translated open search ' + language);
            check(get('follow-ups').querySelector('.queue-playback')?.getAttribute('aria-label') === paused,
                'translated queue action ' + language);
        }
        get('chat-find-close').click();
        send({ type: 'interface-language', language: 'es', preference: 'auto' });
        get('setup').click();
        check(get('interface-language').value === 'auto', 'automatic mode with same display language');
        get('settings-close').click();
        check(!get('handoff-chat').disabled && !get('worktree-chat').disabled, 'shared conversation actions');
        get('worktree-chat').click();
        const destination = { codex: 'claude', claude: 'copilot', copilot: 'codex' }[provider];
        send({ type: 'agent-chosen', provider: destination, source: id });
        send({ type: 'account-profile', provider: destination, name: destination, status: 'loading' });
        check(conversation !== id && input.value.includes('Objetivo') && input.value.includes('Partial'),
            'editable handoff');
        send({ type: 'account-profile', provider, name: provider, status: 'connected' });
        openConversation(id);
        check(input.value === draft.text, 'original draft preserved');
        const switchId = 'fixture-provider-switch';
        conversations.set(switchId, {
            title: 'Synthetic provider switch', provider, resumeId: 'old-session', updatedAt: Date.now() - 60 * 60 * 1000,
            records: [{ role: 'assistant', text: 'Synthetic reply' }],
        });
        drafts.set(switchId, { provider, text: 'Synthetic draft', attachments: [], files: [] });
        openStart();
        const providerCard = [...get('history').children].find(row => row.textContent.includes('Synthetic provider switch'));
        check(providerCard.querySelector('.history-meta').textContent.includes(conversationProviderNames[provider]),
            'project card identifies its provider');
        check(providerCard.querySelector('.history-date').textContent === 'hace 1 hora',
            'recent project chat shows relative time');
        toggleConversationFlag(switchId, 'archived');
        const archivedProject = get('archived-project-history');
        check(!archive.hidden && archivedProject.textContent.includes('Synthetic provider switch') &&
            !get('history').textContent.includes('Synthetic provider switch'), 'archiving moves the project chat out of the main list');
        toggleConversationFlag(switchId, 'archived');
        check(!get('archived-history-empty').hidden && get('history').textContent.includes('Synthetic provider switch'),
            'unarchiving returns the project chat and exposes the archive empty state');
        send({ type: 'agent-chosen', provider: destination, source: switchId, switchProvider: true });
        send({ type: 'account-profile', provider: destination, name: destination, status: 'connected' });
        const switched = conversations.get(switchId);
        check(conversation === switchId && switched.provider === destination && switched.originProvider === provider &&
            switched.resumeId === undefined && switched.records[0].provider === provider && input.value === 'Synthetic draft',
            'switch provider keeps the conversation, reply attribution and draft and clears the old session');
        openStart();
        check(get('history').textContent.includes('Creado con ' + conversationProviderNames[provider]),
            'switched chat displays its original provider');
        conversations.delete(switchId);
        drafts.delete(switchId);
        send({ type: 'account-profile', provider, name: provider, status: 'connected' });
        openConversation(id);
        input.focus();
        const typeCommand = text => {
            input.value = text;
            input.dispatchEvent(new Event('input', { bubbles: true }));
        };
        typeCommand('/');
        send({ type: 'tool-catalog', tools: [
            { name: 'sample', command: '/sample', kind: 'agent', personal: false, description: 'Sample tool' },
            { name: 'example', command: '/example', kind: 'skill', personal: true, description: 'Example tool' },
        ] });
        const commands = get('command-menu');
        check(commands.matches(':popover-open') && commands.querySelectorAll('[role=group]').length === 2, 'tool groups');
        check(commands.getBoundingClientRect().bottom <= input.getBoundingClientRect().top, 'commands above input');
        typeCommand('Test /exa');
        check(commands.querySelectorAll('[role=option]').length === 1, 'filtered commands');
        input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
        check(input.value === 'Test /example ' && !submitting && !commands.matches(':popover-open'), 'insert command');
        typeCommand('/sample');
        typeCommand('/sample ');
        check(!commands.matches(':popover-open'), 'space closes commands');
        typeCommand('/');
        input.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown' }));
        input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab' }));
        check(input.value === '/example ', 'keyboard selection across groups');
        typeCommand('/sa');
        input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
        check(input.value === '/sa' && !commands.matches(':popover-open'), 'dismiss commands');
        typeCommand('/sample');
        commands.querySelector('[role=option]').click();
        check(input.value === '/sample ', 'pointer selection');
        typeCommand(draft.text);
        const sample = document.createElement('article');
        sample.className = 'assistant-message';
        const prose = document.createElement('div');
        prose.className = 'message-body';
        sample.append(prose);
        transcript.append(sample);
        const fence = String.fromCharCode(96).repeat(3);
        const markdown = ['- Uno', '- Dos', '', '## Ejemplo', 'Texto **destacado**.',
            fence + 'json', '{"example": true}', fence, 'Siguiente párrafo.', '', '**Importante:** prueba.',
            '', '> Cita', '', 'A | B', '--- | ---', '1 | 2', '', '$$x^2$$', '', 'Fin.'].join('\\n');
        const gap = el => el.getBoundingClientRect().top - el.previousElementSibling.getBoundingClientRect().bottom;
        for (const width of [240, 500]) {
            sample.style.width = width + 'px';
            renderReply(prose, markdown, false);
            const before = prose.querySelector('pre');
            check(gap(before) >= 10 && gap(before.nextElementSibling) >= 10, 'streaming code spacing');
            addCodeToolbar(before.querySelector('code'));
            const block = prose.querySelector('.chat-code-block');
            check(gap(block) >= 10 && gap(block.nextElementSibling) >= 10, 'finished code spacing');
            check(gap(prose.querySelector('p + p')) >= 8 && gap(prose.querySelector('li + li')) >= 2,
                'paragraph and list spacing');
            check(gap(prose.querySelector('h2')) > gap(block), 'heading separation');
            check([...prose.querySelectorAll('blockquote, .table-scroll, .math-block')].every(el => gap(el) >= 10),
                'rich block spacing');
            check(prose.scrollWidth <= prose.clientWidth, 'prose fits sidebar');
        }
        const tick = String.fromCharCode(96);
        renderReply(prose, ['El fichero ' + tick + 'LICENSE' + tick + ' y ' + tick + 'README.md' + tick + '.',
            'LICENSE y [guía](LICENSE).', '', fence + 'js', 'const value = "✅";', fence, '',
            'Estado | Modelo', '--- | ---', ...Array(32).fill('✅ | Prueba')].join('\\n'));
        await waitForLinks();
        check(prose.querySelectorAll('a[data-kind="file"]').length === 1 &&
            prose.querySelector('a').textContent === 'guía' && prose.textContent.includes('README.md'),
            'only explicit, existing file linked once');
        prose.querySelector('a').click();
        const webLinkExample = document.createElement('p');
        prose.append(webLinkExample);
        const previewDestination = 'https://example.test/project?ref=docs#intro';
        addInlineLink(webLinkExample, 'Example project', previewDestination);
        const webLink = webLinkExample.querySelector('a');
        webLink.dispatchEvent(new FocusEvent('focus'));
        check(!linkTooltip.hidden && linkTooltip.querySelector('a')?.href === previewDestination,
            'web preview opens the original destination on keyboard focus');
        previewId = 'synthetic-preview';
        send({ type: 'web-link-preview', id: previewId, preview: {
            title: 'Example project', description: 'Synthetic preview text',
            image: 'data:image/png;base64,AA==',
        } });
        check(linkTooltip.querySelector('strong')?.textContent === 'Example project' &&
            linkTooltip.querySelector('img') &&
            linkTooltip.textContent.includes('Synthetic preview text'), 'web preview metadata');
        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
        check(linkTooltip.hidden, 'Escape dismisses the web preview');
        webLinkExample.remove();
        const previousDraft = input.value;
        input.value = previewDestination;
        input.dispatchEvent(new Event('input'));
        const draftLayer = get('draft-links');
        check(draftLayer.querySelector('a')?.href === previewDestination &&
            draftLayer.textContent === input.value && getComputedStyle(draftLayer).position === 'absolute', 'inline draft URL');
        const anotherUrl = 'https://example.test/next';
        const mixed = 'Compare ' + previewDestination + ', (' + anotherUrl + ').\\n' + previewDestination;
        input.value = mixed;
        input.dispatchEvent(new Event('input'));
        const draftAnchors = draftLayer.querySelectorAll('a');
        check(draftAnchors.length === 3 && draftAnchors[1].href === anotherUrl &&
            draftLayer.textContent === mixed && input.value === mixed, 'multiple links keep order, punctuation and repetitions');
        const linkRect = draftAnchors[1].getClientRects()[0];
        input.dispatchEvent(new MouseEvent('mousemove', { clientX: linkRect.left + 2, clientY: linkRect.top + 2 }));
        check(!linkTooltip.hidden && linkTooltip.querySelector('a').href === anotherUrl, 'hover targets the correct URL');
        input.value = (mixed + '\\n').repeat(12);
        input.dispatchEvent(new Event('input'));
        input.scrollTop = input.scrollHeight;
        input.dispatchEvent(new Event('scroll'));
        check(linkTooltip.hidden && input.scrollTop > 0 && Math.abs(input.scrollTop - draftLayer.scrollTop) <= 1,
            'long drafts keep inline links aligned');
        input.value = previousDraft;
        input.dispatchEvent(new Event('input'));
        const originalPhotos = attachments;
        attachments = Array.from({ length: 4 }, (_, n) => ({
            name: 'photo-' + n, url: 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw=='
        }));
        const tray = get('attachments');
        tray.style.width = '240px';
        renderAttachments();
        check(!tray.querySelector('.next-photo').hidden && tray.querySelector('.previous-photo').hidden,
            'narrow photo row navigation');
        tray.querySelector('.image-zoom-trigger').click();
        check(get('image-zoom').open, 'draft photo zoom');
        get('image-zoom').close();
        for (let i = 0; i < 3; i++) tray.querySelector('.remove-photo').click();
        check(attachments.length === 1 && tray.querySelector('.next-photo').hidden, 'photo removal and fit');
        tray.style.removeProperty('width');
        attachments = originalPhotos;
        renderAttachments();
        const code = prose.querySelector('pre code');
        addCodeToolbar(code);
        check(prose.querySelector('.code-language').textContent === 'JavaScript' &&
            code.textContent === 'const value = "✅";' && codeLanguage('md') === 'Markdown', 'language and original code');
        const table = prose.querySelector('.table-scroll');
        const th = table.querySelector('th');
        const top = th.getBoundingClientRect().top;
        table.scrollTop = 100;
        check(table.scrollTop > 0 && Math.abs(th.getBoundingClientRect().top - top) < 1 &&
            getComputedStyle(th).backgroundColor.startsWith('rgb('), 'opaque pinned header');
        check(table.querySelectorAll('.status-cell .prose-icon[aria-label="Correcto"]').length === 32 &&
            table.querySelector('use').getAttribute('href') === '#icon-lucide-circle-check', 'accessible status icons');
        sample.remove();
        const changes = Array.from({ length: 6 }, (_, index) => ({
            path: 'example/' + index + '.js', operation: 'update', added: index + 1, removed: 1,
            oldText: 'original', newText: 'earlier edit',
        }));
        const previous = turnFileReview(collectChangedFiles([{ status: 'completed', changes }]), 7, 123, true);
        transcript.append(previous);
        check(previous.querySelector('.composer-file-body').hidden &&
            previous.querySelector('.composer-file-count').textContent === '6 archivos modificados', 'collapsed historical summary');
        previous.querySelector('.composer-file-toggle').click();
        check(previous.querySelectorAll('.composer-file-row').length === 3, 'compact turn review');
        previous.querySelector('.composer-file-more').click();
        const rows = previous.querySelectorAll('.composer-file-row');
        check(rows.length === 6 && rows[0].querySelector('.composer-file-name').textContent === '5.js' &&
            rows[0].querySelector('.composer-file-meta').textContent.includes('+6'), 'shared historical rows');
        rows[0].click();
        previous.remove();
        const spacer = document.createElement('div');
        spacer.style.height = '200vh';
        transcript.append(spacer);
        transcript.scrollTop = 0;
        transcript.dispatchEvent(new Event('scroll'));
        const down = get('scroll-end');
        const rect = down.getBoundingClientRect();
        const viewport = transcript.getBoundingClientRect();
        check(!down.hidden && rect.bottom < viewport.bottom && rect.right < viewport.right &&
            rect.left > viewport.left + viewport.width / 2, 'scroll shortcut position');
        down.click();
        check(down.hidden && Math.abs(transcript.scrollHeight - transcript.clientHeight - transcript.scrollTop) < 2,
            'jump to newest message');
        spacer.remove();
        const options = { type: 'models', provider, capabilities: { images: false }, models: [
            { model: 'demo', isDefault: true, defaultReasoningEffort: 'low',
                supportedReasoningEfforts: [{ reasoningEffort: 'high' }] },
            { model: 'other', capabilities: { images: true } },
        ] };
        send({ ...options, preference: { model: 'demo', effort: 'high' } });
        check(model.value === 'demo' && effort.value === 'high', 'restore provider selection');
        const effortSummary = get('model-picker-effort');
        check(effortSummary.textContent === 'Alto' && !effortSummary.hidden &&
            modelPicker.getAttribute('aria-label').includes('Alto'), 'show selected effort');
        send({ ...options, preference: { model: 'missing', effort: 'high' } });
        check(model.value === '@auto' && effort.hidden && !effort.value, 'missing model falls back to automatic without carrying effort');
        send({ ...options, preference: { model: 'demo', effort: 'missing' } });
        check(model.value === 'demo' && !effort.value, 'unavailable effort falls back');
        check(effortSummary.textContent === 'Bajo' && effort.options[0].textContent.endsWith('Bajo'), 'show default effort');
        if (provider === 'copilot') {
            send({ ...options, preference: { model: 'other', effort: 'high' } });
            check(effort.value === 'high' && !effort.hidden, 'defer ACP check');
        }
        send({ ...options, preference: { model: '', effort: '' } });
        check(model.value === '@auto' && effort.hidden && !modelAllowsImages(), 'automatic selection respects session limits');
        model.value = 'demo';
        model.dispatchEvent(new Event('change'));
        effort.value = 'high';
        effort.dispatchEvent(new Event('change'));
        send({ ...options, preference: { model: 'other', effort: '' } });
        check(effort.value === 'high', 'preserve effort on refresh');
        send({ type: 'models', provider: 'unrelated', models: [] });
        check(effort.value === 'high', 'ignore stale provider');
        model.value = 'other';
        model.dispatchEvent(new Event('change'));
        check(effort.hidden && modelAllowsImages(), 'switch model capabilities');
        check(effortSummary.hidden, 'hide effort when the model does not report it');
        send({ type: 'models', provider, capabilities: {}, models: [] });
        const file = { name: 'src/sample.js', uri: 'file:///sample.js', text: 'sample' };
        send({ type: 'add-file-context', file });
        send({ type: 'add-file-context', file });
        check(fileContext.length === 1 && get('attachments').textContent.includes(file.name), 'context menu attachment');
        check(input.value === draft.text, 'attachment preserves draft');
        check(followUps.get(id).paused && !get('follow-ups').hidden, 'queue');
        const row = document.querySelector('.queue-item');
        const bounds = row.getBoundingClientRect();
        const menu = row.querySelector('.queue-options');
        check(row.querySelector('.queue-message').getBoundingClientRect().top - bounds.top < 10, 'compact preview');
        row.querySelector('.queue-more').click();
        check(menu.matches(':popover-open') && row.getBoundingClientRect().height === bounds.height, 'floating menu');
        check(menu.getBoundingClientRect().left >= 0 && menu.getBoundingClientRect().bottom <= innerHeight, 'menu bounds');
        menu.querySelector('[aria-label="Editar"]').click();
        const editor = document.querySelector('.queue-item textarea');
        check(editor.value === draft.text, 'edit selected message');
        const queue = followUps.get(id);
        const originalMessage = editor.value;
        const editPanel = get('follow-ups');
        editPanel.style.width = '220px';
        const shortHeight = editor.clientHeight;
        editor.value = 'Long queued message '.repeat(60);
        editor.dispatchEvent(new Event('input'));
        const editButtons = editPanel.querySelectorAll('.queue-edit-actions button');
        check(editButtons.length === 2 && editButtons[0].offsetTop === editButtons[1].offsetTop &&
            editor.clientHeight >= shortHeight && editor.scrollHeight > editor.clientHeight &&
            editor.scrollWidth <= editor.clientWidth && getComputedStyle(editor).resize === 'none', 'narrow queue editor');
        editor.setSelectionRange(42, 48);
        editor.scrollTop = 30;
        renderFollowUps();
        const refreshed = editPanel.querySelector('textarea');
        check(refreshed.selectionStart === 42 && refreshed.selectionEnd === 48 && refreshed.scrollTop === 30, 'queue selection and scroll');
        editPanel.querySelector('.queue-edit-actions button').click();
        check(queue.items[0].text === originalMessage && !queue.items[0].editing, 'cancel keeps queued message');
        editPanel.style.removeProperty('width');
        const editQueued = () => {
            editPanel.querySelector('.queue-more').click();
            editPanel.querySelector('.queue-options [aria-label="Editar"]').click();
            return editPanel.querySelector('textarea');
        };
        editQueued().dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
        const revised = editQueued();
        revised.value = 'Updated instruction';
        revised.dispatchEvent(new Event('input'));
        revised.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', ctrlKey: true }));
        check(queue.items[0].text === 'Updated instruction' && !queue.items[0].editing, 'save queued edit with shortcut');
        check(input.value === originalMessage, 'queue edit preserves composer draft');
        queue.items.push({ ...draft, text: 'another' });
        queue.collapsed = false;
        renderFollowUps();
        document.querySelector('.queue-more').click();
        document.querySelector('.queue-options [aria-label="Bajar"]').click();
        check(queue.items[0].text === 'another', 'reorder from menu');
        const panel = get('follow-ups');
        const modes = providerPermissions()[provider].options;
        const samples = [1, 2, 3].map(n => ({
            ...draft, text: ('Mensaje ' + n + ' con **formato** y suficiente texto. ').repeat(8),
            model: 'example-model', files: [], permissionMode: modes[0][0], attachments: [{ name: 'sample.png' }],
        }));
        followUps.set(id, { items: samples, collapsed: false });
        for (const width of [240, 600]) {
            panel.style.width = width + 'px';
            renderFollowUps();
            check(panel.querySelectorAll('.queue-shared .queue-chip').length === 2, 'shared queue settings');
            check(panel.querySelectorAll('.queue-context .queue-chip').length === 3, 'local attachments');
            check(panel.scrollWidth <= panel.clientWidth && get('queue-list').scrollWidth <= get('queue-list').clientWidth,
                'no horizontal overflow in queue');
            const preview = panel.querySelector('.queue-message');
            check(preview.clientHeight <= parseFloat(getComputedStyle(preview).lineHeight) * 2 + 1, 'two line preview');
            check(preview.getBoundingClientRect().left - preview.parentNode.getBoundingClientRect().left <= 10,
                'no left drag gutter');
        }
        panel.style.width = '240px';
        samples[1].permissionMode = modes[1][0];
        samples[1].model = 'long-model-name-'.repeat(5);
        renderFollowUps();
        check(!panel.querySelector('.queue-shared') && panel.querySelectorAll('.queue-context .queue-chip').length === 9,
            'distinct queue settings');
        check(get('queue-list').scrollWidth <= get('queue-list').clientWidth, 'long model fits queue');
        panel.style.removeProperty('width');
        followUps.set(id, queue);
        renderFollowUps();
        check(currentEntry().records[1].interrupted, 'partial');
        get('find-chat').click();
        const find = get('chat-find-input');
        find.value = 'PARTIAL';
        find.dispatchEvent(new Event('input'));
        check(get('chat-find-count').textContent === '1/1' &&
            CSS.highlights.get('chat-match').size === 1, 'find in current transcript');
        get('chat-find-close').click();
        check(!CSS.highlights.has('chat-match'), 'clear search marks');
        currentEntry().windowUsage = { used: 38, size: 100 };
        updateControls();
        check(get('context-ring').getAttribute('stroke-dasharray') === '38 62', 'meter');
        get('context-picker').click();
        checkIconRows(get('context-menu'), 'button', 2);
        get('compact-context').click();
        check(currentEntry().contextStart === 3 && !get('context-picker').hidden &&
            get('context-ring').getAttribute('stroke-dasharray') === '38 62', 'compact keeps last measurement');
        const reset = Math.floor(Date.now() / 1000) + 3600;
        recordLimit({ limit: { kind: 'quota', resetsAt: reset } }, id);
        showLimit();
        check(!get('limit-card').hidden && get('limit-card').textContent.includes('1 h'), 'reset');
        const quota = (usedPercent, available) => syncLimits({ status: 'ready', provider, windows: [
            { kind: 'short', usedPercent, resetsAt: reset }, { kind: 'extra', available },
        ] });
        recordLimit({}, id);
        showLimit();
        updateControls();
        check(!get('limit-card').hidden && get('send').disabled && get('retry').disabled, 'quota blocks sending and retry');
        quota(100, true);
        check(get('limit-card').hidden, 'extra credits still usable');
        quota(100, false);
        check(!get('limit-card').hidden, 'quota blocked');
        quota(15, false);
        check(get('limit-card').hidden, 'quota refreshed');
        recordLimit({ limit: { kind: 'context' } }, id);
        showLimit();
        updateContext();
        check(!get('context-picker').hidden && get('limit-card').textContent.includes('Contexto lleno'), 'context');
        turnConversation = id;
        const card = get('interaction-card');
        send({ type: 'interaction', id: 'qa1', kind: 'input', questions: [
            { header: 'Plan', question: 'Choose', options: [{ label: 'Option A' }] },
            { header: 'Name', question: 'Enter', options: [], other: true, secret: true },
        ] });
        send({ type: 'interaction', id: 'qa2', kind: 'approval', title: 'Command', details: '<b>test</b>' });
        check(!card.hidden && get('limit-card').hidden && card.querySelector('.notice-primary').disabled, 'no default answer');
        card.querySelector('input').click();
        card.querySelector('.notice-primary').focus();
        card.querySelector('.notice-primary').click();
        check(card.querySelector('input').type === 'password', 'secret');
        input.focus();
        input.setSelectionRange(2, 2);
        send({ type: 'interface-language', language: 'es', preference: 'es' });
        check(document.activeElement === input && input.selectionStart === 2, 'redrawing a later question keeps composer focus and caret');
        send({ type: 'interaction-end', id: 'qa1' });
        check(!card.querySelector('b') && card.querySelector('pre').textContent === '<b>test</b>', 'safe display');
        [...card.querySelectorAll('button')].find(button => button.textContent === 'Rechazar').click();
        check(card.querySelector('.notice-primary').disabled, 'single answer');
        send({ type: 'interaction-end', id: 'qa2' });
        check(card.hidden && input.value === draft.text, 'draft preserved');
        turnConversation = undefined;
        typeCommand('Sample turn');
        get('send').click();
        const immediate = transcript.lastElementChild;
        check(immediate?.classList.contains('user-message') && immediate.textContent.includes('Sample turn') &&
            !currentEntry().records.some(record => record.text === 'Sample turn'), 'message visible before confirmation');
        send({ type: 'sent', text: 'Sample turn', images: [] });
        check(immediate.isConnected && [...transcript.querySelectorAll('.user-message')].filter(node =>
            node.textContent.includes('Sample turn')).length === 1, 'confirmation reuses the visible message');
        send({ type: 'work-plan', steps: [{ step: 'Inspect fixture', status: 'completed' }, { step: 'Check fixture', status: 'inProgress' }] });
        check(!get('work-plan') && !historicalPlan(snapshotTurnPlan(currentEntry())), 'two steps stay hidden');
        send({ type: 'work-plan', steps: [{ step: 'Inspect fixture', status: 'completed' },
            { step: 'Check fixture', status: 'inProgress' }, { step: 'Report results', status: 'pending' }] });
        const planPanel = get('work-plan');
        check(planPanel.open && !planPanel.hidden && transcript.previousElementSibling === planPanel && planPanel.querySelector('summary').textContent.includes('1/3') &&
            planPanel.querySelector('li.inProgress').textContent.includes('Check fixture'), 'live work plan');
        send({ type: 'work-plan', steps: [{ content: 'Inspect fixture', status: 'completed' }, { content: 'Check fixture', status: 'completed' }, { content: 'Report results', status: 'completed' }] });
        planPanel.open = false;
        const runningMode = previousSubmission.permissionMode;
        const alternate = modes.findIndex(([mode]) => mode !== runningMode);
        permissions.click();
        permissionOptions.children[alternate].click();
        check(!permissions.disabled && selectedPermission() === modes[alternate][0] &&
            previousSubmission.permissionMode === runningMode, 'select next permissions during an active turn');
        typeCommand('Queued example');
        get('enqueue').click();
        const queuedMessage = followUps.get(id).items.at(-1);
        permissionOptions.children[modes.findIndex(([mode]) => mode === runningMode)].click();
        check(queuedMessage.permissionMode === modes[alternate][0] && selectedPermission() === runningMode,
            'queued message retains its selected permissions');
        function checkPlayback(symbol) {
            const button = panel.querySelector('.queue-toggle + .queue-playback');
            const glyph = button.querySelector('svg').getBoundingClientRect();
            const counter = panel.querySelector('.queue-toggle').getBoundingClientRect();
            check(button.querySelector('use').getAttribute('href') === '#icon-lucide-' + symbol &&
                get('icon-lucide-' + symbol) && glyph.width === 14 &&
                Math.abs(glyph.top + glyph.bottom - counter.top - counter.bottom) < 2, 'aligned Lucide ' + symbol);
            button.click();
        }
        checkPlayback('play');
        check(!queue.paused && busy && panel.querySelector('.queue-toggle + .queue-playback').dataset.tooltip === 'Parar cola',
            'resume while working');
        checkPlayback('pause');
        check(queue.paused && busy, 'pause keeps the active turn running');
        followUps.delete(id);
        renderFollowUps();
        const turnEvents = [];
        for (const name of ['turn.progress', 'turn.waiting', 'turn.completed', 'turn.acknowledged']) {
            window.addEventListener(name, event => turnEvents.push({ ...event.detail, type: name }));
        }
        const runningChat = conversation;
        openStart();
        const runningRow = get('history').querySelector('.history-item-running');
        const centerY = node => {
            const rect = node.getBoundingClientRect();
            return rect.top + rect.height / 2;
        };
        check(Math.abs(centerY(runningRow.querySelector('strong')) - centerY(get('stop-background'))) < 1 &&
            getComputedStyle(runningRow.querySelector('.history-actions')).opacity === '1', 'history actions aligned');
        openConversation(runningChat);
        send({ type: 'activity', item: 'sample-change', kind: 'file', status: 'completed',
            changes: [{ path: 'example/sample.js', operation: 'update', added: 2, removed: 1 }] });
        send({ type: 'activity', item: 'synthetic-tests', kind: 'command', status: 'completed',
            exitCode: 0, heading: 'node --test', detail: 'ℹ pass 7\\nℹ fail 0' });
        send({ type: 'reply', item: 'intermediate', text: 'Checking changes' });
        send({ type: 'reply', item: 'final', text: 'Final answer ' + 'sample text '.repeat(800) });
        const workingSummary = turnActivity.group.querySelector('summary').getBoundingClientRect();
        const liveReply = transcript.querySelector('.assistant-message:last-child').getBoundingClientRect();
        check(Math.abs(workingSummary.left - liveReply.left) < 1 && Math.abs(workingSummary.right - liveReply.right) < 1,
            'working summary spans the same width as the reply');
        get('setup').focus();
        send({ type: 'done', durationMs: 1200 });
        check(currentEntry().workPlan.state === 'done' && !planPanel.open, 'completed plan preserves disclosure state');
        const completion = currentEntry().records.at(-1).completion;
        check(completion.status === 'ok' && completion.files_changed === 1 && completion.duration_ms === 1200 &&
            completion.tests_summary?.passed === 7 && transcript.querySelector('.turn-metrics') &&
            turnEvents.some(event => event.turn_id === completion.turn_id && event.status === 'ok'),
            'structured completion and verified metrics');
        const completedHeading = transcript.querySelector('.activity-completed[data-turn-id] > summary');
        check(completedHeading.querySelector('.activity-success > .ui-icon use').getAttribute('href') === '#icon-check' &&
            completedHeading.querySelector('.activity-success').textContent === 'Completado' &&
            completedHeading.querySelector('.turn-metrics').textContent === turnDuration(1200),
            'completed heading shows a check before the status and only the duration in its badge');
        const resultSummary = [...transcript.querySelectorAll('.assistant-message')].at(-1);
        let revealedResult = false;
        resultSummary.scrollIntoView = options => { revealedResult = options.block === 'start' && resultSummary.textContent.includes('Final answer'); };
        send({ type: 'focus-turn', thread_id: runningChat, turn_id: completion.turn_id });
        delete resultSummary.scrollIntoView;
        check(revealedResult, 'notification reveals the matching result in the current conversation');
        check(document.activeElement === input && !input.value && get('send').disabled &&
            !get('send').hidden && getComputedStyle(get('send')).opacity === '1', 'completed turn restores composer');
        const completedCard = transcript.querySelector('.turn-review:not(.historical-file-review)');
        check(completedCard && transcript.contains(planPanel) && completedCard.previousElementSibling === planPanel &&
            planPanel.previousElementSibling.matches('.turn-activity') &&
            completedCard.querySelector('.composer-file-directory').textContent === 'example/' &&
            completedCard.querySelector('.composer-file-totals').textContent === get('composer-file-totals').textContent &&
            completedCard.querySelector('.composer-file-diff') && completedCard.querySelector('[data-action="actions"]'),
            'completed activity shares the composer review controls');
        openStart();
        send({ type: 'focus-turn', thread_id: runningChat, turn_id: completion.turn_id });
        const finalReply = [...transcript.querySelectorAll('.assistant-message')].at(-1);
        check(conversation === runningChat && finalReply.textContent.includes('Final answer') &&
            Math.abs(finalReply.getBoundingClientRect().top - transcript.getBoundingClientRect().top) < 24,
            'notification opens the original conversation at the start of the final answer');
        const overflowProbe = document.createElement('div');
        overflowProbe.style.cssText = 'position:absolute;top:150vh;height:1px;width:1px';
        document.body.append(overflowProbe);
        overflowProbe.scrollIntoView();
        input.focus();
        check(Math.abs(document.querySelector('.topbar').getBoundingClientRect().top) < 2 &&
            Math.abs(get('compose-area').getBoundingClientRect().bottom - innerHeight) < 2,
            'focus keeps the toolbar and composer pinned to the viewport');
        overflowProbe.remove();
        typeCommand(draft.text);
        turnResults.set(id, { error: 'Test failure', submission: { ...draft, text: 'retry test' } });
        showTurnResult();
        const retryButton = get('retry');
        const retryIcon = retryButton.querySelector('.ui-icon').getBoundingClientRect();
        const retryLabel = retryButton.querySelector('span:last-child').getBoundingClientRect();
        check(!retryButton.hidden && retryIcon.right < retryLabel.left &&
            Math.abs((retryIcon.top + retryIcon.bottom) - (retryLabel.top + retryLabel.bottom)) < 2,
            'retry button aligns the icon and label on the same row');
        const schedule = window.setTimeout;
        let connectionDeadline;
        window.setTimeout = (callback, delay, ...args) => {
            if (delay === 5000) {
                connectionDeadline = callback;
                return;
            }
            return schedule(callback, delay, ...args);
        };
        try {
            retryButton.click();
        } finally {
            window.setTimeout = schedule;
        }
        check(submitting && turnConversation === id && previousSubmission.text === 'retry test' &&
            !input.readOnly && input.value === draft.text, 'retry sends directly and leaves the draft editable');
        check(chatError.hidden && get('connection-alert').hidden, 'later send starts without a notice');
        connectionDeadline();
        check(!get('connection-alert').hidden && !get('retry-connection').disabled, 'slow send offers retry at five seconds');
        get('retry-connection').click();
        check(retryingConnection && get('retry-connection').disabled, 'retry waits for cancellation');
        send({ type: 'done', pendingSendCancelled: true });
        check(submitting && !retryingConnection && get('connection-alert').hidden &&
            previousSubmission.text === 'retry test', 'confirmed cancellation resends the same message');
        send({ type: 'sent', text: 'retry test', images: [] });
        const modified = { type: 'activity', item: 'file-change', kind: 'file', status: 'completed',
            changes: [{ path: 'example.js', operation: 'update', oldText: 'old', newText: 'new' }] };
        send(modified);
        const liveRow = get('composer-file-list').querySelector('.composer-file-row');
        send(modified);
        check(liveRow.isConnected, 'stable diff click target during streaming');
        liveRow.click();
        const richText = '## Example\\n\\n- ' + tick + 'example.js' + tick + ' [Extension package](fixture.vsix)';
        send({ type: 'delta', item: 'example-link', text: richText });
        await new Promise(resolve => requestAnimationFrame(resolve));
        await waitForLinks();
        const richBody = replies.get('example-link').body;
        const heading = richBody.querySelector('h2');
        const fileLink = richBody.querySelector('.chat-link');
        fileLink.dispatchEvent(new Event('mouseenter'));
        send({ type: 'delta', item: 'example-link', text: '\\n- **New item**' });
        await new Promise(resolve => requestAnimationFrame(resolve));
        check(heading && fileLink && richBody.querySelector('h2') === heading && richBody.querySelector('.chat-link') === fileLink &&
            richBody.querySelector('li strong')?.textContent === 'New item',
            'streaming preserves existing rich text and validated links while adding list items');
        send({ type: 'reply', item: 'example-link', text: richText + '\\n- **New item**' });
        check(richBody.querySelector('.chat-link') === fileLink && !richBody.contains(linkTooltip),
            'finalizing a reply preserves the validated link and keeps its preview outside message content');
        turnStream.querySelector('.turn-activity .chat-link').click();
        for (const link of turnStream.querySelectorAll('.assistant-message .chat-link')) link.click();
        const command = { type: 'activity', item: 'sample-task', kind: 'command', label: 'Sample command',
            heading: 'sample --list', detail: 'sample --list\\n' + 'example output\\n'.repeat(30) };
        send({ ...command, status: 'inProgress' });
        const activity = turnActivity.group;
        const activityHeader = activity.querySelector('summary');
        const headerStyle = getComputedStyle(activityHeader);
        check(headerStyle.paddingLeft === headerStyle.paddingRight && parseFloat(headerStyle.paddingLeft) >= 6,
            'activity header has balanced hover padding');
        const taskPreview = activityHeader.querySelector('.activity-current-step');
        const previewText = taskPreview.querySelector('span');
        const originalPreview = previewText.textContent;
        previewText.textContent = 'sample-command '.repeat(30);
        for (const width of [220, 480]) {
            activity.style.width = width + 'px';
            const headerBox = activityHeader.getBoundingClientRect();
            const arrowBox = activityHeader.querySelector('.activity-chevron').getBoundingClientRect();
            check(headerBox.width <= width && arrowBox.right <= headerBox.right - 5 &&
                previewText.clientWidth > 0 && previewText.scrollWidth > previewText.clientWidth,
                'long command keeps its disclosure icon and truncates within the header');
        }
        activity.style.removeProperty('width');
        previewText.textContent = originalPreview;
        check(!activity.open && !activity.querySelector('details[open]'), 'activity starts closed');
        send({ type: 'turn-waiting', item: command.item, waiting: true });
        check(turnEvents.some(event => event.status === 'needs_approval') && !activity.open && turnStatus.textContent.includes('aprobación'), 'approval without expansion');
        send({ type: 'turn-waiting', waiting: false });
        send({ type: 'turn-waiting', kind: 'input', waiting: true });
        send({ type: 'turn-waiting', kind: 'input', waiting: true });
        check(turnEvents.filter(event => event.status === 'needs_input').length === 1 &&
            turnEvents.filter(event => event.status?.startsWith('needs_')).every(event => event.type === 'turn.waiting'),
            'requests update waiting state without completing the prompt');
        send({ type: 'turn-waiting', waiting: false });
        activity.querySelector('summary').click();
        check(activity.open, 'manual expansion');
        const commandRow = activity.querySelector('[data-kind="command"].tool-activity');
        commandRow.querySelector('details').open = true;
        const terminal = commandRow.querySelector('.activity-terminal');
        const expandOutput = commandRow.querySelector('.activity-expand');
        check(terminal.querySelectorAll('pre').length === 2 &&
            commandRow.querySelector('[aria-label="Copiar comando"]') &&
            commandRow.querySelector('[aria-label="Copiar salida"]'), 'separate command and output controls');
        expandOutput.click();
        check(getComputedStyle(terminal).maxHeight === 'none' &&
            commandRow.textContent.split('example output').length === 31, 'expand output in place');
        expandOutput.click();
        commandRow.querySelector('details').open = false;
        activity.querySelector('summary').click();
        send({ ...command, status: 'failed', exitCode: 1 });
        check(!activity.open && !activity.querySelector('details[open]'), 'failure respects manual collapse');
        offerTextQuestion(id, fence + 'text\\nExample?\\n- A\\n- B');
        offerTextQuestion(id, fence + 'text\\n¿Quieres continuar?');
        offerTextQuestion(id, '> ¿Quieres continuar?');
        offerTextQuestion(id, 'Resultado de ejemplo: ¿Quieres continuar?');
        check(!asyncQuestions.size, 'no prompts from code, quotes or examples');
        offerTextQuestion(id, '¿Qué carpeta prefieres?');
        showInteraction();
        check(!card.hidden && !card.querySelector('input[type=radio]') && card.querySelector('input[type=text]'),
            'direct question accepts free text');
        [...card.querySelectorAll('button')].find(button => button.textContent === 'Cancelar').click();
        offerTextQuestion(id, '¿Qué formato prefieres?\\n\\n1. Markdown\\n2. Texto');
        showInteraction();
        check(!card.hidden && card.querySelectorAll('input[type=radio]').length === 2, 'portable choice card');
        [...card.querySelectorAll('button')].find(button => button.textContent === 'Cancelar').click();
        check(card.hidden, 'dismiss optional question');
        const question = { type: 'async-question', item: 'question', turn: 'sample-turn',
            questions: [{ question: 'Choose a format', options: [{ label: 'Markdown' }], other: true }] };
        send(question);
        check(!card.hidden && card.querySelector('legend').textContent === 'Choose a format', 'async question visible');
        card.querySelector('input').click();
        card.querySelector('.notice-primary').click();
        check(card.querySelector('.notice-primary').disabled, 'async answer once');
        send({ type: 'async-answer-result', id: card.dataset.request, ok: true });
        check(card.hidden, 'async answer accepted');
        send({ ...question, item: 'another' });
        send({ type: 'done', error: 'Example error' });
        check(fileLink.isConnected && richBody.querySelector('.chat-link') === fileLink,
            'closing the turn keeps the same validated link in the transcript');
        check(turnEvents.some(event => event.status === 'warn'), 'warning completion');
        check(!card.hidden && card.querySelector('input'), 'async question survives completion');
        card.querySelector('input').click();
        card.querySelector('.notice-primary').click();
        check(previousSubmission.text.endsWith('Markdown') && input.value === draft.text, 'late answer preserves draft');
        check(!transcript.querySelector('.turn-activity[open]'), 'failed completion stays closed');
        renderTranscript();
        check(!transcript.querySelector('.turn-activity[open]'), 'history stays closed');
        const completedGroup = transcript.querySelector('.activity-completed:has(.activity-batch)');
        check(completedGroup, 'completed activity available in history');
        completedGroup.querySelector('summary').click();
        check(completedGroup.open && completedGroup.querySelector('.activity-batch[open]') &&
            !completedGroup.querySelector('.activity-batch:not([open])'), 'one click reveals completed steps');
        send({ type: 'sent', text: previousSubmission.text, images: [] });
        send({ type: 'reply', item: 'confirm', text: 'Plan listo.\\n\\n¿Quieres que quede **fija arriba** durante la ejecución?' });
        check(card.hidden, 'no confirmation while streaming');
        send({ type: 'done' });
        check(!card.hidden && card.querySelector('legend').textContent === '¿Quieres que quede fija arriba durante la ejecución?' &&
            [...card.querySelectorAll('input[type=radio]')].map(option => option.value).join() === 'Sí,No' &&
            card.querySelector('input[type=text]'), 'final confirmation without a list');
        [...card.querySelectorAll('button')].find(button => button.textContent === 'Cancelar').click();
        get('edit-plan').click();
        const planInput = planPanel.querySelector('textarea');
        planInput.value = 'Inspect fixture\\nApply changes\\nVerify changes';
        planInput.dispatchEvent(new Event('input'));
        planPanel.querySelector('.notice-primary').click();
        check(currentEntry().workPlan.state === 'review' && !submitting, 'plan waits for approval');
        for (const mode of ['pause-plan', 'cancel-plan']) {
            planPanel.querySelector('.notice-primary').click();
            check(previousSubmission?.runPlan && previousSubmission.text.includes('Verify changes'), 'approved step submission');
            send({ type: 'sent', text: previousSubmission.text, images: [] });
            if (mode === 'pause-plan') planPanel.querySelector('summary button').click();
            else planPanel.querySelectorAll('.notice-actions button')[1].click();
            check(stopMode === mode, 'plan interruption requested');
            send({ type: 'done', interrupted: true });
            if (mode === 'pause-plan') {
                check(planPanel.querySelector('textarea')?.value.includes('Verify changes'), 'edit after pause');
                planPanel.querySelector('.notice-actions .quiet').click();
            }
            check(currentEntry().workPlan.state === (mode === 'pause-plan' ? 'paused' : 'cancelled') &&
                !submitting && input.value === draft.text, 'plan interruption preserves draft');
        }
        check(currentEntry().planCheckpoints.length > 0, 'plan checkpoints');
        typeCommand('Synthetic workflow');
        get('send').click();
        send({ type: 'sent', text: 'Synthetic workflow', images: [] });
        const snapshot = { type: 'work-plan', version: 1, mode: 'standard', requiresApproval: false,
            planId: 'sample-plan', state: 'ready', revision: 3,
            steps: [{ id: 'check', title: 'Validate', step: 'Validate', dependsOn: [],
                acceptance: 'Fixture parses', status: 'completed', evidence: 'Parsed' }] };
        send({ ...snapshot, planId: 'short-plan', mode: 'fast' });
        check(!get('work-plan') && !historicalPlan(snapshotTurnPlan(currentEntry())), 'fast plan stays hidden');
        send({ ...snapshot, revision: 1, steps: [...snapshot.steps,
            { id: 'run', title: 'Run', step: 'Run', dependsOn: ['check'], acceptance: 'Ready',
                status: 'pending', blocked: 'Fixture unavailable' },
            { id: 'end', title: 'End', step: 'End', dependsOn: ['run'], acceptance: 'Done', status: 'pending' }] });
        check(planPanel.open && planPanel.querySelector('summary').textContent.includes('1/3') &&
            planPanel.querySelector('[role=status]').textContent === uiText('Error') &&
            planPanel.querySelector('li.error small').textContent === 'Fixture unavailable', 'blocked plan step');
        snapshot.steps.push(
            { id: 'run', title: 'Run', step: 'Run', dependsOn: ['check'], acceptance: 'Ready', status: 'completed', evidence: 'Ran' },
            { id: 'end', title: 'End', step: 'End', dependsOn: ['run'], acceptance: 'Done', status: 'completed', evidence: 'Done' });
        send(snapshot);
        send({ ...snapshot, revision: 2 });
        send({ type: 'work-plan', steps: [{ step: 'Native fallback', status: 'pending' }] });
        check(currentEntry().enginePlan.revision === 3 && planPanel.textContent.includes('Fixture parses') &&
            planPanel.textContent.includes('Parsed'), 'engine metadata survives stale and native updates');
        send({ type: 'done' });
        check(currentEntry().workPlan.state === 'paused', 'wait for engine verification');
        planPanel.querySelector('.notice-primary').click();
        check(previousSubmission.planContext.includes('sample-plan'), 'resume includes snapshot');
        send({ type: 'sent', text: previousSubmission.text, images: [] });
        send({ ...snapshot, revision: 4, state: 'completed', verification: 'Fixture verified' });
        send({ type: 'done' });
        check(currentEntry().workPlan.state === 'done' && planPanel.textContent.includes('Fixture verified'),
            'engine verification closes plan');
        renderTranscript();
        const priorPlan = [...transcript.querySelectorAll('.work-plan')].at(-2);
        check(priorPlan && !priorPlan.open && priorPlan.textContent.includes('Parsed') &&
            !priorPlan.textContent.includes('Fixture verified') && !priorPlan.querySelector('button') &&
            planPanel.open && planPanel.querySelector('footer').textContent.includes('Fixture verified'),
            'prior plan remains independent after resume and redraw');
        const lightHost = document.createElement('div');
        lightHost.className = 'vscode-light';
        lightHost.style.cssText = '--surface-card:#fafafa;--text-primary:#252525;--text-secondary:#626262;--border-subtle:#ddd';
        const lightPlan = planPanel.cloneNode(true);
        lightPlan.removeAttribute('id');
        lightHost.append(lightPlan);
        document.body.append(lightHost);
        check(getComputedStyle(lightPlan).backgroundColor === 'rgb(250, 250, 250)' &&
            getComputedStyle(lightPlan).color === 'rgb(37, 37, 37)' &&
            getComputedStyle(lightPlan.querySelector('.done')).color === 'rgb(20, 102, 55)' &&
            getComputedStyle(lightPlan.querySelector('footer')).color === getComputedStyle(lightPlan.querySelector('small')).color,
            'light plan follows chat colors and keeps evidence readable');
        lightHost.remove();
        const probe = fileIcon('sample.js');
        document.body.append(probe);
        const deadline = performance.now() + 4000;
        let phase = 0;
        function verifyIcon() {
            if (provider === 'codex' && phase === 0 && probe.firstElementChild?.style.fontFamily?.includes('ai-file-')) {
                phase++;
                vscode.postMessage({ type: 'qa-theme', theme: null });
                setTimeout(verifyIcon, 50);
            } else if (phase === 1 && probe.querySelector('svg')) {
                phase++;
                vscode.postMessage({ type: 'qa-theme', theme: 'vs-seti' });
                setTimeout(verifyIcon, 50);
            } else if (phase !== 1 && probe.firstElementChild?.style.fontFamily?.includes('ai-file-')) {
                vscode.postMessage({ type: 'qa', ok: true });
            } else if (performance.now() > deadline) {
                vscode.postMessage({ type: 'qa', error: 'Seti font icon missing: ' + JSON.stringify(fileIconCache.get('sample.js')) });
            } else setTimeout(verifyIcon, 50);
        }
        verifyIcon();
    } catch (e) { vscode.postMessage({ type: 'qa', error: String(e) + ' ' + e.stack }); }
    })();
    </script>`;
    try {
        await new Promise((resolve, reject) => {
            const timer = setTimeout(() => reject(new Error('Webview timeout ' + provider)), 15000);
            let opened;
            const preferences = [];
            let liveClicks = 0;
            const linkedFiles = [];
            let historicalDiff = false;
            let retrySent = false;
            let catalogRequests = 0;
            const languages = [];
            let openedGlobalChat = false;
            web.onDidReceiveMessage(message => {
                if (message.type === 'global-history-select' && message.id === 'outside-chat' &&
                    message.workspace === 'file:///sample-workspace') openedGlobalChat = true;
                if (message.type === 'validate-file-links') {
                    validateFileLinks(message.targets).then(keys =>
                        web.postMessage({ type: 'validated-file-links', id: message.id, keys }), reject);
                }
                if (message.type === 'save-language') languages.push(message.language);
                if (message.type === 'tool-catalog') catalogRequests++;
                if (message.type === 'qa-theme') {
                    vscode.workspace.getConfiguration('workbench').update('iconTheme', message.theme,
                        vscode.ConfigurationTarget.Global).then(undefined, reject);
                }
                if (message.type === 'save-model-preference') preferences.push(message);
                if (message.type === 'send' && message.text === 'retry test') retrySent = true;
                if (message.type === 'open-file-link') {
                    linkedFiles.push(message.target);
                    if (message.target === 'LICENSE') opened = message.target;
                }
                if (message.type === 'turn-file-review') {
                    if (message.live && message.action === 'file' && message.path === 'example.js' &&
                        message.files.length === 1 && message.files[0].newText === 'new') liveClicks++;
                    historicalDiff ||= message.historical && message.action === 'file' && message.turn === 7 &&
                        message.time === 123 && message.path === 'example/5.js' && message.files.length === 1 &&
                        message.files[0].newText === 'earlier edit';
                }
                if (message.type !== 'qa') return;
                clearTimeout(timer);
                if (message.ok && languages.join() !== 'en,zh-CN,es') reject(new Error('Language settings missing'));
                else if (message.ok && (preferences.length !== 3 || preferences.some(p => p.provider !== provider) ||
                    preferences[1].model !== 'demo' || preferences[1].effort !== 'high' ||
                    preferences[2].model !== 'other' || preferences[2].effort !== '')) {
                    reject(new Error('Unexpected provider preference writes'));
                } else if (message.ok && catalogRequests !== 1) reject(new Error('Expected one catalog request per Webview'));
                else if (message.ok && !openedGlobalChat) reject(new Error('Global history selection did not reach the extension host'));
                else if (message.ok && !retrySent) reject(new Error('Retry did not reach the extension host'));
                else if (message.ok && !historicalDiff) reject(new Error('Missing historical file diff'));
                else if (message.ok && liveClicks !== 1) reject(new Error('Unexpected live diff clicks'));
                else if (message.ok && (linkedFiles.filter(path => path === 'example.js').length !== 2 ||
                    !linkedFiles.includes('fixture.vsix'))) reject(new Error('Missing direct file link clicks'));
                else if (message.ok && opened) openFileLink(opened).then(() => {
                    const file = vscode.window.activeTextEditor?.document.fileName;
                    if (file === join(vscode.workspace.workspaceFolders[0].uri.fsPath, 'LICENSE')) resolve();
                    else reject(new Error('Incorrect editor file'));
                }, reject);
                else reject(new Error(message.error));
            });
            web.html = html.replace('</body>', script + '</body>');
        });
    } finally { icons.dispose(); panel.dispose(); }
}
exports.run = async () => {
    const { resolveLanguage } = require('../media/language');
    assert.equal(vscode.workspace.getConfiguration('aiCore').get('interfaceLanguage'), 'auto');
    assert.equal(resolveLanguage('auto', 'es-MX'), 'es');
    assert.equal(resolveLanguage('auto', 'zh-tw'), 'zh-CN');
    assert.equal(resolveLanguage('auto', 'en-US'), 'en');
    assert.equal(resolveLanguage('auto', 'fr'), 'en');
    assert.equal(resolveLanguage('es', 'en'), 'es');
    const root = vscode.workspace.workspaceFolders[0].uri.fsPath;
    assert.equal(require('node:path').relative(root, process.env.AI_CORE_TEST_DIR), '');
    await fs.writeFile(join(root, 'LICENSE'), 'Synthetic license', { flag: 'wx' });
    await fs.writeFile(join(root, 'example.js'), 'sample', { flag: 'wx' });
    await fs.writeFile(join(root, 'fixture.vsix'), 'sample', { flag: 'wx' });
    await vscode.workspace.getConfiguration('workbench').update('iconTheme', 'vs-seti', vscode.ConfigurationTarget.Global);
    await require('./questions').checkQuestions();
    await review(root);
    for (const provider of ['codex', 'claude', 'copilot']) await chat(provider);
    console.log('AI-CORE integration OK');
};
