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
            if (change.checkpoint) file.checkpoint = change.checkpoint;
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
const reviewTemplate = fileReview.cloneNode(true);
let reviewSequence = 0;

function turnFileReview(files, key, time, historical) {
    const card = reviewTemplate.cloneNode(true);
    const prefix = 'turn-' + ++reviewSequence + '-';
    for (const node of [card, ...card.querySelectorAll('[id]')]) {
        node.id = prefix + node.id;
        if (node.hasAttribute('aria-controls')) {
            node.setAttribute('aria-controls', prefix + node.getAttribute('aria-controls'));
        }
    }
    const source = { files, key, time, historical };
    card.classList.add('turn-review');
    card.classList.toggle('historical-file-review', historical);
    card.addEventListener('review-archive', () => {
        source.historical = true;
        card.classList.add('historical-file-review');
        refresh();
    });
    function refresh() {
        renderFileReview(card, source);
    }
    bindFileReview(card, () => source, refresh);
    card.addEventListener('review-update', refresh);
    refresh();
    return card;
}
function reviewOperation() {
    return {
        update: ['M', uiText('Modificado')], add: ['A', uiText('A\u00f1adido')], delete: ['D', uiText('Eliminado')],
        rename: ['R', uiText('Renombrado')], conflict: ['!', uiText('Conflicto')],
    };
}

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
        ['+', counts.added, uiText('l\u00edneas a\u00f1adidas'), 'diff-added'],
        ['\u2212', counts.removed, uiText('l\u00edneas eliminadas'), 'diff-removed'],
    ]) {
        const part = document.createElement('span');
        part.className = style;
        part.textContent = sign + count;
        part.dataset.tooltip = count + ' ' + label;
        container.append(part);
    }
}

function reviewFileRow(file, live, restored, canUndo, source) {
    const entry = document.createElement('li');
    entry.className = 'composer-file-entry';
    entry.dataset.path = file.path;
    const hint = file.renamedFrom ? file.renamedFrom + ' \u2192 ' + (file.renamedTo || file.path) + '\n' + file.path : file.path;
    const comparable = !file.binary && (file.checkpoint || file.patches.length || typeof file.oldText === 'string' || file.observed);
    const row = reviewFileButton(file, 'file', hint, 'file-link', source);
    row.className = 'quiet composer-file-row';


    const state = document.createElement('span');
    const [badge, status] = reviewOperation()[file.operation] ?? ['?', uiText('Tipo de cambio sin confirmar')];
    const flags = [status, file.binary && uiText('Binario'), restored && uiText('Restaurado en el editor')].filter(Boolean).join(' \u00b7 ');
    state.className = 'composer-file-state';
    state.dataset.operation = file.operation || 'unknown';
    state.textContent = badge;
    state.dataset.tooltip = flags;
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
    row.setAttribute('aria-label', (comparable ? uiText('Ver cambios de ') : uiText('Revisar datos de ')) + hint +
        ', ' + flags + (metrics ? ', ' + metrics.added + uiText(' l\u00edneas a\u00f1adidas, ') +
            metrics.removed + uiText(' l\u00edneas eliminadas') : ''));
    const flag = document.createElement('span');
    flag.className = 'composer-file-flag';
    flag.textContent = restored ? uiText('Restaurado') : file.binary ? uiText('Binario') : '';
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
        trigger.dataset.tooltip = uiText('Acciones de ') + file.path;
        trigger.setAttribute('aria-label', trigger.dataset.tooltip);
        trigger.setAttribute('aria-expanded', 'false');
        trigger.append(icon('ellipsis'));
        const menu = document.createElement('div');
        menu.className = 'popup composer-file-menu';
        menu.popover = 'auto';
        for (const [action, label, iconName, available] of [
            ['file-open', uiText('Abrir archivo'), 'file-link', file.operation !== 'delete'],
            ['file-copy-path', uiText('Copiar ruta'), 'copy', true],
            ['file-copy-patch', uiText('Copiar parche'), 'terminal',
                !file.truncated && file.patches.length === 1 && file.patches[0].startsWith('diff --git ')],
            [restored ? 'file-redo' : 'file-revert', restored ? uiText('Rehacer este archivo') : uiText('Revertir este archivo'), 'history', canUndo],
        ]) {
            if (!available) continue;
            const button = reviewFileButton(file, action, label, iconName, source, () => {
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

let reviewControlsLocked = false;
function renderComposerFileReview(changedId) {
    renderFileReview(fileReview, currentFileReview());
    const locked = busy || submitting || !!pendingRevert;
    if (!changedId && locked === reviewControlsLocked) return;
    for (const card of transcript.querySelectorAll('.turn-review')) {
        if (locked !== reviewControlsLocked || card.dataset.review === changedId) {
            card.dispatchEvent(new Event('review-update'));
        }
    }
    reviewControlsLocked = locked;
}

function renderFileReview(card, source) {
    const { files, live, key, time } = source;
    const field = name => card.querySelector('.composer-file-' + name);
    const fileReviewBody = field('body');
    const fileReviewList = field('list');
    card.hidden = !files.length;
    if (!files.length) return;
    const id = reviewKey(conversation, key, time);
    card.dataset.review = id;
    const viewId = card === fileReview ? id : 'turn:' + id;
    const restored = restoredReviewFiles.get(id);
    const feedback = reviewFeedback.get(id);
    const fullyRestored = files.every(file => restored?.has(file.path));
    const hasConflict = files.some(file => file.operation === 'conflict');
    const reverting = pendingRevert?.id === id;
    const unavailable = live || busy || submitting || !!pendingRevert;
    card.classList.toggle('file-review-conflict', hasConflict);
    card.classList.toggle('file-review-restored', fullyRestored);
    fileReviewBody.hidden = !(reviewDisclosure.get(viewId) ??
        (!source.historical && !fullyRestored && (hasConflict || files.length <= (live ? 3 : 5))));
    field('count').textContent = files.length +
        (files.length === 1 ? uiText(' archivo modificado') : uiText(' archivos modificados'));
    const total = field('totals');
    setReviewLineCounts(total, reviewLineCounts(files));
    field('toggle').setAttribute('aria-expanded', String(!fileReviewBody.hidden));

    const diff = field('diff');
    field('diff-label').textContent = live ? uiText('Ver diff parcial') : uiText('Ver cambios');
    diff.dataset.tooltip = live ? uiText('Abrir los cambios detectados hasta ahora. El turno sigue en curso.') :
        fullyRestored ? uiText('Abrir la captura del turno') : uiText('Abrir los cambios en el editor');
    const revert = field('revert');
    revert.disabled = unavailable || hasConflict || (!!restored?.size && !fullyRestored) || !files.every(canRevertReviewFile);
    revert.querySelector('span').textContent = reverting ? uiText('Aplicando…') : fullyRestored ? uiText('Rehacer') : uiText('Revertir');
    revert.dataset.action = fullyRestored ? 'redo' : 'revert';
    const status = reverting ? (pendingRevert.path ? uiText('Aplicando el cambio en el editor.') :
        uiText('Esperando la confirmaci\u00f3n en el editor.')) :
        fullyRestored ? uiText('Texto anterior restaurado en el editor. Revisa y guarda los archivos.') : '';
    const reason = unavailable ? uiText('Disponible cuando termine la operaci\u00f3n en curso.') :
        hasConflict ? uiText('Resuelve los conflictos antes de revertir.') :
        fullyRestored ? uiText('Volver a aplicar los cambios del turno.') :
        restored?.size ? uiText('Usa el menú de cada archivo para rehacer o revertir.') :
        revert.disabled ? uiText('AI-CORE no puede deshacer estos cambios con seguridad. Rev\u00edsalos en el diff.') : '';
    const revertControl = field('revert-control');
    revertControl.tabIndex = revert.disabled ? 0 : -1;
    revertControl.dataset.tooltip = reason;
    if (revert.disabled) revertControl.setAttribute('aria-label', uiText('Revertir no disponible. ') + reason);
    else revertControl.removeAttribute('aria-label');
    revert.dataset.tooltip = reason || uiText('Restaurar el texto del conjunto de archivos de este turno, previa confirmaci\u00f3n');
    const message = field('feedback');
    message.textContent = feedback?.text || status;
    message.classList.toggle('composer-file-error', !!feedback?.error);
    message.hidden = !message.textContent;

    if (fileReviewBody.hidden && card !== fileReview) return;
    const limit = 3;
    const expanded = expandedReviewLists.has(viewId);
    const more = field('more');
    more.hidden = files.length <= limit;
    more.setAttribute('aria-expanded', String(expanded));
    const extra = files.length - limit;
    more.querySelector('span').textContent = expanded ? uiText('Mostrar menos') :
        uiText('Mostrar ') + extra + (extra === 1 ? uiText(' archivo m\u00e1s') : uiText(' archivos m\u00e1s'));
    const sameReview = fileReviewList.dataset.reviewId === id;
    const scrollTop = sameReview ? fileReviewList.scrollTop : 0;
    const focus = fileReviewList.contains(document.activeElement) ? document.activeElement : null;
    const focusedPath = focus?.closest('li')?.dataset.path;
    const visibleFiles = expanded ? files : files.slice(0, limit);
    // Keep click targets in place when unrelated streaming events refresh the dock.
    const signature = JSON.stringify([live, unavailable, visibleFiles.map(file => [
        file.path, file.displayPath, file.operation, file.renamedFrom, file.renamedTo, file.binary,
        file.added, file.removed, file.incompleteCounts, file.truncated, file.patches.length,
        file.patches[0]?.startsWith('diff --git '), canRevertReviewFile(file), restored?.has(file.path),
    ])]);
    if (sameReview && fileReviewList.renderSignature === signature) return;
    fileReviewList.renderSignature = signature;
    const rows = visibleFiles.map(file =>
        reviewFileRow(file, live, restored?.has(file.path),
            !unavailable && canRevertReviewFile(file), card === fileReview ? undefined : source));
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
    if (file.checkpoint) return file.checkpoint.reversible && !(file.checkpoint.expires <= Date.now());
    return /^(?:[a-z]:[\\/]|\/)/i.test(file.path) && !file.truncated && !file.binary &&
        (!file.operation || file.operation === 'update') && typeof file.oldText === 'string' &&
        typeof file.newText === 'string' && file.oldText !== file.newText &&
        !file.oldText.includes('\0') && !file.newText.includes('\0');
}

function reviewFileButton(file, action, label, iconName, source, beforeAction) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'quiet';
    button.dataset.tooltip = label;
    button.dataset.action = action;
    button.setAttribute('aria-label', label);
    button.append(action === 'file' ? fileIcon(file.renamedTo || file.displayPath || file.path) : icon(iconName));
    button.addEventListener('click', () => {
        beforeAction?.();
        openTurnReview(action, file.path, source);
    });
    return button;
}

function openTurnReview(action, path, source = currentFileReview()) {
    const { files, live, key, time } = source;
    const reverting = ['revert', 'file-revert', 'redo', 'file-redo'].includes(action);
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
    vscode.postMessage({ type: 'turn-file-review', action, path, live: !!live, files: selection, turn: key, time, reviewId: id,
        historical: source.historical || !!restoredReviewFiles.get(id)?.has(path) || restoredReviewFiles.get(id)?.size === files.length });
    renderComposerFileReview(id);
    if (reverting && !source.historical) get('composer-file-feedback').focus({ preventScroll: true });
}

function bindFileReview(card, getSource, refresh) {
    const field = name => card.querySelector('.composer-file-' + name);
    function viewId() {
        const { key, time } = getSource();
        const id = reviewKey(conversation, key, time);
        return card === fileReview ? id : 'turn:' + id;
    }
    field('toggle').addEventListener('click', () => {
        reviewDisclosure.set(viewId(), field('body').hidden);
        refresh();
    });
    field('more').addEventListener('click', () => {
        const id = viewId();
        if (!expandedReviewLists.delete(id)) expandedReviewLists.add(id);
        refresh();
    });
    field('diff').addEventListener('click', () => openTurnReview('diff', undefined, getSource()));
    field('revert').addEventListener('click', event => openTurnReview(event.currentTarget.dataset.action, undefined, getSource()));
}

bindFileReview(fileReview, currentFileReview, renderComposerFileReview);
