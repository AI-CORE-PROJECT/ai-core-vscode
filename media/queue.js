function moveQueuedItem(queue, item, destination) {
    const source = queue.items.indexOf(item);
    if (source < 0 || !queue.items[destination] || source === destination ||
        queue.items.some(entry => entry.editing) || stopMode === 'steer') return false;
    queue.items.splice(source, 1);
    queue.items.splice(destination, 0, item);
    return true;
}

function queueProfile(item) {
    const model = item.model ? models.find(entry => entry.model === item.model) : models.find(entry => entry.isDefault);
    const permission = item.permissionMode ?? defaultApprovals?.[activeProvider];
    const label = providerPermissions()[activeProvider]?.options.find(([key]) => key === permission)?.[2];
    const name = model?.displayName || item.model;
    return { model, permission, label, name: name && item.effort ? name + ' · ' + item.effort : name };
}

function queueChip(symbol, label, warning, filename) {
    const chip = document.createElement('span');
    chip.className = 'queue-chip';
    chip.dataset.icon = symbol;
    chip.dataset.tooltip = warning || label;
    if (warning) chip.classList.add('queue-chip-warning');
    const value = document.createElement('span');
    value.textContent = label;
    chip.append(filename ? fileIcon(filename) : icon(symbol), value);
    return chip;
}

function renderFollowUps() {
    scheduleRecovery();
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
    const selection = editingItem === undefined ? undefined : [focused.selectionStart, focused.selectionEnd, focused.selectionDirection];
    const editorScroll = editingItem === undefined ? 0 : focused.scrollTop;
    const content = document.createDocumentFragment();
    if (undo) {
        const notice = document.createElement('div');
        notice.className = 'queue-undo';
        const message = document.createElement('span');
        message.setAttribute('role', 'status');
        message.textContent = uiText('Mensaje retirado');
        notice.append(message);
        addAction(notice, uiText('Deshacer'), () => {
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
    const wait = uiText('Esperan al cierre del turno y sus comandos');
    toggle.dataset.tooltip = queue.paused ? uiText(queue.paused) : wait;
    toggle.setAttribute('aria-controls', 'queue-list');
    toggle.setAttribute('aria-expanded', String(!collapsed));
    const countLabel = document.createElement('span');
    countLabel.textContent = queue.items.length + uiText(' en cola');
    toggle.append(icon('clock'), countLabel, icon('chevron'));
    toggle.addEventListener('click', () => {
        queue.collapsed = !collapsed;
        renderFollowUps();
        panel.querySelector('.queue-toggle')?.focus({ preventScroll: true });
    });
    header.append(toggle);
    const profiles = queue.items.map(queueProfile);
    const first = profiles[0];
    const shared = !collapsed && profiles.length > 1 && !editing;
    const sameModel = shared && first.name && queue.items.every(item =>
        item.model === queue.items[0].model && item.effort === queue.items[0].effort);
    const samePermission = shared && first.label && profiles.every(profile => profile.permission === first.permission);
    if (sameModel || samePermission) {
        const common = document.createElement('div');
        common.className = 'queue-shared';
        common.setAttribute('role', 'group');
        common.setAttribute('aria-label', uiText('Ajustes comunes de la cola'));
        if (sameModel) common.append(queueChip('provider-' + activeProvider, first.name));
        if (samePermission) common.append(queueChip('shield', first.label));
        header.append(common);
    }
    if (queue.paused) addAction(header, uiText('Reanudar cola'), () => {
        if (busy || submitting || !connected || queue.items.some(item => item.editing)) return;
        queue.paused = '';
        dispatchFollowUp(id, true);
        renderHistory();
    });
    if (queue.paused) {
        const status = document.createElement('span');
        status.className = 'queue-paused';
        status.textContent = uiText(queue.paused);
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
            grip.append(icon('grip'));
            grip.dataset.tooltip = uiText('Arrastrar o usar Alt + flecha arriba o abajo');
            grip.setAttribute('aria-label', uiText('Reordenar mensaje ') + (index + 1));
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
            row.append(grip);
        }
        const actions = document.createElement('div');
        if (item.editing) {
            actions.className = 'queue-edit-actions';
            const editor = document.createElement('textarea');
            editor.maxLength = 20000;
            editor.rows = 2;
            editor.value = item.editing.text;
            editor.dataset.queueIndex = String(index);
            if (editingItem === editor.dataset.queueIndex) restoredEditor = editor;
            editor.setAttribute('aria-label', uiText('Editar instrucci\u00f3n en cola'));
            const finishEditing = () => {
                delete item.editing;
                dispatchFollowUp(id);
                renderHistory();
                panel.querySelectorAll('li.queue-item')[index]?.querySelector('.queue-more')?.focus();
            };
            const cancel = document.createElement('button');
            cancel.type = 'button';
            cancel.className = 'quiet';
            cancel.textContent = uiText('Cancelar');
            cancel.dataset.tooltip = uiText('Salir sin guardar los cambios') + ' · Esc';
            cancel.addEventListener('click', finishEditing);
            const save = document.createElement('button');
            save.type = 'button';
            save.textContent = uiText('Guardar');
            save.setAttribute('aria-keyshortcuts', 'Control+Enter Meta+Enter');
            const updateDraft = () => {
                item.editing.text = editor.value;
                save.disabled = !editor.value.trim() && !item.attachments.length && !item.files.length;
            };
            updateDraft();
            editor.addEventListener('input', updateDraft);
            save.addEventListener('click', () => {
                item.text = item.editing.text;
                finishEditing();
            });
            editor.addEventListener('keydown', event => {
                if (event.isComposing || event.repeat) return;
                const commit = event.key === 'Enter' && (event.ctrlKey || event.metaKey);
                if (!commit && event.key !== 'Escape') return;
                event.preventDefault();
                event.stopPropagation();
                if (commit) save.click();
                else finishEditing();
            });
            actions.append(cancel, save);
            row.append(editor, actions);
        } else {
            const text = document.createElement('div');
            text.className = 'queue-message message-body';
            text.dataset.tooltip = (item.missingAttachments ? uiText('Faltan adjuntos · ') : '') + (item.text || uiText('Mensaje con adjuntos'));
            text.id = 'queue-message-' + index;
            renderReply(text, text.dataset.tooltip, false);
            const expand = document.createElement('button');
            expand.type = 'button';
            expand.className = 'quiet queue-icon-action queue-expand';
            expand.setAttribute('aria-controls', text.id);
            const expandLabel = document.createElement('span');
            expand.append(icon('chevron'), expandLabel);
            const syncPreview = () => {
                text.classList.toggle('queue-message-expanded', !!item.expanded);
                expand.setAttribute('aria-expanded', String(!!item.expanded));
                expand.dataset.tooltip = item.expanded ? uiText('Contraer mensaje') : uiText('Expandir mensaje');
                expandLabel.textContent = expand.dataset.tooltip;
                expand.setAttribute('aria-label', expand.dataset.tooltip);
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
            const trigger = document.createElement('button');
            trigger.type = 'button';
            trigger.className = 'quiet queue-more';
            trigger.append(icon('ellipsis'));
            trigger.dataset.tooltip = uiText('Opciones del mensaje');
            trigger.setAttribute('aria-label', trigger.dataset.tooltip + ' ' + (index + 1));
            actions.id = 'queue-options-' + index;
            actions.className = 'popup queue-options';
            actions.popover = 'auto';
            trigger.popoverTargetElement = actions;
            trigger.setAttribute('aria-controls', actions.id);
            actions.addEventListener('toggle', () => {
                if (actions.matches(':popover-open')) actions.querySelector('button').focus({ preventScroll: true });
            });
            actions.addEventListener('click', event => {
                if (!event.target.closest('button')) return;
                actions.hidePopover();
                trigger.focus({ preventScroll: true });
            }, true);
            actions.addEventListener('keydown', event => {
                if (event.altKey || !['ArrowUp', 'ArrowDown'].includes(event.key)) return;
                event.preventDefault();
                const buttons = [...actions.querySelectorAll('button')];
                const next = buttons.indexOf(document.activeElement) + (event.key === 'ArrowUp' ? -1 : 1);
                buttons[(next + buttons.length) % buttons.length].focus();
            });
            row.append(trigger, actions);
            const context = document.createElement('div');
            context.className = 'queue-context';
            const { model, permission, label, name } = profiles[index];
            if (item.attachments.length) {
                const blocked = (model?.capabilities?.images ?? capabilities.images) === false ||
                    (model?.inputModalities?.length && !model.inputModalities.includes('image'));
                context.append(queueChip('image', item.attachments.length +
                    (item.attachments.length === 1 ? uiText(' imagen') : uiText(' imágenes')),
                    blocked && uiText('El modelo de este mensaje no admite imágenes')));
            }
            if (item.files.length) context.append(queueChip('file-link',
                item.files.length === 1 ? item.files[0].name : item.files.length + uiText(' ficheros'), null, item.files.length === 1 && item.files[0].name));
            if (!sameModel && name) context.append(queueChip('provider-' + activeProvider, name));
            if (!samePermission && permission) context.append(queueChip('shield', label || uiText('Permiso no disponible'),
                !label && uiText('Revisa los permisos de este mensaje')));
            if (item.awaitingStop) context.append(queueChip('clock',
                stopMode === 'steer' ? uiText('Siguiente al abortar') : uiText('Siguiente en cola')));
            if (context.childElementCount) row.append(context);
            if (!locked) {
                for (const [offset, label, iconName] of [[-1, uiText('Subir'), 'send'], [1, uiText('Bajar'), 'chevron']]) {
                    if (!queue.items[index + offset]) continue;
                    addQueueIcon(actions, label, () => reorder(index + offset), iconName);
                }
                addQueueIcon(actions, uiText('Editar'), () => {
                    item.editing = { text: item.text };
                    renderFollowUps();
                    panel.querySelectorAll('li.queue-item')[index]?.querySelector('textarea')?.focus();
                }, 'edit');
                if (connected && !submitting && (!busy || id === turnConversation)) {
                    addQueueIcon(actions, uiText('Enviar ahora'), () => {
                        if (!connected || submitting || stopMode || (busy && id !== turnConversation)) return;
                        moveQueuedItem(queue, item, 0);
                        queue.paused = '';
                        if (busy) {
                            item.followUp = uiText('Redirecci\u00f3n');
                            item.awaitingStop = true;
                            requestStop('steer');
                        } else dispatchFollowUp(id);
                        renderHistory();
                    }, 'send', busy ? uiText('Detener el turno activo y enviar este mensaje al terminar') : uiText('Enviar este mensaje primero'))
                        .classList.add('queue-send-now');
                }
            }
        }
        if (!locked) addQueueIcon(actions, uiText('Cancelar'), () => {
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
        }, 'close', uiText('Quitar este mensaje de la cola'));
        list.append(row);
    }
    content.append(list);
    if (queue.items.length > 3 && !collapsed) {
        const overflow = document.createElement('div');
        overflow.className = 'queue-overflow';
        overflow.textContent = '+' + (queue.items.length - 3) + uiText(' m\u00e1s en la cola');
        content.append(overflow);
    }
    panel.replaceChildren(content);
    list.scrollTop = scrollTop;
    if (restoredEditor) {
        restoredEditor.focus({ preventScroll: true });
        restoredEditor.setSelectionRange(...selection);
        restoredEditor.scrollTop = editorScroll;
    }
}

function addQueueIcon(actions, label, action, iconName, tooltip = label) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'quiet queue-icon-action';
    button.dataset.tooltip = tooltip;
    button.setAttribute('aria-label', label);
    button.append(icon(iconName), label);
    button.addEventListener('click', action);
    actions.append(button);
    return button;
}

function dispatchFollowUp(id, confirmed = false) {
    const queue = followUps.get(id);
    const next = queue?.items[0];
    if (!next || queue.items.some(item => item.editing) || queue.paused || busy || submitting) return;
    const limit = sendingLimit();
    if (limit) {
        queue.paused = uiText('Cola pausada') + ' · ' + limit;
        return;
    }
    if (next.missingAttachments) {
        queue.paused = 'Faltan adjuntos. Copia el texto, cancela este mensaje y vuelve a adjuntar los archivos.';
        return;
    }
    if (!connected) {
        queue.paused = 'Cola pausada · Conecta el proveedor para continuar.';
        return;
    }
    if (!confirmed && !next.awaitingStop && (['full', 'bypassPermissions', 'allow-all'].includes(next.permissionMode) ||
        (next.permissionMode && next.permissionMode !== conversationPermissions.get(id)))) {
        queue.paused = 'Cola pausada · Revisa los permisos antes de continuar.';
        return;
    }
    next.queueTotal = queue.items.length;
    queue.items.shift();
    if (!queue.items.length) followUps.delete(id);
    startSubmission(id, next);
}
